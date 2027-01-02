'use strict';

/**
 * adminUserAccountB6.test.js
 *
 * Behavior contract for the B6 admin-audit fix wave (user accounts + admin
 * identity):
 * - ADM-007: getUserDetail 403s for admin targets when caller isn't super-admin
 * - ADM-138: updateUserName 403s for admin targets when caller isn't super-admin
 * - ADM-038: editUserFull gates email changes (manage_admin_accounts or super)
 * - ADM-038: editUserFull resets email_verified on email change
 * - ADM-059: editUserFull rejects verification-flag flips by non-super admins
 * - ADM-109: toggleUserBan / reactivateUser revoke tokens
 * - ADM-140: updateUserProfile normalizes email + case-insensitive uniqueness
 * - ADM-171: hasGlobalGrant is the canonical adminAuth copy (delegation-aware)
 */

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
  logUserAction: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/tokenRevocationService', () => ({
  revokeAllUserTokens: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/socketService', () => ({
  broadcastToUser: jest.fn(),
  disconnectUserSockets: jest.fn(),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../middleware/requireFreshAuth', () => ({
  latestFreshAuthEvent: jest.fn().mockResolvedValue(null),
  FRESH_AUTH_TTL_MINUTES: 15,
}));
jest.mock('../services/accountDeletionGuard', () => ({
  findFinancialBlockers: jest.fn().mockResolvedValue([]),
}));
jest.mock('../utils/email', () => {
  const actual = jest.requireActual('../utils/email');
  return { ...actual, sendAdminEmailChangedEmail: jest.fn().mockResolvedValue({ success: true }) };
});
jest.mock('../utils/schemaProbe', () => ({
  tableExists: jest.fn().mockResolvedValue(true),
  columnExists: jest.fn().mockResolvedValue(true),
  probeSchema: jest.fn().mockResolvedValue({}),
  userIdEq: jest.fn((c) => `${c} = $1`),
  ACTIVE_JOB_STATUS_SQL_IN: '',
}));
jest.mock('../middleware/adminAuth', () => {
  const actual = jest.requireActual('../middleware/adminAuth');
  return { ...actual, hasGlobalGrant: jest.fn().mockResolvedValue(false) };
});

const { hasGlobalGrant } = require('../middleware/adminAuth');
const { logAdminAction } = require('../services/auditService');
const { revokeAllUserTokens } = require('../services/tokenRevocationService');
const { sendAdminEmailChangedEmail } = require('../utils/email');
const { latestFreshAuthEvent } = require('../middleware/requireFreshAuth');
const { findFinancialBlockers } = require('../services/accountDeletionGuard');
const superCtrl = require('../controllers/superAdminController');

const ADMIN_ID = '00000000-0000-4000-8000-000000000999';

const mockRes = () => {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
};

const adminReq = (overrides = {}) => ({
  params: {},
  body: {},
  query: {},
  user: { id: ADMIN_ID, role: 'admin' },
  ip: '127.0.0.1',
  get: () => null,
  ...overrides,
});

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

describe('ADM-007: getUserDetail hides admin accounts from delegated admins', () => {
  const adminTarget = {
    id: 'a1', first_name: 'A', last_name: 'B', email: 'a@x.com', role: 'admin',
    is_active: true, phone: null, created_at: new Date(), updated_at: new Date(),
    email_verified: true, is_verified: false,
  };
  test('403 when a manage_users admin requests an admin account', async () => {
    mockQuery.mockResolvedValue({ rows: [adminTarget] });
    const res = mockRes();
    await superCtrl.getUserDetail(adminReq({ params: { userId: 'a1' } }), res);
    expect(res.status).toHaveBeenCalledWith(403);
  });
  test('200 when a super-admin requests an admin account', async () => {
    mockQuery.mockResolvedValue({ rows: [adminTarget] });
    const res = mockRes();
    await superCtrl.getUserDetail(
      adminReq({ params: { userId: 'a1' }, user: { id: ADMIN_ID, role: 'super_admin' } }),
      res
    );
    expect(res.json).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalledWith(403);
  });
  test('200 when a delegated admin requests a regular user', async () => {
    mockQuery.mockResolvedValue({ rows: [{ ...adminTarget, role: 'customer' }] });
    const res = mockRes();
    await superCtrl.getUserDetail(adminReq({ params: { userId: 'u1' } }), res);
    expect(res.json).toHaveBeenCalled();
  });
});

