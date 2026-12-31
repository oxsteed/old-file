'use strict';

// Phase 4 Track B (goal goal_a0fc7c0f0394): PTO balances + accrual.
// Accrue, approve decrements, cancel does not, over-balance create is
// rejected, carryover cap is enforced. Service-level tests run against
// a fake db keyed on SQL fragments; controller tests run against the
// mocked pg pool with a SQL router (order-independent).

const { mockQuery, resetMocks } = require('./setup');
jest.mock('../services/restaurantWorkforceScope', () => ({
  ...jest.requireActual('../services/restaurantWorkforceScope'),
  context: jest.fn(async () => null),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
  sendBulkNotification: jest.fn().mockResolvedValue(undefined),
}));
const ctrl = require('../controllers/businessStaffScheduleController');
const pto = require('../services/ptoBalances');

const STAFF = '00000000-0000-4000-8000-0000000000aa';
const MANAGER = '00000000-0000-4000-8000-0000000000cc';

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

function mockRes() {
  const res = {};
  res.statusCode = 200;
  res.body = undefined;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((body) => { res.body = body; return res; });
  return res;
}
const next = jest.fn();

// Fake db for the service: handlers keyed on a SQL fragment, in order.
function fakeDb(handlers) {
  return {
    query: jest.fn(async (sql, params) => {
      for (const [fragment, fn] of handlers) {
        if (String(sql).includes(fragment)) return fn(sql, params);
      }
      return { rows: [] };
    }),
  };
}

