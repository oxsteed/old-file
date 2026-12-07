'use strict';

/**
 * Group 19 second half, items 951/953/954 (D-1391): the structured
 * use-case intake on provisioning requests.
 *
 * A provisioning request used to carry only kind/intent and a free-text
 * note, so the reviewer decided on a one-line ask. The intake records
 * the use case, the target system, the data it will touch, the
 * justification, the requested capability summary, and the environment
 * (test/production) — at creation for the partner path, and completed
 * afterwards by the applicant on signup-created rows, which start with
 * no intake at all. The reviewer sees the intake in the queue detail;
 * the applicant sees and edits it while the request is pending.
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
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Group 19 slice 6 intake DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  process.env['DATABASE_URL'] = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}
process.env.ACCESS_REQUESTS_ENABLED = 'true';
process.env.ACCESS_PROJECTION_ENABLED = 'true';
process.env.SIGNED_URL_SECRET = 'test-only-group19-slice6-secret';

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

ddescribe('Group 19 slice 6 provisioning intake (real database, mounted routes)', () => {
  let pool;
  let app;
  let superAdmin;
  let reviewer;

  async function newUser(label, { role = 'customer', mode = 'customer' } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE, TRUE)`,
      [id, `g19s6-${label}-${id}@example.invalid`, label, role, mode],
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

  const FULL_INTAKE = Object.freeze({
    useCase: 'Nightly order sync from our warehouse system',
    targetSystem: 'Warehouse management system',
    dataAccessed: 'Order records and delivery status, read-only',
    justification: 'Our team needs order status without signing in as a person',
    capabilitySummary: 'Read orders, receive order events',
    environment: 'production',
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

  test('951/953/954: partner creation stores the full intake and the admin detail shows it', async () => {
    const applicant = await newUser('intake-create');
    const created = await as(applicant).post('/api/me/signup-provisioning-requests', {
      kind: 'partner_application', intake: FULL_INTAKE,
    });
    expect(created.status).toBe(201);
    expect(created.body.request).toMatchObject(FULL_INTAKE);
    expect(created.body.request.canCompleteIntake).toBe(true);

    const detail = await as(reviewer).get(`/api/admin/signup-provisioning-requests/${created.body.request.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.request).toMatchObject(FULL_INTAKE);
  });

  test('951: a bad environment 400s and an over-long target system 400s', async () => {
    const applicant = await newUser('intake-bad');
    const badEnv = await as(applicant).post('/api/me/signup-provisioning-requests', {
      kind: 'partner_application', intake: { ...FULL_INTAKE, environment: 'staging' },
    });
    expect(badEnv.status).toBe(400);
    expect(badEnv.body.code).toBe('validation_failed');

    const badSystem = await as(applicant).post('/api/me/signup-provisioning-requests', {
      kind: 'partner_application', intake: { targetSystem: 'x'.repeat(201) },
    });
    expect(badSystem.status).toBe(400);
    expect(badSystem.body.code).toBe('validation_failed');
  });

  test('951: the applicant completes the intake on a signup-created row; a second create does not overwrite it', async () => {
    const applicant = await newUser('intake-complete');
    const service = require('../services/signupProvisioningService');
    const seeded = await service.createRequest(applicant, { kind: 'service_account', intent: 'request_device' });
    expect(seeded.created).toBe(true);
    expect(seeded.request.useCase).toBeNull();

    const completed = await as(applicant).post(
      `/api/me/signup-provisioning-requests/${seeded.request.id}/intake`,
      { intake: FULL_INTAKE },
    );
    expect(completed.status).toBe(200);
    expect(completed.body.request).toMatchObject(FULL_INTAKE);
    expect(completed.body.request.version).toBe(seeded.request.version + 1);

    const { rows } = await pool.query(
      `SELECT action, actor_type FROM signup_provisioning_decisions
        WHERE request_id = $1 AND action = 'intake_completed'`,
      [seeded.request.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].actor_type).toBe('applicant');

    // A second create while one is pending returns the open row and
    // leaves the completed intake alone.
    const again = await service.createRequest(applicant, { kind: 'service_account', intent: 'request_device' });
    expect(again.created).toBe(false);
    expect(again.request).toMatchObject(FULL_INTAKE);
  });

  test('951: intake completion is owner-only and pending-only', async () => {
    const applicant = await newUser('intake-owner');
    const other = await newUser('intake-other');
    const service = require('../services/signupProvisioningService');
    const seeded = await service.createRequest(applicant, { kind: 'service_account', intent: 'request_device' });

    const forbidden = await as(other).post(
      `/api/me/signup-provisioning-requests/${seeded.request.id}/intake`,
      { intake: FULL_INTAKE },
    );
    expect(forbidden.status).toBe(404);

    const decided = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${seeded.request.id}/approve`,
      { expectedVersion: seeded.request.version, note: 'Approved for intake test.' },
    );
    expect(decided.status).toBe(200);

    const tooLate = await as(applicant).post(
      `/api/me/signup-provisioning-requests/${seeded.request.id}/intake`,
      { intake: FULL_INTAKE },
    );
    expect(tooLate.status).toBe(409);
    expect(tooLate.body.code).toBe('invalid_transition');
  });
});
