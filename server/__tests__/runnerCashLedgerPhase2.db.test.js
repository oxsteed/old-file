'use strict';

/**
 * DB tests: runner Phase 2 cash ledger/proof ladder checkpoint
 * (D-2356..D-2360). Customer-code proof with attempt budget, ledger
 * dual-write and derived balances, correction idempotency, proof
 * dispute blocking settlement, paid freeze/reversal, ledger privacy,
 * append-only enforcement, and the single-manager exception.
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
    [id, `runner2-${tag}@example.invalid`, first, last]
  );
  return id;
}

ddescribe('Runner Phase 2 cash ledger and proof ladder', () => {
  let fx;
  beforeAll(async () => {
    const owner = await makeUser('Olivia', 'Owner');
    const manager = await makeUser('Manny', 'Manager');
    const runner = await makeUser('Rita', 'Runner');
    const otherRunner = await makeUser('Omar', 'Other');
    const { rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id',
      [owner, 'Runner Phase2 Diner']
    );
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, timezone, currency_code)
       VALUES ($1, $2, 'Runner Phase2 Diner', 'America/New_York', 'USD') RETURNING id`,
      [biz.id, owner]
    );
    const restaurantId = rest.id;
    for (const [userId, role] of [[manager, 'manager'], [runner, 'employee'], [otherRunner, 'employee']]) {
      await pool.query(
        `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status)
         VALUES ($1, $2, $3, $4, $5, 'active')`,
        [biz.id, owner, userId, role, `runner2-${userId.slice(0, 8)}@example.invalid`]
      );
    }
    const { rows: [primary] } = await pool.query(
      `UPDATE restaurant_locations SET name = 'Downtown'
        WHERE restaurant_id = $1 AND is_primary RETURNING id`,
      [restaurantId]
    );
    const { rows: [order] } = await pool.query(
      `INSERT INTO food_orders
         (restaurant_id, business_id, location_id, guest_name, fulfillment_type,
          status, payment_status, subtotal_cents, tax_cents, tip_cents, total_cents,
          delivery_fee_cents, currency_code, queue_number, metadata)
       VALUES ($1,$2,$3,'Guest','delivery','ready','pending',1500,100,400,2000,300,'USD',$4,'{}'::jsonb)
       RETURNING id`,
      [restaurantId, biz.id, primary.id, Math.floor(Math.random() * 90000) + 1000]
    );
    const { rows: [task] } = await pool.query(
      `INSERT INTO restaurant_runner_tasks
         (restaurant_id, location_id, food_order_id, order_reference, stop_name, task_type,
          status, requires_proof, cash_collection_required, assigned_to, created_by)
       VALUES ($1,$2,$3,'#phase2','1 Main St','Delivery','En route',TRUE,TRUE,$4,$5)
       RETURNING id`,
      [restaurantId, primary.id, order.id, runner, owner]
    );
    fx = {
      owner, manager, runner, otherRunner, restaurantId,
      locationId: primary.id, taskId: task.id, orderId: order.id,
    };
  });
  afterAll(async () => { await pool.end(); });

  test('cash proof needs ladder strength; customer code is single-use with attempt budget', async () => {
    const weak = await call(runnerCtrl.logProof, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.taskId },
      body: { method: 'note', note: 'left it' },
      user: { id: fx.runner },
    }));
    expect(weak.err?.code).toBe('runner_proof_too_weak');

    const runnerIssue = await call(runnerCtrl.issueProofCode, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.taskId },
      user: { id: fx.runner },
    }));
    expect(runnerIssue.err).toBeTruthy();

    const issued = await call(runnerCtrl.issueProofCode, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.taskId },
      user: { id: fx.manager },
    }));
    expect(issued.err).toBeNull();
    const code = issued.res.payload.proof_code;
    expect(code).toMatch(/^\d{6}$/);
    const { rows: [stored] } = await pool.query(
      'SELECT proof_code_hash FROM restaurant_runner_tasks WHERE id = $1', [fx.taskId]
    );
    expect(stored.proof_code_hash).toBeTruthy();
    expect(stored.proof_code_hash).not.toBe(code);

    const wrongCode = code === '000000' ? '000001' : '000000';
    const wrong = await call(runnerCtrl.logProof, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.taskId },
      body: { method: 'customer_code', code: wrongCode, note: 'at door' },
      user: { id: fx.runner },
    }));
    expect(wrong.err?.code).toBe('runner_proof_code_invalid');
    const { rows: [attempted] } = await pool.query(
      'SELECT proof_code_attempts, status FROM restaurant_runner_tasks WHERE id = $1', [fx.taskId]
    );
    expect(attempted.proof_code_attempts).toBe(1);
    expect(attempted.status).toBe('En route');

    const ok = await call(runnerCtrl.logProof, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.taskId },
      body: { method: 'customer_code', code, note: 'customer gave code' },
      user: { id: fx.runner },
    }));
    expect(ok.err).toBeNull();
    expect(ok.res.payload.proof.method).toBe('customer_code');
    fx.proofId = ok.res.payload.proof.id;
    const { rows: [done] } = await pool.query(
      'SELECT status, proof_code_hash, proof_code_verified_at FROM restaurant_runner_tasks WHERE id = $1',
      [fx.taskId]
    );
    expect(done.status).toBe('Completed');
    expect(done.proof_code_hash).toBeNull();
    expect(done.proof_code_verified_at).toBeTruthy();
  });

  test('settlement dual-writes ledger; balances derive; correction is idempotent', async () => {
    const created = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.taskId },
      body: { status: 'pending', cashCollectedCents: 2000 },
      user: { id: fx.runner },
    }));
    expect(created.err).toBeNull();
    fx.settlementId = created.res.payload.settlement.id;

    const ledgerRead = await call(runnerCtrl.getRunnerLedger, mockReq({
      params: { restaurantId: fx.restaurantId },
      user: { id: fx.runner },
    }));
    expect(ledgerRead.err).toBeNull();
    expect(ledgerRead.res.payload.balances).toEqual([
      expect.objectContaining({
        currency_code: 'USD', cash_expected_cents: 2000,
        cash_collected_cents: 2000, cash_owed_cents: 2000,
        earnings_cents: 700, pending_earnings_cents: 700,
      }),
    ]);

    // Cash mismatch correction: customer paid 1500 of 2000.
    const correction = {
      field: 'cash_collected', deltaCents: -500,
      reason: 'customer short-paid, manager verified', idempotencyKey: 'corr-1',
    };
    const corrected = await call(runnerCtrl.correctRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, settlementId: fx.settlementId },
      body: correction, user: { id: fx.manager },
    }));
    expect(corrected.err).toBeNull();
    expect(corrected.res.payload.settlement.cash_collected_cents).toBe(1500);
    const replay = await call(runnerCtrl.correctRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, settlementId: fx.settlementId },
      body: correction, user: { id: fx.manager },
    }));
    expect(replay.err).toBeNull();
    expect(replay.res.payload.settlement.cash_collected_cents).toBe(1500);
    const { rows: adjustments } = await pool.query(
      `SELECT id FROM restaurant_runner_cash_ledger_events
        WHERE settlement_id = $1 AND event_type = 'cash_adjustment'`,
      [fx.settlementId]
    );
    expect(adjustments).toHaveLength(1);

    // Runner cannot correct own settlement; reason is required.
    const selfCorrect = await call(runnerCtrl.correctRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, settlementId: fx.settlementId },
      body: { field: 'tip', deltaCents: 100, reason: 'more', idempotencyKey: 'corr-2' },
      user: { id: fx.runner },
    }));
    expect(selfCorrect.err).toBeTruthy();
  });

  test('proof dispute blocks approval; resolution adjusts only via ledger event', async () => {
    const remitted = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.taskId },
      body: { status: 'pending', cashRemittedCents: 1500 },
      user: { id: fx.manager },
    }));
    expect(remitted.err).toBeNull();

    const disputed = await call(runnerCtrl.disputeRunnerProof, mockReq({
      params: { restaurantId: fx.restaurantId, proofId: fx.proofId },
      body: { reason: 'customer says code was shared by phone' },
      user: { id: fx.runner },
    }));
    expect(disputed.err).toBeNull();
    expect(disputed.res.payload.proof.dispute_state).toBe('open');

    const approveBlocked = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.taskId },
      body: { status: 'approved' },
      user: { id: fx.manager },
    }));
    expect(approveBlocked.err?.code).toBe('runner_proof_dispute_open');

    const resolved = await call(runnerCtrl.resolveRunnerProofDispute, mockReq({
      params: { restaurantId: fx.restaurantId, proofId: fx.proofId },
      body: {
        resolution: 'customer confirmed receipt; tip corrected down',
        adjustment: { field: 'tip', deltaCents: -100 },
      },
      user: { id: fx.manager },
    }));
    expect(resolved.err).toBeNull();
    expect(resolved.res.payload.proof.dispute_state).toBe('resolved');
    expect(resolved.res.payload.settlement.tip_cents).toBe(300);

    const approved = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.taskId },
      body: { status: 'approved' },
      user: { id: fx.manager },
    }));
    expect(approved.err).toBeNull();
  });

  test('separation holds with two managers; paid freeze and reversal work', async () => {
    const selfPaid = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.taskId },
      body: {
        status: 'paid', paymentReference: 'pay-1',
        singleManagerException: true, singleManagerExceptionReason: 'only me here',
      },
      user: { id: fx.manager },
    }));
    expect(selfPaid.err?.code).toBe('runner_settlement_self_mark_paid');

    const paid = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.taskId },
      body: { status: 'paid', paymentReference: 'pay-1' },
      user: { id: fx.owner },
    }));
    expect(paid.err).toBeNull();
    expect(paid.res.payload.settlement.paid_by).toBe(fx.owner);

    const frozen = await call(runnerCtrl.correctRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, settlementId: fx.settlementId },
      body: { field: 'tip', deltaCents: 100, reason: 'late tip', idempotencyKey: 'corr-3' },
      user: { id: fx.manager },
    }));
    expect(frozen.err?.code).toBe('settlement_frozen');

    const reversed = await call(runnerCtrl.reverseRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, settlementId: fx.settlementId },
      body: { reason: 'paid wrong runner' },
      user: { id: fx.manager },
    }));
    expect(reversed.err).toBeNull();
    expect(reversed.res.payload.settlement.status).toBe('disputed');

    const ledgerRead = await call(runnerCtrl.getRunnerLedger, mockReq({
      params: { restaurantId: fx.restaurantId },
      user: { id: fx.runner },
    }));
    expect(ledgerRead.res.payload.balances[0]).toEqual(expect.objectContaining({
      cash_collected_cents: 1500, cash_remitted_cents: 1500, cash_owed_cents: 0,
      earnings_cents: 600, paid_cents: 0, pending_earnings_cents: 600,
    }));

    // Fresh approval and payment after reversal.
    const reapproved = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.taskId },
      body: { status: 'approved' },
      user: { id: fx.manager },
    }));
    expect(reapproved.err).toBeNull();
    const repaid = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: fx.restaurantId, taskId: fx.taskId },
      body: { status: 'paid', paymentReference: 'pay-2' },
      user: { id: fx.owner },
    }));
    expect(repaid.err).toBeNull();
  });

  test('ledger privacy and append-only enforcement', async () => {
    const other = await call(runnerCtrl.getRunnerLedger, mockReq({
      params: { restaurantId: fx.restaurantId },
      user: { id: fx.otherRunner },
    }));
    expect(other.err).toBeNull();
    expect(other.res.payload.events).toHaveLength(0);
    const snooping = await call(runnerCtrl.getRunnerLedger, mockReq({
      params: { restaurantId: fx.restaurantId },
      query: { runnerUserId: fx.runner },
      user: { id: fx.otherRunner },
    }));
    expect(snooping.err).toBeTruthy();

    await expect(pool.query(
      `UPDATE restaurant_runner_cash_ledger_events SET amount_cents = 0
        WHERE settlement_id = $1`, [fx.settlementId]
    )).rejects.toThrow(/append-only/);
    await expect(pool.query(
      'DELETE FROM restaurant_runner_cash_ledger_events WHERE settlement_id = $1',
      [fx.settlementId]
    )).rejects.toThrow(/append-only/);
  });

  test('single-manager exception: sole owner approves and pays, audited and notified', async () => {
    const soloOwner = await makeUser('Sue', 'Solo');
    const soloRunner = await makeUser('Sam', 'Runner');
    const { rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id',
      [soloOwner, 'Solo Runner Diner']
    );
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, timezone, currency_code)
       VALUES ($1, $2, 'Solo Runner Diner', 'America/New_York', 'USD') RETURNING id`,
      [biz.id, soloOwner]
    );
    await pool.query(
      `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status)
       VALUES ($1, $2, $3, 'employee', $4, 'active')`,
      [biz.id, soloOwner, soloRunner, `runner2-${soloRunner.slice(0, 8)}@example.invalid`]
    );
    const { rows: [primary] } = await pool.query(
      'SELECT id FROM restaurant_locations WHERE restaurant_id = $1 AND is_primary',
      [rest.id]
    );
    const { rows: [order] } = await pool.query(
      `INSERT INTO food_orders
         (restaurant_id, business_id, location_id, guest_name, fulfillment_type,
          status, payment_status, subtotal_cents, tax_cents, tip_cents, total_cents,
          delivery_fee_cents, currency_code, queue_number, metadata)
       VALUES ($1,$2,$3,'Guest','delivery','completed','paid',1500,100,400,2000,300,'USD',$4,'{}'::jsonb)
       RETURNING id`,
      [rest.id, biz.id, primary.id, Math.floor(Math.random() * 90000) + 1000]
    );
    const { rows: [task] } = await pool.query(
      `INSERT INTO restaurant_runner_tasks
         (restaurant_id, location_id, food_order_id, order_reference, stop_name, task_type,
          status, requires_proof, cash_collection_required, assigned_to, created_by,
          completed_at, handoff_at)
       VALUES ($1,$2,$3,'#solo','2 Main St','Delivery','Completed',FALSE,FALSE,$4,$5,NOW(),NOW())
       RETURNING id`,
      [rest.id, primary.id, order.id, soloRunner, soloOwner]
    );
    const created = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: rest.id, taskId: task.id },
      body: { status: 'pending' },
      user: { id: soloRunner },
    }));
    expect(created.err).toBeNull();
    const approved = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: rest.id, taskId: task.id },
      body: { status: 'approved' },
      user: { id: soloOwner },
    }));
    expect(approved.err).toBeNull();
    const blocked = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: rest.id, taskId: task.id },
      body: { status: 'paid', paymentReference: 'solo-1' },
      user: { id: soloOwner },
    }));
    expect(blocked.err?.code).toBe('runner_settlement_self_mark_paid');
    const paid = await call(appFlow.upsertRunnerSettlement, mockReq({
      params: { restaurantId: rest.id, taskId: task.id },
      body: {
        status: 'paid', paymentReference: 'solo-1',
        singleManagerException: true,
        singleManagerExceptionReason: 'sole owner-operator on site',
      },
      user: { id: soloOwner },
    }));
    expect(paid.err).toBeNull();
    expect(paid.res.payload.settlement.single_manager_exception).toBe(true);
    const { rows: [event] } = await pool.query(
      `SELECT reason FROM restaurant_runner_cash_ledger_events
        WHERE restaurant_id = $1 AND event_type = 'single_manager_exception'`,
      [rest.id]
    );
    expect(event.reason).toContain('sole owner-operator');
    const { rows: notices } = await pool.query(
      `SELECT id FROM notifications
        WHERE user_id = $1 AND type = 'runner_single_manager_exception'`,
      [soloOwner]
    );
    expect(notices).toHaveLength(1);
  });
});
