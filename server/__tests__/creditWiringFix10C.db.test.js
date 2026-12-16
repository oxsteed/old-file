'use strict';
// Fix10 slice C DB proof: cancelled POS exit end to end on the real
// migrated schema. Total 10000, bonus tender 2000, cash due 8000.
// The merchant refund returns 8000 cash exactly once and the bonus
// allocation restores the full 2000. A stamped partial tender whose
// 4000 cash all returned heals through the cancelled sweep scan to
// the full 2000 restore instead of stranding the never-paid share.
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

describeDb('cancelled POS exit (fix10 C)', () => {
  jest.setTimeout(60000);
  let pool; let cashback; let tender; let foodCashback; let appFlow;
  const tag = `fx10c${Date.now()}`;
  let seq = 0;

  const mkUser = async (role = 'customer') => {
    seq += 1;
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x',$2,'Test',$3) RETURNING id`,
      [`${tag}-${seq}@example.invalid`, `U${seq}`, role]);
    return rows[0].id;
  };
  const seedBonus = async (userId, bonusMinor = 2000) => {
    seq += 1;
    await cashback.earn({
      userId, currencyCode: 'USD',
      eligibleBaseMinor: bonusMinor * 20, commissionMinor: bonusMinor * 4,
      vertical: 'food', referenceType: 'food_order',
      referenceId: `${tag}-seed-${seq}`,
      idempotencyKey: `${tag}-seed-earn-${seq}`,
      vestAt: new Date(Date.now() - 60000),
    });
    await cashback.vestDue();
  };
  const mkOrder = async ({ customerId, ownerId, paymentStatus, metadata = {} }) => {
    seq += 1;
    const biz = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1,$2) RETURNING id',
      [ownerId, `${tag} biz ${seq}`]);
    const rest = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name)
       VALUES ($1,$2,$3) RETURNING id`,
      [biz.rows[0].id, ownerId, `${tag} grill ${seq}`]);
    const { rows } = await pool.query(
      `INSERT INTO food_orders
         (restaurant_id, business_id, customer_id, status, payment_status,
          pos_ticket_state, subtotal_cents, discount_cents, total_cents,
          bonus_paid_minor, currency_code, metadata, queue_number, cancelled_at)
       VALUES ($1,$2,$3,'cancelled',$4,'closed',10000,0,10000,2000,'USD',$5::jsonb,$6,NOW())
       RETURNING id`,
      [rest.rows[0].id, biz.rows[0].id, customerId, paymentStatus,
        JSON.stringify({
          paymentMode: 'pay_at_counter',
          restaurantPaymentMode: 'pay_at_restaurant',
          ...metadata,
        }),
        8000 + seq]);
    return { orderId: rows[0].id, restaurantId: rest.rows[0].id };
  };
  const posRow = async ({ restaurantId, orderId, type, amount, status = 'captured', key }) => {
    await pool.query(
      `INSERT INTO restaurant_pos_payments
         (restaurant_id, food_order_id, payment_type, amount_cents, status,
          metadata, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7)`,
      [restaurantId, orderId, type, amount, status,
        JSON.stringify(type === 'refund' ? { amountBasis: 'cash' } : {}), key]);
  };
  const allocFor = async (orderId) => {
    const { rows } = await pool.query(
      `SELECT COALESCE(SUM(amount_minor),0)::bigint AS amount_minor,
              COALESCE(SUM(restored_minor),0)::bigint AS restored_minor
         FROM credit_bonus_spend_allocations
        WHERE reference_type = 'food_order' AND reference_id = $1`,
      [String(orderId)]);
    return {
      amountMinor: Number(rows[0].amount_minor),
      restoredMinor: Number(rows[0].restored_minor),
    };
  };
  const waitForAlloc = async (orderId, restoredMinor) => {
    for (let i = 0; i < 50; i += 1) {
      const alloc = await allocFor(orderId);
      if (alloc.restoredMinor >= restoredMinor) return alloc;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return allocFor(orderId);
  };

  beforeAll(async () => {
    pool = require('../db');
    cashback = require('../services/creditCashbackService');
    tender = require('../services/bonusTenderService');
    foodCashback = require('../services/foodCashbackService');
    appFlow = require('../controllers/restaurantAppFlowController');
    const adminId = await mkUser('admin');
    process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID = adminId;
    await pool.query(
      `INSERT INTO feature_flags (key, is_enabled) VALUES ('oxsteed_credit_enabled', TRUE)
       ON CONFLICT (key) DO UPDATE SET is_enabled=TRUE`).catch(async () => {
      await pool.query(`UPDATE feature_flags SET is_enabled=TRUE WHERE key='oxsteed_credit_enabled'`);
    });
    await cashback.setConfig({ key: 'enabled', value: true, actorUserId: null });
  });

  test('cancelled fully paid ticket refunds cash once and restores full bonus', async () => {
    const express = require('express');
    const request = require('supertest');
    const { errorHandler } = require('../middleware/errorHandler');
    const ownerId = await mkUser();
    const customerId = await mkUser();
    await seedBonus(customerId, 2000);
    const { orderId, restaurantId } = await mkOrder({
      customerId, ownerId, paymentStatus: 'paid',
    });
    const spent = await tender.spendBonusTender({
      userId: customerId, currencyCode: 'USD', amountMinor: 2000,
      referenceType: 'food_order', referenceId: String(orderId),
    });
    expect(spent.spentMinor).toBe(2000);
    await posRow({
      restaurantId, orderId, type: 'cash', amount: 8000, key: `${tag}-cash-${orderId}`,
    });

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { id: ownerId }; next(); });
    app.post('/api/restaurants/:restaurantId/pos/orders/:orderId/refund', appFlow.refundPosOrder);
    app.use(errorHandler);

    const res = await request(app)
      .post(`/api/restaurants/${restaurantId}/pos/orders/${orderId}/refund`)
      .set('Idempotency-Key', `${tag}-refund-${orderId}`)
      .send({ reason: 'Order cancelled' });
    expect(res.status).toBe(201);
    expect(res.body.payment.amount_cents).toBe(8000);
    expect(res.body.order.payment_status).toBe('refunded');
    expect(res.body.order.metadata.posPaymentSummary.refundAvailableCents).toBe(0);

    const alloc = await waitForAlloc(orderId, 2000);
    expect(alloc).toEqual({ amountMinor: 2000, restoredMinor: 2000 });
    const bal = await cashback.bonusBalance(pool, customerId, 'USD');
    expect(bal.spendableMinor).toBe(2000);

    const replay = await request(app)
      .post(`/api/restaurants/${restaurantId}/pos/orders/${orderId}/refund`)
      .set('Idempotency-Key', `${tag}-refund-${orderId}`)
      .send({ reason: 'Order cancelled' });
    expect(replay.status).toBe(200);
    const second = await request(app)
      .post(`/api/restaurants/${restaurantId}/pos/orders/${orderId}/refund`)
      .set('Idempotency-Key', `${tag}-refund2-${orderId}`)
      .send({ amountCents: 1, reason: 'Again' });
    expect(second.status).toBe(409);
    const { rows: refunds } = await pool.query(
      `SELECT amount_cents FROM restaurant_pos_payments
        WHERE food_order_id = $1 AND payment_type = 'refund'`, [orderId]);
    expect(refunds).toHaveLength(1);
    expect(Number(refunds[0].amount_cents)).toBe(8000);
  });

  test('stamped partial tender heals through the cancelled sweep to full restore', async () => {
    const ownerId = await mkUser();
    const customerId = await mkUser();
    await seedBonus(customerId, 2000);
    const { orderId, restaurantId } = await mkOrder({
      customerId,
      ownerId,
      paymentStatus: 'refunded',
      metadata: { cancelledTenderReconciledCents: 5000 },
    });
    await tender.spendBonusTender({
      userId: customerId, currencyCode: 'USD', amountMinor: 2000,
      referenceType: 'food_order', referenceId: String(orderId),
    });
    // Pre-fix fraction restore: half the bonus back, stamp at 5000.
    await cashback.restoreSpentBonus({
      userId: customerId, currencyCode: 'USD', fractionBps: 5000,
      referenceType: 'food_order', referenceId: String(orderId),
      idempotencyKey: `restore:food_order:${orderId}:5000`,
    });
    expect((await allocFor(orderId)).restoredMinor).toBe(1000);
    await posRow({
      restaurantId, orderId, type: 'cash', amount: 4000, key: `${tag}-pcash-${orderId}`,
    });
    await posRow({
      restaurantId, orderId, type: 'refund', amount: 4000, status: 'refunded',
      key: `${tag}-prefund-${orderId}`,
    });

    await foodCashback.sweepFoodCashback({ limit: 1000 });
    const alloc = await allocFor(orderId);
    expect(alloc).toEqual({ amountMinor: 2000, restoredMinor: 2000 });
    // The refund scan phase heals it before the cancelled scan
    // stamps; the stale stamp is harmless once no allocation is
    // unrestored, because both scans require net bonus to select.
    const { rows } = await pool.query(
      'SELECT metadata FROM food_orders WHERE id = $1', [orderId]);
    expect(rows[0].metadata.cashbackSweepAttempts?.refund).toBeTruthy();
    const bal = await cashback.bonusBalance(pool, customerId, 'USD');
    expect(bal.spendableMinor).toBe(2000);
  });
});
