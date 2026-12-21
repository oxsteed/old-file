'use strict';

/**
 * Group 19 slice 1 (items 961-975), G19-A1 outbound webhook dispatcher.
 *
 * Against the real migrated schema, through the real routes, dispatcher and
 * retry worker:
 *   - enqueue writes one pending row per ACTIVE webhook subscribed to the
 *     event, and none for inactive, unsubscribed, or other-business
 *     webhooks; an unknown event type is rejected.
 *   - createWebhook rejects unknown event types; the owner test-send
 *     endpoint queues a webhook.test row marked is_test, owner-scoped
 *     (another business's webhook is a 404).
 *   - the retry worker delivers due rows (completed_at + HTTP status set)
 *     and afterwards listWebhooks reports a real last_delivery_at, so the
 *     owner "Last delivery" label stops showing "Never".
 *   - the worker parks deliveries whose webhook was deactivated after
 *     enqueue instead of dispatching to them, and the admin retry refuses
 *     them with 409.
 *   - submitting a business review enqueues a review.received delivery
 *     for the business's subscribed webhooks (best-effort, the review
 *     still succeeds).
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
  process.env.JWT_SECRET = 'group19-slice1-test-secret';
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
const reviewsController = require('../controllers/reviewsController');

jest.setTimeout(120000);


ddescribe('Group 19 slice 1: outbound webhook dispatcher (G19-A1)', () => {
  let app;
  let ownerId;
  let customerId;
  let otherOwnerId;
  let businessId;
  let otherBusinessId;
  let webhookId;
  let inactiveWebhookId;
  let unsubscribedWebhookId;
  let otherBusinessWebhookId;
  const createdDeliveryIds = [];

  async function newUser(label) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', 'customer', 'customer', TRUE, TRUE)`,
      [id, `g19s1-${label}-${id}@example.invalid`, label],
    );
    mockUsers.set(id, { id, role: 'customer' });
    return id;
  }

  async function newBusiness(owner, name) {
    const { rows } = await pool.query(
      `INSERT INTO businesses (user_id, business_name, is_primary, is_active, is_listed)
       VALUES ($1, $2, FALSE, TRUE, FALSE) RETURNING id`,
      [owner, name],
    );
    return rows[0].id;
  }

  async function newWebhook(business, events, { active = true } = {}) {
    const { rows } = await pool.query(
      `INSERT INTO business_webhooks
         (business_id, webhook_url, webhook_secret, event_types, created_by_id, is_active, pinned_ip)
       VALUES ($1, 'https://hooks.example.test/deliver', 'whsec_test', $2, $3, $4, '93.184.216.34')
       RETURNING id`,
      [business, events, ownerId, active],
    );
    return rows[0].id;
  }

  beforeAll(async () => {
    postMock.mockReset().mockResolvedValue({ status: 200, bodyText: 'ok' });
    app = express();
    app.use(express.json());
    app.use('/api/businesses', require('../routes/businessIntegrations'));
    app.post('/api/reviews/business/:businessId/submit', mockFakeAuth, reviewsController.submitReview);
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message, code: err.code }));

    ownerId = await newUser('owner');
    customerId = await newUser('customer');
    otherOwnerId = await newUser('otherowner');
    businessId = await newBusiness(ownerId, 'G19 Slice 1 Business');
    otherBusinessId = await newBusiness(otherOwnerId, 'G19 Slice 1 Other Business');
    webhookId = await newWebhook(businessId, ['review.received']);
    inactiveWebhookId = await newWebhook(businessId, ['review.received'], { active: false });
    unsubscribedWebhookId = await newWebhook(businessId, ['payment.received']);
    otherBusinessWebhookId = await newWebhook(otherBusinessId, ['review.received']);
  });

  afterAll(async () => {
    postMock.mockRestore();
    await pool.query('DELETE FROM webhook_delivery_log WHERE webhook_id = ANY($1::uuid[])', [
      [webhookId, inactiveWebhookId, unsubscribedWebhookId, otherBusinessWebhookId],
    ]);
    await pool.query('DELETE FROM business_audit_log WHERE business_id = ANY($1::int[])', [
      [businessId, otherBusinessId],
    ]);
    await pool.query('DELETE FROM business_reviews WHERE business_id = $1', [businessId]);
    await pool.query('DELETE FROM business_leads WHERE business_id = $1', [businessId]);
    await pool.query('DELETE FROM business_webhooks WHERE id = ANY($1::uuid[])', [
      [webhookId, inactiveWebhookId, unsubscribedWebhookId, otherBusinessWebhookId],
    ]);
    await pool.query('DELETE FROM businesses WHERE id = ANY($1::int[])', [[businessId, otherBusinessId]]);
    // Fixture users are left in the disposable test DB on purpose: the
    // test database carries an ON DELETE DO INSTEAD NOTHING rule on
    // oxsteed_credit_partner_funding_records, which makes Postgres refuse
    // ANY users delete with "referential integrity query ... gave
    // unexpected result" (pre-existing quirk, unrelated to this slice).
    // Group 9 DB tests follow the same leave-fixtures pattern.
    await pool.end();
  });

  test('enqueue writes one pending row only for the active subscribed webhook', async () => {
    const rows = await dispatcher.enqueueBusinessWebhookEvent({
      businessId,
      eventType: 'review.received',
      payload: { event: 'review.received', review_id: 900001 },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].webhook_id).toBe(webhookId);
    expect(rows[0].attempt_number).toBe(0);
    expect(rows[0].is_test).toBe(false);
    expect(rows[0].completed_at).toBeNull();
    expect(new Date(rows[0].next_retry_at).getTime()).toBeLessThanOrEqual(Date.now() + 5000);
    createdDeliveryIds.push(rows[0].id);

    const { rows: all } = await pool.query(
      `SELECT webhook_id FROM webhook_delivery_log
        WHERE event_type = 'review.received' AND payload->>'review_id' = '900001'`,
    );
    expect(all.map(r => r.webhook_id)).toEqual([webhookId]);
  });

  test('enqueue rejects an unknown event type', async () => {
    await expect(dispatcher.enqueueBusinessWebhookEvent({
      businessId,
      eventType: 'order.created',
      payload: {},
    })).rejects.toMatchObject({ status: 400, code: 'unknown_event_type' });
  });

  test('createWebhook rejects unknown event types at registration', async () => {
    const res = await request(app)
      .post(`/api/businesses/${businessId}/webhooks`)
      .set('x-test-user', ownerId)
      .send({ url: 'https://hooks.example.test/deliver', events: ['order.created'] });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('unknown_event_type');
  });

  test('owner test-send queues a webhook.test row marked is_test; another business gets 404', async () => {
    const otherRes = await request(app)
      .post(`/api/businesses/${otherBusinessId}/webhooks/${webhookId}/test`)
      .set('x-test-user', otherOwnerId)
      .send({});
    expect(otherRes.status).toBe(404);

    const res = await request(app)
      .post(`/api/businesses/${businessId}/webhooks/${webhookId}/test`)
      .set('x-test-user', ownerId)
      .send({});
    expect(res.status).toBe(201);
    expect(res.body.delivery.event_type).toBe('webhook.test');
    expect(res.body.delivery.is_test).toBe(true);
    expect(res.body.delivery.status).toBe('pending');
    expect(res.body.delivery.payload.test).toBe(true);
    createdDeliveryIds.push(res.body.delivery.id);
  });

  test('retry worker delivers due rows and listWebhooks then reports a real last delivery', async () => {
    const result = await worker.runWebhookRetryWorker();
    expect(result.locked).toBe(true);
    expect(result.delivered).toBeGreaterThanOrEqual(2);

    const { rows } = await pool.query(
      `SELECT id, completed_at, http_status_code FROM webhook_delivery_log WHERE id = ANY($1::uuid[])`,
      [createdDeliveryIds],
    );
    expect(rows).toHaveLength(createdDeliveryIds.length);
    for (const row of rows) {
      expect(row.completed_at).not.toBeNull();
      expect(row.http_status_code).toBe(200);
      expect(dispatcher.getDeliveryStatus(row)).toBe('delivered');
    }
    expect(postMock).toHaveBeenCalledWith(
      'https://hooks.example.test/deliver',
      expect.objectContaining({ ips: ['93.184.216.34'] }),
    );

    const listRes = await request(app)
      .get(`/api/businesses/${businessId}/webhooks`)
      .set('x-test-user', ownerId);
    expect(listRes.status).toBe(200);
    const listed = listRes.body.find(w => w.id === webhookId);
    expect(listed).toBeDefined();
    expect(listed.last_delivery_at).not.toBeNull();
  });

  test('worker parks deliveries for a deactivated webhook instead of dispatching', async () => {
    postMock.mockClear();
    const parkedWebhookId = await newWebhook(businessId, ['review.received']);
    const rows = await dispatcher.enqueueBusinessWebhookEvent({
      businessId,
      eventType: 'review.received',
      payload: { event: 'review.received', review_id: 2 },
    });
    // One row per active subscribed webhook: the original webhook plus the
    // one just created for this test. Drop the original's row so the worker
    // run below has only the parked webhook's row due, and fetch must stay
    // untouched.
    expect(rows).toHaveLength(2);
    const deliveryId = rows.find(r => r.webhook_id === parkedWebhookId).id;
    await pool.query(
      'DELETE FROM webhook_delivery_log WHERE id = $1',
      [rows.find(r => r.webhook_id === webhookId).id],
    );
    await pool.query('UPDATE business_webhooks SET is_active = FALSE WHERE id = $1', [parkedWebhookId]);

    const result = await worker.runWebhookRetryWorker();
    expect(result.skipped).toBeGreaterThanOrEqual(1);

    const { rows: parked } = await pool.query(
      'SELECT * FROM webhook_delivery_log WHERE id = $1', [deliveryId],
    );
    expect(parked[0].completed_at).toBeNull();
    expect(parked[0].next_retry_at).toBeNull();
    expect(parked[0].error_message).toBe('webhook deactivated');
    expect(dispatcher.getDeliveryStatus(parked[0])).toBe('failed');
    expect(postMock).not.toHaveBeenCalled();

    await expect(opsActions.retryWebhookDeliveryById({
      deliveryId,
      actorId: ownerId,
    })).rejects.toMatchObject({ statusCode: 409, code: 'webhook_not_active' });

    await pool.query('DELETE FROM webhook_delivery_log WHERE id = $1', [deliveryId]);
    await pool.query('DELETE FROM business_webhooks WHERE id = $1', [parkedWebhookId]);
  });

  test('submitting a business review enqueues review.received for subscribed webhooks', async () => {
    const { rows: [lead] } = await pool.query(
      `INSERT INTO business_leads (business_id, customer_id, status, completed_at)
       VALUES ($1, $2, 'completed', NOW()) RETURNING id`,
      [businessId, customerId],
    );
    const res = await request(app)
      .post(`/api/reviews/business/${businessId}/submit`)
      .set('x-test-user', customerId)
      .send({ leadId: lead.id, rating: 5, testimonial: 'Excellent work, highly recommended.' });
    expect(res.status).toBe(201);

    const { rows } = await pool.query(
      `SELECT * FROM webhook_delivery_log
        WHERE webhook_id = $1 AND event_type = 'review.received'
          AND payload->>'review_id' = $2`,
      [webhookId, String(res.body.id)],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].attempt_number).toBe(0);
    expect(rows[0].payload.rating).toBe(5);
    createdDeliveryIds.push(rows[0].id);
  });
});
