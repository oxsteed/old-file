'use strict';

/**
 * Control-state slice 3 (D-1243/D-1244/D-1245): two-admin sign-off for
 * access-grant requests against the real database.
 *   - first approval alone mints no grant and waits for a second admin;
 *   - the same admin cannot give the second approval, and an admin
 *     cannot approve their own access request;
 *   - the second approval activates only when the slice-2 identity gate
 *     passes; a stale Didit leaves the request awaiting_identity with
 *     both approvals standing, and a later retry activates it;
 *   - denial writes audit + notifies; revocation removes the grant;
 *   - every step writes an admin_audit_log row.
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
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Slice 3 DB tests require a loopback disposable database');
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

const emailFor = (label) => `slice3-${label}-${crypto.randomUUID()}@example.invalid`;

ddescribe('control-state slice 3 two-admin grant approvals (real database)', () => {
  let pool;
  let registry;
  let service;

  async function newUser(label, { role = 'customer', diditStatus = 'pending', diditVerifiedAt = null } = {}) {
    const id = crypto.randomUUID();
    const email = emailFor(label);
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active,
                          didit_status, didit_verified_at)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, $5, $6)`,
      [id, email, label, role, diditStatus, diditVerifiedAt],
    );
    return { id, email };
  }

  async function newRequest(userId, featureKey = 'franchise') {
    const { rows } = await pool.query(
      `INSERT INTO platform_feature_invite_requests (feature_key, user_id, note)
       VALUES ($1, $2, 'please let me in') RETURNING id`,
      [featureKey, userId],
    );
    return rows[0].id;
  }

  async function requestRow(id) {
    const { rows } = await pool.query('SELECT * FROM platform_feature_invite_requests WHERE id = $1', [id]);
    return rows[0];
  }

  async function grantCount(userId, featureKey = 'franchise') {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM platform_feature_grants
        WHERE feature_key = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [featureKey, userId],
    );
    return rows[0].n;
  }

  async function auditActions(requestId) {
    const { rows } = await pool.query(
      `SELECT action FROM admin_audit_log WHERE after_state->>'requestId' = $1 ORDER BY created_at`,
      [requestId],
    );
    return rows.map((r) => r.action);
  }

  async function notifiedDecisions(userId) {
    const { rows } = await pool.query(
      `SELECT data->>'decision' AS decision FROM notifications
        WHERE user_id = $1 AND type = 'access_control_grant' ORDER BY created_at`,
      [userId],
    );
    return rows.map((r) => r.decision);
  }

  beforeAll(async () => {
    pool = require('../db');
    registry = require('../services/access/featureRegistry');
    service = require('../services/access/featureAccessService');
  });

  beforeEach(() => { jest.clearAllMocks(); registry._resetForTests(); });

  test('first approval alone does not activate; a distinct second approval does', async () => {
    const a1 = await newUser('admin1', { role: 'admin' });
    const a2 = await newUser('admin2', { role: 'admin' });
    const user = await newUser('requester', { diditStatus: 'verified', diditVerifiedAt: new Date().toISOString() });
    const requestId = await newRequest(user.id);

    await expect(service.decideRequest({ requestId, approve: true, adminId: a1.id }))
      .resolves.toMatchObject({ status: 'pending_second_approval', approvals: 1 });
    expect(await grantCount(user.id)).toBe(0);
    const mid = await requestRow(requestId);
    expect(mid.status).toBe('pending_second_approval');
    expect(mid.first_approved_by).toBe(a1.id);
    expect(mid.first_approved_at).toBeTruthy();

    await expect(service.decideRequest({ requestId, approve: true, adminId: a2.id }))
      .resolves.toMatchObject({ status: 'approved', approvals: 2 });
    expect(await grantCount(user.id)).toBe(1);
    expect(await auditActions(requestId)).toEqual([
      'access_control.request_first_approved',
      'access_control.request_second_approved',
      'access_control.request_approved',
    ]);
    expect(await notifiedDecisions(user.id)).toEqual(['granted']);
  });

  test('second approval by the same admin and self-approval are rejected', async () => {
    const a1 = await newUser('admin1b', { role: 'admin' });
    const user = await newUser('requester2', { diditStatus: 'verified', diditVerifiedAt: new Date().toISOString() });
    const requestId = await newRequest(user.id);
    await service.decideRequest({ requestId, approve: true, adminId: a1.id });

    await expect(service.decideRequest({ requestId, approve: true, adminId: a1.id }))
      .rejects.toMatchObject({ code: 'access_control_self_approval_forbidden', statusCode: 403 });
    expect(await grantCount(user.id)).toBe(0);

    // The requesting admin approving their own access is forbidden too.
    const selfRequest = await newRequest(a1.id);
    await expect(service.decideRequest({ requestId: selfRequest, approve: true, adminId: a1.id }))
      .rejects.toMatchObject({ code: 'access_control_self_approval_forbidden', statusCode: 403 });
    expect(await grantCount(a1.id)).toBe(0);
  });

  test('stale identity blocks activation, approvals stand, a retry after re-verification activates', async () => {
    const a1 = await newUser('admin1c', { role: 'admin' });
    const a2 = await newUser('admin2c', { role: 'admin' });
    const a3 = await newUser('admin3c', { role: 'admin' });
    const user = await newUser('requester3', { diditStatus: 'verified', diditVerifiedAt: '2020-01-01T00:00:00.000Z' });
    const requestId = await newRequest(user.id);

    await service.decideRequest({ requestId, approve: true, adminId: a1.id });
    await expect(service.decideRequest({ requestId, approve: true, adminId: a2.id }))
      .resolves.toMatchObject({ status: 'awaiting_identity', identityReason: 'identity_verification_stale' });
    expect(await grantCount(user.id)).toBe(0);
    const blocked = await requestRow(requestId);
    expect(blocked.status).toBe('awaiting_identity');
    expect(blocked.first_approved_by).toBe(a1.id);
    expect(blocked.second_approved_by).toBe(a2.id);
    expect(blocked.identity_block_reason).toBe('identity_verification_stale');
    expect(await notifiedDecisions(user.id)).toEqual(['identity_blocked']);

    // The user re-verifies; a retry (no new approval consumed) activates.
    await pool.query(`UPDATE users SET didit_verified_at = NOW() WHERE id = $1`, [user.id]);
    registry._resetForTests();
    await expect(service.decideRequest({ requestId, approve: true, adminId: a3.id }))
      .resolves.toMatchObject({ status: 'approved' });
    expect(await grantCount(user.id)).toBe(1);
    const done = await requestRow(requestId);
    expect(done.first_approved_by).toBe(a1.id);
    expect(done.second_approved_by).toBe(a2.id);
    expect(done.identity_block_reason).toBeNull();
  });

  test('denial writes audit and notifies; revocation removes the grant', async () => {
    const a1 = await newUser('admin1d', { role: 'admin' });
    const a2 = await newUser('admin2d', { role: 'admin' });
    const user = await newUser('requester4', { diditStatus: 'verified', diditVerifiedAt: new Date().toISOString() });
    const deniedId = await newRequest(user.id);
    await expect(service.decideRequest({ requestId: deniedId, approve: false, adminId: a1.id, note: 'not eligible' }))
      .resolves.toMatchObject({ status: 'denied' });
    expect(await grantCount(user.id)).toBe(0);
    expect(await auditActions(deniedId)).toEqual(['access_control.request_denied']);
    expect(await notifiedDecisions(user.id)).toEqual(['denied']);

    // A granted request can be revoked by one admin (fail-closed removal).
    const grantedId = await newRequest(user.id);
    await service.decideRequest({ requestId: grantedId, approve: true, adminId: a1.id });
    await service.decideRequest({ requestId: grantedId, approve: true, adminId: a2.id });
    expect(await grantCount(user.id)).toBe(1);
    const { rows: grants } = await pool.query(
      `SELECT id FROM platform_feature_grants WHERE feature_key = 'franchise' AND user_id = $1 AND revoked_at IS NULL`,
      [user.id],
    );
    await expect(service.revokeGrant({ grantId: grants[0].id, adminId: a1.id, reason: 'access no longer needed' }))
      .resolves.toEqual({ revoked: true });
    expect(await grantCount(user.id)).toBe(0);
    // The denied request stays decided: a second decision is rejected.
    await expect(service.decideRequest({ requestId: deniedId, approve: true, adminId: a2.id }))
      .rejects.toMatchObject({ code: 'request_decided', statusCode: 409 });
  });

  test('filing a request writes an audit row', async () => {
    const user = await newUser('requester5');
    registry._resetForTests();
    const result = await service.requestInvite({ key: 'franchise', user: { id: user.id, role: 'customer' }, note: 'let me try it' });
    expect(result.status).toBe('pending');
    expect(result.requestId).toBeTruthy();
    expect(await auditActions(result.requestId)).toEqual(['access_control.request_filed']);
  });
});
