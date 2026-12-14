'use strict';

/**
 * Group 19 second half, G19-A9 (D-1396): provisioning lifecycle
 * notices.
 *
 * A handoff tells the applicant and the kind's reviewers; an issued
 * credential tells the applicant to acknowledge receipt and confirm
 * it works; a failed issuance tells the applicant the team will
 * follow up; the second pre-close step tells the case owner the case
 * is ready for final acknowledgment; the reviewer ack tells the
 * applicant provisioning is complete. Every notice is best-effort:
 * a notification failure never fails the route. The idempotency key
 * binds each send to one mutation (request + resulting version), so a
 * retry dedupes instead of notifying twice.
 *
 * sendNotification itself is mocked here (as in the slice 4 API-key
 * tests): this suite asserts the calls the routes make — types,
 * recipients, and keys — not the delivery path. The catalog sync test
 * covers the new types' registration.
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
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Group 19 slice 6 notifications DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  process.env.DATABASE_URL = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}
process.env.ACCESS_REQUESTS_ENABLED = 'true';
process.env.ACCESS_PROJECTION_ENABLED = 'true';
process.env.SIGNED_URL_SECRET = 'test-signed-url-secret';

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

jest.setTimeout(120000);

ddescribe('Group 19 slice 6 provisioning notifications (real database, mounted routes)', () => {
  let pool;
  let app;
  let superAdmin;
  let reviewer;

  async function newUser(label, { role = 'customer', mode = 'customer' } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE, TRUE)`,
      [id, `g19s6n-${label}-${id}@example.invalid`, label, role, mode],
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

  const callsOfType = (type) => mockSendNotification.mock.calls
    .map(([args]) => args)
    .filter((args) => args.type === type);

  async function approveAndHandOff(applicant) {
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
    return handed.body.request;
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

  beforeEach(() => { mockSendNotification.mockClear(); });

  test('G19-A9: the full chain notifies each waiting party once, in order', async () => {
    const applicant = await newUser('notif-full');
    const row = await approveAndHandOff(applicant);

    const handedOff = callsOfType('provisioning_handed_off');
    expect(handedOff).toHaveLength(1);
    expect(handedOff[0].userId).toBe(applicant);
    expect(handedOff[0].idempotencyKey).toBe(`provisioning-handed-off:${row.id}:v${row.version}`);

    const teamHandoff = callsOfType('provisioning_team_handoff');
    expect(teamHandoff.length).toBeGreaterThanOrEqual(1);
    expect(teamHandoff.map((c) => c.userId)).toContain(reviewer);
    expect(teamHandoff[0].idempotencyKey).toContain(`:v${row.version}`);

    const issued = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${row.id}/issuance`,
      { expectedVersion: row.version, outcome: 'issued', reference: 'svc-notif-1' },
    );
    expect(issued.status).toBe(200);
    const issuedCalls = callsOfType('provisioning_issued');
    expect(issuedCalls).toHaveLength(1);
    expect(issuedCalls[0].userId).toBe(applicant);
    expect(issuedCalls[0].idempotencyKey).toBe(`provisioning-issued:${row.id}:v${issued.body.request.version}`);

    // The owner ack alone does not make the case ready.
    const acked = await as(applicant).post(
      `/api/me/signup-provisioning-requests/${row.id}/acknowledge-owner`,
      { expectedVersion: issued.body.request.version },
    );
    expect(acked.status).toBe(200);
    expect(callsOfType('provisioning_owner_ready')).toHaveLength(0);

    // The verification completes the second step: the case owner
    // (the handoff actor here, no assignee) is told.
    const verified = await as(applicant).post(
      `/api/me/signup-provisioning-requests/${row.id}/verify-activation`,
      { expectedVersion: acked.body.request.version },
    );
    expect(verified.status).toBe(200);
    const ready = callsOfType('provisioning_owner_ready');
    expect(ready).toHaveLength(1);
    expect(ready[0].userId).toBe(superAdmin);
    expect(ready[0].idempotencyKey).toBe(`provisioning-owner-ready:${row.id}:v${verified.body.request.version}`);

    // D-2105 (G17-B7 remainder): superAdmin reported issuance, so a
    // different reviewer acknowledges complete.
    const closed = await as(reviewer).post(
      `/api/admin/signup-provisioning-requests/${row.id}/acknowledge`,
      { expectedVersion: verified.body.request.version },
    );
    expect(closed.status).toBe(200);
    const complete = callsOfType('provisioning_complete');
    expect(complete).toHaveLength(1);
    expect(complete[0].userId).toBe(applicant);
    expect(complete[0].idempotencyKey).toBe(`provisioning-complete:${row.id}:v${closed.body.request.version}`);
  });

  test('G19-A9: a failed issuance tells the applicant and nothing else fires', async () => {
    const applicant = await newUser('notif-failed');
    const row = await approveAndHandOff(applicant);

    const failed = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${row.id}/issuance`,
      { expectedVersion: row.version, outcome: 'failed' },
    );
    expect(failed.status).toBe(200);
    const failedCalls = callsOfType('provisioning_issuance_failed');
    expect(failedCalls).toHaveLength(1);
    expect(failedCalls[0].userId).toBe(applicant);
    expect(callsOfType('provisioning_issued')).toHaveLength(0);
  });

  test('G19-A9: a notification failure never fails the route', async () => {
    const applicant = await newUser('notif-fails');
    mockSendNotification.mockRejectedValueOnce(new Error('delivery down'));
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
    expect(handed.body.request.issuanceStatus).toBe('pending');
  });

  test('G19-A9: idempotency keys are stable for the same mutation and distinct per mutation', async () => {
    const notifications = require('../services/provisioningNotifications');
    const applicant = await newUser('notif-keys');
    const row = await approveAndHandOff(applicant);
    mockSendNotification.mockClear();
    await notifications.notifyProvisioningHandedOff({
      requestId: row.id, applicantId: applicant, kind: row.kind,
      team: row.owningTeam, actorId: superAdmin, version: row.version,
    });
    const first = mockSendNotification.mock.calls.map(([args]) => args.idempotencyKey);
    mockSendNotification.mockClear();
    await notifications.notifyProvisioningHandedOff({
      requestId: row.id, applicantId: applicant, kind: row.kind,
      team: row.owningTeam, actorId: superAdmin, version: row.version,
    });
    const second = mockSendNotification.mock.calls.map(([args]) => args.idempotencyKey);
    expect(second).toEqual(first);
    expect(first.length).toBeGreaterThan(0);
    mockSendNotification.mockClear();
    await notifications.notifyProvisioningHandedOff({
      requestId: row.id, applicantId: applicant, kind: row.kind,
      team: row.owningTeam, actorId: superAdmin, version: row.version + 1,
    });
    const third = mockSendNotification.mock.calls.map(([args]) => args.idempotencyKey);
    expect(third).not.toEqual(first);
  });
});
