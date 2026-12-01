'use strict';

/**
 * Group 17 slice 3 (Read applications, items 861-865; D-1039..D-1043).
 *
 * Verify-first evidence for the reviewer read of an application at
 * /admin/access-requests and its provisioning half at
 * /api/admin/signup-provisioning-requests: structured field review with
 * per-field validation state, attachment metadata with signed download,
 * policy version display, the applicant timeline, and duplicate request
 * linking.
 *
 * Skips unless ACCESS_TEST_DATABASE_URL is a loopback disposable database
 * (credit_statement_test or pa_tN) that has been migrated.
 */

jest.unmock('pg');

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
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
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Reviewer read-applications DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  process.env['DATABASE_URL'] = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}
process.env.ACCESS_REQUESTS_ENABLED = 'true';
process.env.ACCESS_PROJECTION_ENABLED = 'true';
// Test-only signing secret: the reviewer download mints a local signed
// URL, which fails closed without one.
process.env.SIGNED_URL_SECRET = 'test-only-signed-url-secret';
// Uploads land in a scratch dir, never in the repo's runtime/uploads.
const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'g17s3-attachments-'));
process.env.LOCAL_UPLOAD_DIR = UPLOAD_DIR;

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

// The global test setup mocks file-type to always report image/jpeg.
// This suite pins the upload path's decision table, so it replaces the
// mock with a fixture-faithful detector for exactly the bytes it
// uploads: a %PDF header sniffs as a PDF, an MZ header as an executable,
// anything else falls back to the extension (null).
const { fileTypeFromBuffer } = require('file-type');
fileTypeFromBuffer.mockImplementation(async (buffer) => {
  if (!Buffer.isBuffer(buffer)) return null;
  if (buffer.slice(0, 4).toString('latin1') === '%PDF') return { mime: 'application/pdf', ext: 'pdf' };
  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) return { mime: 'application/x-msdownload', ext: 'exe' };
  return null;
});

