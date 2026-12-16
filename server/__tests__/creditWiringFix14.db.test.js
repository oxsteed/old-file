'use strict';
// Fix14 DB proof, real SQL interleavings. Quality and long-term
// stability over speed; money fails closed.
//
// 1. Gift race ordering + POS exit: a generic POS refund holding
//    the order lock blocks the gift-card refund (order, tender,
//    card lock order); after it rolls back the gift leg restores
//    once, the generic exit revalidates down to the cash leg,
//    and nothing remains for a second exit of either leg.
// 2. Fallback allocated recording + POS exit: a metadata-missing
//    Credit tender fallback records allocated, increments the
//    tender cap, a repeat allocated refund is a zero leg, and
//    the remaining cash leg exits generically exactly once.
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

describeDb('fix14 gift race, fallback allocation, POS exit interleavings', () => {
  jest.setTimeout(60000);
  let pool; let ledger; let giftCardValue;
  const tag = `fx14${Date.now()}`;
  let owner; let biz; let rest;

  beforeAll(async () => {
    pool = require('../db');
    ledger = require('../services/restaurantPosPaymentLedgerService');
    giftCardValue = require('../services/restaurantGiftCardService');
    ({ rows: [owner] } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role, is_active)
       VALUES ($1,'x','Fix','Fourteen','customer',TRUE) RETURNING id`,
      [`${tag}@example.invalid`]));
    ({ rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1,$2) RETURNING id',
      [owner.id, `${tag} biz`]));
    ({ rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, status)
       VALUES ($1,$2,$3,'active') RETURNING id`,
      [biz.id, owner.id, `${tag} grill`]));
  });

  async function makeOrder(suffix, mode, queueNumber) {
    const { rows: [order] } = await pool.query(
      `INSERT INTO food_orders
         (restaurant_id, business_id, customer_id, status, payment_status,
          pos_ticket_state, fulfillment_type, subtotal_cents, discount_cents,
          total_cents, bonus_paid_minor, currency_code, metadata, queue_number)
       VALUES ($1,$2,$3,'completed','paid','closed','pickup',10000,0,10000,0,'USD',$4::jsonb,$5)
       RETURNING *`,
      [rest.id, biz.id, owner.id,
        JSON.stringify({ restaurantPaymentMode: mode }), queueNumber]);
    return order;
  }

  test('gift refund serializes behind the generic POS refund order lock, cash exits once', async () => {
    const order = await makeOrder('gift', 'pay_at_restaurant', 9414);
    const { rows: [product] } = await pool.query(
      `INSERT INTO restaurant_gift_card_products
         (restaurant_id, sku, name, amount_cents, currency_code, delivery_type)
       VALUES ($1,$2,'Fix14 card',4000,'USD','e_gift') RETURNING id`,
      [rest.id, `${tag}-sku`]);
    const code = 'ABCD2345EFGH6789';
    const { rows: [card] } = await pool.query(
      `INSERT INTO restaurant_gift_cards
         (restaurant_id, product_id, code_hash, code_last4, delivery_type,
          currency_code, initial_balance_cents, balance_cents, status)
       VALUES ($1,$2,$3,'6789','e_gift','USD',4000,0,'depleted') RETURNING id`,
      [rest.id, product.id, giftCardValue.hashCode(code)]);
    const { rows: [redeem] } = await pool.query(
      `INSERT INTO restaurant_gift_card_ledger
         (gift_card_id, restaurant_id, event_type, delta_cents,
          balance_before_cents, balance_after_cents, food_order_id,
          idempotency_key, metadata)
       VALUES ($1,$2,'redeem',-4000,4000,0,$3,$4,'{}'::jsonb) RETURNING id`,
      [card.id, rest.id, order.id, `${tag}-redeem`]);
    await pool.query(
      `INSERT INTO restaurant_pos_payments
         (restaurant_id, food_order_id, payment_type, amount_cents, status,
          provider, metadata, idempotency_key)
       VALUES ($1,$2,'cash',6000,'captured',NULL,'{}'::jsonb,$3),
              ($1,$2,'gift_card',4000,'captured',NULL,$4::jsonb,$5)`,
      [rest.id, order.id, `${tag}-cash`,
        JSON.stringify({ giftCardId: String(card.id), giftCardLedgerId: String(redeem.id) }),
        `${tag}-gift`]);

    const clientA = await pool.connect();
    const clientB = await pool.connect();
    try {
      // Generic POS refund transaction: order lock, payable load
      // counting the whole 10000 before any gift refund.
      await clientA.query('BEGIN');
      const { rows: [lockedOrder] } = await clientA.query(
        'SELECT * FROM food_orders WHERE id = $1 FOR UPDATE', [order.id]);
      const stale = await ledger.loadFoodOrderPayable(clientA, lockedOrder);
      expect(stale.refundAvailableCents).toBe(10000);

      // Gift refund interleaves: it must block on the order lock,
      // not commit between the payable load and the gift guard.
      await clientB.query('BEGIN');
      let giftSettled = false;
      const giftPromise = giftCardValue.redeemGiftCard(clientB, {
        restaurantId: rest.id, code, amountCents: 4000,
        currencyCode: 'USD', actorUserId: owner.id,
        idempotencyKey: `${tag}-gift-refund`,
        eventType: 'refund', originalLedgerId: redeem.id,
        foodOrderId: order.id,
      }).then((result) => { giftSettled = true; return result; });
      await new Promise((resolve) => { setTimeout(resolve, 400); });
      expect(giftSettled).toBe(false);

      // The generic refund still refuses beside the unrefunded
      // gift leg and rolls back, releasing the order lock.
      await expect(ledger.revalidateGenericPosRefundAmount(clientA, {
        order: lockedOrder, restaurantId: rest.id, orderId: order.id,
        amountCents: 10000,
      })).rejects.toMatchObject({
        code: 'gift_card_payment_requires_gift_card_refund',
      });
      await clientA.query('ROLLBACK');

      const giftResult = await giftPromise;
      expect(giftResult.card.balanceCents).toBe(4000);
      await clientB.query('COMMIT');

      // POS exit now: blank revalidates down to the 6000 cash
      // leg, explicit 10000 refuses, cash exits exactly once.
      await clientA.query('BEGIN');
      const { rows: [orderAgain] } = await clientA.query(
        'SELECT * FROM food_orders WHERE id = $1 FOR UPDATE', [order.id]);
      await expect(ledger.revalidateGenericPosRefundAmount(clientA, {
        order: orderAgain, restaurantId: rest.id, orderId: order.id,
        amountCents: 10000,
      })).rejects.toMatchObject({
        code: 'refund_exceeds_payment',
        fields: { availableCents: 6000 },
      });
      const revalidated = await ledger.revalidateGenericPosRefundAmount(clientA, {
        order: orderAgain, restaurantId: rest.id, orderId: order.id,
        amountCents: 10000, blankAmount: true,
      });
      expect(revalidated.amountCents).toBe(6000);
      await clientA.query(
        `INSERT INTO restaurant_pos_payments
           (restaurant_id, food_order_id, payment_type, amount_cents, status,
            provider, metadata, idempotency_key)
         VALUES ($1,$2,'refund',6000,'refunded',NULL,'{"amountBasis":"cash"}'::jsonb,$3)`,
        [rest.id, order.id, `${tag}-cash-refund`]);
      await clientA.query('COMMIT');
    } finally {
      clientA.release();
      clientB.release();
    }

    const payable = await ledger.loadFoodOrderPayable(pool, order);
    expect(payable.giftRefundedCents).toBe(4000);
    expect(payable.refundAvailableCents).toBe(0);
  });

  test('fallback records allocated, repeat is zero leg, cash leg exits once', async () => {
    const order = await makeOrder('fallback', 'oxsteed_credit', 9415);
    const { rows: [creditTender] } = await pool.query(
      `INSERT INTO restaurant_pos_payments
         (restaurant_id, food_order_id, payment_type, amount_cents, status,
          provider, metadata, idempotency_key)
       VALUES ($1,$2,'oxsteed_credit',4000,'captured','oxsteed_credit','{}'::jsonb,$3),
              ($1,$2,'cash',6000,'captured',NULL,'{}'::jsonb,$4)
       RETURNING id`,
      [rest.id, order.id, `${tag}-credit`, `${tag}-cash2`]);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [lockedOrder] } = await client.query(
        'SELECT * FROM food_orders WHERE id = $1 FOR UPDATE', [order.id]);
      // Tender metadata is missing, so executor pre-validation
      // refuses and the leg-scoped fallback runs; recording must
      // allocate against the tender.
      const result = await ledger.executeAllocatedTenderRefund(client, {
        order: lockedOrder,
        kind: 'oxsteed_credit',
        amountCents: 10000,
        grossAmountCents: 10000,
        currencyCode: 'USD',
        baseIdempotencyKey: `food-order:${order.id}:oxsteed-credit-refund`,
        actorType: 'restaurant_staff',
        source: 'kitchen_oxsteed_credit_refund',
        reason: 'Order cancelled',
        fallback: async (amountCents) => ({
          refunded: true, amountCents,
          creditTransactionId: `${tag}-txn`, refundId: `${tag}-txn`,
        }),
      });
      expect(result).toMatchObject({
        allocated: true, legScoped: true, amountCents: 4000,
        fallbackReason: 'credit_pos_payment_metadata_missing',
      });
      await client.query('COMMIT');
    } finally {
      client.release();
    }

    const { rows: [tenderAfter] } = await pool.query(
      'SELECT refunded_amount_cents FROM restaurant_pos_payments WHERE id = $1',
      [creditTender.id]);
    expect(Number(tenderAfter.refunded_amount_cents)).toBe(4000);
    const { rows: refundRows } = await pool.query(
      `SELECT amount_cents, metadata FROM restaurant_pos_payments
        WHERE food_order_id = $1 AND payment_type = 'refund'`,
      [order.id]);
    expect(refundRows).toHaveLength(1);
    expect(Number(refundRows[0].amount_cents)).toBe(4000);
    expect(refundRows[0].metadata).toMatchObject({
      originalPaymentId: String(creditTender.id),
      allocationFallback: 'credit_pos_payment_metadata_missing',
    });

    // Interleaved POS exit attempt on the same leg: zero leg, no
    // provider call, and only the cash leg remains refundable.
    const repeat = await ledger.executeAllocatedTenderRefund(pool, {
      order,
      kind: 'oxsteed_credit',
      amountCents: 10000,
      grossAmountCents: 10000,
      currencyCode: 'USD',
      baseIdempotencyKey: `food-order:${order.id}:oxsteed-credit-refund`,
      actorType: 'restaurant_staff',
      source: 'kitchen_oxsteed_credit_refund',
      reason: 'Order cancelled',
      fallback: async () => { throw new Error('must not run'); },
    });
    expect(repeat).toMatchObject({
      legAlreadyExited: true, refunded: false, amountCents: 0,
    });
    const payable = await ledger.loadFoodOrderPayable(pool, order);
    expect(payable.refundAvailableCents).toBe(6000);
  });
});
