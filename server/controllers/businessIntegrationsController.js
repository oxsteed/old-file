'use strict';

const pool = require('../db');
const crypto = require('crypto');
const { AppError } = require('../middleware/errorHandler');
const { withTransaction } = require('../utils/transaction');
const { assertPublicWebhookTarget } = require('../utils/webhookUrlSafety');
const { logBusinessAction } = require('../services/businessAuditLog');
const {
  WEBHOOK_EVENT_TYPES,
  enqueueTestDelivery,
  serializeDelivery,
} = require('../services/businessWebhookDispatcher');
const { createWebhookSecret } = require('../services/businessWebhookSecrets');
const serviceAccountCredentials = require('../services/serviceAccountCredentials');
const { notifyBusinessApiKeyRegenerated } = require('../services/businessApiKeyNotifications');
const { attemptWebhookRedelivery, MAX_WEBHOOK_ATTEMPTS } = require('./opsActionsController');
const { resolveWebhookSecret, buildDeliveryHeaders } = require('../services/businessWebhookSecrets');
const { ERROR_CATEGORIES } = require('../services/businessWebhookErrorCategories');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Per-webhook delivery health (Group 19 slice 3, item 962, D-1368),
 * derived from the delivery log the same way the history status is
 * (D-1353): the latest row decides failing/pending, the 24h failure
 * count decides degraded, and a delivered latest row with no recent
 * failure is healthy.
 */
function getWebhookHealth({ lastDeliveryAt, lastDeliveryCompletedAt, lastError, failedCount24h }) {
  if (!lastDeliveryAt) return 'never_delivered';
  if (!lastDeliveryCompletedAt && lastError) return 'failing';
  if (!lastDeliveryCompletedAt) return 'pending';
  if (Number(failedCount24h) > 0) return 'degraded';
  return 'healthy';
}

const TYPE_LABELS = {
  api_access: 'API Access',
  sms_notifications: 'SMS Notifications',
  google_calendar: 'Google Calendar',
};

const STRIPE_CONNECT_AUTHORIZE_URL = 'https://connect.stripe.com/oauth/authorize';
const STRIPE_CONNECT_TOKEN_URL = 'https://connect.stripe.com/oauth/token';
const STRIPE_CONNECT_DEAUTHORIZE_URL = 'https://connect.stripe.com/oauth/deauthorize';
const STRIPE_CONNECT_ACCOUNT_BASE_URL = 'https://api.stripe.com/v1/accounts';
const STRIPE_STATE_COOKIE = 'oxsteed_stripe_oauth';
const STRIPE_STATE_MAX_AGE = 15 * 60 * 1000;

