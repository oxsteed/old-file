'use strict';
// PR #1042 fix round 9 slice B DB regressions: restore after
// bind (HIGH 2) and cancel vs complete (HIGH 3), both orders.
// Money fails closed; a restore never lands beside a bound leg
// and completion never captures on a cancelled job.
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const TEST_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';
if (!TEST_URL && process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
  throw new Error('STATEMENT_TEST_DATABASE_URL is required when STATEMENT_REQUIRE_DB_TESTS=true');
}
const valid = (() => {
  try {
    const u = new URL(TEST_URL);
    return u.protocol.startsWith('postgres')
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
const describeDb = valid ? describe : describe.skip;
if (valid) { process.env.DATABASE_URL = TEST_URL; }

describeDb('credit wiring fix round 9 slice B', () => {
  jest.setTimeout(60000);
  let pool; let stripeMock; let railSwitch; let jobCashback;
  let captureAuthorizedPayment; let completeJobCore; let cancelJobTransaction;
  const tag = `fx9b${Date.now()}`;
  let seq = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const mkUser = async (role = 'customer') => {
    seq += 1;
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role, country)
       VALUES ($1,'x',$2,'Test',$3,'US') RETURNING id`,
      [`${tag}-${seq}@example.invalid`, `U${seq}`, role]);
    return rows[0].id;
  };
  const mkJob = async ({
    client, helper, bonus = 800, value = 10000, status = 'accepted',
    rail = 'stripe', mode = 'direct', metadata = {},
  }) => {
    const { rows: [job] } = await pool.query(
      `INSERT INTO jobs (client_id, assigned_helper_id, status, transaction_mode, metadata,
          title, description, payment_rail, settlement_currency, currency_code,
          location_country_code, job_value, job_value_cents, final_price_cents,
          platform_fee_cents, bonus_paid_minor, bonus_spend_reference)
       VALUES ($1,$2,$3,$4,$5::jsonb,'Job','Desc',$6,'USD','USD','US',
               $7,$8,$8,1500,$9,$10)
       RETURNING id`,
      [client, helper, status, mode, JSON.stringify(metadata), rail,
        value / 100, value, bonus, bonus > 0 ? 'job/x' : null]);
    return job.id;
  };
  const seedAllocation = async (userId, jobId, { amount = 800, restored = 0 } = {}) => {
    seq += 1;
    const { rows: [lot] } = await pool.query(
      `INSERT INTO credit_bonus_lots
         (user_id, currency_code, source, status, amount_minor, remaining_minor,
          idempotency_key, vested_at, metadata)
       VALUES ($1,'USD','cashback','vested',10000,$2,$3,NOW(),'{}'::jsonb) RETURNING id`,
      [userId, 10000 - (amount - restored), `${tag}-lot-${seq}`]);
    await pool.query(
      `INSERT INTO credit_bonus_spend_allocations
         (lot_id, user_id, currency_code, amount_minor, restored_minor,
          reference_type, reference_id, spend_idempotency_key)
       VALUES ($1,$2,'USD',$3,$4,'job',$5,$6)`,
      [lot.id, userId, amount, restored, String(jobId),
        `bonus-tender:job:${jobId}`]);
    return lot.id;
  };
  const mkPayment = async (jobId, client, helper, {
    status = 'authorized', model = 'platform_hold', metadata = {},
    amount = 92, refunded = 0, holdStatus = 'held', capturedAt = null,
  } = {}) => {
    seq += 1;
    const { rows: [payment] } = await pool.query(
      `INSERT INTO payments (job_id, payer_id, payee_id, stripe_payment_intent_id,
              stripe_account_id, destination_account_id, amount, currency, status,
              charge_model, metadata, refunded_amount, payment_hold_status, captured_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'usd',$8,$9,$10::jsonb,$11,$12,$13) RETURNING *`,
      [jobId, client, helper, `pi_${tag}_${seq}`,
        model === 'direct' ? 'acct_test' : null,
        model === 'direct' ? null : 'acct_test',
        amount, status, model, JSON.stringify(metadata), refunded, holdStatus,
        capturedAt]);
    return payment;
  };
  const mkSwitch = async (jobId, from, to, requestedBy) => {
    const { rows: [request] } = await pool.query(
      `INSERT INTO job_rail_switch_requests
         (job_id, from_rail, to_rail, requested_by, offline_ack_requester, expires_at)
       VALUES ($1,$2,$3,$4,true,NOW() + INTERVAL '48 hours') RETURNING id`,
      [jobId, from, to, requestedBy]);
    return request.id;
  };
  const jobRow = async (jobId) => (await pool.query(
    'SELECT * FROM jobs WHERE id = $1', [jobId])).rows[0];
  const allocation = async (jobId) => (await pool.query(
    `SELECT * FROM credit_bonus_spend_allocations
      WHERE reference_type = 'job' AND reference_id = $1 ORDER BY id DESC LIMIT 1`,
    [String(jobId)])).rows[0];
  const inTx = async (fn) => {
    const tx = await pool.connect();
    try {
      await tx.query('BEGIN');
      const out = await fn(tx);
      await tx.query('COMMIT');
      return out;
    } catch (err) {
      await tx.query('ROLLBACK').catch(() => null);
      throw err;
    } finally { tx.release(); }
  };

  beforeAll(async () => {
    process.env.FEATURE_PAYMENT_RAILS = 'true';
    process.env.FEATURE_RAIL_CREDIT = 'true';
    pool = require('../db');
    railSwitch = require('../services/paymentRails/railSwitch');
    jobCashback = require('../services/jobCashbackService');
    captureAuthorizedPayment = require('../services/paymentCaptureService')
      .captureAuthorizedPayment;
    completeJobCore = require('../controllers/jobController').completeJobCore;
    cancelJobTransaction = require('../services/jobCancellationService')
      .cancelJobTransaction;
    stripeMock = require('stripe')();
    await require('../services/creditCashbackService')
      .setConfig({ key: 'enabled', value: true, actorUserId: null });
    await pool.query(
      `INSERT INTO connect_accounts (user_id, stripe_account_id, payouts_enabled, charges_enabled)
       SELECT id, 'acct_test', true, true FROM users LIMIT 1
       ON CONFLICT DO NOTHING`).catch(() => null);
    await pool.query(
      "UPDATE connect_accounts SET payouts_enabled = true WHERE stripe_account_id = 'acct_test'");
  });
  afterAll(() => {
    delete process.env.FEATURE_PAYMENT_RAILS;
    delete process.env.FEATURE_RAIL_CREDIT;
  });
  beforeEach(() => {
    stripeMock.refunds.create.mockReset();
    stripeMock.paymentIntents.retrieve.mockReset();
    stripeMock.paymentIntents.capture.mockReset();
    stripeMock.transfers = { create: jest.fn() };
  });

  test('HIGH3 complete after cancel captures nothing and restores once', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({
      client, helper, status: 'cancelled', mode: 'guided_protected',
    });
    await seedAllocation(client, jobId);
    const payment = await mkPayment(jobId, client, helper, {
      metadata: { platform_fee_cents: 1500, bonus_paid_minor: 800 },
    });
    stripeMock.paymentIntents.retrieve.mockResolvedValue({
      id: payment.stripe_payment_intent_id, status: 'succeeded',
      amount_received: 9200, currency: 'usd',
      latest_charge: { id: 'ch_dead', amount_refunded: 0 },
      metadata: { job_id: jobId },
    });
    stripeMock.transfers.create.mockResolvedValue({ id: 'tr_dead' });
    // Stale caller snapshot from before the cancel landed.
    await expect(completeJobCore({
      job: {
        id: jobId, client_id: client, assigned_helper_id: helper,
        status: 'in_progress', transaction_mode: 'guided_protected',
        payment_rail: 'stripe',
      },
      jobId, asClient: true, actorUserId: client,
    })).rejects.toMatchObject({ code: 'state_conflict', statusCode: 409 });
    expect(stripeMock.transfers.create).not.toHaveBeenCalled();
    expect(stripeMock.paymentIntents.capture).not.toHaveBeenCalled();
    expect((await jobRow(jobId)).status).toBe('cancelled');
  });

  test('HIGH3 cancel after complete refuses and restores nothing', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper, status: 'completed' });
    await seedAllocation(client, jobId);
    await expect(cancelJobTransaction({
      jobId, actorId: client, actorKind: 'customer', reason: 'too late',
    })).rejects.toMatchObject({ statusCode: 409 });
    expect((await jobRow(jobId)).status).toBe('completed');
    expect(Number((await allocation(jobId)).restored_minor)).toBe(0);
  });

  test('HIGH3 direct capture on a cancelled job refuses before Stripe', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper, status: 'cancelled', bonus: 0 });
    const payment = await mkPayment(jobId, client, helper, {
      model: 'direct', metadata: { platform_fee_cents: 1500 },
    });
    stripeMock.paymentIntents.capture.mockResolvedValue({
      id: payment.stripe_payment_intent_id, amount_received: 9200,
      charges: { data: [{ id: 'ch_dead2' }] },
    });
    await expect(captureAuthorizedPayment({
      paymentId: payment.id, jobId, amount: 92,
    })).rejects.toMatchObject({ code: 'job_not_payable', statusCode: 409 });
    expect(stripeMock.paymentIntents.capture).not.toHaveBeenCalled();
    expect(stripeMock.transfers.create).not.toHaveBeenCalled();
  });

  test('HIGH2 rail-switch offline restore pending blocks switch-back bind', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper });
    await seedAllocation(client, jobId);
    const requestId = await mkSwitch(jobId, 'stripe', 'offline', client);
    // Hold the spend/restore reference lock so the post-commit
    // restore cannot land yet: the window a switch-back bind
    // used to slip through with no pending marker stamped.
    const lockTx = await pool.connect();
    try {
      await lockTx.query('BEGIN');
      await lockTx.query('SELECT pg_advisory_xact_lock(hashtext($1))',
        [`bonus-restore-ref:${client}:USD:job:${jobId}`]);
      const switchPromise = railSwitch.respondToSwitch({
        jobId, requestId, user: { id: helper }, accept: true, offlineAck: true,
      });
      for (let i = 0; i < 50; i += 1) {
        if ((await jobRow(jobId)).payment_rail === 'offline') break;
        await sleep(100);
      }
      expect((await jobRow(jobId)).payment_rail).toBe('offline');
      // The pending marker is already stamped while the restore
      // is still blocked, and the bind gate refuses on it. (A
      // switch-back accept itself would queue on the job lock
      // the restore holds, so assert the gate directly.)
      const pendingJob = await jobRow(jobId);
      expect(pendingJob.metadata.bonusRestorePendingRailSwitch).toBeTruthy();
      expect(Number((await allocation(jobId)).restored_minor)).toBe(0);
      const { assertNoPendingBonusLeg } = require('../services/jobBonusNet');
      await expect(assertNoPendingBonusLeg(pool, jobId, pendingJob))
        .rejects.toMatchObject({
          code: 'bonus_leg_retire_pending', statusCode: 409,
        });
      await lockTx.query('COMMIT');
      const accepted = await switchPromise;
      expect(accepted).toMatchObject({ status: 'accepted', rail: 'offline' });
    } finally { lockTx.release(); }
    // Restore landed exactly once and the pending marker cleared.
    expect(Number((await allocation(jobId)).restored_minor)).toBe(800);
    expect((await jobRow(jobId)).metadata.bonusRestorePendingRailSwitch)
      .toBeUndefined();
    // A bind after the restore binds zero, never the restored tender.
    const { bindNetJobBonus } = require('../services/jobBonusNet');
    const bound = await inTx(async (tx) => {
      const { rows: [job] } = await tx.query(
        'SELECT * FROM jobs WHERE id = $1 FOR UPDATE', [jobId]);
      return bindNetJobBonus(tx, { job, currencyCode: 'USD', capMinor: 9950 });
    });
    expect(bound.boundMinor).toBe(0);
  });

  test('HIGH2 refund reconcile restore waits for re-hire bind, then skips beside replacement', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper, status: 'published' });
    await seedAllocation(client, jobId);
    await mkPayment(jobId, client, helper, {
      model: 'direct', status: 'refunded', refunded: 92,
      holdStatus: 'released', capturedAt: new Date(),
      metadata: { platform_fee_cents: 1500, bonus_paid_minor: 800 },
    });
    const { bindNetJobBonus } = require('../services/jobBonusNet');
    const bindTx = await pool.connect();
    try {
      await bindTx.query('BEGIN');
      const { rows: [job] } = await bindTx.query(
        'SELECT * FROM jobs WHERE id = $1 FOR UPDATE', [jobId]);
      const bound = await bindNetJobBonus(bindTx, {
        job, currencyCode: 'USD', capMinor: 9950,
      });
      expect(bound.boundMinor).toBe(800);
      seq += 1;
      await bindTx.query(
        `INSERT INTO payments (job_id, payer_id, payee_id, stripe_payment_intent_id,
                stripe_account_id, amount, currency, status, charge_model, metadata)
         VALUES ($1,$2,$3,$4,'acct_test',92,'usd','authorized','direct',$5::jsonb)`,
        [jobId, client, helper, `pi_${tag}_${seq}`,
          JSON.stringify({ bonus_paid_minor: 800 })]);
      let reconcileSettled = false;
      const reconcilePromise = jobCashback.reconcileJobRefund(jobId)
        .then((r) => { reconcileSettled = true; return r; });
      await sleep(500);
      // The restore must not land beside the bound replacement.
      expect(reconcileSettled).toBe(false);
      expect(Number((await allocation(jobId)).restored_minor)).toBe(0);
      await bindTx.query('COMMIT');
      const outcome = await reconcilePromise;
      expect(outcome.skipped).toBe('live_replacement');
      expect(Number((await allocation(jobId)).restored_minor)).toBe(0);
    } finally { bindTx.release(); }
  });

  test('HIGH2 full restore under job lock refuses a live job, restores a cancelled one once', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const { restoreUnrestoredJobBonus } = require('../services/jobBonusNet');
    const liveId = await mkJob({ client, helper, status: 'accepted' });
    await seedAllocation(client, liveId);
    const refused = await restoreUnrestoredJobBonus(liveId, {
      reason: 'job_cancelled', lockJob: true,
      expectStatusIn: ['cancelled', 'no_show'],
    });
    expect(refused).toBe(false);
    expect(Number((await allocation(liveId)).restored_minor)).toBe(0);

    const deadId = await mkJob({ client, helper, status: 'cancelled' });
    await seedAllocation(client, deadId);
    const ok = await restoreUnrestoredJobBonus(deadId, {
      reason: 'job_cancelled', lockJob: true,
      expectStatusIn: ['cancelled', 'no_show'],
    });
    expect(ok).toBe(true);
    expect(Number((await allocation(deadId)).restored_minor)).toBe(800);
    // Replay restores nothing twice.
    const again = await restoreUnrestoredJobBonus(deadId, {
      reason: 'job_cancelled', lockJob: true,
      expectStatusIn: ['cancelled', 'no_show'],
    });
    expect(again).toBe(true);
    expect(Number((await allocation(deadId)).restored_minor)).toBe(800);
  });

  test('MED change order on a cancelled job refuses before binding or repricing', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper, status: 'cancelled' });
    await seedAllocation(client, jobId);
    const { applyApprovedChangeOrder } = require('../services/jobChangeOrderFinance');
    const crypto = require('crypto');
    await expect(inTx((tx) => applyApprovedChangeOrder(tx, {
      agreement: { job_id: jobId, helper_id: helper },
      changeOrder: { id: crypto.randomUUID(), price_change_cents: -5000 },
      actorId: client,
    }))).rejects.toMatchObject({
      code: 'change_order_job_not_live', statusCode: 409,
    });
    expect(Number((await jobRow(jobId)).job_value_cents)).toBe(10000);
    expect(Number((await allocation(jobId)).restored_minor)).toBe(0);
  });
});
