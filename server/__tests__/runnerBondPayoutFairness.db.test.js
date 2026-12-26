'use strict';

/**
 * DB tests: runner bond / payout / fairness remainder (D-2680..D-2685).
 * Deposit records cover, claim reserves it, remittance releases it, a
 * slash needs a second manager, reconciliation and fairness read the
 * same facts, and the dispatch roster carries the independent.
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
const appFlow = require('../controllers/restaurantAppFlowController');
const runnerCtrl = require('../controllers/restaurantRunnerController');
const independentCtrl = require('../controllers/runnerIndependentController');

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
async function makeUser(first, last, extra = '') {
  const id = crypto.randomUUID();
  const tag = crypto.randomUUID().slice(0, 8);
  await pool.query(
    `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active ${extra})
     VALUES ($1, $2, 'x', $3, $4, 'customer', TRUE, TRUE ${extra ? ', TRUE' : ''})`,
    [id, `runnerbond-${tag}@example.invalid`, first, last]
  );
  return id;
}

ddescribe('Runner bond, payout reconciliation, fairness', () => {
  let fx;
  beforeAll(async () => {
    const owner = await makeUser('Olivia', 'Owner');
    const manager = await makeUser('Manny', 'Manager');
    const independent = await makeUser('Indy', 'Independent', ', identity_verified');
    const stranger = await makeUser('Sara', 'Stranger');
    const { rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id',
      [owner, 'Runner Bond Diner']
    );
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, timezone, currency_code)
       VALUES ($1, $2, 'Runner Bond Diner', 'America/New_York', 'USD') RETURNING id`,
      [biz.id, owner]
    );
    const restaurantId = rest.id;
    await pool.query(
      `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status)
       VALUES ($1, $2, $3, 'manager', $4, 'active')`,
      [biz.id, owner, manager, `runnerbond-${manager.slice(0, 8)}@example.invalid`]
    );
    const { rows: [primary] } = await pool.query(
      `UPDATE restaurant_locations SET name = 'Downtown'
        WHERE restaurant_id = $1 AND is_primary RETURNING id`,
      [restaurantId]
    );
    await pool.query(
      `INSERT INTO restaurant_runner_independent_profiles
         (user_id, status, vehicle_type, vehicle_verified_at, max_active_jobs, max_cash_cents, invited_by)
       VALUES ($1, 'active', 'moto', NOW(), 3, 100000, $2)`,
      [independent, owner]
    );
    await pool.query(
      `INSERT INTO restaurant_runner_independent_store_optins
         (restaurant_id, user_id, status, invited_by)
       VALUES ($1, $2, 'active', $3)`,
      [restaurantId, independent, owner]
    );
    await pool.query(
      `INSERT INTO restaurant_runner_independent_store_settings
         (restaurant_id, independent_offers_enabled, updated_by)
       VALUES ($1, TRUE, $2)`,
      [restaurantId, owner]
    );
    await pool.query(
      `INSERT INTO restaurant_runner_presence
         (restaurant_id, location_id, runner_user_id, is_online, gps_status, online_since, last_seen_at)
       VALUES ($1, $2, $3, TRUE, 'granted', NOW(), NOW())`,
      [restaurantId, primary.id, independent]
    );
    fx = {
      owner, manager, independent, stranger, restaurantId,
      businessId: biz.id, locationId: primary.id,
    };
  });
  afterAll(async () => { await pool.end(); });

  async function makeCashTask(reference, totalCents = 2000) {
    const { rows: [order] } = await pool.query(
      `INSERT INTO food_orders
         (restaurant_id, business_id, location_id, guest_name, fulfillment_type,
          status, payment_status, subtotal_cents, tax_cents, tip_cents, total_cents,
          delivery_fee_cents, currency_code, queue_number, metadata)
       VALUES ($1,$2,$3,'Guest','delivery','ready','unpaid',$4,0,400,$5,300,'USD',$6,'{}'::jsonb)
       RETURNING id`,
      [fx.restaurantId, fx.businessId, fx.locationId,
        totalCents - 400, totalCents, Math.floor(Math.random() * 90000) + 1000]
    );
    const { rows: [task] } = await pool.query(
      `INSERT INTO restaurant_runner_tasks
         (restaurant_id, location_id, food_order_id, order_reference, stop_name, task_type,
          status, requires_proof, cash_collection_required, created_by)
       VALUES ($1,$2,$3,$4,'1 Main St','Delivery','Queued',TRUE,TRUE,$5)
       RETURNING id`,
      [fx.restaurantId, fx.locationId, order.id, reference, fx.owner]
    );
    return { orderId: order.id, taskId: task.id };
  }

  test('deposit is recorded once, claim reserves, remittance releases', async () => {
    const deposit = {
      direction: 'deposit', amountCents: 50000, currencyCode: 'USD',
      reference: 'bond-dep-1', idempotencyKey: 'bond-dep-1',
    };
    const recorded = await call(independentCtrl.recordMemberBondMovement, mockReq({
      params: { restaurantId: fx.restaurantId, userId: fx.independent },
      body: deposit, user: { id: fx.owner },
    }));
    expect(recorded.err).toBeNull();
    expect(recorded.res.payload.bond).toMatchObject({
      bond_currency: 'USD', bond_available_cents: 50000, bond_free_cents: 50000,
    });
    const replay = await call(independentCtrl.recordMemberBondMovement, mockReq({
      params: { restaurantId: fx.restaurantId, userId: fx.independent },
      body: deposit, user: { id: fx.owner },
    }));
    expect(replay.err).toBeNull();
    expect(replay.res.payload.bond.bond_available_cents).toBe(50000);
    expect(replay.res.payload.bond.replayed).toBe(true);

    const { taskId } = await makeCashTask('#bond-1');
    fx.taskId = taskId;
    const claimed = await call(appFlow.claimRunnerTask, mockReq({
      params: { restaurantId: fx.restaurantId, taskId },
      user: { id: fx.independent },
    }));
    expect(claimed.err).toBeNull();
    const { rows: [reservation] } = await pool.query(
      `SELECT * FROM restaurant_runner_bond_reservations
        WHERE task_id = $1 AND status = 'reserved'`,
      [taskId]
    );
    expect(reservation).toBeTruthy();
    expect(Number(reservation.amount_cents)).toBe(2000);
    const { rows: [profile] } = await pool.query(
      'SELECT bond_available_cents, bond_reserved_cents FROM restaurant_runner_independent_profiles WHERE user_id = $1',
      [fx.independent]
    );
    expect(Number(profile.bond_reserved_cents)).toBe(2000);

    // Completion alone does not release: cash is still held.
    await pool.query(
      `UPDATE restaurant_runner_tasks
          SET status = 'Completed', completed_at = NOW(), handoff_at = NOW()
        WHERE id = $1`,
      [taskId]
    );
    const created = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, taskId },
      body: { status: 'pending', cashCollectedCents: 2000 },
      user: { id: fx.independent },
    }));
    expect(created.err).toBeNull();
    const stillHeld = await pool.query(
      `SELECT 1 FROM restaurant_runner_bond_reservations
        WHERE task_id = $1 AND status = 'reserved'`,
      [taskId]
    );
    expect(stillHeld.rows).toHaveLength(1);

    const remitted = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, taskId },
      body: { status: 'pending', cashRemittedCents: 2000 },
      user: { id: fx.manager },
    }));
    expect(remitted.err).toBeNull();
    const released = await pool.query(
      `SELECT status, release_reason FROM restaurant_runner_bond_reservations WHERE task_id = $1`,
      [taskId]
    );
    expect(released.rows[0]).toMatchObject({
      status: 'released', release_reason: 'cash_remitted',
    });
    const { rows: [after] } = await pool.query(
      'SELECT bond_reserved_cents FROM restaurant_runner_independent_profiles WHERE user_id = $1',
      [fx.independent]
    );
    expect(Number(after.bond_reserved_cents)).toBe(0);
  });

  test('slash needs a second manager and moves projection plus ledger', async () => {
    const { taskId } = await makeCashTask('#bond-2', 3000);
    const claimed = await call(appFlow.claimRunnerTask, mockReq({
      params: { restaurantId: fx.restaurantId, taskId },
      user: { id: fx.independent },
    }));
    expect(claimed.err).toBeNull();
    const { rows: [reservation] } = await pool.query(
      `SELECT id FROM restaurant_runner_bond_reservations
        WHERE task_id = $1 AND status = 'reserved'`,
      [taskId]
    );
    const requested = await call(independentCtrl.requestBondSlash, mockReq({
      params: { restaurantId: fx.restaurantId },
      body: {
        reservationId: reservation.id, amountCents: 1200,
        reason: 'cash short at remittance', idempotencyKey: 'slash-1',
      },
      user: { id: fx.owner },
    }));
    expect(requested.err).toBeNull();
    const requestId = requested.res.payload.slash_request.id;

    const selfApprove = await call(independentCtrl.decideBondSlash, mockReq({
      params: { restaurantId: fx.restaurantId, requestId },
      body: { approve: true }, user: { id: fx.owner },
    }));
    expect(selfApprove.err?.code).toBe('runner_bond_slash_self_approve');

    const approved = await call(independentCtrl.decideBondSlash, mockReq({
      params: { restaurantId: fx.restaurantId, requestId },
      body: { approve: true }, user: { id: fx.manager },
    }));
    expect(approved.err).toBeNull();
    expect(approved.res.payload.slash_request.status).toBe('approved');
    const { rows: [profile] } = await pool.query(
      'SELECT bond_available_cents, bond_reserved_cents FROM restaurant_runner_independent_profiles WHERE user_id = $1',
      [fx.independent]
    );
    expect(Number(profile.bond_available_cents)).toBe(48800);
    expect(Number(profile.bond_reserved_cents)).toBe(1800);
    const { rows: slashEvents } = await pool.query(
      `SELECT amount_cents FROM restaurant_runner_cash_ledger_events
        WHERE runner_user_id = $1 AND event_type = 'bond_slashed'`,
      [fx.independent]
    );
    expect(slashEvents).toHaveLength(1);
    expect(Number(slashEvents[0].amount_cents)).toBe(1200);

    // Withdrawal beyond free cover fails closed.
    const overdraw = await call(independentCtrl.recordMemberBondMovement, mockReq({
      params: { restaurantId: fx.restaurantId, userId: fx.independent },
      body: {
        direction: 'withdraw', amountCents: 999999, currencyCode: 'USD',
        reference: 'bond-wd-x', idempotencyKey: 'bond-wd-x',
      },
      user: { id: fx.owner },
    }));
    expect(overdraw.err?.code).toBe('runner_bond_withdrawal_exceeds_free');
  });

  test('reconciliation, fairness, roster, and self privacy', async () => {
    const recon = await call(independentCtrl.getMyReconciliation, mockReq({
      query: { restaurantId: fx.restaurantId },
      user: { id: fx.independent },
    }));
    expect(recon.err).toBeNull();
    expect(recon.res.payload.reconciliation.totals[0]).toMatchObject({
      currency_code: 'USD',
      bond_deposited_cents: 50000,
      bond_slashed_cents: 1200,
      bond_held_cents: 1800,
    });
    expect(recon.res.payload.reconciliation.reconciled).toBe(true);

    const strangerRecon = await call(independentCtrl.getMyReconciliation, mockReq({
      query: { restaurantId: fx.restaurantId },
      user: { id: fx.stranger },
    }));
    expect(strangerRecon.err?.code).toBe('not_found');

    const fairness = await call(independentCtrl.getStoreFairnessAudit, mockReq({
      params: { restaurantId: fx.restaurantId },
      user: { id: fx.owner },
    }));
    expect(fairness.err).toBeNull();
    expect(fairness.res.payload.fairness.decline_never_ranking_input).toBe(true);
    const mine = fairness.res.payload.fairness.runners
      .find((r) => String(r.runner_user_id) === String(fx.independent));
    expect(mine).toMatchObject({ tier: 'independent', assigned: 2 });

    const board = await call(runnerCtrl.getDispatchBoard, mockReq({
      params: { restaurantId: fx.restaurantId },
      user: { id: fx.owner },
    }));
    expect(board.err).toBeNull();
    const rosterEntry = board.res.payload.roster
      .find((r) => String(r.user_id) === String(fx.independent));
    expect(rosterEntry).toMatchObject({
      tier: 'independent',
      can_take_runner_work: true,
      bond_currency: 'USD',
      bond_reserved_cents: 1800,
    });
  });
});