describe('ADM-138: updateUserName guards admin targets', () => {
  test('403 when renaming an admin account as a delegated admin', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ first_name: 'A', last_name: 'B', role: 'super_admin' }] });
    const res = mockRes();
    await superCtrl.updateUserName(
      adminReq({ params: { userId: 'a1' }, body: { first_name: 'X', last_name: 'Y' } }),
      res
    );
    expect(res.status).toHaveBeenCalledWith(403);
    expect(mockQuery.mock.calls.some((c) => /UPDATE users SET first_name/i.test(c[0]))).toBe(false);
  });
});

describe('ADM-109: ban/reactivate revoke tokens', () => {
  test('toggleUserBan revokes tokens when banning', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ is_active: true, role: 'customer' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'u1' }] });
    const res = mockRes();
    await superCtrl.toggleUserBan(
      adminReq({ params: { userId: 'u1' }, body: { is_active: false, reason: 'spam' } }),
      res
    );
    expect(revokeAllUserTokens).toHaveBeenCalledWith('u1');
    expect(res.json).toHaveBeenCalled();
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'user_banned',
      client: expect.any(Object),
    }));
  });
  test('toggleUserBan does not revoke on unban (ban already revoked)', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ is_active: false, role: 'customer' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'u1' }] });
    const res = mockRes();
    await superCtrl.toggleUserBan(adminReq({ params: { userId: 'u1' }, body: { is_active: true, reason: 'appeal accepted' } }), res);
    expect(revokeAllUserTokens).not.toHaveBeenCalled();
  });
  test('explicit desired state never reverses a concurrent suspension', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ is_active: false, role: 'customer' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'u1' }] });
    const res = mockRes();
    await superCtrl.toggleUserBan(
      adminReq({ params: { userId: 'u1' }, body: { is_active: false, reason: 'bulk suspend' } }),
      res,
    );
    expect(revokeAllUserTokens).toHaveBeenCalledWith('u1');
    const updateCall = mockQuery.mock.calls.find(([sql]) => /UPDATE users SET is_active/i.test(sql));
    expect(updateCall[1][0]).toBe(false);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ is_active: false }));
  });

  // Dec 1 audit batch (B3, D-1134): revocation runs only after the CAS
  // matched, so a lost race logs nobody out.
  test('a 409 race does not revoke tokens', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('SELECT is_active, role FROM users')) {
        return { rows: [{ is_active: true, role: 'customer' }] };
      }
      if (text.includes('UPDATE users SET is_active')) return { rows: [] }; // CAS lost the race
      return { rows: [], rowCount: 0 };
    });
    const res = mockRes();
    await superCtrl.toggleUserBan(
      adminReq({ params: { userId: 'u1' }, body: { is_active: false, reason: 'spam' } }),
      res,
    );
    expect(res.status).toHaveBeenCalledWith(409);
    expect(revokeAllUserTokens).not.toHaveBeenCalled();
  });

  test('a revocation outage after a won CAS fails closed without a ban response', async () => {
    revokeAllUserTokens.mockRejectedValueOnce(
      Object.assign(new Error('revocation store down'), { code: 'token_revocation_unavailable' }));
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('SELECT is_active, role FROM users')) {
        return { rows: [{ is_active: true, role: 'customer' }] };
      }
      if (text.includes('UPDATE users SET is_active')) return { rows: [{ id: 'u1' }] };
      return { rows: [], rowCount: 0 };
    });
    const res = mockRes();
    await superCtrl.toggleUserBan(
      adminReq({ params: { userId: 'u1' }, body: { is_active: false, reason: 'spam' } }),
      res,
    );
    // The revoke throws inside the transaction, so withTransaction rolls
    // the ban back and the caller reports failure instead of a ban.
    expect(revokeAllUserTokens).toHaveBeenCalledWith('u1');
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).not.toHaveBeenCalledWith(expect.objectContaining({ is_active: false }));
  });
});

