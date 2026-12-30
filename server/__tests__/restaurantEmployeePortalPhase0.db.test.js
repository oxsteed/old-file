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

// Clock-out deliberately queues best-effort notifications after committing
// the punch. Under parallel CI, a fixed 500ms sleep races real database
// inserts. Wait for the exact expected recipients for this entry instead;
// missing or misdirected notifications still fail the assertions below.
async function waitForBreakNotifications(entryId, expectedRecipients) {
  const deadline = Date.now() + 8000;
  let rows;
  do {
    ({ rows } = await pool.query(
      `SELECT user_id, type, title, body FROM notifications
        WHERE type = 'business_clock_out_on_break'
          AND data->>'time_entry_id' = $1`,
      [String(entryId)]
    ));
    const seen = new Set(rows.map((row) => String(row.user_id)));
    if (expectedRecipients.every((id) => seen.has(String(id)))) break;
    if (Date.now() >= deadline) break;
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  } while (Date.now() < deadline);
  expect(rows.map((row) => String(row.user_id)).sort())
    .toEqual(expectedRecipients.map(String).sort());
  return rows;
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
    const notes = (await waitForBreakNotifications(entry.id, [fx.owner, fx.manager]))
      .filter((note) => String(note.user_id) === String(fx.manager));
    expect(notes.length).toBeGreaterThan(0);
    // The free-text reason stays in punch_meta, never the notification.
    expect(notes[0].body).not.toContain('Family emergency');
    expect(notes[0].body).toContain('Sara Server');
    expect(res.payload.punch_meta).toBeUndefined();
  });

  test('review fixes: assigned scope, expired targets, mine spelling, manager close', async () => {
    // Expired-access member is not a swap target; owner is.
    const expired = await makeUser('Eve', 'Expired');
    await pool.query(
      `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status, access_valid_until)
       VALUES ($1, $2, $3, 'employee', $4, 'active', NOW() - INTERVAL '1 day')`,
      [fx.businessId, fx.owner, expired, `portal0-expired-${expired.slice(0, 8)}@example.invalid`]
    );
    const targets = await call(staffCtrl.listSwapTargets, mockReq({
      params: { businessId: fx.businessId }, user: { id: fx.server },
    }));
    const targetIds = targets.res.payload.members.map((m) => String(m.user_id));
    expect(targetIds).not.toContain(String(expired));
    expect(targetIds).toContain(String(fx.owner));

    // ?mine=true (any truthy spelling) is own-only for a manager.
    const balances = await call(staffCtrl.listTimeOffBalances, mockReq({
      params: { businessId: fx.businessId }, query: { mine: 'true' }, user: { id: fx.manager },
    }));
    expect(balances.res.payload.balances.every(
      (b) => String(b.user_id) === String(fx.manager)
    )).toBe(true);
    expect(balances.res.payload.balances[0].user_name).toBe('Manny Manager');

    // Manager closes worker punch on break: reason not accepted from
    // manager, all open breaks close, worker notified, actor not.
    const clockIn = new Date(Date.now() - 2 * 3600 * 1000);
    const b1 = new Date(Date.now() - 40 * 60 * 1000);
    const b2 = new Date(Date.now() - 10 * 60 * 1000);
    const { rows: [entry2] } = await pool.query(
      `INSERT INTO business_time_entries
         (business_id, user_id, entry_date, clock_in_at, breaks, location_id, source)
       VALUES ($1, $2, CURRENT_DATE, $3, $4::jsonb, $5, 'web') RETURNING id`,
      [fx.businessId, fx.server, clockIn.toISOString(), JSON.stringify([
        { started_at: b1.toISOString(), ended_at: null },
        { started_at: b2.toISOString(), ended_at: null },
      ]), fx.primaryId]
    );
    const closedRes = await call(staffCtrl.clockOut, mockReq({
      params: { businessId: fx.businessId, entryId: entry2.id },
      body: { break_clock_out_reason: 'Manager supplied words' },
      user: { id: fx.manager },
    }));
    expect(closedRes.err).toBeNull();
    expect(closedRes.res.payload.clocked_out_on_break).toBe(true);
    const { rows: [closed2] } = await pool.query(
      'SELECT breaks, punch_meta FROM business_time_entries WHERE id = $1', [entry2.id]
    );
    expect(closed2.breaks.every((b) => b.ended_at)).toBe(true);
    expect(closed2.punch_meta.break_clock_out.reason).toBe('');
    const workerNotes = (await waitForBreakNotifications(entry2.id, [fx.owner, fx.server]))
      .filter((note) => String(note.user_id) === String(fx.server));
    expect(workerNotes.length).toBeGreaterThan(0);
    const { rows: actorNotes } = await pool.query(
      `SELECT id FROM notifications
        WHERE type = 'business_clock_out_on_break' AND user_id = $1
          AND data->>'time_entry_id' = $2`,
      [fx.manager, String(entry2.id)]
    );
    expect(actorNotes).toHaveLength(0);

    // Assigned-store employee bootstrap lists only the granted store.
    const { rows: [membership] } = await pool.query(
      'SELECT id FROM business_members WHERE business_id = $1 AND member_id = $2',
      [fx.businessId, fx.server]
    );
    await pool.query(
      `INSERT INTO restaurant_location_memberships (restaurant_id, location_id, membership_id, status)
       VALUES ($1, $2, $3, 'active')`,
      [fx.restaurantId, fx.primaryId, membership.id]
    );
    const boot = await call(foodCtrl.getEmployeePortalBootstrap, mockReq({
      params: { restaurantId: fx.restaurantId }, user: { id: fx.server },
    }));
    expect(boot.res.payload.locations.map((l) => String(l.id)))
      .toEqual([String(fx.primaryId)]);
  });
});
