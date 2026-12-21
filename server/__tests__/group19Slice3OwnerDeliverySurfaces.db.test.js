'use strict';

/**
 * Group 19 slice 3 (items 961-975): owner delivery surfaces.
 * G19-A11 last activity, 962 owner health, 963 last sync, 964 error
 * categories (G19-A14), 971 delivery history, 972 failed view,
 * 973 owner replay, 975 delivery receipt.
 *
 * Against the real migrated schema, through the real routes and the
 * shared send path (attemptWebhookRedelivery):
 *   - delivery history lists only the caller's own business's rows,
 *     newest first, paginated, filterable by webhook, status, error
 *     category, event type and is_test; the list omits the payload.
 *   - the failed view is the same surface with status=failed, and
 *     failures carry an error_category written at write time by the
 *     shared send path (auth/provider/payload/timeout/config).
 *   - the receipt exposes the full row plus the headers the shared
 *     path sends (Idempotency-Key and X-OxSteed-Delivery-Id are the
 *     row id; X-OxSteed-Signature is recomputed over the stored
 *     payload); no secret ever leaves the server.
 *   - owner replay re-attempts the same row (same Idempotency-Key),
 *     404s across businesses, 409s when delivered, exhausted,
 *     inactive, or still inside the retry backoff window; a manager
 *     replaying is a 403.
 *   - health: listWebhooks carries per-webhook health, failed count
 *     (24h) and last error; getIntegrations carries integrations_health
 *     and a webhook_health summary; the ops connectivity test stamps
 *     business_integrations.last_sync_at on success and last_error on
 *     failure.
 *
 * DB: disposable loopback database credit_statement_test only; the suite
 * skips otherwise. Run with STATEMENT_TEST_DATABASE_URL pointed at it.
 * The webhook target host resolves (mocked DNS) to a public IP and fetch
 * is stubbed, so no real network leaves the test.
 */
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

const RAW_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';

function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      && /^\/credit_statement_test$/.test(url.pathname);
  } catch { return false; }
}

const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable Group 19 test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env.DATABASE_URL = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env.JWT_SECRET = 'group19-slice3-test-secret';
  process.env.STRIPE_SECRET_KEY = 'sk_test_group19_slice3';
  process.env.ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
}

jest.mock('dns', () => {
  const actual = jest.requireActual('dns');
  return {
    ...actual,
    promises: {
      ...actual.promises,
      lookup: jest.fn().mockResolvedValue([{ address: '93.184.216.34', family: 4 }]),
    },
  };
});

jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('stripe', () => {
  const mockInstance = { accounts: { retrieve: jest.fn() } };
  const stripe = jest.fn().mockImplementation(() => mockInstance);
  stripe.__mockInstance = mockInstance;
  return stripe;
});

const mockUsers = new Map();
function mockFakeAuth(req, res, next) {
  const id = req.get('x-test-user');
  const u = id && mockUsers.get(id);
  if (!u) return res.status(401).json({ error: 'Unauthorized' });
  req.user = { ...u };
  return next();
}
jest.mock('../middleware/auth', () => ({
  authenticate: (...a) => mockFakeAuth(...a),
  requireAuth: (...a) => mockFakeAuth(...a),
  optionalAuth: (req, res, next) => (req.get('x-test-user') ? mockFakeAuth(req, res, next) : next()),
}));

const pool = require('../db');
const opsActions = require('../controllers/opsActionsController');
const webhookUrlSafety = require('../utils/webhookUrlSafety');
// Delivery POSTs go through the pinned-IP sender (D-2419), not fetch:
// stub that seam so no real network leaves the test.
const postMock = jest.spyOn(webhookUrlSafety, 'postWebhookWithPinnedIps')
  .mockResolvedValue({ status: 200, bodyText: 'ok' });
const opsIntegrations = require('../controllers/opsIntegrationsController');
const { classifyDeliveryError, ERROR_CATEGORIES } = require('../services/businessWebhookErrorCategories');
const { computeWebhookSignature } = require('../services/businessWebhookSecrets');

