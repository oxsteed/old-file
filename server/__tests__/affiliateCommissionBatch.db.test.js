'use strict';

// Explicit opt-in to the shared disposable synthetic database; never load .env.
jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');
const pool = require('../db');
const { runAffiliateCommissionBatch } = require('../jobs/affiliateCommissionBatch');

test('affiliate auto-confirm DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('affiliate commission creation covers shipped and delivered orders', () => {
  // Group 15 Slice 6f (D-838): creation used to require status 'paid'
  // only, so any order shipped before the 01:00 UTC run lost its
  // commission forever. A shipped or delivered order is still a paid
  // order (completed_at is the payment time, stamped at checkout), so
  // creation now covers paid, processing, and completed — and still
  // excludes refunded, cancelled, and pending orders. The batch run
  // here follows the null-rate describe's pattern (own fixtures, own
  // cleanup); it creates commissions only for this describe's orders
  // in the assertions below, and the cleanup deletes only those rows.
  let tag;
  let customerId;
  let helperId;
  let programId;
  let productId;
  let cartId;
  let processingOrderId;
  let completedOrderId;
  let refundedOrderId;
  let pendingOrderId;

  beforeAll(async () => {
    tag = crypto.randomBytes(8).toString('hex');
    customerId = crypto.randomUUID();
    helperId = crypto.randomUUID();
    for (const [id, label, role] of [[customerId, 'customer', 'customer'], [helperId, 'helper', 'helper']]) {
      await pool.query(
        `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active)
         VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', $3, $4, true, true)`,
        [id, `${label}-shipbatch-${tag}@example.test`, label, role]
      );
    }
    const { rows: [prod] } = await pool.query(
      `INSERT INTO marketplace_products(name, affiliate_url) VALUES ($1, $2) RETURNING id`,
      [`Synthetic ship-batch product ${tag}`, `https://example.com/ship-${tag}`]
    );
    productId = prod.id;
    const { rows: [cart] } = await pool.query(
      `INSERT INTO shopping_carts(helper_id) VALUES ($1) RETURNING id`,
      [helperId]
    );
    cartId = cart.id;
    const { rows: [prog] } = await pool.query(
      `INSERT INTO affiliate_programs(helper_id, program_type, commission_rate, status)
       VALUES ($1, 'custom', 10, 'active') RETURNING id`,
      [helperId]
    );
    programId = prog.id;

    async function makeOrder(status, completedAt) {
      const { rows: [o] } = await pool.query(
        `INSERT INTO marketplace_orders(customer_id, cart_id, total_cents, subtotal_cents, status, completed_at)
         VALUES ($1, $2, 10000, 10000, $3, $4) RETURNING id`,
        [customerId, cartId, status, completedAt]
      );
      await pool.query(
        `INSERT INTO marketplace_order_items(order_id, product_id, quantity, unit_price_cents, total_price_cents, affiliate_helper_id, affiliate_program_id, fulfilled_quantity)
         VALUES ($1, $2, 1, 10000, 10000, $3, $4, 1)`,
        [o.id, productId, helperId, programId]
      );
      return o.id;
    }

    processingOrderId = await makeOrder('processing', new Date());
    completedOrderId = await makeOrder('completed', new Date());
    refundedOrderId = await makeOrder('refunded', new Date());
    pendingOrderId = await makeOrder('pending', null);
  });

  afterAll(async () => {
    if (processingOrderId || completedOrderId || refundedOrderId || pendingOrderId) {
      const ids = [processingOrderId, completedOrderId, refundedOrderId, pendingOrderId].filter(Boolean);
      await pool.query(`DELETE FROM affiliate_commissions WHERE order_id = ANY($1::bigint[])`, [ids]);
      await pool.query(`DELETE FROM marketplace_order_items WHERE order_id = ANY($1::bigint[])`, [ids]);
      await pool.query(`DELETE FROM marketplace_orders WHERE id = ANY($1::bigint[])`, [ids]);
    }
    if (programId) await pool.query(`DELETE FROM affiliate_programs WHERE id = $1`, [programId]);
    if (cartId) await pool.query(`DELETE FROM shopping_carts WHERE id = $1`, [cartId]);
    if (productId) await pool.query(`DELETE FROM marketplace_products WHERE id = $1`, [productId]);
  });

  test('shipped and delivered orders earn commissions; refunded and pending orders do not', async () => {
    await runAffiliateCommissionBatch();
    const { rows } = await pool.query(
      `SELECT order_id, commission_cents, status FROM affiliate_commissions
        WHERE order_id = ANY($1::bigint[])`,
      [[processingOrderId, completedOrderId, refundedOrderId, pendingOrderId]]
    );
    const byOrder = Object.fromEntries(rows.map((r) => [String(r.order_id), r]));
    expect(byOrder[String(processingOrderId)]).toBeTruthy();
    // pg returns NUMERIC as a string; coerce before comparing.
    expect(Number(byOrder[String(processingOrderId)].commission_cents)).toBe(1000);
    expect(byOrder[String(processingOrderId)].status).toBe('pending');
    expect(byOrder[String(completedOrderId)]).toBeTruthy();
    expect(Number(byOrder[String(completedOrderId)].commission_cents)).toBe(1000);
    expect(byOrder[String(refundedOrderId)]).toBeUndefined();
    expect(byOrder[String(pendingOrderId)]).toBeUndefined();
  });

  test('a partially fulfilled line earns commission on the fulfilled share only', async () => {
    // G15-B1 (D-901): the audit scenario — $300 for 10 units, 1
    // fulfilled. The commission is 10% of the $30 fulfilled share
    // ($3.00), and the stored sale is the $30 fulfilled sale, not
    // the $300 line total.
    const { rows: [o] } = await pool.query(
      `INSERT INTO marketplace_orders(customer_id, cart_id, total_cents, subtotal_cents, status, completed_at)
       VALUES ($1, $2, 30000, 30000, 'processing', NOW()) RETURNING id`,
      [customerId, cartId]
    );
    await pool.query(
      `INSERT INTO marketplace_order_items(order_id, product_id, quantity, unit_price_cents, total_price_cents, affiliate_helper_id, affiliate_program_id, fulfilled_quantity)
       VALUES ($1, $2, 10, 3000, 30000, $3, $4, 1)`,
      [o.id, productId, helperId, programId]
    );
    try {
      await runAffiliateCommissionBatch();
      const { rows } = await pool.query(
        `SELECT commission_cents, product_sale_amount_cents, status FROM affiliate_commissions WHERE order_id = $1`,
        [o.id]
      );
      expect(rows).toHaveLength(1);
      expect(Number(rows[0].commission_cents)).toBe(300);
      expect(Number(rows[0].product_sale_amount_cents)).toBe(3000);
      expect(rows[0].status).toBe('pending');
    } finally {
      await pool.query(`DELETE FROM affiliate_commissions WHERE order_id = $1`, [o.id]);
      await pool.query(`DELETE FROM marketplace_order_items WHERE order_id = $1`, [o.id]);
      await pool.query(`DELETE FROM marketplace_orders WHERE id = $1`, [o.id]);
    }
  });

  test('an unfulfilled line creates nothing, then earns once fulfillment is recorded', async () => {
    // G15-B1 (D-901): fulfilled share 0 creates no commission — and
    // the NOT EXISTS guard only blocks when a non-void row exists, so
    // the later run picks the line up once fulfillment lands.
    const { rows: [o] } = await pool.query(
      `INSERT INTO marketplace_orders(customer_id, cart_id, total_cents, subtotal_cents, status, completed_at)
       VALUES ($1, $2, 30000, 30000, 'processing', NOW()) RETURNING id`,
      [customerId, cartId]
    );
    await pool.query(
      `INSERT INTO marketplace_order_items(order_id, product_id, quantity, unit_price_cents, total_price_cents, affiliate_helper_id, affiliate_program_id, fulfilled_quantity)
       VALUES ($1, $2, 10, 3000, 30000, $3, $4, 0)`,
      [o.id, productId, helperId, programId]
    );
    try {
      await runAffiliateCommissionBatch();
      let { rows } = await pool.query(
        `SELECT id FROM affiliate_commissions WHERE order_id = $1`,
        [o.id]
      );
      expect(rows).toHaveLength(0);
      await pool.query(
        `UPDATE marketplace_order_items SET fulfilled_quantity = 10 WHERE order_id = $1`,
        [o.id]
      );
      await runAffiliateCommissionBatch();
      ({ rows } = await pool.query(
        `SELECT commission_cents, product_sale_amount_cents FROM affiliate_commissions WHERE order_id = $1`,
        [o.id]
      ));
      expect(rows).toHaveLength(1);
      expect(Number(rows[0].commission_cents)).toBe(3000);
      expect(Number(rows[0].product_sale_amount_cents)).toBe(30000);
    } finally {
      await pool.query(`DELETE FROM affiliate_commissions WHERE order_id = $1`, [o.id]);
      await pool.query(`DELETE FROM marketplace_order_items WHERE order_id = $1`, [o.id]);
      await pool.query(`DELETE FROM marketplace_orders WHERE id = $1`, [o.id]);
    }
  });

  test('a deleted cart no longer orphans the commission: the snapshot is the anchor', async () => {
    // G15-A5 (D-900): the order below is created on the shared cart
    // with the checkout snapshot, then the cart is deleted before the
    // nightly run. The old cart-anchored batch would have found
    // nothing; the snapshot-anchored batch still creates the row.
    const { rows: [o] } = await pool.query(
      `INSERT INTO marketplace_orders(customer_id, cart_id, total_cents, subtotal_cents, status, completed_at)
       VALUES ($1, $2, 10000, 10000, 'processing', NOW()) RETURNING id`,
      [customerId, cartId]
    );
    await pool.query(
      `INSERT INTO marketplace_order_items(order_id, product_id, quantity, unit_price_cents, total_price_cents, affiliate_helper_id, affiliate_program_id, fulfilled_quantity)
       VALUES ($1, $2, 1, 10000, 10000, $3, $4, 1)`,
      [o.id, productId, helperId, programId]
    );
    await pool.query(`DELETE FROM shopping_carts WHERE id = $1`, [cartId]);
    try {
      await runAffiliateCommissionBatch();
      const { rows } = await pool.query(
        `SELECT commission_cents, status FROM affiliate_commissions WHERE order_id = $1`,
        [o.id]
      );
      expect(rows).toHaveLength(1);
      expect(Number(rows[0].commission_cents)).toBe(1000);
      expect(rows[0].status).toBe('pending');
    } finally {
      await pool.query(`DELETE FROM affiliate_commissions WHERE order_id = $1`, [o.id]);
      await pool.query(`DELETE FROM marketplace_order_items WHERE order_id = $1`, [o.id]);
      await pool.query(`DELETE FROM marketplace_orders WHERE id = $1`, [o.id]);
    }
  });
});

