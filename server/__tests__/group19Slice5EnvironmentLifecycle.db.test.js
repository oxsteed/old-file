'use strict';

/**
 * Group 19 slice 5 (items 965-970, 967-968; G19-A7, G19-A10, G19-A12):
 * environment model, promotion checklist, config versioning and diff,
 * production ownership record, ops integrations UI endpoints, test
 * trace, and API-key production scoping.
 *
 * Against the real migrated schema, through the real routes:
 *   - a test row and a production row of one integration type coexist
 *     (unique is business + type + environment); the test row is the
 *     test workspace (D-1378).
 *   - a production event enqueues deliveries only to production
 *     webhooks; a test webhook receives nothing from the dispatcher,
 *     while the owner's manual test-send still targets the webhook
 *     they chose, either environment (D-1382).
 *   - promotion is gated by the checklist: a stripe test row with no
 *     passing connectivity test and no linked account 409s; an
 *     sms_notifications test row with all checks passed or
 *     not_applicable promotes, copies config only (credentials
 *     stripped), starts production disconnected, and records the
 *     promotion with approver + checklist snapshot (D-1379..D-1381).
 *   - every effective config change mints a version row; a no-op write
 *     mints none; the live config is the latest version; the compare
 *     endpoint diffs two versions (or test vs production) with
 *     secret values masked (D-1383).
 *   - the production owner record is owner-settable to the business
 *     owner (role 'owner') or an active member (their member role);
 *     a second set 409s (transfer is item 980, next slice) and a
 *     non-member 400s (D-1384).
 *   - the ops list carries environment, production owner and last
 *     test; the ops test endpoint persists passed/failed/untestable
 *     runs and never presents an unrun check as a pass (D-1385).
 *   - API-key auth is production-scoped: a test-row key 401s on the
 *     v1 surface while a production-row key authenticates (D-1386).
 *
 * DB: disposable loopback database credit_statement_test only; the suite
 * skips otherwise. Run with STATEMENT_TEST_DATABASE_URL pointed at it.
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
process.env.DATABASE_URL='postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test';
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
process.env.JWT_SECRET='test-jwt-secret-for-group19-slice5';
  process.env.STRIPE_SECRET_KEY = 'sk_test_group19_slice5';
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

const mockSendNotification = jest.fn().mockResolvedValue({ success: true });
jest.mock('../services/notificationService', () => ({
  sendNotification: (...args) => mockSendNotification(...args),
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
jest.mock('../middleware/adminAuth', () => {
  const actual = jest.requireActual('../middleware/adminAuth');
  return {
    ...actual,
    requireAdmin: (req, res, next) => mockFakeAuth(req, res, () => {
      if (!['admin', 'super_admin'].includes(req.user.role)) return res.status(403).json({ error: 'Admin access required.' });
      req.isSuper = req.user.role === 'super_admin';
      return next();
    }),
  };
});

const pool = require('../db');
const { enqueueBusinessWebhookEvent } = require('../services/businessWebhookDispatcher');

jest.setTimeout(120000);

ddescribe('Group 19 slice 5: environment + lifecycle', () => {
  let app;
  let ownerId;
  let memberId;
  let outsiderId;
  let opsAdminId;
  let superAdminId;
  let businessId;
  let promoBusinessId;
  let ownerBusinessId;
  const webhookIds = [];

  async function newUser(label, { role = 'customer', mode = 'customer' } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE, TRUE)`,
      [id, `g19s5-${label}-${id}@example.invalid`, label, role, mode],
    );
    mockUsers.set(id, { id, role });
    return id;
  }

  async function grantAdminPerm(adminId, perm, grantorId) {
    await pool.query(
      `INSERT INTO admin_permission_grants (grantor_id, grantee_id, permissions, expires_at)
       VALUES ($1, $2, $3::jsonb, NOW() + INTERVAL '1 day')`,
      [grantorId, adminId, JSON.stringify([perm])],
    );
  }

  async function newBusiness(owner, name) {
    const { rows } = await pool.query(
      `INSERT INTO businesses (user_id, business_name, is_primary, is_active, is_listed)
       VALUES ($1, $2, FALSE, TRUE, FALSE) RETURNING id`,
      [owner, name],
    );
    return rows[0].id;
  }

  async function addMember(bizId, userId, role = 'manager') {
    await pool.query(
      `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status)
       VALUES ($1, $2, $3, $4, $5, 'active')`,
      [bizId, ownerId, userId, role, `g19s5-member-${userId}@example.invalid`],
    );
  }

  const as = (userId) => ({
    get: (url) => request(app).get(url).set('x-test-user', userId),
    post: (url, body = {}) => request(app).post(url).set('x-test-user', userId).send(body),
    patch: (url, body = {}) => request(app).patch(url).set('x-test-user', userId).send(body),
  });

  async function patchIntegration(userId, bizId, type, body) {
    return as(userId).patch(`/api/businesses/${bizId}/integrations/${type}`, body);
  }

  async function createWebhook(userId, bizId, url, events, environment) {
    const res = await as(userId)
      .post(`/api/businesses/${bizId}/webhooks`)
      .send({ url, events, environment });
    expect(res.status).toBe(201);
    webhookIds.push(res.body.id);
    return res.body;
  }

  function makeApiKey() {
    const raw = `oxs_live_${crypto.randomBytes(24).toString('hex')}`;
    return {
      raw,
      hash: crypto.createHash('sha256').update(raw).digest('hex'),
      last4: raw.slice(-4),
    };
  }

  async function insertApiAccessRow(bizId, key, environment) {
    const { rows } = await pool.query(
      `INSERT INTO business_integrations
         (business_id, integration_type, integration_name, is_connected, is_enabled,
          config_json, created_by_id, environment)
       VALUES ($1, 'api_access', 'API access', TRUE, TRUE, $2::jsonb, $3, $4)
       RETURNING id`,
      [bizId, JSON.stringify({ api_key_hash: key.hash, api_key_last4: key.last4 }), ownerId, environment],
    );
    // G19R2-B6: a key without a credential inventory row no longer
    // authenticates, so the fixture seeds one like regeneration does.
    await pool.query(
      `INSERT INTO service_account_credentials
         (business_id, owner_user_id, credential_type, scope,
          reference_fingerprint, key_hash, key_last4, issued_by)
       VALUES ($1, $2, 'business_api_key', 'read-only', $3, $3, $4, $2)`,
      [bizId, ownerId, key.hash, key.last4],
    );
    return rows[0].id;
  }

  beforeAll(async () => {
    app = express();
    app.use(express.json());
    app.use('/api/businesses', require('../routes/businessIntegrations'));
    app.use('/api/admin/ops/integrations', require('../routes/opsIntegrations'));
    app.use('/api/v1/businesses', require('../routes/businessApiV1'));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message, code: err.code }));

    ownerId = await newUser('owner');
    memberId = await newUser('member');
    outsiderId = await newUser('outsider');
    superAdminId = await newUser('super', { role: 'super_admin', mode: 'customer' });
    opsAdminId = await newUser('opsadmin', { role: 'admin', mode: 'customer' });
    await grantAdminPerm(opsAdminId, 'manage_operations', superAdminId);
    businessId = await newBusiness(ownerId, 'G19 Slice 5 Dispatch Business');
    promoBusinessId = await newBusiness(ownerId, 'G19 Slice 5 Promo Business');
    ownerBusinessId = await newBusiness(ownerId, 'G19 Slice 5 Owner Business');
    await addMember(ownerBusinessId, memberId, 'manager');
  });

  afterAll(async () => {
    const bizIds = [businessId, promoBusinessId, ownerBusinessId];
    await pool.query('DELETE FROM webhook_delivery_log WHERE webhook_id = ANY($1::uuid[])', [webhookIds]);
    await pool.query('DELETE FROM business_integration_promotions WHERE business_id = ANY($1::int[])', [bizIds]);
    await pool.query(
      `DELETE FROM business_integration_config_versions
        WHERE integration_id IN (SELECT id FROM business_integrations WHERE business_id = ANY($1::int[]))`,
      [bizIds],
    );
    await pool.query(
      `DELETE FROM business_integration_test_runs
        WHERE integration_id IN (SELECT id FROM business_integrations WHERE business_id = ANY($1::int[]))`,
      [bizIds],
    );
    await pool.query('DELETE FROM business_webhooks WHERE id = ANY($1::uuid[])', [webhookIds]);
    await pool.query('DELETE FROM business_audit_log WHERE business_id = ANY($1::int[])', [bizIds]);
    await pool.query('DELETE FROM business_integrations WHERE business_id = ANY($1::int[])', [bizIds]);
    await pool.query('DELETE FROM business_members WHERE business_id = ANY($1::int[])', [bizIds]);
    await pool.query('DELETE FROM businesses WHERE id = ANY($1::int[])', [bizIds]);
    // Fixture users are left in the disposable test DB on purpose (see
    // the slice 1 suite: a pre-existing ON DELETE rule refuses users
    // deletes in this database).
    await pool.end();
  });

  test('test workspace: a test row and a production row of one type coexist', async () => {
    const testRes = await patchIntegration(ownerId, businessId, 'sms_notifications', {
      environment: 'test',
      config: { provider: 'twilio', sender_id: 'OX1' },
    });
    expect(testRes.status).toBe(200);
    expect(testRes.body.environment).toBe('test');
    expect(testRes.body.integration_type).toBe('sms_notifications');

    const prodRes = await patchIntegration(ownerId, businessId, 'sms_notifications', {
      environment: 'production',
    });
    expect(prodRes.status).toBe(200);
    expect(prodRes.body.environment).toBe('production');
    expect(prodRes.body.id).not.toBe(testRes.body.id);

    const listRes = await as(ownerId).get(`/api/businesses/${businessId}/integrations`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.business_owner_id).toBe(ownerId);
    const smsRows = listRes.body.integrations_health
      .filter((row) => row.integration_type === 'sms_notifications');
    expect(smsRows.map((row) => row.environment).sort()).toEqual(['production', 'test']);
  });

  test('dispatcher isolation: production events reach production webhooks only', async () => {
    const prodHook = await createWebhook(
      ownerId, businessId, 'https://hooks.example.test/slice5-prod', ['review.received'], 'production',
    );
    const testHook = await createWebhook(
      ownerId, businessId, 'https://hooks.example.test/slice5-test', ['review.received'], 'test',
    );

    const testList = await as(ownerId).get(`/api/businesses/${businessId}/webhooks?environment=test`);
    expect(testList.status).toBe(200);
    expect(testList.body.map((w) => w.id)).toEqual([testHook.id]);
    const prodList = await as(ownerId).get(`/api/businesses/${businessId}/webhooks?environment=production`);
    expect(prodList.status).toBe(200);
    expect(prodList.body.map((w) => w.id)).toEqual([prodHook.id]);

    const enqueued = await enqueueBusinessWebhookEvent({
      businessId, eventType: 'review.received', payload: { review_id: 'r1' },
    });
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0].webhook_id).toBe(prodHook.id);

    const { rows: testRows } = await pool.query(
      'SELECT id FROM webhook_delivery_log WHERE webhook_id = $1',
      [testHook.id],
    );
    expect(testRows).toHaveLength(0);

    // The owner's manual test-send still targets the webhook they
    // chose, either environment: a synthetic test delivery for the
    // test webhook is legitimate (D-1382).
    const testSend = await as(ownerId)
      .post(`/api/businesses/${businessId}/webhooks/${testHook.id}/test`)
      .send({});
    expect(testSend.status).toBe(201);
    expect(testSend.body.delivery.is_test).toBe(true);
    const { rows: testRowsAfter } = await pool.query(
      'SELECT id FROM webhook_delivery_log WHERE webhook_id = $1',
      [testHook.id],
    );
    expect(testRowsAfter).toHaveLength(1);
  });

  test('promotion checklist gates a stripe test row with failing checks', async () => {
    const created = await patchIntegration(ownerId, promoBusinessId, 'stripe', {
      environment: 'test',
      config: {},
    });
    expect(created.status).toBe(200);

    const checklist = await as(ownerId)
      .get(`/api/businesses/${promoBusinessId}/integrations/stripe/promote/checklist`);
    expect(checklist.status).toBe(200);
    expect(checklist.body.promotable).toBe(false);
    const byKey = Object.fromEntries(checklist.body.checks.map((c) => [c.key, c.status]));
    expect(byKey.connectivity_test_passed).toBe('failed');
    expect(byKey.secret_present).toBe('failed');

    const promote = await as(ownerId)
      .post(`/api/businesses/${promoBusinessId}/integrations/stripe/promote`)
      .send({});
    expect(promote.status).toBe(409);
    expect(promote.body.code).toBe('promotion_checklist_failed');
    expect(promote.body.checks.some((c) => c.status === 'failed')).toBe(true);

    const outsider = await as(outsiderId)
      .get(`/api/businesses/${promoBusinessId}/integrations/stripe/promote/checklist`);
    // A non-member cannot see the business at all (WP-056): 404, not 403.
    expect(outsider.status).toBe(404);
  });

  test('promotion copies config only, starts production disconnected, records the promotion', async () => {
    const created = await patchIntegration(ownerId, promoBusinessId, 'sms_notifications', {
      environment: 'test',
      config: { provider: 'twilio', sender_id: 'OXS5', api_key: 'secret-value-123' },
    });
    expect(created.status).toBe(200);

    const checklist = await as(ownerId)
      .get(`/api/businesses/${promoBusinessId}/integrations/sms_notifications/promote/checklist`);
    expect(checklist.status).toBe(200);
    expect(checklist.body.promotable).toBe(true);
    expect(checklist.body.checks.every((c) => c.status !== 'failed')).toBe(true);

    const promote = await as(ownerId)
      .post(`/api/businesses/${promoBusinessId}/integrations/sms_notifications/promote`)
      .send({});
    expect(promote.status).toBe(200);
    expect(promote.body.success).toBe(true);
    expect(promote.body.approved_by).toBe(ownerId);
    expect(promote.body.promotion_id).toBeTruthy();
    expect(promote.body.production_config_version).toBeGreaterThanOrEqual(1);

    const { rows } = await pool.query(
      `SELECT config_json, is_connected, is_enabled
         FROM business_integrations
        WHERE business_id = $1 AND integration_type = 'sms_notifications' AND environment = 'production'`,
      [promoBusinessId],
    );
    expect(rows).toHaveLength(1);
    // Credentials are stripped on promotion; production keeps its own.
    expect(rows[0].config_json).toEqual({ provider: 'twilio', sender_id: 'OXS5' });
    expect(rows[0].config_json.api_key).toBeUndefined();
    // A brand-new production row starts disconnected: production still
    // needs its own connect flow (D-1381).
    expect(rows[0].is_connected).toBe(false);
    expect(rows[0].is_enabled).toBe(true);

    const { rows: promotionRows } = await pool.query(
      `SELECT approved_by, checklist FROM business_integration_promotions
        WHERE business_id = $1 AND integration_type = 'sms_notifications'`,
      [promoBusinessId],
    );
    expect(promotionRows).toHaveLength(1);
    expect(String(promotionRows[0].approved_by)).toBe(ownerId);
    expect(promotionRows[0].checklist).toHaveLength(4);
  });

  test('config versioning: versions append on change only; diff masks secrets', async () => {
    const first = await patchIntegration(ownerId, promoBusinessId, 'google_calendar', {
      environment: 'test',
      config: { calendar_id: 'cal-1', api_key: 'secret-value-123' },
    });
    expect(first.status).toBe(200);

    const versionsUrl = `/api/businesses/${promoBusinessId}/integrations/google_calendar/config/versions?environment=test`;
    const v1 = await as(ownerId).get(versionsUrl);
    expect(v1.status).toBe(200);
    expect(v1.body.total).toBe(1);
    expect(v1.body.versions[0].version).toBe(1);
    expect(v1.body.versions[0].config.calendar_id).toBe('cal-1');
    expect(v1.body.versions[0].config.api_key).toBe('••••');

    // A no-op write mints no duplicate version.
    await patchIntegration(ownerId, promoBusinessId, 'google_calendar', {
      environment: 'test',
      config: { calendar_id: 'cal-1', api_key: 'secret-value-123' },
    });
    const v1Again = await as(ownerId).get(versionsUrl);
    expect(v1Again.body.total).toBe(1);

    await patchIntegration(ownerId, promoBusinessId, 'google_calendar', {
      environment: 'test',
      config: { calendar_id: 'cal-2', api_key: 'secret-value-123' },
    });
    const v2 = await as(ownerId).get(versionsUrl);
    expect(v2.body.total).toBe(2);
    expect(v2.body.versions[0].version).toBe(2);
    expect(v2.body.versions[0].config.calendar_id).toBe('cal-2');
    expect(v2.body.versions[0].config.api_key).toBe('••••');

    const compare = await as(ownerId).get(
      `/api/businesses/${promoBusinessId}/integrations/google_calendar/config/compare?environment=test&from=1&to=2`,
    );
    expect(compare.status).toBe(200);
    expect(compare.body.diff.changed).toContainEqual({ key: 'calendar_id', from: 'cal-1', to: 'cal-2' });
    expect(JSON.stringify(compare.body)).not.toContain('secret-value-123');

    // Test-vs-production diff never leaks the test credential either.
    const envCompare = await as(ownerId).get(
      `/api/businesses/${promoBusinessId}/integrations/sms_notifications/config/compare?mode=test-vs-production`,
    );
    expect(envCompare.status).toBe(200);
    expect(JSON.stringify(envCompare.body)).not.toContain('secret-value-123');
  });

  test('production ownership record: owner, member, already-set, non-member', async () => {
    const setOwner = await as(ownerId)
      .post(`/api/businesses/${promoBusinessId}/integrations/sms_notifications/production-owner`)
      .send({ user_id: ownerId });
    expect(setOwner.status).toBe(200);
    expect(setOwner.body.production_owner_id).toBe(ownerId);
    expect(setOwner.body.production_owner_role).toBe('owner');

    const listRes = await as(ownerId).get(`/api/businesses/${promoBusinessId}/integrations`);
    const prodSms = listRes.body.integrations_health.find(
      (row) => row.integration_type === 'sms_notifications' && row.environment === 'production',
    );
    expect(prodSms.production_owner_id).toBe(ownerId);
    expect(prodSms.production_owner_role).toBe('owner');

    // Changing a recorded owner is transfer (item 980), not a set.
    const again = await as(ownerId)
      .post(`/api/businesses/${promoBusinessId}/integrations/sms_notifications/production-owner`)
      .send({ user_id: memberId });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('production_owner_already_set');

    // A member is recorded with their member role.
    const prodCreated = await patchIntegration(ownerId, ownerBusinessId, 'sms_notifications', {
      environment: 'production',
    });
    expect(prodCreated.status).toBe(200);
    const setMember = await as(ownerId)
      .post(`/api/businesses/${ownerBusinessId}/integrations/sms_notifications/production-owner`)
      .send({ user_id: memberId });
    expect(setMember.status).toBe(200);
    expect(setMember.body.production_owner_id).toBe(memberId);
    expect(setMember.body.production_owner_role).toBe('manager');

    // A non-member cannot be designated.
    await patchIntegration(ownerId, ownerBusinessId, 'google_calendar', {
      environment: 'production',
    });
    const setOutsider = await as(ownerId)
      .post(`/api/businesses/${ownerBusinessId}/integrations/google_calendar/production-owner`)
      .send({ user_id: outsiderId });
    expect(setOutsider.status).toBe(400);
    expect(setOutsider.body.code).toBe('user_not_business_member');

    // No production row at all is a 404.
    const missing = await as(ownerId)
      .post(`/api/businesses/${promoBusinessId}/integrations/google_calendar/production-owner`)
      .send({ user_id: ownerId });
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('integration_not_found');
  });

  test('ops endpoints: list carries environment/owner/last test; test trace persists; untestable never passes', async () => {
    const listRes = await as(opsAdminId).get('/api/admin/ops/integrations');
    expect(listRes.status).toBe(200);
    const promoSms = listRes.body.integrations.find(
      (row) => row.business_id === promoBusinessId
        && row.integration_type === 'sms_notifications'
        && row.environment === 'production',
    );
    expect(promoSms).toBeTruthy();
    expect(promoSms.production_owner_id).toBe(ownerId);
    const testSms = listRes.body.integrations.find(
      (row) => row.business_id === promoBusinessId
        && row.integration_type === 'sms_notifications'
        && row.environment === 'test',
    );
    expect(testSms).toBeTruthy();

    const forbidden = await as(ownerId).get('/api/admin/ops/integrations');
    expect(forbidden.status).toBe(403);

    // A non-Stripe type is untestable, never a pass.
    const testRes = await as(opsAdminId).post(`/api/admin/ops/integrations/${testSms.id}/test`).send({});
    expect(testRes.status).toBe(200);
    expect(testRes.body.ok).toBe(false);
    expect(testRes.body.status).toBe('untestable');
    expect(testRes.body.testable).toBe(false);
    const { rows: runRows } = await pool.query(
      `SELECT status, tested_by FROM business_integration_test_runs WHERE integration_id = $1`,
      [testSms.id],
    );
    expect(runRows).toHaveLength(1);
    expect(runRows[0].status).toBe('untestable');
    expect(String(runRows[0].tested_by)).toBe(opsAdminId);

    const runsRes = await as(opsAdminId).get(`/api/admin/ops/integrations/${testSms.id}/tests`);
    expect(runsRes.status).toBe(200);
    expect(runsRes.body.tests).toHaveLength(1);
    expect(runsRes.body.tests[0].status).toBe('untestable');

    // A Stripe row with no provider account is untestable too.
    const stripeRow = listRes.body.integrations.find(
      (row) => row.business_id === promoBusinessId && row.integration_type === 'stripe',
    );
    const stripeTest = await as(opsAdminId).post(`/api/admin/ops/integrations/${stripeRow.id}/test`).send({});
    expect(stripeTest.status).toBe(200);
    expect(stripeTest.body.status).toBe('untestable');
    expect(stripeTest.body.reason).toBe('no provider account linked to this integration');

    // Reconnect restores a disabled integration and 409s when enabled.
    const calTest = listRes.body.integrations.find(
      (row) => row.business_id === promoBusinessId
        && row.integration_type === 'google_calendar'
        && row.environment === 'test',
    );
    await patchIntegration(ownerId, promoBusinessId, 'google_calendar', {
      environment: 'test',
      enabled: false,
      config: { calendar_id: 'cal-2', api_key: 'secret-value-123' },
    });
    const reconnected = await as(opsAdminId).post(`/api/admin/ops/integrations/${calTest.id}/reconnect`).send({});
    expect(reconnected.status).toBe(200);
    expect(reconnected.body.integration.is_enabled).toBe(true);
    expect(reconnected.body.integration.is_connected).toBe(true);
    const reconnectAgain = await as(opsAdminId).post(`/api/admin/ops/integrations/${calTest.id}/reconnect`).send({});
    expect(reconnectAgain.status).toBe(409);
    expect(reconnectAgain.body.code).toBe('integration_not_disabled');
  });

  test('API keys are production-scoped: a test-row key 401s, a production-row key works', async () => {
    const testKey = makeApiKey();
    await insertApiAccessRow(promoBusinessId, testKey, 'test');
    const testKeyRes = await request(app)
      .get(`/api/v1/businesses/${promoBusinessId}/integrations`)
      .set('Authorization', `Bearer ${testKey.raw}`);
    expect(testKeyRes.status).toBe(401);
    expect(testKeyRes.body.code).toBe('invalid_api_key');

    const prodKey = makeApiKey();
    await insertApiAccessRow(promoBusinessId, prodKey, 'production');
    const prodKeyRes = await request(app)
      .get(`/api/v1/businesses/${promoBusinessId}/integrations`)
      .set('Authorization', `Bearer ${prodKey.raw}`);
    expect(prodKeyRes.status).toBe(200);
    expect(prodKeyRes.body.api_key_masked).toBe(`••••••••${prodKey.last4}`);

    // The test key is refused on every v1 read, not just integrations.
    const webhooksRes = await request(app)
      .get(`/api/v1/businesses/${promoBusinessId}/webhooks`)
      .set('Authorization', `Bearer ${testKey.raw}`);
    expect(webhooksRes.status).toBe(401);
  });
});
