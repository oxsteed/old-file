'use strict';

// Internal, unmounted review of one single-seller sale. Never use this as a
// dispatch, collection or payout authorization. All evidence is server-read.
// No provider request, state change, inferred FX or seller balance.
const { withTransaction } = require('../../utils/transaction');
const { assertUsdCheckoutCurrency } = require('../../services/marketplaceCheckoutCurrency');
const { reconcileOrderAllocations } = require('../../services/marketplaceSuborders');
const { fail, uuid } = require('../../services/warehouseCustodyInput');

const SALE = `
  SELECT o.status, o.currency_code, o.subtotal_cents, o.tax_cents, o.shipping_cents,
    o.discount_cents, o.total_cents, o.bonus_paid_minor, o.credit_paid_minor,
    s.id AS child_id, s.status AS child_status, s.currency_code AS child_currency,
    (o.payment_method IS NOT NULL AND o.payment_method <> 'card'
      OR s.manual_paid_minor <> 0 OR EXISTS (
        SELECT 1 FROM marketplace_manual_payments m WHERE m.order_id = o.id
      )) AS other_payment,
    EXISTS (SELECT 1 FROM marketplace_credit_allocations a WHERE a.order_id = o.id) AS has_credit,
    EXISTS (SELECT 1 FROM order_return_requests r WHERE r.order_id = o.id
      AND r.status NOT IN ('declined','cancelled')) AS has_returns,
    EXISTS (SELECT 1 FROM marketplace_transaction_refunds r
      WHERE r.order_id = o.id OR r.transaction_id IN (
        SELECT id FROM marketplace_transactions WHERE order_id = o.id
      )) AS has_refunds
  FROM marketplace_orders o
  JOIN marketplace_suborders s ON s.order_id = o.id
  JOIN businesses b ON b.id = s.seller_business_id AND b.user_id = s.seller_owner_id
    AND b.is_active AND b.deleted_at IS NULL
  JOIN users u ON u.id = b.user_id AND u.is_active AND u.deleted_at IS NULL
  WHERE o.id = $1 AND b.id = $2 AND u.id = $3 AND upper(trim(u.country)) = $4
    AND NOT EXISTS (SELECT 1 FROM marketplace_suborders other
                    WHERE other.order_id = o.id AND other.id <> s.id)`;

const CHARGES = `
  SELECT t.status, t.currency, t.amount_cents, t.refunded_amount_cents,
    completed_at IS NOT NULL AS completed,
    payment_intent_id ~ '^pi_[A-Za-z0-9]+$' AS card_reference,
    (coalesce(t.metadata ? 'externalDisputeIds', false) OR EXISTS (
      SELECT 1 FROM stripe_chargebacks cb WHERE cb.stripe_payment_intent_id=t.payment_intent_id
    )) AS dispute_flag,
    r.settled, r.pending, r.invalid, r.duplicate
  FROM marketplace_transactions t
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(amount_cents) FILTER (WHERE status='succeeded'),0)::text AS settled,
      count(*) FILTER (WHERE status='pending') > 0 AS pending,
      count(*) <> count(DISTINCT idempotency_key)
        OR count(provider_refund_id) <> count(DISTINCT provider_refund_id) AS duplicate,
      count(*) FILTER (WHERE order_id <> t.order_id OR transaction_id <> t.id
        OR payment_intent_id <> t.payment_intent_id OR amount_cents <= 0
        OR nullif(trim(idempotency_key),'') IS NULL
        OR (status='succeeded' AND (settled_at IS NULL OR nullif(trim(provider_refund_id),'') IS NULL))
      ) > 0 AS invalid
    FROM marketplace_transaction_refunds
    WHERE order_id=t.order_id OR transaction_id=t.id
  ) r
  WHERE t.order_id = $1 LIMIT 2`;

const LINES = `
  WITH ordered AS (
    SELECT l.product_id, sum(l.quantity) AS quantity, sum(l.total_price_cents) AS total,
      bool_and(l.suborder_id IS NOT DISTINCT FROM $2 AND l.quantity > 0 AND l.unit_price_cents > 0
        AND l.total_price_cents = l.quantity::numeric * l.unit_price_cents) AS linked
    FROM marketplace_order_items l WHERE l.order_id = $1 GROUP BY l.product_id
  ), committed AS (
    SELECT product_id, quantity, status, catalog_stock_applied_at
      FROM marketplace_stock_reservations WHERE order_id = $1
  ), variant_changes AS (
    SELECT v.product_id, h.variant_id,
      sum(-h.quantity_change::bigint) FILTER (WHERE h.change_type='sale') AS sold,
      sum(h.quantity_change::bigint) FILTER (WHERE h.change_type='return') AS returned,
      bool_and((h.change_type='sale' AND h.quantity_change<0)
        OR (h.change_type='return' AND h.quantity_change>0)) AS valid
    FROM business_product_stock_history h
    LEFT JOIN business_product_variants v ON v.id = h.variant_id
    WHERE h.reference_type = 'marketplace_order' AND h.reference_id = $1::bigint::text
    GROUP BY v.product_id, h.variant_id
  ), deductions AS (
    SELECT product_id, sum(sold) AS sold,
      bool_and(valid AND returned IS NULL) AS sales_only,
      bool_and(valid AND sold IS NOT NULL AND returned IS NOT NULL AND sold=returned) AS restored
    FROM variant_changes GROUP BY product_id
  )
  SELECT sum(o.total)::text AS subtotal, count(*)::int AS products,
    bool_and(o.linked IS TRUE AND p.id IS NOT NULL AND mp.is_digital IS FALSE
      AND mp.currency IS NOT DISTINCT FROM 'USD' AND r.quantity = o.quantity
      AND CASE $4::text
        WHEN 'cancelled' THEN r.status='released' AND r.catalog_stock_applied_at IS NULL AND d.product_id IS NULL
        WHEN 'refunded' THEN r.status='restocked' AND r.catalog_stock_applied_at IS NOT NULL
          AND d.restored AND d.sold=o.quantity
        ELSE r.status='committed' AND r.catalog_stock_applied_at IS NOT NULL AND d.sales_only AND d.sold=o.quantity
      END IS TRUE AND r.product_id IS NOT NULL) AS accounted
  FROM ordered o FULL JOIN committed r ON r.product_id = o.product_id
  LEFT JOIN marketplace_products mp ON mp.id = o.product_id AND mp.source = 'business'
    AND mp.source_business_id = $3
  LEFT JOIN business_products p ON p.id = mp.business_product_id AND p.business_id = $3
    AND p.marketplace_product_id = mp.id
  FULL JOIN deductions d ON d.product_id = p.id`;

