'use strict';

/**
 * ADMIN-A4 (Emile approved 2026-12-11): restore the lone-super-admin
 * exception. While exactly one active super-admin exists, that lone
 * super-admin may approve their own admin-account request with a fresh
 * step-up proof, audit-marked self-approved. The exception is derived
 * from the live active count at approval time, so it snaps back
 * automatically when a second super-admin joins. The
 * last-active-super-admin disable/demote lock stays absolute.
 *
 * Unit/mock only: the pool, transaction wrapper, and audit writer are
 * faked; no database is touched.
 */

const mockState = {
  activeSuperAdmins: 1,
  request: null,
  audit: [],
  createdUser: null,
  updatedRequest: null,
};

jest.mock('../db', () => ({}));
jest.mock('../utils/transaction', () => ({
  withTransaction: async (_pool, fn) => fn(mockState.client),
}));
jest.mock('../services/auditService', () => ({
  logAdminAction: async (entry) => { mockState.audit.push(entry); },
}));
jest.mock('../services/superAdminLifecycleNotifications', () => ({
  notifyForApprovedRequest: async () => ({ notified: 0 }),
  notifySuperAdminsOfPendingRequest: async () => ({ notified: 0 }),
  notifySuperAdminsOfBreakGlass: async () => ({ notified: 0 }),
}));

const LONE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';

function makeClient() {
  return {
    query: async (sql, params) => {
      if (sql.includes('FROM admin_account_requests') && sql.includes('FOR UPDATE')) {
        return { rows: mockState.request ? [{ ...mockState.request }] : [] };
      }
      if (sql.includes("COUNT(*)::int AS n FROM users WHERE role = 'super_admin' AND is_active = TRUE AND id <>")) {
        // assertNotLastActiveSuperAdmin: others besides the target.
        return { rows: [{ n: Math.max(0, mockState.activeSuperAdmins - 1) }] };
      }
      if (sql.includes("COUNT(*)::int AS n FROM users WHERE role = 'super_admin'")) {
        return { rows: [{ n: mockState.activeSuperAdmins }] };
      }
      if (sql.includes('SELECT id, role, is_active FROM users WHERE id = $1')) {
        return { rows: [{ id: params[0], role: 'super_admin', is_active: true }] };
      }
      if (sql.includes('admin_account_request_break_glass')) {
        return { rows: [] };
      }
      if (sql.includes('SELECT id FROM users WHERE email = $1')) {
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO users')) {
        mockState.createdUser = {
          id: '33333333-3333-4333-8333-333333333333',
          email: params[0],
          role: params[4],
          is_active: true,
        };
        return { rows: [mockState.createdUser] };
      }
      if (sql.includes("SELECT id, role, email, is_active FROM users WHERE id = $1 AND role = 'super_admin'")) {
        return {
          rows: [{
            id: params[0], role: 'super_admin', email: 'lone@example.invalid', is_active: true,
          }],
        };
      }
      if (sql.includes('UPDATE admin_account_requests')) {
        mockState.updatedRequest = {
          ...mockState.request,
          status: 'approved',
          decided_by: params[1],
          self_approved: params[2],
          result_user_id: params[3],
        };
        return { rows: [mockState.updatedRequest] };
      }
      throw new Error(`Unexpected query in fake client: ${sql.slice(0, 120)}`);
    },
  };
}

const { approveRequest } = require('../services/adminAccountRequestService');

function pendingCreate(requestedBy = LONE_ID) {
  return {
    id: 'req-1',
    action_type: 'create_admin_account',
    payload: {
      email: 'new-admin@example.invalid',
      first_name: 'New',
      last_name: 'Admin',
      role: 'admin',
      password_hash: 'hashed',
    },
    requested_by: requestedBy,
    status: 'pending',
    expires_at: new Date(Date.now() + 86400000).toISOString(),
  };
}

const freshAuth = { completedAt: new Date().toISOString(), method: 'totp' };

beforeEach(() => {
  mockState.activeSuperAdmins = 1;
  mockState.request = pendingCreate();
  mockState.audit = [];
  mockState.createdUser = null;
  mockState.updatedRequest = null;
  mockState.client = makeClient();
  // The post-commit lifecycle notification is best-effort in the service
  // but reaches for the pool; keep it hermetic.
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('ADMIN-A4 lone-super-admin exception', () => {
  test('lone super-admin may self-approve with fresh step-up, audit-marked', async () => {
    const result = await approveRequest({
      requestId: 'req-1', approverId: LONE_ID, freshAuth, req: {},
    });
    expect(result.status).toBe('approved');
    expect(result.self_approved).toBe(true);
    expect(mockState.createdUser).not.toBeNull();
    const approvalAudit = mockState.audit.find((e) => e.action === 'admin_account_request_approved');
    expect(approvalAudit).toBeDefined();
    expect(approvalAudit.after.self_approved).toBe(true);
    expect(approvalAudit.description).toContain('self-approved: only one active super-admin');
    const createdAudit = mockState.audit.find((e) => e.action === 'admin_account_created');
    expect(createdAudit.after.self_approved).toBe(true);
  });

  test('self-approval is denied once a second super-admin exists (snap-back)', async () => {
    mockState.activeSuperAdmins = 2;
    await expect(approveRequest({
      requestId: 'req-1', approverId: LONE_ID, freshAuth, req: {},
    })).rejects.toMatchObject({
      code: 'admin_account_second_approver_required', statusCode: 403,
    });
    expect(mockState.createdUser).toBeNull();
  });

  test('lone self-approval without fresh step-up is denied', async () => {
    await expect(approveRequest({
      requestId: 'req-1', approverId: LONE_ID, freshAuth: null, req: {},
    })).rejects.toMatchObject({
      code: 'admin_account_self_approval_stepup_required', statusCode: 401,
    });
    expect(mockState.createdUser).toBeNull();
  });

  test('a distinct second super-admin still approves normally, not self-approved', async () => {
    mockState.activeSuperAdmins = 2;
    const result = await approveRequest({
      requestId: 'req-1', approverId: OTHER_ID, freshAuth, req: {},
    });
    expect(result.status).toBe('approved');
    expect(result.self_approved).toBe(false);
  });

  test('last active super-admin can never be disabled, even by lone self-approval', async () => {
    mockState.request = {
      id: 'req-2',
      action_type: 'disable_super_admin',
      payload: { user_id: LONE_ID, reason: 'test' },
      requested_by: LONE_ID,
      status: 'pending',
      expires_at: new Date(Date.now() + 86400000).toISOString(),
    };
    await expect(approveRequest({
      requestId: 'req-2', approverId: LONE_ID, freshAuth, req: {},
    })).rejects.toMatchObject({ code: 'last_super_admin' });
  });
});