dbDescribe('affiliate auto-confirm never confirms refunded orders', () => {
  let tag;
  let customerId;
  let helperId;
  let programId;
  let productId;
  let refundedOrderId;
  let partialRefundOrderId;
  let cleanOrderId;
  let chargebackedOrderId;
  let wonChargebackOrderId;
  let refundedCommissionId;
  let partialCommissionId;
  let cleanCommissionId;
  let chargebackedCommissionId;
  let wonChargebackCommissionId;

  beforeAll(async () => {
    tag = crypto.randomBytes(8).toString('hex');
    customerId = crypto.randomUUID();
    helperId = crypto.randomUUID();
    for (const [id, label, role] of [[customerId, 'customer', 'customer'], [helperId, 'helper', 'helper']]) {
      await pool.query(
        `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active)
         VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', $3, $4, true, true)`,
        [id, `${label}-${tag}@example.test`, label, role]
      );
    }
    const { rows: [prod] } = await pool.query(
      `INSERT INTO marketplace_products(name) VALUES ($1) RETURNING id`,
      [`Synthetic product ${tag}`]
    );
    productId = prod.id;
    const { rows: [prog] } = await pool.query(
      `INSERT INTO affiliate_programs(helper_id, program_type, commission_rate, status)
       VALUES ($1, 'custom', 10, 'active') RETURNING id`,
      [helperId]
    );
    programId = prog.id;

    async function makeOrder(status) {
      const { rows: [o] } = await pool.query(
        `INSERT INTO marketplace_orders(customer_id, total_cents, subtotal_cents, status)
         VALUES ($1, 10000, 10000, $2) RETURNING id`,
        [customerId, status]
      );
      return o.id;
    }
    async function makeCommission(orderId) {
      const { rows: [c] } = await pool.query(
        `INSERT INTO affiliate_commissions
           (order_id, affiliate_program_id, product_id, commission_cents, commission_rate,
            product_sale_amount_cents, status, created_at)
         VALUES ($1, $2, $3, 1000, 10, 10000, 'pending', NOW() - INTERVAL '40 days')
         RETURNING id`,
        [orderId, programId, productId]
      );
      return c.id;
    }

    refundedOrderId = await makeOrder('refunded');
    refundedCommissionId = await makeCommission(refundedOrderId);

    partialRefundOrderId = await makeOrder('paid');
    partialCommissionId = await makeCommission(partialRefundOrderId);
    const { rows: [txn] } = await pool.query(
      `INSERT INTO marketplace_transactions(order_id, payment_intent_id, amount_cents, status)
       VALUES ($1, $2, 10000, 'succeeded') RETURNING id`,
      [partialRefundOrderId, `pi_synth_${tag}`]
    );
    await pool.query(
      `INSERT INTO marketplace_transaction_refunds
         (order_id, transaction_id, payment_intent_id, amount_cents, reason, idempotency_key, status)
       VALUES ($1, $2, $3, 4000, 'synthetic partial refund', $4, 'succeeded')`,
      [partialRefundOrderId, txn.id, `pi_synth_${tag}`, `refund-${tag}`]
    );

    cleanOrderId = await makeOrder('paid');
    cleanCommissionId = await makeCommission(cleanOrderId);

    // Oct 30 item 4 (chargeback half): a lost chargeback blocks
    // auto-confirm even though the order itself is still 'paid'; a won
    // dispute does not (the money was kept).
    chargebackedOrderId = await makeOrder('paid');
    chargebackedCommissionId = await makeCommission(chargebackedOrderId);
    await pool.query(
      `INSERT INTO marketplace_transactions(order_id, payment_intent_id, amount_cents, status)
       VALUES ($1, $2, 10000, 'succeeded')`,
      [chargebackedOrderId, `pi_cb_lost_${tag}`]
    );
    await pool.query(
      `INSERT INTO stripe_chargebacks(stripe_dispute_id, stripe_payment_intent_id, amount_cents, currency_code, stripe_status)
       VALUES ($1, $2, 10000, 'USD', 'lost')`,
      [`dp_lost_${tag}`, `pi_cb_lost_${tag}`]
    );

    wonChargebackOrderId = await makeOrder('paid');
    wonChargebackCommissionId = await makeCommission(wonChargebackOrderId);
    await pool.query(
      `INSERT INTO marketplace_transactions(order_id, payment_intent_id, amount_cents, status)
       VALUES ($1, $2, 10000, 'succeeded')`,
      [wonChargebackOrderId, `pi_cb_won_${tag}`]
    );
    await pool.query(
      `INSERT INTO stripe_chargebacks(stripe_dispute_id, stripe_payment_intent_id, amount_cents, currency_code, stripe_status)
       VALUES ($1, $2, 10000, 'USD', 'won')`,
      [`dp_won_${tag}`, `pi_cb_won_${tag}`]
    );
  }, 120000);

  afterAll(async () => {
    await pool.query(`DELETE FROM affiliate_commissions WHERE id IN ($1, $2, $3, $4, $5)`, [refundedCommissionId, partialCommissionId, cleanCommissionId, chargebackedCommissionId, wonChargebackCommissionId]);
    await pool.query(`DELETE FROM stripe_chargebacks WHERE stripe_dispute_id LIKE $1`, [`dp_%_${tag}`]);
    await pool.query(`DELETE FROM marketplace_transaction_refunds WHERE order_id = $1`, [partialRefundOrderId]);
    await pool.query(`DELETE FROM marketplace_transactions WHERE order_id IN ($1, $2, $3)`, [partialRefundOrderId, chargebackedOrderId, wonChargebackOrderId]);
    await pool.query(`DELETE FROM marketplace_orders WHERE id IN ($1, $2, $3, $4, $5)`, [refundedOrderId, partialRefundOrderId, cleanOrderId, chargebackedOrderId, wonChargebackOrderId]);
    await pool.query(`DELETE FROM affiliate_programs WHERE id = $1`, [programId]);
    await pool.query(`DELETE FROM marketplace_products WHERE id = $1`, [productId]);
    // Synthetic users are intentionally left behind: deleting users rows is
    // blocked schema-wide by the food_customer_wallet_ledger append-only
    // rewrite rule (known platform gap, also blocks the scheduled user
    // deletion job). Their tagged emails never collide across runs.
    await pool.end();
  });

  test('refunded, partially refunded, chargebacked, and clean commissions confirm correctly', async () => {
    await runAffiliateCommissionBatch();
    const { rows } = await pool.query(
      `SELECT id, status FROM affiliate_commissions WHERE id IN ($1, $2, $3, $4, $5)`,
      [refundedCommissionId, partialCommissionId, cleanCommissionId, chargebackedCommissionId, wonChargebackCommissionId]
    );
    const byId = Object.fromEntries(rows.map((r) => [String(r.id), r.status]));
    // Money-back states never confirm: no commission is paid out on them.
    expect(byId[String(refundedCommissionId)]).toBe('pending');
    expect(byId[String(partialCommissionId)]).toBe('pending');
    // A lost chargeback blocks auto-confirm even on a still-paid order.
    expect(byId[String(chargebackedCommissionId)]).toBe('pending');
    // The clean paid order's old pending commission still confirms, as
    // does a commission whose dispute was won (the money was kept).
    expect(byId[String(cleanCommissionId)]).toBe('confirmed');
    expect(byId[String(wonChargebackCommissionId)]).toBe('confirmed');
  });

  test('a NULL-rate program is flagged once and never re-selected (cost audit 2026-11-13 item 15)', async () => {
    const nullTag = crypto.randomBytes(8).toString('hex');
    const nullCustomerId = crypto.randomUUID();
    const nullHelperId = crypto.randomUUID();
    let nullProgramId;
    let nullOrderId;
    let nullProductId;
    let nullCartId;
    try {
      for (const [id, label, role] of [[nullCustomerId, 'customer', 'customer'], [nullHelperId, 'helper', 'helper']]) {
        await pool.query(
          `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active)
           VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', $3, $4, true, true)`,
          [id, `${label}-nullrate-${nullTag}@example.test`, label, role]
        );
      }
      const { rows: [prod] } = await pool.query(
        `INSERT INTO marketplace_products(name, affiliate_url) VALUES ($1, $2) RETURNING id`,
        [`Synthetic null-rate product ${nullTag}`, `https://example.com/item-${nullTag}`]
      );
      nullProductId = prod.id;
      const { rows: [cart] } = await pool.query(
        `INSERT INTO shopping_carts(helper_id) VALUES ($1) RETURNING id`,
        [nullHelperId]
      );
      nullCartId = cart.id;
      const { rows: [prog] } = await pool.query(
        `INSERT INTO affiliate_programs(helper_id, program_type, commission_rate, status)
         VALUES ($1, 'custom', NULL, 'active') RETURNING id`,
        [nullHelperId]
      );
      nullProgramId = prog.id;
      const { rows: [ord] } = await pool.query(
        `INSERT INTO marketplace_orders(customer_id, cart_id, total_cents, subtotal_cents, status, completed_at)
         VALUES ($1, $2, 10000, 10000, 'paid', NOW()) RETURNING id`,
        [nullCustomerId, nullCartId]
      );
      nullOrderId = ord.id;
      await pool.query(
        `INSERT INTO marketplace_order_items(order_id, product_id, quantity, unit_price_cents, total_price_cents, affiliate_helper_id, affiliate_program_id, fulfilled_quantity)
         VALUES ($1, $2, 1, 10000, 10000, $3, $4, 1)`,
        [nullOrderId, nullProductId, nullHelperId, nullProgramId]
      );

      await runAffiliateCommissionBatch();
      const { rows: [afterFirst] } = await pool.query(
        `SELECT commission_rate_missing_at FROM affiliate_programs WHERE id = $1`, [nullProgramId]
      );
      expect(afterFirst.commission_rate_missing_at).not.toBeNull();
      const firstMarker = afterFirst.commission_rate_missing_at;
      let { rows: commissions } = await pool.query(
        `SELECT id FROM affiliate_commissions WHERE order_id = $1`, [nullOrderId]
      );
      expect(commissions).toHaveLength(0);

      await runAffiliateCommissionBatch();
      const { rows: [afterSecond] } = await pool.query(
        `SELECT commission_rate_missing_at FROM affiliate_programs WHERE id = $1`, [nullProgramId]
      );
      // The second run never re-selects the row, so the marker is untouched.
      expect(new Date(afterSecond.commission_rate_missing_at).getTime()).toBe(new Date(firstMarker).getTime());
      ({ rows: commissions } = await pool.query(
        `SELECT id FROM affiliate_commissions WHERE order_id = $1`, [nullOrderId]
      ));
      expect(commissions).toHaveLength(0);
      // Exactly one deduped incident for the program, recorded on the first run.
      const { rows: incidents } = await pool.query(
        `SELECT id FROM incident_log WHERE dedupe_key = $1`, [`affiliate-program-null-rate:${nullProgramId}`]
      );
      expect(incidents).toHaveLength(1);
    } finally {
      if (nullOrderId) await pool.query(`DELETE FROM marketplace_order_items WHERE order_id = $1`, [nullOrderId]);
      if (nullOrderId) await pool.query(`DELETE FROM marketplace_orders WHERE id = $1`, [nullOrderId]);
      if (nullProgramId) await pool.query(`DELETE FROM affiliate_programs WHERE id = $1`, [nullProgramId]);
      if (nullCartId) await pool.query(`DELETE FROM shopping_carts WHERE id = $1`, [nullCartId]);
      if (nullProductId) await pool.query(`DELETE FROM marketplace_products WHERE id = $1`, [nullProductId]);
      if (nullProgramId) await pool.query(`DELETE FROM incident_log WHERE dedupe_key = $1`, [`affiliate-program-null-rate:${nullProgramId}`]);
    }
  });
});

