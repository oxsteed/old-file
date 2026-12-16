'use strict';
// PR #1042 fix round 2, slice B DB regressions: concurrent
// restore-vs-replay with a bound re-hire, replay re-cap,
// restore-lot claw cap after partial claw + expiry, velocity
// cap race, cancelled-food sweep strand cases. Same disposable
// credit_statement_test contract as the other cashback DB suites.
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
process.env.OXSTEED_CREDIT_MAX_TOTAL_ISSUANCE_CENTS = '999999999';
if (valid) { process.env.DATABASE_URL = TEST_URL; }

describeDb('credit wiring fix round 2 slice B', () => {
  jest.setTimeout(60000);
  let pool; let cashback; let foodCashback;
  const tag = `fx2b${Date.now()}`;
  let seq = 0;

  const mkUser = async () => {
    seq += 1;
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x',$2,'Test','customer') RETURNING id`,
      [`${tag}-${seq}@example.invalid`, `U${seq}`]);
    return rows[0].id;
  };
  const mkJob = async (clientId, helperId) => {
    const { rows } = await pool.query(
      `INSERT INTO jobs (client_id, assigned_helper_id, status, transaction_mode, metadata,
          title, description, payment_rail, settlement_currency, currency_code,
          job_value_cents, final_price_cents, platform_fee_cents)
       VALUES ($1,$2,'published','direct','{}'::jsonb,'Job','Desc','stripe','USD','USD',
          10000,10000,1500) RETURNING id`,
      [clientId, helperId]);
    return rows[0].id;
  };
  const earnBonus = async (userId, bonusTarget, ref) => {
    // 5% headline: base = bonus * 20, commission large enough
    // that the commission cap never binds.
    const outcome = await cashback.earn({
      userId, currencyCode: 'USD',
      eligibleBaseMinor: bonusTarget * 20, commissionMinor: bonusTarget * 10,
      vertical: 'jobs', referenceType: 'job', referenceId: ref,
      idempotencyKey: `${tag}-earn-${ref}`,
    });
    expect(outcome.bonusMinor).toBe(bonusTarget);
    return outcome;
  };
  const spendable = async (userId) => (await cashback.bonusBalance(pool, userId, 'USD')).spendableMinor;

  beforeAll(async () => {
    pool = require('../db');
    cashback = require('../services/creditCashbackService');
    foodCashback = require('../services/foodCashbackService');
    await cashback.setConfig({ key: 'enabled', value: true, actorUserId: null });
  });
  afterAll(async () => {
    await cashback.setConfig({ key: 'velocity_daily_cap_minor', value: null, actorUserId: null })
      .catch(() => null);
    await cashback.setConfig({ key: 'enabled', value: true, actorUserId: null }).catch(() => null);
  });

  test('re-hire replay re-caps, stale hire_failed restore skips, cancel restore executes', async () => {
    const client = await mkUser();
    const helper = await mkUser();
    const jobId = await mkJob(client, helper);
    await earnBonus(client, 1000, `${tag}-rehire-earn`);
    const spent = await cashback.spendBonus({
      userId: client, currencyCode: 'USD', amountMinor: 800,
      referenceType: 'job', referenceId: String(jobId),
      idempotencyKey: `bonus-tender:job:${jobId}`,
    });
    expect(spent.spentMinor).toBe(800);
    expect(await spendable(client)).toBe(200);

    // Re-hire at a lower bid binds only 300; the 500 excess is
    // restored in the replay transaction, not stranded.
    const replay = await cashback.spendBonus({
      userId: client, currencyCode: 'USD', amountMinor: 300,
      referenceType: 'job', referenceId: String(jobId),
      idempotencyKey: `bonus-tender:job:${jobId}`,
    });
    expect(replay.spentMinor).toBe(300);
    expect(replay.excessRestoredMinor).toBe(500);
    expect(await spendable(client)).toBe(700);

    // The failed first hire's restore lands after the re-hire
    // bound 300 on the job: it must not hand the bonus back.
    await pool.query(
      `UPDATE jobs SET status='accepted', bonus_paid_minor=300 WHERE id=$1`, [jobId]);
    const stale = await cashback.restoreSpentBonus({
      userId: client, currencyCode: 'USD', fractionBps: 10000,
      referenceType: 'job', referenceId: String(jobId), reason: 'hire_failed',
      idempotencyKey: `restore:job:${jobId}:10000:hire_failed`,
    });
    expect(stale).toMatchObject({ restoredMinor: 0, skipped: true });
    expect(await spendable(client)).toBe(700);

    // Once the job is cancelled the same restore key executes
    // and returns only the live capped share.
    await pool.query(`UPDATE jobs SET status='cancelled' WHERE id=$1`, [jobId]);
    const restored = await cashback.restoreSpentBonus({
      userId: client, currencyCode: 'USD', fractionBps: 10000,
      referenceType: 'job', referenceId: String(jobId), reason: 'hire_failed',
      idempotencyKey: `restore:job:${jobId}:10000:hire_failed`,
    });
    expect(restored.restoredMinor).toBe(300);
    expect(await spendable(client)).toBe(1000);
  });

  test('concurrent replay and hire_failed restore cannot double-spend a bound tender', async () => {
    const client = await mkUser();
    const helper = await mkUser();
    const jobId = await mkJob(client, helper);
    await earnBonus(client, 1000, `${tag}-conc-earn`);
    await cashback.spendBonus({
      userId: client, currencyCode: 'USD', amountMinor: 800,
      referenceType: 'job', referenceId: String(jobId),
      idempotencyKey: `bonus-tender:job:${jobId}`,
    });
    await pool.query(
      `UPDATE jobs SET status='accepted', bonus_paid_minor=800 WHERE id=$1`, [jobId]);
    const [replay, restore] = await Promise.all([
      cashback.spendBonus({
        userId: client, currencyCode: 'USD', amountMinor: 800,
        referenceType: 'job', referenceId: String(jobId),
        idempotencyKey: `bonus-tender:job:${jobId}`,
      }),
      cashback.restoreSpentBonus({
        userId: client, currencyCode: 'USD', fractionBps: 10000,
        referenceType: 'job', referenceId: String(jobId), reason: 'hire_failed',
        idempotencyKey: `restore:job:${jobId}:10000:hire_failed`,
      }),
    ]);
    expect(replay.spentMinor).toBe(800);
    expect(restore.restoredMinor).toBe(0);
    expect(await spendable(client)).toBe(200);
  });

  test('restore lot inherits the offset claw: partial claw + expiry + full claw caps at lot amount', async () => {
    const buyer = await mkUser();
    const earned = await earnBonus(buyer, 100, `${tag}-claw-earn`);
    await cashback.spendBonus({
      userId: buyer, currencyCode: 'USD', amountMinor: 100,
      referenceType: 'food_order', referenceId: `${tag}-claw-buy`,
      idempotencyKey: `${tag}-claw-spend`,
    });
    // Partial earn-refund claw while spent: 50 offset.
    const partial = await cashback.adjustForRefund({
      referenceType: 'job', referenceId: `${tag}-claw-earn`, refundFractionBps: 5000,
    });
    expect(partial.offsetMinor).toBe(50);
    // Original lot expires; the spend refund restores into a
    // restore lot.
    await pool.query(
      `UPDATE credit_bonus_lots SET status='expired', remaining_minor=0 WHERE id=$1`,
      [earned.lot.id]);
    const restored = await cashback.restoreSpentBonus({
      userId: buyer, currencyCode: 'USD', fractionBps: 10000,
      referenceType: 'food_order', referenceId: `${tag}-claw-buy`,
      idempotencyKey: `${tag}-claw-restore`,
    });
    expect(restored.restoredMinor).toBe(100);
    // Full earn-refund claw takes only the un-clawed difference:
    // 50 already offset + 50 now = 100 total, never 150.
    const full = await cashback.adjustForRefund({
      referenceType: 'job', referenceId: `${tag}-claw-earn`, refundFractionBps: 10000,
    });
    expect(full.clawedMinor).toBe(50);
    expect(full.offsetMinor).toBe(0);
    expect(await spendable(buyer)).toBe(0);
    const replay = await cashback.adjustForRefund({
      referenceType: 'job', referenceId: `${tag}-claw-earn`, refundFractionBps: 10000,
    });
    expect(replay.clawedMinor).toBe(0);
    expect(replay.offsetMinor).toBe(0);
  });

  test('concurrent earns cannot exceed the velocity cap', async () => {
    const user = await mkUser();
    await cashback.setConfig({ key: 'velocity_daily_cap_minor', value: 1000, actorUserId: null });
    try {
      const earn = (ref) => cashback.earn({
        userId: user, currencyCode: 'USD', eligibleBaseMinor: 20000,
        commissionMinor: 10000, vertical: 'jobs',
        referenceType: 'job', referenceId: ref,
        idempotencyKey: `${tag}-vel-${ref}`,
      });
      const [a, b] = await Promise.all([earn(`${tag}-vel-a`), earn(`${tag}-vel-b`)]);
      expect(a.bonusMinor + b.bonusMinor).toBe(1000);
      expect([a.bonusMinor, b.bonusMinor].sort((x, y) => x - y)).toEqual([0, 1000]);
    } finally {
      await cashback.setConfig({ key: 'velocity_daily_cap_minor', value: null, actorUserId: null });
    }
  });

  test('cancelled food sweep restores POS-only, admin-only and failed cancels', async () => {
    const owner = await mkUser();
    const { rows: biz } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1,$2) RETURNING id',
      [owner, `${tag} biz`]);
    const { rows: rest } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name)
       VALUES ($1,$2,$3) RETURNING id`,
      [biz[0].id, owner, `${tag} grill`]);
    const mkCancelled = async ({ paymentStatus, metadata, posRefundCents = 0 }) => {
      const customer = await mkUser();
      seq += 1;
      const { rows } = await pool.query(
        `INSERT INTO food_orders
           (restaurant_id, business_id, customer_id, status, payment_status,
            subtotal_cents, discount_cents, total_cents, currency_code,
            platform_fee_cents, bonus_paid_minor, metadata, queue_number)
         VALUES ($1,$2,$3,'cancelled',$4,10000,0,10000,'USD',0,500,$5::jsonb,$6)
         RETURNING id`,
        [rest[0].id, biz[0].id, customer, paymentStatus,
         JSON.stringify({ restaurantPaymentMode: 'card', ...metadata }), 9000 + seq]);
      const orderId = rows[0].id;
      await earnBonus(customer, 500, `${tag}-food-earn-${orderId}`);
      await cashback.spendBonus({
        userId: customer, currencyCode: 'USD', amountMinor: 500,
        referenceType: 'food_order', referenceId: String(orderId),
        idempotencyKey: `bonus-tender:food_order:${orderId}`,
      });
      if (posRefundCents > 0) {
        await pool.query(
          `INSERT INTO restaurant_pos_payments
             (restaurant_id, food_order_id, payment_type, amount_cents, status)
           VALUES ($1,$2,'refund',$3,'recorded')`,
          [rest[0].id, orderId, posRefundCents]);
      }
      return { customer, orderId };
    };
    const posOnly = await mkCancelled({ paymentStatus: 'paid', metadata: {}, posRefundCents: 5000 });
    const adminOnly = await mkCancelled({
      paymentStatus: 'refunded', metadata: { admin_refunded_cents: 10000 },
    });
    const failed = await mkCancelled({ paymentStatus: 'failed', metadata: {} });

    await foodCashback.sweepFoodCashback({ limit: 1000 });

    const restoredOf = async (orderId) => {
      const { rows } = await pool.query(
        `SELECT COALESCE(SUM(restored_minor),0)::bigint AS restored
           FROM credit_bonus_spend_allocations
          WHERE reference_type='food_order' AND reference_id=$1`, [String(orderId)]);
      return Number(rows[0].restored);
    };
    // POS refund of half the total restores half the tender.
    expect(await restoredOf(posOnly.orderId)).toBe(250);
    // Admin-only full counter restores in full.
    expect(await restoredOf(adminOnly.orderId)).toBe(500);
    // Failed payment never moved money: full restore.
    expect(await restoredOf(failed.orderId)).toBe(500);
    // Attempt stamps recorded for rotation.
    const { rows: stamped } = await pool.query(
      `SELECT metadata->'cashbackSweepAttempts'->>'cancelled' AS attempt
         FROM food_orders WHERE id=$1`, [posOnly.orderId]);
    expect(stamped[0].attempt).toBeTruthy();
  });
});
