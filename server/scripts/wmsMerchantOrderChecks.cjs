'use strict';

// Fixtures are read-only views of invented values. No checkout, card,
// wallet, payment write, replay, payout or provider is exercised here.
const assert = require('node:assert/strict');
const { inspect } = require('../staging/wms/merchantOrderReview');
const { reviewOrderStationHandoff } = require('../staging/wms/orderStationReconciliationEvidence');

module.exports = async function merchantOrderChecks(pool, actor) {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.match(pool.options.host, /^\/tmp\/oxsteed-wms\.[a-zA-Z0-9]+$/);
  await pool.query(`
    CREATE VIEW marketplace_orders AS
    SELECT n::bigint AS id, CASE WHEN n IN (19,20) THEN 'refunded' WHEN n IN (21,22,23) THEN 'cancelled'
        WHEN n=24 THEN 'completed' WHEN n=25 THEN 'processing' ELSE 'paid' END AS status, 'USD'::text AS currency_code,
      price AS subtotal_cents, 30::bigint AS tax_cents, 0::bigint AS shipping_cents,
      5::bigint AS discount_cents, price+25 AS total_cents,
      NULL::bigint AS credit_paid_minor, NULL::bigint AS bonus_paid_minor,
      CASE WHEN n=2 THEN 'manual_direct' END AS payment_method
    FROM generate_series(1,36) n
    CROSS JOIN LATERAL (SELECT CASE WHEN n IN (26,27) THEN 9007199254740992 ELSE 300 END::bigint AS price) p;
    CREATE VIEW marketplace_suborders AS
    SELECT o.id + CASE WHEN b.id=1 THEN 200 ELSE 100 END AS id, o.id AS order_id, b.id AS seller_business_id, b.user_id AS seller_owner_id,
      CASE WHEN o.id=3 THEN 'pending' ELSE o.status END AS status,
      CASE WHEN o.id=4 THEN 'HTG' ELSE 'USD' END AS currency_code,
      subtotal_cents, tax_cents, shipping_cents, discount_cents,
      CASE WHEN o.id=5 THEN 326 WHEN o.id=27 THEN total_cents-1 ELSE total_cents END AS total_cents,
      0::bigint AS bonus_paid_minor, 0::bigint AS credit_paid_minor,
      CASE WHEN o.id=2 THEN 325 ELSE 0 END::bigint AS manual_paid_minor
    FROM marketplace_orders o JOIN businesses b ON b.id=2 OR (o.id=6 AND b.id=1);
    CREATE VIEW marketplace_order_items AS
    SELECT o.id AS order_id, CASE WHEN o.id=7 THEN NULL ELSE o.id+100 END AS suborder_id,
      p.id AS product_id, 1 AS quantity, subtotal_cents AS unit_price_cents, subtotal_cents AS total_price_cents
    FROM marketplace_orders o CROSS JOIN marketplace_products p;
    CREATE VIEW marketplace_transactions AS
    SELECT o.id*10 + k AS id, o.id AS order_id,
      CASE WHEN o.id=8 THEN 'processing' WHEN o.id IN (19,20) THEN 'refunded'
        WHEN o.id IN (21,23) THEN 'canceled' ELSE 'succeeded' END AS status,
      CASE WHEN o.id=9 THEN 'htg' ELSE 'usd' END AS currency,
      CASE WHEN o.id IN (10,26) THEN total_cents-1 ELSE total_cents END AS amount_cents,
      CASE WHEN o.id IN (18,28,29,30,31) THEN 25 WHEN o.id IN (19,20) THEN total_cents ELSE 0 END AS refunded_amount_cents,
      CASE WHEN o.id NOT IN (21,23,32) THEN now() END AS completed_at,
      CASE WHEN o.id=29 THEN '{"externalDisputeIds":["synthetic"]}'::jsonb END AS metadata,
      CASE WHEN o.id=11 THEN 'manual:fixture' ELSE 'pi_fixture'||o.id||k END AS payment_intent_id
    FROM marketplace_orders o CROSS JOIN generate_series(1,2) k WHERE k=1 OR o.id=12;
    CREATE VIEW marketplace_transaction_refunds AS
      SELECT n::bigint AS order_id, (n*10+1)::bigint AS transaction_id,
        'pi_fixture'||n||'1' AS payment_intent_id, amount::bigint AS amount_cents,
        state AS status, 'op'||n||part AS idempotency_key, 'provider'||n||part AS provider_refund_id,
        CASE WHEN state='succeeded' THEN now() END AS settled_at
      FROM (VALUES (13,1,5,'failed'), (18,1,10,'succeeded'), (18,2,15,'succeeded'),
        (19,1,325,'succeeded'), (20,1,325,'succeeded'), (24,1,25,'pending'),
        (30,1,10,'succeeded'), (30,1,15,'succeeded')) refunds(n,part,amount,state)
      UNION ALL SELECT 31, 311, 'pi_unrelated', 25, 'succeeded','op31','provider31',now();
    CREATE VIEW marketplace_manual_payments AS SELECT 2::bigint AS order_id;
    CREATE VIEW marketplace_credit_allocations AS SELECT 1 AS id, 14::bigint AS order_id;
    CREATE VIEW marketplace_stock_reservations AS
      SELECT o.id AS order_id, p.id AS product_id, 1 AS quantity,
        CASE WHEN o.id=15 THEN 'reserved' WHEN o.id IN (21,22) THEN 'released'
          WHEN o.id IN (19,20) THEN 'restocked' ELSE 'committed' END AS status,
        CASE WHEN o.id NOT IN (21,22) THEN now() END AS catalog_stock_applied_at
      FROM marketplace_orders o CROSS JOIN marketplace_products p;
    CREATE VIEW business_product_stock_history AS
      SELECT o.id::text AS reference_id, 'marketplace_order' AS reference_type,
        v.id AS variant_id, 'sale' AS change_type, CASE WHEN o.id=16 THEN -2 ELSE -1 END AS quantity_change
      FROM marketplace_orders o CROSS JOIN business_product_variants v WHERE o.id NOT IN (17,21,22)
      UNION ALL SELECT '19','marketplace_order',id,'return',1 FROM business_product_variants;
    GRANT SELECT ON businesses, users, marketplace_orders, marketplace_suborders, marketplace_order_items,
      marketplace_transactions, marketplace_transaction_refunds, marketplace_manual_payments,
      marketplace_credit_allocations, marketplace_stock_reservations, business_product_stock_history TO diagnostic_reader;`);

  const restricted = {
    connect: async () => {
      const client = await pool.connect();
      await client.query('SET ROLE diagnostic_reader');
      // The disposable reader owns these two tiny per-session views.
      await client.query(`
        CREATE TEMP VIEW stripe_chargebacks AS SELECT 'pi_fixture331' AS stripe_payment_intent_id;
        CREATE TEMP VIEW order_return_requests AS SELECT * FROM
          (VALUES (34,'requested'),(35,'return_shipped'),(36,'declined')) r(order_id,status);`);
      return { query: (...args) => client.query(...args), release: () => client.release(true) };
    },
  };
  const review = (number, who = actor) => inspect(restricted, who, String(number));
  assert.deepEqual(await review(1), {
    issues: [], orderStatus: 'paid', cardState: 'succeeded',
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
  const read = (n, extra = {}) => reviewOrderStationHandoff(restricted, actor, { orderId: String(n), ...extra });
  const expected = [
    [18, 'partially_refunded', ['refund_review']],
    [19, 'fully_refunded', ['order_not_paid','refund_review']],
    [20, 'fully_refunded', ['order_not_paid','refund_review','catalog_deduction_mismatch']],
    [21, 'cancelled', ['order_not_paid']],
    [22, 'succeeded', ['order_not_paid','cancel_payment_conflict']],
    [23, 'cancelled', ['order_not_paid','catalog_deduction_mismatch']],
    [24, 'succeeded', ['refund_review','refund_pending']],
    [25, 'succeeded', []],
    [26, 'unconfirmed', ['charge_unconfirmed']],
    [27, 'succeeded', ['allocation_mismatch']],
    [28, 'partially_refunded', ['refund_mismatch']],
    [29, 'partially_refunded', ['dispute_review','refund_mismatch']],
    [30, 'partially_refunded', ['refund_review','refund_mismatch']],
    [31, 'partially_refunded', ['refund_review','refund_mismatch']],
    [32, 'unconfirmed', ['charge_unconfirmed']],
    [33, 'succeeded', ['dispute_review']],
    [34, 'succeeded', ['return_review']],
    [35, 'succeeded', ['return_review']],
    [36, 'succeeded', []],
  ];
  for (const [n, state, issues] of [[1, 'succeeded', []], ...expected]) {
    const record = await read(n);
    assert.deepEqual(record.issues, issues, 'order ' + n);
    assert.equal(record.cardState, state);
    assert.equal(record.reconciled, false);
    for (const action of ['canAllocate','canShip','canReleasePickup','canPostSettlement']) {
      assert.equal(record[action], false);
    }
    assert.ok(record.unverified.includes('merchant_settlement'));
    assert.doesNotMatch(JSON.stringify(record), /pi_fixture|provider|externalDisputeIds/);
  }
  assert.deepEqual(await read(1), await read(1));
  for (const field of ['order','allocations','transactions','shipment','custodyEvents','settlement']) {
    await assert.rejects(read(1, { [field]: {} }), { code: 'wms_invalid' });
  }
};
