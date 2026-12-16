'use strict';
// Jobs cashback DB suite (slice B, D-2223..D-2226). Runs against
// the migrated disposable credit_statement_test database, same
// contract as creditCashbackStations.db.test.js.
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
if (TEST_URL && !valid && process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
  throw new Error('STATEMENT_TEST_DATABASE_URL must be the loopback credit_statement_test database');
}
const describeDb = valid ? describe : describe.skip;
if (valid) { process.env.DATABASE_URL = TEST_URL; }

describeDb('job cashback wiring', () => {
  jest.setTimeout(60000);
  let pool; let cashback; let jobCashback;
  const tag = `jcb${Date.now()}`;
  let seq = 0;

  const mkUser = async (role = 'customer') => {
    seq += 1;
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x',$2,'Test',$3) RETURNING id`,
      [`${tag}-${seq}@example.invalid`, `U${seq}`, role]);
    return rows[0].id;
  };
  const mkJob = async ({ clientId, helperId, rail = 'stripe', completedDaysAgo = 0, jobValueCents = 10000 }) => {
    const { rows } = await pool.query(
      `INSERT INTO jobs (client_id, assigned_helper_id, status, transaction_mode, metadata,
          title, description, payment_rail, settlement_currency, currency_code,
          job_value_cents, final_price_cents, platform_fee_cents, completed_at)
       VALUES ($1,$2,'completed','direct','{}'::jsonb,'Job','Desc',$3,'USD','USD',$4,$4,1500,
          NOW() - make_interval(days => $5)) RETURNING id`,
      [clientId, helperId, rail, jobValueCents, completedDaysAgo]);
    return rows[0].id;
  };
  const mkStripePayment = async (jobId, payerId, payeeId, { amount = '100.00', feeCents = 1500 } = {}) => {
    const { rows } = await pool.query(
      `INSERT INTO payments (job_id, payer_id, payee_id, amount, platform_fee, status, currency, metadata)
       VALUES ($1,$2,$3,$4,$5,'captured','usd',$6::jsonb) RETURNING id`,
      [jobId, payerId, payeeId, amount, (feeCents / 100).toFixed(2),
        JSON.stringify({ platform_fee_cents: feeCents })]);
    return rows[0].id;
  };
  const lotsFor = async (jobId, userId) => (await pool.query(
    `SELECT * FROM credit_bonus_lots WHERE reference_type='job' AND reference_id=$1 AND user_id=$2
      ORDER BY created_at`, [String(jobId), userId])).rows;
  const eventFor = async (jobId) => (await pool.query(
    'SELECT * FROM credit_bonus_earn_events WHERE idempotency_key=$1',
    [`cashback:job:${jobId}`])).rows[0];

  beforeAll(async () => {
    pool = require('../db');
    cashback = require('../services/creditCashbackService');
    jobCashback = require('../services/jobCashbackService');
    await cashback.setConfig({ key: 'enabled', value: true, actorUserId: null });
    await cashback.setConfig({ key: 'vest_delay_days_jobs', value: 3, actorUserId: null });
  });

  test('stripe captured job earns pending bonus capped by net fee, replay idempotent', async () => {
    const payer = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ clientId: payer, helperId: helper });
    await mkStripePayment(jobId, payer, helper);
    const first = await jobCashback.earnForJob(jobId, { notify: false });
    expect(first.earned).toBe(true);
    // min(5% of 10000, 1500/3 floored) = 499
    expect(first.bonusMinor).toBe(499);
    const lots = await lotsFor(jobId, payer);
    expect(lots).toHaveLength(1);
    expect(lots[0].status).toBe('pending');
    expect(Number(lots[0].remaining_minor)).toBe(499);
    const replay = await jobCashback.earnForJob(jobId, { notify: false });
    expect(replay.replay).toBe(true);
    expect(await lotsFor(jobId, payer)).toHaveLength(1);
    const receipt = await jobCashback.receiptForJob(jobId, payer);
    expect(receipt.pending_minor).toBe(499);
    expect(await jobCashback.receiptForJob(jobId, helper)).toBeNull();
  });

  test('credit captured job earns payer and payout-boosts helper net once', async () => {
    const payer = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ clientId: payer, helperId: helper, rail: 'credit' });
    await pool.query(
      `INSERT INTO job_credit_payments (job_id, customer_id, helper_id, credit_hold_id,
          amount_minor, currency, settlement_amount_minor, settlement_currency,
          platform_fee_minor, status, captured_at)
       VALUES ($1,$2,$3,gen_random_uuid(),10000,'USD',10000,'USD',1500,'captured',NOW())`,
      [jobId, payer, helper]);
    const first = await jobCashback.earnForJob(jobId, { notify: false });
    expect(first.earned).toBe(true);
    expect(first.bonusMinor).toBe(499);
    // 2% of helper net 8500 = 170, vested immediately.
    expect(first.boost.boosted).toBe(true);
    expect(first.boost.bonusMinor).toBe(170);
    const helperLots = await lotsFor(jobId, helper);
    expect(helperLots).toHaveLength(1);
    expect(helperLots[0].source).toBe('payout_boost');
    expect(helperLots[0].status).toBe('vested');
    await jobCashback.earnForJob(jobId, { notify: false });
    expect(await lotsFor(jobId, helper)).toHaveLength(1);
    expect(await lotsFor(jobId, payer)).toHaveLength(1);
  });

  test('completed but uncaptured credit job records nothing yet', async () => {
    const payer = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ clientId: payer, helperId: helper, rail: 'credit' });
    const result = await jobCashback.earnForJob(jobId, { notify: false });
    expect(result.skipped).toBe('not_captured');
    expect(await eventFor(jobId)).toBeUndefined();
  });

  test('offline job records a durable cash_paid zero', async () => {
    const payer = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ clientId: payer, helperId: helper, rail: 'offline' });
    const result = await jobCashback.earnForJob(jobId, { notify: false });
    expect(result.earned).toBe(false);
    expect(result.reason).toBe('cash_paid');
    const event = await eventFor(jobId);
    expect(event.outcome).toBe('zero');
    expect(event.reason).toBe('cash_paid');
    expect(await lotsFor(jobId, payer)).toHaveLength(0);
  });

  test('related party earns zero: self-hire and business owner/member', async () => {
    const self = await mkUser();
    const selfJob = await mkJob({ clientId: self, helperId: self });
    await mkStripePayment(selfJob, self, self);
    const selfResult = await jobCashback.earnForJob(selfJob, { notify: false });
    expect(selfResult.reason).toBe('related_party');
    expect(await lotsFor(selfJob, self)).toHaveLength(0);

    const owner = await mkUser(); const member = await mkUser('helper');
    const biz = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1,$2) RETURNING id',
      [owner, `${tag} biz`]);
    await pool.query(
      `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status)
       VALUES ($1,$2,$3,'representative',$4,'active')`,
      [biz.rows[0].id, owner, member, `${tag}-member@example.invalid`]);
    const jobId = await mkJob({ clientId: owner, helperId: member });
    await mkStripePayment(jobId, owner, member);
    const result = await jobCashback.earnForJob(jobId, { notify: false });
    expect(result.reason).toBe('related_party');
    expect(await lotsFor(jobId, owner)).toHaveLength(0);
  });

  test('partial then full refund claws back cumulatively, replay safe', async () => {
    const payer = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ clientId: payer, helperId: helper });
    const paymentId = await mkStripePayment(jobId, payer, helper);
    await jobCashback.earnForJob(jobId, { notify: false });
    await pool.query('UPDATE payments SET refunded_amount = 50.00 WHERE id = $1', [paymentId]);
    const partial = await jobCashback.reconcileJobRefund(jobId);
    expect(partial.fractionBps).toBe(5000);
    let lots = await lotsFor(jobId, payer);
    expect(Number(lots[0].remaining_minor)).toBe(499 - 249);
    // Replay of the same cumulative fraction changes nothing.
    await jobCashback.reconcileJobRefund(jobId);
    lots = await lotsFor(jobId, payer);
    expect(Number(lots[0].remaining_minor)).toBe(250);
    await pool.query(
      `UPDATE payments SET refunded_amount = 100.00, status = 'refunded' WHERE id = $1`, [paymentId]);
    const full = await jobCashback.reconcileJobRefund(jobId);
    expect(full.fractionBps).toBe(10000);
    lots = await lotsFor(jobId, payer);
    expect(Number(lots[0].remaining_minor)).toBe(0);
    expect(lots[0].status).toBe('cancelled');
  });

  test('refund restores bonus tender spent on the job by cumulative fraction', async () => {
    const payer = await mkUser(); const helper = await mkUser('helper');
    // Completed 4 days ago: vest window already passed, lot vested.
    const earnJob = await mkJob({ clientId: payer, helperId: helper, completedDaysAgo: 4 });
    await mkStripePayment(earnJob, payer, helper);
    const earned = await jobCashback.earnForJob(earnJob, { notify: false });
    expect(earned.earned).toBe(true);
    const spendJob = await mkJob({ clientId: payer, helperId: helper });
    await cashback.spendBonus({
      userId: payer, currencyCode: 'USD', amountMinor: 100,
      referenceType: 'job', referenceId: String(spendJob),
      idempotencyKey: `${tag}-spend-${spendJob}`,
    });
    const half = await jobCashback.clawbackForJob({
      jobId: spendJob, cumulativeRefundedMinor: 5000, originalMinor: 10000, currencyCode: 'USD',
    });
    expect(half.restored.restoredMinor).toBe(50);
    const again = await jobCashback.clawbackForJob({
      jobId: spendJob, cumulativeRefundedMinor: 5000, originalMinor: 10000, currencyCode: 'USD',
    });
    expect(again.restored.restoredMinor).toBe(50); // replay of recorded outcome
    const full = await jobCashback.clawbackForJob({
      jobId: spendJob, cumulativeRefundedMinor: 10000, originalMinor: 10000, currencyCode: 'USD',
    });
    expect(full.restored.restoredMinor).toBe(50); // only the difference
    expect(full.restored.cumulativeRestoredMinor).toBe(100);
  });

  test('sweeper backfills a captured completion whose hook never ran', async () => {
    const payer = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ clientId: payer, helperId: helper });
    await mkStripePayment(jobId, payer, helper);
    expect(await eventFor(jobId)).toBeUndefined();
    await jobCashback.sweepJobCashback({ limit: 500 });
    const event = await eventFor(jobId);
    expect(event).toBeTruthy();
    expect(event.outcome).toBe('earned');
    expect(await lotsFor(jobId, payer)).toHaveLength(1);
  });

  test('hire preview uses real fees and omits offline', async () => {
    const payer = await mkUser(); const helper = await mkUser('helper');
    const preview = await jobCashback.previewForHire({
      userId: payer, helperId: helper, amountMinor: 10000, currencyCode: 'USD', policy: null,
    });
    expect(preview).toBeTruthy();
    expect(preview.rails.stripe.bonus_minor).toBeGreaterThan(0);
    expect(preview.rails.offline).toBeUndefined();
    const selfPreview = await jobCashback.previewForHire({
      userId: payer, helperId: payer, amountMinor: 10000, currencyCode: 'USD', policy: null,
    });
    expect(selfPreview).toBeNull();
  });

  test('HIGH8 sweep restores tender when earn lots are gone; preview excludes bonus', async () => {
    const payer = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ clientId: payer, helperId: helper, completedDaysAgo: 4 });
    const paymentId = await mkStripePayment(jobId, payer, helper);
    // Seed tender from an unrelated earn, spent on this job.
    await cashback.earn({
      userId: payer, currencyCode: 'USD', eligibleBaseMinor: 10000,
      commissionMinor: 2000, vertical: 'jobs', referenceType: 'test_seed',
      referenceId: `${tag}-seed-${jobId}`, idempotencyKey: `${tag}-seed-earn-${jobId}`,
    });
    await cashback.spendBonus({
      userId: payer, currencyCode: 'USD', amountMinor: 200,
      referenceType: 'job', referenceId: String(jobId),
      idempotencyKey: `${tag}-spend-sweep-${jobId}`,
    });
    await pool.query('UPDATE jobs SET bonus_paid_minor = 200 WHERE id = $1', [jobId]);
    // Full refund recorded on the payment; no earn lot exists for
    // this job, so only the allocation scan can find the restore.
    await pool.query(
      `UPDATE payments SET refunded_amount = 100.00, status = 'refunded', updated_at = NOW()
        WHERE id = $1`, [paymentId]);
    await jobCashback.sweepJobCashback({ limit: 1000 });
    const alloc = (await pool.query(
      `SELECT * FROM credit_bonus_spend_allocations
        WHERE reference_type='job' AND reference_id=$1`, [String(jobId)])).rows[0];
    expect(Number(alloc.restored_minor)).toBe(200);
    // Preview with a bonus portion applied earns on the remainder.
    const withBonus = await jobCashback.previewForHire({
      userId: payer, helperId: helper, amountMinor: 10000, currencyCode: 'USD',
      policy: null, bonusPaidMinor: 10000,
    });
    expect(withBonus).toBeNull();
  });

});