describe('ptoBalances service', () => {
  test('requestDays counts whole calendar days inclusive of both ends', () => {
    expect(pto.requestDays('2026-11-02', '2026-11-02')).toBe(1);
    expect(pto.requestDays('2026-11-02', '2026-11-04')).toBe(3);
  });

  test('requestDays accepts node-pg Date objects, as stored rows come back', async () => {
    expect(pto.requestDays(new Date('2026-12-10T00:00:00.000Z'), new Date('2026-12-11T00:00:00.000Z'))).toBe(2);
    expect(await pto.consumptionFor(fakeDb([]), { accrual_unit: 'days' }, 2, STAFF, new Date('2026-12-10T00:00:00.000Z'), new Date('2026-12-11T00:00:00.000Z')))
      .toEqual({ amount: 2, unit: 'days', days: 2 });
  });

  test('consumption is days for a days policy; hours policies consume scheduled hours (finding 27)', async () => {
    const noShifts = fakeDb([]);
    expect(await pto.consumptionFor(noShifts, { accrual_unit: 'days' }, 2, STAFF, '2026-11-02', '2026-11-04'))
      .toEqual({ amount: 3, unit: 'days', days: 3 });
    // Mon 6h + Tue 4h scheduled, Wed unscheduled: the hours policy
    // charges 10h, not 3 days x 8h, and the unscheduled day is 0.
    const withShifts = fakeDb([
      ['FROM business_staff_shifts', async () => ({ rows: [
        { shift_date: '2026-11-02', start_time: '09:00:00', end_time: '15:00:00' },
        { shift_date: '2026-11-03', start_time: '09:00:00', end_time: '13:00:00' },
      ] })],
    ]);
    expect(await pto.consumptionFor(withShifts, { accrual_unit: 'hours' }, 2, STAFF, '2026-11-02', '2026-11-04'))
      .toEqual({ amount: 10, unit: 'hours', days: 3, scheduled_hours: 10 });
    // No scheduled shifts at all: the consumption is 0.
    expect(await pto.consumptionFor(noShifts, { accrual_unit: 'hours' }, 2, STAFF, '2026-11-02', '2026-11-04'))
      .toEqual({ amount: 0, unit: 'hours', days: 3, scheduled_hours: 0 });
  });

  test('checkSufficient: no policy means unconfigured, not an error', async () => {
    const db = fakeDb([]);
    const result = await pto.checkSufficient(db, 2, STAFF, 'vacation', '2026-11-02', '2026-11-04');
    expect(result).toEqual({ enforced: false, reason: 'no_policy' });
  });

  test('checkSufficient: unpaid never draws a balance', async () => {
    const db = fakeDb([]);
    const result = await pto.checkSufficient(db, 2, STAFF, 'unpaid', '2026-11-02', '2026-11-04');
    expect(result).toEqual({ enforced: false, reason: 'unpaid' });
  });

  test('checkSufficient: balance covers the request, and a short balance is reported', async () => {
    const policy = { accrual_unit: 'days', accrual_amount: 2 };
    const withBalance = (balance) => fakeDb([
      ['FROM business_time_off_policies', async () => ({ rows: [policy] })],
      ['FROM business_time_off_balances', async () => ({ rows: [{ balance }] })],
    ]);
    const ok = await pto.checkSufficient(withBalance(10), 2, STAFF, 'vacation', '2026-11-02', '2026-11-04');
    expect(ok.ok).toBe(true);
    expect(ok.required).toBe(3);
    expect(ok.balance).toBe(10);
    const short = await pto.checkSufficient(withBalance(2), 2, STAFF, 'vacation', '2026-11-02', '2026-11-04');
    expect(short.ok).toBe(false);
    expect(short.code).toBe('insufficient_pto_balance');
    expect(short.required).toBe(3);
    expect(short.balance).toBe(2);
  });

  test('grantAccrual: banks the full grant when there is no cap', async () => {
    const policy = {
      business_id: 2, user_id: STAFF, request_type: 'vacation',
      accrual_amount: 2, accrual_unit: 'days', carryover_cap: null,
    };
    const db = fakeDb([
      // No balance row yet: the upsert inserts one (balance 0).
      ['INSERT INTO business_time_off_balances', async () => ({ rows: [{ balance: 0 }] })],
      ['UPDATE business_time_off_balances', async () => ({ rows: [] })],
      ['INSERT INTO business_time_off_accrual_events', async () => ({ rows: [] })],
    ]);
    const grant = await pto.grantAccrual(db, policy, MANAGER);
    expect(grant).toEqual({
      user_id: STAFF, request_type: 'vacation',
      granted: 2, unit: 'days', balance_after: 2, capped: false, carryover_cap: null,
    });
  });

  test('grantAccrual: the carryover cap banks only up to the cap', async () => {
    const policy = {
      business_id: 2, user_id: STAFF, request_type: 'vacation',
      accrual_amount: 5, accrual_unit: 'days', carryover_cap: 10,
    };
    const db = fakeDb([
      // Balance row already exists (8 banked); the upsert is a no-op.
      ['INSERT INTO business_time_off_balances', async () => ({ rows: [] })],
      ['FROM business_time_off_balances', async () => ({ rows: [{ balance: 8 }] })],
      ['UPDATE business_time_off_balances', async () => ({ rows: [] })],
      ['INSERT INTO business_time_off_accrual_events', async () => ({ rows: [] })],
    ]);
    const grant = await pto.grantAccrual(db, policy, MANAGER);
    expect(grant.granted).toBe(2);
    expect(grant.balance_after).toBe(10);
    expect(grant.capped).toBe(true);
    // The accrual event records only what was actually banked.
    const eventCall = db.query.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO business_time_off_accrual_events'));
    expect(eventCall[1][3]).toBe(2);
  });

  test('grantAccrual: a balance already at the cap grants nothing', async () => {
    const policy = {
      business_id: 2, user_id: STAFF, request_type: 'sick',
      accrual_amount: 1, accrual_unit: 'days', carryover_cap: 10,
    };
    const db = fakeDb([
      ['INSERT INTO business_time_off_balances', async () => ({ rows: [] })],
      ['FROM business_time_off_balances', async () => ({ rows: [{ balance: 10 }] })],
      ['UPDATE business_time_off_balances', async () => ({ rows: [] })],
    ]);
    const grant = await pto.grantAccrual(db, policy, MANAGER);
    expect(grant.granted).toBe(0);
    expect(grant.balance_after).toBe(10);
    expect(grant.capped).toBe(true);
    // No new grant event is recorded (the period check reads the
    // ledger, but records nothing).
    expect(db.query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO business_time_off_accrual_events'))).toBe(false);
  });

  test('decrementForApproval: approval decrements and records the event', async () => {
    const db = fakeDb([
      ['FROM business_time_off_policies', async () => ({ rows: [{ accrual_unit: 'days' }] })],
      ['UPDATE business_time_off_balances', async () => ({ rows: [{ balance: 7 }] })],
      ['INSERT INTO business_time_off_accrual_events', async () => ({ rows: [] })],
    ]);
    const result = await pto.decrementForApproval(
      db, 2, STAFF, 'vacation', '2026-11-02', '2026-11-04', 41, MANAGER
    );
    expect(result.decremented).toBe(true);
    expect(result.balanceAfter).toBe(7);
    expect(result.required).toBe(3);
    const updateCall = db.query.mock.calls.find(([sql]) => String(sql).includes('UPDATE business_time_off_balances'));
    expect(updateCall[1][0]).toBe(3);
    const eventCall = db.query.mock.calls.find(([sql]) => String(sql).includes('accrual_events'));
    expect(eventCall[1][3]).toBe(-3);
    // 'approval' is a literal in the SQL; the params carry request id then balance.
    expect(eventCall[1][5]).toBe(41);
    expect(eventCall[1][6]).toBe(7);
  });

  test('decrementForApproval: a balance that no longer covers the request refuses, it never goes negative', async () => {
    const db = fakeDb([
      ['FROM business_time_off_policies', async () => ({ rows: [{ accrual_unit: 'days' }] })],
      // The guarded UPDATE touches no row: balance < required.
      ['UPDATE business_time_off_balances', async () => ({ rows: [] })],
      ['FROM business_time_off_balances', async () => ({ rows: [{ balance: 1 }] })],
    ]);
    const result = await pto.decrementForApproval(
      db, 2, STAFF, 'vacation', '2026-11-02', '2026-11-04', 41, MANAGER
    );
    expect(result.decremented).toBe(false);
    expect(result.ok).toBe(false);
    expect(result.balance).toBe(1);
    expect(result.required).toBe(3);
  });

  test('decrementForApproval: an hours request over unscheduled dates consumes 0 and draws nothing', async () => {
    const db = fakeDb([
      ['FROM business_time_off_policies', async () => ({ rows: [{ accrual_unit: 'hours' }] })],
      ['FROM business_staff_shifts', async () => ({ rows: [] })],
      ['FROM business_time_off_balances', async () => ({ rows: [{ balance: 4 }] })],
    ]);
    const result = await pto.decrementForApproval(
      db, 2, STAFF, 'vacation', '2026-11-02', '2026-11-04', 41, MANAGER
    );
    expect(result.decremented).toBe(true);
    expect(result.nothing_consumed).toBe(true);
    expect(result.required).toBe(0);
    expect(result.balanceAfter).toBe(4);
    expect(db.query.mock.calls.some(([sql]) => String(sql).includes('UPDATE business_time_off_balances'))).toBe(false);
    expect(db.query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO business_time_off_accrual_events'))).toBe(false);
  });

  test('refundForCancellation: restores exactly what approval took, as a reversal event', async () => {
    const db = fakeDb([
      ["event_type = 'approval'", async () => ({ rows: [{ amount: -3, unit: 'days', balance_after: 7 }] })],
      ["event_type = 'reversal'", async () => ({ rows: [] })],
      ['UPDATE business_time_off_balances', async () => ({ rows: [{ balance: 10 }] })],
      ['INSERT INTO business_time_off_accrual_events', async () => ({ rows: [] })],
    ]);
    const result = await pto.refundForCancellation(db, 2, STAFF, 'vacation', 41, MANAGER);
    expect(result).toEqual({ refunded: true, amount: 3, unit: 'days', balanceAfter: 10 });
    const updateCall = db.query.mock.calls.find(([sql]) => String(sql).includes('UPDATE business_time_off_balances'));
    expect(updateCall[1][0]).toBe(3);
    const eventCall = db.query.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO business_time_off_accrual_events'));
    expect(eventCall[1][3]).toBe(3);
    expect(eventCall[1][5]).toBe(41);
  });

  test('refundForCancellation: a second refund for the same request restores nothing', async () => {
    const db = fakeDb([
      ["event_type = 'approval'", async () => ({ rows: [{ amount: -3, unit: 'days', balance_after: 7 }] })],
      ["event_type = 'reversal'", async () => ({ rows: [{ id: 9 }] })],
    ]);
    const result = await pto.refundForCancellation(db, 2, STAFF, 'vacation', 41, MANAGER);
    expect(result).toEqual({ refunded: false, reason: 'already_refunded' });
    expect(db.query.mock.calls.some(([sql]) => String(sql).includes('UPDATE business_time_off_balances'))).toBe(false);
  });

  test('refundForCancellation: an approval that never decremented refunds nothing', async () => {
    const db = fakeDb([
      ["event_type = 'approval'", async () => ({ rows: [] })],
    ]);
    const result = await pto.refundForCancellation(db, 2, STAFF, 'unpaid', 41, MANAGER);
    expect(result).toEqual({ refunded: false, reason: 'no_approval_event' });
    expect(db.query.mock.calls.some(([sql]) => String(sql).includes('UPDATE business_time_off_balances'))).toBe(false);
  });

  test('grantAccrual: a second grant in the same policy period is refused', async () => {
    const policy = {
      id: 7, business_id: 2, user_id: STAFF, request_type: 'vacation',
      accrual_amount: 2, accrual_unit: 'days', accrual_period: 'monthly', carryover_cap: null,
    };
    const db = fakeDb([
      ['FROM business_time_off_accrual_events', async () => ({
        rows: [{ amount: 2, unit: 'days', balance_after: 5, created_at: new Date() }],
      })],
    ]);
    const grant = await pto.grantAccrual(db, policy, MANAGER);
    expect(grant.refused).toBe(true);
    expect(grant.granted).toBe(0);
    expect(grant.period).toMatch(/^monthly:\d{4}-\d{2}$/);
    expect(grant.existing_grant.amount).toBe(2);
    expect(grant.existing_grant.balanceAfter).toBe(5);
    // Nothing was banked: no balance write and no new event.
    expect(db.query.mock.calls.some(([sql]) => String(sql).includes('UPDATE business_time_off_balances'))).toBe(false);
    expect(db.query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO business_time_off_accrual_events'))).toBe(false);
  });

  test.each([
    ['2026-12-31T12:00:00.000Z', '2026-11-30T12:00:00.000Z'],
    ['2027-01-31T12:00:00.000Z', '2026-12-31T12:00:00.000Z'],
    ['2027-03-31T12:00:00.000Z', '2027-02-28T12:00:00.000Z'],
    ['2028-03-31T12:00:00.000Z', '2028-02-29T12:00:00.000Z'],
  ])('grantAccrual: a grant from a different period is granted (%s)', async (now, previousGrant) => {
    // Fixed UTC dates avoid setUTCMonth rollover from a long month
    // into the current month when the preceding month is shorter.
    jest.useFakeTimers().setSystemTime(new Date(now));
    try {
      const lastMonth = new Date(previousGrant);
      const policy = {
        id: 7, business_id: 2, user_id: STAFF, request_type: 'vacation',
        accrual_amount: 2, accrual_unit: 'days', accrual_period: 'monthly', carryover_cap: null,
      };
      const db = fakeDb([
        ['FROM business_time_off_accrual_events', async () => ({
          rows: [{ amount: 2, unit: 'days', balance_after: 2, created_at: lastMonth }],
        })],
        ['INSERT INTO business_time_off_balances', async () => ({ rows: [] })],
        ['FROM business_time_off_balances', async () => ({ rows: [{ balance: 2 }] })],
        ['UPDATE business_time_off_balances', async () => ({ rows: [] })],
        ['INSERT INTO business_time_off_accrual_events', async () => ({ rows: [] })],
      ]);
      const grant = await pto.grantAccrual(db, policy, MANAGER);
      expect(grant.refused).toBeUndefined();
      expect(grant.granted).toBe(2);
      expect(grant.balance_after).toBe(4);
    } finally {
      jest.useRealTimers();
    }
  });

  test('grantAccrual: a once policy with any prior grant is refused', async () => {
    const policy = {
      id: 8, business_id: 2, user_id: STAFF, request_type: 'sick',
      accrual_amount: 1, accrual_unit: 'days', accrual_period: 'once', carryover_cap: null,
    };
    const db = fakeDb([
      ['FROM business_time_off_accrual_events', async () => ({
        rows: [{ amount: 1, unit: 'days', balance_after: 1, created_at: new Date('2025-01-15T00:00:00.000Z') }],
      })],
    ]);
    const grant = await pto.grantAccrual(db, policy, MANAGER);
    expect(grant.refused).toBe(true);
    expect(grant.period).toBe('once');
  });
});

describe('createTimeOffRequest balance check', () => {
  function routeCreate({ policy, balance, shifts = [] }) {
    mockQuery.mockImplementation(async (sql) => {
      const s = String(sql);
      if (s.includes('FROM business_members')) return { rows: [{ '?column?': 1 }] };
      if (s.includes('FROM business_time_off_policies')) return { rows: policy ? [policy] : [] };
      if (s.includes('FROM business_time_off_balances')) return { rows: balance == null ? [] : [{ balance }] };
      if (s.includes('INSERT INTO business_time_off_requests')) {
        return { rows: [{ id: 5, status: 'pending', request_type: 'vacation' }] };
      }
      if (s.includes('FROM business_staff_shifts')) return { rows: shifts };
      return { rows: [] };
    });
  }

  test('a request over the balance is rejected 409 with the remaining balance', async () => {
    routeCreate({ policy: { accrual_unit: 'days' }, balance: 2 });
    const req = {
      params: { businessId: '2' },
      body: { request_type: 'vacation', start_date: '2026-11-02', end_date: '2026-11-04' },
      user: { id: STAFF },
    };
    const res = mockRes();
    await ctrl.createTimeOffRequest(req, res, next);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('insufficient_pto_balance');
    expect(res.body.balance).toBe(2);
    expect(res.body.required).toBe(3);
    expect(res.body.unit).toBe('days');
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO business_time_off_requests'))).toBe(false);
  });

  test('a request inside the balance is created, and unpaid is never balance-checked', async () => {
    routeCreate({ policy: { accrual_unit: 'days' }, balance: 10 });
    const req = {
      params: { businessId: '2' },
      body: { request_type: 'vacation', start_date: '2026-11-02', end_date: '2026-11-04' },
      user: { id: STAFF },
    };
    const res = mockRes();
    await ctrl.createTimeOffRequest(req, res, next);
    expect(res.statusCode).toBe(201);
    expect(res.body.pto_balance).toEqual({ balance: 10, required: 3, unit: 'days' });

    routeCreate({ policy: null, balance: null });
    const unpaidReq = {
      params: { businessId: '2' },
      body: { request_type: 'unpaid', start_date: '2026-11-02', end_date: '2026-12-31' },
      user: { id: STAFF },
    };
    const unpaidRes = mockRes();
    await ctrl.createTimeOffRequest(unpaidReq, unpaidRes, next);
    expect(unpaidRes.statusCode).toBe(201);
  });

  test('an hours-unit request charges scheduled hours, not days x 8 (finding 27)', async () => {
    const shifts = [
      { shift_date: '2026-11-02', start_time: '09:00:00', end_time: '15:00:00' },
      { shift_date: '2026-11-03', start_time: '09:00:00', end_time: '13:00:00' },
    ];
    // 6h + 4h scheduled, Wed unscheduled: 10h required, not 24h.
    routeCreate({ policy: { accrual_unit: 'hours' }, balance: 8, shifts });
    const shortReq = {
      params: { businessId: '2' },
      body: { request_type: 'vacation', start_date: '2026-11-02', end_date: '2026-11-04' },
      user: { id: STAFF },
    };
    const shortRes = mockRes();
    await ctrl.createTimeOffRequest(shortReq, shortRes, next);
    expect(shortRes.statusCode).toBe(409);
    expect(shortRes.body.code).toBe('insufficient_pto_balance');
    expect(shortRes.body.required).toBe(10);
    expect(shortRes.body.unit).toBe('hours');

    routeCreate({ policy: { accrual_unit: 'hours' }, balance: 12, shifts });
    const okRes = mockRes();
    await ctrl.createTimeOffRequest(shortReq, okRes, next);
    expect(okRes.statusCode).toBe(201);
    expect(okRes.body.pto_balance).toEqual({ balance: 12, required: 10, unit: 'hours' });
  });

  test('an hours-unit request over unscheduled dates consumes 0 and is created', async () => {
    routeCreate({ policy: { accrual_unit: 'hours' }, balance: 0, shifts: [] });
    const req = {
      params: { businessId: '2' },
      body: { request_type: 'vacation', start_date: '2026-11-02', end_date: '2026-11-04' },
      user: { id: STAFF },
    };
    const res = mockRes();
    await ctrl.createTimeOffRequest(req, res, next);
    expect(res.statusCode).toBe(201);
    expect(res.body.pto_balance).toEqual({ balance: 0, required: 0, unit: 'hours' });
  });
});

describe('cancelTimeOffRequest approved refund (finding 25)', () => {
  function routeCancel({ status, approvalAmount = -3 }) {
    mockQuery.mockImplementation(async (sql) => {
      const s = String(sql);
      if (s.includes('FROM business_time_off_requests') && s.includes('FOR UPDATE')) {
        return { rows: [{ id: 41, user_id: STAFF, request_type: 'vacation', start_date: '2026-11-02', end_date: '2026-11-04', status }] };
      }
      if (s.includes('FROM business_time_off_accrual_events') && s.includes("event_type = 'approval'")) {
        return { rows: approvalAmount == null ? [] : [{ amount: approvalAmount, unit: 'days', balance_after: 7 }] };
      }
      if (s.includes('FROM business_time_off_accrual_events') && s.includes("event_type = 'reversal'")) {
        return { rows: [] };
      }
      if (s.includes('UPDATE business_time_off_balances')) {
        return { rows: [{ balance: 10 }] };
      }
      if (s.includes('UPDATE business_time_off_requests')) {
        return { rows: [{ id: 41, status: 'cancelled', request_type: 'vacation' }] };
      }
      return { rows: [] };
    });
  }

  test('cancelling an approved request refunds the balance and ends cancelled', async () => {
    routeCancel({ status: 'approved' });
    const req = {
      params: { businessId: '2', requestId: '41' },
      user: { id: STAFF },
      businessRole: 'employee',
    };
    const res = mockRes();
    await ctrl.cancelTimeOffRequest(req, res, next);
    expect(res.statusCode).toBe(200);
    expect(res.body.request.status).toBe('cancelled');
    expect(res.body.pto_balance).toEqual({ restored: 3, unit: 'days', balance: 10 });
    const eventCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO business_time_off_accrual_events'));
    expect(eventCall[1][3]).toBe(3);
    expect(eventCall[1][5]).toBe(41);
  });

  test('cancelling twice restores once: the second cancel is a 404 and touches no balance', async () => {
    routeCancel({ status: 'approved' });
    const req = {
      params: { businessId: '2', requestId: '41' },
      user: { id: STAFF },
      businessRole: 'employee',
    };
    const first = mockRes();
    await ctrl.cancelTimeOffRequest(req, first, next);
    expect(first.statusCode).toBe(200);

    // The request is cancelled now: the row read returns that status.
    // Clear the first cancel's calls so the assertions below only see
    // the second cancel (mockClear keeps the implementation).
    mockQuery.mockClear();
    routeCancel({ status: 'cancelled' });
    const second = mockRes();
    await ctrl.cancelTimeOffRequest(req, second, next);
    expect(second.statusCode).toBe(404);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE business_time_off_balances'))).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO business_time_off_accrual_events'))).toBe(false);
  });

  test('a manager can cancel an approved request for someone else', async () => {
    routeCancel({ status: 'approved' });
    const req = {
      params: { businessId: '2', requestId: '41' },
      user: { id: MANAGER },
      businessRole: 'manager',
    };
    const res = mockRes();
    await ctrl.cancelTimeOffRequest(req, res, next);
    expect(res.statusCode).toBe(200);
    expect(res.body.pto_balance.restored).toBe(3);
  });

  test('another employee cannot cancel the request', async () => {
    routeCancel({ status: 'approved' });
    const req = {
      params: { businessId: '2', requestId: '41' },
      user: { id: '00000000-0000-4000-8000-0000000000bb' },
      businessRole: 'employee',
    };
    const res = mockRes();
    await ctrl.cancelTimeOffRequest(req, res, next);
    expect(res.statusCode).toBe(403);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE business_time_off_requests'))).toBe(false);
  });
});