describe('ADM-140: updateUserProfile normalizes email', () => {
  test('lowercases email and checks LOWER(email) for duplicates', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ email: 'old@x.com', phone: null, bio: null, city: null, state: null, country: null, role: 'customer', preferred_language: 'en' }] }) // before (A9: role + language load first)
      .mockResolvedValueOnce({ rows: [] }) // no dup
      .mockResolvedValueOnce({ rows: [{ id: 'u1' }] }); // UPDATE RETURNING
    const res = mockRes();
    await superCtrl.updateUserProfile(
      adminReq({ params: { userId: 'u1' }, body: { email: '  FOO@X.COM ' } }),
      res
    );
    const dupCall = mockQuery.mock.calls[1];
    expect(dupCall[0]).toMatch(/LOWER\(email\)/);
    expect(dupCall[1][0]).toBe('foo@x.com');
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Object), action: 'user_profile_updated' }));
  });
});

describe('A9 (Dec 1 batch): updateUserProfile guards', () => {
  const customerRow = {
    email: 'old@x.com', phone: null, bio: null, city: null, state: null,
    country: null, role: 'customer', preferred_language: 'en',
  };

  test('403 for admin targets, no update runs', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ ...customerRow, role: 'admin' }] });
    const res = mockRes();
    await superCtrl.updateUserProfile(
      adminReq({ params: { userId: 'u1' }, body: { city: 'Paris' } }),
      res
    );
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'admin_profile_edit_forbidden' }));
    expect(mockQuery).toHaveBeenCalledTimes(1); // only the before SELECT
  });

  test('400 for a malformed email, before any query', async () => {
    const res = mockRes();
    await superCtrl.updateUserProfile(
      adminReq({ params: { userId: 'u1' }, body: { email: 'not-an-email' } }),
      res
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('email change resets email_verified, revokes tokens, invalidates sessions, notifies the old address', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [customerRow] }) // before
      .mockResolvedValueOnce({ rows: [] }) // no dup
      .mockResolvedValueOnce({ rows: [{ id: 'u1' }] }); // UPDATE RETURNING
    const res = mockRes();
    await superCtrl.updateUserProfile(
      adminReq({ params: { userId: 'u1' }, body: { email: 'new@x.com' } }),
      res
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Profile updated successfully.' }));
    expect(revokeAllUserTokens).toHaveBeenCalledWith('u1');
    const updateCall = mockQuery.mock.calls.find(([sql]) => /UPDATE users SET/.test(sql));
    expect(updateCall[0]).toMatch(/email_verified = FALSE/);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE sessions SET/.test(sql))).toBe(true);
    expect(sendAdminEmailChangedEmail).toHaveBeenCalledWith(
      'old@x.com',
      expect.objectContaining({ newEmail: 'new@x.com' })
    );
  });

  test('non-email edit does not revoke tokens or notify', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [customerRow] }) // before
      .mockResolvedValueOnce({ rows: [{ id: 'u1' }] }); // UPDATE RETURNING
    const res = mockRes();
    await superCtrl.updateUserProfile(
      adminReq({ params: { userId: 'u1' }, body: { city: 'Lyon' } }),
      res
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Profile updated successfully.' }));
    expect(revokeAllUserTokens).not.toHaveBeenCalled();
    expect(sendAdminEmailChangedEmail).not.toHaveBeenCalled();
  });
});

