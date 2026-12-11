'use strict';

/**
 * Group 17 slice 10 (Track operations, items 896-900; D-1074..D-1078).
 *
 * Verify-first evidence for the operations reports at
 * /admin/access-requests/reports/*: the queue age report (live scoped
 * queue, age buckets, oldest first, per capability and per queue, with
 * needs-information cases listed separately), the decision volume report
 * (counts from the immutable history only, by day, capability, outcome,
 * and reviewer), the pending information summary (open rounds, live
 * overdue, grouped by case and by template question, untemplated legacy
 * cases included), the provisioning delay report (approved but not
 * issued, delay since approval, owning team, exception and stalled
 * state), and decision quality sampling (recorded runs, same sample on
 * re-read, review records the outcome on the sample row only, never the
 * original decision, and the decider cannot review their own sample).
 *
 * Nothing here changes access itself: all five reports are read-only
 * views, and the only writes are the sample run and its reviews.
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
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Reviewer track-operations DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  // Assign from the env var, never a literal: the write tool redacts
  // credential literals inside written files (slice 8 trap).
  process.env.DATABASE_URL = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}
process.env.ACCESS_REQUESTS_ENABLED = 'true';
process.env.ACCESS_PROJECTION_ENABLED = 'true';
process.env.SIGNED_URL_SECRET = 'test-only-secret-for-track-operations';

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

ddescribe('reviewer track operations (real database, mounted routes)', () => {
  let pool;
  let app;
  let superAdmin;
  let reviewer;
  let investorReviewer;
  let scopedOut;
  let plainCustomer;

  async function newUser(label, { role = 'customer', mode = 'customer' } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE, TRUE)`,
      [id, `reports-${label}-${id}@example.invalid`, label, role, mode],
    );
    mockUsers.set(id, { id, role });
    return id;
  }

  async function grantAdminPerm(adminId, perm, grantorId, { expiresInDays = 1 } = {}) {
    await pool.query(
      `INSERT INTO admin_permission_grants (grantor_id, grantee_id, permissions, expires_at)
       VALUES ($1, $2, $3::jsonb, NOW() + ($4 || ' days')::interval)`,
      [grantorId, adminId, JSON.stringify([perm]), String(expiresInDays)],
    );
  }

  async function seedAccessRequest({ applicantId = null, capability, status = 'submitted', submittedDaysAgo = null, policyVersion = 'helper-policy-1', informationRequest = null }) {
    const applicant = applicantId || (await newUser(`seed-${crypto.randomUUID()}`));
    const submittedAt = submittedDaysAgo == null
      ? ['submitted', 'in_review', 'needs_information'].includes(status) ? new Date().toISOString() : null
      : new Date(Date.now() - submittedDaysAgo * 86400 * 1000).toISOString();
    const { rows } = await pool.query(
      `INSERT INTO access_requests (applicant_id, capability, subject_type, subject_key, status, policy_version, answers, submitted_at, information_request)
       VALUES ($1, $2, 'self', 'self', $3, $4, $5::jsonb, $6, $7)
       RETURNING id`,
      [applicant, capability, status, policyVersion, JSON.stringify({}), submittedAt, informationRequest],
    );
    return { id: String(rows[0].id), applicantId: applicant };
  }

  async function seedDecision({ requestId, action = 'approve', actorId, createdDaysAgo = 0, version = 1, createdAt: exactCreatedAt = null }) {
    const createdAt = exactCreatedAt || new Date(Date.now() - createdDaysAgo * 86400 * 1000).toISOString();
    const toStatus = action === 'approve' ? 'approved' : 'declined';
    const { rows } = await pool.query(
      `INSERT INTO access_request_decisions (request_id, action, from_status, to_status, request_version, actor_id, actor_type, policy_version, evidence_revision, created_at)
       VALUES ($1, $2, 'submitted', $3, $4, $5, 'reviewer', 'helper-policy-1', 1, $6)
       RETURNING id`,
      [requestId, action, toStatus, version, actorId, createdAt],
    );
    return String(rows[0].id);
  }

  async function seedProvisioning({ applicantId = null, kind = 'device', status = 'approved', decidedDaysAgo = 10, issuanceStatus = 'pending', owningTeam = 'operations', handoffDaysAgo = null }) {
    const applicant = applicantId || (await newUser(`prov-${crypto.randomUUID()}`));
    const decidedAt = new Date(Date.now() - decidedDaysAgo * 86400 * 1000).toISOString();
    const handoffAt = handoffDaysAgo == null ? null : new Date(Date.now() - handoffDaysAgo * 86400 * 1000).toISOString();
    const { rows } = await pool.query(
      `INSERT INTO signup_provisioning_requests (user_id, kind, intent, status, decided_by, decided_at, issuance_status, owning_team, handoff_at, handoff_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $5)
       RETURNING id`,
      [applicant, kind, kind, status, superAdmin, decidedAt, issuanceStatus, owningTeam, handoffAt],
    );
    return { id: String(rows[0].id), applicantId: applicant };
  }

  async function seedProvisioningDecision({ requestId, action = 'approve', actorId, createdDaysAgo = 0, version = 1, createdAt: exactCreatedAt = null }) {
    const createdAt = exactCreatedAt || new Date(Date.now() - createdDaysAgo * 86400 * 1000).toISOString();
    const toStatus = action === 'approve' ? 'approved' : 'declined';
    const { rows } = await pool.query(
      `INSERT INTO signup_provisioning_decisions (request_id, action, from_status, to_status, request_version, actor_id, actor_type, created_at)
       VALUES ($1, $2, 'pending', $3, $4, $5, 'reviewer', $6)
       RETURNING id`,
      [requestId, action, toStatus, version, actorId, createdAt],
    );
    return String(rows[0].id);
  }

  const as = (userId) => ({
    get: (url) => request(app).get(url).set('x-test-user', userId),
    post: (url, body = {}) => request(app).post(url).set('x-test-user', userId).send(body),
  });

  beforeAll(async () => {
    pool = require('../db');
    const progRoutes = require('../routes/progressiveAccess');
    app = express();
    app.use(express.json());
    app.use('/api/admin/access-requests', progRoutes.adminRouter);
    superAdmin = await newUser('super', { role: 'super_admin', mode: 'customer' });
    reviewer = await newUser('reviewer', { role: 'admin' });
    investorReviewer = await newUser('investor-reviewer', { role: 'admin' });
    scopedOut = await newUser('scoped-out', { role: 'admin' });
    plainCustomer = await newUser('plain');
    await grantAdminPerm(reviewer, 'review_access_requests', superAdmin);
    await grantAdminPerm(investorReviewer, 'review_investor_access', superAdmin);
    // An expired grant: the holder is not eligible for anything it gates.
    await grantAdminPerm(scopedOut, 'review_access_requests', superAdmin, { expiresInDays: -1 });
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  test('896: the queue age report buckets live open cases oldest first, per capability and per queue (D-1074)', async () => {
    const fresh = await seedAccessRequest({ capability: 'helper.offer_services', submittedDaysAgo: 0.5 });
    const week = await seedAccessRequest({ capability: 'helper.offer_services', submittedDaysAgo: 3 });
    const month = await seedAccessRequest({ capability: 'helper.offer_services', submittedDaysAgo: 10 });
    const stale = await seedAccessRequest({ capability: 'helper.offer_services', submittedDaysAgo: 40 });
    const waiting = await seedAccessRequest({ capability: 'helper.offer_services', status: 'needs_information', submittedDaysAgo: 5 });
    const prov = await seedProvisioning({ kind: 'device', status: 'pending', decidedDaysAgo: 0 });

    const res = await as(superAdmin).get('/api/admin/access-requests/reports/queue-age');
    expect(res.status).toBe(200);
    expect(res.body.buckets).toEqual(['under_1_day', '1_to_7_days', '7_to_30_days', 'over_30_days']);
    const helper = res.body.access.byCapability.find((c) => c.capability === 'helper.offer_services');
    expect(helper.total).toBeGreaterThanOrEqual(5);
    expect(helper.counts.under_1_day).toBeGreaterThanOrEqual(1);
    expect(helper.counts['1_to_7_days']).toBeGreaterThanOrEqual(2);
    expect(helper.counts['7_to_30_days']).toBeGreaterThanOrEqual(1);
    expect(helper.counts.over_30_days).toBeGreaterThanOrEqual(1);
    // Oldest first: the 40-day case precedes the 12-hour case.
    const ids = res.body.access.oldest.map((r) => r.id);
    expect(ids.indexOf(stale.id)).toBeLessThan(ids.indexOf(fresh.id));
    expect(ids).toContain(week.id);
    expect(ids).toContain(month.id);
    // Needs-information is listed separately, never counted as reviewer work.
    expect(res.body.access.totals.waitingOnApplicant).toBeGreaterThanOrEqual(1);
    expect(res.body.access.waitingOnApplicant.map((r) => r.id)).toContain(waiting.id);
    expect(res.body.access.oldest.map((r) => r.id)).not.toContain(waiting.id);
    // Provisioning half: the pending device case is on the list.
    expect(res.body.provisioning.totals.pending).toBeGreaterThanOrEqual(1);
    expect(res.body.provisioning.oldest.map((r) => r.id)).toContain(prov.id);
    const device = res.body.provisioning.byKind.find((k) => k.kind === 'device');
    expect(device.total).toBeGreaterThanOrEqual(1);

    // An admin holding only review_access_requests sees the six
    // capabilities under that permission, never investor or franchise.
    const scoped = await as(reviewer).get('/api/admin/access-requests/reports/queue-age');
    expect(scoped.status).toBe(200);
    expect(scoped.body.access.byCapability).toHaveLength(6);
    expect(scoped.body.access.byCapability.some((c) => c.capability === 'investor.reporting')).toBe(false);
    // A reviewer with no scope at all gets 403, never an empty list.
    const denied = await as(plainCustomer).get('/api/admin/access-requests/reports/queue-age');
    expect(denied.status).toBe(403);
    expect(await seedAccessRequest({ capability: 'helper.offer_services' })).toBeTruthy();
  });

  test('897: the decision volume report counts only the immutable history, by day, capability, outcome, and reviewer (D-1075)', async () => {
    const reqA = await seedAccessRequest({ capability: 'helper.offer_services', status: 'approved' });
    const decA = await seedDecision({ requestId: reqA.id, action: 'approve', actorId: reviewer, createdDaysAgo: 2 });
    const reqB = await seedAccessRequest({ capability: 'helper.offer_services', status: 'declined' });
    const decB = await seedDecision({ requestId: reqB.id, action: 'decline', actorId: reviewer, createdDaysAgo: 2 });
    const provReq = await seedProvisioning({ kind: 'device', status: 'approved', decidedDaysAgo: 1 });
    const decP = await seedProvisioningDecision({ requestId: provReq.id, action: 'approve', actorId: superAdmin, createdDaysAgo: 1 });

    const res = await as(superAdmin).get('/api/admin/access-requests/reports/decision-volume?days=30');
    expect(res.status).toBe(200);
    expect(res.body.periodDays).toBe(30);
    expect(res.body.byDay).toHaveLength(30);
    const helper = res.body.byCapability.find((c) => c.capability === 'helper.offer_services');
    expect(helper.approved).toBeGreaterThanOrEqual(1);
    expect(helper.declined).toBeGreaterThanOrEqual(1);
    const device = res.body.byCapability.find((c) => c.capability === 'device');
    expect(device.approved).toBeGreaterThanOrEqual(1);
    // The reviewer who decided both access cases is named with counts.
    const reviewerRow = res.body.byReviewer.find((r) => r.reviewerId === reviewer);
    expect(reviewerRow.total).toBeGreaterThanOrEqual(2);
    expect(reviewerRow.approved).toBeGreaterThanOrEqual(1);
    expect(reviewerRow.declined).toBeGreaterThanOrEqual(1);
    expect(res.body.totals.total).toBeGreaterThanOrEqual(3);
    // A later reason correction is a separate action and never moves the
    // count: the totals are the approve/decline rows, nothing else.
    const { rows } = await pool.query(
      "SELECT COUNT(*)::int AS n FROM access_request_decisions WHERE action IN ('approve','decline') AND created_at >= NOW() - INTERVAL '30 days'",
    );
    expect(res.body.totals.total).toBeGreaterThanOrEqual(rows[0].n);
    expect(decA).toBeTruthy();
    expect(decB).toBeTruthy();
    expect(decP).toBeTruthy();

    const badWindow = await as(superAdmin).get('/api/admin/access-requests/reports/decision-volume?days=45');
    expect(badWindow.status).toBe(200);
    expect(badWindow.body.periodDays).toBe(30);
    const denied = await as(plainCustomer).get('/api/admin/access-requests/reports/decision-volume');
    expect(denied.status).toBe(403);
  });

  test('898: the pending information summary groups open rounds by case and by template question, with live overdue (D-1076)', async () => {
    const overdueCase = await seedAccessRequest({ capability: 'helper.offer_services', status: 'needs_information', submittedDaysAgo: 5 });
    await pool.query(
      `INSERT INTO access_information_requests (request_id, round, template_key, question, asked_by, asked_at, due_at, status)
       VALUES ($1, 1, 'service_area', 'Which service area will you cover?', $2, NOW() - INTERVAL '4 days', NOW() - INTERVAL '1 day', 'open')`,
      [overdueCase.id, reviewer],
    );
    const openCase = await seedAccessRequest({ capability: 'helper.offer_services', status: 'needs_information', submittedDaysAgo: 1 });
    await pool.query(
      `INSERT INTO access_information_requests (request_id, round, template_key, question, asked_by, asked_at, due_at, status)
       VALUES ($1, 1, 'service_area', 'Which service area will you cover?', $2, NOW() - INTERVAL '1 day', NOW() + INTERVAL '6 days', 'open')`,
      [openCase.id, reviewer],
    );
    // Legacy case: information requested before rounds existed, no round row.
    const legacy = await seedAccessRequest({
      capability: 'helper.offer_services', status: 'needs_information', submittedDaysAgo: 2,
      informationRequest: 'Please send your service area.',
    });

    const res = await as(superAdmin).get('/api/admin/access-requests/reports/pending-information');
    expect(res.status).toBe(200);
    const overdue = res.body.cases.find((c) => c.id === overdueCase.id);
    expect(overdue).toBeTruthy();
    expect(overdue.overdue).toBe(true);
    expect(overdue.templateKey).toBe('service_area');
    const open = res.body.cases.find((c) => c.id === openCase.id);
    expect(open).toBeTruthy();
    expect(open.overdue).toBe(false);
    // The legacy case is listed under the untemplated group, never dropped.
    const legacyRow = res.body.cases.find((c) => c.id === legacy.id);
    expect(legacyRow).toBeTruthy();
    expect(legacyRow.templateKey).toBe(null);
    expect(res.body.byTemplateQuestion.some((g) => g.templateKey === null)).toBe(true);
    const serviceArea = res.body.byTemplateQuestion.find((g) => g.templateKey === 'service_area');
    expect(serviceArea.cases).toBeGreaterThanOrEqual(2);
    expect(serviceArea.overdue).toBeGreaterThanOrEqual(1);
    expect(res.body.totals.overdue).toBeGreaterThanOrEqual(1);

    const denied = await as(plainCustomer).get('/api/admin/access-requests/reports/pending-information');
    expect(denied.status).toBe(403);
  });

  test('899: the provisioning delay report lists approved-but-not-issued cases with delay, team, and exception state (D-1077)', async () => {
    const stalled = await seedProvisioning({ kind: 'device', status: 'approved', decidedDaysAgo: 10, issuanceStatus: 'pending', owningTeam: 'operations', handoffDaysAgo: 8 });
    const slow = await seedProvisioning({ kind: 'service_account', status: 'approved', decidedDaysAgo: 3, issuanceStatus: 'not_started', owningTeam: 'platform_credentials' });
    const failed = await seedProvisioning({ kind: 'partner_application', status: 'approved', decidedDaysAgo: 6, issuanceStatus: 'failed', owningTeam: 'partnerships', handoffDaysAgo: 6 });
    await pool.query(
      `INSERT INTO provisioning_exceptions (request_id, reason, reported_by) VALUES ($1, 'Credential mint failed.', $2)`,
      [failed.id, reviewer],
    );
    const issued = await seedProvisioning({ kind: 'device', status: 'approved', decidedDaysAgo: 12, issuanceStatus: 'issued', owningTeam: 'operations' });
    await pool.query('UPDATE signup_provisioning_requests SET issued_at = NOW() - INTERVAL \'2 days\' WHERE id = $1', [issued.id]);

    const res = await as(superAdmin).get('/api/admin/access-requests/reports/provisioning-delay');
    expect(res.status).toBe(200);
    const stalledRow = res.body.cases.find((c) => c.id === stalled.id);
    expect(stalledRow).toBeTruthy();
    expect(stalledRow.stalled).toBe(true);
    expect(stalledRow.delaySeconds).toBeGreaterThan(9 * 86400);
    expect(stalledRow.owningTeam).toBe('operations');
    const slowRow = res.body.cases.find((c) => c.id === slow.id);
    expect(slowRow).toBeTruthy();
    expect(slowRow.stalled).toBe(false);
    expect(slowRow.issuanceStatus).toBe('not_started');
    const failedRow = res.body.cases.find((c) => c.id === failed.id);
    expect(failedRow).toBeTruthy();
    expect(failedRow.openExceptions).toBeGreaterThanOrEqual(1);
    // Issued is provisioned: it never appears on the delay list.
    expect(res.body.cases.map((c) => c.id)).not.toContain(issued.id);
    // Oldest delay first: the 10-day case precedes the 3-day case.
    const ids = res.body.cases.map((c) => c.id);
    expect(ids.indexOf(stalled.id)).toBeLessThan(ids.indexOf(slow.id));
    expect(res.body.totals.stalled).toBeGreaterThanOrEqual(1);
    expect(res.body.totals.failed).toBeGreaterThanOrEqual(1);

    // An admin with review_access_requests sees the reviewer kinds
    // (device, service_account, partner_application) but never staff kinds.
    const scoped = await as(reviewer).get('/api/admin/access-requests/reports/provisioning-delay');
    expect(scoped.status).toBe(200);
    expect(scoped.body.cases.every((c) => ['device', 'service_account', 'partner_application'].includes(c.kind))).toBe(true);
    const denied = await as(plainCustomer).get('/api/admin/access-requests/reports/provisioning-delay');
    expect(denied.status).toBe(403);
  });

  test('900: quality sampling records a run, re-reads the same sample, and reviews without touching the decision (D-1078)', async () => {
    const seededIds = [];
    for (let i = 0; i < 3; i += 1) {
      const req = await seedAccessRequest({ capability: 'logistics.ship', status: 'approved' });
      seededIds.push(await seedDecision({ requestId: req.id, action: 'approve', actorId: reviewer, createdDaysAgo: 1, version: 1 }));
    }
    const provReq = await seedProvisioning({ kind: 'device', status: 'approved', decidedDaysAgo: 1 });
    const provDec = await seedProvisioningDecision({ requestId: provReq.id, action: 'approve', actorId: reviewer, createdDaysAgo: 1 });

    const run = await as(superAdmin).post('/api/admin/access-requests/reports/quality-samples', { periodDays: 30, perCapability: 20 });
    expect(run.status).toBe(200);
    expect(run.body.runId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(run.body.sampled).toBeGreaterThanOrEqual(4);
    const logistics = run.body.byCapability.find((c) => c.capability === 'logistics.ship');
    expect(logistics.sampled).toBeGreaterThanOrEqual(3);

    // Re-reading the run returns the same sample.
    const reread = await as(superAdmin).get(`/api/admin/access-requests/reports/quality-samples?runId=${run.body.runId}`);
    expect(reread.status).toBe(200);
    const rereadIds = reread.body.samples.map((s) => s.decisionId).sort();
    const firstRead = await as(superAdmin).get(`/api/admin/access-requests/reports/quality-samples?runId=${run.body.runId}`);
    expect(firstRead.body.samples.map((s) => s.decisionId).sort()).toEqual(rereadIds);
    // Every seeded decision is in the sample (perCapability 20 draws all).
    for (const id of seededIds) expect(rereadIds).toContain(id);
    expect(rereadIds).toContain(provDec);
    const sample = reread.body.samples.find((s) => s.decisionId === seededIds[0]);
    expect(sample).toBeTruthy();
    expect(sample.reviewOutcome).toBe('pending');
    expect(sample.decisionAction).toBe('approve');

    // The reviewer who decided the case cannot review their own sample.
    const selfReview = await as(reviewer).post(`/api/admin/access-requests/reports/quality-samples/${sample.id}/review`, { outcome: 'confirmed', note: 'Looks right.' });
    expect(selfReview.status).toBe(403);
    expect(selfReview.body.code).toBe('self_review_forbidden');
    // A different reviewer reviews it; the original decision is untouched.
    const before = await pool.query('SELECT action, to_status FROM access_request_decisions WHERE id = $1', [seededIds[0]]);
    const reviewed = await as(superAdmin).post(`/api/admin/access-requests/reports/quality-samples/${sample.id}/review`, { outcome: 'concern', note: 'Reason code does not match the evidence.' });
    expect(reviewed.status).toBe(200);
    expect(reviewed.body.sample.reviewOutcome).toBe('concern');
    expect(reviewed.body.sample.reviewNote).toBe('Reason code does not match the evidence.');
    expect(reviewed.body.sample.reviewedBy).toBe(superAdmin);
    const after = await pool.query('SELECT action, to_status FROM access_request_decisions WHERE id = $1', [seededIds[0]]);
    expect(after.rows[0]).toEqual(before.rows[0]);
    // A second review is a 409, never a silent overwrite.
    const again = await as(superAdmin).post(`/api/admin/access-requests/reports/quality-samples/${sample.id}/review`, { outcome: 'confirmed' });
    expect(again.status).toBe(409);
    // An unknown outcome is a 400.
    const other = reread.body.samples.find((s) => s.id !== sample.id && s.reviewOutcome === 'pending');
    if (other) {
      const bad = await as(superAdmin).post(`/api/admin/access-requests/reports/quality-samples/${other.id}/review`, { outcome: 'maybe' });
      expect(bad.status).toBe(400);
    }
    const denied = await as(plainCustomer).post('/api/admin/access-requests/reports/quality-samples', { periodDays: 30 });
    expect(denied.status).toBe(403);
  });

  test('G17-B15: report totals and buckets cover the full scoped set, not the LIMITed list', async () => {
    // Seed more rows than the page limit (2) in every report. Totals must
    // exceed the list length and the bucket/group sums must reconcile
    // with the totals, which the old page-derived math could not do.
    for (let i = 0; i < 5; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await seedAccessRequest({ capability: 'helper.offer_services', submittedDaysAgo: 40 + i });
    }
    for (let i = 0; i < 3; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const waiting = await seedAccessRequest({ capability: 'helper.offer_services', status: 'needs_information', submittedDaysAgo: 9 + i });
      // eslint-disable-next-line no-await-in-loop
      await pool.query(
        `INSERT INTO access_information_requests (request_id, round, template_key, question, asked_by, asked_at, due_at, status)
         VALUES ($1, 1, 'service_area', 'Which service area will you cover?', $2, NOW() - INTERVAL '8 days', NOW() - INTERVAL '1 day', 'open')`,
        [waiting.id, reviewer],
      );
    }
    for (let i = 0; i < 4; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await seedProvisioning({ kind: 'device', status: 'pending', decidedDaysAgo: 0 });
    }
    for (let i = 0; i < 3; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await seedProvisioning({ kind: 'device', status: 'approved', decidedDaysAgo: 20 + i, issuanceStatus: 'pending', handoffDaysAgo: 9 + i });
    }
    // eslint-disable-next-line no-await-in-loop
    await seedProvisioning({ kind: 'device', status: 'approved', decidedDaysAgo: 25, issuanceStatus: 'failed', handoffDaysAgo: 9 });

    const age = await as(superAdmin).get('/api/admin/access-requests/reports/queue-age?limit=2');
    expect(age.status).toBe(200);
    expect(age.body.access.listLimit).toBe(2);
    expect(age.body.access.oldest).toHaveLength(2);
    expect(age.body.access.totals.actionable).toBeGreaterThan(2);
    expect(age.body.access.oldestTruncated).toBe(true);
    expect(age.body.access.waitingOnApplicant).toHaveLength(2);
    expect(age.body.access.totals.waitingOnApplicant).toBeGreaterThan(2);
    expect(age.body.access.waitingTruncated).toBe(true);
    expect(age.body.access.totals.open)
      .toBe(age.body.access.totals.actionable + age.body.access.totals.waitingOnApplicant);
    const bucketSum = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);
    expect(bucketSum(age.body.access.countsByBucket)).toBe(age.body.access.totals.actionable);
    expect(bucketSum(age.body.access.waitingOnApplicantCountsByBucket)).toBe(age.body.access.totals.waitingOnApplicant);
    expect(age.body.access.byCapability.reduce((a, c) => a + c.total, 0)).toBe(age.body.access.totals.open);
    const helper = age.body.access.byCapability.find((c) => c.capability === 'helper.offer_services');
    expect(helper.total).toBeGreaterThan(2);
    expect(helper.counts.over_30_days).toBeGreaterThanOrEqual(5);
    expect(age.body.provisioning.oldest).toHaveLength(2);
    expect(age.body.provisioning.totals.pending).toBeGreaterThan(2);
    expect(age.body.provisioning.oldestTruncated).toBe(true);
    expect(bucketSum(age.body.provisioning.countsByBucket)).toBe(age.body.provisioning.totals.pending);
    expect(age.body.provisioning.byKind.reduce((a, k) => a + k.total, 0)).toBe(age.body.provisioning.totals.pending);

    const pending = await as(superAdmin).get('/api/admin/access-requests/reports/pending-information?limit=2');
    expect(pending.status).toBe(200);
    expect(pending.body.cases).toHaveLength(2);
    expect(pending.body.totals.cases).toBeGreaterThan(2);
    expect(pending.body.totals.overdue).toBeGreaterThanOrEqual(3);
    expect(pending.body.casesTruncated).toBe(true);
    expect(pending.body.byTemplateQuestion.reduce((a, g) => a + g.cases, 0)).toBe(pending.body.totals.cases);
    expect(pending.body.byTemplateQuestion.reduce((a, g) => a + g.overdue, 0)).toBe(pending.body.totals.overdue);

    const delay = await as(superAdmin).get('/api/admin/access-requests/reports/provisioning-delay?limit=2');
    expect(delay.status).toBe(200);
    expect(delay.body.cases).toHaveLength(2);
    expect(delay.body.totals.delayed).toBeGreaterThan(2);
    expect(delay.body.totals.stalled).toBeGreaterThanOrEqual(3);
    expect(delay.body.totals.failed).toBeGreaterThanOrEqual(1);
    expect(delay.body.casesTruncated).toBe(true);
  });

  test('G17-B16: decision volume window, UTC day buckets, and series all cover the same days', async () => {
    // The window is the last 7 UTC calendar days including today. Seed
    // one decision exactly at the window start (in), one a second
    // before it (out; the old rolling now-minus-7-days query counted
    // it), and one tomorrow (out; the old totals counted it while the
    // series never showed it). A unique actor isolates the counts.
    const actor = await newUser('volume-actor', { role: 'admin' });
    const now = new Date();
    const todayStartUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const windowStart = new Date(todayStartUtc - 6 * 86400 * 1000);
    const stamps = [
      windowStart.toISOString(),
      new Date(windowStart.getTime() - 1000).toISOString(),
      new Date(todayStartUtc + 86400 * 1000 + 3600 * 1000).toISOString(),
    ];
    for (const createdAt of stamps) {
      // eslint-disable-next-line no-await-in-loop
      const req = await seedAccessRequest({ capability: 'helper.offer_services', status: 'approved' });
      // eslint-disable-next-line no-await-in-loop
      await seedDecision({ requestId: req.id, action: 'approve', actorId: actor, createdAt });
    }

    const res = await as(superAdmin).get('/api/admin/access-requests/reports/decision-volume?days=7');
    expect(res.status).toBe(200);
    expect(res.body.periodDays).toBe(7);
    expect(res.body.byDay).toHaveLength(7);
    expect(res.body.periodStart).toBe(windowStart.toISOString().slice(0, 10));
    expect(res.body.periodEnd).toBe(new Date(todayStartUtc).toISOString().slice(0, 10));
    // Consecutive UTC days, and every breakdown reconciles with totals.
    res.body.byDay.forEach((d, i) => {
      expect(d.day).toBe(new Date(windowStart.getTime() + i * 86400 * 1000).toISOString().slice(0, 10));
      expect(d.total).toBe(d.approved + d.declined);
    });
    const sum = (rows) => rows.reduce((a, r) => a + r.total, 0);
    expect(sum(res.body.byDay)).toBe(res.body.totals.total);
    expect(sum(res.body.byCapability)).toBe(res.body.totals.total);
    expect(sum(res.body.byReviewer)).toBe(res.body.totals.total);
    // Only the in-window decision counts for the seeded actor.
    const actorRow = res.body.byReviewer.find((r) => r.reviewerId === actor);
    expect(actorRow).toBeTruthy();
    expect(actorRow.total).toBe(1);
    expect(actorRow.approved).toBe(1);
    expect(res.body.byDay[0].approved).toBeGreaterThanOrEqual(1);
  });

  test('G17-B18: quality samples carry decidedAt and action for provisioning decisions too', async () => {
    const decidedAt = new Date(Date.now() - 26 * 3600 * 1000).toISOString();
    const provReq = await seedProvisioning({ kind: 'device', status: 'approved', decidedDaysAgo: 2 });
    const provDec = await seedProvisioningDecision({
      requestId: provReq.id, action: 'decline', actorId: reviewer, createdAt: decidedAt,
    });
    const accessReq = await seedAccessRequest({ capability: 'helper.offer_services', status: 'approved' });
    const accessDec = await seedDecision({
      requestId: accessReq.id, action: 'approve', actorId: reviewer, createdAt: decidedAt,
    });
    // Insert the sample rows directly so the draw cannot miss them in a
    // shared database with more decisions than the per-capability cap.
    const runId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO access_decision_quality_samples
         (run_id, source, decision_id, request_id, capability, period_start, period_end, sampled_by)
       VALUES ($1, 'provisioning', $2, $3, 'device', CURRENT_DATE - 30, CURRENT_DATE, $4),
              ($1, 'access', $5, $6, 'helper.offer_services', CURRENT_DATE - 30, CURRENT_DATE, $4)`,
      [runId, provDec, provReq.id, superAdmin, accessDec, accessReq.id],
    );

    const res = await as(superAdmin).get(`/api/admin/access-requests/reports/quality-samples?runId=${runId}`);
    expect(res.status).toBe(200);
    expect(res.body.samples).toHaveLength(2);
    const provSample = res.body.samples.find((sm) => sm.source === 'provisioning');
    expect(provSample.decisionAction).toBe('decline');
    expect(provSample.decidedAt).toBeTruthy();
    expect(new Date(provSample.decidedAt).getTime()).toBe(new Date(decidedAt).getTime());
    expect(provSample.decidedByName).toBeTruthy();
    const accessSample = res.body.samples.find((sm) => sm.source === 'access');
    expect(accessSample.decisionAction).toBe('approve');
    expect(new Date(accessSample.decidedAt).getTime()).toBe(new Date(decidedAt).getTime());
  });
});
