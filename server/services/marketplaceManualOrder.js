'use strict';

// Batch B: a manual outside payment at checkout is a FULL order
// record, not an orderless payment request. The parent order and
// its seller suborder(s) are created pending with stock reserved;
// seller confirmation moves the parent to paid and commits stock;
// cancellation/expiry cancels it and releases stock. OxSteed never
// holds or guarantees the outside money: guarantee_status is
// 'not_guaranteed' in the schema and in every API surface, and no
// guarantee badge may render for these orders. Proof fingerprints
// (hashes only) stop the same proof backing two orders.

const crypto = require('crypto');
const marketplaceShippingPaths = require('../security/marketplaceOrderShippingPaths');
const { AppError } = require('../middleware/errorHandler');
const {
  planSuborders, createSubordersInTransaction, suborderIdForSeller,
  proofFingerprints, assertManualProofNotDuplicate,
} = require('./marketplaceSuborders');
const { reserveStockForOrder, commitStockForOrder, releaseStockForOrder } =
  require('./marketplaceStock');

async function createManualOrderInTransaction(client, {
  paymentRequest, userId, priced, discountCents = 0,
  provider, confirmationCode, proofLink,
}) {
  const { rows: [existing] } = await client.query(
    'SELECT * FROM marketplace_manual_payments WHERE payment_request_id = $1',
    [paymentRequest.id]);
  if (existing) {
    const replayPrints = proofFingerprints({
      proofLink, confirmationCode, provider,
      payerId: userId, payeeId: paymentRequest.payee_id,
      amountMinor: Number(paymentRequest.amount_cents), currencyCode: 'USD',
    });
    if (Number(existing.amount_minor) !== Number(paymentRequest.amount_cents)
      || (replayPrints.proofFingerprint
        && existing.proof_fingerprint !== replayPrints.proofFingerprint)
      || (replayPrints.confirmationFingerprint
        && existing.confirmation_fingerprint !== replayPrints.confirmationFingerprint)) {
      throw new AppError(
        'This payment record was already created with different terms',
        409, 'checkout_manual_replay_conflict');
    }
    return existing;
  }
  const amountMinor = Number(paymentRequest.amount_cents);
  const fingerprints = proofFingerprints({
    proofLink, confirmationCode, provider,
    payerId: userId, payeeId: paymentRequest.payee_id,
    amountMinor, currencyCode: 'USD',
  });
  await assertManualProofNotDuplicate(client, {
    ...fingerprints, excludePaymentRequestId: paymentRequest.id,
  });
  const shippingPathKeys = marketplaceShippingPaths.prepareWriter();
  const fulfillment = priced.fulfillment || { method: 'shipping', shippingAddress: {} };
  const pickupCode = fulfillment.method === 'pickup'
    ? String(crypto.randomInt(100000, 1000000)) : null;
  const { rows: [order] } = await client.query(
    `INSERT INTO marketplace_orders
       (customer_id, cart_id, total_cents, subtotal_cents, tax_cents, shipping_cents,
        discount_cents, status, shipping_address, fulfillment_method,
        pickup_code, pickup_window_start, pickup_window_end,
        platform_fee_cents, currency_code, payment_method)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8,$9,$10,$11,$12,0,'USD','manual_direct')
     RETURNING id`,
    [userId, paymentRequest.source_id, amountMinor, priced.subtotalCents,
      priced.taxCents, priced.shippingCents, discountCents,
      JSON.stringify(fulfillment.shippingAddress || {}), fulfillment.method,
      pickupCode, fulfillment.pickupWindowStart || null,
      fulfillment.pickupWindowEnd || null]);
  await marketplaceShippingPaths.insertAfterOrder(client, order.id, userId, shippingPathKeys);
  const plan = planSuborders({
    lines: priced.lines,
    subtotalCents: priced.subtotalCents, taxCents: priced.taxCents,
    shippingCents: priced.shippingCents, discountCents,
    manualPaidMinor: amountMinor,
  });
  const created = await createSubordersInTransaction(
    client, { orderId: order.id, plan });
  for (const line of priced.lines) {
    await client.query(
      `INSERT INTO marketplace_order_items
         (order_id, product_id, quantity, unit_price_cents, total_price_cents, suborder_id)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [order.id, line.productId, line.quantity, line.unitPriceCents,
        line.totalPriceCents,
        suborderIdForSeller(created, line.sellerBusinessId)]);
  }
  await reserveStockForOrder(client, order.id, priced.lines.map((l) => ({
    product_id: l.productId, quantity: l.quantity,
  })));
  let manual;
  try {
    const { rows: [row] } = await client.query(
      `INSERT INTO marketplace_manual_payments
         (payment_request_id, order_id, payer_id, payee_id, provider,
          amount_minor, currency_code, guarantee_status, status,
          proof_fingerprint, confirmation_fingerprint)
       VALUES ($1,$2,$3,$4,$5,$6,'USD','not_guaranteed','pending_confirmation',$7,$8)
       RETURNING *`,
      [paymentRequest.id, order.id, userId, paymentRequest.payee_id,
        provider || null, amountMinor,
        fingerprints.proofFingerprint, fingerprints.confirmationFingerprint]);
    manual = row;
  } catch (err) {
    if (err && err.code === '23505') {
      throw new AppError(
        'This payment proof was already used for another order',
        409, 'checkout_manual_duplicate_proof');
    }
    throw err;
  }
  await client.query(
    `UPDATE main_app_payment_requests
        SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb, updated_at = NOW()
      WHERE id = $1`,
    [paymentRequest.id, JSON.stringify({
      marketplaceOrderId: String(order.id),
      guaranteeStatus: 'not_guaranteed',
      paymentGuaranteed: false,
    })]);
  return manual;
}

async function findManualByPaymentRequest(client, paymentRequestId) {
  const { rows: [row] } = await client.query(
    'SELECT * FROM marketplace_manual_payments WHERE payment_request_id = $1 FOR UPDATE',
    [paymentRequestId]);
  return row || null;
}

// Seller confirmed receipt: parent pending -> paid, stock commits,
// transaction record lands. The money itself stayed outside
// OxSteed; confirmation is the seller's word, not a guarantee.
async function confirmManualOrderInTransaction(client, { paymentRequest, actorUserId }) {
  const manual = await findManualByPaymentRequest(client, paymentRequest.id);
  if (!manual) return null; // legacy orderless record
  if (manual.status === 'confirmed') return manual;
  if (manual.status !== 'pending_confirmation') {
    throw new AppError('This manual payment record is no longer confirmable',
      409, 'checkout_manual_not_confirmable');
  }
  const { rows: paid } = await client.query(
    `UPDATE marketplace_orders
        SET status = 'paid', updated_at = CURRENT_TIMESTAMP,
            completed_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND status = 'pending' RETURNING id`,
    [manual.order_id]);
  if (!paid.length) {
    throw new AppError('Manual order state changed while confirming',
      409, 'order_state_conflict');
  }
  await commitStockForOrder(client, manual.order_id);
  await client.query(
    `INSERT INTO marketplace_transactions
       (order_id, payment_intent_id, amount_cents, currency, status, completed_at)
     VALUES ($1,$2,$3,'usd','succeeded',CURRENT_TIMESTAMP)
     ON CONFLICT (payment_intent_id) DO NOTHING`,
    [manual.order_id, `manual:${paymentRequest.id}`, manual.amount_minor]);
  const { rows: [updated] } = await client.query(
    `UPDATE marketplace_manual_payments
        SET status = 'confirmed', confirmed_by_user_id = $2, confirmed_at = NOW(),
            updated_at = NOW()
      WHERE id = $1 RETURNING *`,
    [manual.id, actorUserId]);
  return updated;
}

async function cancelManualOrderInTransaction(client, {
  paymentRequest, status = 'cancelled',
}) {
  const manual = await findManualByPaymentRequest(client, paymentRequest.id);
  if (!manual) return null;
  if (manual.status === status) return manual;
  if (manual.status !== 'pending_confirmation') return manual;
  const { rows: cancelled } = await client.query(
    `UPDATE marketplace_orders
        SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND status = 'pending' RETURNING id`,
    [manual.order_id]);
  if (cancelled.length) await releaseStockForOrder(client, manual.order_id);
  const { rows: [updated] } = await client.query(
    `UPDATE marketplace_manual_payments
        SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
    [manual.id, status]);
  return updated;
}

// Proof added/replaced after creation (submit-proof, confirm):
// same duplicate rule, fingerprints move with the record.
async function updateManualProofInTransaction(client, {
  paymentRequest, provider, confirmationCode, proofLink,
}) {
  const manual = await findManualByPaymentRequest(client, paymentRequest.id);
  if (!manual) return null;
  const fingerprints = proofFingerprints({
    proofLink, confirmationCode,
    provider: provider || manual.provider,
    payerId: manual.payer_id, payeeId: manual.payee_id,
    amountMinor: manual.amount_minor, currencyCode: manual.currency_code,
  });
  await assertManualProofNotDuplicate(client, {
    ...fingerprints, excludePaymentRequestId: paymentRequest.id,
  });
  try {
    const { rows: [updated] } = await client.query(
      `UPDATE marketplace_manual_payments
          SET proof_fingerprint = COALESCE($2, proof_fingerprint),
              confirmation_fingerprint = COALESCE($3, confirmation_fingerprint),
              updated_at = NOW()
        WHERE id = $1 RETURNING *`,
      [manual.id, fingerprints.proofFingerprint, fingerprints.confirmationFingerprint]);
    return updated;
  } catch (err) {
    if (err && err.code === '23505') {
      throw new AppError(
        'This payment proof was already used for another order',
        409, 'checkout_manual_duplicate_proof');
    }
    throw err;
  }
}

module.exports = {
  updateManualProofInTransaction,
  createManualOrderInTransaction,
  confirmManualOrderInTransaction,
  cancelManualOrderInTransaction,
  findManualByPaymentRequest,
};