describe('decideTimeOffRequest balance decrement', () => {
  function routeDecide({ balanceAfter }) {
    mockQuery.mockImplementation(async (sql) => {
      const s = String(sql);
      if (s.includes('FROM business_time_off_requests') && s.includes('FOR UPDATE')) {
        return { rows: [{ id: 41, user_id: STAFF, request_type: 'vacation', start_date: '2026-11-02', end_date: '2026-11-04', status: 'pending' }] };
      }
      // 293 (G5-9): decideTimeOffRequest counts open work in the window
      // before approving. This fixture has no open work, so no delegate
      // is required and the flow reaches the balance decrement.
      if (s.includes('FROM business_team_tasks')) return { rows: [{ open_tasks: 0, visits: 0 }] };
      if (s.includes('FROM business_time_off_policies')) return { rows: [{ accrual_unit: 'days' }] };
      if (s.includes('UPDATE business_time_off_balances')) {
        return { rows: balanceAfter == null ? [] : [{ balance: balanceAfter }] };
      }
      if (s.includes('FROM business_time_off_balances')) return { rows: [{ balance: 1 }] };
      if (s.includes('UPDATE business_time_off_requests')) {
        return { rows: [{ id: 41, status: 'approved', request_type: 'vacation' }] };
      }
      return { rows: [] };
    });
  }

  test('approval decrements the balance and reports the new balance', async () => {
    routeDecide({ balanceAfter: 7 });
    const req = {
      params: { businessId: '2', requestId: '41' },
      body: { decision: 'approved' },
      user: { id: MANAGER },
      businessRole: 'manager',
    };
    const res = mockRes();
    await ctrl.decideTimeOffRequest(req, res, next);
    expect(res.statusCode).toBe(200);
    expect(res.body.request.status).toBe('approved');
    expect(res.body.pto_balance).toEqual({ balance: 7, required: 3, unit: 'days' });
  });

  test('approval 409s and leaves the request pending when the balance no longer covers it', async () => {
    routeDecide({ balanceAfter: null });
    const req = {
      params: { businessId: '2', requestId: '41' },
      body: { decision: 'approved' },
      user: { id: MANAGER },
      businessRole: 'manager',
    };
    const res = mockRes();
    await ctrl.decideTimeOffRequest(req, res, next);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('insufficient_pto_balance');
    expect(res.body.balance).toBe(1);
    expect(res.body.required).toBe(3);
    // The status flip never ran: the request stays pending.
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE business_time_off_requests'))).toBe(false);
  });

  test('denial never touches the balance', async () => {
    routeDecide({ balanceAfter: 7 });
    const req = {
      params: { businessId: '2', requestId: '41' },
      body: { decision: 'denied' },
      user: { id: MANAGER },
      businessRole: 'manager',
    };
    const res = mockRes();
    await ctrl.decideTimeOffRequest(req, res, next);
    expect(res.statusCode).toBe(200);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('business_time_off_balances'))).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('business_time_off_policies'))).toBe(false);
  });
});

