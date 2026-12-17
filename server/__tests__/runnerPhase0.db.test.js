'use strict';

/**
 * DB tests: runner Phase 0 urgent correctness (D-2296/D-2297).
 * - settlement approve/remit/paid with omitted cash preserves reported
 *   cash (never zero), approver is never overwritten by payer, paid
 *   replay with omitted cash succeeds, append-only events recorded and
 *   mutation blocked by trigger;
 * - dashboard artifacts are own-only for a non-manager runner;
 * - offers hide full address/instructions before claim;
 * - location ping only from assigned runner while en route.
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
    [id, `runner0-${tag}@example.invalid`, first, last]
  );
  return id;
}

ddescribe('Runner Phase 0 backend', () => {
  let fx;

  beforeAll(async () => {
    const owner = await makeUser('Olivia', 'Owner');
    const manager = await makeUser('Manny', 'Manager');
    const managerB = await makeUser('Bea', 'Manager');
    const runner = await makeUser('Rita', 'Runner');
    const otherRunner = await makeUser('Omar', 'Other');
    const { rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id',
      [owner, 'Runner Phase0 Diner']
    );
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, timezone, currency_code)
       VALUES ($1, $2, 'Runner Phase0 Diner', 'America/New_York', 'USD') RETURNING id`,
      [biz.id, owner]
    );
    const restaurantId = rest.id;
    for (const [userId, role] of [[manager, 'manager'], [managerB, 'manager'], [runner, 'employee'], [otherRunner, 'employee']]) {
      await pool.query(
        `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status)
         VALUES ($1, $2, $3, $4, $5, 'active')`,
        [biz.id, owner, userId, role, `runner0-${userId.slice(0, 8)}@example.invalid`]
      );
    }
    const { rows: [primary] } = await pool.query(
      `UPDATE restaurant_locations SET name = 'Downtown'
        WHERE restaurant_id = $1 AND is_primary RETURNING id`,
      [restaurantId]
    );
    const { rows: [order] } = await pool.query(
      `INSERT INTO food_orders
         (restaurant_id, business_id, location_id, guest_name, guest_phone, fulfillment_type,
          status, payment_status, subtotal_cents, tax_cents, tip_cents, total_cents,
          delivery_fee_cents, currency_code, queue_number, metadata)
       VALUES ($1,$2,$3,'Guest One','555-0100','delivery','completed','unpaid',
               1500,100,400,2000,300,'USD',77,$4::jsonb)
       RETURNING id`,
      [restaurantId, biz.id, primary.id, JSON.stringify({
        delivery_address: {
          line1: '1 Main St', city: 'Springfield', state: 'OH', zip: '45503',
          instructions: 'Side door',
        },
      })]
    );
    await pool.query(
      `INSERT INTO food_order_items (order_id, item_name, quantity, unit_price_cents, line_total_cents)
       VALUES ($1, 'Burger', 2, 750, 1500)`,
      [order.id]
    );
    const { rows: [task] } = await pool.query(
      `INSERT INTO restaurant_runner_tasks
         (restaurant_id, location_id, food_order_id, order_reference, stop_name, task_type,
          status, customer_contact_rule, requires_proof, cash_collection_required,
          assigned_to, created_by, handoff_at, completed_at)
       VALUES ($1,$2,$3,'#77','1 Main St, Springfield','Delivery','Completed',
               'Call on arrival', TRUE, TRUE, $4, $5, NOW(), NOW())
       RETURNING id`,
      [restaurantId, primary.id, order.id, runner, owner]
    );
    // Open offer (own order: one Delivery task per order) + other
    // runner's proof for privacy checks.
    const { rows: [offerOrder] } = await pool.query(
      `INSERT INTO food_orders
         (restaurant_id, business_id, location_id, guest_name, fulfillment_type,
          status, payment_status, subtotal_cents, tax_cents, tip_cents, total_cents,
          delivery_fee_cents, currency_code, queue_number, metadata)
       VALUES ($1,$2,$3,'Guest Two','delivery','ready','unpaid',
               1500,100,400,2000,300,'USD',78,$4::jsonb)
       RETURNING id`,
      [restaurantId, biz.id, primary.id, JSON.stringify({
        delivery_address: {
          line1: '1 Main St', city: 'Springfield', state: 'OH', zip: '45503',
          instructions: 'Side door',
        },
      })]
    );
    const { rows: [offerTask] } = await pool.query(
      `INSERT INTO restaurant_runner_tasks
         (restaurant_id, location_id, food_order_id, order_reference, stop_name, task_type,
          status, customer_contact_rule, requires_proof, cash_collection_required, created_by)
       VALUES ($1,$2,$3,'#77','1 Main St, Springfield','Delivery','Ready',
               'Call on arrival', TRUE, TRUE, $4)
       RETURNING id`,
      [restaurantId, primary.id, offerOrder.id, owner]
    );
    const { rows: [otherTask] } = await pool.query(
      `INSERT INTO restaurant_runner_tasks
         (restaurant_id, location_id, order_reference, stop_name, task_type, status,
          assigned_to, created_by)
       VALUES ($1,$2,'#78','Elsewhere','Delivery','Completed',$3,$4)
       RETURNING id`,
      [restaurantId, primary.id, otherRunner, owner]
    );
    await pool.query(
      `INSERT INTO restaurant_runner_proofs (restaurant_id, task_id, method, note, created_by)
       VALUES ($1,$2,'note','other runner proof',$3), ($1,$4,'note','my proof',$5)`,
      [restaurantId, otherTask.id, otherRunner, task.id, runner]
    );
    fx = {
      owner, manager, managerB, runner, otherRunner,
      businessId: biz.id, restaurantId, locationId: primary.id,
      orderId: order.id, taskId: task.id, offerTaskId: offerTask.id, otherTaskId: otherTask.id,
    };
  });

  afterAll(async () => { await pool.end(); });

  test('settlement omitted cash preserves; approver preserved; events append-only', async () => {
    const params = { restaurantId: fx.restaurantId, taskId: fx.taskId };
    const created = await call(appFlow.upsertRunnerSettlement, mockReq({
      params, body: { status: 'pending', cashCollectedCents: 2000 }, user: { id: fx.runner },
    }));
    expect(created.err).toBeNull();
    expect(Number(created.res.payload.settlement.cash_collected_cents)).toBe(2000);

    const approved = await call(appFlow.upsertRunnerSettlement, mockReq({
      params, body: { status: 'approved' }, user: { id: fx.manager },
    }));
    expect(approved.err).toBeNull();
    expect(Number(approved.res.payload.settlement.cash_collected_cents)).toBe(2000);
    expect(String(approved.res.payload.settlement.approved_by)).toBe(String(fx.manager));

    const remitted = await call(appFlow.upsertRunnerSettlement, mockReq({
      params, body: { status: 'approved', cashRemittedCents: 2000 }, user: { id: fx.manager },
    }));
    expect(remitted.err).toBeNull();
    expect(Number(remitted.res.payload.settlement.cash_collected_cents)).toBe(2000);
    expect(Number(remitted.res.payload.settlement.cash_remitted_cents)).toBe(2000);

    // Same approver cannot mark paid.
    const selfPaid = await call(appFlow.upsertRunnerSettlement, mockReq({
      params, body: { status: 'paid', paymentReference: 'ref-1' }, user: { id: fx.manager },
    }));
    expect(selfPaid.err?.code).toBe('runner_settlement_self_mark_paid');

    const paid = await call(appFlow.upsertRunnerSettlement, mockReq({
      params, body: { status: 'paid', paymentReference: 'ref-1' }, user: { id: fx.owner },
    }));
    expect(paid.err).toBeNull();
    expect(Number(paid.res.payload.settlement.cash_collected_cents)).toBe(2000);
    expect(String(paid.res.payload.settlement.approved_by)).toBe(String(fx.manager));

    // Paid replay with omitted cash preserves and succeeds.
    const replay = await call(appFlow.upsertRunnerSettlement, mockReq({
      params, body: { status: 'paid', paymentReference: 'ref-1' }, user: { id: fx.owner },
    }));
    expect(replay.err).toBeNull();
    expect(Number(replay.res.payload.settlement.cash_collected_cents)).toBe(2000);

    const { rows: events } = await pool.query(
      `SELECT event_type, previous_status, new_status, cash_collected_cents
         FROM restaurant_runner_settlement_events
        WHERE restaurant_id = $1 AND task_id = $2 ORDER BY id ASC`,
      [fx.restaurantId, fx.taskId]
    );
    expect(events.map((e) => e.event_type)).toEqual([
      'created', 'status_changed', 'remittance_recorded', 'status_changed', 'updated',
    ]);
    expect(events.every((e) => Number(e.cash_collected_cents) === 2000)).toBe(true);
    await expect(pool.query(
      `UPDATE restaurant_runner_settlement_events SET new_status = 'pending'
        WHERE restaurant_id = $1 AND task_id = $2`,
      [fx.restaurantId, fx.taskId]
    )).rejects.toThrow(/append-only/);
  });

  test('dashboard job card is complete; artifacts own-only for runner', async () => {
    const { res, err } = await call(runnerCtrl.getDashboard, mockReq({
      params: { restaurantId: fx.restaurantId }, user: { id: fx.runner },
    }));
    expect(err).toBeNull();
    const mine = res.payload.tasks.find((t) => String(t.id) === String(fx.taskId));
    expect(mine).toEqual(expect.objectContaining({
      status_key: 'completed',
      store_name: 'Downtown',
      customer_name: 'Guest One',
      items_summary: '2x Burger',
      cash_due_cents: 2000,
      delivery_fee_cents: 300,
      tip_cents: 400,
      currency_code: 'USD',
    }));
    expect(mine.delivery_address).toContain('1 Main St');
    expect(mine.delivery_instructions).toBe('Side door');
    expect(mine).not.toHaveProperty('guest_phone');
    expect(res.payload.proofs.map((p) => p.note)).toEqual(['my proof']);
    expect(res.payload.restaurant.name).toBe('Runner Phase0 Diner');
    expect(res.payload.viewer.can_manage).toBe(false);
  });

  test('offers hide full address and instructions before claim', async () => {
    const { res, err } = await call(appFlow.listRunnerOffers, mockReq({
      params: { restaurantId: fx.restaurantId }, user: { id: fx.runner },
    }));
    expect(err).toBeNull();
    const offer = res.payload.offers.find((o) => String(o.id) === String(fx.offerTaskId));
    expect(offer).toBeTruthy();
    expect(offer.delivery_address).toBeNull();
    expect(offer.delivery_instructions).toBeNull();
    expect(offer.contact_rule).toBeNull();
    expect(offer.customer_name).toBeNull();
    expect(offer.delivery_area).toBe('Springfield, OH');
    expect(offer.cash_due_cents).toBe(2000);
    expect(offer.allowed_actions.map((a) => a.action)).toEqual(['claim', 'decline']);
    expect(offer.stop_name).toBeNull();
    for (const key of ['food_order_id', 'order_reference', 'items_summary', 'total_cents', 'assigned_to']) {
      expect(offer).not.toHaveProperty(key);
    }
  });

  test('A approves, B cannot zero or steal approver, A cannot pay', async () => {
    const { rows: [order2] } = await pool.query(
      `INSERT INTO food_orders
         (restaurant_id, business_id, location_id, guest_name, fulfillment_type,
          status, payment_status, subtotal_cents, tax_cents, tip_cents, total_cents,
          delivery_fee_cents, currency_code, queue_number, metadata)
       VALUES ($1,$2,$3,'Guest Three','delivery','completed','unpaid',
               1500,100,400,2000,300,'USD',79,'{}'::jsonb)
       RETURNING id`,
      [fx.restaurantId, fx.businessId, fx.locationId]
    );
    const { rows: [task2] } = await pool.query(
      `INSERT INTO restaurant_runner_tasks
         (restaurant_id, location_id, food_order_id, order_reference, stop_name, task_type,
          status, requires_proof, cash_collection_required, assigned_to, created_by,
          handoff_at, completed_at)
       VALUES ($1,$2,$3,'#79','Elsewhere','Delivery','Completed',TRUE,TRUE,$4,$5,NOW(),NOW())
       RETURNING id`,
      [fx.restaurantId, fx.locationId, order2.id, fx.runner, fx.owner]
    );
    const params = { restaurantId: fx.restaurantId, taskId: task2.id };
    const created = await call(appFlow.upsertRunnerSettlement, mockReq({
      params, body: { status: 'pending', cashCollectedCents: 2000 }, user: { id: fx.runner },
    }));
    expect(created.err).toBeNull();
    expect(created.res.payload.settlement).not.toHaveProperty('metadata');

    const approved = await call(appFlow.upsertRunnerSettlement, mockReq({
      params, body: { status: 'approved' }, user: { id: fx.manager },
    }));
    expect(approved.err).toBeNull();
    expect(String(approved.res.payload.settlement.approved_by)).toBe(String(fx.manager));

    // B tries to zero the recorded cash while re-approving.
    const zeroed = await call(appFlow.upsertRunnerSettlement, mockReq({
      params,
      body: { status: 'approved', cashCollectedCents: 0, cashRemittedCents: 0 },
      user: { id: fx.managerB },
    }));
    expect(zeroed.err?.code).toBe('cash_collection_cannot_decrease');

    // B records remittance while approved: approver must stay A.
    const remitted = await call(appFlow.upsertRunnerSettlement, mockReq({
      params, body: { status: 'approved', cashRemittedCents: 2000 }, user: { id: fx.managerB },
    }));
    expect(remitted.err).toBeNull();
    expect(Number(remitted.res.payload.settlement.cash_collected_cents)).toBe(2000);
    expect(String(remitted.res.payload.settlement.approved_by)).toBe(String(fx.manager));

    // A (original approver) still cannot mark paid.
    const aPays = await call(appFlow.upsertRunnerSettlement, mockReq({
      params, body: { status: 'paid', paymentReference: 'ref-2' }, user: { id: fx.manager },
    }));
    expect(aPays.err?.code).toBe('runner_settlement_self_mark_paid');

    const bPays = await call(appFlow.upsertRunnerSettlement, mockReq({
      params, body: { status: 'paid', paymentReference: 'ref-2' }, user: { id: fx.managerB },
    }));
    expect(bPays.err).toBeNull();
    expect(Number(bPays.res.payload.settlement.cash_collected_cents)).toBe(2000);
    expect(String(bPays.res.payload.settlement.approved_by)).toBe(String(fx.manager));
  });

  test('issue report cannot resurrect a completed task', async () => {
    const before = await pool.query(
      'SELECT COUNT(*)::int AS n FROM restaurant_runner_issue_reports WHERE task_id = $1',
      [fx.taskId]
    );
    const res = await call(runnerCtrl.reportIssue, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.taskId },
      body: { note: 'late issue', severity: 'high' },
      user: { id: fx.runner },
    }));
    expect(res.err?.code).toBe('runner_task_terminal');
    const { rows: [task] } = await pool.query(
      'SELECT status FROM restaurant_runner_tasks WHERE id = $1', [fx.taskId]
    );
    expect(task.status).toBe('Completed');
    const after = await pool.query(
      'SELECT COUNT(*)::int AS n FROM restaurant_runner_issue_reports WHERE task_id = $1',
      [fx.taskId]
    );
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  test('location only from assigned runner while en route', async () => {
    const { rows: [enRoute] } = await pool.query(
      `INSERT INTO restaurant_runner_tasks
         (restaurant_id, location_id, order_reference, stop_name, task_type, status,
          assigned_to, created_by)
       VALUES ($1,$2,'#79','En route stop','Delivery','En route',$3,$4)
       RETURNING id`,
      [fx.restaurantId, fx.locationId, fx.runner, fx.owner]
    );
    const ok = await call(appFlow.logRunnerLocation, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: enRoute.id },
      body: { latitude: 39.9, longitude: -83.8, accuracyMeters: 12 },
      user: { id: fx.runner },
    }));
    expect(ok.err).toBeNull();
    expect(ok.res.statusCode).toBe(201);

    const managerAsRunner = await call(appFlow.logRunnerLocation, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: enRoute.id },
      body: { latitude: 39.9, longitude: -83.8, runnerUserId: fx.runner },
      user: { id: fx.manager },
    }));
    expect(managerAsRunner.err?.code).toBe('runner_location_impersonation_forbidden');

    const notEnRoute = await call(appFlow.logRunnerLocation, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.taskId },
      body: { latitude: 39.9, longitude: -83.8 },
      user: { id: fx.runner },
    }));
    expect(notEnRoute.err?.code).toBe('runner_location_not_en_route');
  });
});
