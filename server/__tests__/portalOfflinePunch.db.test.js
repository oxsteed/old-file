'use strict';

/**
 * DB tests: portal Phase 2 offline clock (D-2345..D-2348). A signed
 * queue runs clock-in -> break -> clock-out through network loss at
 * claimed times; duplicate replay is idempotent; PIN-required and
 * minor clock-ins, late sync, and sequence gaps surface as recorded
 * conflicts without creating punches; manager acknowledgement is
 * append-only and employee-scoped reads never leak another employee.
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
const offline = require('../services/portalOfflinePunch');
const runnerOffline = require('../services/runnerOffline');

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
    [id, `portal2-${tag}@example.invalid`, first, last]
  );
  return id;
}

function makeDevice(businessId) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const device = {
    id: crypto.randomUUID(),
    publicJwk: publicKey.export({ format: 'jwk' }),
    sequence: 0,
    lastHash: null,
  };
  device.sign = (action, payload, overrides = {}) => {
    device.sequence += 1;
    const event = {
      event_id: crypto.randomUUID(),
      device_id: device.id,
      business_id: Number(businessId),
      action,
      payload,
      prev_hash: device.lastHash,
      sequence: device.sequence,
      client_ts: new Date().toISOString(),
      ...overrides,
    };
    event.payload_hash = runnerOffline.payloadHash(event.payload);
    event.signature = crypto.sign(
      'sha256', Buffer.from(offline.signingPayload(event)),
      { key: privateKey, dsaEncoding: 'ieee-p1363' }
    ).toString('base64url');
    device.lastHash = offline.eventHash(event);
    return event;
  };
  return device;
}

ddescribe('Portal Phase 2 offline punch backend', () => {
  let fx;
  beforeAll(async () => {
    const owner = await makeUser('Olivia', 'Owner');
    const manager = await makeUser('Manny', 'Manager');
    const employee = await makeUser('Erin', 'Employee');
    const pinEmployee = await makeUser('Paul', 'Pin');
    const minorEmployee = await makeUser('Mia', 'Minor');
    const { rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id',
      [owner, 'Portal Phase2 Diner']
    );
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, timezone, currency_code)
       VALUES ($1, $2, 'Portal Phase2 Diner', 'America/New_York', 'USD') RETURNING id`,
      [biz.id, owner]
    );
    for (const [userId, role] of [
      [manager, 'manager'], [employee, 'employee'],
      [pinEmployee, 'employee'], [minorEmployee, 'employee'],
    ]) {
      await pool.query(
        `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status)
         VALUES ($1, $2, $3, $4, $5, 'active')`,
        [biz.id, owner, userId, role, `portal2-${userId.slice(0, 8)}@example.invalid`]
      );
    }
    const { rows: [primary] } = await pool.query(
      `UPDATE restaurant_locations SET name = 'Downtown'
        WHERE restaurant_id = $1 AND is_primary RETURNING id`,
      [rest.id]
    );
    await pool.query(
      `INSERT INTO restaurant_staff_pins
         (restaurant_id, staff_user_id, pin_hash, is_active, location_id)
       VALUES ($1, $2, 'not-a-real-pin-hash', TRUE, $3)`,
      [rest.id, pinEmployee, primary.id]
    );
    await pool.query(
      `INSERT INTO business_staff_labor_profiles (business_id, user_id, minor_band, minor_until)
       VALUES ($1, $2, 'age_16_17', (CURRENT_DATE + 365)::date)`,
      [biz.id, minorEmployee]
    );
    fx = {
      owner, manager, employee, pinEmployee, minorEmployee,
      businessId: biz.id, restaurantId: rest.id, locationId: primary.id,
      device: makeDevice(biz.id),
    };
  });
  afterAll(async () => { await pool.end(); });

  async function register(device, userId = fx.employee) {
    return call(staffCtrl.registerOfflinePunchDevice, mockReq({
      params: { businessId: fx.businessId },
      body: { deviceId: device.id, publicKeyJwk: device.publicJwk },
      user: { id: userId },
    }));
  }
  async function sync(device, events, userId = fx.employee) {
    return call(staffCtrl.syncOfflinePunches, mockReq({
      params: { businessId: fx.businessId },
      body: { deviceId: device.id, events },
      user: { id: userId },
    }));
  }

  test('device registration is idempotent and key-bound', async () => {
    const first = await register(fx.device);
    expect(first.err).toBeNull();
    expect(first.res.statusCode).toBe(201);
    const again = await register(fx.device);
    expect(again.err).toBeNull();
    expect(again.res.statusCode).toBe(200);
    const stolen = await register(fx.device, fx.pinEmployee);
    expect(stolen.res.statusCode).toBe(409);
    expect(stolen.res.payload.code).toBe('offline_device_conflict');
  });

  test('offline queue runs a full shift at claimed times', async () => {
    const now = Date.now();
    const at = (minsAgo) => new Date(now - minsAgo * 60000).toISOString();
    const events = [
      fx.device.sign('clock_in', { location_id: fx.locationId }, { client_ts: at(180) }),
      fx.device.sign('break_start', {}, { client_ts: at(120) }),
      fx.device.sign('break_end', {}, { client_ts: at(90) }),
      fx.device.sign('clock_out', {
        break_attestation: { mealBreakTaken: true },
      }, { client_ts: at(5) }),
    ];
    fx.appliedEvents = events;
    const { res, err } = await sync(fx.device, events);
    expect(err).toBeNull();
    expect(res.payload.results.map((r) => r.result))
      .toEqual(['applied', 'applied', 'applied', 'applied']);
    expect(res.payload.device.last_sequence).toBe(4);

    const { rows: [entry] } = await pool.query(
      `SELECT clock_in_at, clock_out_at, hours_worked, source, punch_meta, breaks
         FROM business_time_entries
        WHERE business_id = $1 AND user_id = $2`,
      [fx.businessId, fx.employee]
    );
    expect(entry.source).toBe('offline');
    expect(new Date(entry.clock_in_at).getTime()).toBe(now - 180 * 60000);
    expect(new Date(entry.clock_out_at).getTime()).toBe(now - 5 * 60000);
    // 175 minutes minus a 30-minute break = 2.42 hours.
    expect(Number(entry.hours_worked)).toBeCloseTo(2.42, 2);
    expect(entry.punch_meta.offline.event_id).toBe(events[0].event_id);
    expect(entry.punch_meta.last_offline_event.event_id).toBe(events[3].event_id);
    expect(entry.breaks).toHaveLength(1);
    expect(entry.breaks[0].offline_event_id).toBe(events[1].event_id);
  });

  test('duplicate replay is idempotent and creates no second punch', async () => {
    const { res, err } = await sync(fx.device, [fx.appliedEvents[0]]);
    expect(err).toBeNull();
    expect(res.payload.results[0].duplicate).toBe(true);
    expect(res.payload.results[0].result).toBe('applied');
    const { rows } = await pool.query(
      'SELECT id FROM business_time_entries WHERE business_id = $1 AND user_id = $2',
      [fx.businessId, fx.employee]
    );
    expect(rows).toHaveLength(1);
  });

  test('PIN-required and minor clock-ins conflict without creating punches', async () => {
    const pinDevice = makeDevice(fx.businessId);
    await register(pinDevice, fx.pinEmployee);
    const pinEvent = pinDevice.sign('clock_in', { location_id: fx.locationId });
    const pinSync = await sync(pinDevice, [pinEvent], fx.pinEmployee);
    expect(pinSync.res.payload.results[0].result).toBe('conflict');
    expect(pinSync.res.payload.results[0].reason).toBe('pin_required_offline');
    fx.pinEvent = pinEvent;

    const minorDevice = makeDevice(fx.businessId);
    await register(minorDevice, fx.minorEmployee);
    const minorEvent = minorDevice.sign('clock_in', { location_id: fx.locationId });
    const minorSync = await sync(minorDevice, [minorEvent], fx.minorEmployee);
    expect(minorSync.res.payload.results[0].result).toBe('conflict');
    expect(minorSync.res.payload.results[0].reason).toBe('minor_review_required');

    const { rows } = await pool.query(
      `SELECT id FROM business_time_entries
        WHERE business_id = $1 AND user_id = ANY($2::uuid[])`,
      [fx.businessId, [fx.pinEmployee, fx.minorEmployee]]
    );
    expect(rows).toHaveLength(0);
  });

  test('late sync and clock-out without an open punch conflict, head still advances', async () => {
    const late = fx.device.sign('clock_in', { location_id: fx.locationId }, {
      client_ts: new Date(Date.now() - 73 * 3600000).toISOString(),
    });
    const orphanOut = fx.device.sign('clock_out', {});
    const { res, err } = await sync(fx.device, [late, orphanOut]);
    expect(err).toBeNull();
    expect(res.payload.results.map((r) => [r.result, r.reason])).toEqual([
      ['conflict', 'late_sync'],
      ['conflict', 'no_open_punch'],
    ]);
    expect(res.payload.device.last_sequence).toBe(6);
  });

  test('conflicts are own-scoped for employees, all for managers, ack is append-only', async () => {
    const own = await call(staffCtrl.listOfflinePunchConflicts, mockReq({
      params: { businessId: fx.businessId }, user: { id: fx.employee },
    }));
    expect(own.err).toBeNull();
    expect(own.res.payload.conflicts.every(
      (c) => String(c.user_id) === String(fx.employee)
    )).toBe(true);
    expect(own.res.payload.conflicts.length).toBeGreaterThanOrEqual(2);

    const mgr = await call(staffCtrl.listOfflinePunchConflicts, mockReq({
      params: { businessId: fx.businessId }, user: { id: fx.manager },
    }));
    expect(mgr.res.payload.viewer.can_manage).toBe(true);
    expect(mgr.res.payload.conflicts.some(
      (c) => c.event_id === fx.pinEvent.event_id
    )).toBe(true);

    const ack = await call(staffCtrl.acknowledgeOfflinePunchConflict, mockReq({
      params: { businessId: fx.businessId, eventId: fx.pinEvent.event_id },
      body: {}, user: { id: fx.manager },
    }));
    expect(ack.err).toBeNull();
    expect(ack.res.payload.resolved).toBe(true);
    const ackAgain = await call(staffCtrl.acknowledgeOfflinePunchConflict, mockReq({
      params: { businessId: fx.businessId, eventId: fx.pinEvent.event_id },
      body: {}, user: { id: fx.manager },
    }));
    expect(ackAgain.res.payload.already_resolved).toBe(true);

    const employeeAck = await call(staffCtrl.acknowledgeOfflinePunchConflict, mockReq({
      params: { businessId: fx.businessId, eventId: fx.pinEvent.event_id },
      body: {}, user: { id: fx.employee },
    }));
    expect(employeeAck.res.statusCode).toBe(403);

    await expect(pool.query(
      `UPDATE business_staff_offline_punch_events SET result = 'applied'
        WHERE event_id = $1`,
      [fx.pinEvent.event_id]
    )).rejects.toThrow(/append-only/);
  });
});