describe('ADM-038/ADM-059: editUserFull gates email and verification flags', () => {
  const userCtrl = require('../controllers/superAdminUserController');
  const customer = {
    id: 'u1', email: 'old@x.com', first_name: 'U', last_name: 'Ser', phone: null,
    role: 'customer', city: null, state: null, zip_code: null, country: 'US',
    latitude: null, longitude: null, logistics_role: null,
    membership_tier: null, subscription_status: 'none',
    email_verified: false, is_verified: false, background_check_passed: false,
    is_active: true,
  };
  const editReq = (body, role = 'admin') => adminReq({
    params: { userId: 'u1' },
    body,
    user: { id: ADMIN_ID, role },
    isSuper: role === 'super_admin',
  });

  test('403 when a delegated admin changes email without manage_admin_accounts', async () => {
    mockQuery.mockResolvedValue({ rows: [customer] });
    hasGlobalGrant.mockResolvedValue(false);
    const res = mockRes();
    await userCtrl.editUserFull(editReq({ email: 'evil@x.com' }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'privilege_required' }));
  });

  test('403 when a delegated admin flips email_verified', async () => {
    mockQuery.mockResolvedValue({ rows: [customer] });
    const res = mockRes();
    await userCtrl.editUserFull(editReq({ email_verified: true }), res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  test('403 when a delegated admin flips background_check_passed', async () => {
    mockQuery.mockResolvedValue({ rows: [customer] });
    const res = mockRes();
    await userCtrl.editUserFull(editReq({ background_check_passed: true }), res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  test('super-admin can change email (verified flag resets)', async () => {
    // getUserSnapshot (pre-check) + getUserSnapshot (in-txn) + dup check + update
    mockQuery
      .mockResolvedValueOnce({ rows: [customer] })
      .mockResolvedValueOnce({ rows: [customer] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValue({ rows: [] });
    const res = mockRes();
    await userCtrl.editUserFull(editReq({ email: 'new@x.com' }, 'super_admin'), res);
    // The update must force email_verified=false alongside the email change.
    const updateCall = mockQuery.mock.calls.find((c) => /UPDATE users SET/i.test(c[0]));
    expect(updateCall[0]).toMatch(/email_verified/);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });
});

describe('ADM-171: canonical hasGlobalGrant is delegation-aware', () => {
  test('superAdminUserController uses the adminAuth copy', () => {
    const src = require('fs').readFileSync(
      require('path').join(__dirname, '../controllers/superAdminUserController.js'), 'utf8'
    );
    expect(src).toMatch(/require\('\.\.\/middleware\/adminAuth'\)/);
    expect(src).not.toMatch(/FROM admin_permission_grants/);
  });
  test('investigationAccessService uses the adminAuth copy', () => {
    const src = require('fs').readFileSync(
      require('path').join(__dirname, '../services/investigationAccessService.js'), 'utf8'
    );
    expect(src).toMatch(/require\('\.\.\/middleware\/adminAuth'\)/);
    expect(src).not.toMatch(/FROM admin_permission_grants/);
  });
});

describe('A13 (Dec 1 batch): deleteUser force step-up and transactional audit', () => {
  const USER_ID = '00000000-0000-4000-8000-000000000001';
  const customerRow = {
    id: USER_ID, first_name: 'U', last_name: 'Ser', email: 'u@x.com',
    role: 'customer', deleted_at: null, deletion_scheduled_at: null, is_banned: false,
  };
  const deleteReq = (body) => adminReq({
    params: { userId: USER_ID },
    body,
    user: { id: ADMIN_ID, role: 'super_admin' },
  });
  // Mock order: user SELECT, active-jobs SELECT, pending-payments SELECT,
  // team-members count; sessions + transaction UPDATEs fall to the default.
  const queueReads = (jobs = []) => {
    mockQuery.mockResolvedValue({ rows: [] });
    mockQuery
      .mockResolvedValueOnce({ rows: [customerRow] })
      .mockResolvedValueOnce({ rows: jobs })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ count: 0 }] });
  };

  test('force delete without fresh step-up 401s and deletes nothing', async () => {
    queueReads([{ id: 1, title: 'Sink fix', status: 'in_progress' }]);
    const res = mockRes();
    await superCtrl.deleteUser(deleteReq({ reason: 'bad actor', force: true }), res);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'fresh_auth_required' }));
    expect(latestFreshAuthEvent).toHaveBeenCalledWith(ADMIN_ID, 'super_admin_delete_force');
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE users SET/.test(sql))).toBe(false);
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  test('force delete with fresh step-up proceeds and audits in the transaction', async () => {
    latestFreshAuthEvent.mockResolvedValueOnce({ id: 'evt-1' });
    queueReads([{ id: 1, title: 'Sink fix', status: 'in_progress' }]);
    const res = mockRes();
    await superCtrl.deleteUser(deleteReq({ reason: 'bad actor', force: true }), res);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('30 days'),
    }));
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE users SET/.test(sql))).toBe(true);
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      client: expect.any(Object),
      action: 'user_deletion_scheduled',
    }));
  });

  test('non-force delete with active jobs 409s without consuming step-up', async () => {
    queueReads([{ id: 1, title: 'Sink fix', status: 'in_progress' }]);
    const res = mockRes();
    await superCtrl.deleteUser(deleteReq({ reason: 'bad actor' }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ canForce: true }));
    expect(latestFreshAuthEvent).not.toHaveBeenCalled();
  });

  test('current courier custody refuses even force deletion without consuming step-up', async () => {
    findFinancialBlockers.mockResolvedValueOnce(['active_delivery_custody']);
    queueReads([]);
    const res = mockRes();
    await superCtrl.deleteUser(deleteReq({ reason: 'synthetic test', force: true }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code:'account_active_custody',canForce:false,blockers:['active_delivery_custody'] }));
    expect(latestFreshAuthEvent).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE users SET/.test(sql))).toBe(false);
  });

  test('financial blockers refuse force deletes without consuming step-up', async () => {
    findFinancialBlockers.mockResolvedValueOnce([{ kind: 'credit_balance', amount_cents: 500 }]);
    queueReads([]);
    const res = mockRes();
    await superCtrl.deleteUser(deleteReq({ reason: 'bad actor', force: true }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ canForce: false }));
    expect(latestFreshAuthEvent).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE users SET/.test(sql))).toBe(false);
  });
});

