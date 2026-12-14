'use strict';

/**
 * Group 17 slice 7 (Route provisioning, items 881-885; D-1059..D-1063).
 *
 * Verify-first evidence for routing approved provisioning requests at
 * /admin/signup-provisioning-requests: the handoff to an owning team
 * (approved only, team validated against the registry, default team from
 * the kind, stale version 409s, history row written), the owning-team
 * assignment and queue filter, the pending issuance status (reported
 * issued with a reference, reported failed auto-opens an exception, a
 * report before handoff is a 409), the completion acknowledgment (issued
 * only, once only), and the exception tracker (file on approved only,
 * resolve once, open exceptions plus cases stalled in pending issuance
 * for more than 7 days, scoped to the reviewer's kinds).
 *
 * Nothing here provisions anything: the system mints no credential and
 * creates no account (G-4 still holds); the owning team's report is only
 * recorded. The tests assert the recorded state, never a side effect.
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
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Reviewer route-provisioning DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  process.env['DATABASE_URL'] = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}
process.env.ACCESS_REQUESTS_ENABLED = 'true';
process.env.ACCESS_PROJECTION_ENABLED = 'true';
process.env.SIGNED_URL_SECRET = 'test-only-route-provisioning-secret';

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

ddescribe('reviewer route provisioning (real database, mounted routes)', () => {
  let pool;
  let app;
  let superAdmin;
  let reviewer;
  let applicantA;

  async function newUser(label, { role = 'customer', mode = 'customer' } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE, TRUE)`,
      [id, `route-${label}-${id}@example.invalid`, label, role, mode],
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

  // Seed an approved provisioning request straight in the table: the
  // approve step itself is covered by the decide-cases suite. Seeded rows
  // have no history rows (they predate the decision), which the timeline
  // fallback already handles.
  async function seedApprovedProv({ kind = 'partner_application', applicantId = null, issuanceStatus = 'not_started', handoffDaysAgo = null, owningTeam = null } = {}) {
    const applicant = applicantId || (await newUser(`prov-applicant-${crypto.randomUUID()}`));
    const id = crypto.randomUUID();
    const { rows } = await pool.query(
      `INSERT INTO signup_provisioning_requests
         (id, user_id, kind, intent, status, decided_by, decided_at, version,
          issuance_status, owning_team, handoff_at, approved_scope)
       VALUES ($1, $2, $3, 'join_partner', 'approved', $4, NOW(), 1, $5, $6,
         CASE WHEN $7::int IS NULL THEN NULL ELSE NOW() - ($7::int || ' days')::interval END,
         '{"environment":"production","capabilities":["Read orders"],"note":"Read-only scope."}'::jsonb)
       RETURNING id, version`,
      [id, applicant, kind, superAdmin, issuanceStatus, owningTeam, handoffDaysAgo],
    );
    return { id: String(rows[0].id), applicantId: applicant, version: Number(rows[0].version) };
  }

  async function seedPendingProv({ kind = 'partner_application', applicantId = null } = {}) {
    const applicant = applicantId || (await newUser(`prov-applicant-${crypto.randomUUID()}`));
    const created = await as(applicant).post('/api/me/signup-provisioning-requests', { kind });
    expect(created.status).toBe(201);
    return { id: created.body.request.id, applicantId: applicant, version: created.body.request.version };
  }

  const as = (userId) => ({
    get: (url) => request(app).get(url).set('x-test-user', userId),
    post: (url, body = {}) => request(app).post(url).set('x-test-user', userId).send(body),
  });

  async function provDetail(userId, id) {
    const res = await as(userId).get(`/api/admin/signup-provisioning-requests/${id}`);
    expect(res.status).toBe(200);
    return res.body;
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
    applicantA = await newUser('applicant-a');
    await grantAdminPerm(reviewer, 'review_access_requests', superAdmin);
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  test('881: a handoff needs an approved request, validates the team, defaults it from the kind, moves issuance to pending, and 409s on a stale version (D-1059/D-1060)', async () => {
    // A pending request has nothing to hand off yet.
    const pending = await seedPendingProv({});
    const tooEarly = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${pending.id}/handoff`, {
      expectedVersion: pending.version,
    });
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.code).toBe('invalid_transition');

    const seeded = await seedApprovedProv({ kind: 'partner_application' });
    const badTeam = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/handoff`, {
      team: 'not_a_team', expectedVersion: seeded.version,
    });
    expect(badTeam.status).toBe(400);
    expect(badTeam.body.code).toBe('validation_failed');

    // No team given: the kind's default team (partnerships) is used.
    const handed = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/handoff`, {
      note: 'Partner team to onboard.', expectedVersion: seeded.version,
    });
    expect(handed.status).toBe(200);
    expect(handed.body.request.owningTeam).toBe('partnerships');
    expect(handed.body.request.issuanceStatus).toBe('pending');
    expect(handed.body.request.handoffAt).toBeTruthy();
    expect(handed.body.request.handoffNote).toBe('Partner team to onboard.');
    expect(handed.body.request.version).toBe(seeded.version + 1);

    // The handoff is a history row, in the same transaction as the row.
    const { rows } = await pool.query(
      `SELECT action, request_version, decision_note FROM signup_provisioning_decisions
        WHERE request_id = $1 AND action = 'handoff'`,
      [seeded.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].request_version).toBe(seeded.version + 1);
    expect(rows[0].decision_note).toBe('Partner team to onboard.');

    // A stale version 409s with the current row.
    const stale = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/handoff`, {
      team: 'operations', expectedVersion: seeded.version,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('request_version_conflict');
    expect(stale.body.current).toMatchObject({ id: seeded.id, issuanceStatus: 'pending' });
  });

  test('882: the owning team is stored per kind default or explicit pick, and the queue filters by team (D-1060)', async () => {
    const device = await seedApprovedProv({ kind: 'device' });
    const handed = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${device.id}/handoff`, {
      expectedVersion: device.version,
    });
    expect(handed.status).toBe(200);
    expect(handed.body.request.owningTeam).toBe('platform_credentials');

    const explicit = await seedApprovedProv({ kind: 'partner_application' });
    const handedExplicit = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${explicit.id}/handoff`, {
      team: 'operations', expectedVersion: explicit.version,
    });
    expect(handedExplicit.status).toBe(200);
    expect(handedExplicit.body.request.owningTeam).toBe('operations');

    const filtered = await as(reviewer).get(
      '/api/admin/signup-provisioning-requests?status=approved&team=operations',
    );
    expect(filtered.status).toBe(200);
    expect(filtered.body.requests.map((r) => r.id)).toContain(explicit.id);
    expect(filtered.body.requests.map((r) => r.id)).not.toContain(device.id);

    const badFilter = await as(reviewer).get(
      '/api/admin/signup-provisioning-requests?status=approved&team=nope',
    );
    expect(badFilter.status).toBe(400);
    expect(badFilter.body.code).toBe('validation_failed');
  });

  test('D-1292 (G17-B7): an issued report requires a reference; a failed report does not', async () => {
    const seeded = await seedApprovedProv({ kind: 'partner_application' });
    const handed = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/handoff`, {
      expectedVersion: seeded.version,
    });
    expect(handed.status).toBe(200);
    const version = handed.body.request.version;

    const missing = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/issuance`, {
      outcome: 'issued', expectedVersion: version,
    });
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe('validation_failed');
    expect(missing.body.fields).toMatchObject({ reference: 'required' });

    const blank = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/issuance`, {
      outcome: 'issued', reference: '   ', expectedVersion: version,
    });
    expect(blank.status).toBe(400);
    expect(blank.body.fields).toMatchObject({ reference: 'required' });

    // The refusal leaves the request reportable: the same version still works.
    const issued = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/issuance`, {
      outcome: 'issued', reference: '  partner-acct-999  ', expectedVersion: version,
    });
    expect(issued.status).toBe(200);
    expect(issued.body.request.issuanceStatus).toBe('issued');
    expect(issued.body.request.issuedReference).toBe('partner-acct-999');
  });

  test('883: issuance can only be reported once handed off; issued records the reference, failed auto-opens an exception (D-1061)', async () => {
    const seeded = await seedApprovedProv({ kind: 'partner_application' });
    const tooEarly = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/issuance`, {
      outcome: 'issued', expectedVersion: seeded.version,
    });
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.code).toBe('invalid_transition');

    const handed = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/handoff`, {
      expectedVersion: seeded.version,
    });
    expect(handed.status).toBe(200);

    const issued = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/issuance`, {
      outcome: 'issued', reference: 'partner-acct-123', expectedVersion: handed.body.request.version,
    });
    expect(issued.status).toBe(200);
    expect(issued.body.request.issuanceStatus).toBe('issued');
    expect(issued.body.request.issuedReference).toBe('partner-acct-123');
    expect(issued.body.request.issuedAt).toBeTruthy();
    expect(issued.body.exception).toBeNull();

    // A failed report records the failure and opens an exception.
    const failedSeed = await seedApprovedProv({ kind: 'device' });
    const failedHanded = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${failedSeed.id}/handoff`, {
      expectedVersion: failedSeed.version,
    });
    const failed = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${failedSeed.id}/issuance`, {
      outcome: 'failed', note: 'Credential minting refused by the platform team.', expectedVersion: failedHanded.body.request.version,
    });
    expect(failed.status).toBe(200);
    expect(failed.body.request.issuanceStatus).toBe('failed');
    expect(failed.body.exception).toMatchObject({ status: 'open', reason: 'issuance_failed' });
    const detail = await provDetail(reviewer, failedSeed.id);
    expect(detail.exceptions).toHaveLength(1);
    expect(detail.exceptions[0].reason).toBe('issuance_failed');

    // A failed issuance can be handed off again to retry.
    const retry = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${failedSeed.id}/handoff`, {
      team: 'platform_credentials', expectedVersion: failed.body.request.version,
    });
    expect(retry.status).toBe(200);
    expect(retry.body.request.issuanceStatus).toBe('pending');
  });

  test('884: acknowledgment needs a reported issuance and happens once (D-1062)', async () => {
    const seeded = await seedApprovedProv({ kind: 'partner_application' });
    const handed = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/handoff`, {
      expectedVersion: seeded.version,
    });
    const tooEarly = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/acknowledge`, {
      note: 'Done.', expectedVersion: handed.body.request.version,
    });
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.code).toBe('invalid_transition');

    const issued = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/issuance`, {
      outcome: 'issued', reference: 'partner-acct-9', expectedVersion: handed.body.request.version,
    });
    // Group 19 second half (D-1395): the reviewer ack now waits for the
    // applicant's receipt acknowledgment and activation verification.
    const gated = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/acknowledge`, {
      note: 'Done.', expectedVersion: issued.body.request.version,
    });
    expect(gated.status).toBe(409);
    expect(gated.body.code).toBe('invalid_transition');

    const ownerAcked = await as(seeded.applicantId).post(`/api/me/signup-provisioning-requests/${seeded.id}/acknowledge-owner`, {
      expectedVersion: issued.body.request.version,
    });
    expect(ownerAcked.status).toBe(200);
    const verified = await as(seeded.applicantId).post(`/api/me/signup-provisioning-requests/${seeded.id}/verify-activation`, {
      expectedVersion: ownerAcked.body.request.version,
    });
    expect(verified.status).toBe(200);

    // D-2105 (G17-B7 remainder): the issuer cannot acknowledge their own
    // issuance complete; a different reviewer closes the case.
    const issuerAck = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/acknowledge`, {
      note: 'Closing my own case.', expectedVersion: verified.body.request.version,
    });
    expect(issuerAck.status).toBe(403);
    expect(issuerAck.body.code).toBe('acknowledger_is_issuer');

    const acked = await as(superAdmin).post(`/api/admin/signup-provisioning-requests/${seeded.id}/acknowledge`, {
      note: 'Account verified in the partner workspace.', expectedVersion: verified.body.request.version,
    });
    expect(acked.status).toBe(200);
    expect(acked.body.request.acknowledgedAt).toBeTruthy();
    expect(acked.body.request.acknowledgementNote).toBe('Account verified in the partner workspace.');

    const { rows } = await pool.query(
      `SELECT action FROM signup_provisioning_decisions WHERE request_id = $1 AND action = 'acknowledge'`,
      [seeded.id],
    );
    expect(rows).toHaveLength(1);

    const again = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/acknowledge`, {
      note: 'Again.', expectedVersion: acked.body.request.version,
    });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('invalid_transition');
  });

  test('885: exceptions file on approved cases only, resolve once, and the tracker lists open exceptions plus stalled cases in scope (D-1063)', async () => {
    // Filing on a pending request is refused: provisioning has not started.
    const pending = await seedPendingProv({});
    const tooEarly = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${pending.id}/exceptions`, {
      reason: 'Waiting on the team.',
    });
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.code).toBe('invalid_transition');

    const seeded = await seedApprovedProv({ kind: 'partner_application' });
    const filed = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/exceptions`, {
      reason: 'Partner docs missing', detail: 'The partner has not sent incorporation papers.',
    });
    expect(filed.status).toBe(200);
    expect(filed.body.exception).toMatchObject({ status: 'open', reason: 'Partner docs missing' });
    const exceptionId = filed.body.exception.id;

    const resolved = await as(reviewer).post(
      `/api/admin/signup-provisioning-requests/exceptions/${exceptionId}/resolve`,
      { resolution: 'Papers arrived; onboarding resumed.' },
    );
    expect(resolved.status).toBe(200);
    expect(resolved.body.exception).toMatchObject({ status: 'resolved', resolution: 'Papers arrived; onboarding resumed.' });

    const again = await as(reviewer).post(
      `/api/admin/signup-provisioning-requests/exceptions/${exceptionId}/resolve`,
      { resolution: 'Again.' },
    );
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('invalid_transition');

    // The tracker: one still-open exception plus one stalled case.
    const openSeed = await seedApprovedProv({ kind: 'device' });
    await as(reviewer).post(`/api/admin/signup-provisioning-requests/${openSeed.id}/exceptions`, {
      reason: 'Device team blocked',
    });
    const stalledSeed = await seedApprovedProv({
      kind: 'service_account', issuanceStatus: 'pending', handoffDaysAgo: 8, owningTeam: 'platform_credentials',
    });
    const tracker = await as(reviewer).get('/api/admin/signup-provisioning-requests/exceptions');
    expect(tracker.status).toBe(200);
    expect(tracker.body.exceptions.map((e) => e.requestId)).toContain(openSeed.id);
    expect(tracker.body.exceptions.map((e) => e.requestId)).not.toContain(seeded.id);
    expect(tracker.body.stalled.map((r) => r.id)).toContain(stalledSeed.id);
    expect(tracker.body.stalledDays).toBe(7);

    // A staff-kind case is out of scope for a plain reviewer: 403, never
    // an empty tracker that looks like "nothing is stuck".
    const staffSeed = await seedApprovedProv({ kind: 'staff_reviewer' });
    const staffHandoff = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${staffSeed.id}/handoff`, {
      expectedVersion: staffSeed.version,
    });
    expect(staffHandoff.status).toBe(403);
    expect(staffHandoff.body.code).toBe('decision_not_permitted');
  });
});
