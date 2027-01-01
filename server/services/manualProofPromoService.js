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
const { quoteCheckoutTax, assertCollectibleTax } = require('./checkoutTaxEngine');
const { quoteCheckoutShipping } = require('./shippingService');
const { buildPickupLocations, PICKUP_JOIN, PICKUP_COLUMNS } = require('./checkoutPickupLocations');
const { assertUsdCheckoutCurrency, assertUsdCheckoutItems } = require('./marketplaceCheckoutCurrency');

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
  assertUsdCheckoutCurrency(cart.rows[0].currency);
  const items = await db.query(
    `SELECT sci.*, mp.id as product_id, mp.price_cents, mp.currency AS product_currency, mp.category,
            mp.business_product_id, mp.source_business_id,
            mp.is_active, mp.is_available, mp.is_digital, ${PICKUP_COLUMNS}
       FROM shopping_cart_items sci
       JOIN marketplace_products mp ON sci.product_id = mp.id
       ${PICKUP_JOIN}
      WHERE sci.cart_id = $1`,
    [cartId]);
  if (!items.rows.length) throw manualError('promo_manual_cart_empty', 'Cart is empty', 400);
  assertUsdCheckoutItems(items.rows);
  await require('./sharedCartCheckout').validateApprovedSharedCartCheckout(db,{cartId,payerId:userId,items:items.rows,manual:true});
  const variantRows=await require('./marketplaceVariants').applySelections(db,items.rows);
  if(variantRows.some(i=>i.business_variant_id))throw manualError('marketplace_variant_manual_unavailable','Selected variants require the independently verified card checkout');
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
  // D-3169 + batch A: same fail-closed, funding-source tax as card
  // checkout. This first quote is collectible-only (estimate-only
  // cross-border Haiti, digital Haiti, and unknown seller TCA status
  // refuse); evaluateManualProofPromo re-quotes with the promo
  // funding source so seller-funded discounts tax the net base.
  const taxLines = repriced.map((item) => ({
    amountCents: item.quantity
      * (item.adjusted_price_cents != null ? item.adjusted_price_cents : item.price_cents),
    sellerCountry: item.pickup_country || null,
    sellerTcaRegistered: item.pickup_tca_registered ?? null,
    isDigital: item.is_digital === true,
  }));
  let taxDestination; let shipping;let shippingPolicyVersion=null;
  if (fulfillment.method === 'shipping') {
    taxDestination = fulfillment.shippingAddress;
    const quote=await quoteCheckoutShipping(db,fulfillment.shippingAddress,items.rows.length,0);shipping=quote.amountCents;shippingPolicyVersion=quote.policyVersion;
  } else {
    if (!buildPickupLocations(items.rows).pickupAvailable) {
      throw manualError('promo_manual_pickup_unavailable', 'Pickup location is not available for this order');
    }
    const jurisdictions = [...new Set(buildPickupLocations(items.rows).locations.map((l) =>
      `${String(l.address.country || '').toUpperCase()}:${String(l.address.state || '').toUpperCase()}`))];
    if (jurisdictions.length !== 1) {
      throw manualError('checkout_tax_unavailable', 'Pickup tax cannot be calculated for these sellers yet');
    }
    const [country, state] = jurisdictions[0].split(':');
    taxDestination = { country, state };
    shipping = 0;
  }
  const taxSnapshot = assertCollectibleTax(
    quoteCheckoutTax({ lines: taxLines, destination: taxDestination }));
  const tax = taxSnapshot.taxCents;
  return {
    fulfillment, subtotalCents: subtotal, taxCents: tax, taxSnapshot,
    taxLines, taxDestination, shippingCents: shipping, shippingPolicyVersion,
    totalCents: subtotal + tax + shipping,
    eligibleCategories: items.rows.map((i) => i.category).filter(Boolean),
    eligibleProductIds: items.rows.map((i) => i.product_id),
    eligibleLines,
    lines: repriced.map((i) => {
      const unit = i.adjusted_price_cents != null ? i.adjusted_price_cents : i.price_cents;
      return {
        productId: i.product_id, quantity: i.quantity,
        unitPriceCents: unit, totalPriceCents: i.quantity * unit,
        sellerBusinessId: i.source_business_id ?? null,
        sellerOwnerId: i.pickup_owner_id ?? null,
      };
    }),
    sellerBusinessIds: [...new Set(items.rows.map((i) => i.source_business_id).filter((v) => v != null))],
    allItemsHaveSeller: items.rows.every((i) => i.source_business_id != null),
    sellerOwnerIds: [...new Set(items.rows.map((i) => i.pickup_owner_id).filter(Boolean).map(String))],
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
  const taxSnapshot = assertCollectibleTax(quoteCheckoutTax({
    lines: priced.taxLines, destination: priced.taxDestination,
    promoDiscountCents: evaluation.discountCents,
    promoFundedBy: evaluation.fundedBy,
  }));
  priced.taxSnapshot = taxSnapshot;
  priced.taxCents = taxSnapshot.taxCents;
  priced.totalCents = priced.subtotalCents + taxSnapshot.taxCents + priced.shippingCents;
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
