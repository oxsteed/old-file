'use strict';

/**
 * Group 17 slice 5 (Decide cases, items 871-875; D-1049..D-1053).
 *
 * Verify-first evidence for deciding cases at /admin/access-requests and
 * /admin/signup-provisioning-requests: the approval confirmation (the
 * confirm call decides, and its idempotency key replays instead of
 * double-deciding), the decline reason (a decline carries a reason the
 * applicant can read; a provisioning decline without a note is a 400),
 * decision conflict recovery (a stale expectedVersion 409s with the
 * current row, and deciding against the fresh version succeeds), the
 * immutable provisioning decision history (every mutation writes one
 * history row in the same transaction; the table is append-only; the
 * timeline derives from it), and the applicant decision receipt on both
 * halves (owner-only, 404 until decided).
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
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Reviewer decide-cases DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  process.env['DATABASE_URL'] = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}
process.env.ACCESS_REQUESTS_ENABLED = 'true';
process.env.ACCESS_PROJECTION_ENABLED = 'true';
process.env.SIGNED_URL_SECRET = 'test-only-decide-cases-secret';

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

ddescribe('reviewer decide cases (real database, mounted routes)', () => {
  let pool;
  let app;
  let superAdmin;
  let reviewer;
  let reviewer2;
  let applicantA;

  async function newUser(label, { role = 'customer', mode = 'customer' } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE, TRUE)`,
      [id, `decide-${label}-${id}@example.invalid`, label, role, mode],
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

  async function seedAccessRequest({ applicantId = null, capability, status = 'submitted', answers = {}, policyVersion = 'helper-policy-1', submittedDaysAgo = 0 }) {
    const applicant = applicantId || (await newUser(`seed-${crypto.randomUUID()}`));
    const submittedAt = ['submitted', 'in_review', 'needs_information'].includes(status)
      ? new Date(Date.now() - submittedDaysAgo * 86400000).toISOString()
      : null;
    const { rows } = await pool.query(
      `INSERT INTO access_requests (applicant_id, capability, subject_type, subject_key, status, policy_version, answers, submitted_at)
       VALUES ($1, $2, 'self', 'self', $3, $4, $5::jsonb, $6)
       RETURNING id`,
      [applicant, capability, status, policyVersion, JSON.stringify(answers), submittedAt],
    );
    return { id: String(rows[0].id), applicantId: applicant };
  }

  const as = (userId) => ({
    get: (url) => request(app).get(url).set('x-test-user', userId),
    post: (url, body = {}) => request(app).post(url).set('x-test-user', userId).send(body),
  });

  async function accessDetail(userId, id) {
    const res = await as(userId).get(`/api/admin/access-requests/${id}`);
    expect(res.status).toBe(200);
    return res.body;
  }

  async function decideAccess(userId, id, body, key = null) {
    const req = request(app).post(`/api/admin/access-requests/${id}/decision`).set('x-test-user', userId);
    if (key) req.set('Idempotency-Key', key);
    return req.send(body);
  }

  async function claimAccess(userId, id) {
    const detail = await accessDetail(superAdmin, id);
    return decideAccess(userId, id, { decision: 'claim', expectedVersion: detail.request.version });
  }

  async function provDetail(userId, id) {
    const res = await as(userId).get(`/api/admin/signup-provisioning-requests/${id}`);
    expect(res.status).toBe(200);
    return res.body;
  }

  async function provHistory(id) {
    const { rows } = await pool.query(
      `SELECT id, action, from_status, to_status, request_version, actor_type, decision_note
         FROM signup_provisioning_decisions WHERE request_id = $1 ORDER BY request_version`,
      [id],
    );
    return rows;
  }

  const helperAnswers = { serviceCategories: ['plumbing'], serviceArea: { country: 'US' } };

  beforeAll(async () => {
    pool = require('../db');
    const accessRoutes = require('../routes/progressiveAccess');
    const provRoutes = require('../routes/signupProvisioning');
    app = express();
    app.use(express.json());
    app.use('/api/me', accessRoutes.meRouter);
    app.use('/api/me', provRoutes.meRouter);
    app.use('/api/admin/access-requests', accessRoutes.adminRouter);
    app.use('/api/admin/signup-provisioning-requests', provRoutes.adminRouter);
    superAdmin = await newUser('super', { role: 'super_admin', mode: 'customer' });
    reviewer = await newUser('reviewer', { role: 'admin' });
    reviewer2 = await newUser('reviewer2', { role: 'admin' });
    applicantA = await newUser('applicant-a');
    await grantAdminPerm(reviewer, 'review_access_requests', superAdmin);
    await grantAdminPerm(reviewer2, 'review_access_requests', superAdmin);
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  test('871: the confirm call decides the approval, records the reason and policy version, creates the grant, and replays on the same idempotency key instead of double-deciding (D-1049)', async () => {
    const seeded = await seedAccessRequest({ capability: 'helper.offer_services', answers: helperAnswers });
    const claimed = await claimAccess(reviewer, seeded.id);
    expect(claimed.status).toBe(200);
    expect(claimed.body.request.status).toBe('in_review');

    const key = crypto.randomUUID();
    const approved = await decideAccess(reviewer, seeded.id, {
      decision: 'approve', expectedVersion: claimed.body.request.version, reasonCode: 'review_complete',
    }, key);
    expect(approved.status).toBe(200);
    expect(approved.body.request.status).toBe('approved');
    expect(approved.body.request.publicReasonCode).toBe('review_complete');
    expect(approved.body.grantId).toBeTruthy();

    // The decision is in the immutable history with the reason and the
    // policy version as submitted, and the grant exists for it.
    const { rows } = await pool.query(
      `SELECT d.id, d.action, d.public_reason_code, d.policy_version, g.id AS grant_id
         FROM access_request_decisions d
         LEFT JOIN access_grants g ON g.source_decision_id = d.id
        WHERE d.request_id = $1 AND d.action = 'approve'`,
      [seeded.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].public_reason_code).toBe('review_complete');
    expect(rows[0].policy_version).toBe('helper-policy-1');
    expect(rows[0].grant_id).toBeTruthy();
    expect(approved.body.grantId).toBe(String(rows[0].grant_id));

    // Replaying the confirm with the same key and the now-stale version
    // returns the same decision, not a 409 and not a second grant.
    const replay = await decideAccess(reviewer, seeded.id, {
      decision: 'approve', expectedVersion: claimed.body.request.version, reasonCode: 'review_complete',
    }, key);
    expect(replay.status).toBe(200);
    expect(replay.headers['idempotent-replay']).toBe('true');
    expect(replay.body.request.version).toBe(approved.body.request.version);
    const { rows: grants } = await pool.query(
      'SELECT id FROM access_grants WHERE source_request_id = $1', [seeded.id],
    );
    expect(grants).toHaveLength(1);
  });

  test('872: a decline carries a reason the applicant can read; a provisioning decline without a note is a 400, with a note it decides (D-1050)', async () => {
    const seeded = await seedAccessRequest({ capability: 'helper.offer_services', answers: helperAnswers });
    await claimAccess(reviewer, seeded.id);
    const detail = await accessDetail(superAdmin, seeded.id);
    const declined = await decideAccess(reviewer, seeded.id, {
      decision: 'decline', expectedVersion: detail.request.version, reasonCode: 'policy_not_met',
    });
    expect(declined.status).toBe(200);
    expect(declined.body.request.status).toBe('declined');
    expect(declined.body.request.publicReasonCode).toBe('policy_not_met');
    const { rows } = await pool.query(
      "SELECT public_reason_code FROM access_request_decisions WHERE request_id = $1 AND action = 'decline'",
      [seeded.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].public_reason_code).toBe('policy_not_met');

    // Provisioning: the decision note IS the reason, so declining
    // without one is refused server-side, not a silent decline.
    const applicant = await newUser('prov-decline-applicant');
    const created = await as(applicant).post('/api/me/signup-provisioning-requests', { kind: 'partner_application' });
    expect(created.status).toBe(201);
    const provId = created.body.request.id;
    const version = created.body.request.version;
    const noNote = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${provId}/decline`, { expectedVersion: version });
    expect(noNote.status).toBe(400);
    expect(noNote.body.code).toBe('validation_failed');
    expect(noNote.body.fields).toMatchObject({ note: 'required' });
    const blankNote = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${provId}/decline`, { expectedVersion: version, note: '   ' });
    expect(blankNote.status).toBe(400);
    const declinedProv = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${provId}/decline`, {
      expectedVersion: version, note: 'Partner applications need a referral.',
    });
    expect(declinedProv.status).toBe(200);
    expect(declinedProv.body.request.status).toBe('declined');
    expect(declinedProv.body.request.decisionNote).toBe('Partner applications need a referral.');
  });

  test('873: a stale expectedVersion 409s with the current row on both halves, and deciding against the fresh version succeeds (D-1051)', async () => {
    // Access half: claim bumps the version; the pre-claim version is stale.
    const seeded = await seedAccessRequest({ capability: 'helper.offer_services', answers: helperAnswers });
    const before = await accessDetail(superAdmin, seeded.id);
    const claimed = await claimAccess(reviewer, seeded.id);
    expect(claimed.status).toBe(200);
    const stale = await decideAccess(reviewer, seeded.id, {
      decision: 'approve', expectedVersion: before.request.version, reasonCode: 'review_complete',
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('request_version_conflict');
    expect(stale.body.current).toMatchObject({
      id: seeded.id, status: 'in_review', version: claimed.body.request.version,
    });
    const fresh = await decideAccess(reviewer, seeded.id, {
      decision: 'approve', expectedVersion: claimed.body.request.version, reasonCode: 'review_complete',
    });
    expect(fresh.status).toBe(200);
    expect(fresh.body.request.status).toBe('approved');

    // Provisioning half: claim bumps the version; the create version is stale.
    const applicant = await newUser('prov-conflict-applicant');
    const created = await as(applicant).post('/api/me/signup-provisioning-requests', { kind: 'partner_application' });
    expect(created.status).toBe(201);
    const provId = created.body.request.id;
    expect(created.body.request.version).toBe(1);
    const claimedProv = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${provId}/claim`, {});
    expect(claimedProv.status).toBe(200);
    expect(claimedProv.body.request.version).toBe(2);
    const staleProv = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${provId}/approve`, {
      expectedVersion: 1, note: 'Looks good.',
    });
    expect(staleProv.status).toBe(409);
    expect(staleProv.body.code).toBe('request_version_conflict');
    expect(staleProv.body.current).toMatchObject({ id: provId, status: 'pending', version: 2 });
    const freshProv = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${provId}/approve`, {
      expectedVersion: 2, note: 'Looks good.',
    });
    expect(freshProv.status).toBe(200);
    expect(freshProv.body.request.status).toBe('approved');
    expect(freshProv.body.request.version).toBe(3);

    // A decide with no expectedVersion at all is a 400, never a guess.
    const applicant2 = await newUser('prov-no-version-applicant');
    const created2 = await as(applicant2).post('/api/me/signup-provisioning-requests', { kind: 'partner_application' });
    expect(created2.status).toBe(201);
    const missing = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${created2.body.request.id}/approve`, { note: 'x' });
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe('validation_failed');
  });

  test('874: every provisioning mutation writes one history row in the same transaction, the version bumps each time, the timeline keeps the earlier assignment after an escalate, and the table is append-only (D-1052)', async () => {
    const applicant = await newUser('prov-history-applicant');
    const created = await as(applicant).post('/api/me/signup-provisioning-requests', { kind: 'partner_application', note: 'Please let us in.' });
    expect(created.status).toBe(201);
    const provId = created.body.request.id;
    expect(created.body.request.version).toBe(1);
    let history = await provHistory(provId);
    expect(history).toEqual([
      expect.objectContaining({ action: 'create', from_status: null, to_status: 'pending', request_version: 1, actor_type: 'applicant' }),
    ]);

    const claimed = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${provId}/claim`, {});
    expect(claimed.status).toBe(200);
    expect(claimed.body.request.version).toBe(2);
    history = await provHistory(provId);
    expect(history.map((h) => h.action)).toEqual(['create', 'claim']);

    // The transfer notifies the new owner server-side; it is the one
    // slow step in this suite (the shared notification leg).
    const transferred = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${provId}/transfer`, {
      toReviewerId: reviewer2, note: 'You know this partner.',
    });
    expect(transferred.status).toBe(200);
    expect(transferred.body.request.version).toBe(3);
    expect(transferred.body.request.assignedReviewerId).toBe(reviewer2);
    history = await provHistory(provId);
    expect(history.map((h) => h.action)).toEqual(['create', 'claim', 'transfer']);
    expect(history[2].decision_note).toBe('You know this partner.');

    const escalated = await as(reviewer2).post(`/api/admin/signup-provisioning-requests/${provId}/escalate`, {
      reason: 'Needs a second look.',
    });
    expect(escalated.status).toBe(200);
    expect(escalated.body.request.version).toBe(4);
    expect(escalated.body.request.assignedReviewerId).toBeNull();
    history = await provHistory(provId);
    expect(history.map((h) => h.action)).toEqual(['create', 'claim', 'transfer', 'escalate']);
    expect(history[3].decision_note).toBe('Needs a second look.');

    // The timeline derives from the history, so the earlier assignment
    // survives the escalate that cleared the row columns. History
    // actions map onto the timeline kinds the row-column derivation
    // already used (claim reads as 'assigned', escalate as 'escalated').
    const detail = await provDetail(superAdmin, provId);
    const kinds = (detail.timeline || []).map((e) => e.kind);
    expect(kinds).toEqual(['created', 'assigned', 'transfer', 'escalated']);
    const claimEntry = detail.timeline.find((e) => e.kind === 'assigned');
    expect(claimEntry.actorId).toBe(reviewer);

    const approved = await as(superAdmin).post(`/api/admin/signup-provisioning-requests/${provId}/approve`, {
      expectedVersion: 4, note: 'Approved after review.',
    });
    expect(approved.status).toBe(200);
    expect(approved.body.request.version).toBe(5);
    history = await provHistory(provId);
    expect(history.map((h) => [h.action, h.request_version])).toEqual([
      ['create', 1], ['claim', 2], ['transfer', 3], ['escalate', 4], ['approve', 5],
    ]);
    expect(history[4].decision_note).toBe('Approved after review.');
    const detail2 = await provDetail(superAdmin, provId);
    expect(detail2.timeline.map((e) => e.kind)).toEqual(['created', 'assigned', 'transfer', 'escalated', 'approved']);

    // Append-only: an UPDATE or a DELETE on the history table raises.
    const { rows: ids } = await pool.query(
      'SELECT id FROM signup_provisioning_decisions WHERE request_id = $1 ORDER BY request_version LIMIT 1', [provId],
    );
    await expect(pool.query(
      'UPDATE signup_provisioning_decisions SET decision_note = $2 WHERE id = $1', [ids[0].id, 'tampered'],
    )).rejects.toThrow('append-only');
    await expect(pool.query(
      'DELETE FROM signup_provisioning_decisions WHERE id = $1', [ids[0].id],
    )).rejects.toThrow('append-only');
  });

  test('875: the applicant receipt quotes the immutable decision on both halves, and is a 404 until decided or for anyone else (D-1053)', async () => {
    // Access half: approve, then the receipt quotes the decision id,
    // the reason code, the policy version and the grant.
    const seeded = await seedAccessRequest({ applicantId: applicantA, capability: 'helper.offer_services', answers: helperAnswers });
    const pendingReceipt = await as(applicantA).get(`/api/me/access-requests/${seeded.id}/receipt`);
    expect(pendingReceipt.status).toBe(404);
    await claimAccess(reviewer, seeded.id);
    const detail = await accessDetail(superAdmin, seeded.id);
    const approved = await decideAccess(reviewer, seeded.id, {
      decision: 'approve', expectedVersion: detail.request.version, reasonCode: 'review_complete',
    });
    expect(approved.status).toBe(200);
    const receipt = await as(applicantA).get(`/api/me/access-requests/${seeded.id}/receipt`);
    expect(receipt.status).toBe(200);
    const { rows: decisionRows } = await pool.query(
      "SELECT id FROM access_request_decisions WHERE request_id = $1 AND action = 'approve'", [seeded.id],
    );
    expect(decisionRows).toHaveLength(1);
    expect(receipt.body.receipt).toMatchObject({
      reference: String(decisionRows[0].id),
      decision: 'approved',
      capability: 'helper.offer_services',
      reason: 'review_complete',
      policyVersion: 'helper-policy-1',
    });
    expect(receipt.body.receipt.decidedAt).toBeTruthy();
    expect(receipt.body.receipt.grantId).toBeTruthy();
    // The deciding reviewer is never named to the applicant.
    expect(JSON.stringify(receipt.body)).not.toContain(reviewer);
    const stranger = await as(await newUser('receipt-stranger')).get(`/api/me/access-requests/${seeded.id}/receipt`);
    expect(stranger.status).toBe(404);
    const unknown = await as(applicantA).get('/api/me/access-requests/999999999/receipt');
    expect(unknown.status).toBe(404);

    // Provisioning half: approve with a note, then the receipt quotes
    // the note as the reason and no grant.
    const applicant = await newUser('prov-receipt-applicant');
    const created = await as(applicant).post('/api/me/signup-provisioning-requests', { kind: 'partner_application' });
    expect(created.status).toBe(201);
    const provId = created.body.request.id;
    const pendingProv = await as(applicant).get(`/api/me/signup-provisioning-requests/${provId}/receipt`);
    expect(pendingProv.status).toBe(404);
    const approvedProv = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${provId}/approve`, {
      expectedVersion: created.body.request.version, note: 'Welcome aboard.',
    });
    expect(approvedProv.status).toBe(200);
    const provReceipt = await as(applicant).get(`/api/me/signup-provisioning-requests/${provId}/receipt`);
    expect(provReceipt.status).toBe(200);
    expect(provReceipt.body.receipt.decision).toBe('approved');
    expect(provReceipt.body.receipt.kind).toBe('partner_application');
    expect(provReceipt.body.receipt.reason).toBe('Welcome aboard.');
    expect(provReceipt.body.receipt.decidedAt).toBeTruthy();
    expect(provReceipt.body.receipt.grantId).toBeNull();
    expect(provReceipt.body.receipt.policyVersion).toBeNull();
    const history = await provHistory(provId);
    expect(provReceipt.body.receipt.reference).toBe(String(history.find((h) => h.action === 'approve').id));
    expect(JSON.stringify(provReceipt.body)).not.toContain(reviewer);
    const strangerProv = await as(await newUser('prov-receipt-stranger')).get(`/api/me/signup-provisioning-requests/${provId}/receipt`);
    expect(strangerProv.status).toBe(404);
  });

  test('G17-B19: re-approving a holder whose grant carries a past expires_at clears it and the resolver allows again', async () => {
    const applicant = await newUser(`reapprove-${crypto.randomUUID()}`);
    const { rows: seededGrant } = await pool.query(
      `INSERT INTO access_grants
         (user_id, capability, subject_type, subject_key, status, provenance, granted_by,
          granted_at, expires_at, status_changed_at, status_changed_by, status_reason_code, version)
       VALUES ($1, 'helper.offer_services', 'self', 'self', 'expired', 'request', $2,
               NOW() - INTERVAL '90 days', NOW() - INTERVAL '1 day', NOW(), $2, 'review_complete', 4)
       RETURNING id`,
      [applicant, superAdmin],
    );
    const grantId = String(seededGrant[0].id);
    const resolver = require('../services/access/resolver');
    expect(resolver.grantIsEffective({ status: 'active', expires_at: new Date(Date.now() - 86400000) }, Date.now())).toBe(false);

    const seeded = await seedAccessRequest({ applicantId: applicant, capability: 'helper.offer_services', answers: helperAnswers });
    const claimed = await claimAccess(reviewer, seeded.id);
    expect(claimed.status).toBe(200);
    const approved = await decideAccess(reviewer, seeded.id, {
      decision: 'approve', expectedVersion: claimed.body.request.version, reasonCode: 'review_complete',
    });
    expect(approved.status).toBe(200);
    expect(approved.body.grantId).toBe(grantId);
    const { rows } = await pool.query(
      'SELECT status, expires_at FROM access_grants WHERE id = $1', [grantId],
    );
    expect(rows[0].status).toBe('active');
    expect(rows[0].expires_at).toBeNull();
    expect(resolver.grantIsEffective(rows[0], Date.now())).toBe(true);
  });
});
