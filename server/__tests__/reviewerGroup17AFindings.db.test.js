'use strict';

/**
 * Group 17 slice A findings (2026-12-11 audit): G17-A1 claim reserves
 * the decision (both halves), G17-A2 provisioning decide notifies the
 * applicant, G17-A3 an information request stores/shows no public
 * reason, G17-A4 the template key reaches the applicant, G17-A5
 * provisioning mutations honor Idempotency-Key, G17-A6 the open queue
 * includes claimed work, G17-A15/A11 the applicant provisioning view
 * withholds internal notes and reviewer identity.
 *
 * Second batch (2026-12-11, slice S1): G17-A8 provisioning approve
 * refuses an inactive applicant, G17-A12 the provisioning queue 400s
 * an unknown status/kind, G17-A13 provisioning duplicate links walk
 * the whole chain, G17-B6/G19R2-B1 a claimed approved case routes
 * (handoff, manifest, issuance report, acknowledge) only through its
 * owner or a super admin.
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
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Group 17 A-findings DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  process.env.DATABASE_URL = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}
process.env.ACCESS_REQUESTS_ENABLED = 'true';
process.env.ACCESS_PROJECTION_ENABLED = 'true';
process.env.SIGNED_URL_SECRET = process.env.SIGNED_URL_SECRET || 'test-signed-url-secret';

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

ddescribe('Group 17 A-findings (real database, mounted routes)', () => {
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
      [id, `g17a-${label}-${id}@example.invalid`, label, role, mode],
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
    post: (url, body = {}, key = null) => {
      const req = request(app).post(url).set('x-test-user', userId);
      if (key) req.set('Idempotency-Key', key);
      return req.send(body);
    },
  });

  const helperAnswers = { serviceCategories: ['plumbing'], serviceArea: { country: 'US' } };

  async function seedAccessRequest({ applicantId = null, status = 'submitted', publicReasonCode = null } = {}) {
    const applicant = applicantId || (await newUser(`seed-${crypto.randomUUID()}`));
    const { rows } = await pool.query(
      `INSERT INTO access_requests (applicant_id, capability, subject_type, subject_key, status, policy_version, answers, submitted_at, public_reason_code)
       VALUES ($1, 'helper.offer_services', 'self', 'self', $2, 'helper-policy-1', $3::jsonb, NOW(), $4)
       RETURNING id, version`,
      [applicant, status, JSON.stringify(helperAnswers), publicReasonCode],
    );
    return { id: String(rows[0].id), version: rows[0].version, applicantId: applicant };
  }

  async function createProvisioning(applicant) {
    const created = await as(applicant).post('/api/me/signup-provisioning-requests', {
      kind: 'partner_application',
      intake: { useCase: 'Nightly sync', environment: 'production' },
    });
    expect(created.status).toBe(201);
    return created.body.request;
  }

  const callsOfType = (type) => mockSendNotification.mock.calls
    .map(([args]) => args)
    .filter((args) => args.type === type);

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
    superAdmin = await newUser('super', { role: 'super_admin' });
    reviewer = await newUser('reviewer', { role: 'admin' });
    reviewer2 = await newUser('reviewer2', { role: 'admin' });
    await grantAdminPerm(reviewer, 'review_access_requests', superAdmin);
    await grantAdminPerm(reviewer2, 'review_access_requests', superAdmin);
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  beforeEach(() => { mockSendNotification.mockClear(); });

  test('G17-A15/A11: the applicant provisioning view withholds internal notes and reviewer identity; the reviewer view and preview are truthful', async () => {
    const applicant = await newUser('a15-applicant');
    const req = await createProvisioning(applicant);
    await pool.query(
      `UPDATE signup_provisioning_requests
          SET assigned_reviewer_id = $2, assigned_at = NOW(),
              escalated_at = NOW(), escalation_reason = 'possible duplicate identity', escalated_by = $2,
              handoff_by = $2, handoff_note = 'internal handoff note',
              issued_by = $2, acknowledged_by = $2, acknowledgement_note = 'internal ack note',
              activation_verified_by = $2, activation_verification_note = 'internal verify note',
              decided_by = $2, decision_note = 'applicant-facing reason',
              approved_scope = $3::jsonb
        WHERE id = $1`,
      [req.id, reviewer, JSON.stringify({ environment: 'production', capabilities: ['Read orders'], note: 'granted scope' })],
    );

    const mine = await as(applicant).get('/api/me/signup-provisioning-requests');
    expect(mine.status).toBe(200);
    const view = mine.body.requests.find((r) => r.id === req.id);
    expect(view).toBeTruthy();
    for (const field of ['escalationReason', 'handoffNote', 'acknowledgementNote', 'activationVerifiedNote',
      'assignedReviewerId', 'assignedReviewerName', 'decidedBy', 'escalatedBy', 'handoffBy', 'issuedBy',
      'acknowledgedBy', 'activationVerifiedBy']) {
      expect(view[field]).toBeNull();
    }
    expect(JSON.stringify(view)).not.toContain('possible duplicate identity');
    expect(JSON.stringify(view)).not.toContain(reviewer);
    // The decision note and the granted scope manifest are the applicant's.
    expect(view.decisionNote).toBe('applicant-facing reason');
    expect(view.approvedScope.capabilities).toEqual(['Read orders']);

    // The disclosure preview is built from the applicant-shaped row.
    const preview = await as(superAdmin).get(`/api/admin/signup-provisioning-requests/${req.id}/disclosure-preview`);
    expect(preview.status).toBe(200);
    expect(preview.body.applicantView.escalationReason).toBeNull();
    expect(preview.body.applicantView.assignedReviewerId).toBeNull();
    expect(preview.body.withheld.reviewerIdentity).toBe(true);

    // The reviewer detail still carries the full row.
    const detail = await as(reviewer).get(`/api/admin/signup-provisioning-requests/${req.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.request.escalationReason).toBe('possible duplicate identity');
    expect(detail.body.request.assignedReviewerId).toBe(reviewer);
  });

  test('G17-A2: provisioning approve and decline notify the applicant once, decline carries the reason', async () => {
    const applicant = await newUser('a2-approve');
    const req = await createProvisioning(applicant);
    const key = `g17a2-approve-${crypto.randomUUID()}`;
    const decided = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${req.id}/approve`,
      { expectedVersion: req.version, note: 'Approved.' }, key,
    );
    expect(decided.status).toBe(200);
    const approved = callsOfType('provisioning_approved');
    expect(approved).toHaveLength(1);
    expect(approved[0].userId).toBe(applicant);
    expect(approved[0].idempotencyKey).toBe(`provisioning-decided:${req.id}:v${decided.body.request.version}`);

    // G17-A5: a retried decide replays and does not notify again.
    const replay = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${req.id}/approve`,
      { expectedVersion: req.version, note: 'Approved.' }, key,
    );
    expect(replay.status).toBe(200);
    expect(replay.body.request.version).toBe(decided.body.request.version);
    expect(callsOfType('provisioning_approved')).toHaveLength(1);

    const applicant2 = await newUser('a2-decline');
    const req2 = await createProvisioning(applicant2);
    const declined = await as(superAdmin).post(
      `/api/admin/signup-provisioning-requests/${req2.id}/decline`,
      { expectedVersion: req2.version, note: 'Not eligible yet.' },
    );
    expect(declined.status).toBe(200);
    const declinedCalls = callsOfType('provisioning_declined');
    expect(declinedCalls).toHaveLength(1);
    expect(declinedCalls[0].userId).toBe(applicant2);
    expect(declinedCalls[0].body).toContain('Not eligible yet.');
    expect(declinedCalls[0].data.params.reason).toBe('Not eligible yet.');
  });

  test('G17-A1 access: a claimed case can only be decided by its owner or a super admin; unclaimed stays pool-decidable', async () => {
    const seeded = await seedAccessRequest();
    const claimed = await as(reviewer).post(`/api/admin/access-requests/${seeded.id}/decision`,
      { decision: 'claim', expectedVersion: seeded.version });
    expect(claimed.status).toBe(200);
    const version = claimed.body.request.version;

    for (const body of [
      { decision: 'approve', expectedVersion: version, reasonCode: 'review_complete' },
      { decision: 'decline', expectedVersion: version, reasonCode: 'policy_not_met' },
      { decision: 'request_information', expectedVersion: version, informationRequest: 'More please.' },
    ]) {
      const res = await as(reviewer2).post(`/api/admin/access-requests/${seeded.id}/decision`, body);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('not_case_owner');
    }

    // The detail tells the non-owner the decide controls are not theirs.
    const detail = await as(reviewer2).get(`/api/admin/access-requests/${seeded.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.canDecide).toBe(false);
    const ownerDetail = await as(reviewer).get(`/api/admin/access-requests/${seeded.id}`);
    expect(ownerDetail.body.canDecide).toBe(true);

    // A super admin may decide a claimed case.
    const superDecided = await as(superAdmin).post(`/api/admin/access-requests/${seeded.id}/decision`,
      { decision: 'decline', expectedVersion: version, reasonCode: 'policy_not_met' });
    expect(superDecided.status).toBe(200);

    // Unclaimed: any in-scope reviewer may decide (pool flow).
    const poolCase = await seedAccessRequest();
    const poolDecided = await as(reviewer2).post(`/api/admin/access-requests/${poolCase.id}/decision`,
      { decision: 'decline', expectedVersion: poolCase.version, reasonCode: 'policy_not_met' });
    expect(poolDecided.status).toBe(200);
  });

  test('G17-A1 provisioning: a claimed case can only be decided by its owner or a super admin; unclaimed stays pool-decidable', async () => {
    const applicant = await newUser('a1-prov');
    const req = await createProvisioning(applicant);
    const claimed = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${req.id}/claim`, {});
    expect(claimed.status).toBe(200);
    expect(claimed.body.request.canDecide).toBe(true);

    const queue = await as(reviewer2).get('/api/admin/signup-provisioning-requests?status=pending&assigned=all&limit=100');
    const row = queue.body.requests.find((r) => r.id === req.id);
    expect(row.canDecide).toBe(false);

    const blocked = await as(reviewer2).post(`/api/admin/signup-provisioning-requests/${req.id}/approve`,
      { expectedVersion: claimed.body.request.version, note: 'Approved.' });
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('not_case_owner');

    const superDecided = await as(superAdmin).post(`/api/admin/signup-provisioning-requests/${req.id}/decline`,
      { expectedVersion: claimed.body.request.version, note: 'Declined by super.' });
    expect(superDecided.status).toBe(200);

    const applicant2 = await newUser('a1-prov-pool');
    const req2 = await createProvisioning(applicant2);
    const poolDecided = await as(reviewer2).post(`/api/admin/signup-provisioning-requests/${req2.id}/approve`,
      { expectedVersion: req2.version, note: 'Approved from pool.' });
    expect(poolDecided.status).toBe(200);
  });

  test('G17-A3/A4: an information request needs and stores no public reason, and the template key reaches the applicant', async () => {
    const seeded = await seedAccessRequest();
    const asked = await as(reviewer).post(`/api/admin/access-requests/${seeded.id}/decision`, {
      decision: 'request_information',
      expectedVersion: seeded.version,
      // Even a client that still sends the old default must not store it.
      reasonCode: 'review_complete',
      informationRequest: 'Please provide the missing document.',
      templateKey: 'missing_document',
    });
    expect(asked.status).toBe(200);
    expect(asked.body.request.status).toBe('needs_information');
    expect(asked.body.request.publicReasonCode).toBeNull();

    const { rows } = await pool.query(
      'SELECT public_reason_code FROM access_requests WHERE id = $1', [seeded.id],
    );
    expect(rows[0].public_reason_code).toBeNull();
    const { rows: historyRows } = await pool.query(
      `SELECT public_reason_code FROM access_request_decisions
        WHERE request_id = $1 AND action = 'request_information'`, [seeded.id],
    );
    expect(historyRows[0].public_reason_code).toBeNull();

    const mine = await as(seeded.applicantId).get(`/api/me/access-requests/${seeded.id}`);
    expect(mine.status).toBe(200);
    expect(mine.body.request.publicReasonCode).toBeNull();
    expect(mine.body.request.informationTemplateKey).toBe('missing_document');

    // A decline still requires its reason.
    const declineCase = await seedAccessRequest();
    const noReason = await as(reviewer).post(`/api/admin/access-requests/${declineCase.id}/decision`,
      { decision: 'decline', expectedVersion: declineCase.version });
    expect(noReason.status).toBe(400);
    expect(noReason.body.fields.reasonCode).toBe('required');
  });

  test('G17-A3 defensive read: a legacy needs_information row stored with review_complete never shows it', async () => {
    const seeded = await seedAccessRequest({ status: 'needs_information', publicReasonCode: 'review_complete' });
    const mine = await as(seeded.applicantId).get(`/api/me/access-requests/${seeded.id}`);
    expect(mine.status).toBe(200);
    expect(mine.body.request.publicReasonCode).toBeNull();

    const myApplications = require('../services/access/myApplications');
    const inbox = await myApplications.listMyApplications({ id: seeded.applicantId, email: '' });
    const item = (inbox.items || inbox).find((i) => String(i.sourceId) === seeded.id);
    expect(item).toBeTruthy();
    expect(item.publicReasonCode).toBeNull();
  });

  test('G17-A5: retried escalate and transfer replay instead of double-writing or failing', async () => {
    const applicant = await newUser('a5-escalate');
    const req = await createProvisioning(applicant);
    const escKey = `g17a5-esc-${crypto.randomUUID()}`;
    const first = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${req.id}/escalate`,
      { reason: 'Needs a senior check.' }, escKey);
    expect(first.status).toBe(200);
    const retry = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${req.id}/escalate`,
      { reason: 'Needs a senior check.' }, escKey);
    expect(retry.status).toBe(200);
    expect(retry.body.request.version).toBe(first.body.request.version);
    const { rows: escHistory } = await pool.query(
      `SELECT id FROM signup_provisioning_decisions WHERE request_id = $1 AND action = 'escalate'`, [req.id],
    );
    expect(escHistory).toHaveLength(1);

    // Same key, different payload: 422, never a silent second write.
    const reused = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${req.id}/escalate`,
      { reason: 'A different reason.' }, escKey);
    expect(reused.status).toBe(422);
    expect(reused.body.code).toBe('idempotency_key_reused');

    // Transfer replay: the retry succeeds with the stored response
    // instead of 403/409 against the new owner state.
    const applicant2 = await newUser('a5-transfer');
    const req2 = await createProvisioning(applicant2);
    const claimed = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${req2.id}/claim`, {});
    expect(claimed.status).toBe(200);
    const transferKey = `g17a5-transfer-${crypto.randomUUID()}`;
    const transferred = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${req2.id}/transfer`,
      { toReviewerId: reviewer2 }, transferKey);
    expect(transferred.status).toBe(200);
    const transferRetry = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${req2.id}/transfer`,
      { toReviewerId: reviewer2 }, transferKey);
    expect(transferRetry.status).toBe(200);
    expect(transferRetry.body.request.version).toBe(transferred.body.request.version);
    expect(transferRetry.body.request.assignedReviewerId).toBe(reviewer2);
    const { rows: transferHistory } = await pool.query(
      `SELECT id FROM signup_provisioning_decisions WHERE request_id = $1 AND action = 'transfer'`, [req2.id],
    );
    expect(transferHistory).toHaveLength(1);
    // The assignment notice fired once, not on the replay.
    expect(callsOfType('review_case_assigned')).toHaveLength(1);
  });

  test('G17-A6: the open queue includes claimed work, so Owner: Mine is not empty by construction', async () => {
    const seeded = await seedAccessRequest();
    const claimed = await as(reviewer).post(`/api/admin/access-requests/${seeded.id}/decision`,
      { decision: 'claim', expectedVersion: seeded.version });
    expect(claimed.status).toBe(200);
    expect(claimed.body.request.status).toBe('in_review');

    const openMine = await as(reviewer).get('/api/admin/access-requests?status=open&assigned=mine&limit=100');
    expect(openMine.status).toBe(200);
    expect(openMine.body.requests.map((r) => r.id)).toContain(seeded.id);

    const submittedMine = await as(reviewer).get('/api/admin/access-requests?status=submitted&assigned=mine&limit=100');
    expect(submittedMine.body.requests.map((r) => r.id)).not.toContain(seeded.id);
  });

  // Seed an approved provisioning row directly: the decide step is
  // covered elsewhere, and routing tests need a claimed approved case.
  async function seedApprovedProv({ assignedReviewerId = null, issuanceStatus = 'not_started', approvedScope = null, ownerAcked = false, activationVerified = false } = {}) {
    const applicant = await newUser(`s1-prov-${crypto.randomUUID()}`);
    const id = crypto.randomUUID();
    const { rows } = await pool.query(
      `INSERT INTO signup_provisioning_requests
         (id, user_id, kind, intent, status, decided_by, decided_at, version,
          assigned_reviewer_id, assigned_at, issuance_status, approved_scope,
          owner_acknowledged_at, activation_verified_at)
       VALUES ($1, $2, 'partner_application', 'join_partner', 'approved', $3, NOW(), 1,
          $4, CASE WHEN $4::uuid IS NULL THEN NULL ELSE NOW() END, $5, $6::jsonb,
          CASE WHEN $7 THEN NOW() ELSE NULL END, CASE WHEN $8 THEN NOW() ELSE NULL END)
       RETURNING id, version`,
      [id, applicant, superAdmin, assignedReviewerId, issuanceStatus,
        approvedScope ? JSON.stringify(approvedScope) : null, ownerAcked, activationVerified],
    );
    return { id: String(rows[0].id), version: rows[0].version, applicantId: applicant };
  }

  test('G17-A8: provisioning approve refuses an inactive applicant; decline still closes the case', async () => {
    const applicant = await newUser('a8-applicant');
    const req = await createProvisioning(applicant);
    await pool.query('UPDATE users SET is_active = FALSE WHERE id = $1', [applicant]);

    const approved = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${req.id}/approve`,
      { expectedVersion: req.version });
    expect(approved.status).toBe(409);
    expect(approved.body.code).toBe('applicant_inactive');

    const { rows } = await pool.query('SELECT status, version FROM signup_provisioning_requests WHERE id = $1', [req.id]);
    expect(rows[0].status).toBe('pending');
    expect(rows[0].version).toBe(req.version);

    const declined = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${req.id}/decline`,
      { expectedVersion: req.version, note: 'Account is not active.' });
    expect(declined.status).toBe(200);
    expect(declined.body.request.status).toBe('declined');
  });

  test('G17-A12: the provisioning queue 400s an unknown status or kind instead of silently defaulting', async () => {
    const badStatus = await as(reviewer).get('/api/admin/signup-provisioning-requests?status=bogus');
    expect(badStatus.status).toBe(400);
    expect(badStatus.body.code).toBe('validation_failed');
    expect(badStatus.body.fields.status).toBe('invalid');

    const badKind = await as(reviewer).get('/api/admin/signup-provisioning-requests?kind=bogus');
    expect(badKind.status).toBe(400);
    expect(badKind.body.code).toBe('validation_failed');
    expect(badKind.body.fields.kind).toBe('invalid');

    const ok = await as(reviewer).get('/api/admin/signup-provisioning-requests?status=approved&kind=partner_application&limit=5');
    expect(ok.status).toBe(200);
  });

  test('G17-A13: provisioning duplicate links walk the whole chain, not just the direct 2-cycle', async () => {
    const applicant = await newUser('a13-applicant');
    // One open request per user+kind (signup_provisioning_requests_open_idx),
    // so the chain mixes decided rows, as real duplicate chains do.
    const seedRow = async (status) => {
      const id = crypto.randomUUID();
      await pool.query(
        `INSERT INTO signup_provisioning_requests (id, user_id, kind, intent, status, version)
         VALUES ($1, $2, 'partner_application', 'join_partner', $3, 1)`,
        [id, applicant, status],
      );
      return id;
    };
    const a = await seedRow('pending');
    const b = await seedRow('declined');
    const c = await seedRow('declined');

    const linkAB = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${a}/link-duplicate`, { duplicateOfId: b });
    expect(linkAB.status).toBe(200);
    const linkBC = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${b}/link-duplicate`, { duplicateOfId: c });
    expect(linkBC.status).toBe(200);

    // C -> A would close A -> B -> C -> A: no original remains.
    const linkCA = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${c}/link-duplicate`, { duplicateOfId: a });
    expect(linkCA.status).toBe(409);
    expect(linkCA.body.code).toBe('duplicate_cycle');

    // Re-linking the same pair stays idempotent.
    const relink = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${a}/link-duplicate`, { duplicateOfId: b });
    expect(relink.status).toBe(200);
    expect(relink.body.request.duplicateOfId).toBe(b);
  });

  test('G17-B6/G19R2-B1: a claimed approved case routes only through its owner or a super admin', async () => {
    const manifest = { environment: 'production', capabilities: ['Read orders'], note: 'Read-only scope.' };
    const claimed = await seedApprovedProv({ assignedReviewerId: reviewer });

    // The render hints agree with the gate: non-owner sees no controls.
    const queueAsOther = await as(reviewer2).get('/api/admin/signup-provisioning-requests?status=approved&limit=100');
    const rowAsOther = queueAsOther.body.requests.find((r) => r.id === claimed.id);
    expect(rowAsOther.canHandoff).toBe(false);
    expect(rowAsOther.canSetManifest).toBe(false);
    const queueAsOwner = await as(reviewer).get('/api/admin/signup-provisioning-requests?status=approved&limit=100');
    const rowAsOwner = queueAsOwner.body.requests.find((r) => r.id === claimed.id);
    expect(rowAsOwner.canHandoff).toBe(true);
    expect(rowAsOwner.canSetManifest).toBe(true);

    // Manifest and handoff refuse the non-owner, before any state moves.
    const manifestByOther = await as(reviewer2).post(`/api/admin/signup-provisioning-requests/${claimed.id}/manifest`,
      { manifest, expectedVersion: claimed.version });
    expect(manifestByOther.status).toBe(403);
    expect(manifestByOther.body.code).toBe('not_case_owner');

    const handoffByOther = await as(reviewer2).post(`/api/admin/signup-provisioning-requests/${claimed.id}/handoff`,
      { expectedVersion: claimed.version, manifest });
    expect(handoffByOther.status).toBe(403);
    expect(handoffByOther.body.code).toBe('not_case_owner');

    // The owner hands off; issuance reporting is then owner-only too.
    const handoff = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${claimed.id}/handoff`,
      { expectedVersion: claimed.version, manifest });
    expect(handoff.status).toBe(200);
    const afterHandoff = handoff.body.request.version;

    const reportByOther = await as(reviewer2).post(`/api/admin/signup-provisioning-requests/${claimed.id}/issuance`,
      { outcome: 'issued', reference: 'cred-1', expectedVersion: afterHandoff });
    expect(reportByOther.status).toBe(403);
    expect(reportByOther.body.code).toBe('not_case_owner');

    const report = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${claimed.id}/issuance`,
      { outcome: 'issued', reference: 'cred-1', expectedVersion: afterHandoff });
    expect(report.status).toBe(200);

    // Acknowledge: seed the applicant-side steps, then the non-owner
    // still cannot close the case; a super admin can.
    await pool.query(
      `UPDATE signup_provisioning_requests
          SET owner_acknowledged_at = NOW(), activation_verified_at = NOW()
        WHERE id = $1`,
      [claimed.id],
    );
    const ackByOther = await as(reviewer2).post(`/api/admin/signup-provisioning-requests/${claimed.id}/acknowledge`,
      { expectedVersion: report.body.request.version });
    expect(ackByOther.status).toBe(403);
    expect(ackByOther.body.code).toBe('not_case_owner');

    const ackBySuper = await as(superAdmin).post(`/api/admin/signup-provisioning-requests/${claimed.id}/acknowledge`,
      { expectedVersion: report.body.request.version });
    expect(ackBySuper.status).toBe(200);
    expect(ackBySuper.body.request.acknowledgedAt).toBeTruthy();
  });

  test('G17-B6: an unclaimed approved case stays routable by any in-scope reviewer', async () => {
    const unclaimed = await seedApprovedProv({});
    const handoff = await as(reviewer2).post(`/api/admin/signup-provisioning-requests/${unclaimed.id}/handoff`,
      { expectedVersion: unclaimed.version, manifest: { environment: 'test', capabilities: ['Read orders'] } });
    expect(handoff.status).toBe(200);
    expect(handoff.body.request.issuanceStatus).toBe('pending');
  });
});
