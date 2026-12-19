'use strict';

/**
 * DB tests: runner Phase 5 optimization checkpoint (D-2341..D-2344).
 * Dispatch board carries advisory batch/dispatch suggestions and ETA
 * assessments; offers come back in fair order; kill switch empties
 * suggestions without touching manual dispatch or claim.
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
    [id, `runner5-${tag}@example.invalid`, first, last]
  );
  return id;
}

ddescribe('Runner Phase 5 optimization backend', () => {
  let fx;
  beforeAll(async () => {
    const owner = await makeUser('Olivia', 'Owner');
    const manager = await makeUser('Manny', 'Manager');
    const runner = await makeUser('Rita', 'Runner');
    const { rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id',
      [owner, 'Runner Phase5 Diner']
    );
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, timezone, currency_code)
       VALUES ($1, $2, 'Runner Phase5 Diner', 'America/New_York', 'USD') RETURNING id`,
      [biz.id, owner]
    );
    const restaurantId = rest.id;
    for (const [userId, role] of [[manager, 'manager'], [runner, 'employee']]) {
      await pool.query(
        `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status)
         VALUES ($1, $2, $3, $4, $5, 'active')`,
        [biz.id, owner, userId, role, `runner5-${userId.slice(0, 8)}@example.invalid`]
      );
    }
    const { rows: [primary] } = await pool.query(
      `UPDATE restaurant_locations SET name = 'Downtown'
        WHERE restaurant_id = $1 AND is_primary RETURNING id`,
      [restaurantId]
    );
    async function makeTask({ ref, status, promisedMinutes, etaMinutes = null, ageMinutes = 0 }) {
      const { rows: [order] } = await pool.query(
        `INSERT INTO food_orders
           (restaurant_id, business_id, location_id, guest_name, fulfillment_type,
            status, payment_status, subtotal_cents, tax_cents, tip_cents, total_cents,
            delivery_fee_cents, currency_code, queue_number, promised_at, metadata)
         VALUES ($1,$2,$3,'Guest','delivery','completed','paid',1500,100,400,2000,300,'USD',$4,
                 NOW() + ($5 || ' minutes')::interval, $6::jsonb)
         RETURNING id`,
        [restaurantId, biz.id, primary.id, Math.floor(Math.random() * 90000) + 1000,
          String(promisedMinutes),
          JSON.stringify({ delivery_address: { line1: '1 Main St', city: 'Springfield', state: 'OH' } })]
      );
      await pool.query(
        `INSERT INTO food_order_items (order_id, item_name, quantity, unit_price_cents, line_total_cents)
         VALUES ($1, 'Soup', 2, 750, 1500)`,
        [order.id]
      );
      const { rows: [task] } = await pool.query(
        `INSERT INTO restaurant_runner_tasks
           (restaurant_id, location_id, food_order_id, order_reference, stop_name, task_type,
            status, requires_proof, cash_collection_required, assigned_to, created_by,
            pickup_eta_at, delivery_eta_at, created_at)
         VALUES ($1,$2,$3,$4,'1 Main St','Delivery',$5,TRUE,FALSE,NULL,$6,
                 CASE WHEN $7::int IS NULL THEN NULL ELSE NOW() + (($7 - 10) || ' minutes')::interval END,
                 CASE WHEN $7::int IS NULL THEN NULL ELSE NOW() + ($7 || ' minutes')::interval END,
                 NOW() - ($8 || ' minutes')::interval)
         RETURNING id`,
        [restaurantId, primary.id, order.id, ref, status, owner, etaMinutes, String(ageMinutes)]
      );
      return task.id;
    }
    // Two same-area tasks inside the promised window: one Ready and old
    // (fair first), one Queued and new. A third far-window task stays out.
    const readyTaskId = await makeTask({
      ref: '#ready', status: 'Ready', promisedMinutes: 45, etaMinutes: 30, ageMinutes: 40,
    });
    const queuedTaskId = await makeTask({
      ref: '#queued', status: 'Queued', promisedMinutes: 60, ageMinutes: 1,
    });
    const farTaskId = await makeTask({
      ref: '#far', status: 'Queued', promisedMinutes: 240, ageMinutes: 1,
    });
    fx = { owner, manager, runner, restaurantId, readyTaskId, queuedTaskId, farTaskId };
  });
  afterAll(async () => {
    delete process.env.RUNNER_OPTIMIZATION_ADVISORY_ENABLED;
    await pool.end();
  });

  test('dispatch board: advisory batch + dispatch suggestions, ETA truth, no assignment', async () => {
    const { res, err } = await call(runnerCtrl.getDispatchBoard, mockReq({
      params: { restaurantId: fx.restaurantId }, user: { id: fx.manager },
    }));
    expect(err).toBeNull();
    const optimization = res.payload.optimization;
    expect(optimization).toEqual(expect.objectContaining({
      enabled: true, mode: 'advisory', auto_assign: false, manual_dispatch_available: true,
    }));
    expect(optimization.ranked_task_ids.map(String)).toEqual([
      String(fx.readyTaskId), String(fx.queuedTaskId), String(fx.farTaskId),
    ]);
    expect(optimization.batch_suggestions).toHaveLength(1);
    expect(optimization.batch_suggestions[0].task_ids.map(String).sort()).toEqual(
      [String(fx.readyTaskId), String(fx.queuedTaskId)].sort()
    );
    expect(optimization.batch_suggestions[0]).toEqual(expect.objectContaining({
      consent_required: true, auto_assign: false, delivery_area: 'Springfield, OH',
    }));
    expect(JSON.stringify(optimization)).not.toMatch(/1 Main St|Guest/);
    expect(optimization.dispatch_suggestions.length).toBeGreaterThanOrEqual(1);
    expect(optimization.dispatch_suggestions[0].auto_assign).toBe(false);

    const ready = res.payload.tasks.find((t) => String(t.id) === String(fx.readyTaskId));
    expect(ready.eta_assessment).toEqual(expect.objectContaining({
      confidence: 'high', risk: 'on_time',
    }));
    // Advisory only: reading the board assigned nothing.
    const { rows } = await pool.query(
      'SELECT assigned_to FROM restaurant_runner_tasks WHERE restaurant_id = $1',
      [fx.restaurantId]
    );
    expect(rows.every((row) => row.assigned_to === null)).toBe(true);
  });

  test('offers: fair order with reasons and ETA, still area-only', async () => {
    const { res, err } = await call(appFlow.listRunnerOffers, mockReq({
      params: { restaurantId: fx.restaurantId }, user: { id: fx.runner },
    }));
    expect(err).toBeNull();
    expect(res.payload.offers.map((o) => String(o.id))).toEqual([
      String(fx.readyTaskId), String(fx.queuedTaskId), String(fx.farTaskId),
    ]);
    expect(res.payload.offers[0].fair_rank).toBe(1);
    expect(res.payload.offers[0].fair_reasons).toEqual(
      expect.arrayContaining(['ready_now', 'waiting_longest'])
    );
    expect(res.payload.offers[0].eta_assessment.confidence).toBe('high');
    expect(res.payload.offers[0].delivery_address).toBeNull();
    expect(res.payload.offers[0].customer_name).toBeNull();
  });

  test('kill switch: suggestions empty, offers and manual dispatch still work', async () => {
    process.env.RUNNER_OPTIMIZATION_ADVISORY_ENABLED = 'false';
    try {
      const board = await call(runnerCtrl.getDispatchBoard, mockReq({
        params: { restaurantId: fx.restaurantId }, user: { id: fx.manager },
      }));
      expect(board.err).toBeNull();
      expect(board.res.payload.optimization).toEqual(expect.objectContaining({
        enabled: false, batch_suggestions: [], dispatch_suggestions: [],
        manual_dispatch_available: true,
      }));
      const offers = await call(appFlow.listRunnerOffers, mockReq({
        params: { restaurantId: fx.restaurantId }, user: { id: fx.runner },
      }));
      expect(offers.err).toBeNull();
      expect(offers.res.payload.offers).toHaveLength(3);
      expect(offers.res.payload.offers[0].fair_rank).toBeUndefined();
      expect(offers.res.payload.offers[0].eta_assessment).toBeTruthy();
    } finally {
      delete process.env.RUNNER_OPTIMIZATION_ADVISORY_ENABLED;
    }
  });
});
