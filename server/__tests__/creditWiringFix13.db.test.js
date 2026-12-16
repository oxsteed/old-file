'use strict';
// Fix13 DB proof: gift double-exit cap against real SQL. Cash
// 6000 + gift 4000 settled, gift leg refunded through the
// gift-card ledger (no POS refund row): loadFoodOrderPayable
// must report only the 6000 cash leg refundable, and zero once
// that cash leg exits. Quality and long-term stability over
// speed; money fails closed.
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

describeDb('gift double-exit cap (fix13)', () => {
  jest.setTimeout(60000);
  let pool; let loadFoodOrderPayable;
  const tag = `fx13${Date.now()}`;

  beforeAll(() => {
    pool = require('../db');
    ({ loadFoodOrderPayable } = require('../services/restaurantPosPaymentLedgerService'));
  });

  test('gift-ledger refund caps POS refund availability at the cash leg', async () => {
    const { rows: [owner] } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role, is_active)
       VALUES ($1,'x','Fix','Thirteen','customer',TRUE) RETURNING id`,
      [`${tag}@example.invalid`]);
    const { rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1,$2) RETURNING id',
      [owner.id, `${tag} biz`]);
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, status)
       VALUES ($1,$2,$3,'active') RETURNING id`,
      [biz.id, owner.id, `${tag} grill`]);
    const { rows: [order] } = await pool.query(
      `INSERT INTO food_orders
         (restaurant_id, business_id, customer_id, status, payment_status,
          pos_ticket_state, fulfillment_type, subtotal_cents, discount_cents,
          total_cents, bonus_paid_minor, currency_code, metadata, queue_number)
       VALUES ($1,$2,$3,'completed','paid','closed','pickup',10000,0,10000,0,'USD',$4::jsonb,9401)
       RETURNING *`,
      [rest.id, biz.id, owner.id,
        JSON.stringify({ restaurantPaymentMode: 'pay_at_restaurant' })]);

    const { rows: [product] } = await pool.query(
      `INSERT INTO restaurant_gift_card_products
         (restaurant_id, sku, name, amount_cents, currency_code, delivery_type)
       VALUES ($1,$2,'Fix13 card',4000,'USD','e_gift') RETURNING id`,
      [rest.id, `${tag}-sku`]);
    const { rows: [card] } = await pool.query(
      `INSERT INTO restaurant_gift_cards
         (restaurant_id, product_id, code_hash, code_last4, delivery_type,
          currency_code, initial_balance_cents, balance_cents, status)
       VALUES ($1,$2,$3,'1313','e_gift','USD',4000,4000,'active') RETURNING id`,
      [rest.id, product.id, 'a'.repeat(64)]);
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

    // Before any gift refund the whole settled balance is the cap
    // (the fix12 guard separately blocks the generic exit).
    let payable = await loadFoodOrderPayable(pool, order);
    expect(payable.giftRefundedCents).toBe(0);
    expect(payable.refundAvailableCents).toBe(10000);

    // Gift leg restored through the gift-card endpoint shape:
    // ledger refund linked by originalLedgerId, no POS row.
    await pool.query(
      `INSERT INTO restaurant_gift_card_ledger
         (gift_card_id, restaurant_id, event_type, delta_cents,
          balance_before_cents, balance_after_cents, food_order_id,
          idempotency_key, metadata)
       VALUES ($1,$2,'refund',4000,0,4000,$3,$4,$5::jsonb)`,
      [card.id, rest.id, order.id, `${tag}-gift-refund`,
        JSON.stringify({ originalLedgerId: String(redeem.id) })]);

    payable = await loadFoodOrderPayable(pool, order);
    expect(payable.giftRefundedCents).toBe(4000);
    expect(payable.refundAvailableCents).toBe(6000);

    // Cash leg exits generically; nothing remains for a second
    // exit of either leg.
    await pool.query(
      `INSERT INTO restaurant_pos_payments
         (restaurant_id, food_order_id, payment_type, amount_cents, status,
          provider, metadata, idempotency_key)
       VALUES ($1,$2,'refund',6000,'refunded',NULL,'{}'::jsonb,$3)`,
      [rest.id, order.id, `${tag}-cash-refund`]);
    payable = await loadFoodOrderPayable(pool, order);
    expect(payable.refundAvailableCents).toBe(0);
  });
});
