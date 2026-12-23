'use strict';

/**
 * D-2581: manual payment proof at marketplace checkout, composed with
 * the shared promo ledger. Before this, recording an outside payment
 * ignored any promo code entirely: the amount was the undiscounted
 * session total, no usage slot was consumed, and no ledger proved who
 * funded a discount the buyer believed they had. Now a manual proof
 * that names a promo is priced server-side from the buyer's own cart
 * (same subtotal, dynamic pricing, tax, and shipping as card
 * checkout), the recorded amount must equal the discounted total,
 * and the promo is RESERVED in promo_redemptions in the same
 * transaction as the payment request. It redeems only when the proof
 * is confirmed and releases if the record is cancelled, so an
 * unconfirmed proof can never consume a code for free and a confirmed
 * one can never be reused. Money fails closed: any mismatch between
 * the client amount, the cart, and the priced terms refuses the
 * record instead of recording unpriced terms.
 */

const { AppError } = require('../middleware/errorHandler');
const promoRedemption = require('./promoRedemptionService');
const { parseFulfillment } = require('./checkoutFulfillment');
const { calculateTax } = require('./taxService');
const { calculateShipping } = require('./shippingService');

const MANUAL_PROOF_PROMO_TTL_DAYS = 7;

function manualError(code, message, status = 409) {
  return new AppError(message, status, code);
}

function manualProofReference(paymentRequestId) {
  return `manual-proof:${paymentRequestId}`;
}

/**
 * Price the buyer's cart exactly as card checkout does. Returns the
 * priced terms or throws a promo_manual_* / validation AppError.
 */
async function priceManualProofCart(db, { userId, cartId, body }) {
  const fulfillment = parseFulfillment(body || {});
  if (fulfillment.error) {
    throw manualError('promo_manual_fulfillment_invalid',
      'Choose shipping with a complete address, or pickup, before recording a manual payment with a promo code', 400);
  }
  const cart = await db.query(
    'SELECT * FROM shopping_carts WHERE id = $1 AND helper_id = $2', [cartId, userId]);
  if (!cart.rows.length) throw manualError('promo_manual_cart_not_found', 'Cart not found', 404);
  const items = await db.query(
    `SELECT sci.*, mp.id as product_id, mp.price_cents, mp.category,
            mp.business_product_id, mp.source_business_id,
            mp.is_active, mp.is_available
       FROM shopping_cart_items sci
       JOIN marketplace_products mp ON sci.product_id = mp.id
      WHERE sci.cart_id = $1`,
    [cartId]);
  if (!items.rows.length) throw manualError('promo_manual_cart_empty', 'Cart is empty', 400);
  if (items.rows.some((item) => item.is_active !== true || item.is_available !== true)) {
    throw manualError('promo_manual_cart_unavailable', 'Some items are no longer available');
  }
  const { applyDynamicPricingToCartItems } = require('./checkoutPricing');
  const repriced = await applyDynamicPricingToCartItems({ items: items.rows, customerId: userId });
  let subtotal = 0;
  const eligibleLines = [];
  for (const item of repriced) {
    const unit = item.adjusted_price_cents != null ? item.adjusted_price_cents : item.price_cents;
    subtotal += item.quantity * unit;
    eligibleLines.push({ category: item.category, productId: item.product_id, amountCents: item.quantity * unit });
  }
  const tax = calculateTax(subtotal, fulfillment.shippingAddress || {});
  const shipping = fulfillment.method === 'shipping'
    ? calculateShipping(fulfillment.shippingAddress, items.rows.length, 0) : 0;
  return {
    fulfillment, subtotalCents: subtotal, taxCents: tax, shippingCents: shipping,
    totalCents: subtotal + tax + shipping,
    eligibleCategories: items.rows.map((i) => i.category).filter(Boolean),
    eligibleProductIds: items.rows.map((i) => i.product_id),
    eligibleLines,
  };
}

/**
 * Evaluate the promo against the priced cart and prove the recorded
 * amount is the discounted total. Read-only; the reserve re-evaluates
 * under the code row lock inside the payment-request transaction and
 * must match this discount or the whole record rolls back.
 */
