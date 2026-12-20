'use strict';

/**
 * DB tests: portal Phase 1 shift ledger (D-2385..D-2388). Punch facts
 * dual-write hash-chained events in the same transaction; employee
 * reads own chain only; dispute lifecycle; manager export verifies;
 * append-only trigger; idempotent replay; assigned-store manager
 * cannot export a chain with events outside their stores.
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
  } catch { return false; }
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
const staffCtrl = require('../controllers/businessStaffScheduleController');
const shiftLedger = require('../services/restaurantShiftLedger');
const { withTransaction } = require('../utils/transaction');

function mockReq({ params = {}, query = {}, body = {}, user = { id: 'nobody' }, ...rest } = {}) {
  return { params, query, body, user, headers: {}, ...rest };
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
    [id, `portal1-${tag}@example.invalid`, first, last]
  );
  return id;
}

ddescribe('Portal Phase 1 shift ledger backend', () => {
  let fx;
  beforeAll(async () => {
    const owner = await makeUser('Olivia', 'Owner');
    const manager = await makeUser('Manny', 'Manager');
    const employee = await makeUser('Erin', 'Employee');
    const other = await makeUser('Omar', 'Other');
    const outsider = await makeUser('Uma', 'Outsider');
    const { rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id',
      [owner, 'Portal Phase1 Diner']
    );
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, timezone, currency_code)
       VALUES ($1, $2, 'Portal Phase1 Diner', 'America/New_York', 'USD') RETURNING id`,
      [biz.id, owner]
    );
    for (const [userId, role] of [
      [manager, 'manager'], [employee, 'employee'], [other, 'employee'],
    ]) {
      await pool.query(
        `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status)
         VALUES ($1, $2, $3, $4, $5, 'active')`,
        [biz.id, owner, userId, role, `portal1-${userId.slice(0, 8)}@example.invalid`]
      );
    }
    const { rows: [primary] } = await pool.query(
      `UPDATE restaurant_locations SET name = 'Downtown'
        WHERE restaurant_id = $1 AND is_primary RETURNING id`,
      [rest.id]
    );
    fx = {
      owner, manager, employee, other, outsider,
      businessId: biz.id, restaurantId: rest.id, locationId: primary.id,
    };
  });
  afterAll(async () => { await pool.end(); });

  const as = (userId, extra = {}) => mockReq({
    params: { businessId: fx.businessId }, user: { id: userId }, ...extra,
  });

  test('publish, clock, and break facts dual-write chained events', async () => {
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const { rows: [shift] } = await pool.query(
      `INSERT INTO business_staff_shifts
         (business_id, user_id, shift_date, start_time, end_time, role_label, location_id, restaurant_id)
       VALUES ($1,$2,$3,'09:00','17:00','Server',$4,$5) RETURNING id`,
      [fx.businessId, fx.employee, tomorrow, fx.locationId, fx.restaurantId]
    );
    fx.shiftId = shift.id;
    const published = await call(staffCtrl.publishShifts, as(fx.manager, {
      body: { shift_ids: [shift.id] },
    }));
    expect(published.err).toBeNull();
    expect(published.res.payload.published).toBe(1);

    const clockIn = await call(staffCtrl.clockIn, as(fx.employee, {
      body: { location_id: fx.locationId },
    }));
    expect(clockIn.err).toBeNull();
    expect(clockIn.res.statusCode).toBe(201);
    fx.entryId = clockIn.res.payload.id;

    const breakStart = await call(staffCtrl.punchBreak, mockReq({
      params: { businessId: fx.businessId, entryId: fx.entryId },
      body: { action: 'start' }, user: { id: fx.employee },
    }));
    expect(breakStart.err).toBeNull();
    const breakEnd = await call(staffCtrl.punchBreak, mockReq({
      params: { businessId: fx.businessId, entryId: fx.entryId },
      body: { action: 'end' }, user: { id: fx.employee },
    }));
    expect(breakEnd.err).toBeNull();

    const clockOut = await call(staffCtrl.clockOut, mockReq({
      params: { businessId: fx.businessId, entryId: fx.entryId },
      body: {}, user: { id: fx.employee },
    }));
    expect(clockOut.err).toBeNull();

    const { rows } = await pool.query(
      `SELECT event_type, prev_event_hash, event_hash, payload
         FROM restaurant_shift_ledger_events
        WHERE business_id = $1 AND employee_user_id = $2 ORDER BY id ASC`,
      [fx.businessId, fx.employee]
    );
    expect(rows.map((r) => r.event_type)).toEqual([
      'shift_published', 'clock_in', 'break_start', 'break_end', 'clock_out',
    ]);
    expect(rows[0].prev_event_hash).toBeNull();
    for (let i = 1; i < rows.length; i += 1) {
      expect(rows[i].prev_event_hash).toBe(rows[i - 1].event_hash);
    }
    // Payload minimization: no coordinates/IP/PIN anywhere.
    const serialized = JSON.stringify(rows.map((r) => r.payload));
    expect(serialized).not.toMatch(/latitude|longitude|staff_pin|"ip"/);
    const { rows: reasonRows } = await pool.query(
      `SELECT reason FROM restaurant_shift_ledger_events
        WHERE business_id = $1 AND reason IS NOT NULL`, [fx.businessId]
    );
    expect(reasonRows).toHaveLength(0);
  });

  test('employee reads own chain only; outsider and other employee see nothing of it', async () => {
    const mine = await call(staffCtrl.listMyShiftLedger, as(fx.employee));
    expect(mine.err).toBeNull();
    expect(mine.res.payload.events).toHaveLength(5);
    expect(mine.res.payload.events[0].event_type).toBe('clock_out');

    const otherMine = await call(staffCtrl.listMyShiftLedger, as(fx.other));
    expect(otherMine.res.payload.events).toHaveLength(0);

    const outsider = await call(staffCtrl.listMyShiftLedger, as(fx.outsider));
    expect(outsider.res.statusCode).toBe(403);

    const employeeManagerList = await call(staffCtrl.listShiftLedger, as(fx.employee));
    expect(employeeManagerList.res.statusCode).toBe(403);
  });

  test('dispute lifecycle: own event only, one open, manager resolves, no pay move', async () => {
    const mine = await call(staffCtrl.listMyShiftLedger, as(fx.employee));
    const clockOutEvent = mine.res.payload.events[0];

    const foreign = await call(staffCtrl.createShiftLedgerDispute, mockReq({
      params: { businessId: fx.businessId, eventId: clockOutEvent.id },
      body: { category: 'wrong_time', reason: 'Not my record' },
      user: { id: fx.other },
    }));
    expect(foreign.res.statusCode).toBe(404);

    const created = await call(staffCtrl.createShiftLedgerDispute, mockReq({
      params: { businessId: fx.businessId, eventId: clockOutEvent.id },
      body: { category: 'wrong_time', reason: 'I left 30 minutes later' },
      user: { id: fx.employee },
    }));
    expect(created.err).toBeNull();
    expect(created.res.statusCode).toBe(201);
    fx.disputeId = created.res.payload.dispute.id;

    const duplicate = await call(staffCtrl.createShiftLedgerDispute, mockReq({
      params: { businessId: fx.businessId, eventId: clockOutEvent.id },
      body: { category: 'other', reason: 'Again' },
      user: { id: fx.employee },
    }));
    expect(duplicate.res.statusCode).toBe(409);

    const queue = await call(staffCtrl.listShiftLedgerDisputes, as(fx.manager, {
      query: { status: 'open' },
    }));
    expect(queue.res.payload.disputes).toHaveLength(1);
    expect(queue.res.payload.viewer.can_manage).toBe(true);

    const employeeResolve = await call(staffCtrl.resolveShiftLedgerDispute, mockReq({
      params: { businessId: fx.businessId, disputeId: fx.disputeId },
      body: { status: 'resolved' }, user: { id: fx.employee },
    }));
    expect(employeeResolve.res.statusCode).toBe(403);

    const { rows: [before] } = await pool.query(
      'SELECT clock_out_at, hours_worked FROM business_time_entries WHERE id = $1',
      [fx.entryId]
    );
    const resolved = await call(staffCtrl.resolveShiftLedgerDispute, mockReq({
      params: { businessId: fx.businessId, disputeId: fx.disputeId },
      body: { status: 'resolved', note: 'Correction approved separately' },
      user: { id: fx.manager },
    }));
    expect(resolved.err).toBeNull();
    expect(resolved.res.payload.dispute.status).toBe('resolved');
    const { rows: [after] } = await pool.query(
      'SELECT clock_out_at, hours_worked FROM business_time_entries WHERE id = $1',
      [fx.entryId]
    );
    expect(after).toEqual(before);

    const again = await call(staffCtrl.resolveShiftLedgerDispute, mockReq({
      params: { businessId: fx.businessId, disputeId: fx.disputeId },
      body: { status: 'rejected' }, user: { id: fx.manager },
    }));
    expect(again.res.statusCode).toBe(409);
  });

  test('correction request and approval land on the chain; export verifies', async () => {
    const { rows: [entry] } = await pool.query(
      'SELECT clock_out_at FROM business_time_entries WHERE id = $1', [fx.entryId]
    );
    const later = new Date(new Date(entry.clock_out_at).getTime() + 30 * 60000).toISOString();
    const requested = await call(staffCtrl.requestTimeEntryCorrection, mockReq({
      params: { businessId: fx.businessId, entryId: fx.entryId },
      body: { clock_out_at: later, reason: 'Left 30 minutes later' },
      user: { id: fx.employee },
    }));
    expect(requested.err).toBeNull();
    expect(requested.res.statusCode).toBe(201);

    const decided = await call(staffCtrl.decideTimeEntryCorrection, mockReq({
      params: { businessId: fx.businessId, correctionId: requested.res.payload.id },
      body: { decision: 'approved' }, user: { id: fx.manager },
    }));
    expect(decided.err).toBeNull();

    const exported = await call(staffCtrl.exportShiftLedger, as(fx.manager, {
      query: { user_id: fx.employee },
    }));
    expect(exported.err).toBeNull();
    expect(exported.res.payload.chain_verification.valid).toBe(true);
    expect(exported.res.payload.events.map((e) => e.event_type)).toEqual([
      'shift_published', 'clock_in', 'break_start', 'break_end', 'clock_out',
      'dispute_opened', 'dispute_resolved',
      'correction_requested', 'correction_approved',
    ]);

    const employeeExport = await call(staffCtrl.exportShiftLedger, as(fx.employee, {
      query: { user_id: fx.employee },
    }));
    expect(employeeExport.res.statusCode).toBe(403);
  });

  test('assigned-store manager cannot export a chain outside their stores', async () => {
    const scoped = await call(staffCtrl.exportShiftLedger, mockReq({
      params: { businessId: fx.businessId },
      query: { user_id: fx.employee },
      user: { id: fx.manager },
      restaurantWorkforceScope: {
        scope: { mode: 'assigned', location_ids: [fx.locationId + 9999] },
      },
    }));
    expect(scoped.res.statusCode).toBe(403);
    expect(scoped.res.payload.code).toBe('ledger_outside_scope');
  });

  test('manual entry, manager edit, and void land on the chain', async () => {
    const manual = await call(staffCtrl.createManualTimeEntry, as(fx.manager, {
      body: {
        user_id: fx.other,
        entry_date: new Date().toISOString().slice(0, 10),
        hours_worked: 4,
        location_id: fx.locationId,
      },
    }));
    expect(manual.err).toBeNull();
    expect(manual.res.statusCode).toBe(201);
    const manualId = manual.res.payload.entry.id;

    const edited = await call(staffCtrl.editTimeEntry, mockReq({
      params: { businessId: fx.businessId, entryId: manualId },
      body: { description: 'Training', reason: 'Label the training hours' },
      user: { id: fx.manager },
    }));
    expect(edited.err).toBeNull();

    const voided = await call(staffCtrl.voidTimeEntry, mockReq({
      params: { businessId: fx.businessId, entryId: manualId },
      body: { reason: 'Duplicate manual entry' },
      user: { id: fx.manager },
    }));
    expect(voided.err).toBeNull();

    const mine = await call(staffCtrl.listMyShiftLedger, as(fx.other));
    expect(mine.res.payload.events.map((e) => e.event_type)).toEqual([
      'void', 'manager_edit', 'manager_edit',
    ]);
    // Description text never enters the ledger payload.
    expect(JSON.stringify(mine.res.payload.events)).not.toContain('Training');
  });

  test('append-only trigger and idempotent replay', async () => {
    await expect(pool.query(
      `UPDATE restaurant_shift_ledger_events SET reason = 'rewritten'
        WHERE business_id = $1`, [fx.businessId]
    )).rejects.toThrow(/append-only/);
    await expect(pool.query(
      'DELETE FROM restaurant_shift_ledger_events WHERE business_id = $1',
      [fx.businessId]
    )).rejects.toThrow(/append-only/);

    const replay = await withTransaction(pool, (client) => (
      shiftLedger.appendShiftLedgerEvent(client, {
        businessId: fx.businessId,
        locationId: fx.locationId,
        employeeUserId: fx.employee,
        timeEntryId: fx.entryId,
        eventType: 'clock_in',
        actorUserId: fx.employee,
        actorRole: 'employee',
        source: 'portal',
        occurredAt: new Date().toISOString(),
        idempotencyKey: `clock-in:${fx.entryId}`,
        payload: {},
      })
    ), 'ledger_replay_test');
    expect(replay.replayed).toBe(true);
    const { rows } = await pool.query(
      `SELECT id FROM restaurant_shift_ledger_events
        WHERE business_id = $1 AND idempotency_key = $2`,
      [fx.businessId, `clock-in:${fx.entryId}`]
    );
    expect(rows).toHaveLength(1);
  });
});
