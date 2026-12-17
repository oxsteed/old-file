'use strict';

/**
 * DB tests: employee portal Phase 0 (entry ramp, honesty and trust)
 * against a real migrated database.
 *
 * Proves:
 *   - the narrow portal bootstrap returns brand/identity/stores and
 *     per-store PIN/location requirement flags, and nothing merchant-
 *     wide (no Connect ids, permissions, or pay URL); a non-member
 *     gets 404 and no payload;
 *   - ?mine=1 PTO balances/requests and swaps return only the
 *     caller's rows even when the caller is a manager;
 *   - availability reads carry saved_at from the last save;
 *   - clock-out while on break never blocks: the open break closes at
 *     clock-out, the optional reason is stored, managers are
 *     notified, and a missed meal break still prices its premium.
 *
 * Run with STATEMENT_TEST_DATABASE_URL set to the disposable
 * credit_statement_test database; without it the DB describes skip.
 */
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const crypto = require('crypto');

const RAW_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';

function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
      && url.pathname === '/credit_statement_test';
  } catch {
    return false;
  }
}
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable credit_statement_test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env.DATABASE_URL = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
}

const pool = require('../db');
const foodCtrl = require('../controllers/foodController');
const staffCtrl = require('../controllers/businessStaffScheduleController');

function mockReq({ params = {}, query = {}, body = {}, user = { id: 'nobody' } } = {}) {
  return { params, query, body, user, headers: {} };
}
function mockRes() {
  const res = { headers: {} };
  res.statusCode = 200;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((payload) => { res.payload = payload; return res; });
  res.setHeader = jest.fn((k, v) => { res.headers[k] = v; return res; });
  res.send = jest.fn((body) => { res.body = body; return res; });
  return res;
}
async function call(handler, req) {
  const res = mockRes();
  const next = jest.fn();
  await handler(req, res, next);
  return { res, next, err: next.mock.calls[0] ? next.mock.calls[0][0] : null };
}

async function makeUser(first, last) {
  const id = crypto.randomUUID();
  const tag = crypto.randomUUID().slice(0, 8);
  await pool.query(
    `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
     VALUES ($1, $2, 'x', $3, $4, 'customer', TRUE, TRUE)`,
    [id, `portal0-${tag}@example.invalid`, first, last]
  );
  return id;
}

