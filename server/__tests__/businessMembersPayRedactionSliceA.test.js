'use strict';

/**
 * BT-2 (Slice A, 25-item credit/business batch): pay-rate fields are
 * scoped to members holding payroll.view (owners hold it). The roster
 * already redacted them; invite / resend / expire / rehire returned raw
 * membership rows, and the scheduled-cost forecast returned every
 * member's hourly wage per person. All of those paths now redact.
 *
 * Denied = a manager without payroll.view gets null pay fields and
 * restricted.pay_rate: true on every path; the raw values never appear
 * in the response body. Allowed = the same manager holding payroll.view
 * still sees the values. A member always sees their own row in full.
 */

const express = require('express');
const request = require('supertest');

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../middleware/auth', () => {
  const real = jest.requireActual('../middleware/auth');
  const identify = (req, _res, next) => {
    const id = req.get('x-test-user');
    if (id) req.user = { id, role: 'customer', email_verified: true };
    next();
  };
  return { ...real, authenticate: identify, optionalAuth: identify, requireAuth: identify };
});

const mockResolveAccess = jest.fn();
jest.mock('../services/scopeModel', () => ({
  ...jest.requireActual('../services/scopeModel'),
  resolveBusinessAccess: (...args) => mockResolveAccess(...args),
}));

const mockPerms = jest.fn();
jest.mock('../services/permissionsService', () => ({
  ...jest.requireActual('../services/permissionsService'),
  getEffectivePermissions: (...args) => mockPerms(...args),
}));

const mockTeamAccess = jest.fn();
jest.mock('../utils/businessOwnership', () => ({
  ...jest.requireActual('../utils/businessOwnership'),
  canAccessBusinessTeam: (...args) => mockTeamAccess(...args),
}));

jest.mock('../services/restaurantWorkforceScope', () => ({
  // All-store scope: managedBusiness treats a null context as unrestricted.
  context: jest.fn().mockResolvedValue(null),
  staffClause: jest.fn().mockReturnValue(''),
}));

const router = require('../routes/businesses');

const USER = '33333333-3333-4333-8333-333333333333';
const OTHER = '55555555-5555-4555-8555-555555555555';

const INVITEE = { id: OTHER, email: 'other@example.invalid', first_name: 'Ot', last_name: 'Her' };
const CREATED_ROW = {
  id: 6, member_id: OTHER, role: 'employee', status: 'pending',
  invite_email: 'other@example.invalid', job_role: 'cook',
  pay_rate_cents: 3100, pay_rate_period: 'hour',
};
const PENDING_ROW = {
  id: 5, member_id: OTHER, role: 'employee', status: 'pending',
  invite_email: 'other@example.invalid', job_role: 'cook',
  pay_rate_cents: 3100, pay_rate_period: 'hour',
};
const PRIOR_ROW = {
  id: 4, member_id: OTHER, role: 'employee', status: 'revoked',
  invite_email: 'other@example.invalid', job_role: 'cook',
  pay_rate_cents: 3100, pay_rate_period: 'hour', hourly_wage_cents: 2500,
};
const REHIRED_ROW = {
  id: 7, member_id: OTHER, role: 'employee', status: 'active',
  invite_email: 'other@example.invalid', job_role: 'cook',
  pay_rate_cents: 3100, pay_rate_period: 'hour', hourly_wage_cents: 2500,
};

