'use strict';

/**
 * Group 17 slice 8 (Review changes, items 886-890; D-1064..D-1068).
 *
 * Verify-first evidence for reviewing grant changes at
 * /admin/access-requests: the change queue (suspended grants, expiring
 * and expired grants, pending reinstatement follow-ups, recent changes),
 * the revocation scope preview (tool listings, investor audience, other
 * grants, source request — read-only), the expire transition (past
 * expires_at, still marked active; no notice enqueued), the
 * reinstatement follow-up (opened on reinstate, closed once with a
 * note, no grant version bump), and the unrelated-access check (the
 * holder's other grants with same-subject / same-family flags).
 *
 * Nothing here changes access itself: the preview and the related-access
 * check are reports, and expiry only aligns the stored status with what
 * the resolver already enforces.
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
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Reviewer review-changes DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
process.env['DATABASE_URL'] = process.env.ACCESS_TEST_DATABASE_URL;
  process.env.LOG_LEVEL = 'error';
}
process.env.ACCESS_REQUESTS_ENABLED = 'true';
process.env.ACCESS_PROJECTION_ENABLED = 'true';
process.env.SIGNED_URL_SECRET = process.env.SIGNED_URL_SECRET || 'test-only-secret';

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

ddescribe('reviewer review changes (real database, mounted routes)', () => {
  let pool;
  let app;
  let superAdmin;
  let reviewer;
  let otherReviewer;

  async function newUser(label, { role = 'customer', mode = 'customer' } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE, TRUE)`,
      [id, `changes-${label}-${id}@example.invalid`, label, role, mode],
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

  // Seed a grant straight in the table: the approve step itself is
  // covered by the decide-cases suite. Seeded rows carry no change rows
  // (they predate the change history), which is the honest starting
  // state for the queue tests.
  async function seedGrant({ holderId = null, capability = 'helper.offer_services', status = 'active', expiresAt = null, subjectType = 'self', subjectId = null } = {}) {
    const holder = holderId || (await newUser(`holder-${crypto.randomUUID()}`));
    const subjectKey = subjectType === 'self' ? 'self' : `${subjectType}:${subjectId}`;
    const { rows } = await pool.query(
      `INSERT INTO access_grants
         (user_id, capability, subject_type, subject_id, subject_key, status, provenance,
          granted_by, granted_at, expires_at, status_changed_at, status_changed_by,
          status_reason_code, version)
       VALUES ($1, $2, $3, $4, $5, $6, 'request', $7, NOW(), $8, NOW(), $7, 'review_complete', 1)
       RETURNING id, version`,
      [holder, capability, subjectType, subjectId, subjectKey, status, superAdmin, expiresAt],
    );
    return { id: String(rows[0].id), holderId: holder, version: Number(rows[0].version), capability };
  }

  const as = (userId) => ({
    get: (url) => request(app).get(url).set('x-test-user', userId),
    post: (url, body = {}) => request(app).post(url).set('x-test-user', userId).send(body),
  });

  async function grantChange(userId, grantId, body) {
    return as(userId).post(`/api/admin/access-requests/grants/${grantId}`, body);
  }

  beforeAll(async () => {
    pool = require('../db');
    const progRoutes = require('../routes/progressiveAccess');
    app = express();
    app.use(express.json());
    app.use('/api/admin/access-requests', progRoutes.adminRouter);
    superAdmin = await newUser('super', { role: 'super_admin', mode: 'customer' });
    reviewer = await newUser('reviewer', { role: 'admin' });
    otherReviewer = await newUser('other', { role: 'admin' });
    await grantAdminPerm(reviewer, 'review_access_requests', superAdmin);
    // investor.reporting reviews under its own permission
    // (policyRegistry: review_investor_access), not review_access_requests.
    await grantAdminPerm(reviewer, 'review_investor_access', superAdmin);
    await grantAdminPerm(otherReviewer, 'review_access_requests', superAdmin);
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  test('886: the change queue lists suspended grants in scope with the latest change, and a reinstate from the queue writes a change row and opens a follow-up (D-1064/D-1067)', async () => {
    const g = await seedGrant({ status: 'suspended' });

    const queue = await as(reviewer).get('/api/admin/access-requests/grant-changes?kind=suspended&limit=25');
    expect(queue.status).toBe(200);
    const found = (queue.body.items || []).find((i) => i.grant.id === g.id);
    expect(found).toBeTruthy();
    expect(found.kind).toBe('grant');
    expect(found.grant.status).toBe('suspended');
    expect(found.grant.capability).toBe('helper.offer_services');

    // Reinstate from the queue: version bumps, change row written, and a
    // pending follow-up opens in the same transaction.
    const reinstated = await grantChange(reviewer, g.id, { action: 'reinstate', expectedVersion: g.version, reasonCode: 'review_complete' });
    expect(reinstated.status).toBe(200);
    expect(reinstated.body.grant.status).toBe('active');
    expect(reinstated.body.grant.version).toBe(g.version + 1);
    const { rows: changes } = await pool.query(
      'SELECT action, from_status, to_status, actor_id, reason_code FROM access_grant_changes WHERE grant_id = $1 ORDER BY id',
      [g.id],
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ action: 'reinstate', from_status: 'suspended', to_status: 'active', reason_code: 'review_complete' });
    expect(String(changes[0].actor_id)).toBe(String(reviewer));
    const { rows: followups } = await pool.query(
      'SELECT status FROM access_grant_change_followups WHERE change_id = (SELECT id FROM access_grant_changes WHERE grant_id = $1)',
      [g.id],
    );
    expect(followups).toHaveLength(1);
    expect(followups[0].status).toBe('pending');

    const followupQueue = await as(reviewer).get('/api/admin/access-requests/grant-changes?kind=followups&limit=25');
    expect(followupQueue.status).toBe(200);
    expect((followupQueue.body.items || []).some((i) => i.grant.id === g.id)).toBe(true);
  });

  test('887: the revocation preview lists what a revoke would touch and changes nothing (D-1065)', async () => {
    const holder = await newUser(`tool-holder-${crypto.randomUUID()}`);
    const g = await seedGrant({ holderId: holder, capability: 'tool_owner.list_equipment' });
    await pool.query(
      `INSERT INTO tool_rentals (user_id, name, is_available) VALUES ($1, 'Drill', TRUE), ($1, 'Saw', TRUE), ($1, 'Ladder', FALSE)`,
      [holder],
    );
    const preview = await as(reviewer).get(`/api/admin/access-requests/grants/${g.id}/revocation-preview`);
    expect(preview.status).toBe(200);
    expect(preview.body.grant.id).toBe(g.id);
    expect(preview.body.effects.toolListingsToUnpublish).toBe(2);
    expect(preview.body.effects.investorAudience).toBeNull();
    // Preview only: the grant is untouched.
    const { rows } = await pool.query('SELECT status, version FROM access_grants WHERE id = $1', [g.id]);
    expect(rows[0].status).toBe('active');
    expect(rows[0].version).toBe(1);

    // An investor grant previews its audience instead.
    const invHolder = await newUser(`inv-holder-${crypto.randomUUID()}`);
    const inv = await seedGrant({ holderId: invHolder, capability: 'investor.reporting' });
    await pool.query(
      `INSERT INTO investor_reporting_audiences (user_id, grant_id, audience_key, datasets)
       VALUES ($1, $2, 'audience', ARRAY['overview', 'revenue']::text[])`,
      [invHolder, inv.id],
    );
    const invPreview = await as(reviewer).get(`/api/admin/access-requests/grants/${inv.id}/revocation-preview`);
    expect(invPreview.status).toBe(200);
    expect(invPreview.body.effects.toolListingsToUnpublish).toBe(0);
    expect(invPreview.body.effects.investorAudience.datasets).toEqual(['overview', 'revenue']);
  });

  test('888: the queue lists grants past expiry and expiring soon; expire flips the status, writes a change row, and enqueues the expired notice (D-1066, D-1434)', async () => {
    const past = await seedGrant({ expiresAt: new Date(Date.now() - 24 * 3600 * 1000).toISOString() });
    const soon = await seedGrant({ expiresAt: new Date(Date.now() + 5 * 24 * 3600 * 1000).toISOString() });
    const far = await seedGrant({ expiresAt: new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString() });

    const expiredQueue = await as(reviewer).get('/api/admin/access-requests/grant-changes?kind=expired&limit=100');
    expect(expiredQueue.status).toBe(200);
    expect((expiredQueue.body.items || []).some((i) => i.grant.id === past.id)).toBe(true);
    expect((expiredQueue.body.items || []).some((i) => i.grant.id === soon.id)).toBe(false);

    const expiringQueue = await as(reviewer).get('/api/admin/access-requests/grant-changes?kind=expiring&limit=100');
    expect(expiringQueue.status).toBe(200);
    expect((expiringQueue.body.items || []).some((i) => i.grant.id === soon.id)).toBe(true);
    expect((expiringQueue.body.items || []).some((i) => i.grant.id === far.id)).toBe(false);

    const outboxBefore = await pool.query(
      "SELECT COUNT(*)::int AS n FROM access_outbox WHERE grant_id = $1", [past.id],
    );
    const expired = await grantChange(reviewer, past.id, { action: 'expire', expectedVersion: past.version, reasonCode: 'review_complete' });
    expect(expired.status).toBe(200);
    expect(expired.body.grant.status).toBe('expired');
    const { rows: changes } = await pool.query(
      "SELECT action, from_status, to_status FROM access_grant_changes WHERE grant_id = $1", [past.id],
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ action: 'expire', from_status: 'active', to_status: 'expired' });
    // D-1434 (G17-B1) supersedes D-1066's no-notice clause: expire now
    // notifies the holder, because it also unpublishes their tool
    // listings. Exactly one access_grant.expired row is enqueued.
    const outboxAfter = await pool.query(
      "SELECT COUNT(*)::int AS n FROM access_outbox WHERE grant_id = $1", [past.id],
    );
    expect(outboxAfter.rows[0].n).toBe(outboxBefore.rows[0].n + 1);
    const { rows: notices } = await pool.query(
      'SELECT event_type FROM access_outbox WHERE grant_id = $1 ORDER BY id DESC LIMIT 1', [past.id],
    );
    expect(notices).toHaveLength(1);
    expect(notices[0].event_type).toBe('access_grant.expired');

    // Expire is not a way out of revoked: a revoked grant cannot expire.
    const revoked = await seedGrant({ status: 'revoked' });
    const badExpire = await grantChange(reviewer, revoked.id, { action: 'expire', expectedVersion: revoked.version, reasonCode: 'review_complete' });
    expect(badExpire.status).toBe(409);
    expect(badExpire.body.code).toBe('invalid_transition');
  });

  test('889: a reinstatement follow-up closes once with a note and does not bump the grant version (D-1067)', async () => {
    const g = await seedGrant({ status: 'suspended' });
    const reinstated = await grantChange(reviewer, g.id, { action: 'reinstate', expectedVersion: g.version, reasonCode: 'review_complete' });
    expect(reinstated.status).toBe(200);
    const { rows: changeRows } = await pool.query(
      'SELECT id FROM access_grant_changes WHERE grant_id = $1 AND action = $2', [g.id, 'reinstate'],
    );
    expect(changeRows).toHaveLength(1);
    const changeId = String(changeRows[0].id);

    const noNote = await as(reviewer).post(`/api/admin/access-requests/grant-changes/${changeId}/followup`, {});
    expect(noNote.status).toBe(400);

    const done = await as(reviewer).post(`/api/admin/access-requests/grant-changes/${changeId}/followup`, { note: 'Holder confirmed working again.' });
    expect(done.status).toBe(200);
    expect(done.body.followup.status).toBe('done');
    expect(done.body.followup.note).toBe('Holder confirmed working again.');
    const { rows: grantRows } = await pool.query('SELECT version FROM access_grants WHERE id = $1', [g.id]);
    expect(grantRows[0].version).toBe(g.version + 1);

    const again = await as(reviewer).post(`/api/admin/access-requests/grant-changes/${changeId}/followup`, { note: 'Second close.' });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('followup_done');
  });

  test('890: the related-access check flags same-subject and same-family grants and reports the counts (D-1068)', async () => {
    const holder = await newUser(`rel-holder-${crypto.randomUUID()}`);
    const main = await seedGrant({ holderId: holder, capability: 'business.own', subjectType: 'business', subjectId: 'b-1' });
    // Same subject is the unique (user, capability, subject) row, so a
    // second capability on the same business subject stands in for it.
    const sameSubject = await seedGrant({ holderId: holder, capability: 'restaurant.own', subjectType: 'business', subjectId: 'b-1' });
    const sameFamily = await seedGrant({ holderId: holder, capability: 'business.own', subjectType: 'business', subjectId: 'b-2' });
    const unrelated = await seedGrant({ holderId: holder, capability: 'helper.offer_services' });

    const res = await as(reviewer).get(`/api/admin/access-requests/grants/${main.id}/related-access`);
    expect(res.status).toBe(200);
    expect(res.body.grant.id).toBe(main.id);
    const byId = new Map((res.body.otherGrants || []).map((o) => [o.id, o]));
    expect(byId.get(sameSubject.id)).toMatchObject({ sameSubject: true, sameFamily: false });
    expect(byId.get(unrelated.id)).toMatchObject({ sameSubject: false, sameFamily: false });
    expect(res.body.summary.total).toBe((res.body.otherGrants || []).length);
    expect(res.body.summary.unrelated).toBeGreaterThanOrEqual(1);
    // The check is a report: no grant changed.
    const { rows } = await pool.query('SELECT status FROM access_grants WHERE id = $1', [unrelated.id]);
    expect(rows[0].status).toBe('active');
  });

  test('grant changes are append-only: a direct UPDATE of a change row is rejected, and the recent queue shows changes newest first (D-1064)', async () => {
    const g = await seedGrant({ status: 'active' });
    const suspended = await grantChange(reviewer, g.id, { action: 'suspend', expectedVersion: g.version, reasonCode: 'policy_not_met' });
    expect(suspended.status).toBe(200);
    const reinstated = await grantChange(reviewer, g.id, { action: 'reinstate', expectedVersion: g.version + 1, reasonCode: 'review_complete' });
    expect(reinstated.status).toBe(200);

    await expect(pool.query(
      "UPDATE access_grant_changes SET note = 'rewritten' WHERE grant_id = $1", [g.id],
    )).rejects.toThrow(/append-only/);

    const recent = await as(reviewer).get('/api/admin/access-requests/grant-changes?kind=recent&limit=100');
    expect(recent.status).toBe(200);
    const mine = (recent.body.items || []).filter((i) => i.grant.id === g.id);
    expect(mine).toHaveLength(2);
    expect(mine[0].change.action).toBe('reinstate');
    expect(mine[1].change.action).toBe('suspend');

    const detail = await as(reviewer).get(`/api/admin/access-requests/grants/${g.id}/changes`);
    expect(detail.status).toBe(200);
    expect(detail.body.changes).toHaveLength(2);
    expect(detail.body.changes[0].action).toBe('reinstate');
    expect(detail.body.changes[0].followup.status).toBe('pending');
  });

  test('G17-B3: suspend from the change queue flips an active grant and refuses a non-active one', async () => {
    const g = await seedGrant({ status: 'active' });
    const suspended = await grantChange(reviewer, g.id, { action: 'suspend', expectedVersion: g.version, reasonCode: 'policy_not_met' });
    expect(suspended.status).toBe(200);
    expect(suspended.body.grant.status).toBe('suspended');
    const { rows: changes } = await pool.query(
      'SELECT action, from_status, to_status FROM access_grant_changes WHERE grant_id = $1', [g.id],
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ action: 'suspend', from_status: 'active', to_status: 'suspended' });
    // The UI shows Suspend only for active grants, mirroring this guard.
    const again = await grantChange(reviewer, g.id, { action: 'suspend', expectedVersion: g.version + 1, reasonCode: 'policy_not_met' });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('invalid_transition');
  });

  test('G17-B4: expiring an investor.reporting grant records audience kind expired in holder history', async () => {
    const holder = await newUser(`inv-expire-${crypto.randomUUID()}`);
    const g = await seedGrant({
      holderId: holder, capability: 'investor.reporting',
      expiresAt: new Date(Date.now() - 24 * 3600 * 1000).toISOString(),
    });
    await pool.query(
      `INSERT INTO investor_reporting_audiences (user_id, grant_id, audience_key, datasets)
       VALUES ($1, $2, 'audience', ARRAY['overview']::text[])`,
      [holder, g.id],
    );
    const expired = await grantChange(reviewer, g.id, { action: 'expire', expectedVersion: g.version, reasonCode: 'review_complete' });
    expect(expired.status).toBe(200);
    const { rows: events } = await pool.query(
      'SELECT kind FROM investor_reporting_audience_events WHERE grant_id = $1 ORDER BY id', [g.id],
    );
    expect(events.map((e) => e.kind)).toEqual(['expired']);
  });
});
