'use strict';

/**
 * DB tests: runner Phase 3 offline checkpoint (D-2337..D-2340).
 * Signed queue completes pickup -> en route -> proof through network
 * loss; duplicate replay is idempotent; state conflict, tamper, clock
 * skew, late sync, sequence gap, and revoked device surface as
 * recorded conflicts without overwriting server state; manager
 * acknowledgement is append-only.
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
const runnerCtrl = require('../controllers/restaurantRunnerController');
const appFlow = require('../controllers/restaurantAppFlowController');
const offline = require('../services/runnerOffline');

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
    [id, `runner3-${tag}@example.invalid`, first, last]
  );
  return id;
}

// A device signs chained events exactly like the web queue.
function makeDevice(restaurantId) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const device = {
    id: crypto.randomUUID(),
    publicJwk: publicKey.export({ format: 'jwk' }),
    sequence: 0,
    lastHash: null,
  };
  device.sign = (taskId, action, payload, overrides = {}) => {
    device.sequence += 1;
    const event = {
      event_id: crypto.randomUUID(),
      device_id: device.id,
      restaurant_id: Number(restaurantId),
      task_id: Number(taskId),
      action,
      payload,
      prev_hash: device.lastHash,
      sequence: device.sequence,
      client_ts: new Date().toISOString(),
      ...overrides,
    };
    event.payload_hash = offline.payloadHash(event.payload);
    event.signature = crypto.sign(
      'sha256', Buffer.from(offline.signingPayload(event)),
      { key: privateKey, dsaEncoding: 'ieee-p1363' }
    ).toString('base64url');
    device.lastHash = offline.eventHash(event);
    return event;
  };
  return device;
}

ddescribe('Runner Phase 3 offline backend', () => {
  let fx;
  beforeAll(async () => {
    const owner = await makeUser('Olivia', 'Owner');
    const manager = await makeUser('Manny', 'Manager');
    const runner = await makeUser('Rita', 'Runner');
    const otherRunner = await makeUser('Omar', 'Other');
    const { rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id',
      [owner, 'Runner Phase3 Diner']
    );
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, timezone, currency_code)
       VALUES ($1, $2, 'Runner Phase3 Diner', 'America/New_York', 'USD') RETURNING id`,
      [biz.id, owner]
    );
    const restaurantId = rest.id;
    for (const [userId, role] of [[manager, 'manager'], [runner, 'employee'], [otherRunner, 'employee']]) {
      await pool.query(
        `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status)
         VALUES ($1, $2, $3, $4, $5, 'active')`,
        [biz.id, owner, userId, role, `runner3-${userId.slice(0, 8)}@example.invalid`]
      );
    }
    const { rows: [primary] } = await pool.query(
      `UPDATE restaurant_locations SET name = 'Downtown'
        WHERE restaurant_id = $1 AND is_primary RETURNING id`,
      [restaurantId]
    );
    async function makeTask({ ref, status, assignedTo = null }) {
      const { rows: [order] } = await pool.query(
        `INSERT INTO food_orders
           (restaurant_id, business_id, location_id, guest_name, fulfillment_type,
            status, payment_status, subtotal_cents, tax_cents, tip_cents, total_cents,
            delivery_fee_cents, currency_code, queue_number, metadata)
         VALUES ($1,$2,$3,'Guest','delivery','ready','paid',1500,100,400,2000,300,'USD',$4,'{}'::jsonb)
         RETURNING id`,
        [restaurantId, biz.id, primary.id, Math.floor(Math.random() * 90000) + 1000]
      );
      const { rows: [task] } = await pool.query(
        `INSERT INTO restaurant_runner_tasks
           (restaurant_id, location_id, food_order_id, order_reference, stop_name, task_type,
            status, requires_proof, cash_collection_required, assigned_to, created_by)
         VALUES ($1,$2,$3,$4,'1 Main St','Delivery',$5,TRUE,FALSE,$6,$7)
         RETURNING id`,
        [restaurantId, primary.id, order.id, ref, status, assignedTo, owner]
      );
      return { taskId: task.id, orderId: order.id };
    }
    const delivery = await makeTask({ ref: '#offline', status: 'Ready', assignedTo: runner });
    const conflictTask = await makeTask({ ref: '#conflict', status: 'Assigned', assignedTo: runner });
    fx = {
      owner, manager, runner, otherRunner, restaurantId,
      locationId: primary.id, delivery, conflictTask,
      device: makeDevice(restaurantId),
    };
  });
  afterAll(async () => { await pool.end(); });

  async function register(device, userId = fx.runner) {
    return call(runnerCtrl.registerRunnerDevice, mockReq({
      params: { restaurantId: fx.restaurantId },
      body: { deviceId: device.id, publicKeyJwk: device.publicJwk },
      user: { id: userId },
    }));
  }
  async function sync(device, events, userId = fx.runner) {
    return call(runnerCtrl.syncRunnerOfflineEvents, mockReq({
      params: { restaurantId: fx.restaurantId },
      body: { deviceId: device.id, events },
      user: { id: userId },
    }));
  }

  test('device registration is idempotent and key-bound', async () => {
    const first = await register(fx.device);
    expect(first.err).toBeNull();
    expect(first.res.statusCode).toBe(201);
    expect(first.res.payload.device.last_sequence).toBe(0);
    const again = await register(fx.device);
    expect(again.err).toBeNull();
    expect(again.res.statusCode).toBe(200);
    const stolen = await register(fx.device, fx.otherRunner);
    expect(stolen.err?.code).toBe('runner_device_conflict');
  });

  test('offline queue completes pickup, en route, and proof in order', async () => {
    const events = [
      fx.device.sign(fx.delivery.taskId, 'status',
        { to_status: 'Picked up', expected_status: 'Ready' }),
      fx.device.sign(fx.delivery.taskId, 'status',
        { to_status: 'En route', expected_status: 'Picked up' }),
      fx.device.sign(fx.delivery.taskId, 'proof',
        { method: 'delivery', note: 'Left with customer', expected_status: 'En route' }),
    ];
    fx.appliedEvents = events;
    const { res, err } = await sync(fx.device, events);
    expect(err).toBeNull();
    expect(res.payload.results.map((r) => r.result)).toEqual(['applied', 'applied', 'applied']);
    expect(res.payload.results[2].applied_status).toBe('Completed');
    expect(res.payload.device.last_sequence).toBe(3);

    const { rows: [task] } = await pool.query(
      'SELECT status, picked_up_at, completed_at FROM restaurant_runner_tasks WHERE id = $1',
      [fx.delivery.taskId]
    );
    expect(task.status).toBe('Completed');
    expect(task.picked_up_at).toBeTruthy();
    const { rows: [order] } = await pool.query(
      'SELECT status FROM food_orders WHERE id = $1', [fx.delivery.orderId]
    );
    expect(order.status).toBe('completed');
    const { rows: proofs } = await pool.query(
      'SELECT method, note FROM restaurant_runner_proofs WHERE task_id = $1',
      [fx.delivery.taskId]
    );
    expect(proofs).toEqual([{ method: 'delivery', note: 'Left with customer' }]);
  });

  test('duplicate replay returns stored result without reapplying', async () => {
    const { res, err } = await sync(fx.device, [fx.appliedEvents[2]]);
    expect(err).toBeNull();
    expect(res.payload.results[0]).toEqual(expect.objectContaining({
      result: 'applied', duplicate: true,
    }));
    const { rows: proofs } = await pool.query(
      'SELECT id FROM restaurant_runner_proofs WHERE task_id = $1',
      [fx.delivery.taskId]
    );
    expect(proofs).toHaveLength(1);
  });

  test('state conflict surfaces without overwriting; manager acknowledges', async () => {
    // Runner queued Ready while Assigned, but manager cancels first
    // (server state moves), so sync must conflict, never resurrect.
    const event = fx.device.sign(fx.conflictTask.taskId, 'status',
      { to_status: 'Ready', expected_status: 'Assigned' });
    const cancelled = await call(runnerCtrl.updateTaskStatus, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.conflictTask.taskId },
      body: { status: 'Cancelled', reason: 'customer cancelled' },
      user: { id: fx.manager },
    }));
    expect(cancelled.err).toBeNull();

    const { res, err } = await sync(fx.device, [event]);
    expect(err).toBeNull();
    expect(res.payload.results[0]).toEqual(expect.objectContaining({
      result: 'conflict', reason: 'state_conflict',
    }));
    const { rows: [task] } = await pool.query(
      'SELECT status FROM restaurant_runner_tasks WHERE id = $1',
      [fx.conflictTask.taskId]
    );
    expect(task.status).toBe('Cancelled');

    const list = await call(runnerCtrl.listRunnerOfflineConflicts, mockReq({
      params: { restaurantId: fx.restaurantId }, user: { id: fx.manager },
    }));
    expect(list.err).toBeNull();
    const conflict = list.res.payload.conflicts
      .find((c) => c.event_id === event.event_id);
    expect(conflict).toEqual(expect.objectContaining({
      reason: 'state_conflict', current_status: 'Cancelled', resolved: false,
    }));
    expect(conflict.allowed_actions).toEqual([{ action: 'acknowledge_conflict' }]);

    // Runner sees own conflict but cannot acknowledge it.
    const ownList = await call(runnerCtrl.listRunnerOfflineConflicts, mockReq({
      params: { restaurantId: fx.restaurantId }, user: { id: fx.runner },
    }));
    expect(ownList.res.payload.conflicts.some((c) => c.event_id === event.event_id)).toBe(true);
    const runnerAck = await call(runnerCtrl.acknowledgeRunnerOfflineConflict, mockReq({
      params: { restaurantId: fx.restaurantId, eventId: event.event_id },
      body: {}, user: { id: fx.runner },
    }));
    expect(runnerAck.err).toBeTruthy();

    const ack = await call(runnerCtrl.acknowledgeRunnerOfflineConflict, mockReq({
      params: { restaurantId: fx.restaurantId, eventId: event.event_id },
      body: { note: 'customer cancelled, runner notified' },
      user: { id: fx.manager },
    }));
    expect(ack.err).toBeNull();
    expect(ack.res.payload.resolved).toBe(true);
    const ackAgain = await call(runnerCtrl.acknowledgeRunnerOfflineConflict, mockReq({
      params: { restaurantId: fx.restaurantId, eventId: event.event_id },
      body: {}, user: { id: fx.manager },
    }));
    expect(ackAgain.res.payload.already_resolved).toBe(true);

    await expect(pool.query(
      `UPDATE restaurant_runner_offline_events SET result = 'applied' WHERE event_id = $1`,
      [event.event_id]
    )).rejects.toThrow(/append-only/);
  });

  test('tamper, skew, late sync, and gap are recorded conflicts; bad signature is rejected unrecorded', async () => {
    const taskId = fx.conflictTask.taskId;
    const tampered = fx.device.sign(taskId, 'issue',
      { note: 'gate locked', severity: 'high', issue_type: 'unsafe_location', expected_status: 'Cancelled' });
    tampered.payload = { ...tampered.payload, note: 'changed after signing' };
    // Re-signing is impossible for the tamperer; payload_hash now also
    // disagrees, but signature fails first, so it is rejected and the
    // chain head does not move. The device re-anchors by re-signing
    // the same sequence slot with the true payload.
    const bad = await sync(fx.device, [tampered]);
    expect(bad.res.payload.results[0]).toEqual(expect.objectContaining({
      result: 'rejected', reason: 'bad_signature',
    }));
    const { rows: recorded } = await pool.query(
      'SELECT event_id FROM restaurant_runner_offline_events WHERE event_id = $1',
      [tampered.event_id]
    );
    expect(recorded).toHaveLength(0);
    fx.device.sequence -= 1;
    fx.device.lastHash = tampered.prev_hash;

    const skewed = fx.device.sign(taskId, 'issue',
      { note: 'clock ahead', expected_status: 'Cancelled' },
      { client_ts: new Date(Date.now() + 60 * 60 * 1000).toISOString() });
    const late = fx.device.sign(taskId, 'issue',
      { note: 'four days old', expected_status: 'Cancelled' },
      { client_ts: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString() });
    const { res } = await sync(fx.device, [skewed, late]);
    expect(res.payload.results.map((r) => [r.result, r.reason])).toEqual([
      ['conflict', 'clock_skew'],
      ['conflict', 'late_sync'],
    ]);

    // Gap: skip a sequence number; recorded, head advances past it.
    fx.device.sequence += 1;
    const gap = fx.device.sign(taskId, 'issue',
      { note: 'missing predecessor', expected_status: 'Cancelled' });
    const gapSync = await sync(fx.device, [gap]);
    expect(gapSync.res.payload.results[0]).toEqual(expect.objectContaining({
      result: 'conflict', reason: 'sequence_gap',
    }));
    expect(gapSync.res.payload.device.last_sequence).toBe(gap.sequence);
  });

  test('revoked device events conflict and never apply; re-register refused', async () => {
    const device2 = makeDevice(fx.restaurantId);
    const registered = await register(device2);
    expect(registered.err).toBeNull();
    const revoked = await call(runnerCtrl.revokeRunnerDevice, mockReq({
      params: { restaurantId: fx.restaurantId, deviceId: device2.id },
      user: { id: fx.manager },
    }));
    expect(revoked.err).toBeNull();
    expect(revoked.res.payload.device.revoked).toBe(true);

    const event = device2.sign(fx.conflictTask.taskId, 'status',
      { to_status: 'Ready', expected_status: 'Cancelled' });
    const { res, err } = await sync(device2, [event]);
    expect(err).toBeNull();
    expect(res.payload.results[0]).toEqual(expect.objectContaining({
      result: 'conflict', reason: 'device_revoked',
    }));
    const reRegister = await register(device2);
    expect(reRegister.err?.code).toBe('runner_device_revoked');
  });

  test('unresolved offline conflict blocks settlement approval until acknowledged', async () => {
    const event = fx.device.sign(fx.delivery.taskId, 'issue',
      { note: 'customer disputes handoff', expected_status: 'Completed' });
    const { res } = await sync(fx.device, [event]);
    expect(res.payload.results[0].result).toBe('conflict');

    const pending = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.delivery.taskId },
      body: { status: 'pending', cashCollectedCents: 0 },
      user: { id: fx.runner },
    }));
    expect(pending.err).toBeNull();
    const approve = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.delivery.taskId },
      body: { status: 'approved' },
      user: { id: fx.manager },
    }));
    expect(approve.err?.code).toBe('runner_offline_conflict_unresolved');

    const ack = await call(runnerCtrl.acknowledgeRunnerOfflineConflict, mockReq({
      params: { restaurantId: fx.restaurantId, eventId: event.event_id },
      body: {}, user: { id: fx.manager },
    }));
    expect(ack.err).toBeNull();
    const approveAfter = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.delivery.taskId },
      body: { status: 'approved' },
      user: { id: fx.manager },
    }));
    expect(approveAfter.err).toBeNull();
  });

  test('unregistered device and oversized batch fail closed', async () => {
    const ghost = makeDevice(fx.restaurantId);
    const event = ghost.sign(fx.conflictTask.taskId, 'status',
      { to_status: 'Ready', expected_status: 'Cancelled' });
    const missing = await sync(ghost, [event]);
    expect(missing.err?.code).toBe('runner_device_not_registered');
    const big = await sync(fx.device, Array.from({ length: 51 }, () => event));
    expect(big.err?.code).toBe('validation_failed');
  });
});
