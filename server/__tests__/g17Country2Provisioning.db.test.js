'use strict';

/**
 * G17-B21/B22 (2026-12-13 fix loop): team activation attestation is
 * claim-owner gated like every other routing act, and the exception
 * tracker labels its 100-row cap with full-set totals instead of
 * silently truncating. D-2105 separation of duties at acknowledge is
 * covered in group19Slice6ProvisioningAckVerify.db.test.js.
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


ddescribe('G17-B21/B22 provisioning attestation gate + tracker totals (real database, mounted routes)', () => {
  let pool;
  let app;
  let superAdmin;
  let reviewer;
  let reviewer2;

  async function newUser(label, { role = 'customer', mode = 'customer' } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE, TRUE)`,
      [id, `g17c2-${label}-${id}@example.invalid`, label, role, mode],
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

  beforeAll(async () => {
    pool = require('../db');
    const provRoutes = require('../routes/signupProvisioning');
    app = express();
    app.use(express.json());
    app.use('/api/me', provRoutes.meRouter);
    app.use('/api/admin/signup-provisioning-requests', provRoutes.adminRouter);
    app.use('/api/admin/access-requests', require('../routes/progressiveAccess').adminRouter);
    superAdmin = await newUser('super', { role: 'super_admin', mode: 'customer' });
    reviewer = await newUser('reviewer', { role: 'admin' });
    reviewer2 = await newUser('reviewer2', { role: 'admin' });
    await grantAdminPerm(reviewer, 'review_access_requests', superAdmin);
    await grantAdminPerm(reviewer2, 'review_access_requests', superAdmin);
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  test('G17-B21: team activation attestation refuses a non-owner reviewer, owner succeeds', async () => {
    const applicant = await newUser('b21-applicant');
    const created = await as(applicant).post('/api/me/signup-provisioning-requests', {
      kind: 'partner_application',
      intake: { useCase: 'Nightly sync', environment: 'production' },
    });
    expect(created.status).toBe(201);
    const id = created.body.request.id;

    const claimed = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${id}/claim`, {});
    expect(claimed.status).toBe(200);
    expect(claimed.body.request.assignedReviewerId).toBe(reviewer);

    const decided = await as(reviewer).post(
      `/api/admin/signup-provisioning-requests/${id}/approve`,
      { expectedVersion: claimed.body.request.version, note: 'Approved.', manifest: MANIFEST },
    );
    expect(decided.status).toBe(200);
    const handed = await as(reviewer).post(
      `/api/admin/signup-provisioning-requests/${id}/handoff`,
      { expectedVersion: decided.body.request.version },
    );
    expect(handed.status).toBe(200);
    const issued = await as(reviewer).post(
      `/api/admin/signup-provisioning-requests/${id}/issuance`,
      { expectedVersion: handed.body.request.version, outcome: 'issued', reference: 'svc-b21-1' },
    );
    expect(issued.status).toBe(200);

    // Another in-scope reviewer cannot attest activation on the
    // claimed case, even with the current version.
    const byOther = await as(reviewer2).post(
      `/api/admin/signup-provisioning-requests/${id}/verify-activation`,
      { expectedVersion: issued.body.request.version, note: 'Looks live.' },
    );
    expect(byOther.status).toBe(403);
    expect(byOther.body.code).toBe('not_case_owner');

    const byOwner = await as(reviewer).post(
      `/api/admin/signup-provisioning-requests/${id}/verify-activation`,
      { expectedVersion: issued.body.request.version, note: 'Verified with the partner.' },
    );
    expect(byOwner.status).toBe(200);
    expect(byOwner.body.request.activationVerifiedMethod).toBe('team_attestation');
  });

  test('G17-B22: tracker totals count the full scoped set and label truncation', async () => {
    const applicant = await newUser('b22-applicant');
    const created = await as(applicant).post('/api/me/signup-provisioning-requests', {
      kind: 'partner_application',
      intake: { useCase: 'Tracker totals', environment: 'production' },
    });
    expect(created.status).toBe(201);
    const id = created.body.request.id;
    const decided = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${id}/approve`,
      { expectedVersion: created.body.request.version, note: 'Approved.', manifest: MANIFEST },
    );
    expect(decided.status).toBe(200);

    // 101 open exceptions on this one case push the tracker past its
    // 100-row page; a stalled issuance exercises the second list.
    await pool.query(
      `INSERT INTO provisioning_exceptions (request_id, reason, reported_by)
       SELECT $1, 'b22 cap probe ' || g, $2 FROM generate_series(1, 101) AS g`,
      [id, superAdmin],
    );
    await pool.query(
      `UPDATE signup_provisioning_requests
          SET issuance_status = 'pending', handoff_at = NOW() - INTERVAL '30 days'
        WHERE id = $1`,
      [id],
    );

    const tracker = await as(reviewer).get('/api/admin/signup-provisioning-requests/exceptions');
    expect(tracker.status).toBe(200);
    expect(tracker.body.exceptions).toHaveLength(100);
    expect(tracker.body.exceptionsTotal).toBeGreaterThanOrEqual(101);
    expect(tracker.body.exceptionsTruncated).toBe(true);
    expect(tracker.body.stalledTotal).toBeGreaterThanOrEqual(1);
    expect(tracker.body.stalledTruncated).toBe(tracker.body.stalledTotal > tracker.body.stalled.length);

    // Leave the shared tracker as found: 101 seeded exceptions would
    // push other suites' rows out of the oldest-first page.
    await pool.query('DELETE FROM provisioning_exceptions WHERE request_id = $1', [id]);
    await pool.query(
      `UPDATE signup_provisioning_requests
          SET issuance_status = 'not_started', handoff_at = NULL
        WHERE id = $1`,
      [id],
    );
  });

  test('G17-A16: queue priority filter and sort run server-side with a stable cursor', async () => {
    async function seedCase(label, capability, status, ageDays) {
      const applicant = await newUser(label);
      const { rows } = await pool.query(
        `INSERT INTO access_requests
           (applicant_id, capability, subject_type, subject_id, subject_key, status, policy_version,
            answers, source, return_to, created_at, submitted_at, assigned_reviewer_id)
         VALUES ($1, $2, 'self', NULL, 'self', $3, 'test-policy-1', '{}'::jsonb, 'in_context', NULL,
                 NOW() - ($4 || ' days')::interval, NOW() - ($4 || ' days')::interval, $5)
         RETURNING id`,
        [applicant, capability, status, String(ageDays), superAdmin],
      );
      return String(rows[0].id);
    }
    const urgent = await seedCase('a16-urgent', 'helper.offer_services', 'submitted', 40);
    const standard = await seedCase('a16-standard', 'helper.offer_services', 'submitted', 0);
    const waiting = await seedCase('a16-waiting', 'helper.offer_services', 'needs_information', 40);

    const filtered = await as(superAdmin).get(
      '/api/admin/access-requests?status=open&program=helper.offer_services&assigned=mine&priority=urgent&limit=100',
    );
    expect(filtered.status).toBe(200);
    const filteredIds = filtered.body.requests.map((r) => String(r.id));
    expect(filteredIds).toContain(urgent);
    expect(filteredIds).not.toContain(standard);
    expect(filteredIds).not.toContain(waiting);
    expect(filtered.body.requests.every((r) => r.priority && r.priority.level === 'urgent')).toBe(true);

    const sorted = await as(superAdmin).get(
      '/api/admin/access-requests?status=open&program=helper.offer_services&assigned=mine&sort=priority&limit=100',
    );
    expect(sorted.status).toBe(200);
    const sortedIds = sorted.body.requests.map((r) => String(r.id));
    expect(sortedIds.indexOf(urgent)).toBeGreaterThanOrEqual(0);
    expect(sortedIds.indexOf(urgent)).toBeLessThan(sortedIds.indexOf(standard));
    expect(sortedIds.indexOf(standard)).toBeLessThan(sortedIds.indexOf(waiting));

    // Priority-sorted paging: page two never repeats page one.
    const page1 = await as(superAdmin).get(
      '/api/admin/access-requests?status=open&program=helper.offer_services&assigned=mine&sort=priority&limit=2',
    );
    expect(page1.status).toBe(200);
    if (page1.body.nextCursor) {
      const page2 = await as(superAdmin).get(
        `/api/admin/access-requests?status=open&program=helper.offer_services&assigned=mine&sort=priority&limit=2&after=${encodeURIComponent(page1.body.nextCursor)}`,
      );
      expect(page2.status).toBe(200);
      const page1Ids = new Set(page1.body.requests.map((r) => String(r.id)));
      expect(page2.body.requests.every((r) => !page1Ids.has(String(r.id)))).toBe(true);
    }

    const badPriority = await as(superAdmin).get('/api/admin/access-requests?status=open&priority=critical');
    expect(badPriority.status).toBe(400);
    const badSort = await as(superAdmin).get('/api/admin/access-requests?status=open&sort=newest');
    expect(badSort.status).toBe(400);
    const badCursor = await as(superAdmin).get('/api/admin/access-requests?status=open&sort=priority&after=not-a-cursor');
    expect(badCursor.status).toBe(400);

    // Leave the shared queue as found for other suites.
    await pool.query(
      'DELETE FROM access_requests WHERE id = ANY($1::bigint[])',
      [[urgent, standard, waiting]],
    );
  });
});