ddescribe('reviewer read applications (real database, mounted routes)', () => {
  let pool;
  let app;
  let superAdmin;
  let reviewer;
  let reviewer2;
  let applicantA;
  let applicantB;

  async function newUser(label, { role = 'customer', mode = 'customer' } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE, TRUE)`,
      [id, `read-${label}-${id}@example.invalid`, label, role, mode],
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
  async function seedAccessRequest({ applicantId = null, capability, status = 'submitted', answers = {}, policyVersion = 'helper-policy-1', submittedDaysAgo = 0 }) {
    const applicant = applicantId || (await newUser(`seed-${crypto.randomUUID()}`));
    // submitted_at is computed here, not in SQL: the CASE form made
    // Postgres deduce the status parameter inconsistently ($3 in both
    // the VALUES list and the CASE).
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

  async function seedProvisioning({ userId = null, kind, status = 'pending', createdDaysAgo = 0 }) {
    const owner = userId || (await newUser(`seed-${crypto.randomUUID()}`));
    const { rows } = await pool.query(
      `INSERT INTO signup_provisioning_requests (user_id, kind, intent, status, created_at, decided_at)
       VALUES ($1, $2, $3, $4, NOW() - $5 * INTERVAL '1 day', CASE WHEN $4 IN ('approved', 'declined') THEN NOW() ELSE NULL END)
       RETURNING id`,
      [owner, kind, kind, status, createdDaysAgo],
    );
    return { id: String(rows[0].id), userId: owner };
  }

  const as = (userId) => ({
    get: (url) => request(app).get(url).set('x-test-user', userId),
    post: (url, body = {}) => request(app).post(url).set('x-test-user', userId).send(body),
    patch: (url, body = {}) => request(app).patch(url).set('x-test-user', userId).send(body),
    delete: (url) => request(app).delete(url).set('x-test-user', userId),
    attach: (url, buffer, filename) => request(app).post(url).set('x-test-user', userId).attach('file', buffer, filename),
  });

  async function accessDetail(userId, id) {
    const res = await as(userId).get(`/api/admin/access-requests/${id}`);
    expect(res.status).toBe(200);
    return res.body;
  }

  async function provDetail(userId, id) {
    const res = await as(userId).get(`/api/admin/signup-provisioning-requests/${id}`);
    expect(res.status).toBe(200);
    return res.body;
  }

  const helperAnswers = { serviceCategories: ['plumbing'], serviceArea: { country: 'US' } };

  beforeAll(async () => {
    pool = require('../db');
    const accessRoutes = require('../routes/progressiveAccess');
    const provRoutes = require('../routes/signupProvisioning');
    app = express();
    app.use(express.json());
    app.use('/api/me', accessRoutes.meRouter);
    app.use('/api/admin/access-requests', accessRoutes.adminRouter);
    app.use('/api/admin/signup-provisioning-requests', provRoutes.adminRouter);
    superAdmin = await newUser('super', { role: 'super_admin', mode: 'customer' });
    reviewer = await newUser('reviewer', { role: 'admin' });
    reviewer2 = await newUser('reviewer2', { role: 'admin' });
    applicantA = await newUser('applicant-a');
    applicantB = await newUser('applicant-b');
    await grantAdminPerm(reviewer, 'review_access_requests', superAdmin);
    await grantAdminPerm(reviewer2, 'review_access_requests', superAdmin);
  });

  afterAll(async () => {
    if (pool) await pool.end();
    fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  });

  test('861: field review flags a missing required field and an invalid value, and reports answers for fields the current policy no longer has (D-1039)', async () => {
    const missing = await seedAccessRequest({
      applicantId: applicantA, capability: 'helper.offer_services',
      answers: { serviceArea: { country: 'US' }, about: 'hi' },
    });
    const detail = await accessDetail(reviewer, missing.id);
    const fields = Object.fromEntries(detail.fieldReview.fields.map((f) => [f.name, f]));
    expect(detail.fieldReview.answersValid).toBe(false);
    expect(fields.serviceCategories).toMatchObject({ present: false, valid: false, issue: 'required', required: true });
    expect(fields.serviceArea).toMatchObject({ present: true, valid: true, issue: null });
    expect(fields.about).toMatchObject({ present: true, valid: true });

    const stale = await seedAccessRequest({
      applicantId: applicantB, capability: 'helper.offer_services',
      answers: { ...helperAnswers, retiredField: 'left over from an old form' },
    });
    const staleDetail = await accessDetail(reviewer, stale.id);
    expect(staleDetail.fieldReview.answersValid).toBe(false);
    expect(staleDetail.fieldReview.unknownFields).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'retiredField', issue: 'unknown_field' })]),
    );
    expect(staleDetail.fieldReview.fields.find((f) => f.name === 'serviceCategories')).toMatchObject({ valid: true });

    const valid = await seedAccessRequest({
      capability: 'helper.offer_services', answers: helperAnswers,
    });
    const validDetail = await accessDetail(reviewer, valid.id);
    expect(validDetail.fieldReview.answersValid).toBe(true);
    expect(validDetail.fieldReview.fields.every((f) => f.valid)).toBe(true);
    expect(validDetail.fieldReview.unknownFields).toEqual([]);
  });

  test('863: policy version display shows the submitted version next to the current one, and flags a changed policy as approval-blocking (D-1041)', async () => {
    const current = await seedAccessRequest({
      capability: 'helper.offer_services', answers: helperAnswers,
    });
    const currentDetail = await accessDetail(reviewer, current.id);
    expect(currentDetail.policyVersion).toMatchObject({
      submittedVersion: 'helper-policy-1', currentVersion: 'helper-policy-1',
      changed: false, approvalBlocked: false,
    });
    const stale = await seedAccessRequest({
      capability: 'helper.offer_services', answers: helperAnswers,
      policyVersion: 'helper-policy-0',
    });
    const staleDetail = await accessDetail(reviewer, stale.id);
    expect(staleDetail.policyVersion).toMatchObject({
      submittedVersion: 'helper-policy-0', currentVersion: 'helper-policy-1',
      changed: true, approvalBlocked: true,
    });
  });

  test('862: an applicant attaches a file to a draft, the reviewer reads its metadata and downloads it, and the storage key never reaches a client (D-1040)', async () => {
    const seeded = await seedAccessRequest({
      applicantId: applicantA, capability: 'logistics.ship', status: 'draft', answers: { about: 'ship it' },
    });
    const pdf = Buffer.from('%PDF-1.4 fake evidence', 'utf8');
    const upload = await as(applicantA).attach(`/api/me/access-requests/${seeded.id}/attachments`, pdf, 'evidence.pdf');
    expect(upload.status).toBe(201);
    expect(upload.body.attachment).toMatchObject({
      fileName: 'evidence.pdf', mimeType: 'application/pdf', sizeBytes: pdf.length,
    });
    expect(upload.body.attachment).not.toHaveProperty('storageKey');
    expect(upload.body.attachment).not.toHaveProperty('storage_key');
    const attachmentId = upload.body.attachment.id;

    // Attaching bumps the version, so a reviewer who opened the case
    // before the file landed re-reads instead of deciding stale.
    const afterUpload = await accessDetail(reviewer, seeded.id);
    expect(afterUpload.request.version).toBe(2);
    expect(afterUpload.attachments).toHaveLength(1);
    expect(afterUpload.attachments[0]).toMatchObject({ id: attachmentId, fileName: 'evidence.pdf' });
    expect(afterUpload.attachments[0]).not.toHaveProperty('storageKey');

    const mine = await as(applicantA).get(`/api/me/access-requests/${seeded.id}/attachments`);
    expect(mine.status).toBe(200);
    expect(mine.body.attachments).toHaveLength(1);

    // Another applicant cannot read them at all.
    const stranger = await as(applicantB).get(`/api/me/access-requests/${seeded.id}/attachments`);
    expect(stranger.status).toBe(404);

    const download = await as(reviewer).get(`/api/admin/access-requests/${seeded.id}/attachments/${attachmentId}/download`);
    expect(download.status).toBe(200);
    expect(typeof download.body.downloadUrl).toBe('string');
    expect(download.body.downloadUrl).toContain('access-requests');
    expect(download.body).toMatchObject({ fileName: 'evidence.pdf', mimeType: 'application/pdf' });
    expect(download.body).not.toHaveProperty('storageKey');

    const removed = await as(applicantA).delete(`/api/me/access-requests/${seeded.id}/attachments/${attachmentId}`);
    expect(removed.status).toBe(200);
    const afterDelete = await as(applicantA).get(`/api/me/access-requests/${seeded.id}/attachments`);
    expect(afterDelete.body.attachments).toEqual([]);
  });

  test('862: uploads refuse executables, files on a submitted case, a sixth file, and an oversize file (D-1040)', async () => {
    const seeded = await seedAccessRequest({
      applicantId: applicantA, capability: 'business.own', status: 'draft',
      answers: { businessName: 'Acme', businessType: 'llc', serviceArea: { country: 'US' } },
    });
    // An executable wearing a .pdf name: the content sniffer refuses it.
    const exe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
    const disguised = await as(applicantA).attach(`/api/me/access-requests/${seeded.id}/attachments`, exe, 'evil.pdf');
    expect(disguised.status).toBe(400);
    expect(disguised.body.code).toBe('validation_failed');

    const txt = Buffer.from('note', 'utf8');
    for (let i = 0; i < 5; i += 1) {
      const res = await as(applicantA).attach(`/api/me/access-requests/${seeded.id}/attachments`, txt, `note-${i}.txt`);
      expect(res.status).toBe(201);
    }
    const sixth = await as(applicantA).attach(`/api/me/access-requests/${seeded.id}/attachments`, txt, 'note-5.txt');
    expect(sixth.status).toBe(409);
    expect(sixth.body.code).toBe('attachments_full');

    const big = Buffer.alloc(11 * 1024 * 1024, 'x');
    const oversize = await as(applicantA).attach(`/api/me/access-requests/${seeded.id}/attachments`, big, 'big.pdf');
    expect(oversize.status).toBe(400);

    const submitted = await seedAccessRequest({
      applicantId: applicantB, capability: 'logistics.ship', answers: { about: 'ship it' },
    });
    const late = await as(applicantB).attach(`/api/me/access-requests/${submitted.id}/attachments`, txt, 'late.txt');
    expect(late.status).toBe(409);
  });

  test('864: the access timeline is one chronological list of what moved the case, with actor names, and draft edits stay out (D-1042)', async () => {
    // The draft is created through the API (not seeded) so the create
    // history row exists, like a real application.
    const timelineUser = await newUser('timeline');
    const created = await as(timelineUser).post('/api/me/access-requests', {
      capability: 'logistics.ship', subject: { type: 'self' }, answers: {},
    });
    expect(created.status).toBe(201);
    const seeded = { id: String(created.body.request.id), applicantId: timelineUser };
    // A second request from the same applicant rides the timeline as context.
    await seedAccessRequest({
      applicantId: timelineUser, capability: 'restaurant.own', status: 'submitted', answers: { about: 'my diner' },
    });
    const updated = await as(timelineUser).patch(`/api/me/access-requests/${seeded.id}`, {
      expectedVersion: 1, answers: { about: 'draft edit' },
    });
    expect(updated.status).toBe(200);
    const submitted = await as(timelineUser).post(`/api/me/access-requests/${seeded.id}/submit`, { expectedVersion: 2 });
    expect(submitted.status).toBe(200);
    const claimed = await as(reviewer).post(`/api/admin/access-requests/${seeded.id}/decision`, {
      decision: 'claim', expectedVersion: 3,
    });
    expect(claimed.status).toBe(200);
    const approved = await as(reviewer).post(`/api/admin/access-requests/${seeded.id}/decision`, {
      decision: 'approve', expectedVersion: 4, reasonCode: 'review_complete',
    });
    expect(approved.status).toBe(200);

    const detail = await accessDetail(reviewer, seeded.id);
    const kinds = detail.timeline.map((e) => e.kind);
    expect(kinds).not.toContain('update');
    expect(kinds).toEqual(expect.arrayContaining(['create', 'submit', 'claim', 'approve']));
    const ordered = ['create', 'submit', 'claim', 'approve'].map((k) => kinds.indexOf(k));
    expect([...ordered].sort((a, b) => a - b)).toEqual(ordered);
    expect(kinds).toContain('related_request');
    const claimEntry = detail.timeline.find((e) => e.kind === 'claim');
    expect(claimEntry.actorName).toMatch(/reviewer/);
    expect(claimEntry.toStatus).toBe('in_review');
  });

  test('864: the provisioning timeline derives from the row columns and shows only the latest assignment (D-1042)', async () => {
    const seeded = await seedProvisioning({ kind: 'device' });
    const claimed = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/claim`);
    expect(claimed.status).toBe(200);
    let detail = await provDetail(reviewer, seeded.id);
    expect(detail.timeline.map((e) => e.kind)).toEqual(['created', 'assigned']);
    expect(detail.timeline.find((e) => e.kind === 'assigned').actorName).toMatch(/reviewer/);

    const escalated = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/escalate`, { reason: 'needs a senior' });
    expect(escalated.status).toBe(200);
    detail = await provDetail(reviewer, seeded.id);
    // D-1052 (Group 17 slice 5, 874) supersedes the D-1042 "only the
    // latest assignment" reading: escalation still releases the claim
    // from the row columns, but the timeline derives from the immutable
    // history, so the earlier assignment stays visible; the escalation
    // entry keeps who and why.
    expect(detail.timeline.map((e) => e.kind)).toEqual(['created', 'assigned', 'escalated']);
    expect(detail.timeline.find((e) => e.kind === 'escalated')).toMatchObject({ note: 'needs a senior' });

    const approved = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${seeded.id}/approve`, {
      // D-1051 (Group 17 slice 5, 873): the decide is optimistic-locked;
      // the row sits at version 3 after the claim and the escalate.
      expectedVersion: detail.request.version,
    });
    expect(approved.status).toBe(200);
    detail = await provDetail(reviewer, seeded.id);
    expect(detail.timeline.map((e) => e.kind)).toEqual(['created', 'assigned', 'escalated', 'approved']);
  });

  test('865: access duplicates list the same ask on the same subject, and linking records the link and its history (D-1043)', async () => {
    const dupA = await newUser('dup-a');
    const dupB = await newUser('dup-b');
    const a = await seedAccessRequest({
      applicantId: dupA, capability: 'helper.offer_services', answers: helperAnswers,
    });
    const b = await seedAccessRequest({
      applicantId: dupB, capability: 'helper.offer_services', answers: helperAnswers,
    });
    const otherKind = await seedAccessRequest({
      applicantId: dupA, capability: 'business.own', answers: { businessName: 'Acme', businessType: 'llc', serviceArea: { country: 'US' } },
    });
    // A decided re-application from the same applicant is a duplicate too.
    const decided = await seedAccessRequest({
      applicantId: dupA, capability: 'helper.offer_services', status: 'declined', answers: helperAnswers,
    });

    let detail = await accessDetail(reviewer, a.id);
    const dupIds = detail.duplicates.map((d) => d.id);
    expect(dupIds).toContain(b.id);
    expect(dupIds).toContain(decided.id);
    expect(dupIds).not.toContain(otherKind.id);
    expect(dupIds).not.toContain(a.id);
    expect(detail.duplicates.find((d) => d.id === b.id)).toMatchObject({ sameApplicant: false, status: 'submitted' });
    expect(detail.duplicates.find((d) => d.id === decided.id)).toMatchObject({ sameApplicant: true, status: 'declined' });
    expect(detail.duplicateOf).toBeNull();

    const version = detail.request.version;
    const linked = await as(reviewer).post(`/api/admin/access-requests/${a.id}/link-duplicate`, {
      duplicateOfId: b.id, expectedVersion: version,
    });
    expect(linked.status).toBe(200);
    expect(linked.body.request.duplicateOfId).toBe(b.id);
    expect(linked.body.request.version).toBe(version + 1);

    detail = await accessDetail(reviewer, a.id);
    expect(detail.duplicateOf).toMatchObject({ id: b.id, status: 'submitted' });
    expect(detail.history.map((h) => h.action)).toContain('link_duplicate');

    // Linking the same target again is a no-op, not a second history row.
    const relink = await as(reviewer).post(`/api/admin/access-requests/${a.id}/link-duplicate`, {
      duplicateOfId: b.id, expectedVersion: version + 1,
    });
    expect(relink.status).toBe(200);
    expect(relink.body.request.version).toBe(version + 1);

    const wrongKind = await as(reviewer).post(`/api/admin/access-requests/${a.id}/link-duplicate`, {
      duplicateOfId: otherKind.id, expectedVersion: version + 1,
    });
    expect(wrongKind.status).toBe(400);
    const selfLink = await as(reviewer).post(`/api/admin/access-requests/${a.id}/link-duplicate`, {
      duplicateOfId: a.id, expectedVersion: version + 1,
    });
    expect(selfLink.status).toBe(400);
    const cycle = await as(reviewer).post(`/api/admin/access-requests/${b.id}/link-duplicate`, {
      duplicateOfId: a.id, expectedVersion: (await accessDetail(reviewer, b.id)).request.version,
    });
    expect(cycle.status).toBe(409);

    const unlinked = await as(reviewer).post(`/api/admin/access-requests/${a.id}/unlink-duplicate`, {
      expectedVersion: version + 1,
    });
    expect(unlinked.status).toBe(200);
    expect(unlinked.body.request.duplicateOfId).toBeNull();
    const again = await as(reviewer).post(`/api/admin/access-requests/${a.id}/unlink-duplicate`, {
      expectedVersion: version + 2,
    });
    expect(again.status).toBe(409);
  });

  test('865: provisioning duplicates are same-user same-kind requests, linked on the row (D-1043)', async () => {
    const decided = await seedProvisioning({ kind: 'partner_application', status: 'approved' });
    const pending = await seedProvisioning({ userId: decided.userId, kind: 'partner_application' });
    const otherKind = await seedProvisioning({ userId: decided.userId, kind: 'device' });

    let detail = await provDetail(reviewer, pending.id);
    expect(detail.duplicates.map((d) => d.id)).toContain(decided.id);
    expect(detail.duplicates.map((d) => d.id)).not.toContain(otherKind.id);
    expect(detail.duplicateOf).toBeNull();

    const linked = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${pending.id}/link-duplicate`, {
      duplicateOfId: decided.id,
    });
    expect(linked.status).toBe(200);
    expect(linked.body.request.duplicateOfId).toBe(decided.id);

    const wrongKind = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${pending.id}/link-duplicate`, {
      duplicateOfId: otherKind.id,
    });
    expect(wrongKind.status).toBe(400);

    detail = await provDetail(reviewer, pending.id);
    expect(detail.duplicateOf).toMatchObject({ id: decided.id, status: 'approved' });

    const unlinked = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${pending.id}/unlink-duplicate`, {});
    expect(unlinked.status).toBe(200);
    expect(unlinked.body.request.duplicateOfId).toBeNull();
    const again = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${pending.id}/unlink-duplicate`, {});
    expect(again.status).toBe(409);
  });
});
