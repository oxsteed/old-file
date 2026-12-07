'use strict';

// G10-8 (D-938, D-963): the OxSteed consultant cut floor — real-database
// execution tests.
//
// The floor is a platform_settings value (default 1000 bps = 10%),
// admin-adjustable through the settings change-request flow. A
// consultant saving a cut below the floor does not change their stored
// cut: it opens one pending approval request. An admin approval applies
// the requested cut and records it as the approved below-floor value;
// a denial leaves the cut alone. Every cut change is appended to
// consultant_cut_audit. At money time the effective cut is max(floor,
// stored) unless the stored cut equals the admin-approved value.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. Controllers are invoked directly (no HTTP, no rate
// limiter). Synthetic users are tagged and never deleted (shared-DB user
// deletion is broken by the migration 514 no-delete RULE).
jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');

const pool = require('../db');
const {
  upsertMyConsultantProfile,
  getMyConsultantDashboard,
  listPendingCutRequests,
  decideCutRequest,
} = require('../controllers/consultantNetworkController');
const {
  getCutFloorBps,
  effectiveCutBps,
} = require('../services/consultantCutService');
const { _clearCacheForTests: clearSettingsCache } = require('../services/platformSettingsCache');

test('consultant cut floor DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('consultant cut floor against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let consultant;
  let secondConsultant;
  let admin;

  function makeRes() {
    const res = {
      statusCode: 200,
      body: null,
      headers: {},
      setHeader(name, value) { this.headers[name.toLowerCase()] = value; return this; },
      send(payload) { this.body = payload; return this; },
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
    return res;
  }

  function call(fn, req) {
    const res = makeRes();
    return fn(req, res).then(() => res);
  }

  async function makeUser(role = 'helper') {
    const id = crypto.randomUUID();
    const label = `cutfloor-${tag}-${id.slice(0, 8)}`;
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active,
         w9_completed, didit_status, didit_verified_at, referral_code)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Cut', $3, true, true,
         false, 'pending', NULL, $4)
       RETURNING id`,
      [id, `${label}@example.test`, role, crypto.randomBytes(6).toString('hex')]
    );
    return u;
  }

  async function makeProfile(userId, cutBps = 2000) {
    await pool.query(
      `INSERT INTO consultant_contractor_profiles
         (user_id, headline, bio, specialties, languages, default_oxsteed_cut_bps, minimum_package_price_cents, approval_status, is_active)
       VALUES ($1, 'Synthetic consultant', 'Synthetic bio', ARRAY['plumbing'], ARRAY['en'], $2, 10000, 'approved', TRUE)`,
      [userId, cutBps]
    );
  }

  function saveCut(userId, cutBps, extraBody = {}) {
    return call(upsertMyConsultantProfile, {
      user: { id: userId },
      body: {
        headline: 'Synthetic consultant',
        bio: 'Synthetic bio',
        specialties: ['plumbing'],
        languages: ['en'],
        default_oxsteed_cut_bps: String(cutBps),
        minimum_package_price_cents: '10000',
        ...extraBody,
      },
    });
  }

  async function readProfile(userId) {
    const { rows: [p] } = await pool.query(
      `SELECT default_oxsteed_cut_bps, cut_below_floor_approved_bps
         FROM consultant_contractor_profiles WHERE user_id = $1`,
      [userId]
    );
    return p;
  }

  async function auditRows(userId) {
    const { rows } = await pool.query(
      `SELECT action, previous_bps, new_bps FROM consultant_cut_audit
        WHERE consultant_id = $1 ORDER BY created_at ASC, id ASC`,
      [userId]
    );
    return rows;
  }

  beforeAll(async () => {
    consultant = await makeUser('helper');
    secondConsultant = await makeUser('helper');
    admin = await makeUser('super_admin');
    await makeProfile(consultant.id, 2000);
    await makeProfile(secondConsultant.id, 2000);
    clearSettingsCache();
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM consultant_cut_audit WHERE consultant_id IN ($1, $2)`, [consultant.id, secondConsultant.id]);
    await pool.query(`DELETE FROM consultant_cut_requests WHERE consultant_id IN ($1, $2)`, [consultant.id, secondConsultant.id]);
    await pool.query(`DELETE FROM consultant_contractor_profiles WHERE user_id IN ($1, $2)`, [consultant.id, secondConsultant.id]);
    await pool.query(
      `UPDATE platform_settings SET value = '1000' WHERE key = 'consultant_oxsteed_cut_floor_bps'`
    );
    clearSettingsCache();
    await pool.end();
  });

  test('floor defaults to 1000 bps and follows the platform setting', async () => {
    expect(await getCutFloorBps()).toBe(1000);
    await pool.query(
      `UPDATE platform_settings SET value = '1500' WHERE key = 'consultant_oxsteed_cut_floor_bps'`
    );
    clearSettingsCache();
    expect(await getCutFloorBps()).toBe(1500);
    await pool.query(
      `UPDATE platform_settings SET value = '1000' WHERE key = 'consultant_oxsteed_cut_floor_bps'`
    );
    clearSettingsCache();
    expect(await getCutFloorBps()).toBe(1000);
  });

  test('effective cut: grandfathered 0 pays the floor, an approved exception pays what was approved', () => {
    expect(effectiveCutBps(0, 1000, null)).toBe(1000);
    expect(effectiveCutBps(500, 1000, null)).toBe(1000);
    expect(effectiveCutBps(2000, 1000, null)).toBe(2000);
    expect(effectiveCutBps(500, 1000, 500)).toBe(500);
    // A later self-service change to a different cut loses the exemption.
    expect(effectiveCutBps(1500, 1000, 500)).toBe(1500);
    expect(effectiveCutBps(null, 1000, null)).toBe(1000);
  });

  test('below-floor save opens one pending request and leaves the stored cut alone', async () => {
    const res = await saveCut(consultant.id, 500, { cut_request_reason: 'Loyal client, thin margin' });
    expect(res.statusCode).toBe(202);
    expect(res.body.pendingCutRequest).toMatchObject({
      requested_cut_bps: 500,
      status: 'pending',
    });
    const profile = await readProfile(consultant.id);
    expect(profile.default_oxsteed_cut_bps).toBe(2000);
    expect(profile.cut_below_floor_approved_bps).toBeNull();

    // A repeat save refreshes the one open request instead of stacking.
    const again = await saveCut(consultant.id, 300);
    expect(again.statusCode).toBe(202);
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM consultant_cut_requests WHERE consultant_id = $1 AND status = 'pending'`,
      [consultant.id]
    );
    expect(rows[0].n).toBe(1);
    const { rows: [req] } = await pool.query(
      `SELECT requested_cut_bps FROM consultant_cut_requests WHERE consultant_id = $1 AND status = 'pending'`,
      [consultant.id]
    );
    expect(req.requested_cut_bps).toBe(300);

    const audit = await auditRows(consultant.id);
    expect(audit.filter((r) => r.action === 'cut_requested')).toHaveLength(2);
    expect(audit[0]).toMatchObject({ previous_bps: 2000, new_bps: 500 });

    // D-1444: the standalone /pricing-summary endpoint is deleted (D-1430);
    // the same pricingSummary rides on the consultant dashboard payload.
    const summary = await call(getMyConsultantDashboard, { user: { id: consultant.id } });
    expect(summary.statusCode).toBe(200);
    expect(summary.body.pricingSummary).toMatchObject({
      default_oxsteed_cut_bps: 2000,
      cut_floor_bps: 1000,
      effective_cut_bps: 2000,
    });
    expect(summary.body.pricingSummary.pending_cut_request.requested_cut_bps).toBe(300);
  });

  test('admin approves: the requested cut applies and the money path honors it', async () => {
    const { rows: [pending] } = await pool.query(
      `SELECT id FROM consultant_cut_requests WHERE consultant_id = $1 AND status = 'pending'`,
      [consultant.id]
    );
    const res = await call(decideCutRequest, {
      user: { id: admin.id, role: 'super_admin' },
      params: { requestId: String(pending.id) },
      body: { action: 'approve', note: 'Approved for this client' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.request.status).toBe('approved');
    const profile = await readProfile(consultant.id);
    expect(profile.default_oxsteed_cut_bps).toBe(300);
    expect(profile.cut_below_floor_approved_bps).toBe(300);
    expect(effectiveCutBps(profile.default_oxsteed_cut_bps, 1000, profile.cut_below_floor_approved_bps)).toBe(300);

    const audit = await auditRows(consultant.id);
    expect(audit[audit.length - 1]).toMatchObject({ action: 'cut_approved', previous_bps: 2000, new_bps: 300 });
    const { rows: adminRows } = await pool.query(
      `SELECT action FROM admin_audit_log WHERE target_id = $1 AND action = 'consultant_cut_approved'`,
      [consultant.id]
    );
    expect(adminRows.length).toBe(1);

    // Deciding the same request again is a conflict, not a second apply.
    const again = await call(decideCutRequest, {
      user: { id: admin.id, role: 'super_admin' },
      params: { requestId: String(pending.id) },
      body: { action: 'approve' },
    });
    expect(again.statusCode).toBe(409);

    // D-1444: the standalone /pricing-summary endpoint is deleted (D-1430);
    // the same pricingSummary rides on the consultant dashboard payload.
    const summary = await call(getMyConsultantDashboard, { user: { id: consultant.id } });
    expect(summary.body.pricingSummary).toMatchObject({
      default_oxsteed_cut_bps: 300,
      effective_cut_bps: 300,
      pending_cut_request: null,
    });
  });

  test('at-floor and above-floor saves apply, clear the exemption, and audit', async () => {
    const res = await saveCut(consultant.id, 1200);
    expect(res.statusCode).toBe(200);
    expect(res.body.profile.default_oxsteed_cut_bps).toBe(1200);
    const profile = await readProfile(consultant.id);
    expect(profile.cut_below_floor_approved_bps).toBeNull();
    const audit = await auditRows(consultant.id);
    expect(audit[audit.length - 1]).toMatchObject({ action: 'cut_set', previous_bps: 300, new_bps: 1200 });
  });

  test('admin denies: the cut stays, the request closes, the denial audits', async () => {
    const res = await saveCut(secondConsultant.id, 0);
    expect(res.statusCode).toBe(202);
    const { rows: [pending] } = await pool.query(
      `SELECT id FROM consultant_cut_requests WHERE consultant_id = $1 AND status = 'pending'`,
      [secondConsultant.id]
    );
    const list = await call(listPendingCutRequests, { user: { id: admin.id, role: 'super_admin' } });
    expect(list.statusCode).toBe(200);
    expect(list.body.requests.map((r) => String(r.id))).toContain(String(pending.id));

    const denied = await call(decideCutRequest, {
      user: { id: admin.id, role: 'super_admin' },
      params: { requestId: String(pending.id) },
      body: { action: 'deny', note: 'Floor holds for now' },
    });
    expect(denied.statusCode).toBe(200);
    expect(denied.body.request.status).toBe('denied');
    const profile = await readProfile(secondConsultant.id);
    expect(profile.default_oxsteed_cut_bps).toBe(2000);
    const audit = await auditRows(secondConsultant.id);
    expect(audit[audit.length - 1]).toMatchObject({ action: 'cut_denied', previous_bps: 2000, new_bps: 2000 });
  });
});
