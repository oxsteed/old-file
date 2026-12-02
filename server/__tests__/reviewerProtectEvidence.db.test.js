'use strict';

/**
 * Group 17 slice 6 (Protect evidence, items 876-880; D-1054..D-1058).
 *
 * Verify-first evidence for protecting evidence at
 * /admin/access-requests and /admin/signup-provisioning-requests: the
 * public reason editor (a decided case's reason can be corrected, the
 * correction is in the immutable history, the version bumps, the
 * applicant is re-notified, and the receipt quotes the corrected
 * reason), the private note editor (one reviewer-only note per case,
 * never visible to the applicant, blank clears it), the restricted
 * evidence view (a restricted file downloads only for the assigned
 * reviewer and super_admins), the disclosure preview (exactly what the
 * applicant will see, built from the same view and receipt, plus the
 * withheld list), and the retention summary (policy plus live counts).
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
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Reviewer protect-evidence DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  process.env.DATABASE_URL = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}
process.env.ACCESS_REQUESTS_ENABLED = 'true';
process.env.ACCESS_PROJECTION_ENABLED = 'true';
process.env.SIGNED_URL_SECRET = 'test-signed-url-secret-for-review-evidence';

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

ddescribe('reviewer protect evidence (real database, mounted routes)', () => {
  let pool;
  let app;
  let superAdmin;
  let reviewer;
  let reviewer2;
  let reviewerNoScope;

  async function newUser(label, { role = 'customer', mode = 'customer' } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE, TRUE)`,
      [id, `protect-${label}-${id}@example.invalid`, label, role, mode],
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

  async function seedAccessRequest({ applicantId = null, capability, status = 'submitted', answers = {}, policyVersion = 'helper-policy-1' }) {
    const applicant = applicantId || (await newUser(`seed-${crypto.randomUUID()}`));
    const { rows } = await pool.query(
      `INSERT INTO access_requests (applicant_id, capability, subject_type, subject_key, status, policy_version, answers, submitted_at)
       VALUES ($1, $2, 'self', 'self', $3, $4, $5::jsonb, NOW())
       RETURNING id`,
      [applicant, capability, status, policyVersion, JSON.stringify(answers)],
    );
    return { id: String(rows[0].id), applicantId: applicant };
  }

  async function seedAttachment(requestId, applicantId) {
    const { rows } = await pool.query(
      `INSERT INTO access_request_attachments (request_id, file_name, mime_type, size_bytes, storage_key, uploaded_by)
       VALUES ($1, 'identity.pdf', 'application/pdf', 2048, 'access-requests/test/identity.pdf', $2)
       RETURNING id`,
      [requestId, applicantId],
    );
    return String(rows[0].id);
  }

  const as = (userId) => ({
    get: (url) => request(app).get(url).set('x-test-user', userId),
    post: (url, body = {}) => request(app).post(url).set('x-test-user', userId).send(body),
    put: (url, body = {}) => request(app).put(url).set('x-test-user', userId).send(body),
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

  async function approveAccess(userId, applicantId, reasonCode = 'review_complete') {
    const seeded = await seedAccessRequest({ applicantId, capability: 'helper.offer_services', answers: { serviceCategories: ['plumbing'], serviceArea: { country: 'US' } } });
    const claimed = await decideAccess(userId, seeded.id, { decision: 'claim', expectedVersion: 1 });
    expect(claimed.status).toBe(200);
    const approved = await decideAccess(userId, seeded.id, {
      decision: 'approve', expectedVersion: claimed.body.request.version, reasonCode,
    });
    expect(approved.status).toBe(200);
    expect(approved.body.request.status).toBe('approved');
    return { ...seeded, version: approved.body.request.version };
  }

  async function provDetail(userId, id) {
    const res = await as(userId).get(`/api/admin/signup-provisioning-requests/${id}`);
    expect(res.status).toBe(200);
    return res.body;
  }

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
    reviewerNoScope = await newUser('reviewer-noscope', { role: 'admin' });
    await grantAdminPerm(reviewer, 'review_access_requests', superAdmin);
    await grantAdminPerm(reviewer2, 'review_access_requests', superAdmin);
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  test('876: the public reason on a decided case can be corrected, the correction is in the immutable history, the version bumps, the applicant is re-notified, and the receipt quotes the corrected reason (D-1054)', async () => {
    const applicant = await newUser('reason-applicant');
    const decided = await approveAccess(reviewer, applicant, 'review_complete');

    // An unknown code and a stale version are refused before anything
    // is written; an open case has no reason to correct.
    const badCode = await as(reviewer).post(`/api/admin/access-requests/${decided.id}/public-reason`, {
      reasonCode: 'not_a_reason', expectedVersion: decided.version,
    });
    expect(badCode.status).toBe(400);
    const stale = await as(reviewer).post(`/api/admin/access-requests/${decided.id}/public-reason`, {
      reasonCode: 'policy_not_met', expectedVersion: decided.version - 1,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('request_version_conflict');
    const open = await seedAccessRequest({ capability: 'helper.offer_services', answers: {} });
    const openEdit = await as(reviewer).post(`/api/admin/access-requests/${open.id}/public-reason`, {
      reasonCode: 'policy_not_met', expectedVersion: 1,
    });
    expect(openEdit.status).toBe(409);
    expect(openEdit.body.code).toBe('invalid_transition');

    const edited = await as(reviewer).post(`/api/admin/access-requests/${decided.id}/public-reason`, {
      reasonCode: 'policy_not_met', expectedVersion: decided.version,
    });
    expect(edited.status).toBe(200);
    expect(edited.body.request.publicReasonCode).toBe('policy_not_met');
    expect(edited.body.request.version).toBe(decided.version + 1);

    // The correction is a history row, and the row carries the new code.
    const { rows } = await pool.query(
      `SELECT action, public_reason_code, request_version FROM access_request_decisions
        WHERE request_id = $1 AND action = 'edit_public_reason'`,
      [decided.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].public_reason_code).toBe('policy_not_met');
    expect(rows[0].request_version).toBe(decided.version + 1);

    // The applicant is re-notified with the corrected reason, on a
    // distinct outbox row from the original decision notice.
    const { rows: outbox } = await pool.query(
      `SELECT event_type, dedupe_key, payload FROM access_outbox
        WHERE request_id = $1 AND dedupe_key LIKE 'reason-edit:%'`,
      [decided.id],
    );
    expect(outbox).toHaveLength(1);
    expect(outbox[0].event_type).toBe('access_request.approved');
    expect(outbox[0].payload.reasonCode).toBe('policy_not_met');

    // The receipt quotes the corrected reason, not the decision-time one,
    // while the reference stays the decision row.
    const receipt = await as(applicant).get(`/api/me/access-requests/${decided.id}/receipt`);
    expect(receipt.status).toBe(200);
    expect(receipt.body.receipt.reason).toBe('policy_not_met');
    expect(receipt.body.receipt.decision).toBe('approved');

    // A reviewer with no scope over the capability sees a 404, never the
    // case or the edit.
    const hidden = await as(reviewerNoScope).post(`/api/admin/access-requests/${decided.id}/public-reason`, {
      reasonCode: 'policy_not_met', expectedVersion: decided.version + 1,
    });
    expect(hidden.status).toBe(404);
  });

  test('876: the provisioning decision note on a decided row can be corrected the same way, and the receipt quotes the corrected note (D-1054)', async () => {
    const applicant = await newUser('prov-note-applicant');
    const created = await as(applicant).post('/api/me/signup-provisioning-requests', { kind: 'partner_application' });
    expect(created.status).toBe(201);
    const provId = created.body.request.id;
    const declined = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${provId}/decline`, {
      expectedVersion: 1, note: 'Needs a referral.',
    });
    expect(declined.status).toBe(200);
    expect(declined.body.request.status).toBe('declined');

    const pending = await as(applicant).post('/api/me/signup-provisioning-requests', { kind: 'partner_application' });
    // A second pending row for the same user+kind returns the open row.
    const pendingEdit = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${pending.body.request.id}/decision-note`, {
      note: 'Too soon.', expectedVersion: pending.body.request.version,
    });
    expect(pendingEdit.status).toBe(409);
    expect(pendingEdit.body.code).toBe('invalid_transition');

    const edited = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${provId}/decision-note`, {
      note: 'Needs a referral from an existing partner.', expectedVersion: 2,
    });
    expect(edited.status).toBe(200);
    expect(edited.body.request.decisionNote).toBe('Needs a referral from an existing partner.');
    expect(edited.body.request.version).toBe(3);

    const { rows } = await pool.query(
      `SELECT action, decision_note, request_version FROM signup_provisioning_decisions
        WHERE request_id = $1 AND action = 'edit_decision_note'`,
      [provId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].decision_note).toBe('Needs a referral from an existing partner.');
    expect(rows[0].request_version).toBe(3);

    const receipt = await as(applicant).get(`/api/me/signup-provisioning-requests/${provId}/receipt`);
    expect(receipt.status).toBe(200);
    expect(receipt.body.receipt.reason).toBe('Needs a referral from an existing partner.');
  });

  test('877: a private note is reviewer-only, saves and clears, and never reaches the applicant (D-1055)', async () => {
    const applicant = await newUser('note-applicant');
    const seeded = await seedAccessRequest({ applicantId: applicant, capability: 'helper.offer_services', answers: {} });

    const saved = await as(reviewer).put(`/api/admin/access-requests/${seeded.id}/private-note`, {
      note: 'Check the service area against the policy before deciding.',
    });
    expect(saved.status).toBe(200);
    expect(saved.body.privateNote.note).toBe('Check the service area against the policy before deciding.');
    expect(saved.body.privateNote.updatedBy).toBe(reviewer);

    // Another in-scope reviewer reads the same note; the case version
    // did not move for a note save.
    const detail = await accessDetail(reviewer2, seeded.id);
    expect(detail.privateNote.note).toBe('Check the service area against the policy before deciding.');
    expect(detail.request.version).toBe(1);

    // The applicant's own read carries no private note anywhere.
    const mine = await as(applicant).get(`/api/me/access-requests/${seeded.id}`);
    expect(mine.status).toBe(200);
    expect(JSON.stringify(mine.body)).not.toContain('Check the service area');
    expect(mine.body.privateNote).toBeUndefined();

    // A blank note clears it; the detail then reads null.
    const cleared = await as(reviewer).put(`/api/admin/access-requests/${seeded.id}/private-note`, { note: '   ' });
    expect(cleared.status).toBe(200);
    expect(cleared.body.privateNote).toBeNull();
    const afterClear = await accessDetail(reviewer, seeded.id);
    expect(afterClear.privateNote).toBeNull();

    // A reviewer with no scope sees a 404, never the note.
    const hidden = await as(reviewerNoScope).put(`/api/admin/access-requests/${seeded.id}/private-note`, { note: 'x' });
    expect(hidden.status).toBe(404);

    // Provisioning half: the same note store, keyed by kind.
    const provApplicant = await newUser('prov-note2-applicant');
    const created = await as(provApplicant).post('/api/me/signup-provisioning-requests', { kind: 'partner_application' });
    expect(created.status).toBe(201);
    const provId = created.body.request.id;
    const provSaved = await as(reviewer).put(`/api/admin/signup-provisioning-requests/${provId}/private-note`, {
      note: 'Verify the partner entity before approving.',
    });
    expect(provSaved.status).toBe(200);
    expect(provSaved.body.privateNote.note).toBe('Verify the partner entity before approving.');
    const prov = await provDetail(reviewer2, provId);
    expect(prov.privateNote.note).toBe('Verify the partner entity before approving.');
  });

  test('878: a restricted file downloads only for the assigned reviewer and super_admins, and the restriction is in the history (D-1056)', async () => {
    const applicant = await newUser('restrict-applicant');
    const seeded = await seedAccessRequest({ applicantId: applicant, capability: 'helper.offer_services', answers: {} });
    const attachmentId = await seedAttachment(seeded.id, applicant);
    // Claim so `reviewer` is the assigned reviewer; reviewer2 is in
    // scope but not the owner.
    const claimed = await decideAccess(reviewer, seeded.id, { decision: 'claim', expectedVersion: 1 });
    expect(claimed.status).toBe(200);

    const restricted = await as(reviewer).post(
      `/api/admin/access-requests/${seeded.id}/attachments/${attachmentId}/restrict`, { restricted: true },
    );
    expect(restricted.status).toBe(200);
    expect(restricted.body.attachment.restricted).toBe(true);

    // The detail marks the file restricted and withholds the download
    // from a non-owner reviewer.
    const detail = await accessDetail(reviewer2, seeded.id);
    expect(detail.attachments).toHaveLength(1);
    expect(detail.attachments[0].restricted).toBe(true);
    expect(detail.attachments[0].canDownload).toBe(false);

    const blocked = await as(reviewer2).get(
      `/api/admin/access-requests/${seeded.id}/attachments/${attachmentId}/download`,
    );
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('attachment_restricted');

    // The owner and a super_admin still download.
    const ownerDownload = await as(reviewer).get(
      `/api/admin/access-requests/${seeded.id}/attachments/${attachmentId}/download`,
    );
    expect(ownerDownload.status).toBe(200);
    expect(ownerDownload.body.downloadUrl).toBeTruthy();
    const superDownload = await as(superAdmin).get(
      `/api/admin/access-requests/${seeded.id}/attachments/${attachmentId}/download`,
    );
    expect(superDownload.status).toBe(200);

    // The restriction is a history row, and lifting it restores the
    // download for every in-scope reviewer.
    const { rows } = await pool.query(
      `SELECT action FROM access_request_decisions WHERE request_id = $1 AND action = 'restrict_attachment'`,
      [seeded.id],
    );
    expect(rows).toHaveLength(1);
    const lifted = await as(reviewer).post(
      `/api/admin/access-requests/${seeded.id}/attachments/${attachmentId}/restrict`, { restricted: false },
    );
    expect(lifted.status).toBe(200);
    expect(lifted.body.attachment.restricted).toBe(false);
    const openDownload = await as(reviewer2).get(
      `/api/admin/access-requests/${seeded.id}/attachments/${attachmentId}/download`,
    );
    expect(openDownload.status).toBe(200);
  });

  test('879: the disclosure preview shows exactly what the applicant will see, plus what stays private (D-1057)', async () => {
    const applicant = await newUser('preview-applicant');
    const decided = await approveAccess(reviewer, applicant, 'review_complete');
    await as(reviewer).put(`/api/admin/access-requests/${decided.id}/private-note`, { note: 'Internal working note.' });
    const attachmentId = await seedAttachment(decided.id, applicant);
    await as(reviewer).post(
      `/api/admin/access-requests/${decided.id}/attachments/${attachmentId}/restrict`, { restricted: true },
    );
    const edited = await as(reviewer).post(`/api/admin/access-requests/${decided.id}/public-reason`, {
      reasonCode: 'policy_not_met', expectedVersion: decided.version + 1,
    });
    expect(edited.status).toBe(200);

    const preview = await as(reviewer).get(`/api/admin/access-requests/${decided.id}/disclosure-preview`);
    expect(preview.status).toBe(200);
    expect(preview.body.applicantView.status).toBe('approved');
    expect(preview.body.applicantView.publicReasonCode).toBe('policy_not_met');
    expect(preview.body.receipt.reason).toBe('policy_not_met');
    expect(preview.body.receipt.decision).toBe('approved');
    expect(preview.body.withheld.privateNotePresent).toBe(true);
    expect(preview.body.withheld.reviewerIdentity).toBe(true);
    expect(preview.body.withheld.restrictedAttachments).toBe(1);
    expect(preview.body.withheld.historyRows).toBeGreaterThan(0);
    // The preview never names the reviewer or leaks the note text.
    expect(JSON.stringify(preview.body)).not.toContain('Internal working note.');

    // The same preview on the applicant's own read matches: the reason
    // the preview shows is the reason the receipt shows.
    const receipt = await as(applicant).get(`/api/me/access-requests/${decided.id}/receipt`);
    expect(receipt.body.receipt.reason).toBe(preview.body.receipt.reason);
    expect(receipt.body.receipt.reference).toBe(preview.body.receipt.reference);
  });

  test('880: the retention summary states the policy and the live counts for the case (D-1058)', async () => {
    const applicant = await newUser('retention-applicant');
    const decided = await approveAccess(reviewer, applicant, 'review_complete');
    const attachmentId = await seedAttachment(decided.id, applicant);
    await as(reviewer).put(`/api/admin/access-requests/${decided.id}/private-note`, { note: 'Keep with the case.' });
    await as(reviewer).post(
      `/api/admin/access-requests/${decided.id}/attachments/${attachmentId}/restrict`, { restricted: true },
    );

    const summary = await as(reviewer).get(`/api/admin/access-requests/${decided.id}/retention`);
    expect(summary.status).toBe(200);
    expect(summary.body.policy.decisions.kept).toBe('indefinitely');
    expect(summary.body.policy.attachments.kept).toBe('with the case');
    expect(summary.body.policy.accountDeletion.kept).toBe('records kept');
    expect(summary.body.counts.historyRows).toBeGreaterThanOrEqual(3);
    expect(summary.body.counts.attachments).toBe(1);
    expect(summary.body.counts.attachmentBytes).toBe(2048);
    expect(summary.body.counts.restrictedAttachments).toBe(1);
    expect(summary.body.counts.privateNotePresent).toBe(true);

    // Provisioning half: no attachments, but the history and note counts
    // still read live.
    const provApplicant = await newUser('retention-prov-applicant');
    const created = await as(provApplicant).post('/api/me/signup-provisioning-requests', { kind: 'partner_application' });
    expect(created.status).toBe(201);
    const provId = created.body.request.id;
    await as(reviewer).put(`/api/admin/signup-provisioning-requests/${provId}/private-note`, { note: 'Keep.' });
    const provSummary = await as(reviewer).get(`/api/admin/signup-provisioning-requests/${provId}/retention`);
    expect(provSummary.status).toBe(200);
    expect(provSummary.body.counts.historyRows).toBeGreaterThanOrEqual(1);
    expect(provSummary.body.counts.attachments).toBe(0);
    expect(provSummary.body.counts.privateNotePresent).toBe(true);
  });
});