async function evaluateManualProofPromo(db, { userId, cartId, body, code, amountCents }) {
  const priced = await priceManualProofCart(db, { userId, cartId, body });
  const evaluation = await promoRedemption.evaluatePromo(db, {
    code, userId, surface: 'marketplace', currency: 'USD',
    grossCents: priced.subtotalCents, fundableCents: priced.subtotalCents,
    eligibleCategories: priced.eligibleCategories,
    eligibleProductIds: priced.eligibleProductIds,
    eligibleLines: priced.eligibleLines,
  });
  const discountedTotalCents = priced.totalCents - evaluation.discountCents;
  if (Number(amountCents) !== discountedTotalCents) {
    throw manualError('promo_manual_amount_mismatch',
      'The recorded amount must equal the discounted checkout total');
  }
  return { priced, evaluation, discountedTotalCents };
}

/**
 * Reserve inside the payment-request transaction (onCreate). A replay
 * of the same idempotency key returns the existing request: the
 * reserve is idempotent per request and the terms must still match,
 * otherwise the replay is a conflict, never a second discount.
 */
async function reserveManualProofPromo(client, { userId, paymentRequest, code, priced, evaluation }) {
  const referenceId = manualProofReference(paymentRequest.id);
  const meta = paymentRequest.metadata && typeof paymentRequest.metadata === 'object'
    ? paymentRequest.metadata : {};
  if (meta.promoCode && String(meta.promoCode).toUpperCase() !== String(evaluation.code).toUpperCase()) {
    throw manualError('promo_manual_replay_conflict',
      'This payment record was already created with different promo terms');
  }
  const reservation = await promoRedemption.reservePromo(client, {
    code, userId, surface: 'marketplace', referenceId,
    idempotencyKey: `marketplace:${referenceId}:promo`,
    currency: 'USD', grossCents: priced.subtotalCents,
    fundableCents: priced.subtotalCents,
    eligibleCategories: priced.eligibleCategories,
    eligibleProductIds: priced.eligibleProductIds,
    eligibleLines: priced.eligibleLines,
    providerReference: referenceId,
    adjustmentKind: 'manual_proof_reserve',
    adjustmentReason: 'manual_proof_pending',
    adjustmentSourceReference: String(paymentRequest.id),
  });
  if (reservation.discountCents !== evaluation.discountCents) {
    throw manualError('promo_manual_terms_changed',
      'Promo terms changed; review your order again');
  }
  return reservation;
}

/** Confirm: the held promo redeems with the confirmed proof. */
async function redeemManualProofPromo(client, { paymentRequest, actorUserId }) {
  const meta = paymentRequest.metadata && typeof paymentRequest.metadata === 'object'
    ? paymentRequest.metadata : {};
  if (!meta.promoCode) return 0;
  const transitioned = await promoRedemption.markRedeemed(client, {
    surface: 'marketplace',
    referenceId: manualProofReference(paymentRequest.id),
    adjustmentKind: 'manual_proof_redeem',
    adjustmentReason: 'manual_proof_confirmed',
    adjustmentSourceReference: String(paymentRequest.id),
    actorUserId,
  });
  await client.query(
    `UPDATE main_app_payment_requests
        SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb, updated_at = NOW()
      WHERE id = $1`,
    [paymentRequest.id, JSON.stringify({ promoStatus: 'redeemed' })]);
  meta.promoStatus = 'redeemed';
  return transitioned;
}

/** Cancel: the held promo releases its usage slot. */
async function releaseManualProofPromo(client, { paymentRequest, actorUserId }) {
  const meta = paymentRequest.metadata && typeof paymentRequest.metadata === 'object'
    ? paymentRequest.metadata : {};
  if (!meta.promoCode) return 0;
  const released = await promoRedemption.reversePromo(client, {
    surface: 'marketplace',
    referenceId: manualProofReference(paymentRequest.id),
    reason: 'manual_proof_cancelled',
    adjustmentKind: 'manual_proof_release',
    adjustmentSourceReference: String(paymentRequest.id),
    actorUserId,
  });
  await client.query(
    `UPDATE main_app_payment_requests
        SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb, updated_at = NOW()
      WHERE id = $1`,
    [paymentRequest.id, JSON.stringify({ promoStatus: 'released' })]);
  meta.promoStatus = 'released';
  return released;
}

module.exports = {
  MANUAL_PROOF_PROMO_TTL_DAYS, manualProofReference, priceManualProofCart,
  evaluateManualProofPromo, reserveManualProofPromo,
  redeemManualProofPromo, releaseManualProofPromo,
};
