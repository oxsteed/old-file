'use strict';

/**
 * Control-state slice 4 (D-1253..D-1262): feature tiers against the real
 * database.
 *   - tier pro admits a pay-entitlement holder (paid tier, or a live
 *     trial) with no invite and no two-admin approval for that user,
 *     and denies a free user with pro_required;
 *   - tier public is open to signed-in users under the normal gates;
 *   - graduating invite_only -> pro needs two distinct admins: one
 *     approval alone changes nothing, and the proposer cannot approve;
 *   - demoting public -> pro suspends unqualified use at the gate
 *     (no grace period, no grandfathering), writes a tier_demoted
 *     audit row, notifies the identifiable affected users, and never
 *     resurrects a denied request or revokes an explicit grant;
 *   - a legal hold blocks graduation and clears only by a two-admin
 *     decision with a reason; demotion stays allowed while held;
 *   - graduation never bypasses the slice-2 Didit gate for
 *     grant-based admission at pro.
 *
 * Skips unless ACCESS_TEST_DATABASE_URL is a loopback disposable database
 * (credit_statement_test or pa_tN) that has been migrated.
 */

process.env.OTP_HMAC_SECRET = process.env.OTP_HMAC_SECRET || 'slice2-test-secret-please-change';

jest.unmock('pg');

const crypto = require('crypto');

const RAW_URL = process.env.ACCESS_TEST_DATABASE_URL || '';
function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
      && /^\/(credit_statement_test|pa_t\d+)$/.test(url.pathname);
  } catch { return false; }
}
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Slice 4 DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  process.env.DATABASE_URL = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}

jest.mock('../utils/email', () => ({
  sendEmail: jest.fn(async () => ({ success: true })),
  sendOTPEmail: jest.fn(async () => ({ success: true })),
}));

jest.setTimeout(120000);

const emailFor = (label) => `slice4-${label}-${crypto.randomUUID()}@example.invalid`;
const FEATURE = 'templates';

