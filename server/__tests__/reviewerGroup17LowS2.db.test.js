'use strict';

/**
 * Group 17 low-severity slice S2 (2026-12-11 audit), DB half:
 * G17-A7 resubmit keeps age/priority, G17-A9 attachment restriction is
 * the case owner's act, G17-A13 duplicate links refuse longer cycles,
 * G17-A14 approving a retired capability 409s, G17-B5 own grants show
 * effective expiry, G17-B10 follow-ups carry the change note,
 * G17-B11 private-note optimistic concurrency.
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
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Group 17 low S2 DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  process.env.DATABASE_URL = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}
process.env.ACCESS_REQUESTS_ENABLED = 'true';
process.env.ACCESS_PROJECTION_ENABLED = 'true';
process.env.SIGNED_URL_SECRET = process.env.SIGNED_URL_SECRET || 'g17low-s2-test-secret';

jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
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

ddescribe('Group 17 low S2 (real database, mounted routes)', () => {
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
      [id, `g17s2-${label}-${id}@example.invalid`, label, role, mode],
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
    put: (url, body = {}) => request(app).put(url).set('x-test-user', userId).send(body),
  });

  const helperAnswers = { serviceCategories: ['plumbing'], serviceArea: { country: 'US' } };

  async function seedAccessRequest({ applicantId = null, capability = 'helper.offer_services', createdDaysAgo = 0 } = {}) {
    const applicant = applicantId || (await newUser(`seed-${crypto.randomUUID()}`));
    const { rows } = await pool.query(
      `INSERT INTO access_requests (applicant_id, capability, subject_type, subject_key, status, policy_version, answers, submitted_at, created_at)
       VALUES ($1, $2, 'self', 'self', 'submitted', 'helper-policy-1', $3::jsonb, NOW(), NOW() - ($4::int || ' days')::interval)
       RETURNING id, version`,
      [applicant, capability, JSON.stringify(helperAnswers), createdDaysAgo],
    );
    return { id: String(rows[0].id), version: rows[0].version, applicantId: applicant };
  }

  async function seedGrant({ holderId, capability = 'helper.offer_services', status = 'active', expiresAt = null }) {
    const { rows } = await pool.query(
      `INSERT INTO access_grants
         (user_id, capability, subject_type, subject_id, subject_key, status, provenance,
          granted_by, granted_at, expires_at, status_changed_at, status_changed_by,
          status_reason_code, version)
       VALUES ($1, $2, 'self', NULL, 'self', $3, 'request', $4, NOW(), $5, NOW(), $4, 'review_complete', 1)
       RETURNING id`,
      [holderId, capability, status, superAdmin, expiresAt],
    );
    return String(rows[0].id);
  }

  beforeAll(async () => {
    pool = require('../db');
    const accessRoutes = require('../routes/progressiveAccess');
    app = express();
    app.use(express.json());
    app.use('/api/me', accessRoutes.meRouter);
    app.use('/api/admin/access-requests', accessRoutes.adminRouter);
    superAdmin = await newUser('super', { role: 'super_admin' });
    reviewer = await newUser('reviewer', { role: 'admin' });
    reviewer2 = await newUser('reviewer2', { role: 'admin' });
    await grantAdminPerm(reviewer, 'review_access_requests', superAdmin);
    await grantAdminPerm(reviewer2, 'review_access_requests', superAdmin);
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  test('G17-A7: a resubmitted old case keeps its age and priority', async () => {
    // Created 40 days ago, submitted_at fresh: exactly the row a
    // resubmission leaves behind.
    const seeded = await seedAccessRequest({ createdDaysAgo: 40 });
    const detail = await as(reviewer).get(`/api/admin/access-requests/${seeded.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.request.priority).toEqual({ level: 'urgent', reason: 'waiting_30_days' });
    expect(detail.body.request.ageSeconds).toBeGreaterThan(39 * 86400);
  });

  test('G17-A9: only the case owner or a super admin toggles an attachment restriction', async () => {
    const seeded = await seedAccessRequest();
    const { rows: att } = await pool.query(
      `INSERT INTO access_request_attachments (request_id, file_name, mime_type, size_bytes, storage_key, uploaded_by)
       VALUES ($1, 'identity.pdf', 'application/pdf', 2048, 'access-requests/test/identity.pdf', $2)
       RETURNING id`,
      [seeded.id, seeded.applicantId],
    );
    const attachmentId = String(att[0].id);
    const restrict = (userId, restricted) => as(userId)
      .post(`/api/admin/access-requests/${seeded.id}/attachments/${attachmentId}/restrict`, { restricted });

    // Unclaimed: any in-scope reviewer may toggle (pool flow).
    const poolToggle = await restrict(reviewer2, true);
    expect(poolToggle.status).toBe(200);
    expect(poolToggle.body.attachment.restricted).toBe(true);
    const poolBack = await restrict(reviewer2, false);
    expect(poolBack.status).toBe(200);

    const before = await as(reviewer).get(`/api/admin/access-requests/${seeded.id}`);
    const claim = await as(reviewer)
      .post(`/api/admin/access-requests/${seeded.id}/decision`,
        { decision: 'claim', expectedVersion: before.body.request.version });
    expect(claim.status).toBe(200);
    const claimedVersion = claim.body.request.version;

    const blocked = await restrict(reviewer2, true);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('not_case_owner');

    // The blocked toggle bumped nothing and restricted nothing.
    const detail = await as(reviewer2).get(`/api/admin/access-requests/${seeded.id}`);
    expect(detail.body.request.version).toBe(claimedVersion);
    expect(detail.body.attachments[0].restricted).toBe(false);
    expect(detail.body.attachments[0].canRestrict).toBe(false);
    const ownerDetail = await as(reviewer).get(`/api/admin/access-requests/${seeded.id}`);
    expect(ownerDetail.body.attachments[0].canRestrict).toBe(true);

    const ownerToggle = await restrict(reviewer, true);
    expect(ownerToggle.status).toBe(200);
    const superToggle = await restrict(superAdmin, false);
    expect(superToggle.status).toBe(200);
    expect(superToggle.body.attachment.restricted).toBe(false);
  });

  test('G17-A13: duplicate links refuse a three-case circle', async () => {
    const a = await seedAccessRequest();
    const b = await seedAccessRequest();
    const c = await seedAccessRequest();
    const link = (from, to, version) => as(reviewer)
      .post(`/api/admin/access-requests/${from}/link-duplicate`, { duplicateOfId: to, expectedVersion: version });

    const ab = await link(a.id, b.id, a.version);
    expect(ab.status).toBe(200);
    const bc = await link(b.id, c.id, b.version);
    expect(bc.status).toBe(200);
    // C -> A would close A -> B -> C -> A.
    const ca = await link(c.id, a.id, c.version);
    expect(ca.status).toBe(409);
    expect(ca.body.code).toBe('duplicate_cycle');
    // The direct 2-cycle stays refused too.
    const ba = await link(b.id, a.id, bc.body.request.version);
    expect(ba.status).toBe(409);
    expect(ba.body.code).toBe('duplicate_cycle');
  });

  test('G17-A14: approving a retired capability 409s unknown_capability and mints no grant', async () => {
    const seeded = await seedAccessRequest({ capability: 'retired.capability' });
    const res = await as(superAdmin).post(`/api/admin/access-requests/${seeded.id}/decision`,
      { decision: 'approve', expectedVersion: seeded.version, reasonCode: 'review_complete' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('unknown_capability');
    const { rows } = await pool.query(
      'SELECT id FROM access_grants WHERE user_id = $1 AND capability = $2',
      [seeded.applicantId, 'retired.capability'],
    );
    expect(rows).toHaveLength(0);
    const { rows: req } = await pool.query('SELECT status FROM access_requests WHERE id = $1', [seeded.id]);
    expect(req[0].status).toBe('submitted');
  });

  test('G17-B5: own grants show a past-expiry stored-active grant as expired', async () => {
    const holder = await newUser('b5-holder');
    await seedGrant({ holderId: holder, expiresAt: new Date(Date.now() - 86400000) });
    await seedGrant({
      holderId: holder, capability: 'tool_owner.list_equipment',
      expiresAt: new Date(Date.now() + 86400000),
    });
    const res = await as(holder).get('/api/me/access-grants');
    expect(res.status).toBe(200);
    const past = res.body.grants.find((g) => g.capability === 'helper.offer_services');
    expect(past.status).toBe('active');
    expect(past.effective_status).toBe('expired');
    expect(past.expired).toBe(true);
    expect(past.expires_at).toBeTruthy();
    const live = res.body.grants.find((g) => g.capability === 'tool_owner.list_equipment');
    expect(live.effective_status).toBe('active');
    expect(live.expired).toBe(false);
  });

  test('G17-B10: the follow-ups queue carries the change note', async () => {
    const holder = await newUser('b10-holder');
    const grantId = await seedGrant({ holderId: holder });
    const { rows: change } = await pool.query(
      `INSERT INTO access_grant_changes
         (grant_id, user_id, capability, action, from_status, to_status, actor_id, reason_code, note)
       VALUES ($1, $2, 'helper.offer_services', 'reinstate', 'suspended', 'active', $3, 'review_complete', $4)
       RETURNING id`,
      [grantId, holder, reviewer, 'Reinstated after the holder confirmed the new service area.'],
    );
    await pool.query(
      'INSERT INTO access_grant_change_followups (change_id) VALUES ($1)',
      [change[0].id],
    );
    const queue = await as(superAdmin).get('/api/admin/access-requests/grant-changes?kind=followups&limit=100');
    expect(queue.status).toBe(200);
    const item = (queue.body.items || []).find((i) => i.grant.id === grantId);
    expect(item).toBeTruthy();
    expect(item.change.note).toBe('Reinstated after the holder confirmed the new service area.');
  });

  test('G17-B11: a stale private-note save 409s with the current note', async () => {
    const seeded = await seedAccessRequest();
    const save = (userId, body) => as(userId)
      .put(`/api/admin/access-requests/${seeded.id}/private-note`, body);

    const first = await save(reviewer, { note: 'Check the service area first.', expectedVersion: null });
    expect(first.status).toBe(200);
    expect(first.body.privateNote.version).toBe(1);

    // A second reviewer who read no note cannot create over it.
    const clobber = await save(reviewer2, { note: 'Overwrite attempt.', expectedVersion: null });
    expect(clobber.status).toBe(409);
    expect(clobber.body.code).toBe('private_note_conflict');
    expect(clobber.body.current.note).toBe('Check the service area first.');
    expect(clobber.body.current.version).toBe(1);

    const second = await save(reviewer2, { note: 'Service area confirmed.', expectedVersion: 1 });
    expect(second.status).toBe(200);
    expect(second.body.privateNote.version).toBe(2);

    // Clearing with the stale version is refused; the note survives.
    const staleClear = await save(reviewer, { note: '   ', expectedVersion: 1 });
    expect(staleClear.status).toBe(409);
    const detail = await as(reviewer).get(`/api/admin/access-requests/${seeded.id}`);
    expect(detail.body.privateNote.note).toBe('Service area confirmed.');
    expect(detail.body.privateNote.version).toBe(2);

    const cleared = await save(reviewer, { note: '   ', expectedVersion: 2 });
    expect(cleared.status).toBe(200);
    expect(cleared.body.privateNote).toBeNull();

    // Legacy callers that send no expectedVersion keep working.
    const legacy = await save(reviewer, { note: 'Legacy save.' });
    expect(legacy.status).toBe(200);
    expect(legacy.body.privateNote.note).toBe('Legacy save.');
  });
});