jest.setTimeout(120000);


function hmacHex(secret, body) {
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

ddescribe('Group 19 slice 3: owner delivery surfaces (962-964, 971-973, 975)', () => {
  let app;
  let ownerId;
  let managerId;
  let businessId;
  let otherOwnerId;
  let otherBusinessId;
  let webhookAId;
  let webhookBId;
  let secretA;
  const webhookIds = [];
  const deliveryIds = [];

  async function newUser(label) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', 'customer', 'customer', TRUE, TRUE)`,
      [id, `g19s3-${label}-${id}@example.invalid`, label],
    );
    mockUsers.set(id, { id, role: 'customer' });
    return id;
  }

  async function createWebhookViaApi(bizId, userId, url, events) {
    const res = await request(app)
      .post(`/api/businesses/${bizId}/webhooks`)
      .set('x-test-user', userId)
      .send({ url, events });
    return res;
  }

  async function loadDeliveryRow(deliveryId) {
    const { rows } = await pool.query(
      'SELECT * FROM webhook_delivery_log WHERE id = $1',
      [deliveryId]
    );
    return rows[0];
  }

  async function loadWebhookRow(webhookId) {
    const { rows } = await pool.query(
      `SELECT id, webhook_url, custom_headers, timeout_seconds, is_active, pinned_ip,
              webhook_secret, webhook_secret_encrypted, webhook_secret_hash, webhook_secret_last4
         FROM business_webhooks WHERE id = $1`,
      [webhookId]
    );
    return rows[0];
  }

  async function insertDeliveryRow(webhookId, eventType, payload, overrides = {}) {
    const { rows } = await pool.query(
      `INSERT INTO webhook_delivery_log
         (webhook_id, event_type, payload, attempt_number, next_retry_at, is_test)
       VALUES ($1, $2, $3::jsonb, $4, $5, $6)
       RETURNING *`,
      [
        webhookId,
        eventType,
        JSON.stringify(payload),
        overrides.attempt_number ?? 0,
        overrides.next_retry_at === undefined ? new Date() : overrides.next_retry_at,
        overrides.is_test ?? false,
      ]
    );
    deliveryIds.push(rows[0].id);
    return rows[0];
  }

  async function attemptDelivery(deliveryId, fetchImpl) {
    const delivery = await loadDeliveryRow(deliveryId);
    const webhookRow = await loadWebhookRow(delivery.webhook_id);
    postMock.mockClear();
    if (fetchImpl) postMock.mockImplementation(fetchImpl);
    return opsActions.attemptWebhookRedelivery(delivery, webhookRow);
  }

  beforeAll(async () => {
    postMock.mockReset().mockResolvedValue({ status: 200, bodyText: 'ok' });
    app = express();
    app.use(express.json());
    app.use('/api/businesses', require('../routes/businessIntegrations'));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message, code: err.code }));

    ownerId = await newUser('owner');
    managerId = await newUser('manager');
    const { rows } = await pool.query(
      `INSERT INTO businesses (user_id, business_name, is_primary, is_active, is_listed)
       VALUES ($1, $2, FALSE, TRUE, FALSE) RETURNING id`,
      [ownerId, 'G19 Slice 3 Business'],
    );
    businessId = rows[0].id;
    await pool.query(
      `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status)
       VALUES ($1, $2, $3, 'manager', $4, 'active')`,
      [businessId, ownerId, managerId, `g19s3-manager-${managerId}@example.invalid`],
    );

    otherOwnerId = await newUser('otherowner');
    const { rows: [otherBusiness] } = await pool.query(
      `INSERT INTO businesses (user_id, business_name, is_primary, is_active, is_listed)
       VALUES ($1, $2, FALSE, TRUE, FALSE) RETURNING id`,
      [otherOwnerId, 'G19 Slice 3 Other Business'],
    );
    otherBusinessId = otherBusiness.id;

    const resA = await createWebhookViaApi(businessId, ownerId, 'https://hooks.example.test/slice3-a', ['review.received']);
    expect(resA.status).toBe(201);
    webhookAId = resA.body.id;
    secretA = resA.body.webhook_secret;
    webhookIds.push(webhookAId);
    const resB = await createWebhookViaApi(businessId, ownerId, 'https://hooks.example.test/slice3-b', ['review.received']);
    expect(resB.status).toBe(201);
    webhookBId = resB.body.id;
    webhookIds.push(webhookBId);
  });

  afterAll(async () => {
    postMock.mockRestore();
    if (deliveryIds.length) {
      await pool.query('DELETE FROM webhook_delivery_log WHERE id = ANY($1::uuid[])', [deliveryIds]);
    }
    await pool.query('DELETE FROM business_audit_log WHERE business_id = $1', [businessId]);
    await pool.query('DELETE FROM business_integrations WHERE business_id = $1', [businessId]);
    if (webhookIds.length) {
      await pool.query('DELETE FROM business_webhooks WHERE id = ANY($1::uuid[])', [webhookIds]);
    }
    await pool.query('DELETE FROM business_members WHERE business_id = $1', [businessId]);
    await pool.query('DELETE FROM businesses WHERE id = $1', [businessId]);
    await pool.query('DELETE FROM businesses WHERE id = $1', [otherBusinessId]);
    await pool.end();
  });

  test('error categories classify the send path failure modes', () => {
    expect(ERROR_CATEGORIES).toEqual(['auth', 'provider', 'payload', 'timeout', 'config']);
    expect(classifyDeliveryError({ status: 401 })).toBe('auth');
    expect(classifyDeliveryError({ status: 403 })).toBe('auth');
    expect(classifyDeliveryError({ status: 500 })).toBe('provider');
    expect(classifyDeliveryError({ status: 503 })).toBe('provider');
    expect(classifyDeliveryError({ status: 429 })).toBe('provider');
    expect(classifyDeliveryError({ status: 302 })).toBe('provider');
    expect(classifyDeliveryError({ status: 400 })).toBe('payload');
    expect(classifyDeliveryError({ status: 404 })).toBe('payload');
    expect(classifyDeliveryError({ status: 422 })).toBe('payload');
    expect(classifyDeliveryError({ status: 408 })).toBe('timeout');
    expect(classifyDeliveryError({ status: null, errorMessage: 'The operation was aborted' })).toBe('timeout');
    expect(classifyDeliveryError({ status: null, errorMessage: 'fetch failed' })).toBe('provider');
    expect(classifyDeliveryError({ blockedReason: 'webhook secret unavailable' })).toBe('config');
    expect(classifyDeliveryError({ safetyBlockReason: 'private ip' })).toBe('config');
    expect(classifyDeliveryError({ errorMessage: 'webhook deactivated' })).toBe('config');
    expect(classifyDeliveryError({ status: null, errorMessage: 'something unknown' })).toBe('provider');
  });

  test('history lists own deliveries newest first, paginated, without payload', async () => {
    const first = await insertDeliveryRow(webhookAId, 'review.received', { event: 'review.received', review_id: 31 });
    const second = await insertDeliveryRow(webhookBId, 'review.received', { event: 'review.received', review_id: 32 });
    await pool.query(
      `UPDATE webhook_delivery_log SET created_at = NOW() - INTERVAL '1 hour' WHERE id = $1`,
      [first.id]
    );

    const res = await request(app)
      .get(`/api/businesses/${businessId}/webhooks/deliveries`)
      .set('x-test-user', ownerId);
    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThanOrEqual(2);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(20);
    const ids = res.body.deliveries.map((d) => d.id);
    expect(ids).toContain(first.id);
    expect(ids).toContain(second.id);
    expect(ids.indexOf(second.id)).toBeLessThan(ids.indexOf(first.id));
    const row = res.body.deliveries.find((d) => d.id === second.id);
    expect(row.status).toBe('pending');
    expect(row.webhook_url).toBe('https://hooks.example.test/slice3-b');
    expect(row.attempt_number).toBe(0);
    expect(row).not.toHaveProperty('payload');
    expect(JSON.stringify(res.body)).not.toContain('review_id');

    const page2 = await request(app)
      .get(`/api/businesses/${businessId}/webhooks/deliveries?page=2&limit=1`)
      .set('x-test-user', ownerId);
    expect(page2.status).toBe(200);
    expect(page2.body.page).toBe(2);
    expect(page2.body.limit).toBe(1);
    expect(page2.body.deliveries).toHaveLength(1);
  });

  test('history filters by status, category, webhook, event and is_test', async () => {
    // A failed row under D-1353 is one whose budget is exhausted (or
    // parked): a single failed attempt with retries left is pending,
    // not failed. Drive this row to attempt 8 with a 401 so it lands
    // in the failed view with category auth.
    const failed = await insertDeliveryRow(webhookAId, 'review.received', { event: 'review.received', review_id: 33 }, { attempt_number: 7 });
    postMock.mockClear();
    postMock.mockResolvedValueOnce({ status: 401, bodyText: 'unauthorized' });
    await attemptDelivery(failed.id);
    const stored = await loadDeliveryRow(failed.id);
    expect(stored.error_category).toBe('auth');
    expect(stored.attempt_number).toBe(8);

    const testRow = await insertDeliveryRow(webhookAId, 'webhook.test', { test: true }, { is_test: true });

    const byStatus = await request(app)
      .get(`/api/businesses/${businessId}/webhooks/deliveries?status=failed`)
      .set('x-test-user', ownerId);
    expect(byStatus.status).toBe(200);
    expect(byStatus.body.deliveries.map((d) => d.id)).toContain(failed.id);
    expect(byStatus.body.deliveries.every((d) => d.status === 'failed')).toBe(true);

    const byCategory = await request(app)
      .get(`/api/businesses/${businessId}/webhooks/deliveries?status=failed&category=auth`)
      .set('x-test-user', ownerId);
    expect(byCategory.body.deliveries.map((d) => d.id)).toContain(failed.id);
    const byOtherCategory = await request(app)
      .get(`/api/businesses/${businessId}/webhooks/deliveries?status=failed&category=timeout`)
      .set('x-test-user', ownerId);
    expect(byOtherCategory.body.deliveries.map((d) => d.id)).not.toContain(failed.id);

    const byWebhook = await request(app)
      .get(`/api/businesses/${businessId}/webhooks/deliveries?webhook_id=${webhookBId}`)
      .set('x-test-user', ownerId);
    expect(byWebhook.body.deliveries.every((d) => d.webhook_id === webhookBId)).toBe(true);

    const byTest = await request(app)
      .get(`/api/businesses/${businessId}/webhooks/deliveries?is_test=true`)
      .set('x-test-user', ownerId);
    expect(byTest.body.deliveries.map((d) => d.id)).toContain(testRow.id);
    expect(byTest.body.deliveries.every((d) => d.is_test === true)).toBe(true);

    const badStatus = await request(app)
      .get(`/api/businesses/${businessId}/webhooks/deliveries?status=bogus`)
      .set('x-test-user', ownerId);
    expect(badStatus.status).toBe(400);
    expect(badStatus.body.code).toBe('invalid_status');
    const badCategory = await request(app)
      .get(`/api/businesses/${businessId}/webhooks/deliveries?category=bogus`)
      .set('x-test-user', ownerId);
    expect(badCategory.status).toBe(400);
    expect(badCategory.body.code).toBe('invalid_category');
  });

  test('failures are classified at write time across the send path modes', async () => {
    const cases = [
      { status: 500, body: 'boom', category: 'provider' },
      { status: 400, body: 'bad request', category: 'payload' },
      { status: 404, body: 'not here', category: 'payload' },
    ];
    for (const { status, body, category } of cases) {
      const delivery = await insertDeliveryRow(webhookAId, 'review.received', { event: 'review.received', review_id: 34 });
      postMock.mockClear();
      postMock.mockResolvedValueOnce({ status, bodyText: body });
      const updated = await attemptDelivery(delivery.id);
      expect(updated.error_category).toBe(category);
      expect(updated.attempt_number).toBe(1);
      expect(updated.completed_at).toBeNull();
    }

    // Timeout: the fetch rejects with an abort error.
    const timeoutDelivery = await insertDeliveryRow(webhookAId, 'review.received', { event: 'review.received', review_id: 35 });
    postMock.mockClear();
    postMock.mockRejectedValueOnce(new Error('The operation was aborted'));
    const timedOut = await attemptDelivery(timeoutDelivery.id);
    expect(timedOut.error_category).toBe('timeout');

    // Config: a webhook with no resolvable secret is never sent unsigned.
    const { rows: [bareWebhook] } = await pool.query(
      `INSERT INTO business_webhooks
         (business_id, webhook_url, event_types, created_by_id, is_active, pinned_ip)
       VALUES ($1, 'https://hooks.example.test/slice3-bare', $2, $3, TRUE, '93.184.216.34')
       RETURNING id`,
      [businessId, ['review.received'], ownerId],
    );
    webhookIds.push(bareWebhook.id);
    const bareDelivery = await insertDeliveryRow(bareWebhook.id, 'review.received', { event: 'review.received', review_id: 36 });
    postMock.mockClear();
    const bare = await attemptDelivery(bareDelivery.id);
    expect(postMock).not.toHaveBeenCalled();
    expect(bare.error_category).toBe('config');

    // Config: the worker parks a deactivated webhook's rows as config.
    const parked = await insertDeliveryRow(webhookAId, 'review.received', { event: 'review.received', review_id: 37 });
    await pool.query('UPDATE business_webhooks SET is_active = FALSE WHERE id = $1', [webhookAId]);
    const worker = require('../jobs/webhookRetryWorker');
    const run = await worker.runWebhookRetryWorker();
    expect(run.skipped).toBeGreaterThanOrEqual(1);
    const parkedRow = await loadDeliveryRow(parked.id);
    expect(parkedRow.error_category).toBe('config');
    expect(parkedRow.next_retry_at).toBeNull();
    await pool.query('UPDATE business_webhooks SET is_active = TRUE WHERE id = $1', [webhookAId]);

    // Success clears the category again.
    const recovered = await insertDeliveryRow(webhookAId, 'review.received', { event: 'review.received', review_id: 38 });
    postMock.mockClear();
    postMock.mockResolvedValueOnce({ status: 500, bodyText: 'boom' });
    const failedFirst = await attemptDelivery(recovered.id);
    expect(failedFirst.error_category).toBe('provider');
    postMock.mockClear();
    postMock.mockResolvedValueOnce({ status: 200, bodyText: 'ok' });
    const reloaded = await loadDeliveryRow(recovered.id);
    const webhookRow = await loadWebhookRow(webhookAId);
    const done = await opsActions.attemptWebhookRedelivery(reloaded, webhookRow);
    expect(done.completed_at).not.toBeNull();
    expect(done.error_category).toBeNull();
  });

  test('receipt exposes the full row and the headers actually sent', async () => {
    const delivery = await insertDeliveryRow(webhookAId, 'review.received', { event: 'review.received', review_id: 39 });
    postMock.mockClear();
    postMock.mockResolvedValueOnce({ status: 500, bodyText: 'still failing' });
    await attemptDelivery(delivery.id);

    const res = await request(app)
      .get(`/api/businesses/${businessId}/webhooks/deliveries/${delivery.id}`)
      .set('x-test-user', ownerId);
    expect(res.status).toBe(200);
    const receipt = res.body.delivery;
    expect(receipt.id).toBe(delivery.id);
    expect(receipt.status).toBe('pending');
    expect(receipt.payload).toEqual({ event: 'review.received', review_id: 39 });
    expect(receipt.webhook_url).toBe('https://hooks.example.test/slice3-a');
    expect(receipt.attempt_number).toBe(1);
    expect(receipt.http_status_code).toBe(500);
    expect(receipt.error_category).toBe('provider');
    expect(receipt.error_message).toMatch(/still failing/);
    expect(receipt.created_at).toBeTruthy();
    expect(receipt.next_retry_at).toBeTruthy();
    expect(receipt.secret_last4).toBe(secretA.slice(-4));
    expect(receipt.signature_status).toBe('signed');
    expect(receipt.headers_sent['Idempotency-Key']).toBe(delivery.id);
    expect(receipt.headers_sent['X-OxSteed-Delivery-Id']).toBe(delivery.id);
    expect(receipt.headers_sent['X-OxSteed-Event']).toBe('review.received');
    const body = JSON.stringify({ event: 'review.received', review_id: 39 });
    expect(receipt.headers_sent['X-OxSteed-Signature']).toBe(`sha256=${hmacHex(secretA, body)}`);
    expect(JSON.stringify(res.body)).not.toContain(secretA);
    expect(receipt).not.toHaveProperty('webhook_secret');
    expect(receipt).not.toHaveProperty('webhook_secret_encrypted');
    expect(receipt).not.toHaveProperty('webhook_secret_hash');

    const badId = await request(app)
      .get(`/api/businesses/${businessId}/webhooks/deliveries/not-a-uuid`)
      .set('x-test-user', ownerId);
    expect(badId.status).toBe(400);
    expect(badId.body.code).toBe('invalid_delivery_id');
  });

  test('owner replay re-attempts the same row with the same idempotency key', async () => {
    const delivery = await insertDeliveryRow(webhookAId, 'review.received', { event: 'review.received', review_id: 40 });
    postMock.mockClear();
    postMock.mockResolvedValueOnce({ status: 500, bodyText: 'still failing' });
    await attemptDelivery(delivery.id);
    const firstKey = postMock.mock.calls[0][1].headers['Idempotency-Key'];
    expect(firstKey).toBe(delivery.id);

    // The worker backoff is still running: replay too soon 409s.
    const tooSoon = await request(app)
      .post(`/api/businesses/${businessId}/webhooks/deliveries/${delivery.id}/replay`)
      .set('x-test-user', ownerId)
      .send({});
    expect(tooSoon.status).toBe(409);
    expect(tooSoon.body.code).toBe('replay_too_soon');
    expect(tooSoon.body.retry_after_seconds).toBeGreaterThan(0);

    // Once the backoff has elapsed, replay succeeds through the shared path.
    await pool.query('UPDATE webhook_delivery_log SET next_retry_at = NOW() - INTERVAL \'1 minute\' WHERE id = $1', [delivery.id]);
    postMock.mockClear();
    postMock.mockResolvedValueOnce({ status: 200, bodyText: 'ok' });
    const replayed = await request(app)
      .post(`/api/businesses/${businessId}/webhooks/deliveries/${delivery.id}/replay`)
      .set('x-test-user', ownerId)
      .send({});
    expect(replayed.status).toBe(200);
    expect(replayed.body.success).toBe(true);
    expect(replayed.body.delivery.status).toBe('delivered');
    expect(replayed.body.delivery.attempt_number).toBe(2);
    const secondKey = postMock.mock.calls[0][1].headers['Idempotency-Key'];
    expect(secondKey).toBe(delivery.id);
    expect(secondKey).toBe(firstKey);
    expect(postMock.mock.calls[0][1].headers['X-OxSteed-Signature'])
      .toBe(`sha256=${hmacHex(secretA, postMock.mock.calls[0][1].body)}`);
  });

  test('replay 409s when delivered, exhausted, or inactive; manager replay is a 403', async () => {
    const delivered = await insertDeliveryRow(webhookAId, 'review.received', { event: 'review.received', review_id: 41 });
    postMock.mockClear();
    postMock.mockResolvedValueOnce({ status: 200, bodyText: 'ok' });
    await attemptDelivery(delivered.id);
    const already = await request(app)
      .post(`/api/businesses/${businessId}/webhooks/deliveries/${delivered.id}/replay`)
      .set('x-test-user', ownerId)
      .send({});
    expect(already.status).toBe(409);
    expect(already.body.code).toBe('already_completed');

    const exhausted = await insertDeliveryRow(webhookAId, 'review.received', { event: 'review.received', review_id: 42 }, { attempt_number: 8, next_retry_at: null });
    const exhaustedRes = await request(app)
      .post(`/api/businesses/${businessId}/webhooks/deliveries/${exhausted.id}/replay`)
      .set('x-test-user', ownerId)
      .send({});
    expect(exhaustedRes.status).toBe(409);
    expect(exhaustedRes.body.code).toBe('webhook_attempts_exhausted');

    const inactiveDelivery = await insertDeliveryRow(webhookAId, 'review.received', { event: 'review.received', review_id: 43 });
    await pool.query('UPDATE business_webhooks SET is_active = FALSE WHERE id = $1', [webhookAId]);
    const inactiveRes = await request(app)
      .post(`/api/businesses/${businessId}/webhooks/deliveries/${inactiveDelivery.id}/replay`)
      .set('x-test-user', ownerId)
      .send({});
    expect(inactiveRes.status).toBe(409);
    expect(inactiveRes.body.code).toBe('webhook_not_active');
    await pool.query('UPDATE business_webhooks SET is_active = TRUE WHERE id = $1', [webhookAId]);

    // A manager (not the owner) cannot replay.
    const pending = await insertDeliveryRow(webhookAId, 'review.received', { event: 'review.received', review_id: 44 });
    postMock.mockClear();
    const managerRes = await request(app)
      .post(`/api/businesses/${businessId}/webhooks/deliveries/${pending.id}/replay`)
      .set('x-test-user', managerId)
      .send({});
    expect(managerRes.status).toBe(403);
    expect(postMock).not.toHaveBeenCalled();
  });

  test('owner scoping: another business sees nothing and gets 404s', async () => {
    const own = await insertDeliveryRow(webhookAId, 'review.received', { event: 'review.received', review_id: 45 });

    const otherList = await request(app)
      .get(`/api/businesses/${otherBusinessId}/webhooks/deliveries`)
      .set('x-test-user', otherOwnerId);
    expect(otherList.status).toBe(200);
    expect(otherList.body.deliveries.map((d) => d.id)).not.toContain(own.id);
    expect(otherList.body.total).toBe(0);

    const otherReceipt = await request(app)
      .get(`/api/businesses/${otherBusinessId}/webhooks/deliveries/${own.id}`)
      .set('x-test-user', otherOwnerId);
    expect(otherReceipt.status).toBe(404);

    const otherReplay = await request(app)
      .post(`/api/businesses/${otherBusinessId}/webhooks/deliveries/${own.id}/replay`)
      .set('x-test-user', otherOwnerId)
      .send({});
    expect(otherReplay.status).toBe(404);

    const foreignFilter = await request(app)
      .get(`/api/businesses/${otherBusinessId}/webhooks/deliveries?webhook_id=${webhookAId}`)
      .set('x-test-user', otherOwnerId);
    expect(foreignFilter.status).toBe(404);

    // A user with no access to the business gets a 404, not a leak.
    const strangerId = await newUser('stranger');
    const strangerList = await request(app)
      .get(`/api/businesses/${businessId}/webhooks/deliveries`)
      .set('x-test-user', strangerId);
    expect(strangerList.status).toBe(404);
  });

  test('worker exhaustion keeps the last attempt category', async () => {
    const delivery = await insertDeliveryRow(webhookAId, 'review.received', { event: 'review.received', review_id: 46 }, { attempt_number: 7 });
    postMock.mockClear();
    postMock.mockResolvedValue({ status: 500, bodyText: 'boom' });
    const worker = require('../jobs/webhookRetryWorker');
    const run = await worker.runWebhookRetryWorker();
    expect(run.exhausted).toBeGreaterThanOrEqual(1);
    const row = await loadDeliveryRow(delivery.id);
    expect(row.attempt_number).toBe(8);
    expect(row.error_message).toBe('retry budget exhausted');
    expect(row.error_category).toBe('provider');
  });

  test('health: per-webhook health, failed counts, and the integrations summary', async () => {
    // Webhook A: latest delivery failed -> failing, with a 24h failure.
    const failing = await insertDeliveryRow(webhookAId, 'review.received', { event: 'review.received', review_id: 47 });
    postMock.mockClear();
    postMock.mockResolvedValueOnce({ status: 500, bodyText: 'boom' });
    await attemptDelivery(failing.id);
    // Webhook B: latest delivery delivered -> healthy.
    const healthy = await insertDeliveryRow(webhookBId, 'review.received', { event: 'review.received', review_id: 48 });
    postMock.mockClear();
    postMock.mockResolvedValueOnce({ status: 200, bodyText: 'ok' });
    await attemptDelivery(healthy.id);

    const list = await request(app)
      .get(`/api/businesses/${businessId}/webhooks`)
      .set('x-test-user', ownerId);
    expect(list.status).toBe(200);
    const listedA = list.body.find((w) => w.id === webhookAId);
    const listedB = list.body.find((w) => w.id === webhookBId);
    expect(listedA.health).toBe('failing');
    expect(listedA.failed_count_24h).toBeGreaterThanOrEqual(1);
    expect(listedA.last_error).toMatch(/boom/);
    expect(listedB.health).toBe('healthy');
    expect(listedB.last_success_at).not.toBeNull();

    const integrations = await request(app)
      .get(`/api/businesses/${businessId}/integrations`)
      .set('x-test-user', ownerId);
    expect(integrations.status).toBe(200);
    expect(integrations.body.webhook_health.failed_24h).toBeGreaterThanOrEqual(1);
    expect(integrations.body.webhook_health.delivered_24h).toBeGreaterThanOrEqual(1);
    expect(integrations.body.webhook_health.last_delivery_at).not.toBeNull();
    expect(Array.isArray(integrations.body.integrations_health)).toBe(true);
  });

  test('ops connectivity test stamps last_sync_at on success and last_error on failure', async () => {
    const stripeMock = require('stripe').__mockInstance;
    const { rows: [integration] } = await pool.query(
      `INSERT INTO business_integrations
         (business_id, integration_type, integration_name, is_connected, is_enabled, config_json, created_by_id)
       VALUES ($1, 'stripe', 'Stripe Connect', TRUE, TRUE, $2::jsonb, $3)
       RETURNING id`,
      [businessId, JSON.stringify({ account_id: 'acct_123' }), ownerId],
    );
    const resDouble = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() });
    const reqDouble = (overrides = {}) => ({
      params: {}, query: {}, body: {}, user: { id: ownerId }, headers: {}, ...overrides,
    });

    stripeMock.accounts.retrieve.mockResolvedValue({
      id: 'acct_123', charges_enabled: true, payouts_enabled: true, details_submitted: true,
    });
    const okRes = resDouble();
    await opsIntegrations.testIntegration(
      reqDouble({ params: { id: integration.id } }), okRes, jest.fn()
    );
    expect(okRes.json).toHaveBeenCalledWith(expect.objectContaining({ ok: true, checked: true }));
    let { rows: [afterSuccess] } = await pool.query(
      'SELECT last_sync_at, last_error FROM business_integrations WHERE id = $1',
      [integration.id]
    );
    expect(afterSuccess.last_sync_at).not.toBeNull();
    expect(afterSuccess.last_error).toBeNull();

    stripeMock.accounts.retrieve.mockRejectedValue(new Error('account not found'));
    const failRes = resDouble();
    await opsIntegrations.testIntegration(
      reqDouble({ params: { id: integration.id } }), failRes, jest.fn()
    );
    expect(failRes.status).toHaveBeenCalledWith(502);
    ({ rows: [afterSuccess] } = await pool.query(
      'SELECT last_sync_at, last_error FROM business_integrations WHERE id = $1',
      [integration.id]
    ));
    expect(afterSuccess.last_error).toMatch(/account not found/);
    expect(afterSuccess.last_sync_at).not.toBeNull();
  });
});
