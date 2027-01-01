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
const {parseFulfillment}=require('./checkoutFulfillment');
const {
  planSuborders, createSubordersInTransaction, suborderIdForSeller,
  proofFingerprints, assertManualProofNotDuplicate,
} = require('./marketplaceSuborders');
const { reserveStockForOrder, commitStockForOrder, releaseStockForOrder } =
  require('./marketplaceStock');

// Accepted outside-payment records can be replayed only by their original
// requester, same cart, exact amount/fulfillment and exact proof identity.
// Repricing here would misstate a payment the buyer already recorded.
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
const sameDate=(a,b)=>!a&&!b||Boolean(a&&b&&new Date(a).getTime()===new Date(b).getTime());
async function findManualCheckoutReplay(db,{userId,idempotencyKey,cartId,amountCents,body,promoCode,provider,proofLink,confirmationCode}){
  const {rows:[r]}=await db.query(`SELECT pr.*,m.order_id AS replay_order_id,m.proof_fingerprint,m.confirmation_fingerprint,
    m.amount_minor AS replay_amount,o.customer_id AS order_customer_id,o.cart_id AS order_cart_id,o.total_cents AS replay_total,
    o.shipping_address AS replay_address,o.fulfillment_method AS replay_fulfillment,
    o.pickup_window_start AS replay_window_start,o.pickup_window_end AS replay_window_end
    FROM main_app_payment_requests pr
    LEFT JOIN marketplace_manual_payments m ON m.payment_request_id=pr.id
    LEFT JOIN marketplace_orders o ON o.id=m.order_id
    WHERE pr.requester_id=$1 AND pr.idempotency_key=$2`,[userId,idempotencyKey]);
  if(!r)return null;
  const fulfillment=parseFulfillment(body),prints=proofFingerprints({proofLink,confirmationCode,provider,payerId:userId,payeeId:r.payee_id,amountMinor:amountCents,currencyCode:'USD'});
  if(!r.replay_order_id||String(r.payer_id)!==String(userId)||String(r.order_customer_id)!==String(userId)
   ||String(r.source_id)!==String(cartId)||String(r.order_cart_id)!==String(cartId)||r.source_type!=='other'||r.settlement_mode!=='manual_direct'||r.currency_code!=='USD'
   ||Number(r.amount_cents)!==amountCents||Number(r.replay_amount)!==amountCents||Number(r.replay_total)!==amountCents
   ||r.metadata?.checkoutCart!==true||String(r.metadata?.promoCode||'').toUpperCase()!==String(promoCode||'').toUpperCase()
   ||String(r.external_provider||'')!==String(provider||'')||(!prints.proofFingerprint&&!prints.confirmationFingerprint)
   ||(r.proof_fingerprint||null)!==prints.proofFingerprint||(r.confirmation_fingerprint||null)!==prints.confirmationFingerprint
   ||fulfillment.error||r.replay_fulfillment!==fulfillment.method
   ||JSON.stringify(canonical(r.replay_address||{}))!==JSON.stringify(canonical(fulfillment.shippingAddress||{}))
   ||!sameDate(r.replay_window_start,fulfillment.pickupWindowStart)||!sameDate(r.replay_window_end,fulfillment.pickupWindowEnd))
   throw new AppError('This payment record was already created with different terms',409,'checkout_manual_replay_conflict');
  return r;
}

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
        platform_fee_cents, currency_code, payment_method,shipping_policy_version)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8,$9,$10,$11,$12,0,'USD','manual_direct',$13)
     RETURNING id`,
    [userId, paymentRequest.source_id, amountMinor, priced.subtotalCents,
      priced.taxCents, priced.shippingCents, discountCents,
      JSON.stringify(fulfillment.shippingAddress || {}), fulfillment.method,
      pickupCode, fulfillment.pickupWindowStart || null,
      fulfillment.pickupWindowEnd || null,priced.shippingPolicyVersion??null]);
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
  findManualCheckoutReplay,
  updateManualProofInTransaction,
  createManualOrderInTransaction,
  confirmManualOrderInTransaction,
  cancelManualOrderInTransaction,
  findManualByPaymentRequest,
};
