'use strict';

// ADMIN-A5 (D-1970): filing an admin account request notifies every other
// active super-admin (in-app + email via super_admin_lifecycle), with a
// safe summary only. The payload (password_hash on creates) must never
// reach a notification, and a duplicate 409 must not notify.

const mockDbQuery = jest.fn();
const mockClientQuery = jest.fn();
const mockSendNotification = jest.fn();

jest.mock('../db', () => ({ query: (...args) => mockDbQuery(...args) }));
jest.mock('../services/notificationService', () => ({
  sendNotification: (...args) => mockSendNotification(...args),
}));
jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../utils/transaction', () => ({
  withTransaction: async (_pool, operation) => operation({ query: mockClientQuery }),
}));

const { createRequest } = require('../services/adminAccountRequestService');

const MAKER = '00000000-0000-4000-8000-000000000201';
const APPROVER = '00000000-0000-4000-8000-000000000202';
const TARGET = '00000000-0000-4000-8000-000000000203';

function mockNotifierDb({ recipients }) {
  mockDbQuery.mockImplementation(async (sql, params) => {
    const text = String(sql);
    if (text.includes("role = 'super_admin'")) {
      // Maker excluded by the query itself; recipients are pre-filtered here.
      expect(params).toEqual([MAKER]);
      return { rows: recipients.map((id) => ({ id })) };
    }
    if (text.includes('SELECT email, role FROM users')) {
      return { rows: [{ email: 'target@example.test', role: 'super_admin' }] };
    }
    if (text.includes('SELECT email FROM users')) {
      return { rows: [{ email: 'maker@example.test' }] };
    }
    return { rows: [] };
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSendNotification.mockResolvedValue({ success: true });
});

test('create request notifies other super-admins without leaking password_hash', async () => {
  mockNotifierDb({ recipients: [APPROVER] });
  mockClientQuery
    .mockResolvedValueOnce({ rows: [] }) // no duplicate
    .mockResolvedValueOnce({
      rows: [{
        id: 'req-1', action_type: 'create_admin_account', requested_by: MAKER,
        status: 'pending', payload: { email: 'new@example.test', role: 'super_admin' },
      }],
    });

  const result = await createRequest({
    actionType: 'create_admin_account',
    payload: {
      email: 'New@Example.test', first_name: 'New', last_name: 'Admin',
      role: 'super_admin', password_hash: '$2b$12$supersecrethashvalue',
    },
    requestedBy: MAKER,
    req: {},
  });

  expect(result.id).toBe('req-1');
  expect(mockSendNotification).toHaveBeenCalledTimes(1);
  const notice = mockSendNotification.mock.calls[0][0];
  expect(notice.userId).toBe(APPROVER);
  expect(notice.type).toBe('super_admin_lifecycle');
  expect(notice.data).toEqual(expect.objectContaining({
    event: 'admin_account_request_pending', requestId: 'req-1',
  }));
  expect(notice.action_url).toBe('/admin/super/admin-accounts');
  expect(JSON.stringify(notice)).not.toContain('supersecrethashvalue');
  expect(JSON.stringify(notice)).not.toContain('password_hash');
  expect(notice.body).toContain('new@example.test');
});

test('target super-admin is among the notified for a disable request', async () => {
  mockNotifierDb({ recipients: [APPROVER, TARGET] });
  mockClientQuery
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({
      rows: [{
        id: 'req-2', action_type: 'disable_super_admin', requested_by: MAKER,
        status: 'pending', payload: { user_id: TARGET },
      }],
    });

  await createRequest({
    actionType: 'disable_super_admin',
    payload: { user_id: TARGET, reason: 'compromised session' },
    requestedBy: MAKER,
    req: {},
  });

  const notifiedIds = mockSendNotification.mock.calls.map(([notice]) => notice.userId);
  expect(notifiedIds).toEqual([APPROVER, TARGET]);
  expect(mockSendNotification.mock.calls[0][0].body).toContain('target@example.test');
});

test('duplicate pending request (409) does not notify', async () => {
  mockNotifierDb({ recipients: [APPROVER] });
  mockClientQuery.mockResolvedValueOnce({ rows: [{ id: 'req-existing' }] });

  await expect(createRequest({
    actionType: 'promote_to_super_admin',
    payload: { user_id: TARGET, role: 'super_admin' },
    requestedBy: MAKER,
    req: {},
  })).rejects.toMatchObject({ status: 409 });

  expect(mockSendNotification).not.toHaveBeenCalled();
});

test('notification failure never fails the filed request', async () => {
  mockNotifierDb({ recipients: [APPROVER] });
  mockSendNotification.mockRejectedValue(new Error('resend down'));
  mockClientQuery
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({
      rows: [{
        id: 'req-3', action_type: 'promote_to_admin', requested_by: MAKER,
        status: 'pending', payload: { user_id: TARGET, role: 'admin' },
      }],
    });

  const result = await createRequest({
    actionType: 'promote_to_admin',
    payload: { user_id: TARGET, role: 'admin' },
    requestedBy: MAKER,
    req: {},
  });
  expect(result.id).toBe('req-3');
});
