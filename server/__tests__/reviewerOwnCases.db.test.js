'use strict';

/**
 * Group 17 slice 2 (Own cases, items 856-860; D-1034..D-1038).
 *
 * Verify-first evidence for case ownership on the reviewer queue at
 * /admin/access-requests and its provisioning half at
 * /api/admin/signup-provisioning-requests: claiming (one owner at a
 * time, lapse and re-claim), ownership transfer with the new owner
 * notified once, the unassigned queue filter with totals under the
 * same filter, and escalation with a required reason that releases
 * the claim.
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
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Reviewer own-cases DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  process.env.DATABASE_URL = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}
process.env.ACCESS_REQUESTS_ENABLED = 'true';
process.env.ACCESS_PROJECTION_ENABLED = 'true';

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

ddescribe('reviewer own cases (real database, mounted routes)', () => {
  let pool;
  let app;
  let superAdmin;
  let reviewer;
  let reviewer2;
  let plainAdmin;
  let applicantA;
  let applicantB;

  async function newUser(label, { role = 'customer', mode = 'customer' } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE, TRUE)`,
      [id, `own-${label}-${id}@example.invalid`, label, role, mode],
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

  // Direct seed: the queue reads rows, and the applicant join needs a user.
  async function seedAccessRequest({ applicantId = null, capability, status = 'submitted', submittedDaysAgo = 0 }) {
    const applicant = applicantId || (await newUser(`seed-${crypto.randomUUID()}`));
    const { rows } = await pool.query(
      `INSERT INTO access_requests (applicant_id, capability, subject_type, subject_key, status, policy_version, answers, submitted_at)
       VALUES ($1, $2, 'self', 'self', $3, 'triage-test-policy-1', '{}'::jsonb,
               NOW() - $4 * INTERVAL '1 day')
       RETURNING id`,
      [applicant, capability, status, submittedDaysAgo],
    );
    return String(rows[0].id);
  }

  async function seedProvisioning({ userId = null, kind, status = 'pending', createdDaysAgo = 0 }) {
    const owner = userId || (await newUser(`seed-${crypto.randomUUID()}`));
    const { rows } = await pool.query(
      `INSERT INTO signup_provisioning_requests (user_id, kind, intent, status, created_at)
       VALUES ($1, $2, $3, $4, NOW() - $5 * INTERVAL '1 day')
       RETURNING id`,
      [owner, kind, kind, status, createdDaysAgo],
    );
    return String(rows[0].id);
  }

  const as = (userId) => ({
    get: (url) => request(app).get(url).set('x-test-user', userId),
    post: (url, body = {}) => request(app).post(url).set('x-test-user', userId).send(body),
  });

  // The assignment notice (D-1037): one row per transfer, in-app, with a
  // non-empty title. Asserted from the table, not from a mail outbox.
  async function notificationsFor(userId, caseId) {
    const { rows } = await pool.query(
      `SELECT id, type, title, body, data FROM notifications
        WHERE user_id = $1 AND type = 'review_case_assigned' AND data ->> 'caseId' = $2 ORDER BY id`,
      [userId, String(caseId)],
    );
    return rows;
  }

  async function accessDetail(userId, id) {
    const res = await as(userId).get(`/api/admin/access-requests/${id}`);
    expect(res.status).toBe(200);
    return res.body;
  }

  async function decideAccess(userId, id, body) {
    return as(userId).post(`/api/admin/access-requests/${id}/decision`, body);
  }

  async function claimAccess(userId, id) {
    // The version comes from a super_admin read: a reviewer cannot even
    // GET their own application (self-review hides it), but the decide
    // path still has to answer 403 self_review_forbidden.
    const detail = await accessDetail(superAdmin, id);
    return decideAccess(userId, id, { decision: 'claim', expectedVersion: detail.request.version });
  }

  async function transferAccess(userId, id, toReviewerId, extra = {}) {
    const detail = await accessDetail(superAdmin, id);
    return as(userId).post(`/api/admin/access-requests/${id}/transfer`, {
      toReviewerId, expectedVersion: detail.request.version, ...extra,
    });
  }

  // Walk every page of a queue list: the shared test database can hold
  // more rows than one page, and the seeded rows are the newest (the
  // queue reads oldest first).
  async function listAll(userId, url) {
    const ids = [];
    let after = null;
    let total = null;
    for (let page = 0; page < 25; page += 1) {
      const res = await as(userId).get(`${url}${after ? `&after=${after}` : ''}`);
      expect(res.status).toBe(200);
      ids.push(...(res.body.requests || []).map((r) => r.id));
      if (total == null) total = res.body.total;
      if (!res.body.nextCursor) break;
      after = res.body.nextCursor;
    }
    return { ids, total };
  }

  beforeAll(async () => {
    pool = require('../db');
    const accessRoutes = require('../routes/progressiveAccess');
    const provRoutes = require('../routes/signupProvisioning');
    app = express();
    app.use(express.json());
    app.use('/api/admin/access-requests', accessRoutes.adminRouter);
    app.use('/api/admin/signup-provisioning-requests', provRoutes.adminRouter);
    superAdmin = await newUser('super', { role: 'super_admin', mode: 'customer' });
    reviewer = await newUser('reviewer', { role: 'admin' });
    reviewer2 = await newUser('reviewer2', { role: 'admin' });
    plainAdmin = await newUser('plain', { role: 'admin' });
    applicantA = await newUser('applicant-a');
    applicantB = await newUser('applicant-b');
    await grantAdminPerm(reviewer, 'review_access_requests', superAdmin);
    await grantAdminPerm(reviewer2, 'review_access_requests', superAdmin);
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  test('856: access claim sets the owner and moves the case to in_review; a second claim 409s, a self-claim 403s, a decided row 409s (D-1034)', async () => {
    // Fresh applicants per seed: access_requests carries a one-open-row
    // unique index per (applicant, capability).
    const id = await seedAccessRequest({ capability: 'helper.offer_services' });

    const claimed = await claimAccess(reviewer, id);
    expect(claimed.status).toBe(200);
    expect(claimed.body.request.status).toBe('in_review');
    expect(claimed.body.request.assignedReviewerId).toBe(reviewer);
    expect(claimed.body.request.assignedReviewerName).toBeTruthy();

    // One owner at a time: claiming an in_review case owned by someone
    // else is a 409, not a silent steal.
    const second = await claimAccess(reviewer2, id);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('invalid_transition');

    // Self-review is forbidden on claim as on every other decision.
    const ownId = await seedAccessRequest({ applicantId: reviewer, capability: 'helper.offer_services' });
    const selfClaim = await claimAccess(reviewer, ownId);
    expect(selfClaim.status).toBe(403);
    expect(selfClaim.body.code).toBe('self_review_forbidden');

    // A decided case has no claim transition left.
    const decidedId = await seedAccessRequest({ capability: 'helper.offer_services', status: 'approved' });
    const decidedClaim = await claimAccess(reviewer, decidedId);
    expect(decidedClaim.status).toBe(409);
    expect(decidedClaim.body.code).toBe('invalid_transition');

    // Claiming notifies nobody: the actor is the assignee.
    expect(await notificationsFor(reviewer, id)).toHaveLength(0);
  });

  test('856: provisioning claim sets the owner, re-claiming your own is idempotent, a second reviewer 409s already_claimed (D-1034)', async () => {
    const id = await seedProvisioning({ userId: applicantA, kind: 'device' });

    const claimed = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${id}/claim`, {});
    expect(claimed.status).toBe(200);
    expect(claimed.body.request.status).toBe('pending');
    expect(claimed.body.request.assignedReviewerId).toBe(reviewer);
    expect(claimed.body.request.canClaim).toBe(true);

    // Re-claiming your own case is an idempotent 200, not an error.
    const again = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${id}/claim`, {});
    expect(again.status).toBe(200);
    expect(again.body.request.assignedReviewerId).toBe(reviewer);

    const second = await as(reviewer2).post(`/api/admin/signup-provisioning-requests/${id}/claim`, {});
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('already_claimed');

    // Self-claim and decided-row claim are refused.
    const ownId = await seedProvisioning({ userId: reviewer, kind: 'device' });
    const selfClaim = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${ownId}/claim`, {});
    expect(selfClaim.status).toBe(403);
    expect(selfClaim.body.code).toBe('self_review_forbidden');
    const decidedId = await seedProvisioning({ userId: applicantB, kind: 'device', status: 'approved' });
    const decidedClaim = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${decidedId}/claim`, {});
    expect(decidedClaim.status).toBe(409);
    expect(decidedClaim.body.code).toBe('invalid_transition');

    // The slice-1 caveat, closed here: deciding your own provisioning
    // request is a self-review 403, not a silent approval.
    const ownDecide = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${ownId}/approve`, { note: 'ok' });
    expect(ownDecide.status).toBe(403);
    expect(ownDecide.body.code).toBe('self_review_forbidden');

    expect(await notificationsFor(reviewer, id)).toHaveLength(0);
  });

  test('857: access transfer moves ownership, writes history, notifies the new owner once, and a replay does not double-notify (D-1035, D-1037)', async () => {
    const transferApplicant = await newUser('transfer-applicant');
    const id = await seedAccessRequest({ applicantId: transferApplicant, capability: 'helper.offer_services' });
    expect((await claimAccess(reviewer, id)).status).toBe(200);

    // The detail flags and the picker agree: the owner may transfer, a
    // second reviewer may not, and the picker never offers the applicant
    // or the current owner.
    const ownerDetail = await accessDetail(reviewer, id);
    expect(ownerDetail.canTransfer).toBe(true);
    expect(ownerDetail.canEscalate).toBe(true);
    const otherDetail = await accessDetail(reviewer2, id);
    expect(otherDetail.canTransfer).toBe(false);
    const picker = await as(reviewer).get(`/api/admin/access-requests/${id}/reviewers`);
    expect(picker.status).toBe(200);
    const pickerIds = (picker.body.reviewers || []).map((r) => r.id);
    expect(pickerIds).toContain(reviewer2);
    expect(pickerIds).toContain(superAdmin);
    expect(pickerIds).not.toContain(reviewer);
    expect(pickerIds).not.toContain(transferApplicant);

    // The first transfer carries an Idempotency-Key so the replay below
    // exercises the same key.
    const key = crypto.randomUUID();
    const detail = await accessDetail(reviewer, id);
    const transferred = await request(app)
      .post(`/api/admin/access-requests/${id}/transfer`)
      .set('x-test-user', reviewer)
      .set('Idempotency-Key', key)
      .send({ toReviewerId: reviewer2, expectedVersion: detail.request.version, note: 'you take it' });
    expect(transferred.status).toBe(200);
    expect(transferred.body.request.assignedReviewerId).toBe(reviewer2);
    expect(transferred.body.request.status).toBe('in_review');
    expect(transferred.body.decisionId).toBeTruthy();

    const { rows: history } = await pool.query(
      `SELECT id FROM access_request_decisions WHERE request_id = $1 AND action = 'transfer'`,
      [id],
    );
    expect(history).toHaveLength(1);

    const notes = await notificationsFor(reviewer2, id);
    expect(notes).toHaveLength(1);
    expect(notes[0].type).toBe('review_case_assigned');
    expect(notes[0].title).toBeTruthy();
    expect(notes[0].title.length).toBeGreaterThan(0);

    // Replaying the same transfer with the same key returns the same
    // result and does not create a second notice.
    const replay = await request(app)
      .post(`/api/admin/access-requests/${id}/transfer`)
      .set('x-test-user', reviewer)
      .set('Idempotency-Key', key)
      .send({ toReviewerId: reviewer2, expectedVersion: detail.request.version, note: 'you take it' });
    expect(replay.status).toBe(200);
    expect(replay.body.request.assignedReviewerId).toBe(reviewer2);
    expect(await notificationsFor(reviewer2, id)).toHaveLength(1);

    // The old owner can no longer transfer; a super_admin still can.
    const stale = await transferAccess(reviewer, id, superAdmin);
    expect(stale.status).toBe(403);
    expect(stale.body.code).toBe('not_case_owner');
    const bySuper = await transferAccess(superAdmin, id, reviewer);
    expect(bySuper.status).toBe(200);
    expect(bySuper.body.request.assignedReviewerId).toBe(reviewer);
  });

  test('857: access transfer refuses an unclaimed case, the same owner, the applicant, and a reviewer without scope (D-1035)', async () => {
    const refusalApplicant = await newUser('refusal-applicant');
    const unclaimed = await seedAccessRequest({ applicantId: refusalApplicant, capability: 'helper.offer_services' });
    const noOwner = await transferAccess(reviewer, unclaimed, reviewer2);
    expect(noOwner.status).toBe(409);
    expect(noOwner.body.code).toBe('case_unassigned');

    expect((await claimAccess(reviewer, unclaimed)).status).toBe(200);
    const same = await transferAccess(reviewer, unclaimed, reviewer);
    expect(same.status).toBe(409);
    expect(same.body.code).toBe('already_assigned');
    const toApplicant = await transferAccess(reviewer, unclaimed, refusalApplicant);
    // The applicant is a customer, so the target check fires first: the
    // new owner must be an active reviewer.
    expect(toApplicant.status).toBe(400);
    expect(toApplicant.body.code).toBe('validation_failed');
    // The self-review 403 fires when the applicant is themselves a
    // reviewer: the target passes the active-reviewer check, then
    // canReview refuses the applicant.
    const adminApplicantId = await seedAccessRequest({ applicantId: reviewer2, capability: 'helper.offer_services' });
    expect((await claimAccess(reviewer, adminApplicantId)).status).toBe(200);
    const toAdminApplicant = await transferAccess(reviewer, adminApplicantId, reviewer2);
    expect(toAdminApplicant.status).toBe(403);
    expect(toAdminApplicant.body.code).toBe('self_review_forbidden');
    const noScope = await transferAccess(reviewer, unclaimed, plainAdmin);
    expect(noScope.status).toBe(403);
    expect(noScope.body.code).toBe('decision_not_permitted');
  });

  test('857: provisioning transfer moves ownership and notifies the new owner; the same guards apply (D-1035, D-1037)', async () => {
    // Fresh applicants: the open-row unique index allows one pending
    // request per (user, kind), and earlier tests left applicantA with a
    // pending device request.
    const provApplicant = await newUser('prov-applicant-857');
    const provApplicantB = await newUser('prov-applicant-857b');
    const id = await seedProvisioning({ userId: provApplicant, kind: 'device' });
    expect((await as(reviewer).post(`/api/admin/signup-provisioning-requests/${id}/claim`, {})).status).toBe(200);

    const picker = await as(reviewer).get(`/api/admin/signup-provisioning-requests/${id}/reviewers`);
    expect(picker.status).toBe(200);
    const pickerIds = (picker.body.reviewers || []).map((r) => r.id);
    expect(pickerIds).toContain(reviewer2);
    expect(pickerIds).toContain(superAdmin);
    expect(pickerIds).not.toContain(reviewer);
    expect(pickerIds).not.toContain(provApplicant);

    const transferred = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${id}/transfer`, { toReviewerId: reviewer2, note: 'you take it' });
    expect(transferred.status).toBe(200);
    expect(transferred.body.request.assignedReviewerId).toBe(reviewer2);
    expect(transferred.body.request.canTransfer).toBe(false);

    const notes = await notificationsFor(reviewer2, id);
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toBeTruthy();

    const stale = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${id}/transfer`, { toReviewerId: superAdmin });
    expect(stale.status).toBe(403);
    expect(stale.body.code).toBe('not_case_owner');

    // Unclaimed, same-owner, applicant, and no-scope targets are refused.
    const unclaimed = await seedProvisioning({ userId: provApplicantB, kind: 'device' });
    const noOwner = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${unclaimed}/transfer`, { toReviewerId: reviewer2 });
    expect(noOwner.status).toBe(409);
    expect(noOwner.body.code).toBe('case_unassigned');
    const same = await as(reviewer2).post(`/api/admin/signup-provisioning-requests/${id}/transfer`, { toReviewerId: reviewer2 });
    expect(same.status).toBe(409);
    expect(same.body.code).toBe('already_assigned');
    const toApplicant = await as(reviewer2).post(`/api/admin/signup-provisioning-requests/${id}/transfer`, { toReviewerId: provApplicant });
    expect(toApplicant.status).toBe(403);
    expect(toApplicant.body.code).toBe('self_review_forbidden');
    const noScope = await as(reviewer2).post(`/api/admin/signup-provisioning-requests/${id}/transfer`, { toReviewerId: plainAdmin });
    expect(noScope.status).toBe(403);
    expect(noScope.body.code).toBe('decision_not_permitted');
  });

  test('858: the unassigned queue filter splits mine, unassigned and all, with totals under the same filter (D-1036)', async () => {
    const ids = [];
    for (let i = 0; i < 3; i += 1) {
      ids.push(await seedAccessRequest({ capability: 'helper.offer_services' }));
    }
    const claimedId = ids[0];
    expect((await claimAccess(reviewer, claimedId)).status).toBe(200);
    // status=open: the claimed case is in_review, the other two are
    // submitted, and the split has to see all three.
    const base = '/api/admin/access-requests?status=open&capability=helper.offer_services&limit=100';

    const all = await listAll(reviewer, `${base}&assigned=all`);
    expect(all.ids).toEqual(expect.arrayContaining(ids));
    expect(all.total).toBeGreaterThanOrEqual(3);

    const mine = await listAll(reviewer, `${base}&assigned=mine`);
    expect(mine.ids).toContain(claimedId);
    expect(mine.ids).not.toContain(ids[1]);
    expect(mine.ids).not.toContain(ids[2]);
    expect(mine.total).toBeGreaterThanOrEqual(1);

    const unassigned = await listAll(reviewer, `${base}&assigned=unassigned`);
    expect(unassigned.ids).toContain(ids[1]);
    expect(unassigned.ids).toContain(ids[2]);
    expect(unassigned.ids).not.toContain(claimedId);
    expect(unassigned.total).toBeGreaterThanOrEqual(2);

    // The total is counted under the same filter: paging the mine list
    // does not change its total.
    const minePaged = await as(reviewer).get(`${base}&assigned=mine&limit=1`);
    expect(minePaged.status).toBe(200);
    expect(minePaged.body.total).toBe(mine.total);

    const bad = await as(reviewer).get(`${base}&assigned=someone`);
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('validation_failed');

    // Provisioning half: same split, same totals rule. Each seed gets
    // its own applicant: the open-row unique index allows one pending
    // request per (user, kind).
    const provIds = [];
    for (let i = 0; i < 3; i += 1) {
      provIds.push(await seedProvisioning({ kind: 'service_account' }));
    }
    expect((await as(reviewer).post(`/api/admin/signup-provisioning-requests/${provIds[0]}/claim`, {})).status).toBe(200);
    const provBase = '/api/admin/signup-provisioning-requests?status=pending&kind=service_account&limit=100';
    const provAll = await listAll(reviewer, `${provBase}&assigned=all`);
    expect(provAll.ids).toEqual(expect.arrayContaining(provIds));
    const provMine = await listAll(reviewer, `${provBase}&assigned=mine`);
    expect(provMine.ids).toContain(provIds[0]);
    expect(provMine.ids).not.toContain(provIds[1]);
    const provUn = await listAll(reviewer, `${provBase}&assigned=unassigned`);
    expect(provUn.ids).toContain(provIds[1]);
    expect(provUn.ids).toContain(provIds[2]);
    expect(provUn.ids).not.toContain(provIds[0]);
    const provMinePaged = await as(reviewer).get(`${provBase}&assigned=mine&limit=1`);
    expect(provMinePaged.body.total).toBe(provMine.total);
    const provBad = await as(reviewer).get(`${provBase}&assigned=someone`);
    expect(provBad.status).toBe(400);
    expect(provBad.body.code).toBe('validation_failed');
  });

  test('860: escalation needs a reason, releases the claim, and only the owner (or a super_admin, or anyone when unclaimed) may escalate (D-1038)', async () => {
    const id = await seedAccessRequest({ capability: 'helper.offer_services' });
    expect((await claimAccess(reviewer, id)).status).toBe(200);

    // An owned in_review case offers no claim to another reviewer.
    expect((await accessDetail(reviewer2, id)).canClaim).toBe(false);

    const noReason = await decideAccess(reviewer, id, { decision: 'escalate', expectedVersion: (await accessDetail(reviewer, id)).request.version, note: '   ' });
    expect(noReason.status).toBe(400);
    expect(noReason.body.code).toBe('validation_failed');

    const nonOwner = await decideAccess(reviewer2, id, { decision: 'escalate', expectedVersion: (await accessDetail(reviewer2, id)).request.version, note: 'needs a senior eye' });
    expect(nonOwner.status).toBe(403);
    expect(nonOwner.body.code).toBe('not_case_owner');

    const escalated = await decideAccess(reviewer, id, { decision: 'escalate', expectedVersion: (await accessDetail(reviewer, id)).request.version, note: 'needs a senior eye' });
    expect(escalated.status).toBe(200);
    expect(escalated.body.request.status).toBe('in_review');
    expect(escalated.body.request.assignedReviewerId).toBeNull();
    expect(escalated.body.request.escalationReason).toBe('needs a senior eye');
    expect(escalated.body.request.escalatedAt).toBeTruthy();

    // Escalation released the claim, so the case offers a claim again:
    // an escalated case sitting in_review with no owner is pick-up-able.
    expect((await accessDetail(reviewer2, id)).canClaim).toBe(true);

    // Escalation notifies nobody: the case returns to the pool with no
    // single recipient.
    expect(await notificationsFor(reviewer2, id)).toHaveLength(0);

    // Anyone may escalate an unclaimed case.
    const fresh = await seedAccessRequest({ capability: 'helper.offer_services' });
    const freshEsc = await decideAccess(reviewer2, fresh, { decision: 'escalate', expectedVersion: (await accessDetail(reviewer2, fresh)).request.version, note: 'out of my depth' });
    expect(freshEsc.status).toBe(200);
    expect(freshEsc.body.request.escalationReason).toBe('out of my depth');

    // Claiming an escalated case clears the flag: the escalation has
    // been picked up.
    const reclaimed = await claimAccess(reviewer2, id);
    expect(reclaimed.status).toBe(200);
    expect(reclaimed.body.request.assignedReviewerId).toBe(reviewer2);
    expect(reclaimed.body.request.escalationReason).toBeNull();
    expect(reclaimed.body.request.escalatedAt).toBeNull();
  });

  test('860: provisioning escalation needs a reason, releases the claim, and only the owner may escalate a claimed request (D-1038)', async () => {
    // Fresh applicant: earlier tests left applicantA with a pending
    // device request, and the open-row unique index allows one per
    // (user, kind).
    const id = await seedProvisioning({ kind: 'device' });
    expect((await as(reviewer).post(`/api/admin/signup-provisioning-requests/${id}/claim`, {})).status).toBe(200);

    const noReason = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${id}/escalate`, { reason: '' });
    expect(noReason.status).toBe(400);
    expect(noReason.body.code).toBe('validation_failed');
    const tooLong = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${id}/escalate`, { reason: 'x'.repeat(1001) });
    expect(tooLong.status).toBe(400);

    const nonOwner = await as(reviewer2).post(`/api/admin/signup-provisioning-requests/${id}/escalate`, { reason: 'needs a senior eye' });
    expect(nonOwner.status).toBe(403);
    expect(nonOwner.body.code).toBe('not_case_owner');

    const escalated = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${id}/escalate`, { reason: 'needs a senior eye' });
    expect(escalated.status).toBe(200);
    expect(escalated.body.request.status).toBe('pending');
    expect(escalated.body.request.assignedReviewerId).toBeNull();
    expect(escalated.body.request.escalationReason).toBe('needs a senior eye');
    expect(escalated.body.request.escalatedAt).toBeTruthy();
    expect(await notificationsFor(reviewer2, id)).toHaveLength(0);

    // Anyone may escalate an unclaimed request; claiming it clears the flag.
    const fresh = await seedProvisioning({ kind: 'device' });
    const freshEsc = await as(reviewer2).post(`/api/admin/signup-provisioning-requests/${fresh}/escalate`, { reason: 'out of my depth' });
    expect(freshEsc.status).toBe(200);
    const reclaimed = await as(reviewer2).post(`/api/admin/signup-provisioning-requests/${id}/claim`, {});
    expect(reclaimed.status).toBe(200);
    expect(reclaimed.body.request.assignedReviewerId).toBe(reviewer2);
    expect(reclaimed.body.request.escalationReason).toBeNull();
    expect(reclaimed.body.request.escalatedAt).toBeNull();
  });
});