describe('A14 (Dec 1 batch): toggleUserBan explicit state + reason', () => {
  const USER_ID = '00000000-0000-4000-8000-000000000001';
  const banReq = (body) => adminReq({
    params: { userId: USER_ID },
    body,
    user: { id: ADMIN_ID, role: 'super_admin' },
  });

  test('400 when is_active is absent (no toggle-by-omission)', async () => {
    const res = mockRes();
    await superCtrl.toggleUserBan(banReq({ reason: 'spam' }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'ban_state_required' }));
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('400 when the reason is blank', async () => {
    const res = mockRes();
    await superCtrl.toggleUserBan(banReq({ is_active: false, reason: '   ' }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'ban_reason_required' }));
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('suspend with explicit false + reason audits the reason', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    mockQuery
      .mockResolvedValueOnce({ rows: [{ is_active: true, role: 'customer' }] }) // before
      .mockResolvedValueOnce({ rows: [{ id: USER_ID }] }); // CAS UPDATE RETURNING
    const res = mockRes();
    await superCtrl.toggleUserBan(banReq({ is_active: false, reason: 'Repeated spam' }), res);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ is_active: false }));
    const updateCall = mockQuery.mock.calls.find(([sql]) => /UPDATE users SET is_active/.test(sql));
    expect(updateCall[1][0]).toBe(false);
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'user_banned',
      description: 'Repeated spam',
    }));
  });

  test('reactivate with explicit true + reason', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    mockQuery
      .mockResolvedValueOnce({ rows: [{ is_active: false, role: 'customer' }] }) // before
      .mockResolvedValueOnce({ rows: [{ id: USER_ID }] }); // CAS UPDATE RETURNING
    const res = mockRes();
    await superCtrl.toggleUserBan(banReq({ is_active: true, reason: 'Appeal accepted' }), res);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ is_active: true }));
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'user_unbanned',
      description: 'Appeal accepted',
    }));
  });
});

