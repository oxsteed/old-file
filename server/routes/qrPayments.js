// server/routes/qrPayments.js
// Scan-to-pay QR codes: helpers and business owners create payment codes,
// customers scan them and pay through Stripe Checkout on the owner's
// connected Stripe account (destination charge with application fee).
//
// POST   /api/qr-payments/codes              → create a payment code (auth)
// GET    /api/qr-payments/codes              → list my codes with totals (auth)
// PATCH  /api/qr-payments/codes/:id          → update a code (auth, owner)
// DELETE /api/qr-payments/codes/:id          → deactivate a code (auth, owner)
// GET    /api/qr-payments/pay/:code          → public pay-page data
// GET    /api/qr-payments/public/user/:userId/pay-code → public active pay link
// GET    /api/qr-payments/public/business/:businessId/pay-code → same, by business
// POST   /api/qr-payments/pay/:code/checkout → create Stripe Checkout Session
// GET    /api/qr-payments/pay/:code/receipt  → receipt data for success page

const express = require('express');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const router = express.Router();
const { scopeExempt } = require('../middleware/scopeGates');
const { resolveStripeTaxCode } = require('../pricing/pricingRegistry');
const { authenticate } = require('../middleware/auth');
const { isImpersonatedRequest } = require('../middleware/rejectImpersonated');
const { paymentsLimiter, strictLimiter, generalLimiter } = require('../middleware/rateLimiter');
const pool = require('../db');
const logger = require('../utils/logger');
const { calculateTier3Fees } = require('../utils/feeCalculator');
const { envFlagEnabled } = require('../middleware/featureFlags');

// Phase 5 — Credit Everywhere: QR Credit payments stay behind this flag
// (locked decision #10: wire behind flags before un-hide). Fail-closed.
function qrCreditEnabled() {
  // Access control center: env stays the hard switch; registry Off also
  // turns it off (platform-wide switch: QR payers are often guests).
  return envFlagEnabled('QR_CREDIT_ENABLED', false)
    && require('../services/access/featureRegistry').isLevelOn('qrCredit');
}

// Route-local Redis store option, mirroring server/middleware/rateLimiter.js.
// Falls back to in-memory when Redis is unavailable.
const redisClient = require('../utils/redis');
let RedisStore = null;
if (redisClient) {
  try {
    RedisStore = require('rate-limit-redis').default;
  } catch (err) {
    logger.warn('qrPayments: rate-limit-redis unavailable - using in-memory rate limits', { message: err.message });
  }
}

function createQrStoreOption(prefix) {
  if (redisClient && RedisStore) {
    return {
      store: new RedisStore({
        sendCommand: (...args) => redisClient.call(...args),
        prefix,
      }),
    };
  }
  return {};
}

// Public checkout limiter: POST /pay/:code/checkout has no authenticate
// middleware (shoppers are unauthenticated), so the shared paymentsLimiter
// never applies to it (its `skip: (req) => !req.user` skips every
// unauthenticated request). 20 checkouts per hour per IP.
const qrCheckoutLimiter = rateLimit({
  ...createQrStoreOption('rl:qr_checkout:'),
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 20,
  keyGenerator: (req) => req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many payment attempts. Please try again later.',
    retryAfter: '1 hour',
  },
});

const stripe = require('../practice/stripeClient.js').getStripeClient();

const MIN_AMOUNT_CENTS = 600;        // $6.00 (must exceed the $5.00 minimum platform fee)
const MAX_AMOUNT_CENTS = 10_000_000; // $100,000.00
const CODE_BYTES = 9;                // 9 bytes -> 12 base64url chars

function publicBaseUrl() {
  const base = process.env.PUBLIC_APP_URL || process.env.APP_URL || process.env.CLIENT_URL || '';
  return base.replace(/\/+$/, '');
}

// P1-299: without an absolute public URL, pay_url is relative (unscannable
// when printed) and Stripe rejects relative success/cancel URLs. Fail loudly
// at startup and refuse those requests with a clear 503 instead of a 500.
function hasAbsolutePublicUrl() {
  return /^https?:\/\/[^/]+/i.test(publicBaseUrl());
}
if (!hasAbsolutePublicUrl() && process.env.NODE_ENV === 'production') {
  logger.error('qrPayments: PUBLIC_APP_URL (or APP_URL/CLIENT_URL) is not an absolute URL; QR codes and checkout are disabled until it is set');
}
function publicUrlMissing(res) {
  return res.status(503).json({
    error: 'QR payments are temporarily unavailable. Please try again later.',
    code: 'qr_public_url_missing',
  });
}

