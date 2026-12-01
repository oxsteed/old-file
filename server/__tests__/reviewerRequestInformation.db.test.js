'use strict';

/**
 * Group 17 slice 4 (Request information, items 866-870; D-1044..D-1048).
 *
 * Verify-first evidence for the reviewer information-request round at
 * /admin/access-requests: question templates scoped by capability,
 * the applicant response block with changed fields, the due date with
 * live overdue derivation, the 24-hour reminder cooldown, and the
 * same-case resubmission that answers the round and returns the case to
 * the reviewer who asked.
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
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Reviewer request-information DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  process.env['DATABASE_URL'] = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}
process.env.ACCESS_REQUESTS_ENABLED = 'true';
process.env.ACCESS_PROJECTION_ENABLED = 'true';
process.env.SIGNED_URL_SECRET = 'test-only-request-information-secret';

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

ddescribe('reviewer request information (real database, mounted routes)', () => {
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
      [id, `info-${label}-${id}@example.invalid`, label, role, mode],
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

  async function decideAccess(userId, id, body) {
    return as(userId).post(`/api/admin/access-requests/${id}/decision`, body);
  }

  async function askInformation(userId, id, extra = {}) {
    const detail = await accessDetail(superAdmin, id);
    return decideAccess(userId, id, {
      decision: 'request_information', expectedVersion: detail.request.version,
      reasonCode: 'business_details_required',
      informationRequest: 'Please add the missing detail.',
      ...extra,
    });
  }

  async function responseNotificationsFor(userId, caseId) {
    const { rows } = await pool.query(
      `SELECT id, type, title, body, data FROM notifications
        WHERE user_id = $1 AND type = 'review_case_response' AND data ->> 'caseId' = $2 ORDER BY id`,
      [userId, String(caseId)],
    );
    return rows;
  }

  // Walk every page of a queue list: the shared test database can hold
  // more rows than one page, and the seeded rows are the newest (the
  // queue reads oldest first).
  async function listAll(userId, url) {
    const out = [];
    let after = null;
    for (let page = 0; page < 25; page += 1) {
      const res = await as(userId).get(`${url}${after ? `&after=${after}` : ''}`);
      expect(res.status).toBe(200);
      out.push(...(res.body.requests || []));
      after = res.body.nextCursor || null;
      if (!after) break;
    }
    return out;
  }

  const helperAnswers = { serviceCategories: ['plumbing'], serviceArea: { country: 'US' } };
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

  beforeAll(async () => {
    pool = require('../db');
    const accessRoutes = require('../routes/progressiveAccess');
    app = express();
    app.use(express.json());
    app.use('/api/me', accessRoutes.meRouter);
    app.use('/api/admin/access-requests', accessRoutes.adminRouter);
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

  test('866: question templates are scoped by capability, and an unknown capability is a 400 (D-1044)', async () => {
    const helper = await as(reviewer).get('/api/admin/access-requests/question-templates?capability=helper.offer_services');
    expect(helper.status).toBe(200);
    const helperKeys = helper.body.templates.map((t) => t.key);
    expect(helperKeys).toContain('payout_setup');
    expect(helperKeys).toContain('missing_document');
    expect(helperKeys).toContain('custom');
    expect(helperKeys).not.toContain('business_details');
    expect(helperKeys).not.toContain('franchise_territory');

    const business = await as(reviewer).get('/api/admin/access-requests/question-templates?capability=business.own');
    expect(business.status).toBe(200);
    expect(business.body.templates.map((t) => t.key)).toContain('business_details');

    const unknown = await as(reviewer).get('/api/admin/access-requests/question-templates?capability=nope.not_a_capability');
    expect(unknown.status).toBe(400);
    expect(unknown.body.code).toBe('validation_failed');

    const stranger = await newUser('no-scope', { role: 'admin' });
    const forbidden = await as(stranger).get('/api/admin/access-requests/question-templates?capability=helper.offer_services');
    expect(forbidden.status).toBe(403);
  });

  test('866/868: asking for information opens a round with the template, the due date at end of day UTC, and the answers as they stood; out-of-scope templates and bad dates are 400s (D-1044, D-1046)', async () => {
    // One open application per (applicant, capability, subject): every
    // seeded case gets its own applicant, or the seed insert 409s on the
    // one-open index.
    const seeded = await seedAccessRequest({
      capability: 'helper.offer_services', answers: helperAnswers,
    });
    const claim = await decideAccess(reviewer, seeded.id, {
      decision: 'claim', expectedVersion: (await accessDetail(superAdmin, seeded.id)).request.version,
    });
    expect(claim.status).toBe(200);

    const asked = await askInformation(reviewer, seeded.id, { templateKey: 'payout_setup', dueDate: tomorrow });
    expect(asked.status).toBe(200);
    expect(asked.body.request.status).toBe('needs_information');
    expect(asked.body.informationRound).toMatchObject({
      templateKey: 'payout_setup', status: 'open',
      question: 'Please add the missing detail.',
      askedBy: reviewer, reminderCount: 0,
    });
    expect(asked.body.informationRound.askedByName).toBeTruthy();
    expect(new Date(asked.body.informationRound.dueAt).toISOString())
      .toBe(`${tomorrow}T23:59:59.999Z`);
    expect(asked.body.request.infoDueAt).toBe(`${tomorrow}T23:59:59.999Z`);
    expect(asked.body.request.infoOverdue).toBe(false);
    const { rows } = await pool.query(
      'SELECT answers_at_ask, due_at, status FROM access_information_requests WHERE request_id = $1',
      [seeded.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].answers_at_ask).toEqual(helperAnswers);
    expect(rows[0].status).toBe('open');

    // A template scoped to another capability is refused, and so is a
    // due date in the past or more than 90 days out. Neither burns the
    // case: it stays needs_information on the first round.
    const wrongScope = await seedAccessRequest({ capability: 'helper.offer_services', answers: helperAnswers });
    const badTemplate = await askInformation(reviewer, wrongScope.id, { templateKey: 'business_details', dueDate: tomorrow });
    expect(badTemplate.status).toBe(400);
    expect(badTemplate.body.code).toBe('validation_failed');
    const past = await askInformation(reviewer, wrongScope.id, { dueDate: '2020-01-01' });
    expect(past.status).toBe(400);
    const far = await askInformation(reviewer, wrongScope.id, { dueDate: new Date(Date.now() + 91 * 86400000).toISOString().slice(0, 10) });
    expect(far.status).toBe(400);
    const garbage = await askInformation(reviewer, wrongScope.id, { dueDate: 'not-a-date' });
    expect(garbage.status).toBe(400);

    // No template key means a custom question: the round records none.
    const custom = await askInformation(reviewer, wrongScope.id, { dueDate: tomorrow });
    expect(custom.status).toBe(200);
    expect(custom.body.informationRound.templateKey).toBeNull();
  });

  test('867/870: resubmission answers the open round on the same case, returns it to the reviewer who asked, and notifies that reviewer once (D-1045, D-1048)', async () => {
    const applicant = await newUser('resubmit-applicant');
    const seeded = await seedAccessRequest({
      applicantId: applicant, capability: 'helper.offer_services', answers: helperAnswers,
    });
    const claim = await decideAccess(reviewer, seeded.id, {
      decision: 'claim', expectedVersion: (await accessDetail(superAdmin, seeded.id)).request.version,
    });
    expect(claim.status).toBe(200);
    const asked = await askInformation(reviewer, seeded.id, { templateKey: 'missing_document', dueDate: tomorrow });
    expect(asked.status).toBe(200);

    const mine = await as(applicant).get(`/api/me/access-requests/${seeded.id}`);
    expect(mine.status).toBe(200);
    expect(mine.body.request.informationDueAt).toBe(`${tomorrow}T23:59:59.999Z`);
    const changed = { ...helperAnswers, serviceCategories: ['plumbing', 'electrical'] };
    const key = crypto.randomUUID();
    const resub = await request(app).post(`/api/me/access-requests/${seeded.id}/resubmit`)
      .set('x-test-user', applicant).set('Idempotency-Key', key)
      .send({ expectedVersion: mine.body.request.version, answers: changed });
    expect(resub.status).toBe(200);
    expect(resub.body.request.status).toBe('submitted');
    expect(resub.body.resubmission).toMatchObject({ ownerId: reviewer });
    expect(resub.body.resubmission.roundId).toBeTruthy();

    const detail = await accessDetail(reviewer, seeded.id);
    expect(detail.request.assignedReviewerId).toBe(reviewer);
    expect(detail.informationRound.status).toBe('answered');
    expect(detail.informationRound.changedFields).toEqual([
      expect.objectContaining({ field: 'serviceCategories', before: ['plumbing'], after: ['plumbing', 'electrical'] }),
    ]);
    expect(detail.informationRound.answersAtResponse).toEqual(changed);

    // The owner is told once; replaying the same resubmission key does
    // not double-notify.
    const notes = await responseNotificationsFor(reviewer, seeded.id);
    expect(notes).toHaveLength(1);
    expect(notes[0].type).toBe('review_case_response');
    expect(notes[0].title).toBeTruthy();
    const replay = await request(app).post(`/api/me/access-requests/${seeded.id}/resubmit`)
      .set('x-test-user', applicant).set('Idempotency-Key', key)
      .send({ expectedVersion: mine.body.request.version, answers: changed });
    expect(replay.status).toBe(200);
    expect(await responseNotificationsFor(reviewer, seeded.id)).toHaveLength(1);

    // Withdrawing still releases the case back to the unassigned pool.
    const applicant2 = await newUser('withdraw-applicant');
    const seeded2 = await seedAccessRequest({
      applicantId: applicant2, capability: 'helper.offer_services', answers: helperAnswers,
    });
    await decideAccess(reviewer, seeded2.id, {
      decision: 'claim', expectedVersion: (await accessDetail(superAdmin, seeded2.id)).request.version,
    });
    await askInformation(reviewer, seeded2.id, { dueDate: tomorrow });
    const mine2 = await as(applicant2).get(`/api/me/access-requests/${seeded2.id}`);
    const withdrawn = await as(applicant2).post(`/api/me/access-requests/${seeded2.id}/withdraw`, { expectedVersion: mine2.body.request.version });
    expect(withdrawn.status).toBe(200);
    const afterWithdraw = await accessDetail(superAdmin, seeded2.id);
    expect(afterWithdraw.request.assignedReviewerId).toBeNull();
  });

  test('869: a reminder is refused inside 24 hours, succeeds after the window, and is recorded in the history; another reviewer cannot nudge someone else\u2019s case (D-1047)', async () => {
    const seeded = await seedAccessRequest({
      capability: 'helper.offer_services', answers: helperAnswers,
    });
    await decideAccess(reviewer, seeded.id, {
      decision: 'claim', expectedVersion: (await accessDetail(superAdmin, seeded.id)).request.version,
    });
    const asked = await askInformation(reviewer, seeded.id, { dueDate: tomorrow });
    expect(asked.status).toBe(200);
    const version = asked.body.request.version;

    const tooSoon = await as(reviewer).post(`/api/admin/access-requests/${seeded.id}/remind`, { expectedVersion: version });
    expect(tooSoon.status).toBe(409);
    expect(tooSoon.body.code).toBe('reminder_too_soon');

    // Another reviewer may not nudge a case they do not own.
    const other = await as(reviewer2).post(`/api/admin/access-requests/${seeded.id}/remind`, { expectedVersion: version });
    expect(other.status).toBe(403);

    // Move the ask 25 hours back so the cooldown has elapsed.
    await pool.query(
      "UPDATE access_information_requests SET asked_at = NOW() - INTERVAL '25 hours' WHERE request_id = $1",
      [seeded.id],
    );
    const reminded = await as(reviewer).post(`/api/admin/access-requests/${seeded.id}/remind`, { expectedVersion: version });
    expect(reminded.status).toBe(200);
    expect(reminded.body.reminderCount).toBe(1);
    expect(new Date(reminded.body.nextReminderAt).getTime()).toBeGreaterThan(Date.now());
    expect(reminded.body.informationRound.reminderCount).toBe(1);
    // The reminder is written to the immutable decision history.
    const detail = await accessDetail(reviewer, seeded.id);
    const timeline = detail.timeline || [];
    expect(timeline.some((e) => (e.kind || e.action) === 'remind')).toBe(true);

    const again = await as(reviewer).post(`/api/admin/access-requests/${seeded.id}/remind`, { expectedVersion: reminded.body.request.version });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('reminder_too_soon');
  });

  test('868: the queue row carries the due date and the overdue flag is derived live (D-1046)', async () => {
    const seeded = await seedAccessRequest({
      capability: 'helper.offer_services', answers: helperAnswers,
    });
    await decideAccess(reviewer, seeded.id, {
      decision: 'claim', expectedVersion: (await accessDetail(superAdmin, seeded.id)).request.version,
    });
    const asked = await askInformation(reviewer, seeded.id, { dueDate: tomorrow });
    expect(asked.status).toBe(200);

    const rows = await listAll(reviewer, '/api/admin/access-requests?status=needs_information&limit=100');
    const row = rows.find((r) => r.id === seeded.id);
    expect(row).toBeTruthy();
    expect(row.infoDueAt).toBe(`${tomorrow}T23:59:59.999Z`);
    expect(row.infoOverdue).toBe(false);

    // Backdate the round's due date: overdue derives live, no stored flag.
    await pool.query(
      "UPDATE access_information_requests SET due_at = NOW() - INTERVAL '1 day' WHERE request_id = $1",
      [seeded.id],
    );
    const rows2 = await listAll(reviewer, '/api/admin/access-requests?status=needs_information&limit=100');
    const row2 = rows2.find((r) => r.id === seeded.id);
    expect(row2.infoOverdue).toBe(true);
    const detail = await accessDetail(reviewer, seeded.id);
    expect(detail.informationRound.overdue).toBe(true);
  });
});