// ─── Dec 1 audit batch A16 (D-1117) ─────────────────────────────────────────

describe('Dec 1 audit batch A16: editUserFull password step-up + revocation', () => {
  const userCtrl = require('../controllers/superAdminUserController');
  const customer = {
    id: 'u1', email: 'old@x.com', first_name: 'U', last_name: 'Ser', phone: null,
    role: 'customer', city: null, state: null, zip_code: null, country: 'US',
    latitude: null, longitude: null, logistics_role: null,
    membership_tier: null, subscription_status: 'none',
    email_verified: false, is_verified: false, background_check_passed: false,
    is_active: true,
  };
  const editReq = (body) => adminReq({
    params: { userId: 'u1' },
    body,
    user: { id: ADMIN_ID, role: 'super_admin' },
    isSuper: true,
  });
  const freshStepUp = () => latestFreshAuthEvent.mockResolvedValueOnce({
    completed_at: new Date().toISOString(), auth_hash: 'h', method: 'totp',
  });
  const updateUsersCall = () => mockQuery.mock.calls.find(([sql]) =>
    /UPDATE users SET/i.test(sql) && /password_hash/i.test(sql));

  test('password change without fresh step-up 401s and writes nothing', async () => {
    mockQuery.mockResolvedValue({ rows: [customer] });
    const res = mockRes();
    await userCtrl.editUserFull(editReq({ password: 'NewPass123!' }), res);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'fresh_auth_required' }));
    expect(revokeAllUserTokens).not.toHaveBeenCalled();
    expect(updateUsersCall()).toBeUndefined();
  });

  test('password change with fresh step-up revokes tokens before the write, invalidates sessions and revokes passkeys', async () => {
    freshStepUp();
    mockQuery.mockResolvedValue({ rows: [customer] });
    const res = mockRes();
    await userCtrl.editUserFull(editReq({ password: 'NewPass123!' }), res);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(revokeAllUserTokens).toHaveBeenCalledWith('u1');
    const updateCall = updateUsersCall();
    expect(updateCall).toBeDefined();
    // Token revocation runs before the password hash write (fail-closed
    // order: a revocation outage must block the change, see next test).
    const updateIdx = mockQuery.mock.calls.indexOf(updateCall);
    expect(revokeAllUserTokens.mock.invocationCallOrder[0])
      .toBeLessThan(mockQuery.mock.invocationCallOrder[updateIdx]);
    expect(mockQuery.mock.calls.some(([sql]) =>
      /UPDATE sessions SET is_valid = false, is_revoked = true/i.test(sql))).toBe(true);
    expect(mockQuery.mock.calls.some(([sql]) =>
      /UPDATE user_passkeys SET revoked_at = NOW\(\)/i.test(sql))).toBe(true);
    expect(mockQuery.mock.calls.some(([sql]) =>
      /UPDATE admin_passkeys SET revoked_at = NOW\(\)/i.test(sql))).toBe(true);
  });

  test('revocation outage blocks the password change with 503 and writes nothing', async () => {
    freshStepUp();
    revokeAllUserTokens.mockRejectedValueOnce(
      Object.assign(new Error('revocation store down'), { code: 'token_revocation_unavailable' }));
    mockQuery.mockResolvedValue({ rows: [customer] });
    const res = mockRes();
    await userCtrl.editUserFull(editReq({ password: 'NewPass123!' }), res);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'token_revocation_unavailable' }));
    expect(updateUsersCall()).toBeUndefined();
  });
});
