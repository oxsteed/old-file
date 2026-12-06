'use strict';

/**
 * Group 19 second half, items 957/958 (D-1394): the approved scope
 * manifest and the requested-vs-approved receipt.
 *
 * The reviewer records what is actually granted — environment,
 * capabilities, note — at approval, at handoff, or through the
 * dedicated manifest endpoint, any time before issuance is reported.
 * Issuance cannot be reported as `issued` until a manifest exists; a
 * failed report needs none. The applicant's receipt shows the request
 * they made (environment, capability summary) next to the scope that
 * was approved, so the grant is verifiable on both sides.
 *
 * Skips unless ACCESS_TEST_DATABASE_URL is a loopback disposable database
 * (credit_statement_test or pa_tN) that has been migrated.
 */

jest.unmock('pg');

const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

const RAW_URL = process.env.ACCESS_TEST_DATABASE_URL || '';
function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
      && /^\/(credit_statement_test|pa_t\d+)$/.test(url.pathname);
  } catch { return false; }
}
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Group 19 slice 6 manifest DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  process.env.DATABASE_URL = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}
process.env.ACCESS_REQUESTS_ENABLED = 'true';
process.env.ACCESS_PROJECTION_ENABLED = 'true';
process.env.SIGNED_URL_SECRET = 'test-signed-url-secret';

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

jest.setTimeout(120000);