describe('BT-2: invite / resend / expire / rehire redact pay without payroll.view', () => {
  let app;

  beforeAll(() => {
    app = express();
    app.use(express.json());
    app.use('/api/businesses', router);
  });

  beforeEach(() => {
    resetMocks();
    mockQuery.mockImplementation(async (sql) => {
      const q = String(sql);
      if (/FROM food_restaurants WHERE business_id/.test(q)) return { rows: [] };
      if (/FROM users WHERE/.test(q)) return { rows: [{ ...INVITEE }] };
      if (/SELECT id, status FROM business_members/.test(q)) return { rows: [] };
      if (/SELECT \* FROM business_members/.test(q)) return { rows: [{ ...PRIOR_ROW }] };
      if (/SELECT id, member_id, role, status, invite_email FROM business_members/.test(q)) return { rows: [{ ...PENDING_ROW }] };
      if (/INSERT INTO business_members/.test(q)) {
        // The rehire INSERT carries hourly_wage_cents; the invite INSERT does not.
        return { rows: [{ ...(q.includes('hourly_wage_cents') ? REHIRED_ROW : CREATED_ROW) }] };
      }
      if (/UPDATE business_members/.test(q)) return { rows: [{ ...PENDING_ROW }] };
      if (/FROM staff_offboarding_records/.test(q)) return { rows: [] };
      if (/FROM restaurant_training_completions/.test(q)) return { rows: [] };
      return { rows: [{}] };
    });
  });

  function actAs(permissions) {
    mockResolveAccess.mockResolvedValue({
      id: 7, business_name: 'Biz', is_primary: true, tax_rate: 0, owner_id: 'owner-id',
      effective_role: 'manager', membership_id: 11, is_active: true, deleted_at: null,
    });
    mockPerms.mockResolvedValue({ permissions: new Set(permissions), raw: {} });
    mockTeamAccess.mockResolvedValue({ id: 7, owner_id: 'owner-id' });
  }

  const call = (method, path, body) => request(app)[method](`/api/businesses/7${path}`)
    .set('x-test-user', USER).send(body || {});

  test('invite hides the invite-time pay rate from a manager without payroll.view', async () => {
    actAs(['team.invite']);
    const res = await call('post', '/members', { email: 'other@example.invalid', role: 'employee', pay_rate_cents: 3100, pay_rate_period: 'hour' });
    expect(res.status).toBe(201);
    expect(res.body.member.pay_rate_cents).toBeNull();
    expect(res.body.member.pay_rate_period).toBeNull();
    expect(res.body.member.restricted).toEqual({ email: true, pay_rate: true });
    expect(JSON.stringify(res.body)).not.toMatch(/3100/);
  });

  test('invite shows the rate to a manager holding payroll.view', async () => {
    actAs(['team.invite', 'payroll.view']);
    const res = await call('post', '/members', { email: 'other@example.invalid', role: 'employee', pay_rate_cents: 3100, pay_rate_period: 'hour' });
    expect(res.status).toBe(201);
    expect(res.body.member.pay_rate_cents).toBe(3100);
    expect(res.body.member.pay_rate_period).toBe('hour');
    expect(res.body.member.restricted.pay_rate).toBe(false);
  });

  test('resend hides the pay rate without payroll.view', async () => {
    actAs(['team.invite']);
    const res = await call('post', '/members/5/resend');
    expect(res.status).toBe(200);
    expect(res.body.member.pay_rate_cents).toBeNull();
    expect(res.body.member.restricted.pay_rate).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/3100/);
  });

  test('expire hides the pay rate without payroll.view', async () => {
    actAs(['team.invite']);
    const res = await call('post', '/members/5/expire');
    expect(res.status).toBe(200);
    expect(res.body.member.pay_rate_cents).toBeNull();
    expect(res.body.member.restricted.pay_rate).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/3100/);
  });

  test('rehire hides the restored rate and legacy wage without payroll.view', async () => {
    actAs(['team.invite']);
    const res = await call('post', '/members/rehire', { user_id: OTHER });
    expect(res.status).toBe(201);
    expect(res.body.member.pay_rate_cents).toBeNull();
    expect(res.body.member.pay_rate_period).toBeNull();
    expect(res.body.member.hourly_wage_cents).toBeNull();
    expect(res.body.member.restricted.pay_rate).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/3100|2500/);
  });

  test('rehire shows the restored rate and wage to a manager holding payroll.view', async () => {
    actAs(['team.invite', 'payroll.view']);
    const res = await call('post', '/members/rehire', { user_id: OTHER });
    expect(res.status).toBe(201);
    expect(res.body.member.pay_rate_cents).toBe(3100);
    expect(res.body.member.hourly_wage_cents).toBe(2500);
    expect(res.body.member.restricted.pay_rate).toBe(false);
  });
});

describe('BT-2: scheduled-cost forecast withholds per-person pay without payroll.view', () => {
  const { computeScheduleForecast } = require('../services/scheduleForecast');

  function fakeDb(shifts) {
    return {
      query: jest.fn(async (sql) => {
        if (String(sql).includes('FROM business_staff_shifts')) return { rows: shifts };
        return { rows: [] };
      }),
    };
  }

  // One person, 8h at $20.00/h: the wage is visible in the per-person
  // row and derivable from the per-person cost (cost / hours).
  const shifts = [{
    id: 1, user_id: 'user-a', user_name: 'Ana', shift_date: '2026-11-02',
    start_time: '09:00:00', end_time: '17:00:00', role_label: 'Server',
    hourly_wage_cents: 2000,
  }];

  test('includePay false nulls the per-person wage and cost but keeps hours and totals', async () => {
    const forecast = await computeScheduleForecast(fakeDb(shifts), {
      businessId: 2, from: '2026-11-02', to: '2026-11-02',
      overtimeThresholdHours: 40, overtimeMultiplierBps: 15000,
      includePay: false,
    });
    const ana = forecast.per_person.find((p) => p.user_id === 'user-a');
    expect(ana.hours).toBe(8);
    expect(ana.hourly_wage_cents).toBeNull();
    expect(ana.cost_cents).toBeNull();
    expect(forecast.pay_restricted).toBe(true);
    expect(forecast.total_hours).toBe(8);
    expect(JSON.stringify(forecast.per_person)).not.toMatch(/2000/);
  });

  test('includePay defaults to true and keeps the per-person wage and cost', async () => {
    const forecast = await computeScheduleForecast(fakeDb(shifts), {
      businessId: 2, from: '2026-11-02', to: '2026-11-02',
      overtimeThresholdHours: 40, overtimeMultiplierBps: 15000,
    });
    const ana = forecast.per_person.find((p) => p.user_id === 'user-a');
    expect(ana.hourly_wage_cents).toBe(2000);
    expect(ana.cost_cents).toBe(16000);
    expect(forecast.pay_restricted).toBe(false);
  });
});