function stripeStateCookieOptions() {
  return { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/businesses' };
}

function stateFingerprint(state) {
  return crypto.createHash('sha256').update(state).digest('hex');
}

function stripeCookieMatches(req, nonce) {
  const cookies = String(req.headers.cookie || '').split(';').map(part => part.trim())
    .filter(part => part.startsWith(`${STRIPE_STATE_COOKIE}=`));
  if (cookies.length !== 1) return false;
  const actual = Buffer.from(cookies[0].slice(STRIPE_STATE_COOKIE.length + 1));
  const expected = Buffer.from(nonce);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function getStripeConnectStateSecret() {
  const secret = process.env.STRIPE_CONNECT_STATE_SECRET
    || process.env.JWT_SECRET
    || process.env.APP_SECRET
    || process.env.SESSION_SECRET;
  if (!secret) throw new AppError('Stripe Connect state signing is not configured.', 424, 'configuration_missing');
  return secret;
}

function createStripeConnectState(businessId, userId) {
  const nonce = crypto.randomBytes(24).toString('hex');
  const payload = JSON.stringify({
    businessId: String(businessId),
    userId: String(userId),
    ts: Date.now(),
    nonce,
  });
  const encoded = Buffer.from(payload).toString('base64url');
  const signature = crypto
    .createHmac('sha256', getStripeConnectStateSecret())
    .update(encoded)
    .digest('base64url');
  return { state: `${encoded}.${signature}`, nonce };
}

function verifyStripeConnectState(state) {
  if (typeof state !== 'string' || state.length > 4096 || state.split('.').length !== 2) return null;
  const [encoded, signature] = state.split('.', 2);
  const expected = crypto
    .createHmac('sha256', getStripeConnectStateSecret())
    .update(encoded)
    .digest('base64url');
  const expectedBuf = Buffer.from(expected);
  const providedBuf = Buffer.from(signature || '');
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (typeof payload?.businessId !== 'string' || !payload.businessId
        || typeof payload.userId !== 'string' || !payload.userId
        || !/^[a-f0-9]{48}$/.test(payload.nonce || '')) return null;
    const timestamp = Number(payload.ts);
    if (!Number.isFinite(timestamp) || timestamp <= 0 || timestamp > Date.now()
        || Date.now() - timestamp > STRIPE_STATE_MAX_AGE) return null;
    return {
      businessId: String(payload.businessId),
      userId: payload.userId,
      ts: timestamp,
      nonce: payload.nonce,
    };
  } catch {
    return null;
  }
}

async function stripeFormRequest(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(url === STRIPE_CONNECT_DEAUTHORIZE_URL
        ? { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}` } : {}),
    },
    signal: AbortSignal.timeout(15000),
    body: new URLSearchParams(body).toString(),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new AppError(
      data?.error_description || data?.error || 'Stripe request failed',
      502,
      'stripe_connect_request_failed',
      { stripe: data }
    );
    throw err;
  }
  return data;
}

async function stripeGetRequest(url) {
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
    },
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new AppError(
      data?.error?.message || data?.error_description || data?.error || 'Stripe request failed',
      502,
      'stripe_connect_request_failed',
      { stripe: data }
    );
    throw err;
  }
  return data;
}

function getStripeBusinessStatus({ stripe_account_id, stripe_charges_enabled, stripe_payouts_enabled, stripe_account_status }) {
  const accountId = stripe_account_id ? String(stripe_account_id).trim() : null;
  const chargesEnabled = !!stripe_charges_enabled;
  const payoutsEnabled = !!stripe_payouts_enabled;
  const accountStatus = stripe_account_status || null;
  return {
    accountId,
    chargesEnabled,
    payoutsEnabled,
    accountStatus,
    connected: Boolean(accountId),
    readyForCheckout: Boolean(accountId && chargesEnabled),
  };
}

function createApiKey() {
  return `oxs_live_${crypto.randomBytes(24).toString('hex')}`;
}

// Group 19 slice 4, G19-A15 (D-1375): the previous key stays usable
// for 24 hours after a regeneration. Long enough to rotate a deployed
// integration across timezones, short enough to bound a leaked old
// key; the overlap is enforced in the API-key middleware, not only here.
const API_KEY_GRACE_MS = 24 * 60 * 60 * 1000;

// BO-4: only a SHA-256 digest and the last four characters are stored. The key
// itself is shown once at generation and cannot be read back, so a database
// read never yields a usable credential.
function hashApiKey(key) {
  return crypto.createHash('sha256').update(String(key)).digest('hex');
}

async function upsertIntegrationConfig({
  businessId,
  type,
  name,
  userId,
  isConnected = false,
  isEnabled = true,
  config = {},
  dropConfigKeys = [],
  db = pool,
}) {
  const droppedKeys = dropConfigKeys.reduce(
    (expression, key) => `${expression} - '${String(key).replace(/[^a-z_]/gi, '')}'`,
    "COALESCE(business_integrations.config_json, '{}'::jsonb)"
  );
  const { rows } = await db.query(
    `INSERT INTO business_integrations
       (business_id, integration_type, integration_name, is_connected, is_enabled, config_json, created_by_id)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
     ON CONFLICT (business_id, integration_type)
     DO UPDATE SET
       integration_name = EXCLUDED.integration_name,
       is_connected = EXCLUDED.is_connected,
       is_enabled = EXCLUDED.is_enabled,
       config_json = (${droppedKeys}) || EXCLUDED.config_json,
       updated_at = NOW()
     RETURNING integration_type, is_connected, is_enabled, config_json, updated_at`,
    [businessId, type, name, isConnected, isEnabled, JSON.stringify(config), userId]
  );
  return rows[0];
}

/**
 * GET /businesses/:businessId/integrations
 * Returns a flat status object the frontend expects:
 * { stripe_connected, stripe_account_id, webhooks_enabled,
 *   sms_enabled, calendar_sync_enabled, api_key }
 */
async function getIntegrations(req, res, next) {
  const { businessId } = req.params;
  try {
    // Fetch all integration rows for this business
    const { rows } = await pool.query(
      `SELECT integration_type, integration_name, is_connected, is_enabled, config_json,
              last_sync_at, last_error
       FROM business_integrations
       WHERE business_id = $1`,
      [businessId]
    );
    const { rows: businessRows } = await pool.query(
      `SELECT stripe_account_id, stripe_charges_enabled, stripe_payouts_enabled, stripe_account_status
         FROM businesses
        WHERE id = $1`,
      [businessId]
    );

    const byType = {};
    for (const row of rows) {
      byType[row.integration_type] = row;
    }

    const stripe     = byType['stripe']          || {};
    const apiAccess  = byType['api_access']      || {};
    const sms        = byType['sms_notifications'] || {};
    const calendar   = byType['google_calendar'] || byType['outlook_calendar'] || {};

    // Check if there are any active webhooks for webhooks_enabled flag
    const webhookCount = await pool.query(
      `SELECT COUNT(*) AS cnt FROM business_webhooks
       WHERE business_id = $1 AND is_active = TRUE`,
      [businessId]
    );

    const apiConfig = apiAccess.config_json || {};
    // BO-4: new keys store only a digest and last4; rows written before the
    // hash migration may still carry a legacy plaintext key, of which only
    // the last four characters are ever read.
    const apiKeyLast4 = apiConfig.api_key_last4
      || (apiConfig.api_key ? String(apiConfig.api_key).slice(-4) : null);
    // M21b: never return the full API key on a read. The persistent DOM must
    // only ever see the masked form; the full key is returned once, at
    // (re)generation time, and the owner is told to store it securely.
    const apiKeyMasked = apiKeyLast4 ? `••••••••${apiKeyLast4}` : null;
    // Group 19 slice 4, G19-A15 (D-1375): the superseded key's masked
    // form and grace deadline ride the same response, so the hub can
    // tell the owner the old key still works and until when. An expired
    // grace reports null: the old key is already unusable.
    const previousExpiresAt = apiConfig.previous_api_key_expires_at || null;
    const previousInGrace = previousExpiresAt
      && Number.isFinite(new Date(previousExpiresAt).getTime())
      && new Date(previousExpiresAt).getTime() > Date.now();
    const previousApiKeyMasked = previousInGrace && apiConfig.previous_api_key_last4
      ? `••••••••${apiConfig.previous_api_key_last4}` : null;
    const businessStripe = getStripeBusinessStatus(businessRows[0] || {});
    const integrationStripeAccountId = (stripe.config_json && stripe.config_json.account_id) || null;
    const stripeAccountId = businessStripe.accountId || integrationStripeAccountId;
    const stripeConnected = Boolean(stripe.is_connected || businessStripe.connected || integrationStripeAccountId);

    // G19 slice 3 (962/963): per-integration health from the rows
    // themselves (last_sync_at/last_error are written by the Stripe
    // Connect callback and the ops connectivity test) plus a webhook
    // delivery summary from the delivery log, so the hub shows real
    // health instead of a static connected flag.
    const { rows: webhookHealthRows } = await pool.query(
      `SELECT COUNT(*) FILTER (WHERE d.created_at >= NOW() - INTERVAL '24 hours' AND d.completed_at IS NOT NULL) AS delivered_24h,
              COUNT(*) FILTER (WHERE d.created_at >= NOW() - INTERVAL '24 hours' AND d.completed_at IS NULL AND d.error_message IS NOT NULL) AS failed_24h,
              MAX(d.created_at) AS last_delivery_at,
              (SELECT d2.error_message
                 FROM webhook_delivery_log d2
                 JOIN business_webhooks w2 ON w2.id = d2.webhook_id
                WHERE w2.business_id::text = $1::text
                  AND d2.error_message IS NOT NULL
                ORDER BY d2.created_at DESC LIMIT 1) AS last_error
         FROM webhook_delivery_log d
         JOIN business_webhooks w ON w.id = d.webhook_id
        WHERE w.business_id::text = $1::text`,
      [businessId]
    );
    const webhookHealthRow = webhookHealthRows[0] || {};

    res.json({
      stripe_connected:       stripeConnected,
      stripe_account_id:      stripeAccountId,
      stripe_charges_enabled:  businessStripe.chargesEnabled,
      stripe_payouts_enabled:  businessStripe.payoutsEnabled,
      stripe_account_status:   businessStripe.accountStatus || (stripe.config_json && stripe.config_json.account_status) || null,
      stripe_ready_for_checkout: businessStripe.readyForCheckout,
      webhooks_enabled:       parseInt(webhookCount.rows[0].cnt, 10) > 0,
      sms_enabled:            !!(sms.is_enabled),
      calendar_sync_enabled:  !!(calendar.is_enabled || calendar.is_connected),
      calendar_setup_status:  (calendar.config_json && calendar.config_json.setup_status) || null,
      api_key_masked:        apiKeyMasked,
      previous_api_key_masked: previousApiKeyMasked,
      previous_api_key_expires_at: previousInGrace ? previousExpiresAt : null,
      integrations_health: rows.map((row) => ({
        integration_type: row.integration_type,
        integration_name: row.integration_name,
        is_connected: row.is_connected,
        is_enabled: row.is_enabled,
        last_sync_at: row.last_sync_at,
        last_error: row.last_error,
      })),
      webhook_health: {
        delivered_24h: parseInt(webhookHealthRow.delivered_24h, 10) || 0,
        failed_24h: parseInt(webhookHealthRow.failed_24h, 10) || 0,
        last_delivery_at: webhookHealthRow.last_delivery_at || null,
        last_error: webhookHealthRow.last_error || null,
      },
    });
  } catch (err) {
    if (err.code === '42P01') return res.status(503).json({ error: 'Business integration tables are not yet migrated.' });
    next(err);
  }
}

/**
 * POST /businesses/:businessId/integrations/api-key/regenerate
 * Creates a new business API key. Group 19 slice 4, G19-A15 (D-1375):
 * the previous key stays usable for a 24-hour grace window instead of
 * dying immediately, and the business owner is notified of the
 * rotation. The config upsert and the inventory rows commit in one
 * transaction, so a key can never work without an inventory row (or
 * vice versa). The owner notification and the audit row are
 * best-effort-after-commit and after-the-fact respectively, never on
 * the transaction: a notification failure must not undo a rotation.
 */
async function regenerateApiKey(req, res, next) {
  const { businessId } = req.params;

  try {
    const apiKey = createApiKey();
    const regeneratedAt = new Date();
    const graceUntil = new Date(regeneratedAt.getTime() + API_KEY_GRACE_MS);
    const { previousKeyHash, previousKeyLast4 } = await withTransaction(pool, async (client) => {
      const { rows: businessRows } = await client.query(
        'SELECT user_id FROM businesses WHERE id = $1',
        [businessId],
      );
      if (!businessRows.length) {
        throw new AppError('Business not found.', 404, 'not_found');
      }
      const { rows: existingRows } = await client.query(
        `SELECT config_json FROM business_integrations
          WHERE business_id = $1 AND integration_type = 'api_access'`,
        [businessId],
      );
      const previousConfig = (existingRows[0] && existingRows[0].config_json) || {};
      const previousHash = previousConfig.api_key_hash || null;
      const previousLast4 = previousConfig.api_key_last4 || null;
      const graceConfig = previousHash ? {
        previous_api_key_hash: previousHash,
        previous_api_key_last4: previousLast4,
        previous_api_key_expires_at: graceUntil.toISOString(),
      } : {};
      await upsertIntegrationConfig({
        businessId,
        type: 'api_access',
        name: TYPE_LABELS.api_access,
        userId: req.user.id,
        isConnected: true,
        isEnabled: true,
        dropConfigKeys: ['api_key', 'previous_api_key_hash', 'previous_api_key_last4', 'previous_api_key_expires_at'],
        config: {
          api_key_hash: hashApiKey(apiKey),
          api_key_last4: apiKey.slice(-4),
          ...graceConfig,
          regenerated_at: regeneratedAt.toISOString(),
          regenerated_by: req.user.id,
        },
        db: client,
      });
      await serviceAccountCredentials.recordBusinessApiKey(client, {
        businessId: Number(businessId),
        ownerUserId: businessRows[0].user_id,
        keyHash: hashApiKey(apiKey),
        keyLast4: apiKey.slice(-4),
        actorId: req.user.id,
        previousKeyHash: previousHash,
        graceUntil: previousHash ? graceUntil : null,
      });
      return { previousKeyHash: previousHash, previousKeyLast4: previousLast4 };
    }, 'regenerate_api_key');
    await logBusinessAction(req, {
      business_id: businessId,
      action: 'business.integration.api_key_regenerated',
      target_type: 'integration',
      target_id: 'api_access',
      after_state: {
        api_key_last4: apiKey.slice(-4),
        previous_api_key_last4: previousKeyLast4,
        grace_until: previousKeyHash ? graceUntil.toISOString() : null,
      },
    });
    await notifyBusinessApiKeyRegenerated({ businessId: Number(businessId), regeneratedAt });

    res.json({
      success: true,
      api_key: apiKey,
      grace_until: previousKeyHash ? graceUntil.toISOString() : null,
      previous_api_key_masked: previousKeyHash && previousKeyLast4
        ? `••••••••${previousKeyLast4}` : null,
      previous_api_key_expires_at: previousKeyHash ? graceUntil.toISOString() : null,
      message: previousKeyHash
        ? 'API key regenerated. Store it securely; the previous key remains valid for 24 hours.'
        : 'API key regenerated. Store it securely.',
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /businesses/:businessId/integrations/:integrationType
 * Supports lightweight business-managed integrations that do not require OAuth.
 */
async function updateIntegration(req, res, next) {
  const { businessId, integrationType } = req.params;
  const { enabled = true, setup_requested = false } = req.body || {};

  const supported = new Set(['sms_notifications', 'google_calendar']);
  if (!supported.has(integrationType)) {
    return res.status(400).json({ error: 'Unsupported integration type' });
  }

  try {
    const config = {};
    if (setup_requested) {
      config.setup_status = 'setup_requested';
      config.setup_requested_at = new Date().toISOString();
      config.setup_requested_by = req.user.id;
    }

    const row = await upsertIntegrationConfig({
      businessId,
      type: integrationType,
      name: TYPE_LABELS[integrationType],
      userId: req.user.id,
      isConnected: integrationType === 'sms_notifications' ? !!enabled : false,
      isEnabled: !!enabled,
      config,
    });

    await logBusinessAction(req, {
      business_id: businessId,
      action: 'business.integration.updated',
      target_type: 'integration',
      target_id: integrationType,
      after_state: { enabled: !!enabled, setup_requested: !!setup_requested },
    });
    res.json({
      success: true,
      integration_type: row.integration_type,
      is_enabled: row.is_enabled,
      is_connected: row.is_connected,
      config: row.config_json || {},
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /businesses/:businessId/webhooks
 * Returns array: [{ id, url, events, last_delivery_at, is_active,
 *   health, failed_count_24h, last_error, last_success_at }]
 * Health (962, D-1368) is derived from the delivery log per webhook.
 */
async function listWebhooks(req, res, next) {
  const { businessId } = req.params;
  try {
    // business_webhooks.business_id is cast to match — handle gracefully if table missing
    const { rows } = await pool.query(
      `SELECT w.id,
              w.webhook_url   AS url,
              w.event_types   AS events,
              w.is_active,
              w.webhook_secret_last4 AS secret_last4,
              MAX(d.created_at) AS last_delivery_at,
              MAX(d.completed_at) AS last_success_at,
              (SELECT d2.completed_at
                 FROM webhook_delivery_log d2
                WHERE d2.webhook_id = w.id
                ORDER BY d2.created_at DESC LIMIT 1) AS last_delivery_completed_at,
              (SELECT d3.error_message
                 FROM webhook_delivery_log d3
                WHERE d3.webhook_id = w.id
                ORDER BY d3.created_at DESC LIMIT 1) AS last_error,
              COUNT(*) FILTER (WHERE d.created_at >= NOW() - INTERVAL '24 hours'
                                 AND d.completed_at IS NULL
                                 AND d.error_message IS NOT NULL) AS failed_count_24h
       FROM business_webhooks w
       LEFT JOIN webhook_delivery_log d ON d.webhook_id = w.id
       WHERE w.business_id::text = $1::text
         AND w.is_active = TRUE
       GROUP BY w.id, w.webhook_url, w.event_types, w.is_active, w.webhook_secret_last4
       ORDER BY w.created_at DESC`,
      [businessId]
    );
    res.json(rows.map((row) => ({
      ...row,
      failed_count_24h: parseInt(row.failed_count_24h, 10) || 0,
      health: getWebhookHealth({
        lastDeliveryAt: row.last_delivery_at,
        lastDeliveryCompletedAt: row.last_delivery_completed_at,
        lastError: row.last_error,
        failedCount24h: row.failed_count_24h,
      }),
    })));
  } catch (err) {
    // Table may not exist yet — return empty array so UI doesn't crash
    if (err.code === '42P01') return res.json([]);
    next(err);
  }
}

/**
 * POST /businesses/:businessId/webhooks
 * Body: { url, events[] }
 */
async function createWebhook(req, res, next) {
  const { businessId } = req.params;
  const { url, events } = req.body;

  if (!url || !Array.isArray(events) || events.length === 0) {
    return res.status(400).json({ error: 'url and events are required' });
  }

  // G19-A1: only catalogued event types may be subscribed to. The catalog
  // is the set the owner UI offers (businessWebhookDispatcher
  // .WEBHOOK_EVENT_TYPES); an unknown type could never be emitted, so
  // accepting it would silently promise deliveries that never happen.
  const unknownEvents = events.filter(e => !WEBHOOK_EVENT_TYPES.includes(e));
  if (unknownEvents.length > 0) {
    return res.status(400).json({
      error: 'Unknown webhook event type',
      code: 'unknown_event_type',
      events: unknownEvents,
      known_events: WEBHOOK_EVENT_TYPES,
    });
  }

  // Basic URL validation
  try { new URL(url); } catch {
    return res.status(400).json({ error: 'Invalid URL format' });
  }
  if (!url.startsWith('https://')) {
    return res.status(400).json({ error: 'Webhook URL must use HTTPS' });
  }

  // SSRF guard: the target must resolve to public IPs only. DNS failures and
  // timeouts fail closed. Requires migration 622 (business_webhooks.pinned_ip).
  // Runs before any database write, so an internal target is refused with
  // no query at all.
  const safety = await assertPublicWebhookTarget(url);
  if (!safety.ok) {
    return res.status(400).json({
      error: 'Webhook URL must resolve to a public HTTPS endpoint',
      code: 'webhook_url_not_public',
      reason: safety.reason,
    });
  }
  const pinnedIp = safety.ips[0];

  // G19-A13: reject a duplicate active webhook for this business: same
  // URL with overlapping event types would deliver every matching event
  // twice. Inactive duplicates do not block (re-registering after a
  // disable is a legitimate flow) and disjoint event sets on the same
  // URL are allowed. Exact URL string match (D-1359).
  const { rows: duplicates } = await pool.query(
    `SELECT id FROM business_webhooks
      WHERE business_id::text = $1::text
        AND is_active = TRUE
        AND webhook_url = $2
        AND event_types && $3::varchar[]
      LIMIT 1`,
    [businessId, url, events]
  );
  if (duplicates.length > 0) {
    return res.status(409).json({
      error: 'A webhook for this URL already receives one of these events',
      code: 'webhook_duplicate',
    });
  }

  try {
    // G19-A4: the secret is stored encrypted at rest (D-1356), never in
    // plaintext. The plaintext is returned once, in this response, and is
    // never readable again afterwards.
    const minted = createWebhookSecret();
    // The NOT EXISTS guard repeats businessId, url and events as $9/$10/$11:
    // a parameter used both in the SELECT list (typed by the INSERT target
    // column) and in the subquery is deduced as two types and Postgres
    // refuses the statement (42P08).
    const insertSql = (cast) => `
      INSERT INTO business_webhooks
        (business_id, webhook_url, webhook_secret_encrypted, webhook_secret_hash,
         webhook_secret_last4, event_types, created_by_id, pinned_ip)
      SELECT ${cast}, $2, $3, $4, $5, $6, $7, $8
       WHERE NOT EXISTS (
         SELECT 1 FROM business_webhooks d
          WHERE d.business_id::text = $9::text
            AND d.is_active = TRUE
            AND d.webhook_url = $10::text
            AND d.event_types && $11::varchar[]
       )
      RETURNING id, webhook_url AS url, event_types AS events, is_active,
        webhook_secret_last4 AS secret_last4, created_at`;
    const insertParams = [businessId, url, minted.encrypted, minted.hash, minted.last4, events, req.user.id, pinnedIp, businessId, url, events];
    let rows;
    try {
      ({ rows } = await pool.query(insertSql('$1::text::integer'), insertParams));
    } catch (insertErr) {
      // Fallback: business_id might be UUID type in older DBs
      ({ rows } = await pool.query(insertSql('$1'), insertParams));
    }
    // The NOT EXISTS guard makes the duplicate check race-free: a
    // concurrent duplicate registration inserts zero rows instead of a
    // second webhook.
    if (!rows || rows.length === 0) {
      return res.status(409).json({
        error: 'A webhook for this URL already receives one of these events',
        code: 'webhook_duplicate',
      });
    }
    await logBusinessAction(req, {
      business_id: businessId,
      action: 'business.integration.webhook_created',
      target_type: 'webhook',
      target_id: rows[0]?.id,
      after_state: { url: new URL(url).origin, events },
    });
    res.status(201).json({ ...rows[0], webhook_secret: minted.secret });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /businesses/:businessId/webhooks/:webhookId
 */
async function deleteWebhook(req, res, next) {
  const { businessId, webhookId } = req.params;
  try {
    const { rowCount } = await pool.query(
      `UPDATE business_webhooks SET is_active = FALSE
       WHERE id = $1 AND business_id::text = $2::text`,
      [webhookId, businessId]
    );
    // WP-056: another business's (or an unknown) webhook id is a plain 404.
    if (!rowCount) return res.status(404).json({ error: 'Not found' });
    await logBusinessAction(req, {
      business_id: businessId,
      action: 'business.integration.webhook_deleted',
      target_type: 'webhook',
      target_id: webhookId,
    });
    res.json({ success: true });
  } catch (err) {
    if (err.code === '42P01') return res.json({ success: true });
    next(err);
  }
}

/**
 * POST /businesses/:businessId/webhooks/:webhookId/rotate
 * Owner-scoped secret rotation (G19-A4, D-1360): mints a new secret,
 * overwrites the encrypted value, hash and last4, and returns the new
 * secret once. The old secret stops working immediately because only
 * the new encrypted value is stored; nothing of the old secret remains
 * readable. The webhook must belong to this business.
 */
async function rotateWebhookSecret(req, res, next) {
  const { businessId, webhookId } = req.params;
  try {
    const { rows: owned } = await pool.query(
      `SELECT id FROM business_webhooks
        WHERE id = $1 AND business_id::text = $2::text`,
      [webhookId, businessId]
    );
    // WP-056: another business's (or an unknown) webhook id is a plain 404.
    if (!owned.length) return res.status(404).json({ error: 'Not found' });
    const minted = createWebhookSecret();
    const { rows } = await pool.query(
      `UPDATE business_webhooks
          SET webhook_secret_encrypted = $2,
              webhook_secret_hash = $3,
              webhook_secret_last4 = $4,
              webhook_secret = NULL,
              updated_at = NOW()
        WHERE id = $1
        RETURNING id, webhook_url AS url, event_types AS events, is_active,
          webhook_secret_last4 AS secret_last4`,
      [webhookId, minted.encrypted, minted.hash, minted.last4]
    );
    await logBusinessAction(req, {
      business_id: businessId,
      action: 'business.integration.webhook_secret_rotated',
      target_type: 'webhook',
      target_id: webhookId,
      after_state: { secret_last4: minted.last4 },
    });
    res.json({ success: true, ...rows[0], webhook_secret: minted.secret });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /businesses/:businessId/webhooks/:webhookId/test
 * Owner-scoped test-send (G19-A1): queues a synthetic webhook.test delivery
 * for the webhook. The row is marked is_test and is delivered by the normal
 * retry-worker path within ~2 minutes; this endpoint only queues it.
 * The webhook must belong to this business and be active.
 */
async function testWebhook(req, res, next) {
  const { businessId, webhookId } = req.params;
  try {
    const { rows: owned } = await pool.query(
      `SELECT id FROM business_webhooks
        WHERE id = $1 AND business_id::text = $2::text`,
      [webhookId, businessId]
    );
    // WP-056: another business's (or an unknown) webhook id is a plain 404.
    if (!owned.length) return res.status(404).json({ error: 'Not found' });
    const delivery = await enqueueTestDelivery({ webhookId });
    await logBusinessAction(req, {
      business_id: businessId,
      action: 'business.integration.webhook_test_sent',
      target_type: 'webhook',
      target_id: webhookId,
      after_state: { delivery_id: delivery.id, event_type: delivery.event_type },
    });
    res.status(201).json({ success: true, delivery: serializeDelivery(delivery) });
  } catch (err) {
    if (err && err.code === 'webhook_not_active') {
      return res.status(409).json({ error: 'Webhook is not active', code: 'webhook_not_active' });
    }
    if (err && err.code === 'webhook_not_found') {
      return res.status(404).json({ error: 'Not found' });
    }
    next(err);
  }
}

/**
 * GET /businesses/:businessId/webhooks/deliveries
 * Owner delivery history (971) with the failed-only view (972).
 * Owner-scoped: the JOIN to business_webhooks confines every row to
 * this business; a webhook_id naming another business's webhook is a
 * 404, never an empty list that would confirm or deny its existence
 * differently from the other owner endpoints (WP-056).
 *
 * Query: webhook_id, status (pending|delivered|failed, D-1353 derived),
 *   category (auth|provider|payload|timeout|config), event_type,
 *   is_test (true|false), page (default 1), limit (default 20, max 100).
 * Newest first. The list omits the payload (D-1370): the receipt
 * endpoint carries the full row; the list stays light.
 */
async function listDeliveries(req, res, next) {
  const { businessId } = req.params;
  const {
    webhook_id: webhookId,
    status,
    category,
    event_type: eventType,
    is_test: isTest,
    page: rawPage,
    limit: rawLimit,
  } = req.query || {};
  try {
    if (status !== undefined && !['pending', 'delivered', 'failed'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status filter', code: 'invalid_status' });
    }
    if (category !== undefined && !ERROR_CATEGORIES.includes(category)) {
      return res.status(400).json({ error: 'Invalid error category filter', code: 'invalid_category' });
    }
    let isTestValue = null;
    if (isTest !== undefined) {
      if (isTest === 'true') isTestValue = true;
      else if (isTest === 'false') isTestValue = false;
      else return res.status(400).json({ error: 'is_test must be true or false', code: 'invalid_is_test' });
    }
    const page = Math.max(1, Number.parseInt(rawPage, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(rawLimit, 10) || 20));

    if (webhookId !== undefined) {
      if (!UUID_RE.test(webhookId)) return res.status(404).json({ error: 'Not found' });
      const { rows: owned } = await pool.query(
        `SELECT id FROM business_webhooks
          WHERE id = $1 AND business_id::text = $2::text`,
        [webhookId, businessId]
      );
      if (!owned.length) return res.status(404).json({ error: 'Not found' });
    }

    const conditions = ['w.business_id::text = $1::text'];
    const params = [businessId];
    const add = (sql, value) => {
      params.push(value);
      conditions.push(sql.replace('$?', `$${params.length}`));
    };
    if (webhookId !== undefined) add('d.webhook_id = $?', webhookId);
    if (eventType !== undefined) add('d.event_type = $?', eventType);
    if (category !== undefined) add('d.error_category = $?', category);
    if (isTestValue !== null) add('d.is_test = $?', isTestValue);
    if (status === 'delivered') conditions.push('d.completed_at IS NOT NULL');
    if (status === 'failed') {
      conditions.push(`d.completed_at IS NULL AND (d.attempt_number >= ${MAX_WEBHOOK_ATTEMPTS} OR (d.next_retry_at IS NULL AND d.error_message IS NOT NULL))`);
    }
    if (status === 'pending') {
      conditions.push(`d.completed_at IS NULL AND NOT (d.attempt_number >= ${MAX_WEBHOOK_ATTEMPTS} OR (d.next_retry_at IS NULL AND d.error_message IS NOT NULL))`);
    }
    const where = `WHERE ${conditions.join(' AND ')}`;
    const listSql = `
      SELECT d.id, d.webhook_id, d.event_type, d.http_status_code, d.response_body,
             d.attempt_number, d.error_message, d.error_category, d.next_retry_at,
             d.completed_at, d.created_at, d.is_test, w.webhook_url
        FROM webhook_delivery_log d
        JOIN business_webhooks w ON w.id = d.webhook_id
       ${where}
       ORDER BY d.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    const countSql = `
      SELECT COUNT(*) AS total
        FROM webhook_delivery_log d
        JOIN business_webhooks w ON w.id = d.webhook_id
       ${where}`;
    const [{ rows }, countResult] = await Promise.all([
      pool.query(listSql, [...params, limit, (page - 1) * limit]),
      pool.query(countSql, params),
    ]);
    res.json({
      deliveries: rows.map((row) => {
        const { webhook_url: webhookUrl, ...deliveryFields } = row;
        return { ...serializeDelivery(deliveryFields), webhook_url: webhookUrl };
      }),
      total: parseInt(countResult.rows?.[0]?.total, 10) || 0,
      page,
      limit,
    });
  } catch (err) {
    if (err.code === '42P01') return res.json({ deliveries: [], total: 0, page: 1, limit: 20 });
    next(err);
  }
}

/**
 * GET /businesses/:businessId/webhooks/deliveries/:deliveryId
 * Per-delivery receipt (975): the delivery row is the durable record
 * and is exposed fully (payload included), plus the headers the shared
 * send path actually sends for it (Idempotency-Key and
 * X-OxSteed-Delivery-Id are the row id; X-OxSteed-Signature is
 * recomputed over the exact stored payload with the resolved secret).
 * Secrets never leave the server: only the masked last4 is returned.
 * Per-attempt timestamps do not exist to expose (D-1366): the log holds
 * one row per delivery, mutated per attempt, so the receipt shows the
 * attempt count with queued/completed/next-retry timestamps.
 */
async function getDeliveryReceipt(req, res, next) {
  const { businessId, deliveryId } = req.params;
  if (!UUID_RE.test(deliveryId || '')) {
    return res.status(400).json({ error: 'deliveryId must be a valid UUID', code: 'invalid_delivery_id' });
  }
  try {
    const { rows } = await pool.query(
      `SELECT d.*,
              w.webhook_url,
              w.is_active AS webhook_is_active,
              w.webhook_secret,
              w.webhook_secret_encrypted,
              w.webhook_secret_hash,
              w.webhook_secret_last4
         FROM webhook_delivery_log d
         JOIN business_webhooks w ON w.id = d.webhook_id
        WHERE d.id = $1 AND w.business_id::text = $2::text`,
      [deliveryId, businessId]
    );
    const row = rows[0];
    if (!row) return res.status(404).json({ error: 'Not found' });

    let headersSent = null;
    let signatureStatus = 'secret_unavailable';
    const secret = await resolveWebhookSecret(row);
    if (secret) {
      headersSent = buildDeliveryHeaders({
        deliveryId: row.id,
        eventType: row.event_type,
        body: JSON.stringify(row.payload),
        secret,
      });
      signatureStatus = 'signed';
    }

    const {
      webhook_secret: _webhookSecret,
      webhook_secret_encrypted: _webhookSecretEncrypted,
      webhook_secret_hash: _webhookSecretHash,
      webhook_url: webhookUrl,
      webhook_is_active: webhookIsActive,
      webhook_secret_last4: secretLast4,
      ...deliveryFields
    } = row;
    res.json({
      delivery: {
        ...serializeDelivery(deliveryFields),
        webhook_url: webhookUrl,
        webhook_is_active: webhookIsActive,
        secret_last4: secretLast4,
        headers_sent: headersSent,
        signature_status: signatureStatus,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /businesses/:businessId/webhooks/deliveries/:deliveryId/replay
 * Owner replay (973): re-attempts the SAME delivery row through the
 * shared signed send path, so the retry carries the same
 * Idempotency-Key (the row id, D-1357) and a new attempt number.
 * 404 across businesses; 409 when the row is already delivered, the
 * 8-attempt budget is exhausted, or the parent webhook is inactive.
 * Rate limiting (D-1364) is the backoff itself: a row still inside the
 * retry window the worker scheduled 409s replay_too_soon with the
 * seconds remaining, so an owner cannot hammer a receiver faster than
 * the worker would; each replay also consumes one attempt of the
 * budget. Admin replay (opsActionsController) stays as-is.
 */
async function replayDelivery(req, res, next) {
  const { businessId, deliveryId } = req.params;
  if (!UUID_RE.test(deliveryId || '')) {
    return res.status(400).json({ error: 'deliveryId must be a valid UUID', code: 'invalid_delivery_id' });
  }
  try {
    const { rows } = await pool.query(
      `SELECT d.*,
              w.webhook_url,
              w.custom_headers,
              w.timeout_seconds,
              w.pinned_ip,
              w.webhook_secret,
              w.webhook_secret_encrypted,
              w.webhook_secret_hash,
              w.webhook_secret_last4,
              w.is_active AS webhook_is_active
         FROM webhook_delivery_log d
         JOIN business_webhooks w ON w.id = d.webhook_id
        WHERE d.id = $1 AND w.business_id::text = $2::text`,
      [deliveryId, businessId]
    );
    const row = rows[0];
    if (!row) return res.status(404).json({ error: 'Not found' });
    if (row.completed_at) {
      return res.status(409).json({ error: 'Webhook delivery is already completed', code: 'already_completed' });
    }
    if (Number(row.attempt_number) >= MAX_WEBHOOK_ATTEMPTS) {
      return res.status(409).json({ error: 'Webhook delivery attempt budget is exhausted', code: 'webhook_attempts_exhausted' });
    }
    if (row.webhook_is_active === false) {
      return res.status(409).json({ error: 'Webhook is not active', code: 'webhook_not_active' });
    }
    if (row.next_retry_at && new Date(row.next_retry_at).getTime() > Date.now()) {
      const retryAfterSeconds = Math.ceil((new Date(row.next_retry_at).getTime() - Date.now()) / 1000);
      return res.status(409).json({
        error: 'Delivery is still in its retry backoff window',
        code: 'replay_too_soon',
        retry_after_seconds: retryAfterSeconds,
      });
    }

    const deliveryRow = {
      id: row.id,
      webhook_id: row.webhook_id,
      event_type: row.event_type,
      payload: row.payload,
      attempt_number: row.attempt_number,
    };
    const webhookRow = {
      webhook_url: row.webhook_url,
      custom_headers: row.custom_headers,
      timeout_seconds: row.timeout_seconds,
      pinned_ip: row.pinned_ip,
      is_active: row.webhook_is_active,
      webhook_secret: row.webhook_secret,
      webhook_secret_encrypted: row.webhook_secret_encrypted,
      webhook_secret_hash: row.webhook_secret_hash,
      webhook_secret_last4: row.webhook_secret_last4,
    };
    const updated = await attemptWebhookRedelivery(deliveryRow, webhookRow);
    await logBusinessAction(req, {
      business_id: businessId,
      action: 'business.integration.webhook_delivery_replayed',
      target_type: 'webhook_delivery',
      target_id: deliveryId,
      after_state: { attempt_number: updated ? updated.attempt_number : null, completed: Boolean(updated && updated.completed_at) },
    });
    res.json({ success: true, delivery: { ...serializeDelivery(updated), webhook_url: row.webhook_url } });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /businesses/:businessId/integrations/stripe/auth
 * Returns a Stripe Connect OAuth URL when platform credentials are configured.
 */
async function stripeAuthUrl(req, res, next) {
  const { businessId } = req.params;
  try {
    const clientId = process.env.STRIPE_CLIENT_ID;
    if (!clientId || !process.env.STRIPE_SECRET_KEY) {
      throw new AppError(
        'Stripe Connect is not configured for this environment.',
        424,
        'configuration_missing',
        { stripe: 'Set STRIPE_CLIENT_ID before starting Stripe Connect onboarding.' }
      );
    }

    const { state, nonce } = createStripeConnectState(businessId, req.user.id);
    const pending = { fingerprint: stateFingerprint(state), userId: String(req.user.id), expiresAt: Date.now() + STRIPE_STATE_MAX_AGE };
    // Store only a fingerprint; consume it atomically before exchanging a code.
    await pool.query(
      `INSERT INTO business_integrations
         (business_id, integration_type, integration_name, is_connected, is_enabled, created_by_id, config_json)
       VALUES ($1, 'stripe', 'Stripe Connect', FALSE, TRUE, $2, jsonb_build_object('stripe_oauth_pending', $3::jsonb))
       ON CONFLICT (business_id, integration_type) DO UPDATE SET
         config_json = COALESCE(business_integrations.config_json, '{}'::jsonb)
                       || jsonb_build_object('stripe_oauth_pending', $3::jsonb),
         updated_at = NOW()`,
      [businessId, req.user.id, JSON.stringify(pending)]
    );

    const redirectUri = encodeURIComponent(
      `${process.env.CLIENT_URL || process.env.APP_URL || 'http://localhost:3000'}/api/businesses/integrations/stripe/callback`
    );
    const authUrl = `${STRIPE_CONNECT_AUTHORIZE_URL}?response_type=code&client_id=${encodeURIComponent(clientId)}&scope=read_write&state=${encodeURIComponent(state)}&redirect_uri=${redirectUri}`;

    res.cookie(STRIPE_STATE_COOKIE, nonce, { ...stripeStateCookieOptions(), maxAge: STRIPE_STATE_MAX_AGE });
    res.json({ auth_url: authUrl });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /businesses/:businessId/integrations/stripe/callback
 * Stripe redirects here after the merchant approves access.
 */
async function stripeCallback(req, res, next) {
  let { businessId } = req.params;
  const {
    code,
    state,
    error,
    error_description: errorDescription,
    error_message: errorMessage,
  } = req.query || {};
  const appBaseUrl = process.env.CLIENT_URL || process.env.APP_URL || 'http://localhost:3000';

  try {
    const parsedState = verifyStripeConnectState(state);
    if (!parsedState || (businessId && parsedState.businessId !== String(businessId))
        || !stripeCookieMatches(req, parsedState.nonce)) {
      throw new AppError('Invalid Stripe Connect state', 403, 'stripe_connect_state_invalid');
    }
    businessId = parsedState.businessId;
    if (!error && (typeof code !== 'string' || !code)) {
      throw new AppError('Stripe authorization code is missing', 400, 'stripe_connect_code_missing');
    }
    if (!process.env.STRIPE_CLIENT_ID || !process.env.STRIPE_SECRET_KEY) {
      throw new AppError('Stripe Connect is not configured for this environment.', 424, 'configuration_missing');
    }

    const { rows: pendingRows } = await pool.query(
      `UPDATE business_integrations AS bi
          SET config_json = config_json - 'stripe_oauth_pending', updated_at = NOW()
        WHERE business_id::text = $1 AND integration_type = 'stripe'
          AND config_json->'stripe_oauth_pending'->>'fingerprint' = $2
          AND config_json->'stripe_oauth_pending'->>'userId' = $3
          AND (config_json->'stripe_oauth_pending'->>'expiresAt')::bigint > $4
          AND EXISTS (
            SELECT 1 FROM businesses b WHERE b.id = bi.business_id
              AND b.deleted_at IS NULL AND b.is_active IS NOT FALSE
              AND (b.user_id::text = $3 OR EXISTS (
                SELECT 1 FROM business_members bm WHERE bm.business_id = b.id
                  AND bm.member_id::text = $3 AND bm.role = 'owner' AND bm.status = 'active'
              ))
          )
        RETURNING business_id`,
      [businessId, stateFingerprint(state), parsedState.userId, Date.now()]
    );
    if (!pendingRows.length) {
      throw new AppError('Stripe Connect authorization expired or already used.', 403, 'stripe_connect_state_invalid');
    }
    res.clearCookie(STRIPE_STATE_COOKIE, stripeStateCookieOptions());
    if (error) {
      return res.redirect(
        `${appBaseUrl}/restaurants/merchant?stripe=error&businessId=${encodeURIComponent(businessId)}&message=${encodeURIComponent(errorDescription || errorMessage || error)}`
      );
    }

    const token = await stripeFormRequest(STRIPE_CONNECT_TOKEN_URL, {
      client_secret: process.env.STRIPE_CLIENT_SECRET || process.env.STRIPE_SECRET_KEY,
      code,
      grant_type: 'authorization_code',
    });
    const accountId = token.account_id || token.stripe_user_id || null;
    if (!accountId) {
      throw new AppError('Stripe did not return a connected account id', 502, 'stripe_connect_account_missing');
    }
    if (process.env.NODE_ENV === 'production' && token.livemode !== true) {
      throw new AppError('Stripe returned a test-mode account connection.', 502, 'stripe_connect_mode_mismatch');
    }

    const account = await stripeGetRequest(`${STRIPE_CONNECT_ACCOUNT_BASE_URL}/${encodeURIComponent(accountId)}`);
    const accountStatus = account.charges_enabled
      ? 'active'
      : (Array.isArray(account.requirements?.currently_due) && account.requirements.currently_due.length
        ? 'restricted'
        : 'pending');

    const configJson = {
      account_id: accountId,
      scope: token.scope || null,
      livemode: !!token.livemode,
      token_type: token.token_type || null,
      charges_enabled: !!account.charges_enabled,
      payouts_enabled: !!account.payouts_enabled,
      details_submitted: !!account.details_submitted,
      country: account.country || null,
      default_currency: account.default_currency || null,
      account_status: accountStatus,
      requirements: account.requirements || null,
      connected_at: new Date().toISOString(),
    };

    await withTransaction(pool, async client => {
      const { rows: ownerRows } = await client.query(
        `SELECT b.id FROM businesses b WHERE b.id::text = $1
           AND b.deleted_at IS NULL AND b.is_active IS NOT FALSE
           AND (b.user_id::text = $2 OR EXISTS (
             SELECT 1 FROM business_members bm WHERE bm.business_id = b.id
               AND bm.member_id::text = $2 AND bm.role = 'owner' AND bm.status = 'active'
           )) FOR UPDATE OF b`,
        [businessId, parsedState.userId]
      );
      if (!ownerRows.length) throw new AppError('Business owner access changed.', 403, 'business_role_required');
      await client.query(
      `INSERT INTO business_integrations
         (business_id, integration_type, integration_name, is_connected, is_enabled,
          auth_token, auth_refresh_token, auth_expires_at, config_json, created_by_id,
          last_sync_at, last_error)
       VALUES ($1, 'stripe', 'Stripe Connect', TRUE, TRUE, $2, $3, $4, $5::jsonb, NULL,
          NOW(), NULL)
       ON CONFLICT (business_id, integration_type)
       DO UPDATE SET
         integration_name = EXCLUDED.integration_name,
         is_connected = EXCLUDED.is_connected,
         is_enabled = EXCLUDED.is_enabled,
         auth_token = EXCLUDED.auth_token,
         auth_refresh_token = EXCLUDED.auth_refresh_token,
         auth_expires_at = EXCLUDED.auth_expires_at,
         config_json = COALESCE(business_integrations.config_json, '{}'::jsonb) || EXCLUDED.config_json,
         last_sync_at = NOW(),
         last_error = NULL,
         updated_at = NOW()`,
      [
        businessId,
        null,
        null,
        null,
        JSON.stringify(configJson),
      ]
    );

      await client.query(
      `UPDATE businesses
          SET stripe_account_id = $1,
              stripe_charges_enabled = $2,
              stripe_payouts_enabled = $3,
              stripe_account_status = $4,
              updated_at = NOW()
        WHERE id = $5`,
      [accountId, !!account.charges_enabled, !!account.payouts_enabled, accountStatus, businessId]
    );
      const { syncBusinessOAuthToRestaurantConnect } = require('../services/stripeConnectSoTService');
      await syncBusinessOAuthToRestaurantConnect(client, businessId);
    }, 'connect_business_stripe');

    return res.redirect(
      `${appBaseUrl}/restaurants/merchant?stripe=connected&businessId=${encodeURIComponent(businessId)}`
    );
  } catch (err) {
    if (err instanceof AppError) {
      return res.redirect(
        `${appBaseUrl}/restaurants/merchant?stripe=error&businessId=${encodeURIComponent(businessId || '')}&message=${encodeURIComponent(err.message)}`
      );
    }
    next(err);
  }
}

/**
 * POST /businesses/:businessId/integrations/stripe/disconnect
 */
async function stripeContinueSetup(req, res, next) {
  const { businessId } = req.params;
  try {
    if (!process.env.STRIPE_SECRET_KEY) {
      throw new AppError('Stripe Connect is not configured for this environment.', 424, 'configuration_missing');
    }
    const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
    const { rows } = await pool.query(
      `SELECT stripe_account_id, stripe_charges_enabled
         FROM businesses
        WHERE id = $1`,
      [businessId],
    );
    const accountId = rows[0]?.stripe_account_id ? String(rows[0].stripe_account_id).trim() : '';
    if (!accountId) {
      throw new AppError(
        'Connect Stripe before finishing setup.',
        409,
        'stripe_connect_not_linked',
      );
    }
    if (rows[0]?.stripe_charges_enabled) {
      return res.json({ success: true, already_ready: true, charges_enabled: true });
    }
    const loginLink = await stripe.accounts.createLoginLink(accountId);
    return res.json({
      success: true,
      url: loginLink.url,
      kind: 'login_link',
      charges_enabled: false,
    });
  } catch (err) {
    next(err instanceof AppError ? err : new AppError('Could not open Stripe setup', 502, 'stripe_continue_setup_failed'));
  }
}

async function disconnectStripe(req, res, next) {
  const { businessId } = req.params;
  try {
    const { rows: businessRows } = await pool.query(
      `SELECT b.stripe_account_id,
          EXISTS (SELECT 1 FROM businesses other
                    WHERE other.id <> b.id AND other.stripe_account_id = b.stripe_account_id) AS shared_connection
         FROM businesses b WHERE b.id = $1`,
      [businessId]
    );
    const businessStripeAccountId = businessRows[0]?.stripe_account_id || null;
    if (businessStripeAccountId) {
      if (businessRows[0].shared_connection) {
        throw new AppError('This Stripe account serves multiple businesses. Contact support before revoking its shared access.', 409, 'stripe_connect_shared_account');
      }
      if (!process.env.STRIPE_CLIENT_ID || !process.env.STRIPE_SECRET_KEY) {
        throw new AppError('Stripe Connect is not configured for this environment.', 424, 'configuration_missing');
      }
      // Stripe requires platform authentication. Do not report a successful
      // revocation or erase local evidence when the provider request fails.
      await stripeFormRequest(STRIPE_CONNECT_DEAUTHORIZE_URL, {
        client_id: process.env.STRIPE_CLIENT_ID,
        stripe_user_id: businessStripeAccountId,
      });
    }
    await withTransaction(pool, async client => {
      const { rows: current } = await client.query(
        'SELECT stripe_account_id FROM businesses WHERE id = $1 FOR UPDATE', [businessId]
      );
      if ((current[0]?.stripe_account_id || null) !== businessStripeAccountId) {
        throw new AppError('The Stripe connection changed. Reload before retrying.', 409, 'stripe_connect_changed');
      }
      await client.query(
      `UPDATE business_integrations
       SET is_connected = FALSE, auth_token = NULL, auth_refresh_token = NULL,
           config_json = NULL, updated_at = NOW()
       WHERE business_id = $1 AND integration_type = 'stripe'`,
      [businessId]
    );
      await client.query(
      `UPDATE businesses
          SET stripe_account_id = NULL,
              stripe_charges_enabled = FALSE,
              stripe_payouts_enabled = FALSE,
              stripe_account_status = NULL,
              updated_at = NOW()
        WHERE id = $1`,
      [businessId]
      );
    }, 'disconnect_business_stripe');
    await logBusinessAction(req, {
      business_id: businessId,
      action: 'business.integration.stripe_disconnected',
      target_type: 'integration',
      target_id: 'stripe',
      before_state: { stripe_account_id: businessStripeAccountId },
    });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getIntegrations,
  listWebhooks,
  listDeliveries,
  getDeliveryReceipt,
  replayDelivery,
  createWebhook,
  deleteWebhook,
  rotateWebhookSecret,
  testWebhook,
  regenerateApiKey,
  updateIntegration,
  stripeAuthUrl,
  stripeCallback,
  stripeContinueSetup,
  disconnectStripe
};
