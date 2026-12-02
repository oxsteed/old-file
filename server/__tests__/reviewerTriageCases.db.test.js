'use strict';

/**
 * Group 17 slice 1 (Triage cases, items 851-855; D-1029..D-1033).
 *
 * Verify-first evidence for the reviewer queue at /admin/access-requests
 * and its provisioning half at /api/admin/signup-provisioning-requests:
 * server-side scoping, program filters, cursor pagination with totals,
 * derived priority markers and read-time age indicators.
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
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Reviewer triage DB tests require a loopback disposable database');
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

ddescribe('reviewer triage cases (real database, mounted routes)', () => {
  let pool;
  let app;
  let superAdmin;
  let reviewer;
  let investorReviewer;
  let plainAdmin;
  let applicantA;
  let applicantB;

  async function newUser(label, { role = 'customer', mode = 'customer' } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE, TRUE)`,
      [id, `triage-${label}-${id}@example.invalid`, label, role, mode],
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
    investorReviewer = await newUser('invrev', { role: 'admin' });
    plainAdmin = await newUser('plain', { role: 'admin' });
    applicantA = await newUser('applicant-a');
    applicantB = await newUser('applicant-b');
    await grantAdminPerm(reviewer, 'review_access_requests', superAdmin);
    await grantAdminPerm(investorReviewer, 'review_investor_access', superAdmin);
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  test('851: a platform reviewer sees only their capabilities; out-of-scope reads 404 and out-of-scope filters 403 (D-1029)', async () => {
    const helperId = await seedAccessRequest({ capability: 'helper.offer_services' });
    const investorId = await seedAccessRequest({ capability: 'investor.reporting' });

    const helperList = await as(reviewer).get('/api/admin/access-requests?status=submitted&capability=helper.offer_services&limit=100');
    expect(helperList.status).toBe(200);
    const ids = (helperList.body.requests || []).map((r) => r.id);
    expect(ids).toContain(helperId);
    expect(ids).not.toContain(investorId);

    expect((await as(reviewer).get(`/api/admin/access-requests/${investorId}`)).status).toBe(404);
    expect((await as(reviewer).get(`/api/admin/access-requests/${helperId}`)).status).toBe(200);

    const filtered = await as(reviewer).get('/api/admin/access-requests?status=submitted&capability=investor.reporting');
    expect(filtered.status).toBe(403);
    expect(filtered.body.code).toBe('decision_not_permitted');

    // The investor reviewer sees the investor case and not the helper one.
    const invList = await as(investorReviewer).get('/api/admin/access-requests?status=submitted&capability=investor.reporting&limit=100');
    const invIds = (invList.body.requests || []).map((r) => r.id);
    expect(invIds).toContain(investorId);
    expect(invIds).not.toContain(helperId);

    // A super_admin sees both.
    const superHelper = await as(superAdmin).get('/api/admin/access-requests?status=submitted&capability=helper.offer_services&limit=100');
    const superInvestor = await as(superAdmin).get('/api/admin/access-requests?status=submitted&capability=investor.reporting&limit=100');
    expect((superHelper.body.requests || []).map((r) => r.id)).toContain(helperId);
    expect((superInvestor.body.requests || []).map((r) => r.id)).toContain(investorId);
  });

  test('851: the provisioning half is scoped too; staff kinds are super_admin only (D-1029)', async () => {
    const staffId = await seedProvisioning({ kind: 'staff_support' });
    const deviceId = await seedProvisioning({ kind: 'device' });
    const partnerId = await seedProvisioning({ kind: 'partner_application' });

    const deviceList = await as(reviewer).get('/api/admin/signup-provisioning-requests?status=pending&kind=device&limit=100');
    expect(deviceList.status).toBe(200);
    const deviceIds = (deviceList.body.requests || []).map((r) => r.id);
    expect(deviceIds).toContain(deviceId);
    const partnerList = await as(reviewer).get('/api/admin/signup-provisioning-requests?status=pending&kind=partner_application&limit=100');
    expect((partnerList.body.requests || []).map((r) => r.id)).toContain(partnerId);
    const staffList = await as(reviewer).get('/api/admin/signup-provisioning-requests?status=pending&kind=staff_support&limit=100');
    expect(staffList.status).toBe(403);
    const allList = await as(reviewer).get('/api/admin/signup-provisioning-requests?status=pending&limit=100');
    expect((allList.body.requests || []).map((r) => r.id)).not.toContain(staffId);

    // Out-of-scope kind filter 403s; deciding an out-of-scope kind 403s.
    expect((await as(reviewer).get('/api/admin/signup-provisioning-requests?status=pending&kind=staff_support')).status).toBe(403);
    const decideStaff = await as(reviewer).post(`/api/admin/signup-provisioning-requests/${staffId}/approve`, {});
    expect(decideStaff.status).toBe(403);
    expect(decideStaff.body.code).toBe('decision_not_permitted');

    // A reviewer with no provisioning scope gets 403 on the list, not an
    // empty list that looks like nothing is waiting.
    expect((await as(investorReviewer).get('/api/admin/signup-provisioning-requests?status=pending')).status).toBe(403);
    expect((await as(plainAdmin).get('/api/admin/signup-provisioning-requests?status=pending')).status).toBe(403);

    // The super_admin sees and may decide the staff row.
    const superStaff = await as(superAdmin).get('/api/admin/signup-provisioning-requests?status=pending&kind=staff_support&limit=100');
    expect((superStaff.body.requests || []).map((r) => r.id)).toContain(staffId);
    const staffVersion = (superStaff.body.requests || []).find((r) => r.id === staffId).version;
    const decided = await as(superAdmin).post(`/api/admin/signup-provisioning-requests/${staffId}/approve`, {
      // D-1051 (Group 17 slice 5, 873): the decide is optimistic-locked.
      expectedVersion: staffVersion, note: 'ok',
    });
    expect(decided.status).toBe(200);
    expect(decided.body.request.status).toBe('approved');
  });

  test('852: program is the filter name for capability; conflicting program and capability is a 400 (D-1030)', async () => {
    const helperId = await seedAccessRequest({ capability: 'helper.offer_services' });
    await seedAccessRequest({ capability: 'business.own' });

    const byProgram = await as(reviewer).get('/api/admin/access-requests?status=submitted&program=helper.offer_services&limit=100');
    expect(byProgram.status).toBe(200);
    expect((byProgram.body.requests || []).map((r) => r.id)).toContain(helperId);
    expect((byProgram.body.requests || []).every((r) => r.capability === 'helper.offer_services')).toBe(true);

    const conflict = await as(reviewer).get('/api/admin/access-requests?status=submitted&program=helper.offer_services&capability=business.own');
    expect(conflict.status).toBe(400);
    expect(conflict.body.code).toBe('validation_failed');

    // Provisioning filters by kind.
    const deviceId = await seedProvisioning({ kind: 'device' });
    await seedProvisioning({ kind: 'service_account' });
    const byKind = await as(reviewer).get('/api/admin/signup-provisioning-requests?status=pending&kind=device&limit=100');
    expect(byKind.status).toBe(200);
    expect((byKind.body.requests || []).map((r) => r.id)).toContain(deviceId);
    expect((byKind.body.requests || []).every((r) => r.kind === 'device')).toBe(true);
  });

  test('853: access queue pages by cursor, oldest first, with a scoped total (D-1031)', async () => {
    const ids = [];
    for (let i = 0; i < 3; i += 1) {
      ids.push(await seedAccessRequest({ capability: 'consultant.accept_paying_clients' }));
    }
    expect(ids).toHaveLength(3);

    const first = await as(reviewer).get('/api/admin/access-requests?status=submitted&capability=consultant.accept_paying_clients&limit=2');
    expect(first.status).toBe(200);
    expect(first.body.requests).toHaveLength(2);
    expect(first.body.nextCursor).toBeTruthy();
    expect(typeof first.body.total).toBe('number');
    expect(first.body.total).toBeGreaterThanOrEqual(3);
    // Oldest first: ids ascend in submission order.
    expect(Number(first.body.requests[0].id)).toBeLessThan(Number(first.body.requests[1].id));

    const second = await as(reviewer).get(`/api/admin/access-requests?status=submitted&capability=consultant.accept_paying_clients&limit=2&after=${first.body.nextCursor}`);
    expect(second.status).toBe(200);
    expect(second.body.total).toBe(first.body.total);
    const seen = [...first.body.requests, ...second.body.requests].map((r) => r.id);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.slice(0, 3)).toEqual([...seen.slice(0, 3)].sort((a, b) => Number(a) - Number(b)));

    // Limit clamps and an invalid cursor is a 400, not a 500.
    const clamped = await as(reviewer).get('/api/admin/access-requests?status=submitted&limit=500');
    expect(clamped.status).toBe(200);
    expect((clamped.body.requests || []).length).toBeLessThanOrEqual(100);
    const badCursor = await as(reviewer).get('/api/admin/access-requests?status=submitted&after=abc');
    expect(badCursor.status).toBe(400);
  });

  test('853: provisioning queue pages by cursor with a scoped total (D-1031)', async () => {
    const ids = [];
    for (let i = 0; i < 3; i += 1) {
      ids.push(await seedProvisioning({ kind: 'device' }));
    }
    const first = await as(reviewer).get('/api/admin/signup-provisioning-requests?status=pending&kind=device&limit=2');
    expect(first.status).toBe(200);
    expect(first.body.requests).toHaveLength(2);
    expect(first.body.nextCursor).toBeTruthy();
    expect(first.body.total).toBeGreaterThanOrEqual(3);

    const second = await as(reviewer).get(`/api/admin/signup-provisioning-requests?status=pending&kind=device&limit=2&after=${first.body.nextCursor}`);
    expect(second.status).toBe(200);
    expect(second.body.total).toBe(first.body.total);
    const seen = [...first.body.requests, ...second.body.requests].map((r) => r.id);
    expect(new Set(seen).size).toBe(seen.length);

    const badCursor = await as(reviewer).get('/api/admin/signup-provisioning-requests?status=pending&after=not-a-cursor');
    expect(badCursor.status).toBe(400);
    expect(ids).toHaveLength(3);
  });

  test('854: priority derives from capability, status and waiting time; decided rows carry none (D-1032)', async () => {
    const freshHelper = await seedAccessRequest({ capability: 'helper.offer_services' });
    const freshInvestor = await seedAccessRequest({ capability: 'investor.reporting' });
    const oldHelper = await seedAccessRequest({ capability: 'helper.offer_services', submittedDaysAgo: 8 });
    const veryOldHelper = await seedAccessRequest({ capability: 'helper.offer_services', submittedDaysAgo: 31 });
    const waitingOnApplicant = await seedAccessRequest({ capability: 'helper.offer_services', status: 'needs_information', submittedDaysAgo: 40 });
    const decided = await seedAccessRequest({ capability: 'helper.offer_services', status: 'approved' });

    const helperList = await as(superAdmin).get('/api/admin/access-requests?status=submitted&capability=helper.offer_services&limit=100');
    const byId = new Map((helperList.body.requests || []).map((r) => [r.id, r]));
    expect(byId.get(freshHelper).priority).toEqual({ level: 'standard', reason: 'standard' });
    expect(byId.get(oldHelper).priority).toEqual({ level: 'high', reason: 'waiting_7_days' });
    expect(byId.get(veryOldHelper).priority).toEqual({ level: 'urgent', reason: 'waiting_30_days' });
    expect(byId.get(decided)).toBeUndefined();

    const investorList = await as(superAdmin).get('/api/admin/access-requests?status=submitted&capability=investor.reporting&limit=100');
    const invById = new Map((investorList.body.requests || []).map((r) => [r.id, r]));
    expect(invById.get(freshInvestor).priority).toEqual({ level: 'high', reason: 'high_stakes_program' });

    const infoList = await as(superAdmin).get('/api/admin/access-requests?status=needs_information&capability=helper.offer_services&limit=100');
    const infoById = new Map((infoList.body.requests || []).map((r) => [r.id, r]));
    expect(infoById.get(waitingOnApplicant).priority).toEqual({ level: 'waiting', reason: 'needs_information' });

    const approvedList = await as(superAdmin).get('/api/admin/access-requests?status=approved&capability=helper.offer_services&limit=100');
    const approvedById = new Map((approvedList.body.requests || []).map((r) => [r.id, r]));
    expect(approvedById.get(decided).priority).toBeNull();

    // Provisioning: partner starts high, a week-old device escalates, a
    // decided row carries no priority.
    const partnerId = await seedProvisioning({ kind: 'partner_application' });
    const oldDeviceId = await seedProvisioning({ kind: 'device', createdDaysAgo: 8 });
    const partnerList = await as(superAdmin).get('/api/admin/signup-provisioning-requests?status=pending&kind=partner_application&limit=100');
    const partnerById = new Map((partnerList.body.requests || []).map((r) => [r.id, r]));
    expect(partnerById.get(partnerId).priority).toEqual({ level: 'high', reason: 'high_stakes_program' });
    const deviceList = await as(superAdmin).get('/api/admin/signup-provisioning-requests?status=pending&kind=device&limit=100');
    const deviceById = new Map((deviceList.body.requests || []).map((r) => [r.id, r]));
    expect(deviceById.get(oldDeviceId).priority).toEqual({ level: 'high', reason: 'waiting_7_days' });

    // A decided provisioning row carries no priority.
    const decidedProvId = await seedProvisioning({ kind: 'device', status: 'approved' });
    const decidedList = await as(superAdmin).get('/api/admin/signup-provisioning-requests?status=approved&kind=device&limit=100');
    const decidedById = new Map((decidedList.body.requests || []).map((r) => [r.id, r]));
    expect(decidedById.get(decidedProvId).priority).toBeNull();
  });

  test('855: ageSeconds is computed at read time from the submission timestamp (D-1033)', async () => {
    const threeDays = await seedAccessRequest({ capability: 'helper.offer_services', submittedDaysAgo: 3 });
    const detail = await as(superAdmin).get(`/api/admin/access-requests/${threeDays}`);
    expect(detail.status).toBe(200);
    const row = detail.body.request;
    expect(row.ageSeconds).toBeGreaterThanOrEqual(3 * 86400 - 300);
    expect(row.ageSeconds).toBeLessThanOrEqual(3 * 86400 + 300);
    // The list carries the same value: the queue rows are what the UI renders.
    const list = await as(superAdmin).get('/api/admin/access-requests?status=submitted&capability=helper.offer_services&limit=100');
    const listed = (list.body.requests || []).find((r) => r.id === threeDays);
    expect(listed).toBeTruthy();
    expect(listed.ageSeconds).toBe(row.ageSeconds);

    const twoHours = await seedProvisioning({ kind: 'device' });
    await pool.query(
      "UPDATE signup_provisioning_requests SET created_at = NOW() - INTERVAL '2 hours' WHERE id = $1",
      [twoHours],
    );
    const provList = await as(superAdmin).get('/api/admin/signup-provisioning-requests?status=pending&kind=device&limit=100');
    const provRow = (provList.body.requests || []).find((r) => r.id === twoHours);
    expect(provRow).toBeTruthy();
    expect(provRow.ageSeconds).toBeGreaterThanOrEqual(2 * 3600 - 300);
    expect(provRow.ageSeconds).toBeLessThanOrEqual(2 * 3600 + 300);
  });
});
