'use strict';

// ADMIN-B2: serialize() must never return password_hash (or any other
// non-allowlisted payload field) to API callers. Create payloads store
// the bcrypt hash of the temporary password in the DB row for the
// executor; the maker response, the super-admin list, and the
// approve/reject/cancel responses all go through serialize(), so
// pinning serialize() pins every return path.

jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../utils/transaction', () => ({
  withTransaction: jest.fn(),
}));

const { serialize } = require('../services/adminAccountRequestService');

const HASH = '$2b$12$supersecrethashvalue';

function row(actionType, payload) {
  return {
    id: 'req-1',
    action_type: actionType,
    payload,
    requested_by: 'maker-1',
    requested_by_email: 'maker@example.test',
    requested_at: '2026-12-14T00:00:00.000Z',
    status: 'pending',
    decided_by: null,
    decided_by_email: null,
    decided_at: null,
    self_approved: false,
    reject_reason: null,
    expires_at: '2026-12-21T00:00:00.000Z',
    executed_at: null,
    result_user_id: null,
  };
}

test('create payload serializes without password_hash or other secrets', () => {
  const out = serialize(row('create_admin_account', {
    email: 'new@example.test',
    first_name: 'New',
    last_name: 'Admin',
    role: 'super_admin',
    password_hash: HASH,
    totp_secret: 'also-secret',
  }));
  expect(out.payload).toEqual({
    email: 'new@example.test',
    first_name: 'New',
    last_name: 'Admin',
    role: 'super_admin',
  });
  expect(JSON.stringify(out)).not.toContain('password_hash');
  expect(JSON.stringify(out)).not.toContain(HASH);
  expect(JSON.stringify(out)).not.toContain('also-secret');
});

test.each([
  ['enable_admin_account', { user_id: 'user-1' }],
  ['restore_admin_account', { user_id: 'user-1', reason: 'rehire' }],
  ['promote_to_admin', { user_id: 'user-1', role: 'admin' }],
  ['promote_to_super_admin', { user_id: 'user-1', role: 'super_admin' }],
  ['disable_super_admin', { user_id: 'user-1', reason: 'left' }],
  ['demote_super_admin', { user_id: 'user-1', role: 'admin' }],
])('%s payload keeps allowlisted fields and drops secrets', (actionType, payload) => {
  const out = serialize(row(actionType, { ...payload, password_hash: HASH }));
  expect(out.payload).toEqual(payload);
  expect(JSON.stringify(out)).not.toContain(HASH);
});

test('missing or malformed payload serializes as an empty object', () => {
  expect(serialize(row('enable_admin_account', null)).payload).toEqual({});
  expect(serialize(row('enable_admin_account', undefined)).payload).toEqual({});
  expect(serialize(null)).toBeNull();
});
