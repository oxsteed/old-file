'use strict';
// PR #1042 fix round 8 slice B DB regressions: bind unlocked
// restore race (J1) and settle refunded hold (J2), with
// interleavings in both orders. Money fails closed.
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

describeDb('credit wiring fix round 8 slice B', () => {
  jest.setTimeout(60000);
  let pool; let stripeMock; let settlePlatformHold; let bonusTopUpTransfer;
  let captureAuthorizedPayment; let jobCashback;
  const tag = `fx8b${Date.now()}`;
  let seq = 0;

  const mkUser = async (role = 'customer') => {
    seq += 1;
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role, country)
       VALUES ($1,'x',$2,'Test',$3,'US') RETURNING id`,
      [`${tag}-${seq}@example.invalid`, `U${seq}`, role]);
    return rows[0].id;
  };
  const mkJob = async ({ client, helper, bonus = 800, value = 10000, status = 'accepted' }) => {
    const { rows: [job] } = await pool.query(
      `INSERT INTO jobs (client_id, assigned_helper_id, status, transaction_mode, metadata,
          title, description, payment_rail, settlement_currency, currency_code,
          location_country_code, job_value, job_value_cents, final_price_cents,
          platform_fee_cents, bonus_paid_minor, bonus_spend_reference)
       VALUES ($1,$2,$3,'direct','{}'::jsonb,'Job','Desc','stripe','USD','USD','US',
               $4,$5,$5,1500,$6,$7)
       RETURNING id`,
      [client, helper, status, value / 100, value, bonus,
        bonus > 0 ? 'job/x' : null]);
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
    amount = 92, refunded = 0, holdStatus = 'held',
  } = {}) => {
    seq += 1;
    const { rows: [payment] } = await pool.query(
      `INSERT INTO payments (job_id, payer_id, payee_id, stripe_payment_intent_id,
              stripe_account_id, destination_account_id, amount, currency, status,
              charge_model, metadata, refunded_amount, payment_hold_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'usd',$8,$9,$10::jsonb,$11,$12) RETURNING *`,
      [jobId, client, helper, `pi_${tag}_${seq}`,
        model === 'direct' ? 'acct_test' : null,
        model === 'direct' ? null : 'acct_test',
        amount, status, model, JSON.stringify(metadata), refunded, holdStatus]);
    return payment;
  };
  const allocation = async (jobId) => (await pool.query(
    `SELECT * FROM credit_bonus_spend_allocations
      WHERE reference_type = 'job' AND reference_id = $1 ORDER BY id DESC LIMIT 1`,
    [String(jobId)])).rows[0];
  const paymentRow = async (id) => (await pool.query(
    'SELECT * FROM payments WHERE id = $1', [id])).rows[0];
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
  const settle = (payment) => inTx((tx) => settlePlatformHold(tx, payment));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  beforeAll(async () => {
    pool = require('../db');
    const capture = require('../services/paymentCaptureService');
    settlePlatformHold = capture.settlePlatformHold;
    bonusTopUpTransfer = capture.bonusTopUpTransfer;
    captureAuthorizedPayment = capture.captureAuthorizedPayment;
    jobCashback = require('../services/jobCashbackService');
    stripeMock = require('stripe')();
    await require('../services/creditCashbackService')
      .setConfig({ key: 'enabled', value: true, actorUserId: null });
  });
  beforeEach(() => {
    stripeMock.refunds.create.mockReset();
    stripeMock.paymentIntents.retrieve.mockReset();
    stripeMock.paymentIntents.capture.mockReset();
    stripeMock.transfers = { create: jest.fn() };
  });

  test('J1 bind vs restore: restore first binds zero, bind first blocks restore', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const tender = require('../services/bonusTenderService');
    const { bindNetJobBonus } = require('../services/jobBonusNet');

    // Restore commits first: the bind must read net zero.
    const job1 = await mkJob({ client, helper });
    await seedAllocation(client, job1);
    await tender.restoreBonusTenderFull({
      userId: client, currencyCode: 'USD', referenceType: 'job',
      referenceId: String(job1), reason: 'rail_switch_offline',
    });
    const bound1 = await inTx(async (tx) => {
      const { rows: [job] } = await tx.query(
        'SELECT * FROM jobs WHERE id = $1 FOR UPDATE', [job1]);
      return bindNetJobBonus(tx, { job, currencyCode: 'USD', capMinor: 9950 });
    });
    expect(bound1.boundMinor).toBe(0);

    // Bind transaction open first: a concurrent restore must
    // wait on the reference lock instead of landing between
    // the net read and the leg commit.
    const job2 = await mkJob({ client, helper });
    await seedAllocation(client, job2);
    const tx = await pool.connect();
    try {
      await tx.query('BEGIN');
      const { rows: [job] } = await tx.query(
        'SELECT * FROM jobs WHERE id = $1 FOR UPDATE', [job2]);
      const bound2 = await bindNetJobBonus(tx, {
        job, currencyCode: 'USD', capMinor: 9950,
      });
      expect(bound2.boundMinor).toBe(800);
      let restoreSettled = false;
      const restorePromise = tender.restoreBonusTenderFull({
        userId: client, currencyCode: 'USD', referenceType: 'job',
        referenceId: String(job2), reason: 'rail_switch_offline',
      }).then((r) => { restoreSettled = true; return r; });
      await sleep(400);
      expect(restoreSettled).toBe(false);
      expect(Number((await allocation(job2)).restored_minor)).toBe(0);
      await tx.query('COMMIT');
      const restored = await restorePromise;
      expect(restored.restoredMinor).toBe(800);
      expect(Number((await allocation(job2)).restored_minor)).toBe(800);
    } finally { tx.release(); }
  });

  test('J1 excess bind restores inline under the lock, no self-deadlock', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper });
    await seedAllocation(client, jobId);
    const { bindNetJobBonus } = require('../services/jobBonusNet');
    const bound = await inTx(async (tx) => {
      const { rows: [job] } = await tx.query(
        'SELECT * FROM jobs WHERE id = $1 FOR UPDATE', [jobId]);
      return bindNetJobBonus(tx, { job, currencyCode: 'USD', capMinor: 500 });
    });
    expect(bound.boundMinor).toBe(500);
    // Excess 300 restored atomically with the bind.
    expect(Number((await allocation(jobId)).restored_minor)).toBe(300);
    const { rows: [job] } = await pool.query(
      'SELECT bonus_paid_minor FROM jobs WHERE id = $1', [jobId]);
    expect(Number(job.bonus_paid_minor)).toBe(500);
    // Replay bind at the same cap restores nothing twice.
    const again = await inTx(async (tx) => {
      const { rows: [locked] } = await tx.query(
        'SELECT * FROM jobs WHERE id = $1 FOR UPDATE', [jobId]);
      return bindNetJobBonus(tx, { job: locked, currencyCode: 'USD', capMinor: 500 });
    });
    expect(again.boundMinor).toBe(500);
    expect(Number((await allocation(jobId)).restored_minor)).toBe(300);
  });

  test('J2 settle refuses refunded, released, marked and refund-pending holds', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    await pool.query(
      `INSERT INTO connect_accounts (user_id, stripe_account_id, payouts_enabled, charges_enabled)
       VALUES ($1,'acct_test',true,true)
       ON CONFLICT DO NOTHING`, [helper]).catch(() => null);
    await pool.query(
      "UPDATE connect_accounts SET payouts_enabled = true WHERE stripe_account_id = 'acct_test'");
    const jobId = await mkJob({ client, helper });
    await seedAllocation(client, jobId);
    const meta = { platform_fee_cents: 1500, bonus_paid_minor: 800 };
    const cases = [
      { status: 'refunded', holdStatus: 'released', metadata: meta },
      { status: 'canceled', holdStatus: 'released', metadata: meta },
      { status: 'authorized', refunded: 92, metadata: meta },
      { status: 'authorized', refunded: 10, metadata: meta },
      { status: 'authorized', metadata: { ...meta, bonusLegRetiredVerified: true } },
      { status: 'authorized', metadata: { ...meta, handbackRefundInitiated: true } },
      { status: 'authorized', metadata: { ...meta, bonusLegRetirePending: true } },
    ];
    for (const c of cases) {
      const payment = await mkPayment(jobId, client, helper, c);
      await expect(settle(payment)).rejects.toMatchObject({
        code: 'payment_hold_refunded', statusCode: 409,
      });
    }
    // Pending admin refund attempt beside a clean-looking row.
    const pending = await mkPayment(jobId, client, helper, { metadata: meta });
    seq += 1;
    await pool.query(
      `INSERT INTO payment_refund_attempts
         (payment_id, amount_cents, idempotency_key, status, kind)
       VALUES ($1,9200,$2,'pending','refund')`,
      [pending.id, `${tag}-refund-${seq}`]).catch(async () => {
        await pool.query(
          `INSERT INTO payment_refund_attempts
             (payment_id, amount_cents, idempotency_key, status)
           VALUES ($1,9200,$2,'pending')`,
          [pending.id, `${tag}-refund-${seq}`]);
      });
    await expect(settle(pending)).rejects.toMatchObject({
      code: 'payment_hold_refunded', statusCode: 409,
    });
    // Charge already refunded at Stripe, local row still clean.
    const charged = await mkPayment(jobId, client, helper, { metadata: meta });
    stripeMock.paymentIntents.retrieve.mockResolvedValue({
      id: charged.stripe_payment_intent_id, status: 'succeeded',
      amount_received: 9200, currency: 'usd',
      latest_charge: { id: 'ch_refunded', amount_refunded: 9200 },
      metadata: {},
    });
    await expect(settle(charged)).rejects.toMatchObject({
      code: 'payment_hold_refunded', statusCode: 409,
    });
    expect(stripeMock.transfers.create).not.toHaveBeenCalled();
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
  });

  test('J2 settle happy path grosses up once and replay returns prior result', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    await pool.query(
      `INSERT INTO connect_accounts (user_id, stripe_account_id, payouts_enabled, charges_enabled)
       VALUES ($1,'acct_test',true,true)
       ON CONFLICT DO NOTHING`, [helper]).catch(() => null);
    await pool.query(
      "UPDATE connect_accounts SET payouts_enabled = true WHERE stripe_account_id = 'acct_test'");
    const jobId = await mkJob({ client, helper });
    await seedAllocation(client, jobId);
    const payment = await mkPayment(jobId, client, helper, {
      metadata: { platform_fee_cents: 1500, bonus_paid_minor: 800 },
    });
    stripeMock.paymentIntents.retrieve.mockResolvedValue({
      id: payment.stripe_payment_intent_id, status: 'succeeded',
      amount_received: 9200, currency: 'usd',
      latest_charge: { id: 'ch_settle', amount_refunded: 0 },
      metadata: { job_id: jobId },
    });
    stripeMock.transfers.create.mockResolvedValue({ id: 'tr_settle' });
    const out = await settle(payment);
    expect(out).toMatchObject({ chargeId: 'ch_settle', transferId: 'tr_settle' });
    // Gross 10000 (9200 cash + 800 bonus) minus 1500 fee.
    expect(stripeMock.transfers.create).toHaveBeenCalledTimes(1);
    expect(stripeMock.transfers.create.mock.calls[0][0].amount).toBe(8500);
    const row = await paymentRow(payment.id);
    expect(row.status).toBe('captured');
    expect(row.payment_hold_status).toBe('released');
    expect(row.metadata.platformHoldSettled).toBe(true);

    const replay = await settle(row);
    expect(replay).toMatchObject({
      chargeId: 'ch_settle', transferId: 'tr_settle', replay: true,
    });
    expect(stripeMock.transfers.create).toHaveBeenCalledTimes(1);
  });

  test('J2 refund racing settle: sweep refund waits, then refuses captured leg', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    await pool.query(
      `INSERT INTO connect_accounts (user_id, stripe_account_id, payouts_enabled, charges_enabled)
       VALUES ($1,'acct_test',true,true)
       ON CONFLICT DO NOTHING`, [helper]).catch(() => null);
    await pool.query(
      "UPDATE connect_accounts SET payouts_enabled = true WHERE stripe_account_id = 'acct_test'");
    const jobId = await mkJob({ client, helper, status: 'cancelled' });
    await seedAllocation(client, jobId);
    const payment = await mkPayment(jobId, client, helper, {
      metadata: { platform_fee_cents: 1500, bonus_paid_minor: 800 },
    });
    stripeMock.paymentIntents.retrieve.mockResolvedValue({
      id: payment.stripe_payment_intent_id, status: 'succeeded',
      amount_received: 9200, currency: 'usd',
      latest_charge: { id: 'ch_race', amount_refunded: 0 },
      metadata: { job_id: jobId },
    });
    stripeMock.transfers.create.mockResolvedValue({ id: 'tr_race' });
    stripeMock.refunds.create.mockResolvedValue({ id: 're_race', status: 'succeeded' });

    const tx = await pool.connect();
    try {
      await tx.query('BEGIN');
      const out = await settlePlatformHold(tx, payment);
      expect(out.transferId).toBe('tr_race');
      let sweepSettled = false;
      const sweepPromise = jobCashback.releaseJobMoneyLegs(jobId)
        .then((r) => { sweepSettled = true; return r; });
      await sleep(400);
      // The refund release is blocked on the payment row lock
      // the settle holds; no refund has been created.
      expect(sweepSettled).toBe(false);
      expect(stripeMock.refunds.create).not.toHaveBeenCalled();
      await tx.query('COMMIT');
      const sweep = await sweepPromise;
      expect(sweep.retired).toBe(false);
      expect(stripeMock.refunds.create).not.toHaveBeenCalled();
      expect((await paymentRow(payment.id)).status).toBe('captured');
    } finally { tx.release(); }
  });

  test('J2 settle racing refund: refund lands first, settle refuses 409', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    await pool.query(
      `INSERT INTO connect_accounts (user_id, stripe_account_id, payouts_enabled, charges_enabled)
       VALUES ($1,'acct_test',true,true)
       ON CONFLICT DO NOTHING`, [helper]).catch(() => null);
    await pool.query(
      "UPDATE connect_accounts SET payouts_enabled = true WHERE stripe_account_id = 'acct_test'");
    const jobId = await mkJob({ client, helper, status: 'cancelled' });
    await seedAllocation(client, jobId);
    const payment = await mkPayment(jobId, client, helper, {
      metadata: { platform_fee_cents: 1500, bonus_paid_minor: 800 },
    });
    stripeMock.paymentIntents.retrieve.mockResolvedValue({
      id: payment.stripe_payment_intent_id, status: 'succeeded',
      amount_received: 9200, currency: 'usd',
      latest_charge: { id: 'ch_race2', amount_refunded: 0 },
      metadata: { job_id: jobId },
    });
    stripeMock.transfers.create.mockResolvedValue({ id: 'tr_race2' });
    let releaseRefund;
    stripeMock.refunds.create.mockImplementation(() => new Promise((resolve) => {
      releaseRefund = () => resolve({ id: 're_race2', status: 'succeeded' });
    }));

    const sweepPromise = jobCashback.releaseJobMoneyLegs(jobId);
    // Wait until the sweep is inside the Stripe refund holding
    // the payment lock.
    for (let i = 0; i < 50 && !releaseRefund; i += 1) await sleep(100);
    expect(releaseRefund).toBeTruthy();
    let settleSettled = false;
    const settlePromise = settle(payment)
      .then((r) => { settleSettled = true; return { result: r }; })
      .catch((err) => { settleSettled = true; return { error: err }; });
    await sleep(400);
    expect(settleSettled).toBe(false);
    releaseRefund();
    const sweep = await sweepPromise;
    expect(sweep.retired).toBe(true);
    const settleOutcome = await settlePromise;
    expect(settleOutcome.error).toMatchObject({
      code: 'payment_hold_refunded', statusCode: 409,
    });
    expect(stripeMock.transfers.create).not.toHaveBeenCalled();
    expect((await paymentRow(payment.id)).status).toBe('refunded');
  });

  test('J1/J2 top-up under caller payment lock binds net and blocks restore', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper });
    await seedAllocation(client, jobId);
    const payment = await mkPayment(jobId, client, helper, {
      model: 'direct',
      metadata: { platform_fee_cents: 1500, bonus_paid_minor: 800 },
    });
    stripeMock.transfers.create.mockResolvedValue({ id: 'tr_topup' });
    const tender = require('../services/bonusTenderService');
    const tx = await pool.connect();
    try {
      await tx.query('BEGIN');
      // Completion holds the payment row; the top-up attempt
      // stamp and bind must run on this client, not the pool.
      await tx.query('SELECT * FROM payments WHERE id = $1 FOR UPDATE', [payment.id]);
      const transferId = await bonusTopUpTransfer(payment, 9200, { client: tx });
      expect(transferId).toBe('tr_topup');
      expect(stripeMock.transfers.create.mock.calls[0][0].amount).toBe(800);
      let restoreSettled = false;
      const restorePromise = tender.restoreBonusTenderFull({
        userId: client, currencyCode: 'USD', referenceType: 'job',
        referenceId: String(jobId), reason: 'rail_switch_offline',
      }).then((r) => { restoreSettled = true; return r; });
      await sleep(400);
      expect(restoreSettled).toBe(false);
      await tx.query('COMMIT');
      const restored = await restorePromise;
      expect(restored.restoredMinor).toBe(800);
      const row = await paymentRow(payment.id);
      expect(row.metadata.bonusTopupAttemptAt).toBeTruthy();
    } finally { tx.release(); }
  });

  test('J2 direct capture replay returns prior and refunded capture refuses', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper, bonus: 0 });
    const captured = await mkPayment(jobId, client, helper, {
      model: 'direct', status: 'captured', holdStatus: 'released',
      metadata: { platform_fee_cents: 1500 },
    });
    await pool.query(
      "UPDATE payments SET stripe_charge_id = 'ch_prior' WHERE id = $1",
      [captured.id]);
    const replay = await captureAuthorizedPayment({
      paymentId: captured.id, jobId, amount: 92,
    });
    expect(replay).toMatchObject({ success: true, chargeId: 'ch_prior', replay: true });
    expect(stripeMock.paymentIntents.capture).not.toHaveBeenCalled();

    const refunded = await mkPayment(jobId, client, helper, {
      model: 'direct', status: 'refunded', holdStatus: 'released', refunded: 92,
      metadata: { platform_fee_cents: 1500 },
    });
    await expect(captureAuthorizedPayment({
      paymentId: refunded.id, jobId, amount: 92,
    })).rejects.toMatchObject({ code: 'payment_hold_refunded', statusCode: 409 });
    expect(stripeMock.paymentIntents.capture).not.toHaveBeenCalled();
  });
});