function checkoutUnavailable(res) {
  return res.status(503).json({
    error: 'QR checkout is temporarily unavailable. Please try again later.',
    code: 'qr_checkout_unavailable',
  });
}

function normalizeCheckoutSession(session) {
  const id = typeof session?.id === 'string' ? session.id.trim() : '';
  const url = typeof session?.url === 'string' ? session.url.trim() : '';
  if (!id || !/^https:\/\//i.test(url)) return null;
  return { id, url };
}

function normalizeStoredCheckout(row) {
  const id = typeof row?.stripe_checkout_session_id === 'string'
    ? row.stripe_checkout_session_id.trim()
    : '';
  const url = typeof row?.checkout_url === 'string' ? row.checkout_url.trim() : '';
  if (!id || !/^https:\/\//i.test(url)) return null;
  return { id, url };
}

function parseAmountCents(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n)) return null;
  return n;
}

function isValidEmail(value) {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function recipientName(user) {
  const first = (user.first_name || '').trim();
  const lastInitial = (user.last_name || '').trim().charAt(0);
  if (!first) return 'OxSteed provider';
  return lastInitial ? `${first} ${lastInitial}.` : first;
}

async function getConnectAccount(userId) {
  const { rows } = await pool.query(
    'SELECT user_id, stripe_account_id, charges_enabled FROM connect_accounts WHERE user_id = $1',
    [userId]
  );
  return rows[0] || null;
}

// P1-302: payer-facing wording; the payer cannot fix the recipient's Stripe setup.
function recipientUnavailable(res) {
  return res.status(409).json({
    error: "This person can't accept card payments right now. Please try again later or pay them another way.",
    code: 'recipient_unavailable',
  });
}

function connectRequired(res) {
  return res.status(409).json({
    error: 'Connect your Stripe account before creating payment codes.',
    code: 'connect_required',
  });
}

// Creating or reactivating a scan-to-pay code is a professional receiving
// capability, not an account-type preference. Re-read effective access and
// canonical business ownership for every mutation; never infer authority from
// a role, mode, Connect account, or a client-provided business id.
async function requireQrPaymentOwner(req, res, next) {
  if (!req.user) return next();
  if (['admin', 'super_admin'].includes(req.user.role)) return next();
  try {
    const access = require('../services/access/accessService');
    const helper = await access.can(req.user.id, 'helper.offer_services');
    if (helper.allowed) {
      req.accessCapabilities = { ...(req.accessCapabilities || {}), 'helper.offer_services': true };
      return next();
    }

    // Business grants may be bound to a specific business, so evaluate them
    // against each canonical business owned by the caller. A draft, member
    // role, or arbitrary id is not enough to create a payment destination.
    const { rows: businesses } = await pool.query(
      `SELECT id FROM businesses
         WHERE user_id = $1 AND deleted_at IS NULL AND COALESCE(is_active, TRUE) = TRUE`,
      [req.user.id],
    );
    for (const business of businesses) {
      const decision = await access.can(req.user.id, 'business.own', {
        type: 'business', id: String(business.id),
      });
      if (decision.allowed) {
        req.accessCapabilities = { ...(req.accessCapabilities || {}), 'business.own': true };
        return next();
      }
    }

    return res.status(403).json({
      error: 'This needs approved helper or business access. Apply from Settings → Applications.',
      code: 'access_required',
      capability: ['helper.offer_services', 'business.own'],
    });
  } catch (error) {
    return next(error);
  }
}

function requireQrMutationAccess(req, res, next) {
  // Deactivation is a safe recovery action and must remain available after a
  // grant or business standing ends. Reactivation and all other edits still
  // require current professional access.
  const keys = req.body && typeof req.body === 'object' ? Object.keys(req.body) : [];
  if (req.method === 'PATCH' && req.body?.is_active === false && keys.every((key) => key === 'is_active')) {
    return next();
  }
  return requireQrPaymentOwner(req, res, next);
}

// QR code records contain private receiving links. Never let an authenticated
// account's code list or mutation response survive an account transition in a
// browser, service worker, or shared intermediary cache.
router.use('/codes', (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  res.set('Pragma', 'no-cache');
  res.set('X-Content-Type-Options', 'nosniff');
  next();
});

async function getActiveCode(code) {
  const { rows } = await pool.query(
    `SELECT c.id, c.owner_user_id, c.code, c.label, c.amount_cents, c.currency,
            u.first_name, u.last_name
       FROM qr_payment_codes c
       JOIN users u ON u.id = c.owner_user_id
      WHERE c.code = $1
        AND c.is_active = TRUE
        AND u.deleted_at IS NULL
        AND u.is_active = TRUE
        AND u.email_verified = TRUE
        AND u.onboarding_completed = TRUE`,
    [code]
  );
  return rows[0] || null;
}

function codeNotFound(res) {
  // Unknown and inactive codes share one response so scanners
  // cannot distinguish deactivated codes from mistyped ones.
  return res.status(404).json({
    error: 'This payment link is not available.',
    code: 'not_found',
  });
}

// ── Create a payment code ────────────────────────────────────────
router.post('/codes', authenticate, requireQrPaymentOwner, paymentsLimiter, async (req, res, next) => {
  try {
    if (!hasAbsolutePublicUrl()) return publicUrlMissing(res);
    const rawCurrency = req.body?.currency ?? 'USD';
    const currency = typeof rawCurrency === 'string' ? rawCurrency.toLowerCase() : '';
    if (currency !== 'usd' && !(currency === 'htg' && process.env.QR_HTG_CREATION_ENABLED === 'true')) {
      return res.status(400).json({ code:'invalid_currency', error:'Select an available currency.' });
    }
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    if (!label) {
      return res.status(400).json({ error: 'A label is required.', code: 'label_required' });
    }
    if (label.length > 80) {
      return res.status(400).json({
        error: 'The label must be 80 characters or fewer.',
        code: 'label_too_long',
      });
    }

    const amountCents = parseAmountCents(req.body?.amount_cents);
    if (req.body?.amount_cents !== undefined && req.body?.amount_cents !== null && req.body?.amount_cents !== '') {
      if (amountCents === null || amountCents < MIN_AMOUNT_CENTS) {
        return res.status(400).json({
          error: `A fixed amount must be at least ${currency.toUpperCase()} ${(MIN_AMOUNT_CENTS / 100).toFixed(2)}. Leave it empty for an open amount.`,
          code: 'invalid_amount',
        });
      }
    }

    const connect = await getConnectAccount(req.user.id);
    if (!connect || !connect.charges_enabled) return connectRequired(res);

    // Short URL-safe code; retry on the (unlikely) unique collision.
    let row = null;
    for (let attempt = 0; attempt < 3 && !row; attempt += 1) {
      const code = crypto.randomBytes(CODE_BYTES).toString('base64url');
      try {
        const { rows } = await pool.query(
          `INSERT INTO qr_payment_codes (owner_user_id, code, label, amount_cents, currency)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, code, label, amount_cents, currency, is_active, created_at`,
          [req.user.id, code, label, amountCents, currency]
        );
        row = rows[0];
      } catch (err) {
        if (err.code !== '23505' || attempt === 2) throw err;
      }
    }

    // Return the full code object (same shape as the list endpoint) so the
    // setup page can render and toggle the new card without a refetch.
    return res.status(201).json({
      code: {
        ...row,
        pay_url: `${publicBaseUrl()}/pay/${row.code}`,
        total_received_cents: 0,
        succeeded_count: 0,
      },
    });
  } catch (err) {
    logger.error('qrPayments: create code failed', { userId: req.user?.id, error: err.message });
    return next(err);
  }
});

// ── List my codes with succeeded totals ──────────────────────────
router.get('/codes', authenticate, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT c.id, c.code, c.label, c.amount_cents, c.currency, c.is_active,
              c.created_at, c.deactivated_at,
              COALESCE(SUM(p.amount_cents) FILTER (WHERE p.status IN ('succeeded', 'paid')), 0)::int
                AS total_received_cents,
              COUNT(p.id) FILTER (WHERE p.status IN ('succeeded', 'paid'))::int AS succeeded_count
         FROM qr_payment_codes c
         LEFT JOIN qr_payments p ON p.qr_code_id = c.id
        WHERE c.owner_user_id = $1
        GROUP BY c.id
        ORDER BY c.created_at DESC`,
      [req.user.id]
    );
    return res.json({
      ...(process.env.QR_HTG_CREATION_ENABLED === 'true' ? { htgEnabled: true } : {}),
      codes: rows.map((r) => ({
        ...r,
        pay_url: `${publicBaseUrl()}/pay/${r.code}`,
      })),
    });
  } catch (err) {
    logger.error('qrPayments: list codes failed', { userId: req.user?.id, error: err.message });
    return next(err);
  }
});

// ── Update a code (owner only) ────────────────────────────────────
router.patch('/codes/:id', authenticate, requireQrMutationAccess, paymentsLimiter, async (req, res, next) => {
  try {
    const { rows: existing } = await pool.query(
      'SELECT id FROM qr_payment_codes WHERE id = $1 AND owner_user_id = $2',
      [req.params.id, req.user.id]
    );
    if (!existing[0]) {
      return res.status(404).json({ error: 'Payment code not found.', code: 'not_found' });
    }

    const updates = [];
    const values = [];
    let idx = 1;

    if (req.body?.label !== undefined) {
      const label = typeof req.body.label === 'string' ? req.body.label.trim() : '';
      if (!label || label.length > 80) {
        return res.status(400).json({
          error: 'The label must be between 1 and 80 characters.',
          code: 'invalid_label',
        });
      }
      updates.push(`label = $${idx++}`);
      values.push(label);
    }

    if (req.body?.amount_cents !== undefined) {
      const amountCents = parseAmountCents(req.body.amount_cents);
      if (req.body.amount_cents !== null && req.body.amount_cents !== '' && (amountCents === null || amountCents < MIN_AMOUNT_CENTS)) {
        return res.status(400).json({
          error: `A fixed amount must be at least ${(MIN_AMOUNT_CENTS / 100).toFixed(2)}. Use null for an open amount.`,
          code: 'invalid_amount',
        });
      }
      updates.push(`amount_cents = $${idx++}`);
      values.push(amountCents);
    }

    if (req.body?.is_active !== undefined) {
      const isActive = req.body.is_active === true;
      updates.push(`is_active = $${idx++}`);
      values.push(isActive);
      updates.push(isActive ? 'deactivated_at = NULL' : 'deactivated_at = NOW()');
    }

    if (!updates.length) {
      return res.status(400).json({ error: 'Nothing to update.', code: 'no_changes' });
    }

    updates.push('updated_at = NOW()');
    values.push(req.params.id, req.user.id);
    const { rows } = await pool.query(
      `UPDATE qr_payment_codes
          SET ${updates.join(', ')}
        WHERE id = $${idx++} AND owner_user_id = $${idx++}
        RETURNING id, code, label, amount_cents, currency, is_active, updated_at`,
      values
    );
    const row = rows[0];
    // Same { code: {...} } envelope as create/list so the client's
    // `data?.code || data` picks up the object (with is_active) every time.
    return res.json({ code: { ...row, pay_url: `${publicBaseUrl()}/pay/${row.code}` } });
  } catch (err) {
    logger.error('qrPayments: update code failed', { userId: req.user?.id, error: err.message });
    return next(err);
  }
});

// ── Deactivate a code (owner only, soft delete) ──────────────────
router.delete('/codes/:id', authenticate, paymentsLimiter, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `UPDATE qr_payment_codes
          SET is_active = FALSE, deactivated_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND owner_user_id = $2
        RETURNING id`,
      [req.params.id, req.user.id]
    );
    if (!rows[0]) {
      return res.status(404).json({ error: 'Payment code not found.', code: 'not_found' });
    }
    return res.json({ id: rows[0].id, is_active: false });
  } catch (err) {
    logger.error('qrPayments: deactivate code failed', { userId: req.user?.id, error: err.message });
    return next(err);
  }
});

// ── Public: a user's active pay link (powers "Pay now" on bookings/profiles)
// Returns the most recently created active code, or { pay_url: null }.
// Pay links are public shareable URLs, so revealing that a user accepts
// QR payments exposes nothing beyond what the link itself shows.
router.get('/public/user/:userId/pay-code', strictLimiter, async (req, res, next) => {
  try {
    const userId = String(req.params.userId || '');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
      return res.status(400).json({ error: 'Invalid user id.', code: 'invalid_user_id' });
    }
    const { rows } = await pool.query(
      `SELECT code, label
         FROM qr_payment_codes q
         JOIN users u ON u.id = q.owner_user_id
        WHERE q.owner_user_id = $1
          AND q.is_active = TRUE
          AND u.deleted_at IS NULL
          AND u.is_active = TRUE
          AND u.email_verified = TRUE
          AND u.onboarding_completed = TRUE
        ORDER BY q.created_at DESC
        LIMIT 1`,
      [userId]
    );
    if (!rows[0]) return res.json({ pay_url: null });
    return res.json({
      pay_url: `${publicBaseUrl()}/pay/${rows[0].code}`,
      code: rows[0].code,
      label: rows[0].label,
    });
  } catch (err) {
    logger.error('qrPayments: public pay-code lookup failed', { error: err.message });
    return next(err);
  }
});

// ── Public: a BUSINESS's pay link (GV-5: the public business payload no
// longer carries the owner's user id). Resolves the owner server-side behind
// the public business visibility gate; the owner id is never returned.
router.get('/public/business/:businessId/pay-code', strictLimiter, scopeExempt('public-storefront'), async (req, res, next) => {
  try {
    const { resolvePublicBusinessOwner, parseBusinessId } = require('../services/businessPublicOwner');
    if (!parseBusinessId(req.params.businessId)) {
      return res.status(400).json({ error: 'Invalid business id.', code: 'invalid_business_id' });
    }
    const resolved = await resolvePublicBusinessOwner(req.params.businessId);
    if (!resolved) return res.status(404).json({ error: 'Business not found.', code: 'not_found' });
    const { rows } = await pool.query(
      `SELECT code, label
         FROM qr_payment_codes
        WHERE owner_user_id = $1 AND is_active = TRUE
        ORDER BY created_at DESC
        LIMIT 1`,
      [resolved.ownerId]
    );
    if (!rows[0]) return res.json({ pay_url: null });
    return res.json({
      pay_url: `${publicBaseUrl()}/pay/${rows[0].code}`,
      code: rows[0].code,
      label: rows[0].label,
    });
  } catch (err) {
    logger.error('qrPayments: public business pay-code lookup failed', { error: err.message });
    return next(err);
  }
});

// ── Public pay-page data ─────────────────────────────────────────
router.get('/pay/:code', strictLimiter, async (req, res, next) => {
  try {
    const code = await getActiveCode(req.params.code);
    if (!code) return codeNotFound(res);
    return res.json({
      label: code.label,
      amount_cents: code.amount_cents,
      currency: code.currency,
      recipient_name: recipientName(code),
      ready: true,
      // P1-303: lets the pay page offer OxSteed Credit when the rail is on.
      credit_enabled: qrCreditEnabled(),
    });
  } catch (err) {
    logger.error('qrPayments: pay lookup failed', { error: err.message });
    return next(err);
  }
});

// ── Create a Stripe Checkout Session for a code ──────────────────
// Review P3-7-F12: this public checkout is intentionally NOT gated by
// FEATURE_PAYMENTS_ENABLED. That flag governs the PLATFORM (escrow/job)
// payment surface; QR codes are direct helper/business Stripe charges with
// no platform escrow, a standalone shipped product. Gating it here would
// silently disable that product whenever the platform flag is off. Abuse
// protection is the dedicated per-IP qrCheckoutLimiter above. See
// services/paymentLayerFlags.js for the documented flag scope.
router.post('/pay/:code/checkout', qrCheckoutLimiter, async (req, res, next) => {
  try {
    const clientRequestId = String(
      req.get('Idempotency-Key') || req.body?.client_request_id || ''
    ).trim();
    if (!/^[A-Za-z0-9:._-]{8,120}$/.test(clientRequestId)) {
      return res.status(400).json({
        error: 'A valid checkout request ID is required. Please try again.',
        code: 'idempotency_key_required',
      });
    }

    const code = await getActiveCode(req.params.code);
    if (!code) return codeNotFound(res);

    let amountCents = code.amount_cents;
    if (amountCents === null || amountCents === undefined) {
      amountCents = parseAmountCents(req.body?.amount_cents);
    }
    if (amountCents === null || amountCents < MIN_AMOUNT_CENTS || amountCents > MAX_AMOUNT_CENTS) {
      return res.status(400).json({
        error: `Enter an amount between ${(MIN_AMOUNT_CENTS / 100).toFixed(2)} and ${(MAX_AMOUNT_CENTS / 100).toFixed(2)} ${code.currency.toUpperCase()}.`,
        code: 'invalid_amount',
      });
    }

    let payerEmail = null;
    if (req.body?.payer_email !== undefined && req.body?.payer_email !== null && req.body?.payer_email !== '') {
      if (!isValidEmail(req.body.payer_email)) {
        return res.status(400).json({ error: 'Enter a valid email address.', code: 'invalid_email' });
      }
      payerEmail = req.body.payer_email.trim();
    }

    // Phase 5 — Credit Everywhere: pay with OxSteed Credit instead of card.
    // The QR merchant must be an enrolled Credit participant
    // (type=qr_merchant, subject=code owner).
    if (String(req.body?.payment_method || '').toLowerCase() === 'credit') {
      if (!qrCreditEnabled()) {
        return res.status(503).json({
          error: 'Paying with OxSteed Credit is not available yet.',
          code: 'feature_disabled',
        });
      }
      // Audit finding 1: this public route carries no auth middleware, so the
      // adapter's isImpersonated flag can never be set here. Block
      // impersonated sessions explicitly (self-sufficient token-claim check)
      // before the victim's Credit can be spent.
      if (isImpersonatedRequest(req)) {
        return res.status(403).json({
          error: 'Impersonated sessions cannot perform this action.',
          code: 'impersonation_blocked',
        });
      }
      return payQrWithCredit(req, res, next, code, { amountCents, payerEmail, clientRequestId });
    }

    const connect = await getConnectAccount(code.owner_user_id);
    if (!connect || !connect.charges_enabled) return recipientUnavailable(res);
    if (!hasAbsolutePublicUrl()) return publicUrlMissing(res);

    const requestFingerprint = crypto
      .createHash('sha256')
      .update(JSON.stringify({ amount_cents: amountCents, payer_email: payerEmail, currency: code.currency || 'usd' }))
      .digest('hex');

    const { rows: previousAttempts } = await pool.query(
      `SELECT stripe_checkout_session_id, checkout_url, status, request_fingerprint
         FROM qr_payments
        WHERE qr_code_id = $1 AND client_request_id = $2
        LIMIT 1`,
      [code.id, clientRequestId],
    );
    if (previousAttempts[0]) {
      if (previousAttempts[0].request_fingerprint && previousAttempts[0].request_fingerprint !== requestFingerprint) {
        return res.status(409).json({
          error: 'This checkout request ID was already used for different payment details.',
          code: 'idempotency_key_conflict',
        });
      }
      const previousCheckout = normalizeStoredCheckout(previousAttempts[0]);
      if (!previousCheckout) return checkoutUnavailable(res);
      return res.json({
        url: previousCheckout.url,
        session_id: previousCheckout.id,
        status: previousAttempts[0].status,
        idempotent: true,
      });
    }

    const fees = calculateTier3Fees(amountCents, 'qr');
    const baseUrl = publicBaseUrl();

    const session = await stripe.checkout.sessions.create(
      {
        mode: 'payment',
        payment_method_types: ['card'],
        line_items: [
          {
            price_data: {
              currency: code.currency || 'usd',
              // QR codes price a service today (Tier 3 fee model); the code
              // carries no product/food category, so service is explicit here
              // rather than inherited from the account preset.
              product_data: { name: code.label, tax_code: resolveStripeTaxCode('service') },
              unit_amount: amountCents,
            },
            quantity: 1,
          },
        ],
        payment_intent_data: {
          // QR is 0% at launch: omit the application fee entirely at 0.
          ...(fees.application_fee_cents > 0 ? { application_fee_amount: fees.application_fee_cents } : {}),
          metadata: {
            qr_payment: 'true',
            qr_code_id: code.id,
          },
        },
        customer_email: payerEmail || undefined,
        success_url: `${baseUrl}/pay/${code.code}/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${baseUrl}/pay/${code.code}`,
        metadata: {
          qr_payment: 'true',
          qr_code_id: code.id,
          amount_cents: String(amountCents),
        },
      },
      {
        stripeAccount: connect.stripe_account_id,
        idempotencyKey: `qr-checkout:${code.id}:${clientRequestId}`,
      }
    );

    const checkout = normalizeCheckoutSession(session);
    if (!checkout) return checkoutUnavailable(res);

    const { rows: inserted } = await pool.query(
      `INSERT INTO qr_payments
         (qr_code_id, stripe_checkout_session_id, amount_cents, platform_fee_cents, status, payer_email, client_request_id, checkout_url, request_fingerprint)
       VALUES ($1, $2, $3, $4, 'pending', $5, $6, $7, $8)
       ON CONFLICT (qr_code_id, client_request_id) DO NOTHING
       RETURNING stripe_checkout_session_id, checkout_url, status`,
      [code.id, checkout.id, amountCents, fees.application_fee_cents, payerEmail, clientRequestId, checkout.url, requestFingerprint]
    );

    if (inserted[0]) return res.json({ url: inserted[0].checkout_url, session_id: inserted[0].stripe_checkout_session_id });

    // Another request with the same key won the insert race. Replay the
    // durable result instead of returning a second checkout attempt.
    const { rows: raced } = await pool.query(
      `SELECT stripe_checkout_session_id, checkout_url, status, request_fingerprint
         FROM qr_payments
        WHERE qr_code_id = $1 AND client_request_id = $2
        LIMIT 1`,
      [code.id, clientRequestId],
    );
    if (!raced[0]) {
      return res.status(503).json({ error: 'Checkout is still being prepared. Please retry.', code: 'checkout_reconciliation_required' });
    }
    if (raced[0].request_fingerprint && raced[0].request_fingerprint !== requestFingerprint) {
      return res.status(409).json({
        error: 'This checkout request ID was already used for different payment details.',
        code: 'idempotency_key_conflict',
      });
    }
    const racedCheckout = normalizeStoredCheckout(raced[0]);
    if (!racedCheckout) return checkoutUnavailable(res);
    return res.json({
      url: racedCheckout.url,
      session_id: racedCheckout.id,
      status: raced[0].status,
      idempotent: true,
    });
  } catch (err) {
    logger.error('qrPayments: checkout failed', { code: req.params.code, error: err.message });
    return next(err);
  }
});

// ── Receipt data for the success page ────────────────────────────
async function reconcilePendingQrSession(sessionId, ownerUserId) {
  const connect = await getConnectAccount(ownerUserId);
  if (!connect?.stripe_account_id) return 'pending';
  const session = await stripe.checkout.sessions.retrieve(sessionId, { stripeAccount: connect.stripe_account_id });
  if (session?.payment_status === 'paid') {
    const { applyQrPaymentSucceeded } = require('../controllers/webhookController');
    await applyQrPaymentSucceeded(session);
    const { rows } = await pool.query(
      'SELECT status FROM qr_payments WHERE stripe_checkout_session_id = $1',
      [sessionId]
    );
    return rows[0]?.status || 'pending';
  }
  if (session?.status === 'expired') {
    await pool.query(
      `UPDATE qr_payments SET status = 'expired' WHERE stripe_checkout_session_id = $1 AND status = 'pending'`,
      [sessionId]
    );
    return 'expired';
  }
  return 'pending';
}

router.get('/pay/:code/receipt', generalLimiter, async (req, res, next) => {
  try {
    const sessionId = typeof req.query?.session_id === 'string' ? req.query.session_id.trim() : '';
    if (!sessionId) {
      return res.status(400).json({ error: 'A session id is required.', code: 'session_required' });
    }
    const { rows } = await pool.query(
      `SELECT p.status, p.amount_cents, p.created_at, c.label, c.currency, c.owner_user_id,
              u.first_name, u.last_name
         FROM qr_payments p
         JOIN qr_payment_codes c ON c.id = p.qr_code_id
         JOIN users u ON u.id = c.owner_user_id
        WHERE p.stripe_checkout_session_id = $1 AND c.code = $2`,
      [sessionId, req.params.code]
    );
    if (!rows[0]) {
      return res.status(404).json({ error: 'Receipt not found.', code: 'not_found' });
    }
    let status = rows[0].status;
    // P1-298: a pending row is reconciled straight from Stripe (the session
    // lives on the payee's connected account), so a delayed or missing
    // webhook no longer strands the payer on "still confirming".
    if (status === 'pending') {
      status = await reconcilePendingQrSession(sessionId, rows[0].owner_user_id).catch((err) => {
        logger.warn('qrPayments: receipt reconcile failed', { error: err.message });
        return 'pending';
      });
    }
    return res.json({
      status,
      amount_cents: rows[0].amount_cents,
      currency: rows[0].currency || 'USD',
      label: rows[0].label,
      recipient_name: recipientName(rows[0]),
      created_at: rows[0].created_at,
    });
  } catch (err) {
    logger.error('qrPayments: receipt lookup failed', { error: err.message });
    return next(err);
  }
});

/**
 * Phase 5 — Credit Everywhere: pay a QR code with OxSteed Credit.
 *
 * The QR merchant (code owner) must be an enrolled Credit participant
 * (type=qr_merchant). Uses the shared spend adapter (surface=qr,
 * mode=debit). Signed-in customers only (security review F-01); the code
 * owner and their business members can never pay their own code.
 */
// Security review F-01: a QR merchant (the code owner, or an active member
// of a business the owner runs) must never pay their own code with Credit.
// Self-payment turns the payer's stored value into the merchant's payable,
// which can then be cashed out in a loop.
async function isQrSelfPayment(payerId, ownerUserId) {
  if (String(payerId) === String(ownerUserId)) return true;
  const { rows } = await pool.query(
    `SELECT 1
       FROM business_members bm
       JOIN businesses b ON b.id = bm.business_id
      WHERE b.user_id = $1 AND bm.member_id = $2 AND bm.status = 'active'
      LIMIT 1`,
    [ownerUserId, payerId]
  );
  return rows.length > 0;
}

async function payQrWithCredit(req, res, next, code, { amountCents, payerEmail, clientRequestId }) {
  try {
    const { spendWithCredit } = require('../services/creditSpendAdapter');
    // Security review F-01/F-02: Credit is spent only by a signed-in
    // customer whose session passed the full optional-auth checks
    // (parseAuthIdentity sets req.user only for a live, active, unrestricted
    // session). Guests pay by card; there is no platform-funded guest spend.
    const customerId = req.user?.id || null;
    if (!customerId) {
      return res.status(401).json({
        error: 'Sign in to pay with OxSteed Credit.',
        code: 'credit_sign_in_required',
      });
    }
    if (await isQrSelfPayment(customerId, code.owner_user_id)) {
      return res.status(403).json({
        error: 'You cannot pay your own payment code with OxSteed Credit.',
        code: 'credit_self_payment_blocked',
      });
    }

    const result = await spendWithCredit({
      participantRef: { type: 'qr_merchant', subjectId: String(code.owner_user_id) },
      customerId,
      amountCents,
      currency: code.currency || 'USD',
      surface: 'qr',
      mode: 'debit',
      referenceType: 'qr_payment',
      referenceId: `${code.id}:${clientRequestId}`,
      idempotencyKey: `qr-credit:${code.id}:${clientRequestId}`,
      isImpersonated: Boolean(req.isImpersonated),
      requestIp: req.ip || null,
      metadata: { qrCode: code.code, label: code.label, payerEmail: payerEmail || null },
    });

    // Record the Credit payment alongside Stripe rows for unified receipts.
    // P1-303: the insert is no longer fire-and-forget. A conflict means this
    // request ID was already recorded; report that row's real state instead
    // of claiming a fresh 'paid'.
    const { rows: inserted } = await pool.query(
      `INSERT INTO qr_payments
         (qr_code_id, amount_cents, platform_fee_cents, status, payer_email,
          client_request_id, checkout_url, request_fingerprint, payment_method)
       VALUES ($1, $2, 0, 'paid', $3, $4, $5, $6, 'oxsteed_credit')
       ON CONFLICT (qr_code_id, client_request_id) DO NOTHING
       RETURNING id, qr_code_id, amount_cents`,
      [code.id, amountCents, payerEmail, clientRequestId, null,
       crypto.createHash('sha256').update(`credit:${code.id}:${amountCents}`).digest('hex')]
    );
    let status = 'paid';
    let idempotent = false;
    if (inserted[0]) {
      await require('../services/qrPaymentNotifications').notifyQrPayee(inserted[0]).catch((err) => {
        logger.warn('qrPayments: payee notification failed', { error: err.message });
      });
    } else {
      idempotent = true;
      const { rows: existing } = await pool.query(
        `SELECT status, payment_method FROM qr_payments WHERE qr_code_id = $1 AND client_request_id = $2`,
        [code.id, clientRequestId]
      );
      if (existing[0] && existing[0].payment_method !== 'oxsteed_credit') {
        return res.status(409).json({
          error: 'This checkout request ID was already used for a card payment.',
          code: 'idempotency_key_conflict',
        });
      }
      status = existing[0]?.status || 'paid';
    }

    return res.json({
      ok: true,
      payment_method: 'oxsteed_credit',
      status,
      idempotent,
      idempotencyKey: result.idempotencyKey,
    });
  } catch (err) {
    logger.error('qrPayments: credit payment failed', { error: err.message, code: code.code });
    return res.status(err.statusCode || 500).json({ error: err.message || 'Credit payment failed', code: err.code });
  }
}

module.exports = router;