ddescribe('Portal Phase 0 backend', () => {
  let fx;

  beforeAll(async () => {
    const owner = await makeUser('Olivia', 'Owner');
    const manager = await makeUser('Manny', 'Manager');
    const server = await makeUser('Sara', 'Server');
    const outsider = await makeUser('Otto', 'Outsider');
    const { rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id',
      [owner, 'Portal Phase0 Bistro']
    );
    const businessId = biz.id;
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, timezone, currency_code, brand_accent_hex)
       VALUES ($1, $2, 'Portal Phase0 Bistro', 'America/New_York', 'USD', '#0e7490') RETURNING id`,
      [businessId, owner]
    );
    const restaurantId = rest.id;
    for (const [userId, role] of [[manager, 'manager'], [server, 'employee']]) {
      await pool.query(
        `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status)
         VALUES ($1, $2, $3, $4, $5, 'active')`,
        [businessId, owner, userId, role, `portal0-${userId.slice(0, 8)}@example.invalid`]
      );
    }
    // Two stores: primary with coordinates (location required) and a
    // second without. Sara holds an active PIN at the primary only.
    // A trigger creates the primary location with the restaurant;
    // adopt it as Downtown with coordinates configured.
    const { rows: [primary] } = await pool.query(
      `UPDATE restaurant_locations
          SET name = 'Downtown', timezone = 'America/New_York',
              latitude = 40.0, longitude = -74.0
        WHERE restaurant_id = $1 AND is_primary
        RETURNING id`,
      [restaurantId]
    );
    const { rows: [second] } = await pool.query(
      `INSERT INTO restaurant_locations (restaurant_id, name, is_primary, timezone)
       VALUES ($1, 'Uptown', FALSE, 'America/Chicago') RETURNING id`,
      [restaurantId]
    );
    await pool.query(
      `INSERT INTO restaurant_staff_pins (restaurant_id, location_id, staff_user_id, staff_label, pin_hash, is_active)
       VALUES ($1, $2, $3, 'Sara', 'x', TRUE)`,
      [restaurantId, primary.id, server]
    );
    fx = { owner, manager, server, outsider, businessId, restaurantId, primaryId: primary.id, secondId: second.id };
  });

  afterAll(async () => { await pool.end(); });

  test('bootstrap is narrow, names identity/role, flags PIN/location per store', async () => {
    const { res, err } = await call(foodCtrl.getEmployeePortalBootstrap, mockReq({
      params: { restaurantId: fx.restaurantId }, user: { id: fx.server },
    }));
    expect(err).toBeNull();
    expect(res.statusCode).toBe(200);
    expect(res.payload.restaurant).toEqual(expect.objectContaining({
      id: String(fx.restaurantId), business_id: String(fx.businessId),
      display_name: 'Portal Phase0 Bistro', timezone: 'America/New_York',
    }));
    expect(res.payload.restaurant).not.toHaveProperty('stripe_account_id');
    expect(res.payload.restaurant).not.toHaveProperty('permissions');
    expect(res.payload).not.toHaveProperty('oxsteed_pay_url');
    expect(res.payload.employee).toEqual({ name: 'Sara Server', role: 'employee' });
    const byId = Object.fromEntries(res.payload.locations.map((l) => [String(l.id), l]));
    expect(byId[String(fx.primaryId)]).toEqual(expect.objectContaining({
      name: 'Downtown', pin_required: true, location_required: true,
    }));
    expect(byId[String(fx.secondId)]).toEqual(expect.objectContaining({
      name: 'Uptown', pin_required: false, location_required: false,
    }));
    expect(res.payload.my_restaurants.map((r) => String(r.id))).toContain(String(fx.restaurantId));
  });

  test('bootstrap refuses a non-member with 404 and no payload', async () => {
    const { res } = await call(foodCtrl.getEmployeePortalBootstrap, mockReq({
      params: { restaurantId: fx.restaurantId }, user: { id: fx.outsider },
    }));
    expect(res.statusCode).toBe(404);
    expect(res.payload.restaurant).toBeUndefined();
  });

  test('mine=1 PTO balances and requests are own-only even for a manager', async () => {
    await pool.query(
      `INSERT INTO business_time_off_balances (business_id, user_id, request_type, balance, unit)
       VALUES ($1, $2, 'vacation', 5, 'days'), ($1, $3, 'vacation', 9, 'days')`,
      [fx.businessId, fx.manager, fx.server]
    );
    await pool.query(
      `INSERT INTO business_time_off_requests (business_id, user_id, request_type, start_date, end_date, status)
       VALUES ($1, $2, 'vacation', '2027-01-04', '2027-01-05', 'pending'),
              ($1, $3, 'sick', '2027-01-06', '2027-01-06', 'pending')`,
      [fx.businessId, fx.manager, fx.server]
    );
    const balances = await call(staffCtrl.listTimeOffBalances, mockReq({
      params: { businessId: fx.businessId }, query: { mine: '1' }, user: { id: fx.manager },
    }));
    expect(balances.err).toBeNull();
    expect(balances.res.payload.balances.length).toBeGreaterThan(0);
    expect(balances.res.payload.balances.every((b) => String(b.user_id) === String(fx.manager))).toBe(true);

    const requests = await call(staffCtrl.listTimeOffRequests, mockReq({
      params: { businessId: fx.businessId }, query: { mine: '1' }, user: { id: fx.manager },
    }));
    expect(requests.err).toBeNull();
    expect(requests.res.payload.requests.length).toBeGreaterThan(0);
    expect(requests.res.payload.requests.every((r) => String(r.user_id) === String(fx.manager))).toBe(true);
  });

  test('swap targets are names only, no emails or invite state', async () => {
    const { res, err } = await call(staffCtrl.listSwapTargets, mockReq({
      params: { businessId: fx.businessId }, user: { id: fx.server },
    }));
    expect(err).toBeNull();
    expect(res.payload.members.map((m) => m.name)).toContain('Manny Manager');
    for (const member of res.payload.members) {
      expect(Object.keys(member).sort()).toEqual(['name', 'user_id']);
    }
    const outsider = await call(staffCtrl.listSwapTargets, mockReq({
      params: { businessId: fx.businessId }, user: { id: fx.outsider },
    }));
    expect(outsider.res.statusCode).toBe(403);
  });

  test('availability read carries saved_at; empty means null', async () => {
    const before = await call(staffCtrl.listAvailability, mockReq({
      params: { businessId: fx.businessId }, user: { id: fx.server },
    }));
    expect(before.res.payload.saved_at).toBeNull();
    const saved = await call(staffCtrl.replaceAvailability, mockReq({
      params: { businessId: fx.businessId },
      body: { windows: [{ day_of_week: 1, start_time: '09:00', end_time: '17:00' }] },
      user: { id: fx.server },
    }));
    expect(saved.err).toBeNull();
    expect(saved.res.payload.saved_at).toBeTruthy();
    const after = await call(staffCtrl.listAvailability, mockReq({
      params: { businessId: fx.businessId }, user: { id: fx.server },
    }));
    expect(after.res.payload.saved_at).toBeTruthy();
    expect(after.res.payload.windows).toHaveLength(1);
  });

  test('clock-out on break closes the break, stores reason, notifies manager, prices premium', async () => {
    // US-CA: meal break due after 300 minutes, 1 premium hour. Sara
    // worked 6h with only a 10-minute open break: missed meal.
    await pool.query(
      `INSERT INTO restaurant_labor_jurisdictions (restaurant_id, location_id, jurisdiction_code, is_active)
       VALUES ($1, $2, 'US-CA', TRUE)`,
      [fx.restaurantId, fx.primaryId]
    );
    const clockIn = new Date(Date.now() - 6 * 3600 * 1000);
    const breakStart = new Date(Date.now() - 10 * 60 * 1000);
    const { rows: [entry] } = await pool.query(
      `INSERT INTO business_time_entries
         (business_id, user_id, entry_date, clock_in_at, breaks, location_id, source)
       VALUES ($1, $2, CURRENT_DATE, $3, $4::jsonb, $5, 'web') RETURNING id`,
      [fx.businessId, fx.server, clockIn.toISOString(),
        JSON.stringify([{ started_at: breakStart.toISOString(), ended_at: null }]), fx.primaryId]
    );
    const { res, err } = await call(staffCtrl.clockOut, mockReq({
      params: { businessId: fx.businessId, entryId: entry.id },
      body: {
        break_clock_out_reason: 'Family emergency',
        breakAttestation: { mealBreakTaken: false },
      },
      user: { id: fx.server },
    }));
    expect(err).toBeNull();
    expect(res.statusCode).toBe(200);
    expect(res.payload.clocked_out_on_break).toBe(true);
    expect(Number(res.payload.meal_break_premium_hours)).toBe(1);
    const { rows: [closed] } = await pool.query(
      'SELECT clock_out_at, breaks, punch_meta FROM business_time_entries WHERE id = $1', [entry.id]
    );
    expect(closed.clock_out_at).toBeTruthy();
    expect(closed.breaks[0].ended_at).toBeTruthy();
    expect(closed.breaks[0].ended_by_clock_out).toBe(true);
    expect(closed.punch_meta.break_clock_out.reason).toBe('Family emergency');
    // Manager notification is best-effort async; give it a beat.
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    const { rows: notes } = await pool.query(
      `SELECT user_id, type FROM notifications
        WHERE type = 'business_clock_out_on_break' AND user_id = $1`,
      [fx.manager]
    );
    expect(notes.length).toBeGreaterThan(0);
  });
});
