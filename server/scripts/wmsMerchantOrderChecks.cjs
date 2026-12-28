'use strict';

// Fixtures are read-only views of invented values. No checkout, card,
// wallet, payment write, replay, payout or provider is exercised here.
const assert = require('node:assert/strict');
const { inspect } = require('../staging/wms/merchantOrderReview');

module.exports = async function merchantOrderChecks(pool, actor) {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.match(pool.options.host, /^\/tmp\/oxsteed-wms\.[a-zA-Z0-9]+$/);
  await pool.query(`
    CREATE VIEW marketplace_orders AS
    SELECT n::bigint AS id, 'paid'::text AS status, 'USD'::text AS currency_code,
      300::bigint AS subtotal_cents, 30::bigint AS tax_cents, 0::bigint AS shipping_cents,
      5::bigint AS discount_cents, 325::bigint AS total_cents,
      NULL::bigint AS credit_paid_minor, NULL::bigint AS bonus_paid_minor,
      CASE WHEN n=2 THEN 'manual_direct' END AS payment_method
    FROM generate_series(1,17) n;
    CREATE VIEW marketplace_suborders AS
    SELECT o.id + CASE WHEN b.id=1 THEN 200 ELSE 100 END AS id, o.id AS order_id, b.id AS seller_business_id, b.user_id AS seller_owner_id,
      CASE WHEN o.id=3 THEN 'pending' ELSE 'paid' END AS status,
      CASE WHEN o.id=4 THEN 'HTG' ELSE 'USD' END AS currency_code,
      subtotal_cents, tax_cents, shipping_cents, discount_cents,
      CASE WHEN o.id=5 THEN 326 ELSE 325 END::bigint AS total_cents,
      0::bigint AS bonus_paid_minor, 0::bigint AS credit_paid_minor,
      CASE WHEN o.id=2 THEN 325 ELSE 0 END::bigint AS manual_paid_minor
    FROM marketplace_orders o JOIN businesses b ON b.id=2 OR (o.id=6 AND b.id=1);
    CREATE VIEW marketplace_order_items AS
    SELECT o.id AS order_id, CASE WHEN o.id=7 THEN NULL ELSE o.id+100 END AS suborder_id,
      p.id AS product_id, 1 AS quantity, 300::bigint AS unit_price_cents, 300::bigint AS total_price_cents
    FROM marketplace_orders o CROSS JOIN marketplace_products p;
    CREATE VIEW marketplace_transactions AS
    SELECT o.id*10 + k AS id, o.id AS order_id, CASE WHEN o.id=8 THEN 'processing' ELSE 'succeeded' END AS status,
      CASE WHEN o.id=9 THEN 'htg' ELSE 'usd' END AS currency, CASE WHEN o.id=10 THEN 324 ELSE 325 END::bigint AS amount_cents,
      0::bigint AS refunded_amount_cents, now() AS completed_at,
      CASE WHEN o.id=11 THEN 'manual:fixture' ELSE 'pi_fixture' END AS payment_intent_id
    FROM marketplace_orders o CROSS JOIN generate_series(1,2) k WHERE k=1 OR o.id=12;
    CREATE VIEW marketplace_transaction_refunds AS
      SELECT 13::bigint AS order_id, 131::bigint AS transaction_id;
    CREATE VIEW marketplace_manual_payments AS SELECT 2::bigint AS order_id;
    CREATE VIEW marketplace_credit_allocations AS SELECT 1 AS id, 14::bigint AS order_id;
    CREATE VIEW marketplace_stock_reservations AS
      SELECT o.id AS order_id, p.id AS product_id, 1 AS quantity,
        CASE WHEN o.id=15 THEN 'reserved' ELSE 'committed' END AS status, now() AS catalog_stock_applied_at
      FROM marketplace_orders o CROSS JOIN marketplace_products p;
    CREATE VIEW business_product_stock_history AS
      SELECT o.id::text AS reference_id, 'marketplace_order' AS reference_type,
        v.id AS variant_id, 'sale' AS change_type, CASE WHEN o.id=16 THEN -2 ELSE -1 END AS quantity_change
      FROM marketplace_orders o CROSS JOIN business_product_variants v WHERE o.id<>17;
    GRANT SELECT ON businesses, users, marketplace_orders, marketplace_suborders, marketplace_order_items,
      marketplace_transactions, marketplace_transaction_refunds, marketplace_manual_payments,
      marketplace_credit_allocations, marketplace_stock_reservations, business_product_stock_history TO diagnostic_reader;`);

  const restricted = {
    connect: async () => {
      const client = await pool.connect();
      await client.query('SET ROLE diagnostic_reader');
      return { query: (...args) => client.query(...args), release: () => client.release(true) };
    },
  };
  const review = (number, who = actor) => inspect(restricted, who, String(number));
  assert.deepEqual(await review(1), {
    issues: [],
    unverified: ['variant_and_site_assignment', 'station_collection', 'merchant_settlement'],
  });
  for (const patch of [{ country: 'US' }, { businessId: 1 }, { userId: '00000000-0000-4000-8000-000000000001' }]) {
    await assert.rejects(review(1, { ...actor, ...patch }), { code: 'wms_scope' });
  }
  await assert.rejects(review(6), { code: 'wms_scope' }); // More than one seller.
  await assert.rejects(review(100), { code: 'wms_scope' });
  await assert.rejects(review('9223372036854775808'), { code: 'wms_invalid' });
  for (const n of [4, 9]) await assert.rejects(review(n), { code: 'checkout_currency_unsupported' });
  for (const [issue, orders] of Object.entries({
    separate_tender_review: [2, 14],
    order_not_paid: [3],
    allocation_mismatch: [5],
    catalog_deduction_mismatch: [7, 15, 16, 17],
    charge_unconfirmed: [8, 10, 11, 12],
    refund_review: [13],
  })) {
    for (const n of orders) assert.deepEqual((await review(n)).issues, [issue], 'fixture ' + n);
  }
};
