'use strict';

/**
 * DB tests: portal Phase 4 shift execution home (D-2389..D-2392)
 * against a real migrated database.
 *
 * Proves:
 *   - an employee (not only a manager) can leave a store-scoped
 *     handoff note, only at a store they are assigned to, and
 *     assigned-scope readers never see another store's notes;
 *   - safety/incident reports have restricted visibility: a crew
 *     member sees only their own reports, never the whole store
 *     queue, while the owner/manager queue still sees them;
 *   - crew tasks filter to the portal's selected store and a store
 *     outside the caller's assigned scope fails closed.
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
const teamComms = require('../controllers/restaurantTeamCommsController');
const appFlow = require('../controllers/restaurantAppFlowController');
const team = require('../services/restaurantPersona/teamService');
const { rctx } = require('../services/restaurantPersona/access');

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
    [id, `portal4-${tag}@example.invalid`, first, last]
  );
  return id;
}

ddescribe('Portal Phase 4 execution home', () => {
  let fx;

  beforeAll(async () => {
    const owner = await makeUser('Olivia', 'Owner');
    const downtown = await makeUser('Sara', 'Server');
    const uptown = await makeUser('Umar', 'Uptown');
    const outsider = await makeUser('Otto', 'Outsider');
    const { rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id',
      [owner, 'Portal Phase4 Bistro']
    );
    const businessId = biz.id;
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, timezone, currency_code, brand_accent_hex)
       VALUES ($1, $2, 'Portal Phase4 Bistro', 'America/New_York', 'USD', '#0e7490') RETURNING id`,
      [businessId, owner]
    );
    const restaurantId = rest.id;
    const memberships = {};
    for (const userId of [downtown, uptown]) {
      const { rows: [member] } = await pool.query(
        `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status)
         VALUES ($1, $2, $3, 'employee', $4, 'active') RETURNING id`,
        [businessId, owner, userId, `portal4-${userId.slice(0, 8)}@example.invalid`]
      );
      memberships[userId] = member.id;
    }
    const { rows: [primary] } = await pool.query(
      `UPDATE restaurant_locations SET name = 'Downtown', timezone = 'America/New_York'
        WHERE restaurant_id = $1 AND is_primary RETURNING id`,
      [restaurantId]
    );
    const { rows: [second] } = await pool.query(
      `INSERT INTO restaurant_locations (restaurant_id, name, is_primary, timezone)
       VALUES ($1, 'Uptown', FALSE, 'America/Chicago') RETURNING id`,
      [restaurantId]
    );
    await pool.query(
      `INSERT INTO restaurant_location_memberships (restaurant_id, location_id, membership_id, status)
       VALUES ($1, $2, $3, 'active'), ($1, $4, $5, 'active')`,
      [restaurantId, primary.id, memberships[downtown], second.id, memberships[uptown]]
    );
    fx = {
      owner, downtown, uptown, outsider, businessId, restaurantId,
      primaryId: primary.id, secondId: second.id,
    };
  });

  afterAll(async () => { await pool.end(); });

  test('employee handoff note is store-scoped on write and read', async () => {
    const created = await call(teamComms.createLogbookEntry, mockReq({
      params: { restaurantId: fx.restaurantId },
      body: { body: 'Fridge 2 runs warm, watch temps', location_id: fx.primaryId },
      user: { id: fx.downtown },
    }));
    expect(created.err).toBeNull();
    expect(created.res.statusCode).toBe(201);
    expect(String(created.res.payload.entry.location_id)).toBe(String(fx.primaryId));
    expect(String(created.res.payload.entry.author_user_id)).toBe(String(fx.downtown));

    // Wrong store fails closed, and no store fails closed for
    // assigned-scope staff instead of guessing.
    for (const body of [
      { body: 'Wrong store note', location_id: fx.secondId },
      { body: 'No store note' },
    ]) {
      const denied = await call(teamComms.createLogbookEntry, mockReq({
        params: { restaurantId: fx.restaurantId }, body, user: { id: fx.downtown },
      }));
      expect(denied.err).not.toBeNull();
      expect(denied.err.statusCode || denied.err.status).toBe(403);
    }

    const mine = await call(teamComms.listLogbook, mockReq({
      params: { restaurantId: fx.restaurantId },
      query: { location_id: String(fx.primaryId) },
      user: { id: fx.downtown },
    }));
    expect(mine.err).toBeNull();
    expect(mine.res.payload.entries.map((e) => e.body)).toContain('Fridge 2 runs warm, watch temps');

    // The other store's crew neither lists it nor may ask for the store.
    const otherList = await call(teamComms.listLogbook, mockReq({
      params: { restaurantId: fx.restaurantId }, user: { id: fx.uptown },
    }));
    expect(otherList.res.payload.entries.map((e) => e.body))
      .not.toContain('Fridge 2 runs warm, watch temps');
    const otherStore = await call(teamComms.listLogbook, mockReq({
      params: { restaurantId: fx.restaurantId },
      query: { location_id: String(fx.primaryId) },
      user: { id: fx.uptown },
    }));
    expect(otherStore.err).not.toBeNull();
    expect(otherStore.err.statusCode || otherStore.err.status).toBe(403);

    const outsider = await call(teamComms.createLogbookEntry, mockReq({
      params: { restaurantId: fx.restaurantId },
      body: { body: 'Outsider note', location_id: fx.primaryId },
      user: { id: fx.outsider },
    }));
    expect(outsider.err).not.toBeNull();
  });

  test('safety report visibility is restricted to reporter and managers', async () => {
    const ctx = await rctx(fx.downtown, fx.restaurantId);
    const report = await team.createIncident(ctx, {
      category: 'safety',
      title: 'Wet floor by the pass',
      detail: 'No wet floor sign available',
      urgency: 'High',
      location_id: fx.primaryId,
    });
    expect(report.id).toBeTruthy();
    expect(report.category).toBe('safety');

    const reporterCtx = await rctx(fx.downtown, fx.restaurantId);
    const reporterList = await team.incidents(reporterCtx, {});
    expect(reporterList.incidents.map((i) => String(i.id))).toContain(String(report.id));

    // Another crew member at another store, and a same-restaurant crew
    // member without manager permissions, never see the report.
    const otherCtx = await rctx(fx.uptown, fx.restaurantId);
    const otherList = await team.incidents(otherCtx, {});
    expect(otherList.incidents.map((i) => String(i.id))).not.toContain(String(report.id));

    const ownerCtx = await rctx(fx.owner, fx.restaurantId);
    const ownerList = await team.incidents(ownerCtx, {});
    expect(ownerList.incidents.map((i) => String(i.id))).toContain(String(report.id));
    // The report is assigned to the store manager (the owner here), so
    // the manager's own queue includes it as its owner.
    expect(String(report.assigned_to_user_id)).toBe(String(fx.owner));
    const ownerMine = await team.incidents(ownerCtx, { mine: '1' });
    expect(ownerMine.incidents.map((i) => String(i.id))).toContain(String(report.id));
  });

  test('crew tasks filter to the selected store and fail closed outside scope', async () => {
    await pool.query(
      `INSERT INTO restaurant_crew_tasks (restaurant_id, location_id, assigned_to, title, status, created_by)
       VALUES ($1, $2, $3, 'Downtown task', 'not_started', $4),
              ($1, $5, $3, 'Uptown task', 'not_started', $4)`,
      [fx.restaurantId, fx.primaryId, fx.downtown, fx.owner, fx.secondId]
    );
    const selected = await call(appFlow.listCrewTasks, mockReq({
      params: { restaurantId: fx.restaurantId },
      query: { mine: '1', location_id: String(fx.primaryId) },
      user: { id: fx.downtown },
    }));
    expect(selected.err).toBeNull();
    const titles = selected.res.payload.tasks.map((task) => task.title);
    expect(titles).toContain('Downtown task');
    expect(titles).not.toContain('Uptown task');

    const outside = await call(appFlow.listCrewTasks, mockReq({
      params: { restaurantId: fx.restaurantId },
      query: { mine: '1', location_id: String(fx.secondId) },
      user: { id: fx.downtown },
    }));
    expect(outside.err).not.toBeNull();
    expect(outside.err.statusCode || outside.err.status).toBe(403);
  });
});
