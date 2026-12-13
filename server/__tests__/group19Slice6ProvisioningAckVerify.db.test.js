'use strict';

/**
 * Group 19 second half, items 959/960 (D-1395): owner acknowledgment
 * of receipt, activation verification, and the reviewer-ack gate.
 *
 * A case cannot be acknowledged complete by the reviewer until the
 * applicant has acknowledged receipt of the issued credential AND
 * activation has been verified — by the applicant's attestation or the
 * owning team's. Each step is once-only and owner/reviewer-scoped.
 * The credential itself cannot be probed (D-1373: no presenting auth
 * path yet), so verification is a recorded attestation, never a
 * silent pass.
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
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Group 19 slice 6 ack/verify DB tests require a loopback disposable database');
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

ddescribe('Group 19 slice 6 provisioning owner ack + activation verification (real database, mounted routes)', () => {
  let pool;
  let app;
  let superAdmin;
  let reviewer;

  async function newUser(label, { role = 'customer', mode = 'customer' } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE, TRUE)`,
      [id, `g19s6v-${label}-${id}@example.invalid`, label, role, mode],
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

  const MANIFEST = Object.freeze({
    environment: 'production',
    capabilities: ['Read orders'],
    note: 'Read-only scope.',
  });

  // Drive a fresh request to the issued state and return the row.
  async function issueRequest(applicant) {
    const created = await as(applicant).post('/api/me/signup-provisioning-requests', {
      kind: 'partner_application',
      intake: { useCase: 'Nightly sync', environment: 'production' },
    });
    expect(created.status).toBe(201);
    const decided = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${created.body.request.id}/approve`,
      { expectedVersion: created.body.request.version, note: 'Approved.', manifest: MANIFEST },
    );
    expect(decided.status).toBe(200);
    const handed = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${created.body.request.id}/handoff`,
      { expectedVersion: decided.body.request.version },
    );
    expect(handed.status).toBe(200);
    const issued = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${created.body.request.id}/issuance`,
      { expectedVersion: handed.body.request.version, outcome: 'issued', reference: 'svc-ack-1' },
    );
    expect(issued.status).toBe(200);
    expect(issued.body.request.issuanceStatus).toBe('issued');
    return issued.body.request;
  }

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

  test('959/960: full chain owner ack -> applicant attestation -> reviewer ack closes the case', async () => {
    const applicant = await newUser('ack-full');
    const row = await issueRequest(applicant);

    const acked = await as(applicant).post(
      `/api/me/signup-provisioning-requests/${row.id}/acknowledge-owner`,
      { expectedVersion: row.version, note: 'Received.' },
    );
    expect(acked.status).toBe(200);
    expect(acked.body.request.ownerAcknowledgedAt).toBeTruthy();

    // The reviewer ack still waits for activation verification.
    const blocked = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${row.id}/acknowledge`,
      { expectedVersion: acked.body.request.version },
    );
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('invalid_transition');

    const verified = await as(applicant).post(
      `/api/me/signup-provisioning-requests/${row.id}/verify-activation`,
      { expectedVersion: acked.body.request.version, note: 'Used it to sync orders.' },
    );
    expect(verified.status).toBe(200);
    expect(verified.body.request.activationVerifiedMethod).toBe('applicant_attestation');

    // D-2105 (G17-B7 remainder): the issuer cannot close their own case;
    // a different reviewer acknowledges complete.
    const issuerClose = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${row.id}/acknowledge`,
      { expectedVersion: verified.body.request.version },
    );
    expect(issuerClose.status).toBe(403);
    expect(issuerClose.body.code).toBe('acknowledger_is_issuer');

    const closed = await as(reviewer).post(
      `/api/admin/signup-provisioning-requests/${row.id}/acknowledge`,
      { expectedVersion: verified.body.request.version },
    );
    expect(closed.status).toBe(200);
    expect(closed.body.request.acknowledgedAt).toBeTruthy();

    const { rows } = await pool.query(
      `SELECT action, actor_type FROM signup_provisioning_decisions
        WHERE request_id = $1 AND action IN ('owner_acknowledged', 'activation_verified', 'acknowledge')
        ORDER BY created_at`,
      [row.id],
    );
    expect(rows.map((r) => [r.action, r.actor_type])).toEqual([
      ['owner_acknowledged', 'applicant'],
      ['activation_verified', 'applicant'],
      ['acknowledge', 'reviewer'],
    ]);
  });

  test('959/960: reviewer ack 409s while the owner ack is missing, even with activation verified', async () => {
    const applicant = await newUser('ack-gate-owner');
    const row = await issueRequest(applicant);

    const verified = await as(applicant).post(
      `/api/me/signup-provisioning-requests/${row.id}/verify-activation`,
      { expectedVersion: row.version },
    );
    expect(verified.status).toBe(200);

    const blocked = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${row.id}/acknowledge`,
      { expectedVersion: verified.body.request.version },
    );
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatch(/acknowledged receipt/);
  });

  test('960: the owning team can verify activation instead of the applicant', async () => {
    const applicant = await newUser('ack-team');
    const row = await issueRequest(applicant);

    const verified = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${row.id}/verify-activation`,
      { expectedVersion: row.version, note: 'Verified in the warehouse system.' },
    );
    expect(verified.status).toBe(200);
    expect(verified.body.request.activationVerifiedMethod).toBe('team_attestation');

    // Team verification does not replace the owner ack.
    const blocked = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${row.id}/acknowledge`,
      { expectedVersion: verified.body.request.version },
    );
    expect(blocked.status).toBe(409);
  });

  test('959/960: each step is once-only and owner-only', async () => {
    const applicant = await newUser('ack-once');
    const other = await newUser('ack-other');
    const row = await issueRequest(applicant);

    const foreign = await as(other).post(
      `/api/me/signup-provisioning-requests/${row.id}/acknowledge-owner`,
      { expectedVersion: row.version },
    );
    expect(foreign.status).toBe(404);

    const foreignVerify = await as(other).post(
      `/api/me/signup-provisioning-requests/${row.id}/verify-activation`,
      { expectedVersion: row.version },
    );
    expect(foreignVerify.status).toBe(404);

    const acked = await as(applicant).post(
      `/api/me/signup-provisioning-requests/${row.id}/acknowledge-owner`,
      { expectedVersion: row.version },
    );
    expect(acked.status).toBe(200);

    const again = await as(applicant).post(
      `/api/me/signup-provisioning-requests/${row.id}/acknowledge-owner`,
      { expectedVersion: acked.body.request.version },
    );
    expect(again.status).toBe(409);

    const verified = await as(applicant).post(
      `/api/me/signup-provisioning-requests/${row.id}/verify-activation`,
      { expectedVersion: acked.body.request.version },
    );
    expect(verified.status).toBe(200);

    const againVerify = await as(applicant).post(
      `/api/me/signup-provisioning-requests/${row.id}/verify-activation`,
      { expectedVersion: verified.body.request.version },
    );
    expect(againVerify.status).toBe(409);
  });
});
