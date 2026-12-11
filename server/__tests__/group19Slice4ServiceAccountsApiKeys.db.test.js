'use strict';

/**
 * Group 19 slice 4 (items 961 / G19-A8, G19-A2, G19-A15):
 * service-account credential inventory, API-key authentication, and
 * the API-key grace period.
 *
 * Against the real migrated schema, through the real routes:
 *   - an issued provisioning report creates one inventory row
 *     (owner = applicant, scope = kind, fingerprint = SHA-256 of the
 *     reported reference, expiry unknown, last-used null) and links
 *     the request row and the applicant receipt to it; a failed
 *     report creates no row.
 *   - the admin inventory list is kind-scoped and the applicant sees
 *     only their own rows; revoke marks the row, audit-logs it, and a
 *     second revoke 409s.
 *   - a business API key authenticates the read-only v1 surface for
 *     its own business only: unknown / revoked / expired keys 401,
 *     a cross-business key 404s, a write with a valid key 403s, and
 *     nothing in a failure reveals which business the key belongs to.
 *   - regeneration keeps the previous key usable for 24 hours, then
 *     it 401s; the new key is inventoried, the old row carries the
 *     grace expiry, the owner is notified, and the rotation is
 *     audit-logged. Revoking the key's inventory row 401s it at once.
 *   - a verified key presentation stamps last_used_at on its
 *     inventory row.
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
process.env.JWT_SECRET='test-jwt-secret-for-group19-slice4';
}

const mockSendNotification = jest.fn().mockResolvedValue({ success: true });
jest.mock('../services/notificationService', () => ({
  sendNotification: (...args) => mockSendNotification(...args),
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

jest.setTimeout(120000);

ddescribe('Group 19 slice 4: service-account inventory + API-key auth', () => {
  let app;
  let ownerId;
  let otherOwnerId;
  let applicantId;
  let otherApplicantId;
  let superAdminId;
  let reviewerId;
  let businessId;
  let otherBusinessId;
  const createdRequestIds = [];
  const createdCredentialIds = [];

  async function newUser(label, { role = 'customer', mode = 'customer' } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE, TRUE)`,
      [id, `g19s4-${label}-${id}@example.invalid`, label, role, mode],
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

  // Seed an approved, handed-off provisioning request straight in the
  // table: the approve and handoff steps are covered by the Group 17
  // decide-cases and route-provisioning suites.
  async function seedHandedOffProv({ kind = 'service_account', applicant = null } = {}) {
    const applicantIdLocal = applicant || (await newUser(`prov-applicant-${crypto.randomUUID()}`));
    const id = crypto.randomUUID();
    const { rows } = await pool.query(
      `INSERT INTO signup_provisioning_requests
         (id, user_id, kind, intent, status, decided_by, decided_at, version,
          issuance_status, owning_team, handoff_at, approved_scope)
       VALUES ($1, $2, $3, 'provision_service_account', 'approved', $4, NOW(), 2,
               'pending', 'platform_credentials', NOW(),
               '{"environment":"production","capabilities":["Read orders"],"note":"Read-only scope."}'::jsonb)
       RETURNING id, version`,
      [id, applicantIdLocal, kind, superAdminId],
    );
    createdRequestIds.push(String(rows[0].id));
    return { id: String(rows[0].id), applicantId: applicantIdLocal, version: Number(rows[0].version) };
  }

  const as = (userId) => ({
    get: (url) => request(app).get(url).set('x-test-user', userId),
    post: (url, body = {}) => request(app).post(url).set('x-test-user', userId).send(body),
    put: (url, body = {}) => request(app).put(url).set('x-test-user', userId).send(body),
    patch: (url, body = {}) => request(app).patch(url).set('x-test-user', userId).send(body),
    delete: (url) => request(app).delete(url).set('x-test-user', userId),
  });

  async function reportIssuance(userId, id, outcome, reference, version) {
    return as(userId).post(`/api/admin/signup-provisioning-requests/${id}/issuance`, {
      outcome, reference, expectedVersion: version,
    });
  }

  async function regenerateKey(userId, bizId) {
    const res = await as(userId).post(`/api/businesses/${bizId}/integrations/api-key/regenerate`).send({});
    expect(res.status).toBe(200);
    expect(res.body.api_key).toMatch(/^oxs_live_[0-9a-f]{48}$/);
    return res.body.api_key;
  }

  const v1 = (key, bizId, method = 'get', path = '') => {
    const req = request(app)[method](`/api/v1/businesses/${bizId}${path}`);
    if (key) req.set('Authorization', `Bearer ${key}`);
    return req;
  };

  beforeAll(async () => {
    app = express();
    app.use(express.json());
    app.use('/api/businesses', require('../routes/businessIntegrations'));
    app.use('/api/v1/businesses', require('../routes/businessApiV1'));
    const provRoutes = require('../routes/signupProvisioning');
    app.use('/api/me', provRoutes.meRouter);
    app.use('/api/admin/signup-provisioning-requests', provRoutes.adminRouter);
    const credRoutes = require('../routes/serviceAccountCredentials');
    app.use('/api/me/service-account-credentials', credRoutes.meRouter);
    app.use('/api/admin/service-account-credentials', credRoutes.adminRouter);
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message, code: err.code }));

    ownerId = await newUser('owner');
    otherOwnerId = await newUser('otherowner');
    applicantId = await newUser('applicant');
    otherApplicantId = await newUser('otherapplicant');
    superAdminId = await newUser('super', { role: 'super_admin', mode: 'customer' });
    reviewerId = await newUser('reviewer', { role: 'admin' });
    await grantAdminPerm(reviewerId, 'review_access_requests', superAdminId);
    businessId = await newBusiness(ownerId, 'G19 Slice 4 Business');
    otherBusinessId = await newBusiness(otherOwnerId, 'G19 Slice 4 Other Business');
  });

  afterAll(async () => {
    await pool.query('DELETE FROM service_account_credentials WHERE id = ANY($1::uuid[])', [createdCredentialIds]);
    await pool.query('DELETE FROM service_account_credentials WHERE provisioning_request_id = ANY($1::uuid[])', [createdRequestIds]);
    await pool.query('DELETE FROM provisioning_exceptions WHERE request_id = ANY($1::uuid[])', [createdRequestIds]);
    // No direct delete on signup_provisioning_decisions: the table is
    // append-only (trigger) and the request delete cascades to it.
    await pool.query('DELETE FROM signup_provisioning_requests WHERE id = ANY($1::uuid[])', [createdRequestIds]);
    await pool.query('DELETE FROM business_audit_log WHERE business_id = ANY($1::int[])', [[businessId, otherBusinessId]]);
    await pool.query('DELETE FROM business_integrations WHERE business_id = ANY($1::int[])', [[businessId, otherBusinessId]]);
    await pool.query('DELETE FROM businesses WHERE id = ANY($1::int[])', [[businessId, otherBusinessId]]);
    // Fixture users are left in the disposable test DB on purpose (see
    // the slice 1 suite: a pre-existing ON DELETE rule refuses users
    // deletes in this database).
    await pool.end();
  });

  test('issued report creates the inventory row and links the receipt to it', async () => {
    const seeded = await seedHandedOffProv({ kind: 'service_account', applicant: applicantId });
    const reference = 'svc-acct-2026-001';
    const res = await reportIssuance(superAdminId, seeded.id, 'issued', reference, seeded.version);
    expect(res.status).toBe(200);
    expect(res.body.request.serviceAccountCredentialId).toBeTruthy();

    const credentialId = res.body.request.serviceAccountCredentialId;
    createdCredentialIds.push(credentialId);
    const { rows } = await pool.query('SELECT * FROM service_account_credentials WHERE id = $1', [credentialId]);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(String(row.owner_user_id)).toBe(applicantId);
    expect(String(row.provisioning_request_id)).toBe(seeded.id);
    expect(row.credential_type).toBe('service_account');
    expect(row.scope).toBe('service_account');
    expect(row.reference).toBe(reference);
    expect(row.reference_fingerprint).toBe(
      crypto.createHash('sha256').update(reference).digest('hex'),
    );
    expect(row.key_hash).toBeNull();
    expect(row.status).toBe('active');
    expect(row.expires_at).toBeNull();
    expect(row.last_used_at).toBeNull();

    const receiptRes = await as(applicantId).get(`/api/me/signup-provisioning-requests/${seeded.id}/receipt`);
    expect(receiptRes.status).toBe(200);
    expect(receiptRes.body.receipt.serviceAccountCredentialId).toBe(credentialId);
    expect(receiptRes.body.receipt.grantId).toBeNull();
    const cred = receiptRes.body.receipt.serviceAccountCredential;
    expect(cred.id).toBe(credentialId);
    expect(cred.credentialType).toBe('service_account');
    expect(cred.scope).toBe('service_account');
    expect(cred.fingerprintPrefix).toBe(row.reference_fingerprint.slice(0, 12));
    expect(cred.status).toBe('active');
    expect(cred.expiryUnknown).toBe(true);
    expect(cred.expiresAt).toBeNull();
    expect(cred.lastUsedAt).toBeNull();
  });

  test('failed issuance creates no inventory row and the receipt carries none', async () => {
    const seeded = await seedHandedOffProv({ kind: 'device', applicant: applicantId });
    const res = await reportIssuance(superAdminId, seeded.id, 'failed', null, seeded.version);
    expect(res.status).toBe(200);
    expect(res.body.request.serviceAccountCredentialId).toBeNull();
    const { rows } = await pool.query(
      'SELECT id FROM service_account_credentials WHERE provisioning_request_id = $1',
      [seeded.id],
    );
    expect(rows).toHaveLength(0);
    const receiptRes = await as(applicantId).get(`/api/me/signup-provisioning-requests/${seeded.id}/receipt`);
    expect(receiptRes.status).toBe(200);
    expect(receiptRes.body.receipt.serviceAccountCredentialId).toBeNull();
    expect(receiptRes.body.receipt.serviceAccountCredential).toBeNull();
  });

  test('admin list is kind-scoped, the applicant sees only their own rows', async () => {
    const listRes = await as(reviewerId).get('/api/admin/service-account-credentials');
    expect(listRes.status).toBe(200);
    const ids = listRes.body.credentials.map((c) => c.id);
    expect(ids).toContain(createdCredentialIds[0]);
    const mine = listRes.body.credentials.find((c) => c.id === createdCredentialIds[0]);
    expect(mine.ownerUserId).toBe(applicantId);
    expect(mine.fingerprintPrefix).toHaveLength(12);
    expect(mine.referenceFingerprint).toBeUndefined();
    expect(mine.keyHash).toBeUndefined();

    const applicantRes = await as(applicantId).get('/api/me/service-account-credentials');
    expect(applicantRes.status).toBe(200);
    expect(applicantRes.body.credentials.map((c) => c.id)).toContain(createdCredentialIds[0]);

    const otherRes = await as(otherApplicantId).get('/api/me/service-account-credentials');
    expect(otherRes.status).toBe(200);
    expect(otherRes.body.credentials).toHaveLength(0);

    const customerRes = await as(otherApplicantId).get('/api/admin/service-account-credentials');
    expect(customerRes.status).toBe(403);
  });

  test('revoke marks the row, audit-logs it, and a second revoke 409s', async () => {
    const seeded = await seedHandedOffProv({ kind: 'device', applicant: applicantId });
    const issued = await reportIssuance(superAdminId, seeded.id, 'issued', 'dev-8842', seeded.version);
    expect(issued.status).toBe(200);
    const credentialId = issued.body.request.serviceAccountCredentialId;
    createdCredentialIds.push(credentialId);

    const res = await as(reviewerId).post(`/api/admin/service-account-credentials/${credentialId}/revoke`, { reason: 'Device retired.' });
    expect(res.status).toBe(200);
    expect(res.body.credential.status).toBe('revoked');
    expect(res.body.credential.revokedAt).toBeTruthy();
    expect(res.body.credential.revokeReason).toBe('Device retired.');

    const again = await as(reviewerId).post(`/api/admin/service-account-credentials/${credentialId}/revoke`, {});
    expect(again.status).toBe(409);

    const { rows } = await pool.query(
      `SELECT action FROM signup_provisioning_decisions
        WHERE request_id = $1 AND action = 'credential_revoked'`,
      [seeded.id],
    );
    expect(rows).toHaveLength(1);

    const filtered = await as(reviewerId).get('/api/admin/service-account-credentials?status=revoked');
    expect(filtered.status).toBe(200);
    expect(filtered.body.credentials.map((c) => c.id)).toContain(credentialId);
  });

  test('valid key reads own-business data; unknown key 401s with no business leak', async () => {
    const key = await regenerateKey(ownerId, businessId);
    const profile = await v1(key, businessId);
    expect(profile.status).toBe(200);
    expect(profile.body.name).toBe('G19 Slice 4 Business');
    expect(profile.body.id).toBe(businessId);

    const integrations = await v1(key, businessId, 'get', '/integrations');
    expect(integrations.status).toBe(200);
    expect(integrations.body.api_key_masked).toBe(`••••••••${key.slice(-4)}`);
    expect(integrations.body.api_key).toBeUndefined();

    const webhooks = await v1(key, businessId, 'get', '/webhooks');
    expect(webhooks.status).toBe(200);
    expect(Array.isArray(webhooks.body)).toBe(true);

    const noKey = await v1(null, businessId);
    expect(noKey.status).toBe(401);
    expect(noKey.body.code).toBe('invalid_api_key');

    const badKey = await v1('oxs_live_000000000000000000000000000000000000000000000000', businessId);
    expect(badKey.status).toBe(401);
    expect(badKey.body.code).toBe('invalid_api_key');
    expect(JSON.stringify(badKey.body)).not.toContain('G19 Slice 4');
    expect(JSON.stringify(badKey.body)).not.toContain(String(businessId));

    const malformed = await request(app).get(`/api/v1/businesses/${businessId}`)
      .set('Authorization', 'Bearer not-a-key');
    expect(malformed.status).toBe(401);
  });

  test('cross-business key 404s and a write with a valid key 403s', async () => {
    const key = await regenerateKey(ownerId, businessId);
    const cross = await v1(key, otherBusinessId);
    expect(cross.status).toBe(404);
    expect(cross.body).toEqual({ error: 'Not found' });

    const write = await v1(key, businessId, 'post', '/integrations');
    expect(write.status).toBe(403);
    expect(write.body.code).toBe('api_key_read_only');

    const del = await v1(key, businessId, 'delete', '/webhooks');
    expect(del.status).toBe(403);

    const unknownPath = await v1(key, businessId, 'get', '/nope');
    expect(unknownPath.status).toBe(404);
  });

  test('grace period: previous key works for 24h, then 401s; owner is notified and rotation audited', async () => {
    mockSendNotification.mockClear();
    const firstKey = await regenerateKey(ownerId, businessId);
    const secondKey = await regenerateKey(ownerId, businessId);
    expect(secondKey).not.toBe(firstKey);

    const graceRes = await as(ownerId).get(`/api/businesses/${businessId}/integrations`);
    expect(graceRes.status).toBe(200);
    expect(graceRes.body.previous_api_key_masked).toBe(`••••••••${firstKey.slice(-4)}`);
    expect(graceRes.body.previous_api_key_expires_at).toBeTruthy();
    const graceUntil = new Date(graceRes.body.previous_api_key_expires_at).getTime();
    expect(graceUntil - Date.now()).toBeGreaterThan(23 * 60 * 60 * 1000);
    expect(graceUntil - Date.now()).toBeLessThanOrEqual(24 * 60 * 60 * 1000 + 60000);

    const oldStillWorks = await v1(firstKey, businessId);
    expect(oldStillWorks.status).toBe(200);
    const newWorks = await v1(secondKey, businessId);
    expect(newWorks.status).toBe(200);

    const notified = mockSendNotification.mock.calls.filter(
      (call) => call[0] && call[0].type === 'business_api_key_regenerated',
    );
    expect(notified.length).toBeGreaterThanOrEqual(2);
    expect(notified[notified.length - 1][0].userId).toBe(ownerId);

    const { rows: auditRows } = await pool.query(
      `SELECT after_state FROM business_audit_log
        WHERE business_id = $1 AND action = 'business.integration.api_key_regenerated'
        ORDER BY created_at DESC LIMIT 1`,
      [businessId],
    );
    expect(auditRows.length).toBe(1);
    expect(auditRows[0].after_state.grace_until).toBeTruthy();
    expect(auditRows[0].after_state.previous_api_key_last4).toBe(firstKey.slice(-4));

    // Past the grace deadline the old key 401s; the new key still
    // works. G19R2-B2: the inventory row carries the authoritative
    // deadline, so expire it with the config mirror.
    await pool.query(
      `UPDATE business_integrations
          SET config_json = config_json || jsonb_build_object(
            'previous_api_key_expires_at', (NOW() - INTERVAL '1 hour')::text)
        WHERE business_id = $1 AND integration_type = 'api_access'`,
      [businessId],
    );
    await pool.query(
      `UPDATE service_account_credentials
          SET expires_at = NOW() - INTERVAL '1 hour'
        WHERE key_hash = $1`,
      [crypto.createHash('sha256').update(firstKey).digest('hex')],
    );
    const expired = await v1(firstKey, businessId);
    expect(expired.status).toBe(401);
    const currentStillWorks = await v1(secondKey, businessId);
    expect(currentStillWorks.status).toBe(200);
  });

  test('second regeneration keeps the first grace key valid until its own deadline (G19R2-B2)', async () => {
    const firstKey = await regenerateKey(ownerId, businessId);
    const secondKey = await regenerateKey(ownerId, businessId);
    const thirdKey = await regenerateKey(ownerId, businessId);

    // The config slot now mirrors only secondKey; firstKey survives
    // through its inventory grace row.
    expect((await v1(firstKey, businessId)).status).toBe(200);
    expect((await v1(secondKey, businessId)).status).toBe(200);
    expect((await v1(thirdKey, businessId)).status).toBe(200);

    const integrations = await as(ownerId).get(`/api/businesses/${businessId}/integrations`);
    expect(integrations.status).toBe(200);
    const graceMasked = (integrations.body.grace_api_keys || []).map((row) => row.api_key_masked);
    expect(graceMasked).toContain(`••••••••${firstKey.slice(-4)}`);
    expect(graceMasked).toContain(`••••••••${secondKey.slice(-4)}`);
  });

  test('double-submit with one Idempotency-Key rotates once and replays (G19R2-B2)', async () => {
    const beforeKey = await regenerateKey(ownerId, businessId);
    const idempotencyKey = `regen-${crypto.randomUUID()}`;
    const first = await request(app)
      .post(`/api/businesses/${businessId}/integrations/api-key/regenerate`)
      .set('x-test-user', ownerId)
      .set('Idempotency-Key', idempotencyKey)
      .send({});
    expect(first.status).toBe(200);
    expect(first.body.idempotent_replay).toBe(false);
    expect(first.body.api_key).toMatch(/^oxs_live_[0-9a-f]{48}$/);

    const replay = await request(app)
      .post(`/api/businesses/${businessId}/integrations/api-key/regenerate`)
      .set('x-test-user', ownerId)
      .set('Idempotency-Key', idempotencyKey)
      .send({});
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.api_key).toBeNull();
    expect(replay.body.api_key_masked).toBe(`••••••••${first.body.api_key.slice(-4)}`);

    // No second rotation: the first key is still current and the
    // key it superseded is still inside its grace window.
    expect((await v1(first.body.api_key, businessId)).status).toBe(200);
    expect((await v1(beforeKey, businessId)).status).toBe(200);
  });

  test('config-matched key with no inventory row 401s, regeneration restores access (G19R2-B6)', async () => {
    const key = await regenerateKey(ownerId, businessId);
    expect((await v1(key, businessId)).status).toBe(200);

    // Simulate a pre-inventory / lost-row key: config still matches,
    // the inventory row is gone.
    await pool.query(
      'DELETE FROM service_account_credentials WHERE key_hash = $1',
      [crypto.createHash('sha256').update(key).digest('hex')],
    );
    const refused = await v1(key, businessId);
    expect(refused.status).toBe(401);
    expect(refused.body.code).toBe('invalid_api_key');
    expect(JSON.stringify(refused.body)).not.toContain(String(businessId));

    const freshKey = await regenerateKey(ownerId, businessId);
    expect((await v1(freshKey, businessId)).status).toBe(200);
  });

  test('revoking a grace key leaves the current key working; revoking current ends grace too', async () => {
    const firstKey = await regenerateKey(ownerId, businessId);
    const secondKey = await regenerateKey(ownerId, businessId);
    const thirdKey = await regenerateKey(ownerId, businessId);

    const { rows: graceRows } = await pool.query(
      'SELECT id FROM service_account_credentials WHERE key_hash = $1',
      [crypto.createHash('sha256').update(firstKey).digest('hex')],
    );
    const graceRevoke = await as(superAdminId)
      .post(`/api/admin/service-account-credentials/${graceRows[0].id}/revoke`, { reason: 'Grace key leaked.' });
    expect(graceRevoke.status).toBe(200);
    expect((await v1(firstKey, businessId)).status).toBe(401);
    expect((await v1(secondKey, businessId)).status).toBe(200);
    expect((await v1(thirdKey, businessId)).status).toBe(200);

    const { rows: currentRows } = await pool.query(
      'SELECT id FROM service_account_credentials WHERE key_hash = $1',
      [crypto.createHash('sha256').update(thirdKey).digest('hex')],
    );
    const currentRevoke = await as(superAdminId)
      .post(`/api/admin/service-account-credentials/${currentRows[0].id}/revoke`, { reason: 'Current key leaked.' });
    expect(currentRevoke.status).toBe(200);
    expect((await v1(thirdKey, businessId)).status).toBe(401);
    // The remaining grace key dies with the current key, as before.
    expect((await v1(secondKey, businessId)).status).toBe(401);
  });

  test('revoking the API key inventory row 401s the key at once', async () => {
    const key = await regenerateKey(ownerId, businessId);
    expect((await v1(key, businessId)).status).toBe(200);

    const { rows } = await pool.query(
      'SELECT id FROM service_account_credentials WHERE key_hash = $1',
      [crypto.createHash('sha256').update(key).digest('hex')],
    );
    expect(rows).toHaveLength(1);
    const credentialId = String(rows[0].id);
    createdCredentialIds.push(credentialId);

    const res = await as(superAdminId).post(`/api/admin/service-account-credentials/${credentialId}/revoke`, { reason: 'Key leaked.' });
    expect(res.status).toBe(200);
    expect(res.body.credential.status).toBe('revoked');

    const after = await v1(key, businessId);
    expect(after.status).toBe(401);

    const { rows: configRows } = await pool.query(
      `SELECT config_json FROM business_integrations
        WHERE business_id = $1 AND integration_type = 'api_access'`,
      [businessId],
    );
    expect(configRows[0].config_json.api_key_hash).toBeUndefined();

    const { rows: auditRows } = await pool.query(
      `SELECT id FROM business_audit_log
        WHERE business_id = $1 AND action = 'business.integration.api_key_revoked'`,
      [businessId],
    );
    expect(auditRows.length).toBeGreaterThanOrEqual(1);
  });

  test('verified key presentation stamps last_used_at on the key inventory row', async () => {
    const key = await regenerateKey(ownerId, businessId);
    const hash = crypto.createHash('sha256').update(key).digest('hex');
    const { rows: before } = await pool.query(
      'SELECT id, last_used_at FROM service_account_credentials WHERE key_hash = $1',
      [hash],
    );
    expect(before).toHaveLength(1);
    expect(before[0].last_used_at).toBeNull();
    createdCredentialIds.push(String(before[0].id));

    expect((await v1(key, businessId)).status).toBe(200);
    const { rows: after } = await pool.query(
      'SELECT last_used_at FROM service_account_credentials WHERE id = $1',
      [before[0].id],
    );
    expect(after[0].last_used_at).not.toBeNull();
  });
});