ddescribe('control-state slice 4 feature tiers (real database)', () => {
  let pool;
  let registry;
  let service;

  async function newUser(label, opts = {}) {
    const id = crypto.randomUUID();
    const email = emailFor(label);
    // NOTE: users.trial_ends_at defaults to now()+365 days, so a plain
    // "free" fixture must pass trialEndsAt null explicitly, or every new
    // account would hold Pro through the first-year trial (trial.js).
    const {
      role = 'customer',
      membershipTier = null,
      tier = 'free',
      subscriptionStatus = 'none',
      trialEndsAt = null,
      diditStatus = 'pending',
      diditVerifiedAt = null,
    } = opts;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active,
                          membership_tier, tier, subscription_status, trial_ends_at,
                          didit_status, didit_verified_at)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, $5, $6, $7, $8, $9, $10)`,
      [id, email, label, role, membershipTier, tier, subscriptionStatus, trialEndsAt, diditStatus, diditVerifiedAt],
    );
    return { id, email };
  }

  async function setLevel(level) {
    await pool.query('UPDATE platform_features SET access_level = $2 WHERE key = $1', [FEATURE, level]);
    registry._resetForTests();
  }

  async function getLevel() {
    const { rows } = await pool.query('SELECT access_level FROM platform_features WHERE key = $1', [FEATURE]);
    return rows[0]?.access_level;
  }

  async function grantFor(userId) {
    const { rows } = await pool.query(
      `INSERT INTO platform_feature_grants (feature_key, user_id, source)
       VALUES ($1, $2, 'admin') RETURNING id`,
      [FEATURE, userId],
    );
    registry._resetForTests();
    return rows[0].id;
  }

  async function grantCount(userId) {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM platform_feature_grants
        WHERE feature_key = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [FEATURE, userId],
    );
    return rows[0].n;
  }

  async function newRequest(userId) {
    const { rows } = await pool.query(
      `INSERT INTO platform_feature_invite_requests (feature_key, user_id, note)
       VALUES ($1, $2, 'please let me in') RETURNING id`,
      [FEATURE, userId],
    );
    return rows[0].id;
  }

  async function requestStatus(requestId) {
    const { rows } = await pool.query('SELECT status FROM platform_feature_invite_requests WHERE id = $1', [requestId]);
    return rows[0]?.status;
  }

  async function auditActions() {
    const { rows } = await pool.query(
      `SELECT action FROM admin_audit_log WHERE target_key = $1 ORDER BY created_at`,
      [FEATURE],
    );
    return rows.map((r) => r.action);
  }

  async function tierChangedNotified(userId) {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM notifications
        WHERE user_id = $1 AND type = 'access_control_grant' AND data->>'decision' = 'tier_changed'`,
      [userId],
    );
    return rows[0].n > 0;
  }

  async function proposeTierChange(adminId, level, reason) {
    return service.requestLevelChange({ key: FEATURE, level, reason, adminId });
  }

  async function graduateTo(adminA, adminB, level, reason = 'graduate for the test') {
    const { changeId } = await proposeTierChange(adminA.id, level, reason);
    await service.approveChange({ changeId, adminId: adminB.id });
  }

  beforeAll(async () => {
    pool = require('../db');
    registry = require('../services/access/featureRegistry');
    service = require('../services/access/featureAccessService');
  });

  beforeEach(() => { jest.clearAllMocks(); registry._resetForTests(); });

  test('pro tier admits a paid user and a live trial with no invite and no grant; a free user is denied', async () => {
    await setLevel('pro');
    const pro = await newUser('pro', { membershipTier: 'tier2' });
    const trial = await newUser('trial', { trialEndsAt: new Date(Date.now() + 30 * 86400e3).toISOString() });
    const free = await newUser('free');
    expect(await registry.resolveAccess(FEATURE, { id: pro.id, role: 'customer' }))
      .toMatchObject({ allowed: true, reason: 'ok', audience: 'pro' });
    expect(await registry.resolveAccess(FEATURE, { id: trial.id, role: 'customer' }))
      .toMatchObject({ allowed: true, reason: 'ok', audience: 'pro' });
    expect(await registry.resolveAccess(FEATURE, { id: free.id, role: 'customer' }))
      .toMatchObject({ allowed: false, reason: 'pro_required' });
  });

  test('public tier is open to signed-in users under the normal gates', async () => {
    await setLevel('public');
    const free = await newUser('free');
    expect(await registry.resolveAccess(FEATURE, { id: free.id, role: 'customer' }))
      .toMatchObject({ allowed: true, reason: 'ok' });
  });

  test('graduation needs two distinct admins; one approval alone changes nothing', async () => {
    await setLevel('invite_only');
    const a1 = await newUser('admin1', { role: 'admin' });
    const a2 = await newUser('admin2', { role: 'admin' });
    const free = await newUser('free');
    const { status, changeId } = await proposeTierChange(a1.id, 'pro', 'open to pro users');
    expect(status).toBe('pending_second_approval');
    expect(await getLevel()).toBe('invite_only');
    expect(await registry.resolveAccess(FEATURE, { id: free.id, role: 'customer' }))
      .toMatchObject({ allowed: false, reason: 'invite_only' });
    await expect(service.approveChange({ changeId, adminId: a1.id }))
      .rejects.toMatchObject({ code: 'access_control_self_approval_forbidden', statusCode: 403 });
    expect(await getLevel()).toBe('invite_only');
    await expect(service.approveChange({ changeId, adminId: a2.id }))
      .resolves.toMatchObject({ status: 'applied' });
    expect(await getLevel()).toBe('pro');
  });

  test('demotion suspends unqualified use with audit + notice and does not resurrect denied requests', async () => {
    await setLevel('invite_only');
    const a1 = await newUser('admin1', { role: 'admin' });
    const a2 = await newUser('admin2', { role: 'admin' });
    const deniedUser = await newUser('denied');
    const grantHolder = await newUser('holder', { diditStatus: 'verified', diditVerifiedAt: new Date().toISOString() });
    const requester = await newUser('requester');
    const free = await newUser('free');
    const pro = await newUser('pro', { membershipTier: 'tier2' });

    const deniedRequestId = await newRequest(deniedUser.id);
    await service.decideRequest({ requestId: deniedRequestId, approve: false, adminId: a1.id, note: 'not eligible' });
    expect(await requestStatus(deniedRequestId)).toBe('denied');
    await grantFor(grantHolder.id);
    const pendingRequestId = await newRequest(requester.id);

    await graduateTo(a1, a2, 'public', 'open to everyone');
    expect(await requestStatus(deniedRequestId)).toBe('denied');
    expect(await grantCount(deniedUser.id)).toBe(0);
    expect(await registry.resolveAccess(FEATURE, { id: free.id, role: 'customer' }))
      .toMatchObject({ allowed: true, reason: 'ok' });

    await graduateTo(a1, a2, 'pro', 'back to the pay tier');
    expect(await getLevel()).toBe('pro');
    // Unqualified use stops at the gate: no grace period, no grandfathering.
    expect(await registry.resolveAccess(FEATURE, { id: free.id, role: 'customer' }))
      .toMatchObject({ allowed: false, reason: 'pro_required' });
    expect(await registry.resolveAccess(FEATURE, { id: pro.id, role: 'customer' }))
      .toMatchObject({ allowed: true, reason: 'ok' });
    // The denied request stays denied and mints no grant; the explicit
    // grant survives the demotion (two-admin admission, D-1243/D-1237).
    expect(await requestStatus(deniedRequestId)).toBe('denied');
    expect(await grantCount(deniedUser.id)).toBe(0);
    expect(await grantCount(grantHolder.id)).toBe(1);
    expect(await registry.resolveAccess(FEATURE, { id: grantHolder.id, role: 'customer' }))
      .toMatchObject({ allowed: true, reason: 'ok' });
    expect(await requestStatus(pendingRequestId)).toBe('pending');
    // Audit + notice for the demotion.
    expect(await auditActions()).toContain('access_control.tier_demoted');
    expect(await tierChangedNotified(grantHolder.id)).toBe(true);
    expect(await tierChangedNotified(requester.id)).toBe(true);
    expect(await tierChangedNotified(free.id)).toBe(false);
  });

  test('a legal hold blocks graduation and clears only by two-admin decision with a reason', async () => {
    await setLevel('invite_only');
    const a1 = await newUser('admin1', { role: 'admin' });
    const a2 = await newUser('admin2', { role: 'admin' });
    await service.setLegalHold({ key: FEATURE, reason: 'counsel review pending', adminId: a1.id });
    const listed = await service.listFeatures();
    const feature = listed.features.find((f) => f.key === FEATURE);
    expect(feature.legalHold).toEqual({ held: true, reason: 'counsel review pending' });
    expect(listed.summary.legalHolds).toBeGreaterThanOrEqual(1);

    await expect(proposeTierChange(a1.id, 'pro', 'open to pro users'))
      .rejects.toMatchObject({ code: 'legal_hold_blocks_graduation', statusCode: 409 });
    // A demotion stays allowed while held.
    const demote = await proposeTierChange(a1.id, 'off', 'pause it entirely');
    expect(demote.status).toBe('pending_second_approval');
    await service.cancelChange({ changeId: demote.changeId, adminId: a1.id });

    const { clearId } = await service.proposeLegalHoldClear({ key: FEATURE, reason: 'counsel cleared it', adminId: a1.id });
    await expect(service.approveLegalHoldClear({ clearId, adminId: a1.id }))
      .rejects.toMatchObject({ code: 'access_control_self_approval_forbidden', statusCode: 403 });
    await expect(service.approveLegalHoldClear({ clearId, adminId: a2.id }))
      .resolves.toMatchObject({ status: 'applied' });
    const { rows } = await pool.query('SELECT legal_hold FROM platform_features WHERE key = $1', [FEATURE]);
    expect(rows[0].legal_hold).toBe(false);
    // Graduation works once the hold is cleared.
    await graduateTo(a1, a2, 'pro', 'open to pro users');
    expect(await getLevel()).toBe('pro');
  });

  test('graduation does not bypass the Didit gate for grant-based admission at pro', async () => {
    await setLevel('invite_only');
    const a1 = await newUser('admin1', { role: 'admin' });
    const a2 = await newUser('admin2', { role: 'admin' });
    const unverified = await newUser('unverified');
    await grantFor(unverified.id);
    await graduateTo(a1, a2, 'pro', 'open to pro users');
    expect(await registry.resolveAccess(FEATURE, { id: unverified.id, role: 'customer' }))
      .toMatchObject({ allowed: false, reason: 'identity_verification_required' });
    await pool.query(
      'UPDATE users SET didit_status = $2, didit_verified_at = $3 WHERE id = $1',
      [unverified.id, 'verified', new Date().toISOString()],
    );
    registry._resetForTests();
    expect(await registry.resolveAccess(FEATURE, { id: unverified.id, role: 'customer' }))
      .toMatchObject({ allowed: true, reason: 'ok' });
  });
});
