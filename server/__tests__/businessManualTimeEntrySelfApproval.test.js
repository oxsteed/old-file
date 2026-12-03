'use strict';

// P-2: createManualTimeEntry records the caller as approved_by, so a
// non-owner manager must not be able to log (and thereby approve) paid
// hours for themselves. The owner has no higher approver and is exempt.

const { mockQuery, resetMocks } = require('./setup');
jest.mock('../services/restaurantWorkforceScope', () => ({
  ...jest.requireActual('../services/restaurantWorkforceScope'),
  context: jest.fn(async () => null),
  assertStaff: jest.fn(async () => undefined),
}));
jest.mock('../services/restaurantPayrollLocation', () => ({
  payrollLocation: jest.fn(async () => null),
}));
jest.mock('../services/businessAuditLog', () => ({
  logBusinessAction: jest.fn(async () => undefined),
}));
const ctrl = require('../controllers/businessStaffScheduleController');

const MANAGER = '00000000-0000-4000-8000-0000000000aa';
const EMPLOYEE = '00000000-0000-4000-8000-0000000000bb';
const OWNER = '00000000-0000-4000-8000-0000000000cc';

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

function mockRes() {
  const res = {};
  res.statusCode = 200;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((body) => { res.body = body; return res; });
  return res;
}

function reqFor(userId, businessRole, body) {
  return {
    params: { businessId: '2' },
    user: { id: userId },
    businessRole,
    body,
  };
}

const insertCalls = () => mockQuery.mock.calls.filter(([sql]) => /INSERT INTO business_time_entries/.test(sql));

describe('createManualTimeEntry self-approval guard (P-2)', () => {
  test('a manager cannot log hours for themselves', async () => {
    const res = mockRes();
    const next = jest.fn();
    await ctrl.createManualTimeEntry(
      reqFor(MANAGER, 'manager', { user_id: MANAGER, hours_worked: 8 }), res, next
    );
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('self_approval_forbidden');
    expect(insertCalls()).toHaveLength(0);
    expect(next).not.toHaveBeenCalled();
  });

  test('the self check is case-insensitive on the user id', async () => {
    const res = mockRes();
    await ctrl.createManualTimeEntry(
      reqFor(MANAGER, 'manager', { user_id: MANAGER.toUpperCase(), hours_worked: 8 }), res, jest.fn()
    );
    expect(res.statusCode).toBe(403);
    expect(insertCalls()).toHaveLength(0);
  });

  test('a manager without a resolved role is still blocked when not the owner', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] }) // isBusinessManager
      .mockResolvedValueOnce({ rows: [] }); // isBusinessOwner: not the owner
    const res = mockRes();
    await ctrl.createManualTimeEntry(
      reqFor(MANAGER, undefined, { user_id: MANAGER, hours_worked: 8 }), res, jest.fn()
    );
    expect(res.statusCode).toBe(403);
    expect(insertCalls()).toHaveLength(0);
  });

  test('a manager can still log hours for another employee, approved by the manager', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] }) // member check
      .mockResolvedValueOnce({ rows: [{ id: 9, user_id: EMPLOYEE, hours_worked: 4, approved_by: MANAGER }] }); // insert
    const res = mockRes();
    await ctrl.createManualTimeEntry(
      reqFor(MANAGER, 'manager', { user_id: EMPLOYEE, hours_worked: 4 }), res, jest.fn()
    );
    expect(res.statusCode).toBe(201);
    const [[, params]] = insertCalls();
    expect(params[1]).toBe(EMPLOYEE);
    expect(params[5]).toBe(MANAGER);
  });

  test('the business owner may log their own hours', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] }) // member check
      .mockResolvedValueOnce({ rows: [{ id: 10, user_id: OWNER, hours_worked: 6, approved_by: OWNER }] }); // insert
    const res = mockRes();
    await ctrl.createManualTimeEntry(
      reqFor(OWNER, 'owner', { user_id: OWNER, hours_worked: 6 }), res, jest.fn()
    );
    expect(res.statusCode).toBe(201);
    expect(insertCalls()).toHaveLength(1);
  });
});
