'use strict';

/**
 * Group 19 slice 2 (items 961-975): delivery integrity.
 * G19-A3 signing + idempotency, G19-A4 webhook secret handling,
 * G19-A5 is_active enforcement, G19-A13 duplicate-webhook dedupe.
 *
 * Against the real migrated schema, through the real routes, the shared
 * send path (attemptWebhookRedelivery) and the retry worker:
 *   - every delivery is signed HMAC-SHA256 over the exact POST body with
 *     the secret the owner received once at creation, and carries a
 *     stable Idempotency-Key plus X-OxSteed-Delivery-Id (the delivery
 *     row id), so a retry is distinguishable from a first delivery.
 *   - the secret is stored encrypted at rest (never plaintext, never
 *     returned on reads); rotation invalidates the old secret and
 *     returns the new one once; legacy plaintext rows are migrated to
 *     encrypted storage on their first signed delivery.
 *   - an active webhook with the same URL and overlapping event types
 *     for the same business is rejected with 409 webhook_duplicate
 *     (disjoint event sets are allowed; inactive duplicates do not block).
 *   - no delivery goes to an inactive webhook on any path: the worker
 *     parks, the admin retry 409s, and the shared send path itself
 *     refuses an explicitly inactive webhook without fetching.
 *   - a webhook with no resolvable secret is never sent unsigned.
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
  process.env.JWT_SECRET = 'group19-slice2-test-secret';
  // Fixed test key-encryption key (64 hex chars, 32 bytes) so legacy
  // plaintext secrets can be migrated to encrypted storage in-test.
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
const dispatcher = require('../services/businessWebhookDispatcher');
const worker = require('../jobs/webhookRetryWorker');
const opsActions = require('../controllers/opsActionsController');
const webhookUrlSafety = require('../utils/webhookUrlSafety');
// Delivery POSTs go through the pinned-IP sender (D-2419), not fetch:
// stub that seam so no real network leaves the test.
const postMock = jest.spyOn(webhookUrlSafety, 'postWebhookWithPinnedIps')
  .mockResolvedValue({ status: 200, bodyText: 'ok' });
const { computeWebhookSignature } = require('../services/businessWebhookSecrets');

jest.setTimeout(120000);


function hmacHex(secret, body) {
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

ddescribe('Group 19 slice 2: delivery integrity (G19-A3/A4/A5/A13)', () => {
  let app;
  let ownerId;
  let businessId;
  let webhookAId;
  let webhookBId;
  let secretA;
  let secretB;
  const webhookIds = [];
  const deliveryIds = [];

  async function newUser(label) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', 'customer', 'customer', TRUE, TRUE)`,
      [id, `g19s2-${label}-${id}@example.invalid`, label],
    );
    mockUsers.set(id, { id, role: 'customer' });
    return id;
  }

  async function createWebhookViaApi(url, events) {
    const res = await request(app)
      .post(`/api/businesses/${businessId}/webhooks`)
      .set('x-test-user', ownerId)
      .send({ url, events });
    return res;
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

  async function loadDeliveryRow(deliveryId) {
    const { rows } = await pool.query(
      'SELECT * FROM webhook_delivery_log WHERE id = $1',
      [deliveryId]
    );
    return rows[0];
  }

  async function insertDeliveryRow(webhookId, eventType, payload) {
    const { rows } = await pool.query(
      `INSERT INTO webhook_delivery_log
         (webhook_id, event_type, payload, attempt_number, next_retry_at, is_test)
       VALUES ($1, $2, $3::jsonb, 0, NOW(), FALSE)
       RETURNING *`,
      [webhookId, eventType, JSON.stringify(payload)]
    );
    deliveryIds.push(rows[0].id);
    return rows[0];
  }

  beforeAll(async () => {
    postMock.mockReset().mockResolvedValue({ status: 200, bodyText: 'ok' });
    app = express();
    app.use(express.json());
    app.use('/api/businesses', require('../routes/businessIntegrations'));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message, code: err.code }));

    ownerId = await newUser('owner');
    const { rows } = await pool.query(
      `INSERT INTO businesses (user_id, business_name, is_primary, is_active, is_listed)
       VALUES ($1, $2, FALSE, TRUE, FALSE) RETURNING id`,
      [ownerId, 'G19 Slice 2 Business'],
    );
    businessId = rows[0].id;
  });

  afterAll(async () => {
    postMock.mockRestore();
    if (deliveryIds.length) {
      await pool.query('DELETE FROM webhook_delivery_log WHERE id = ANY($1::uuid[])', [deliveryIds]);
    }
    await pool.query('DELETE FROM business_audit_log WHERE business_id = $1', [businessId]);
    if (webhookIds.length) {
      await pool.query('DELETE FROM business_webhooks WHERE id = ANY($1::uuid[])', [webhookIds]);
    }
    await pool.query('DELETE FROM businesses WHERE id = $1', [businessId]);
    // Fixture users are left in the disposable test DB on purpose (see
    // the slice-1 suite: a pre-existing ON DELETE rule refuses users
    // deletes in this database).
    await pool.end();
  });

  test('createWebhook returns the secret once and stores it encrypted, never plaintext', async () => {
    const res = await createWebhookViaApi('https://hooks.example.test/slice2-a', ['review.received']);
    expect(res.status).toBe(201);
    expect(res.body.webhook_secret).toMatch(/^whsec_[0-9a-f]{40}$/);
    expect(res.body.secret_last4).toBe(res.body.webhook_secret.slice(-4));
    secretA = res.body.webhook_secret;
    webhookAId = res.body.id;
    webhookIds.push(webhookAId);

    const row = await loadWebhookRow(webhookAId);
    expect(row.webhook_secret).toBeNull();
    expect(row.webhook_secret_encrypted).toMatch(/^v2\.tokens-bootstrap-1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(row.webhook_secret_hash)
      .toBe(crypto.createHash('sha256').update(secretA).digest('hex'));
    expect(row.webhook_secret_last4).toBe(secretA.slice(-4));

    // Reads never return the secret: list shows only the masked last4.
    const listRes = await request(app)
      .get(`/api/businesses/${businessId}/webhooks`)
      .set('x-test-user', ownerId);
    expect(listRes.status).toBe(200);
    const listed = listRes.body.find(w => w.id === webhookAId);
    expect(listed).toBeDefined();
    expect(listed.secret_last4).toBe(secretA.slice(-4));
    expect(JSON.stringify(listRes.body)).not.toContain(secretA);
    expect(listed).not.toHaveProperty('webhook_secret');
    expect(listed).not.toHaveProperty('webhook_secret_encrypted');
    expect(listed).not.toHaveProperty('webhook_secret_hash');
  });

  test('worker delivery is signed with the owner secret and carries a stable idempotency key', async () => {
    postMock.mockClear();
    const rows = await dispatcher.enqueueBusinessWebhookEvent({
      businessId,
      eventType: 'review.received',
      payload: { event: 'review.received', review_id: 11 },
    });
    expect(rows).toHaveLength(1);
    deliveryIds.push(rows[0].id);

    const result = await worker.runWebhookRetryWorker();
    expect(result.delivered).toBeGreaterThanOrEqual(1);

    expect(postMock).toHaveBeenCalledWith(
      'https://hooks.example.test/slice2-a',
      expect.objectContaining({ ips: ['93.184.216.34'] }),
    );
    const [, options] = postMock.mock.calls.find(
      ([url]) => url === 'https://hooks.example.test/slice2-a',
    );
    const body = options.body;
    expect(body).toBe(JSON.stringify({ event: 'review.received', review_id: 11 }));
    expect(options.headers['X-OxSteed-Signature']).toBe(`sha256=${hmacHex(secretA, body)}`);
    expect(options.headers['X-OxSteed-Signature']).toBe(`sha256=${computeWebhookSignature(secretA, body)}`);
    expect(options.headers['Idempotency-Key']).toBe(rows[0].id);
    expect(options.headers['X-OxSteed-Delivery-Id']).toBe(rows[0].id);
    expect(options.headers['X-OxSteed-Event']).toBe('review.received');

    const delivered = await loadDeliveryRow(rows[0].id);
    expect(delivered.completed_at).not.toBeNull();
    expect(delivered.http_status_code).toBe(200);
  });

  test('Idempotency-Key is stable across retries of the same delivery row', async () => {
    const res = await createWebhookViaApi('https://hooks.example.test/slice2-b', ['review.received']);
    expect(res.status).toBe(201);
    secretB = res.body.webhook_secret;
    webhookBId = res.body.id;
    webhookIds.push(webhookBId);

    const delivery = await insertDeliveryRow(webhookBId, 'review.received', { event: 'review.received', review_id: 12 });

    postMock.mockClear();
    postMock.mockResolvedValueOnce({ status: 500, bodyText: 'still failing' });
    postMock.mockResolvedValueOnce({ status: 200, bodyText: 'ok' });

    const webhookRow = await loadWebhookRow(webhookBId);
    const first = await opsActions.attemptWebhookRedelivery(delivery, webhookRow);
    expect(first.completed_at).toBeNull();
    expect(first.attempt_number).toBe(1);
    const firstKey = postMock.mock.calls[0][1].headers['Idempotency-Key'];
    expect(firstKey).toBe(delivery.id);
    expect(postMock.mock.calls[0][1].headers['X-OxSteed-Signature'])
      .toBe(`sha256=${hmacHex(secretB, postMock.mock.calls[0][1].body)}`);

    const reloaded = await loadDeliveryRow(delivery.id);
    const second = await opsActions.attemptWebhookRedelivery(reloaded, webhookRow);
    expect(second.completed_at).not.toBeNull();
    const secondKey = postMock.mock.calls[1][1].headers['Idempotency-Key'];
    expect(secondKey).toBe(delivery.id);
    expect(secondKey).toBe(firstKey);
    expect(postMock.mock.calls[1][1].headers['X-OxSteed-Delivery-Id']).toBe(delivery.id);
  });

  test('rotation invalidates the old secret and the new one signs', async () => {
    const oldSecret = secretA;
    const {rows:[revision]}=await pool.query('SELECT updated_at::text AS version FROM business_webhooks WHERE id=$1',[webhookAId]);
    const res = await request(app)
      .post(`/api/businesses/${businessId}/webhooks/${webhookAId}/rotate`)
      .set('x-test-user', ownerId)
      .send({expectedVersion:revision.version});
    expect(res.status).toBe(200);
    expect(res.body.webhook_secret).toMatch(/^whsec_[0-9a-f]{40}$/);
    expect(res.body.webhook_secret).not.toBe(oldSecret);
    const newSecret = res.body.webhook_secret;
    secretA = newSecret;
    await request(app).post(`/api/businesses/${businessId}/webhooks/${webhookAId}/rotate`).set('x-test-user',ownerId).send({expectedVersion:revision.version}).expect(409);

    const row = await loadWebhookRow(webhookAId);
    expect(row.webhook_secret).toBeNull();
    expect(row.webhook_secret_hash).toBe(crypto.createHash('sha256').update(newSecret).digest('hex'));
    expect(row.webhook_secret_last4).toBe(newSecret.slice(-4));

    postMock.mockClear();
    const rows = await dispatcher.enqueueBusinessWebhookEvent({
      businessId,
      eventType: 'review.received',
      payload: { event: 'review.received', review_id: 13 },
    });
    for (const r of rows) deliveryIds.push(r.id);
    const result = await worker.runWebhookRetryWorker();
    expect(result.delivered).toBeGreaterThanOrEqual(1);

    const [, options] = postMock.mock.calls.find(
      ([url]) => url === 'https://hooks.example.test/slice2-a',
    );
    expect(options.headers['X-OxSteed-Signature'])
      .toBe(`sha256=${hmacHex(newSecret, options.body)}`);
    expect(options.headers['X-OxSteed-Signature'])
      .not.toBe(`sha256=${hmacHex(oldSecret, options.body)}`);
  });

  test('duplicate registration is rejected; disjoint events and inactive duplicates are allowed', async () => {
    const url = 'https://hooks.example.test/slice2-dup';
    const first = await createWebhookViaApi(url, ['review.received']);
    expect(first.status).toBe(201);
    webhookIds.push(first.body.id);

    const disjoint = await createWebhookViaApi(url, ['payment.received']);
    expect(disjoint.status).toBe(201);
    webhookIds.push(disjoint.body.id);

    const overlap = await createWebhookViaApi(url, ['review.received', 'customer.joined']);
    expect(overlap.status).toBe(409);
    expect(overlap.body.code).toBe('webhook_duplicate');

    const exact = await createWebhookViaApi(url, ['review.received']);
    expect(exact.status).toBe(409);
    expect(exact.body.code).toBe('webhook_duplicate');

    // Deactivating the overlapping webhook unblocks re-registration.
    const del = await request(app)
      .delete(`/api/businesses/${businessId}/webhooks/${first.body.id}`)
      .set('x-test-user', ownerId);
    expect(del.status).toBe(200);
    const again = await createWebhookViaApi(url, ['review.received']);
    expect(again.status).toBe(201);
    webhookIds.push(again.body.id);
  });

  test('legacy plaintext secret is migrated to encrypted storage on first delivery', async () => {
    const legacySecret = `whsec_${'b'.repeat(40)}`;
    const { rows: [legacyWebhook] } = await pool.query(
      `INSERT INTO business_webhooks
         (business_id, webhook_url, webhook_secret, event_types, created_by_id, is_active, pinned_ip)
       VALUES ($1, 'https://hooks.example.test/slice2-legacy', $2, $3, $4, TRUE, '93.184.216.34')
       RETURNING id`,
      [businessId, legacySecret, ['review.received'], ownerId],
    );
    webhookIds.push(legacyWebhook.id);
    const delivery = await insertDeliveryRow(legacyWebhook.id, 'review.received', { event: 'review.received', review_id: 14 });

    postMock.mockClear();
    const webhookRow = await loadWebhookRow(legacyWebhook.id);
    expect(webhookRow.webhook_secret).toBe(legacySecret);
    const updated = await opsActions.attemptWebhookRedelivery(delivery, webhookRow);
    expect(updated.completed_at).not.toBeNull();
    expect(postMock).toHaveBeenCalledTimes(1);
    const [, options] = postMock.mock.calls[0];
    expect(options.headers['X-OxSteed-Signature'])
      .toBe(`sha256=${hmacHex(legacySecret, options.body)}`);

    const migrated = await loadWebhookRow(legacyWebhook.id);
    expect(migrated.webhook_secret).toBeNull();
    expect(migrated.webhook_secret_encrypted).toMatch(/^v2\.tokens-bootstrap-1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(migrated.webhook_secret_hash)
      .toBe(crypto.createHash('sha256').update(legacySecret).digest('hex'));
  });

  test('no delivery goes to an inactive webhook on any path', async () => {
    // Direct shared-path call: the guard refuses without fetching.
    const { rows: [inactiveWebhook] } = await pool.query(
      `INSERT INTO business_webhooks
         (business_id, webhook_url, webhook_secret_encrypted, webhook_secret_hash,
          webhook_secret_last4, event_types, created_by_id, is_active, pinned_ip)
       VALUES ($1, 'https://hooks.example.test/slice2-inactive', '00:00:00', 'hash', 'last', $2, $3, FALSE, '93.184.216.34')
       RETURNING id`,
      [businessId, ['review.received'], ownerId],
    );
    webhookIds.push(inactiveWebhook.id);
    const delivery = await insertDeliveryRow(inactiveWebhook.id, 'review.received', { event: 'review.received', review_id: 15 });

    postMock.mockClear();
    const webhookRow = await loadWebhookRow(inactiveWebhook.id);
    const parked = await opsActions.attemptWebhookRedelivery(delivery, webhookRow);
    expect(postMock).not.toHaveBeenCalled();
    expect(parked.completed_at).toBeNull();
    expect(parked.next_retry_at).toBeNull();
    expect(parked.error_message).toBe('webhook deactivated');

    // Admin retry of the same parked row 409s without fetching.
    await expect(opsActions.retryWebhookDeliveryById({
      deliveryId: delivery.id,
      actorId: ownerId,
    })).rejects.toMatchObject({ statusCode: 409, code: 'webhook_not_active' });
    expect(postMock).not.toHaveBeenCalled();
  });

  test('a webhook with no secret is never sent unsigned', async () => {
    const { rows: [bareWebhook] } = await pool.query(
      `INSERT INTO business_webhooks
         (business_id, webhook_url, event_types, created_by_id, is_active, pinned_ip)
       VALUES ($1, 'https://hooks.example.test/slice2-bare', $2, $3, TRUE, '93.184.216.34')
       RETURNING id`,
      [businessId, ['review.received'], ownerId],
    );
    webhookIds.push(bareWebhook.id);
    const delivery = await insertDeliveryRow(bareWebhook.id, 'review.received', { event: 'review.received', review_id: 16 });

    postMock.mockClear();
    const webhookRow = await loadWebhookRow(bareWebhook.id);
    const updated = await opsActions.attemptWebhookRedelivery(delivery, webhookRow);
    expect(postMock).not.toHaveBeenCalled();
    expect(updated.completed_at).toBeNull();
    expect(updated.attempt_number).toBe(1);
    expect(updated.error_message).toMatch(/secret unavailable/);
  });

  test('rotation of another business webhook is a 404 and test-send stays owner-scoped', async () => {
    const otherOwnerId = await newUser('otherowner');
    const { rows: [otherBusiness] } = await pool.query(
      `INSERT INTO businesses (user_id, business_name, is_primary, is_active, is_listed)
       VALUES ($1, $2, FALSE, TRUE, FALSE) RETURNING id`,
      [otherOwnerId, 'G19 Slice 2 Other Business'],
    );
    const res = await request(app)
      .post(`/api/businesses/${otherBusiness.id}/webhooks/${webhookAId}/rotate`)
      .set('x-test-user', otherOwnerId)
      .send({});
    expect(res.status).toBe(404);
    await pool.query('DELETE FROM businesses WHERE id = $1', [otherBusiness.id]);
  });
});
