'use strict';

/**
 * DB tests: runner Phase 1 dispatch (D-2318).
 * Presence truth (explicit offline hides offers/blocks claim), context
 * earnings/cash/next, dispatch board roster/exceptions, custody guard on
 * reassign, append-only dispatch audit, issue owner + resolve, decline undo.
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
    [id, `runner1-${tag}@example.invalid`, first, last]
  );
  return id;
}

ddescribe('Runner Phase 1 dispatch backend', () => {
  let fx;
  beforeAll(async () => {
    const owner = await makeUser('Olivia', 'Owner');
    const manager = await makeUser('Manny', 'Manager');
    const runner = await makeUser('Rita', 'Runner');
    const otherRunner = await makeUser('Omar', 'Other');
    const { rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id',
      [owner, 'Runner Phase1 Diner']
    );
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, timezone, currency_code)
       VALUES ($1, $2, 'Runner Phase1 Diner', 'America/New_York', 'USD') RETURNING id`,
      [biz.id, owner]
    );
    const restaurantId = rest.id;
    for (const [userId, role] of [[manager, 'manager'], [runner, 'employee'], [otherRunner, 'employee']]) {
      await pool.query(
        `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status)
         VALUES ($1, $2, $3, $4, $5, 'active')`,
        [biz.id, owner, userId, role, `runner1-${userId.slice(0, 8)}@example.invalid`]
      );
    }
    const { rows: [primary] } = await pool.query(
      `UPDATE restaurant_locations SET name = 'Downtown'
        WHERE restaurant_id = $1 AND is_primary RETURNING id`,
      [restaurantId]
    );
    async function makeTask({ ref, status, assignedTo = null, withOrder = false }) {
      let orderId = null;
      if (withOrder) {
        const { rows: [order] } = await pool.query(
          `INSERT INTO food_orders
             (restaurant_id, business_id, location_id, guest_name, fulfillment_type,
              status, payment_status, subtotal_cents, tax_cents, tip_cents, total_cents,
              delivery_fee_cents, currency_code, queue_number, metadata)
           VALUES ($1,$2,$3,'Guest','delivery','completed','unpaid',1500,100,400,2000,300,'USD',$4,$5::jsonb)
           RETURNING id`,
          [restaurantId, biz.id, primary.id, Math.floor(Math.random() * 90000) + 1000,
            JSON.stringify({ delivery_address: { line1: '1 Main St', city: 'Springfield', state: 'OH' } })]
        );
        orderId = order.id;
      }
      const { rows: [task] } = await pool.query(
        `INSERT INTO restaurant_runner_tasks
           (restaurant_id, location_id, food_order_id, order_reference, stop_name, task_type,
            status, requires_proof, cash_collection_required, assigned_to, created_by,
            completed_at)
         VALUES ($1,$2,$3,$4,'1 Main St','Delivery',$5,TRUE,TRUE,$6,$7,
                 CASE WHEN $5::varchar = 'Completed' THEN NOW() ELSE NULL END)
         RETURNING id`,
        [restaurantId, primary.id, orderId, ref, status, assignedTo, owner]
      );
      return task.id;
    }
    const offerTaskId = await makeTask({ ref: '#offer', status: 'Ready', withOrder: true });
    const activeTaskId = await makeTask({ ref: '#active', status: 'Assigned', assignedTo: runner, withOrder: true });
    const custodyTaskId = await makeTask({ ref: '#custody', status: 'En route', assignedTo: runner, withOrder: true });
    const doneTaskId = await makeTask({ ref: '#done', status: 'Completed', assignedTo: runner, withOrder: true });
    await pool.query(
      `INSERT INTO restaurant_runner_settlements
         (restaurant_id, location_id, task_id, runner_user_id, delivery_fee_cents, tip_cents,
          cash_collected_cents, cash_remitted_cents, status)
       VALUES ($1,$2,$3,$4,300,400,2000,500,'pending')`,
      [restaurantId, primary.id, doneTaskId, runner]
    );
    fx = {
      owner, manager, runner, otherRunner, restaurantId,
      locationId: primary.id, offerTaskId, activeTaskId, custodyTaskId, doneTaskId,
    };
  });
  afterAll(async () => { await pool.end(); });

  test('context: earnings today, cash owed, next stop, default online', async () => {
    const { res, err } = await call(runnerCtrl.getRunnerContext, mockReq({
      params: { restaurantId: fx.restaurantId }, user: { id: fx.runner },
    }));
    expect(err).toBeNull();
    expect(res.payload.presence).toEqual(expect.objectContaining({ online: true, explicit: false }));
    expect(res.payload.earnings_today_cents).toBe(700);
    expect(res.payload.cash_owed_cents).toBe(1500);
    expect(String(res.payload.next_task.id)).toBe(String(fx.custodyTaskId));
    expect(res.payload.offers_available).toBeGreaterThanOrEqual(1);
  });

  test('explicit offline hides offers and blocks claim; online restores', async () => {
    const off = await call(runnerCtrl.updateRunnerPresence, mockReq({
      params: { restaurantId: fx.restaurantId },
      body: { online: false, gpsStatus: 'denied' }, user: { id: fx.runner },
    }));
    expect(off.err).toBeNull();
    expect(off.res.payload.setup_blockers).toEqual(['offline', 'gps_denied']);

    const offers = await call(appFlow.listRunnerOffers, mockReq({
      params: { restaurantId: fx.restaurantId }, user: { id: fx.runner },
    }));
    expect(offers.err).toBeNull();
    expect(offers.res.payload.offers).toEqual([]);

    const claim = await call(appFlow.claimRunnerTask, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.offerTaskId },
      user: { id: fx.runner },
    }));
    expect(claim.err?.code).toBe('runner_offline');

    const on = await call(runnerCtrl.updateRunnerPresence, mockReq({
      params: { restaurantId: fx.restaurantId },
      body: { online: true, gpsStatus: 'granted' }, user: { id: fx.runner },
    }));
    expect(on.err).toBeNull();
    expect(on.res.payload.presence.online).toBe(true);
    expect(on.res.payload.setup_blockers).toEqual([]);
  });

  test('decline is undoable while offer stays open', async () => {
    const declined = await call(appFlow.declineRunnerTask, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.offerTaskId },
      body: { reason: 'too far' }, user: { id: fx.otherRunner },
    }));
    expect(declined.err).toBeNull();
    const undone = await call(runnerCtrl.undoDecline, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.offerTaskId },
      user: { id: fx.otherRunner },
    }));
    expect(undone.err).toBeNull();
    expect(undone.res.payload.decline_undone).toBe(true);
    const again = await call(runnerCtrl.undoDecline, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.offerTaskId },
      user: { id: fx.otherRunner },
    }));
    expect(again.err?.code).toBe('runner_offer_unavailable');
  });

  test('dispatch board: manager only, roster custody/cash, lanes', async () => {
    const denied = await call(runnerCtrl.getDispatchBoard, mockReq({
      params: { restaurantId: fx.restaurantId }, user: { id: fx.runner },
    }));
    expect(denied.err).toBeTruthy();

    const { res, err } = await call(runnerCtrl.getDispatchBoard, mockReq({
      params: { restaurantId: fx.restaurantId }, user: { id: fx.manager },
    }));
    expect(err).toBeNull();
    expect(res.payload.lanes.en_route).toBe(1);
    const rita = res.payload.roster.find((r) => String(r.user_id) === String(fx.runner));
    expect(rita).toEqual(expect.objectContaining({
      display_name: 'Rita Runner', active_custody: 2, cash_outstanding_cents: 1500,
    }));
    expect(JSON.stringify(res.payload.roster)).not.toMatch(/example\.invalid/);
  });

  test('reassign before pickup audits; custody reassign is rejected', async () => {
    const reassign = await call(appFlow.updateRunnerDispatch, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.activeTaskId },
      body: { assignedTo: fx.otherRunner, reason: 'closer' }, user: { id: fx.manager },
    }));
    expect(reassign.err).toBeNull();
    expect(String(reassign.res.payload.task.assigned_to)).toBe(String(fx.otherRunner));

    const custody = await call(appFlow.updateRunnerDispatch, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.custodyTaskId },
      body: { assignedTo: fx.otherRunner }, user: { id: fx.manager },
    }));
    expect(custody.err?.code).toBe('runner_dispatch_not_assignable');

    const { rows: events } = await pool.query(
      `SELECT event_type, reason FROM restaurant_runner_dispatch_events
        WHERE restaurant_id = $1 AND task_id = $2 ORDER BY id ASC`,
      [fx.restaurantId, fx.activeTaskId]
    );
    expect(events).toEqual([{ event_type: 'reassigned', reason: 'closer' }]);
    await expect(pool.query(
      `DELETE FROM restaurant_runner_dispatch_events WHERE restaurant_id = $1`,
      [fx.restaurantId]
    )).rejects.toThrow(/append-only/);
  });

  test('structured issue gets owner; recovery resolves it with audit', async () => {
    const issue = await call(runnerCtrl.reportIssue, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.custodyTaskId },
      body: { note: 'Gate locked', severity: 'high', issueType: 'unsafe_location' },
      user: { id: fx.runner },
    }));
    expect(issue.err).toBeNull();
    expect(issue.res.payload.issue.issue_type).toBe('unsafe_location');

    const board = await call(runnerCtrl.getDispatchBoard, mockReq({
      params: { restaurantId: fx.restaurantId }, user: { id: fx.manager },
    }));
    const exception = board.res.payload.exceptions
      .find((e) => String(e.task_id) === String(fx.custodyTaskId));
    expect(exception).toEqual(expect.objectContaining({
      issue_type: 'unsafe_location', owner_user_id: null,
    }));

    const owned = await call(runnerCtrl.assignIssueOwner, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.custodyTaskId },
      body: {}, user: { id: fx.manager },
    }));
    expect(owned.err).toBeNull();
    expect(String(owned.res.payload.issue.owner_user_id)).toBe(String(fx.manager));

    const recovered = await call(runnerCtrl.updateTaskStatus, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.custodyTaskId },
      body: { status: 'En route' }, user: { id: fx.runner },
    }));
    expect(recovered.err).toBeNull();
    const { rows: [row] } = await pool.query(
      `SELECT resolved_at FROM restaurant_runner_issue_reports
        WHERE restaurant_id = $1 AND task_id = $2`,
      [fx.restaurantId, fx.custodyTaskId]
    );
    expect(row.resolved_at).toBeTruthy();
    const { rows: events } = await pool.query(
      `SELECT event_type FROM restaurant_runner_dispatch_events
        WHERE restaurant_id = $1 AND task_id = $2 ORDER BY id ASC`,
      [fx.restaurantId, fx.custodyTaskId]
    );
    expect(events.map((e) => e.event_type)).toEqual(['issue_owner_assigned', 'issue_resolved']);
  });
});
