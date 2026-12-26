'use strict';
// Food + retail cashback DB suite (slice C, D-2227..D-2231). Runs
// against the migrated disposable credit_statement_test database,
// same contract as jobCashback.db.test.js.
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
// The shared disposable DB accumulates issuance across suites; the
// boost funding seeds must not trip the production issuance cap.
process.env.OXSTEED_CREDIT_MAX_TOTAL_ISSUANCE_CENTS = '999999999';
if (valid) { process.env.DATABASE_URL = TEST_URL; }

describeDb('food and retail cashback wiring', () => {
  jest.setTimeout(60000);
  let pool; let cashback; let foodCashback; let retailCashback; let credit;
  const tag = `frc${Date.now()}`;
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
  const mkBusiness = async (ownerId) => {
    const { rows } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1,$2) RETURNING id',
      [ownerId, `${tag} biz ${seq}`]);
    return rows[0].id;
  };
  const mkRestaurant = async (businessId, ownerId) => {
    const { rows } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name)
       VALUES ($1,$2,$3) RETURNING id`,
      [businessId, ownerId, `${tag} grill`]);
    return rows[0].id;
  };
  const mkFoodOrder = async ({
    customerId, businessId, restaurantId, mode = 'card', platformFeeCents = 0,
    paymentStatus = 'paid', status = 'completed', completedDaysAgo = 0,
    subtotal = 10000, discount = 0, total = 11000,
  }) => {
    const { rows } = await pool.query(
      `INSERT INTO food_orders
         (restaurant_id, business_id, customer_id, status, payment_status,
          subtotal_cents, discount_cents, total_cents, currency_code,
          platform_fee_cents, metadata, completed_at, queue_number)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'USD',$9,$10::jsonb,
               NOW() - make_interval(days => $11), $12)
       RETURNING id`,
      [restaurantId, businessId, customerId, status, paymentStatus,
        subtotal, discount, total, platformFeeCents,
        JSON.stringify({ restaurantPaymentMode: mode, paymentMode: mode }),
        completedDaysAgo, 7000 + seq]);
    return rows[0].id;
  };
  const mkBoost = async (businessId, ownerId, rateBps = 500) => {
    await credit.loadCustomerCredit({
      customerId: ownerId, amountCents: 50000, currencyCode: 'USD',
      idempotencyKey: `${tag}-seed-${businessId}-${seq}`, actorUserId: adminId,
      reason: 'Test seed', referenceType: 'test_seed', referenceId: tag,
    });
    return cashback.createBoost({
      businessId, ownerUserId: ownerId, rateBps, currencyCode: 'USD',
      budgetMinor: 10000, idempotencyKey: `${tag}-boost-${businessId}-${seq}`,
    });
  };
  const lotsFor = async (refType, refId, userId) => (await pool.query(
    `SELECT * FROM credit_bonus_lots WHERE reference_type=$1 AND reference_id=$2 AND user_id=$3
      ORDER BY created_at`, [refType, String(refId), userId])).rows;
  const eventFor = async (key) => (await pool.query(
    'SELECT * FROM credit_bonus_earn_events WHERE idempotency_key=$1', [key])).rows[0];

  const mkRetailOrder = async ({
    buyerId, sellerBusinessIds = [], platformFeeCents = 0, status = 'paid',
    subtotal = 10000, discount = 0, total = 11000,
  }) => {
    const { rows } = await pool.query(
      `INSERT INTO marketplace_orders
         (customer_id, total_cents, subtotal_cents, discount_cents, status,
          platform_fee_cents, currency_code, completed_at)
       VALUES ($1,$2,$3,$4,$5,$6,'USD',NOW()) RETURNING id`,
      [buyerId, total, subtotal, discount, status, platformFeeCents]);
    const orderId = rows[0].id;
    for (const sellerId of sellerBusinessIds) {
      const product = await pool.query(
        `INSERT INTO marketplace_products (name, price_cents, source_business_id)
         VALUES ($1,5000,$2) RETURNING id`,
        [`${tag} product`, sellerId]);
      await pool.query(
        `INSERT INTO marketplace_order_items
           (order_id, product_id, quantity, unit_price_cents, total_price_cents)
         VALUES ($1,$2,1,5000,5000)`, [orderId, product.rows[0].id]);
    }
    await pool.query(
      `INSERT INTO marketplace_transactions
         (order_id, payment_intent_id, amount_cents, currency, status, completed_at)
       VALUES ($1,$2,$3,'usd','succeeded',NOW())`,
      [orderId, `pi_${tag}_${orderId}`, total]);
    return orderId;
  };

  beforeAll(async () => {
    pool = require('../db');
    cashback = require('../services/creditCashbackService');
    foodCashback = require('../services/foodCashbackService');
    retailCashback = require('../services/retailCashbackService');
    credit = require('../services/oxsteedCreditService');
    adminId = await mkUser('admin');
    process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID = adminId;
    await pool.query(
      `INSERT INTO feature_flags (key, is_enabled) VALUES ('oxsteed_credit_enabled', TRUE)
       ON CONFLICT (key) DO UPDATE SET is_enabled=TRUE`).catch(async () => {
      await pool.query(`UPDATE feature_flags SET is_enabled=TRUE WHERE key='oxsteed_credit_enabled'`);
    });
    await cashback.setConfig({ key: 'enabled', value: true, actorUserId: null });
    await cashback.setConfig({ key: 'vest_delay_days_food', value: 1, actorUserId: null });
    await cashback.setConfig({ key: 'vest_delay_days_retail', value: 14, actorUserId: null });
  });

  test('food zero commission earns merchant boost only, recorded honestly', async () => {
    const payer = await mkUser(); const owner = await mkUser();
    const businessId = await mkBusiness(owner);
    const restaurantId = await mkRestaurant(businessId, owner);
    await mkBoost(businessId, owner);
    const orderId = await mkFoodOrder({
      customerId: payer, businessId, restaurantId, mode: 'pay_now', platformFeeCents: 0,
    });
    const result = await foodCashback.earnForFoodOrder(orderId, { notify: false });
    expect(result.earned).toBe(true);
    expect(result.bonusMinor).toBe(0);
    expect(result.platformReason).toBe('no_platform_commission');
    // 5% merchant boost on the 10000 base.
    expect(result.merchantMinor).toBe(500);
    const lots = await lotsFor('food_order', orderId, payer);
    expect(lots).toHaveLength(1);
    expect(lots[0].source).toBe('merchant_boost');
    expect(lots[0].status).toBe('pending');
    const event = await eventFor(`cashback:food_order:${orderId}`);
    expect(event.outcome).toBe('earned');
    expect(Number(event.commission_minor)).toBe(0);
    const receipt = await foodCashback.receiptForFoodOrder(orderId, payer);
    expect(receipt.pending_minor).toBe(500);
    expect(await foodCashback.receiptForFoodOrder(orderId, owner)).toBeNull();
  });

  test('food card fee commission earns platform bonus capped at a third of the fee', async () => {
    const payer = await mkUser(); const owner = await mkUser();
    const businessId = await mkBusiness(owner);
    const restaurantId = await mkRestaurant(businessId, owner);
    const orderId = await mkFoodOrder({
      customerId: payer, businessId, restaurantId, mode: 'card', platformFeeCents: 1500,
    });
    const result = await foodCashback.earnForFoodOrder(orderId, { notify: false });
    expect(result.earned).toBe(true);
    // min(5% of 10000, floor(1500/3)) = 499.
    expect(result.bonusMinor).toBe(499);
    const replay = await foodCashback.earnForFoodOrder(orderId, { notify: false });
    expect(replay.replay).toBe(true);
    expect(await lotsFor('food_order', orderId, payer)).toHaveLength(1);
  });

  test('food cash mode, guest, and related party earn zero or skip', async () => {
    const payer = await mkUser(); const owner = await mkUser();
    const businessId = await mkBusiness(owner);
    const restaurantId = await mkRestaurant(businessId, owner);
    await mkBoost(businessId, owner);

    const cashId = await mkFoodOrder({
      customerId: payer, businessId, restaurantId, mode: 'pay_at_restaurant', platformFeeCents: 0,
    });
    const cash = await foodCashback.earnForFoodOrder(cashId, { notify: false });
    expect(cash.earned).toBe(false);
    expect(cash.reason).toBe('cash_paid');
    expect(await lotsFor('food_order', cashId, payer)).toHaveLength(0);

    const guestId = await mkFoodOrder({
      customerId: null, businessId, restaurantId, mode: 'card', platformFeeCents: 1500,
    });
    expect((await foodCashback.earnForFoodOrder(guestId, { notify: false })).skipped)
      .toBe('guest_order');
    expect(await eventFor(`cashback:food_order:${guestId}`)).toBeUndefined();

    const ownId = await mkFoodOrder({
      customerId: owner, businessId, restaurantId, mode: 'card', platformFeeCents: 1500,
    });
    const own = await foodCashback.earnForFoodOrder(ownId, { notify: false });
    expect(own.earned).toBe(false);
    expect(own.reason).toBe('related_party');
  });

  test('food refund clawback is cumulative and restores spent bonus tender', async () => {
    const payer = await mkUser(); const owner = await mkUser();
    const businessId = await mkBusiness(owner);
    const restaurantId = await mkRestaurant(businessId, owner);
    // Completed 2 days ago: the 1-day vest already passed.
    const orderId = await mkFoodOrder({
      customerId: payer, businessId, restaurantId, mode: 'card',
      platformFeeCents: 1500, completedDaysAgo: 2,
    });
    // Prior vested bonus is the tender spent on this order (slice D
    // shape): tender is spent at purchase, earn lands at completion.
    await cashback.earn({
      userId: payer, currencyCode: 'USD', eligibleBaseMinor: 10000,
      commissionMinor: 2000, vertical: 'food', referenceType: 'test_seed',
      referenceId: `${tag}-seed-${orderId}`, idempotencyKey: `${tag}-seed-earn-${orderId}`,
    });
    const earned = await foodCashback.earnForFoodOrder(orderId, { notify: false });
    expect(earned.bonusMinor).toBe(499);
    expect(earned.lot.status).toBe('vested');
    await cashback.spendBonus({
      userId: payer, currencyCode: 'USD', amountMinor: 100,
      referenceType: 'food_order', referenceId: String(orderId),
      idempotencyKey: `${tag}-spend-${orderId}`,
    });
    // Half refund via the shared counter.
    await pool.query(
      `UPDATE food_orders SET payment_status='partially_refunded',
         metadata = metadata || '{"refunded_cents":5500}'::jsonb WHERE id=$1`, [orderId]);
    const half = await foodCashback.reconcileFoodRefund(orderId);
    expect(half.fractionBps).toBe(5000);
    expect(half.restored.restoredMinor).toBe(50);
    let lots = await lotsFor('food_order', orderId, payer);
    // 499 - 249 clawed at the half fraction (floor(499/2)).
    expect(Number(lots[0].remaining_minor)).toBe(250);
    // Full refund moves only the difference.
    await pool.query(
      `UPDATE food_orders SET payment_status='refunded', status='refunded',
         metadata = metadata || '{"refunded_cents":11000}'::jsonb WHERE id=$1`, [orderId]);
    const full = await foodCashback.reconcileFoodRefund(orderId);
    expect(full.fractionBps).toBe(10000);
    expect(full.restored.restoredMinor).toBe(50);
    lots = await lotsFor('food_order', orderId, payer);
    expect(Number(lots[0].remaining_minor)).toBe(0);
    const replay = await foodCashback.reconcileFoodRefund(orderId);
    expect(replay.adjusted.clawedMinor).toBe(0);
  });

  test('food oxsteed_credit completion payout-boosts the restaurant owner', async () => {
    const payer = await mkUser(); const owner = await mkUser();
    const businessId = await mkBusiness(owner);
    const restaurantId = await mkRestaurant(businessId, owner);
    const orderId = await mkFoodOrder({
      customerId: payer, businessId, restaurantId, mode: 'oxsteed_credit', platformFeeCents: 0,
    });
    const result = await foodCashback.earnForFoodOrder(orderId, { notify: false });
    expect(result.bonusMinor).toBe(0);
    // 2% of the 11000 Credit-settled total.
    expect(result.boost.boosted).toBe(true);
    expect(result.boost.bonusMinor).toBe(220);
    const ownerLots = await lotsFor('food_order', orderId, owner);
    expect(ownerLots).toHaveLength(1);
    expect(ownerLots[0].source).toBe('payout_boost');
  });

  test('retail paid order earns zero platform plus single-seller merchant boost', async () => {
    const buyer = await mkUser(); const owner = await mkUser();
    const businessId = await mkBusiness(owner);
    await mkBoost(businessId, owner);
    const orderId = await mkRetailOrder({ buyerId: buyer, sellerBusinessIds: [businessId, businessId] });
    const result = await retailCashback.earnForRetailOrder(orderId, { notify: false });
    expect(result.earned).toBe(true);
    expect(result.bonusMinor).toBe(0);
    expect(result.platformReason).toBe('no_platform_commission');
    expect(result.merchantMinor).toBe(500);
    const lots = await lotsFor('marketplace_order', orderId, buyer);
    expect(lots).toHaveLength(1);
    expect(lots[0].status).toBe('pending');
    // Vest is the 14-day return window, not immediate.
    expect(new Date(lots[0].vest_at).getTime()).toBeGreaterThan(Date.now() + 13 * 86400000);
    const receipt = await retailCashback.receiptForRetailOrder(orderId, buyer);
    expect(receipt.pending_minor).toBe(500);
  });

  test('retail multi-seller gets no boost and related seller zeroes the order', async () => {
    const buyer = await mkUser(); const ownerA = await mkUser(); const ownerB = await mkUser();
    const bizA = await mkBusiness(ownerA);
    const bizB = await mkBusiness(ownerB);
    await mkBoost(bizA, ownerA);
    const multiId = await mkRetailOrder({ buyerId: buyer, sellerBusinessIds: [bizA, bizB] });
    const multi = await retailCashback.earnForRetailOrder(multiId, { notify: false });
    expect(multi.earned).toBe(false);
    expect(multi.reason).toBe('no_platform_commission');
    expect(await lotsFor('marketplace_order', multiId, buyer)).toHaveLength(0);

    const ownId = await mkRetailOrder({ buyerId: ownerA, sellerBusinessIds: [bizA] });
    const own = await retailCashback.earnForRetailOrder(ownId, { notify: false });
    expect(own.earned).toBe(false);
    expect(own.reason).toBe('related_party');
  });

  test('retail refund clawback follows the cumulative refunded fraction', async () => {
    const buyer = await mkUser(); const owner = await mkUser();
    const businessId = await mkBusiness(owner);
    await mkBoost(businessId, owner);
    const orderId = await mkRetailOrder({ buyerId: buyer, sellerBusinessIds: [businessId] });
    await retailCashback.earnForRetailOrder(orderId, { notify: false });
    await pool.query(
      `UPDATE marketplace_transactions SET refunded_amount_cents=5500 WHERE order_id=$1`, [orderId]);
    const half = await retailCashback.reconcileRetailRefund(orderId);
    expect(half.fractionBps).toBe(5000);
    let lots = await lotsFor('marketplace_order', orderId, buyer);
    expect(Number(lots[0].remaining_minor)).toBe(250);
    await pool.query(
      `UPDATE marketplace_transactions SET refunded_amount_cents=11000, status='refunded'
        WHERE order_id=$1`, [orderId]);
    await pool.query(
      `UPDATE marketplace_orders SET status='refunded' WHERE id=$1`, [orderId]);
    const full = await retailCashback.reconcileRetailRefund(orderId);
    expect(full.fractionBps).toBe(10000);
    lots = await lotsFor('marketplace_order', orderId, buyer);
    expect(Number(lots[0].remaining_minor)).toBe(0);
    expect(lots[0].status).toBe('cancelled');
  });

  test('previews are real: food card fee estimate, retail merchant boost, cash hides', async () => {
    const payer = await mkUser(); const owner = await mkUser();
    const businessId = await mkBusiness(owner);
    await mkBoost(businessId, owner);
    // Agreed launch number (D-2487): food commission is 0 in the
    // registry by default. Simulate an approved registry draft at
    // 1500 bps to prove the preview reads the registry truth, not a
    // deleted env var.
    const registry = require('../pricing/pricingRegistry');
    expect(registry.currentRule('food', { currency: 'USD' }).rateBps).toBe(0);
    registry.setActiveRules(registry.SEED_RULES.map((r) => (
      r.channel === 'food' ? { ...r, rateBps: 1500 } : r
    )));
    try {
      const cardPreview = await foodCashback.previewForQuote({
        userId: payer, businessId, mode: 'card',
        subtotalCents: 10000, discountCents: 0, totalCents: 11000, currencyCode: 'USD',
      });
      // Commission estimate floor(11000*1500/10000)=1650, platform
      // bonus min(500, 549)=500, plus 500 merchant boost.
      expect(cardPreview.platform_bonus_minor).toBe(500);
      expect(cardPreview.merchant_bonus_minor).toBe(500);
      expect(cardPreview.bonus_minor).toBe(1000);
      const cashPreview = await foodCashback.previewForQuote({
        userId: payer, businessId, mode: 'pay_at_restaurant',
        subtotalCents: 10000, discountCents: 0, totalCents: 11000, currencyCode: 'USD',
      });
      expect(cashPreview).toBeNull();
      const guestPreview = await foodCashback.previewForQuote({
        userId: null, businessId, mode: 'card',
        subtotalCents: 10000, discountCents: 0, totalCents: 11000, currencyCode: 'USD',
      });
      expect(guestPreview).toBeNull();
    } finally {
      registry.setActiveRules(registry.SEED_RULES);
    }
    const retailPreview = await retailCashback.previewForCheckout({
      userId: payer, sellerBusinessIds: [businessId],
      subtotalCents: 10000, discountCents: 0, currencyCode: 'USD',
    });
    expect(retailPreview.platform_bonus_minor).toBe(0);
    expect(retailPreview.merchant_bonus_minor).toBe(500);
    const multiPreview = await retailCashback.previewForCheckout({
      userId: payer, sellerBusinessIds: [businessId, businessId + 999999],
      subtotalCents: 10000, discountCents: 0, currencyCode: 'USD',
    });
    expect(multiPreview).toBeNull();
  });

  test('HIGH5 cancelled prep-fee order restores only the refunded fraction in the sweep', async () => {
    const payer = await mkUser(); const owner = await mkUser();
    const businessId = await mkBusiness(owner);
    const restaurantId = await mkRestaurant(businessId, owner);
    const orderId = await mkFoodOrder({
      customerId: payer, businessId, restaurantId, mode: 'card',
      platformFeeCents: 0, paymentStatus: 'refunded', status: 'cancelled',
    });
    await cashback.earn({
      userId: payer, currencyCode: 'USD', eligibleBaseMinor: 10000,
      commissionMinor: 2000, vertical: 'food', referenceType: 'test_seed',
      referenceId: `${tag}-seed-cancel-${orderId}`,
      idempotencyKey: `${tag}-seed-earn-cancel-${orderId}`,
    });
    await cashback.spendBonus({
      userId: payer, currencyCode: 'USD', amountMinor: 500,
      referenceType: 'food_order', referenceId: String(orderId),
      idempotencyKey: `${tag}-spend-cancel-${orderId}`,
    });
    // Prep-fee cancel: 8800 of 11000 refunded (80%), fee kept.
    await pool.query(
      `UPDATE food_orders SET bonus_paid_minor=500,
         metadata = metadata || '{"refunded_cents":8800,"admin_refunded_cents":8800}'::jsonb
        WHERE id=$1`, [orderId]);
    await foodCashback.sweepFoodCashback({ limit: 1000 });
    const alloc = (await pool.query(
      `SELECT * FROM credit_bonus_spend_allocations
        WHERE reference_type='food_order' AND reference_id=$1`, [String(orderId)])).rows[0];
    // 80% of the 500 tender returns; the prep-fee share stays spent.
    expect(Number(alloc.restored_minor)).toBe(400);
    const bal = await cashback.bonusBalance(pool, payer, 'USD');
    expect(bal.spendableMinor).toBe(400);
  });

  test('HIGH8 sweep restores tender with no live earn lots; external refund stamps counter', async () => {
    const payer = await mkUser(); const owner = await mkUser();
    const businessId = await mkBusiness(owner);
    const restaurantId = await mkRestaurant(businessId, owner);
    const orderId = await mkFoodOrder({
      customerId: payer, businessId, restaurantId, mode: 'card',
      platformFeeCents: 0, completedDaysAgo: 2,
    });
    // Earn is zero (no commission, no boost): no earn lots exist.
    const earned = await foodCashback.earnForFoodOrder(orderId, { notify: false });
    expect(earned.totalMinor).toBe(0);
    await cashback.earn({
      userId: payer, currencyCode: 'USD', eligibleBaseMinor: 10000,
      commissionMinor: 2000, vertical: 'food', referenceType: 'test_seed',
      referenceId: `${tag}-seed-ext-${orderId}`,
      idempotencyKey: `${tag}-seed-earn-ext-${orderId}`,
    });
    await cashback.spendBonus({
      userId: payer, currencyCode: 'USD', amountMinor: 500,
      referenceType: 'food_order', referenceId: String(orderId),
      idempotencyKey: `${tag}-spend-ext-${orderId}`,
    });
    await pool.query(
      `UPDATE food_orders SET bonus_paid_minor=500, stripe_payment_intent_id=$2 WHERE id=$1`,
      [orderId, `pi_${tag}_ext_${orderId}`]);
    // External dashboard refund: charge carried 10500 cash, half back.
    const applied = await foodCashback.applyExternalStripeFoodRefund({
      paymentIntentId: `pi_${tag}_ext_${orderId}`,
      chargeAmountMinor: 10500, amountRefundedMinor: 5250, currencyCode: 'usd',
    });
    expect(applied.cumulativeRefundedCents).toBe(5500);
    expect(applied.reconciled.restored.restoredMinor).toBe(250);
    const order = (await pool.query('SELECT * FROM food_orders WHERE id=$1', [orderId])).rows[0];
    expect(order.metadata.refunded_cents).toBe(5500);
    expect(order.payment_status).toBe('partially_refunded');
    // Replay is a no-op; the sweep then finds nothing more to do
    // for the already-restored half but still scans the allocation.
    const replay = await foodCashback.applyExternalStripeFoodRefund({
      paymentIntentId: `pi_${tag}_ext_${orderId}`,
      chargeAmountMinor: 10500, amountRefundedMinor: 5250, currencyCode: 'usd',
    });
    expect(replay.cumulativeRefundedCents).toBe(5500);
    expect(replay.reconciled.restored.cumulativeRestoredMinor).toBe(250);
    // Full external refund restores the rest even though no earn
    // lot ever existed for this order (HIGH8 allocation scan).
    await pool.query(
      `UPDATE food_orders SET metadata = metadata || '{"refunded_cents":11000}'::jsonb,
         payment_status='refunded', updated_at=NOW() WHERE id=$1`, [orderId]);
    await foodCashback.sweepFoodCashback({ limit: 1000 });
    const alloc = (await pool.query(
      `SELECT * FROM credit_bonus_spend_allocations
        WHERE reference_type='food_order' AND reference_id=$1`, [String(orderId)])).rows[0];
    expect(Number(alloc.restored_minor)).toBe(500);
  });

  test('HIGH7 top-up reversal before transfer is recorded and applied on ensure', async () => {
    const payer = await mkUser(); const owner = await mkUser();
    const businessId = await mkBusiness(owner);
    const restaurantId = await mkRestaurant(businessId, owner);
    const orderId = await mkFoodOrder({
      customerId: payer, businessId, restaurantId, mode: 'card',
      platformFeeCents: 0, paymentStatus: 'partially_refunded', status: 'completed',
    });
    await pool.query(
      `UPDATE food_orders SET bonus_paid_minor=500,
         metadata = metadata || '{"refunded_cents":5500,"stripeCheckout":{"connectedAccountId":"acct_test_topup"}}'::jsonb
        WHERE id=$1`, [orderId]);
    // Refund reversal arrives before any top-up transfer exists.
    const deferred = await foodCashback.reverseFoodBonusTopUp(orderId, 5000);
    expect(deferred.deferred).toBe(true);
    expect(deferred.targetMinor).toBe(250);
    const reversals = [];
    const stripeClient = {
      transfers: {
        create: async () => ({ id: `tr_${tag}_${orderId}` }),
        createReversal: async (transferId, params) => {
          reversals.push({ transferId, amount: params.amount });
          return { id: `trr_${tag}_${reversals.length}` };
        },
      },
    };
    const ensured = await foodCashback.ensureFoodStripeTopUp(orderId, { stripeClient });
    expect(ensured.transferId).toBe(`tr_${tag}_${orderId}`);
    // The recorded 250 target reversed immediately after top-up.
    expect(reversals).toEqual([{ transferId: `tr_${tag}_${orderId}`, amount: 250 }]);
    let order = (await pool.query('SELECT * FROM food_orders WHERE id=$1', [orderId])).rows[0];
    expect(order.metadata.bonusTopupReversedMinor).toBe(250);
    // Concurrent reversals at different fractions never exceed the
    // bonus: 75% and 100% race, total reversed lands at 500.
    await Promise.all([
      foodCashback.reverseFoodBonusTopUp(orderId, 7500, { stripeClient }),
      foodCashback.reverseFoodBonusTopUp(orderId, 10000, { stripeClient }),
    ]);
    expect(reversals.reduce((sum, r) => sum + r.amount, 0)).toBe(500);
    order = (await pool.query('SELECT * FROM food_orders WHERE id=$1', [orderId])).rows[0];
    expect(order.metadata.bonusTopupReversedMinor).toBe(500);
    // Fully refunded orders are never topped up.
    const order2 = await mkFoodOrder({
      customerId: payer, businessId, restaurantId, mode: 'card',
      platformFeeCents: 0, paymentStatus: 'refunded', status: 'refunded',
    });
    await pool.query(
      `UPDATE food_orders SET bonus_paid_minor=500,
         metadata = metadata || '{"refunded_cents":11000}'::jsonb WHERE id=$1`, [order2]);
    const skipped = await foodCashback.ensureFoodStripeTopUp(order2, { stripeClient });
    expect(skipped.skipped).toBe('fully_refunded');
  });

  test('external retail refund stamps transaction and claws boost; preview excludes bonus', async () => {
    const buyer = await mkUser(); const owner = await mkUser();
    const businessId = await mkBusiness(owner);
    await mkBoost(businessId, owner);
    const orderId = await mkRetailOrder({ buyerId: buyer, sellerBusinessIds: [businessId] });
    await retailCashback.earnForRetailOrder(orderId, { notify: false });
    const applied = await retailCashback.applyExternalStripeRetailRefund({
      paymentIntentId: `pi_${tag}_${orderId}`,
      amountRefundedMinor: 5500, currencyCode: 'usd',
    });
    expect(applied.cumulativeRefundedMinor).toBe(5500);
    expect(applied.reconciled.fractionBps).toBe(5000);
    let lots = await lotsFor('marketplace_order', orderId, buyer);
    expect(Number(lots[0].remaining_minor)).toBe(250);
    const replay = await retailCashback.applyExternalStripeRetailRefund({
      paymentIntentId: `pi_${tag}_${orderId}`,
      amountRefundedMinor: 5500, currencyCode: 'usd',
    });
    expect(replay.reconciled.adjusted.clawedMinor).toBe(0);
    lots = await lotsFor('marketplace_order', orderId, buyer);
    expect(Number(lots[0].remaining_minor)).toBe(250);
    // Preview base excludes the bonus portion that will be applied.
    const preview = await retailCashback.previewForCheckout({
      userId: buyer, sellerBusinessIds: [businessId],
      subtotalCents: 10000, discountCents: 0, currencyCode: 'USD',
      bonusPaidMinor: 4000,
    });
    expect(preview.merchant_bonus_minor).toBe(300);
    const foodPreview = await foodCashback.previewForQuote({
      userId: buyer, businessId, mode: 'card',
      subtotalCents: 10000, discountCents: 0, totalCents: 11000,
      currencyCode: 'USD', bonusPaidMinor: 4000,
    });
    expect(foodPreview.merchant_bonus_minor).toBe(300);
  });

});