describe('grantTimeOffAccrual period guard (finding 26)', () => {
  function routeGrant({ priorGrant }) {
    const policy = {
      id: 7, business_id: 2, user_id: STAFF, request_type: 'vacation',
      accrual_amount: 2, accrual_unit: 'days', accrual_period: 'monthly', carryover_cap: null,
    };
    mockQuery.mockImplementation(async (sql) => {
      const s = String(sql);
      if (s.includes('SELECT * FROM business_time_off_policies')) return { rows: [policy] };
      if (s.includes('FOR UPDATE')) return { rows: [{ id: 7 }] };
      if (s.includes('FROM business_time_off_accrual_events')) {
        return { rows: priorGrant ? [priorGrant] : [] };
      }
      if (s.includes('INSERT INTO business_time_off_balances')) return { rows: [{ balance: 0 }] };
      if (s.includes('UPDATE business_time_off_balances')) return { rows: [] };
      return { rows: [] };
    });
  }

  test('a second grant in the same period 409s naming the period and the existing grant', async () => {
    routeGrant({ priorGrant: { amount: 2, unit: 'days', balance_after: 5, created_at: new Date() } });
    const req = {
      params: { businessId: '2' },
      body: { user_id: STAFF, request_type: 'vacation' },
      user: { id: MANAGER },
      businessRole: 'manager',
    };
    const res = mockRes();
    await ctrl.grantTimeOffAccrual(req, res, next);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('pto_accrual_already_granted');
    expect(res.body.refusals).toHaveLength(1);
    expect(res.body.refusals[0].period).toMatch(/^monthly:\d{4}-\d{2}$/);
    expect(res.body.refusals[0].accrual_period).toBe('monthly');
    expect(res.body.refusals[0].existing_grant.amount).toBe(2);
    expect(res.body.refusals[0].existing_grant.balanceAfter).toBe(5);
    // Nothing was granted: no balance write and no new event.
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE business_time_off_balances'))).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO business_time_off_accrual_events'))).toBe(false);
  });

  test('a grant with no prior grant in the period succeeds', async () => {
    routeGrant({ priorGrant: null });
    const req = {
      params: { businessId: '2' },
      body: { user_id: STAFF, request_type: 'vacation' },
      user: { id: MANAGER },
      businessRole: 'manager',
    };
    const res = mockRes();
    await ctrl.grantTimeOffAccrual(req, res, next);
    expect(res.statusCode).toBe(200);
    expect(res.body.grants).toHaveLength(1);
    expect(res.body.grants[0].granted).toBe(2);
  });
});
