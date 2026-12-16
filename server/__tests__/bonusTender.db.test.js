'use strict';
// Bonus tender DB suite (slice D, D-2232..D-2235). Runs against
// the migrated disposable credit_statement_test database, same
// contract as foodRetailCashback.db.test.js.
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

describeDb('bonus tender settlement', () => {
  jest.setTimeout(60000);
  let pool; let cashback; let tender; let foodCashback; let jobCashback;
  const tag = `bt${Date.now()}`;
  let seq = 0;
  let adminId;

  const mkUser = async (role = 'customer') => {
    seq += 1;
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x',$2,'Test',$3) RETURNING id`,
      [`${tag}-${seq}@example.invalid`, `U${seq}`, role]);
    return rows[0].id;
  };

  // Earn and immediately vest a spendable bonus balance.
  const seedBonus = async (userId, bonusMinor = 500) => {
    seq += 1;
    const earned = await cashback.earn({
      userId, currencyCode: 'USD',
      eligibleBaseMinor: bonusMinor * 20, commissionMinor: bonusMinor * 4,
      vertical: 'food', referenceType: 'food_order',
      referenceId: `${tag}-seed-${seq}`,
      idempotencyKey: `${tag}-seed-earn-${seq}`,
      vestAt: new Date(Date.now() - 60000),
    });
    await cashback.vestDue();
    return earned;
  };

  beforeAll(async () => {
    pool = require('../db');
    cashback = require('../services/creditCashbackService');
    tender = require('../services/bonusTenderService');
    foodCashback = require('../services/foodCashbackService');
    jobCashback = require('../services/jobCashbackService');
    adminId = await mkUser('admin');
    process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID = adminId;
    await pool.query(
      `INSERT INTO feature_flags (key, is_enabled) VALUES ('oxsteed_credit_enabled', TRUE)
       ON CONFLICT (key) DO UPDATE SET is_enabled=TRUE`).catch(async () => {
      await pool.query(`UPDATE feature_flags SET is_enabled=TRUE WHERE key='oxsteed_credit_enabled'`);
    });
    await cashback.setConfig({ key: 'enabled', value: true, actorUserId: null });
  });

  test('quote caps by balance and total; opt-out quotes zero', async () => {
    const userId = await mkUser();
    await seedBonus(userId, 500);
    const quote = await tender.quoteBonusTender({
      userId, currencyCode: 'USD', totalMinor: 10000, vertical: 'food', body: {},
    });
    expect(quote.bonusMinor).toBe(500);
    const capped = await tender.quoteBonusTender({
      userId, currencyCode: 'USD', totalMinor: 300, vertical: 'food', body: {},
    });
    expect(capped.bonusMinor).toBe(300);
    const optedOut = await tender.quoteBonusTender({
      userId, currencyCode: 'USD', totalMinor: 10000, vertical: 'food',
      body: { useBonus: false },
    });
    expect(optedOut.bonusMinor).toBe(0);
    const smaller = await tender.quoteBonusTender({
      userId, currencyCode: 'USD', totalMinor: 10000, vertical: 'food',
      body: { bonusAmountMinor: 200 },
    });
    expect(smaller.bonusMinor).toBe(200);
  });

  test('spend then abandon restore returns the full balance', async () => {
    const userId = await mkUser();
    await seedBonus(userId, 500);
    seq += 1;
    const orderRef = `${tag}-abandon-${seq}`;
    const spent = await tender.spendBonusTender({
      userId, currencyCode: 'USD', amountMinor: 400,
      referenceType: 'marketplace_order', referenceId: orderRef,
    });
    expect(spent.spentMinor).toBe(400);
    let bal = await cashback.bonusBalance(pool, userId, 'USD');
    expect(bal.spendableMinor).toBe(100);
    // Idempotent replay binds the first amount.
    const replay = await tender.spendBonusTender({
      userId, currencyCode: 'USD', amountMinor: 400,
      referenceType: 'marketplace_order', referenceId: orderRef,
    });
    expect(replay.spentMinor).toBe(400);
    await tender.restoreBonusTenderFull({
      userId, currencyCode: 'USD',
      referenceType: 'marketplace_order', referenceId: orderRef,
      reason: 'checkout_expired',
    });
    bal = await cashback.bonusBalance(pool, userId, 'USD');
    expect(bal.spendableMinor).toBe(500);
  });

  test('restaurant sub-bank top-up settles full and reverses cumulatively', async () => {
    const owner = await mkUser();
    const biz = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1,$2) RETURNING id',
      [owner, `${tag} biz`]);
    const rest = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name)
       VALUES ($1,$2,$3) RETURNING id`,
      [biz.rows[0].id, owner, `${tag} grill`]);
    const restaurantId = rest.rows[0].id;
    seq += 1;
    const orderRef = `${tag}-topup-${seq}`;
    const { withTransaction } = require('../utils/transaction');
    const subBankBalance = async () => {
      const { rows } = await pool.query(
        `SELECT COALESCE(SUM(balance_cents),0)::bigint AS bal
           FROM oxsteed_credit_accounts
          WHERE account_type='restaurant_sub_bank' AND restaurant_id=$1
            AND currency_code='USD'`, [restaurantId]);
      return Number(rows[0].bal);
    };
    const before = await subBankBalance();
    await withTransaction(pool, async (client) => {
      await tender.topUpCreditAccount(client, {
        accountType: 'restaurant_sub_bank', restaurantId,
        amountMinor: 4000, currencyCode: 'USD',
        idempotencyKey: `bonus-topup:food_order:${orderRef}`,
        referenceType: 'food_order', referenceId: orderRef,
        reason: 'Bonus Credit tender settlement for food order',
      });
    });
    expect(await subBankBalance()).toBe(before + 4000);
    // Half refund reverses half; full refund reverses the rest.
    await withTransaction(pool, async (client) => {
      const r = await tender.reverseCreditTopUpCumulative(client, {
        accountType: 'restaurant_sub_bank', restaurantId,
        bonusMinor: 4000, fractionBps: 5000, currencyCode: 'USD',
        referenceType: 'food_order', referenceId: orderRef,
      });
      expect(r.reversedMinor).toBe(2000);
    });
    expect(await subBankBalance()).toBe(before + 2000);
    await withTransaction(pool, async (client) => {
      const r = await tender.reverseCreditTopUpCumulative(client, {
        accountType: 'restaurant_sub_bank', restaurantId,
        bonusMinor: 4000, fractionBps: 10000, currencyCode: 'USD',
        referenceType: 'food_order', referenceId: orderRef,
      });
      expect(r.reversedMinor).toBe(2000);
    });
    expect(await subBankBalance()).toBe(before);
  });

  test('partner payable top-up settles full and reverses cumulatively', async () => {
    const owner = await mkUser();
    const biz = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1,$2) RETURNING id',
      [owner, `${tag} partner biz`]);
    const partner = await pool.query(
      `INSERT INTO oxsteed_credit_partners
         (restaurant_id, business_id, settlement_currency_code, status, created_by)
       VALUES (NULL, $1, 'USD', 'active', $2) RETURNING id`,
      [biz.rows[0].id, adminId]);
    const partnerId = partner.rows[0].id;
    seq += 1;
    const jobRef = `${tag}-partner-topup-${seq}`;
    const { withTransaction } = require('../utils/transaction');
    const payableBalance = async () => {
      const { rows } = await pool.query(
        `SELECT COALESCE(SUM(balance_cents),0)::bigint AS bal
           FROM oxsteed_credit_accounts
          WHERE account_type='partner_payable' AND partner_id=$1
            AND currency_code='USD'`, [partnerId]);
      return Number(rows[0].bal);
    };
    const before = await payableBalance();
    await withTransaction(pool, async (client) => {
      await tender.topUpCreditAccount(client, {
        accountType: 'partner_payable', partnerId,
        amountMinor: 2500, currencyCode: 'USD',
        idempotencyKey: `bonus-topup:job:${jobRef}`,
        referenceType: 'job', referenceId: jobRef,
        reason: 'Bonus Credit tender settlement for job',
      });
    });
    expect(await payableBalance()).toBe(before + 2500);
    await withTransaction(pool, async (client) => {
      const r = await tender.reverseCreditTopUpCumulative(client, {
        accountType: 'partner_payable', partnerId,
        bonusMinor: 2500, fractionBps: 10000, currencyCode: 'USD',
        referenceType: 'job', referenceId: jobRef,
      });
      expect(r.reversedMinor).toBe(2500);
    });
    expect(await payableBalance()).toBe(before);
  });

  test('full-bonus retail order refunds locally and restores bonus', async () => {
    const buyer = await mkUser();
    await seedBonus(buyer, 500);
    const { rows } = await pool.query(
      `INSERT INTO marketplace_orders
         (customer_id, total_cents, subtotal_cents, discount_cents, status,
          platform_fee_cents, currency_code, completed_at,
          bonus_paid_minor, bonus_spend_reference)
       VALUES ($1,500,500,0,'paid',0,'USD',NOW(),500,'pending')
       RETURNING id`, [buyer]);
    const orderId = rows[0].id;
    await pool.query(
      'UPDATE marketplace_orders SET bonus_spend_reference=$2 WHERE id=$1',
      [orderId, `marketplace_order/${orderId}`]);
    await pool.query(
      `INSERT INTO marketplace_transactions
         (order_id, payment_intent_id, amount_cents, currency, status, completed_at)
       VALUES ($1,$2,0,'usd','succeeded',NOW())`,
      [orderId, `bonus:${orderId}`]);
    await tender.spendBonusTender({
      userId: buyer, currencyCode: 'USD', amountMinor: 500,
      referenceType: 'marketplace_order', referenceId: String(orderId),
    });
    let bal = await cashback.bonusBalance(pool, buyer, 'USD');
    expect(bal.spendableMinor).toBe(0);
    const { processMarketplaceRefund } = require('../services/marketplaceRefundService');
    // Partial refund of a bonus-only order is parked, named.
    await expect(processMarketplaceRefund({
      orderId, requestedAmountCents: 100, reason: 'partial',
      actorUserId: buyer, requestId: `${tag}-partial-${orderId}`,
    })).rejects.toMatchObject({ code: 'bonus_only_partial_refund_unsupported' });
    const result = await processMarketplaceRefund({
      orderId, fullRefund: true, reason: 'cancelled by customer',
      actorUserId: buyer, requestId: `${tag}-full-${orderId}`,
    });
    expect(result.refund.status).toBe('succeeded');
    const { rows: after } = await pool.query(
      'SELECT status FROM marketplace_orders WHERE id=$1', [orderId]);
    expect(after[0].status).toBe('refunded');
    bal = await cashback.bonusBalance(pool, buyer, 'USD');
    expect(bal.spendableMinor).toBe(500);
  });

  test('cancelled job sweep restores tender in full', async () => {
    const client = await mkUser();
    const helper = await mkUser();
    await seedBonus(client, 500);
    const { rows } = await pool.query(
      `INSERT INTO jobs (client_id, assigned_helper_id, status, transaction_mode, metadata,
          title, description, payment_rail, settlement_currency, currency_code,
          job_value_cents, final_price_cents, platform_fee_cents,
          bonus_paid_minor, bonus_spend_reference)
       VALUES ($1,$2,'cancelled','direct','{}'::jsonb,'Job','Desc','stripe','USD','USD',
               10000,10000,1500,400,'pending')
       RETURNING id`, [client, helper]);
    const jobId = rows[0].id;
    await pool.query(
      'UPDATE jobs SET bonus_spend_reference=$2 WHERE id=$1',
      [jobId, `job/${jobId}`]);
    await tender.spendBonusTender({
      userId: client, currencyCode: 'USD', amountMinor: 400,
      referenceType: 'job', referenceId: String(jobId),
    });
    let bal = await cashback.bonusBalance(pool, client, 'USD');
    expect(bal.spendableMinor).toBe(100);
    await jobCashback.sweepJobCashback({ limit: 100 });
    bal = await cashback.bonusBalance(pool, client, 'USD');
    expect(bal.spendableMinor).toBe(500);
  });

  test('food earn base excludes the bonus portion', async () => {
    const payer = await mkUser();
    const owner = await mkUser();
    const biz = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1,$2) RETURNING id',
      [owner, `${tag} earn biz`]);
    const rest = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name)
       VALUES ($1,$2,$3) RETURNING id`,
      [biz.rows[0].id, owner, `${tag} earn grill`]);
    seq += 1;
    const { rows } = await pool.query(
      `INSERT INTO food_orders
         (restaurant_id, business_id, customer_id, status, payment_status,
          subtotal_cents, discount_cents, total_cents, currency_code,
          platform_fee_cents, metadata, completed_at, queue_number,
          bonus_paid_minor, bonus_spend_reference)
       VALUES ($1,$2,$3,'completed','paid',10000,0,11000,'USD',1500,$4::jsonb,
               NOW(),$5,4000,'pending')
       RETURNING id`,
      [rest.rows[0].id, biz.rows[0].id, payer,
        JSON.stringify({ restaurantPaymentMode: 'card', paymentMode: 'card' }),
        8000 + seq]);
    const orderId = rows[0].id;
    const result = await foodCashback.earnForFoodOrder(orderId, { notify: false });
    expect(result.earned).toBe(true);
    // Eligible base 10000 - 4000 bonus = 6000; 5% = 300, under the
    // one-third-of-fee cap (499).
    expect(result.bonusMinor).toBe(300);
  });
});