ddescribe('Group 19 slice 6 provisioning manifest (real database, mounted routes)', () => {
  let pool;
  let app;
  let superAdmin;
  let reviewer;

  async function newUser(label, { role = 'customer', mode = 'customer' } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE, TRUE)`,
      [id, `g19s6m-${label}-${id}@example.invalid`, label, role, mode],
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

  const as = (userId) => ({
    get: (url) => request(app).get(url).set('x-test-user', userId),
    post: (url, body = {}) => request(app).post(url).set('x-test-user', userId).send(body),
  });

  const INTAKE = Object.freeze({
    useCase: 'Nightly order sync from our warehouse system',
    targetSystem: 'Warehouse management system',
    dataAccessed: 'Order records and delivery status, read-only',
    justification: 'Our team needs order status without signing in as a person',
    capabilitySummary: 'Read orders, receive order events',
    environment: 'production',
  });
  const MANIFEST = Object.freeze({
    environment: 'production',
    capabilities: ['Read orders', 'Receive order events'],
    note: 'Read-only scope.',
  });

  const approve = (userId, id, version, manifest) =>
    as(userId).post(`/api/admin/signup-provisioning-requests/${id}/approve`, {
      expectedVersion: version,
      note: 'Approved for manifest test.',
      ...(manifest ? { manifest } : {}),
    });
  const handoff = (userId, id, version, manifest) =>
    as(userId).post(`/api/admin/signup-provisioning-requests/${id}/handoff`, {
      expectedVersion: version,
      ...(manifest ? { manifest } : {}),
    });
  const reportIssuance = (userId, id, version, outcome, reference) =>
    as(userId).post(`/api/admin/signup-provisioning-requests/${id}/issuance`, {
      expectedVersion: version,
      outcome,
      ...(reference ? { reference } : {}),
    });

  beforeAll(async () => {
    pool = require('../db');
    const provRoutes = require('../routes/signupProvisioning');
    app = express();
    app.use(express.json());
    app.use('/api/me', provRoutes.meRouter);
    app.use('/api/admin/signup-provisioning-requests', provRoutes.adminRouter);
    superAdmin = await newUser('super', { role: 'super_admin', mode: 'customer' });
    reviewer = await newUser('reviewer', { role: 'admin' });
    await grantAdminPerm(reviewer, 'review_access_requests', superAdmin);
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  test('957/958: approve with a manifest stores it and the receipt shows requested vs approved', async () => {
    const applicant = await newUser('manifest-receipt');
    const created = await as(applicant).post('/api/me/signup-provisioning-requests', {
      kind: 'partner_application', intake: INTAKE,
    });
    expect(created.status).toBe(201);

    const decided = await approve(superAdmin, created.body.request.id, created.body.request.version, MANIFEST);
    expect(decided.status).toBe(200);
    expect(decided.body.request.approvedScope).toEqual(MANIFEST);
    expect(decided.body.request.canSetManifest).toBe(false);

    const receipt = await as(applicant).get(`/api/me/signup-provisioning-requests/${created.body.request.id}/receipt`);
    expect(receipt.status).toBe(200);
    expect(receipt.body.receipt.environment).toBe('production');
    expect(receipt.body.receipt.capabilitySummary).toBe('Read orders, receive order events');
    expect(receipt.body.receipt.approvedScope).toEqual(MANIFEST);
  });

  test('957: approve without a manifest is fine; issuance without one 400s; the manifest endpoint unblocks it', async () => {
    const applicant = await newUser('manifest-gate');
    const created = await as(applicant).post('/api/me/signup-provisioning-requests', {
      kind: 'partner_application', intake: INTAKE,
    });
    expect(created.status).toBe(201);

    const decided = await approve(superAdmin, created.body.request.id, created.body.request.version);
    expect(decided.status).toBe(200);
    expect(decided.body.request.approvedScope).toBeNull();

    const handed = await handoff(superAdmin, created.body.request.id, decided.body.request.version);
    expect(handed.status).toBe(200);

    const blocked = await reportIssuance(superAdmin, created.body.request.id, handed.body.request.version, 'issued', 'svc-issued-1');
    expect(blocked.status).toBe(400);
    expect(blocked.body.code).toBe('manifest_required');

    const set = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${created.body.request.id}/manifest`,
      { manifest: MANIFEST, expectedVersion: handed.body.request.version },
    );
    expect(set.status).toBe(200);
    expect(set.body.request.approvedScope).toEqual(MANIFEST);

    const issued = await reportIssuance(superAdmin, created.body.request.id, set.body.request.version, 'issued', 'svc-issued-1');
    expect(issued.status).toBe(200);
    expect(issued.body.request.issuanceStatus).toBe('issued');

    // Once issuance is reported the manifest freezes.
    const frozen = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${created.body.request.id}/manifest`,
      { manifest: { ...MANIFEST, environment: 'test' }, expectedVersion: issued.body.request.version },
    );
    expect(frozen.status).toBe(409);
    expect(frozen.body.code).toBe('invalid_transition');
  });

  test('957: handoff carries the manifest when approval recorded none', async () => {
    const applicant = await newUser('manifest-handoff');
    const created = await as(applicant).post('/api/me/signup-provisioning-requests', {
      kind: 'partner_application', intake: INTAKE,
    });
    expect(created.status).toBe(201);
    const decided = await approve(superAdmin, created.body.request.id, created.body.request.version);
    expect(decided.status).toBe(200);

    const handed = await handoff(superAdmin, created.body.request.id, decided.body.request.version, MANIFEST);
    expect(handed.status).toBe(200);
    expect(handed.body.request.approvedScope).toEqual(MANIFEST);
    expect(handed.body.request.issuanceStatus).toBe('pending');

    const issued = await reportIssuance(superAdmin, created.body.request.id, handed.body.request.version, 'issued', 'svc-issued-2');
    expect(issued.status).toBe(200);
  });

  test('957: decline with a manifest 400s; bad manifests 400', async () => {
    const applicant = await newUser('manifest-bad');
    const created = await as(applicant).post('/api/me/signup-provisioning-requests', {
      kind: 'partner_application', intake: INTAKE,
    });
    expect(created.status).toBe(201);

    const declined = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${created.body.request.id}/decline`,
      { expectedVersion: created.body.request.version, note: 'Not approved.', manifest: MANIFEST },
    );
    expect(declined.status).toBe(400);
    expect(declined.body.code).toBe('validation_failed');

    const badEnv = await approve(superAdmin, created.body.request.id, created.body.request.version, { ...MANIFEST, environment: 'staging' });
    expect(badEnv.status).toBe(400);
    expect(badEnv.body.code).toBe('validation_failed');

    const tooMany = await approve(superAdmin, created.body.request.id, created.body.request.version, {
      environment: 'test',
      capabilities: Array.from({ length: 21 }, (_, i) => `capability ${i}`),
    });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.code).toBe('validation_failed');

    const empty = await approve(superAdmin, created.body.request.id, created.body.request.version, { capabilities: ['   '] });
    expect(empty.status).toBe(400);
    expect(empty.body.code).toBe('validation_failed');
  });

  test('957/958: a failed issuance needs no manifest', async () => {
    const applicant = await newUser('manifest-failed');
    const created = await as(applicant).post('/api/me/signup-provisioning-requests', {
      kind: 'partner_application', intake: INTAKE,
    });
    expect(created.status).toBe(201);
    const decided = await approve(superAdmin, created.body.request.id, created.body.request.version);
    expect(decided.status).toBe(200);
    const handed = await handoff(superAdmin, created.body.request.id, decided.body.request.version);
    expect(handed.status).toBe(200);

    const failed = await reportIssuance(superAdmin, created.body.request.id, handed.body.request.version, 'failed');
    expect(failed.status).toBe(200);
    expect(failed.body.request.issuanceStatus).toBe('failed');
  });
});