function minor(value) {
  if (typeof value === 'string' && /^(0|[1-9]\d{0,18})$/.test(value)
      && BigInt(value) <= 9223372036854775807n) return BigInt(value);
  if (Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  fail('invalid_order_amount', 409);
}

// A completed local card row is evidence of a recorded charge only. External
// refunds can raise the cumulative counter without a matching refund row.
function reviewCard(charges, orderStatus, total, issues) {
  if (charges.length !== 1) {
    issues.push('charge_unconfirmed');
    return 'ambiguous_or_missing';
  }
  const [tx] = charges;
  assertUsdCheckoutCurrency(tx.currency);
  const amount = minor(tx.amount_cents);
  const refunded = minor(tx.refunded_amount_cents);
  if (tx.pending) issues.push('refund_pending');
  if (tx.dispute_flag) issues.push('dispute_review');
  if (tx.invalid || tx.duplicate || minor(tx.settled) !== refunded || refunded > amount) {
    issues.push('refund_mismatch');
  }
  if (!tx.card_reference || amount !== total || amount === 0n) {
    issues.push('charge_unconfirmed');
    return 'unconfirmed';
  }
  if (orderStatus === 'cancelled' && tx.status === 'canceled' && !tx.completed && !refunded) {
    return 'cancelled';
  }
  if (orderStatus === 'cancelled') issues.push('cancel_payment_conflict');
  if (tx.completed && tx.status === 'refunded' && refunded === amount) {
    if (orderStatus !== 'refunded') issues.push('refund_state_mismatch');
    return 'fully_refunded';
  }
  if (orderStatus === 'refunded') issues.push('refund_state_mismatch');
  if (!tx.completed || tx.status !== 'succeeded' || refunded >= amount) {
    issues.push('charge_unconfirmed');
    return 'unconfirmed';
  }
  if (refunded) return 'partially_refunded';
  return 'succeeded';
}

async function inspect(pool, actor, orderId) {
  if (typeof orderId !== 'string' || !/^[1-9]\d{0,18}$/.test(orderId)
      || BigInt(orderId) > 9223372036854775807n) fail();
  if (!Number.isSafeInteger(actor?.businessId) || actor.businessId < 1 || actor.businessId > 2147483647
      || typeof actor.country !== 'string' || !/^[A-Z]{2}$/.test(actor.country)) fail('scope', 404);
  const scope = [orderId, actor.businessId, uuid(actor.userId), actor.country];
  return withTransaction(pool, async db => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    const { rows } = await db.query(SALE, scope);
    if (rows.length !== 1) fail('scope', 404);
    const o = rows[0];
    const issues = [];
    assertUsdCheckoutCurrency(o.currency_code);
    assertUsdCheckoutCurrency(o.child_currency);
    if (!['paid','processing','completed'].includes(o.status) || o.child_status !== o.status) issues.push('order_not_paid');
    if (o.has_refunds !== false) issues.push('refund_review');
    if (o.has_returns !== false) issues.push('return_review');
    const total = minor(o.total_cents);
    const subtotal = minor(o.subtotal_cents);
    if (total === 0n || subtotal + minor(o.tax_cents) + minor(o.shipping_cents)
        - minor(o.discount_cents) !== total) issues.push('order_total_mismatch');

    // Never treat a manual confirmation, a wallet hold or a zero-value
    // transaction marker as a captured card. Leave these to their own rails.
    let cardState = 'other_tender';
    if (o.other_payment !== false || o.has_credit !== false
        || minor(o.credit_paid_minor ?? 0) || minor(o.bonus_paid_minor ?? 0)) {
      issues.push('separate_tender_review');
    } else {
      const result = await reconcileOrderAllocations(db, orderId);
      const child = result.children?.[0];
      const fields = ['subtotal_cents', 'tax_cents', 'shipping_cents', 'discount_cents', 'total_cents'];
      if (result.legacy || result.discrepancies.length || result.children?.length !== 1
          || child.id !== o.child_id || fields.some(field => minor(child[field]) !== minor(o[field]))
          || minor(child.bonus_paid_minor) || minor(child.credit_paid_minor)) issues.push('allocation_mismatch');
      const { rows: charges } = await db.query(CHARGES, [orderId]);
      cardState = reviewCard(charges, o.status, total, issues);
    }
    const { rows: [lines] } = await db.query(LINES, [orderId, o.child_id, actor.businessId, o.status]);
    if (!lines?.products || lines.accounted !== true || minor(lines.subtotal) !== subtotal) {
      issues.push('catalog_deduction_mismatch');
    }

    // Neither a product-level reservation nor a stock-history deduction
    // binds the customer's selected variant to a facility or payout.
    return { issues, cardState, orderStatus: o.status,
      unverified: ['variant_and_site_assignment', 'station_collection', 'merchant_settlement'] };
  }, 'merchant_order_review');
}

module.exports = { inspect };
