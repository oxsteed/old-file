const marketplaceShippingPaths = require('../security/marketplaceOrderShippingPaths');
const stripe = require('../practice/stripeClient.js').getStripeClient();
const { isPracticeMode } = require('../practice/runtime');
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const logger = require('../utils/logger');
const { sendError, sendValidationError, AppError } = require('../utils/apiError');
const { quoteCheckoutTax, assertCollectibleTax } = require('../services/checkoutTaxEngine');
const promoRedemption = require('../services/promoRedemptionService');
const { quoteCheckoutShipping } = require('../services/shippingService');
const { parseFulfillment } = require('../services/checkoutFulfillment');
const { buildPickupLocations, PICKUP_JOIN, PICKUP_COLUMNS } = require('../services/checkoutPickupLocations');
const { sendOrderConfirmationEmail, sendPaymentReceivedEmail } = require('../services/orderNotificationService');
const { logAdminAction } = require('../services/auditService');
const crypto = require('crypto');
const {
  OutOfStockError,
  reserveStockForOrder,
  assertReusableStockHold,
  releaseStockForOrder,
} = require('../services/marketplaceStock');
const settlement=require('../services/marketplacePaymentSettlement');
const checkoutAttempts=require('../services/marketplaceCheckoutAttempts');
const { resolveCheckoutAttribution } = require('../services/affiliateAttribution');
const { assertUsdCheckoutCurrency, assertUsdCheckoutItems } = require('../services/marketplaceCheckoutCurrency');

// Validate Stripe is configured
const validateStripe = () => {
  if (!stripe) {
    throw new Error('STRIPE_SECRET_KEY environment variable is not configured');
  }
};

function requirePaymentIntentHandoff(paymentIntent) {
  const id = typeof paymentIntent?.id === 'string' ? paymentIntent.id.trim() : '';
  const clientSecret = typeof paymentIntent?.client_secret === 'string'
    ? paymentIntent.client_secret.trim()
    : '';
  const status = typeof paymentIntent?.status === 'string' ? paymentIntent.status.trim() : '';
  if (!id || !clientSecret || !status) {
    throw new AppError(
      'Payment processor returned an unusable payment session',
      503,
      'payment_intent_unavailable'
    );
  }
  return { id, clientSecret, status };
}

// Retiring a pending order (terms changed, unusable intent,
// checkout error) may only cancel the order and restore its
// bonus tender once the PaymentIntent is VERIFIED canceled at
// Stripe. A swallowed cancel failure left a completable intent
// carrying the bonus-reduced charge while the bonus was handed
// back: pay the reduced charge and keep the bonus. A succeeded
// intent is a paid order, never a retire candidate. Anything
// unverifiable throws and leaves order + reserve untouched for
// the expiry reconcile (D-2214).
async function cancelIntentVerified(paymentIntentId) {
  if (!paymentIntentId) return true;
  if (isPracticeMode() && !process.env.STRIPE_SECRET_KEY) return true;
  if (!stripe?.paymentIntents?.cancel) {
    throw new AppError('Payment processor is unavailable; try again shortly', 503, 'payment_intent_unavailable');
  }
  let intent;
  try {
    intent = await stripe.paymentIntents.cancel(paymentIntentId);
  } catch (err) {
    // Cancel refuses a succeeded intent; verify what it is
    // before deciding this order may retire.
    let current = null;
    try {
      current = await stripe.paymentIntents.retrieve(paymentIntentId);
    } catch (_) { /* unverifiable below */ }
    if (current?.status === 'canceled'&&current.id===paymentIntentId) return true;
    if (current?.status === 'succeeded') {
      throw new AppError('This order has already been paid', 409, 'order_already_paid');
    }
    throw new AppError('The previous payment could not be cancelled; try again shortly', 503, 'payment_intent_cancel_unverified');
  }
  if (intent?.status !== 'canceled'||intent.id!==paymentIntentId) {
    throw new AppError('The previous payment could not be cancelled; try again shortly', 503, 'payment_intent_cancel_unverified');
  }
  return true;
}

// D-3170: one tender at a time per cart. Retiring a pending order
// cancels its PaymentIntent VERIFIED at Stripe first, then cancels
// the order, releases stock/promo, and restores Bonus + main Credit
// (hold release or ledger refund) in full. A succeeded intent throws
// order_already_paid; unverifiable throws and nothing retires.
async function retirePendingOrder(pending, reason) {
  await cancelIntentVerified(pending.payment_intent_id || null);
  const retired = await withTransaction(pool, async (client) => {
    const { rows: cancelled } = await client.query(
      `UPDATE marketplace_orders SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND status = 'pending' RETURNING id, customer_id`,
      [pending.id]);
    if (!cancelled.length) return null;
    await client.query(
      `UPDATE marketplace_transactions SET status = 'canceled', updated_at = CURRENT_TIMESTAMP
        WHERE order_id = $1 AND status IN ('requires_payment_method', 'requires_confirmation', 'requires_action', 'processing')`,
      [pending.id]);
    await releaseStockForOrder(client, pending.id);
    await promoRedemption.reversePromo(client, {
      surface: 'marketplace', referenceId: pending.id, reason });
    return cancelled[0];
  });
  if (!retired) return false;
  if (Math.max(0, Number(pending.bonus_paid_minor) || 0) > 0) {
    await require('../services/bonusTenderService').restoreBonusTenderFull({
      userId: retired.customer_id, currencyCode: 'USD',
      referenceType: 'marketplace_order', referenceId: String(pending.id), reason,
    });
  }
  if (Math.max(0, Number(pending.credit_paid_minor) || 0) > 0) {
    await require('../services/marketplaceCreditTender').restoreCreditTender({
      orderId: pending.id, creditPaidMinor: Number(pending.credit_paid_minor), reason });
  }
  return true;
}

async function listPendingOrders(cartId, userId) {
  const { rows } = await pool.query(
    `SELECT o.id, o.total_cents, o.discount_cents, o.bonus_paid_minor, o.tax_cents, o.tax_snapshot,
            o.credit_paid_minor, o.fulfillment_method, o.shipping_address,o.shipping_cents,o.shipping_policy_version,
            o.pickup_window_start, o.pickup_window_end, o.created_at,o.currency_code,o.customer_id,o.cart_id,o.checkout_tender_request_hash,
            mt.payment_intent_id, mt.status AS transaction_status,mt.amount_cents AS transaction_amount,mt.currency AS transaction_currency,
            pr.code AS promo_code
       FROM marketplace_orders o
       LEFT JOIN LATERAL (
         SELECT payment_intent_id, status, amount_cents, currency FROM marketplace_transactions
          WHERE order_id = o.id ORDER BY created_at DESC, id DESC LIMIT 1
       ) mt ON TRUE
       LEFT JOIN promo_redemptions pr
         ON pr.surface = 'marketplace' AND pr.reference_id = o.id::text
        AND pr.status <> 'reversed'
      WHERE o.cart_id = $1 AND o.customer_id = $2 AND o.status = 'pending'
      ORDER BY o.created_at DESC`,
    [cartId, userId]);
  return rows;
}

// Pickup tax jurisdiction: every seller location must agree on one
// country/state, else the tax cannot be priced honestly.
function pickupTaxAddress(items) {
  const pickup = buildPickupLocations(items);
  const jurisdictions = [...new Set(pickup.locations.map((l) =>
    `${String(l.address.country || '').toUpperCase()}:${String(l.address.state || '').toUpperCase()}`))];
  if (jurisdictions.length !== 1) return null;
  const [country, state] = jurisdictions[0].split(':');
  return { country, state };
}

// Batch A: tax lines carry each seller's country, declared Haiti
// TCA status, and digital flag into the funding-source engine; the
// returned snapshot is what the order persists.
function taxLinesFor(items, amounts) {
  return items.map((item, i) => ({
    amountCents: amounts[i],
    sellerCountry: item.pickup_country || null,
    sellerTcaRegistered: item.pickup_tca_registered ?? null,
    isDigital: item.is_digital === true,
  }));
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

async function getCheckoutSession(req, res) {
  try {
    const { cartId } = req.params;
    const userId = req.user?.id;

    if (!userId) return sendError(res, 401, 'Unauthorized');

    const cart = await pool.query(
      'SELECT * FROM shopping_carts WHERE id = $1 AND helper_id = $2',
      [cartId, userId]
    );

    if (!cart.rows.length) return sendError(res, 404, 'Cart not found');
    assertUsdCheckoutCurrency(cart.rows[0].currency);

    const items = await pool.query(
      `SELECT sci.*, mp.name, mp.price_cents, mp.currency AS product_currency, mp.is_active, mp.is_available, mp.business_product_id, mp.category,
              mp.source_business_id, mp.is_digital, ${PICKUP_COLUMNS}
       FROM shopping_cart_items sci
       JOIN marketplace_products mp ON sci.product_id = mp.id
       ${PICKUP_JOIN}
       WHERE sci.cart_id = $1`,
      [cartId]
    );

    if (!items.rows.length) return sendError(res, 400, 'Cart is empty', 'cart_empty');
    assertUsdCheckoutItems(items.rows);
    await require('../services/sharedCartCheckout').validateApprovedSharedCartCheckout(pool,{cartId,payerId:userId,items:items.rows});
    items.rows=await require('../services/marketplaceVariants').applySelections(pool,items.rows);

    // Unavailable lines are named, not a dead end: the session
    // prices the available lines and lists what must be removed;
    // intent creation still refuses until the cart is clean.
    const unavailable = items.rows.filter(item => item.is_active !== true || item.is_available !== true);
    const availableItems = items.rows.filter(item => item.is_active === true && item.is_available === true);

    // Session subtotal uses the same dynamic pricing as intent
    // creation, so the summary cannot jump at Continue.
    const { applyDynamicPricingToCartItems } = require('../services/checkoutPricing');
    const repriced = await applyDynamicPricingToCartItems({ items: availableItems, customerId: userId });
    let subtotal = 0;
    for (const item of repriced) {
      subtotal += item.quantity * (item.adjusted_price_cents ?? item.price_cents);
    }

    // MK-04: when the client names the fulfillment choice and
    // destination, tax and shipping come from that real address.
    // Without one the tax is an estimate and is labelled as such;
    // the payment-intent total is the authoritative amount.
    const fulfillmentMethod = req.query?.fulfillmentMethod;
    const destination = {
      state: typeof req.query?.state === 'string' ? req.query.state : '',
      country: typeof req.query?.country === 'string' ? req.query.country : '',
      street: 'session-estimate',
      city: 'session-estimate',
      zip: 'session-estimate',
    };
    const hasDestination = Boolean(destination.country);
    // D-3169: no invented tax/shipping. Without a priced destination
    // the amounts are unknown (null), labelled estimate; pickup
    // prices tax from the seller jurisdiction when it is known.
    let tax = null;
    let shipping = null;
    let taxSnapshot = null;
    let taxBlockedCode = null;
    try {
      const amounts = repriced.map((i) =>
        i.quantity * (i.adjusted_price_cents ?? i.price_cents));
      if (fulfillmentMethod === 'pickup') {
        const addr = pickupTaxAddress(availableItems);
        if (!addr) {
          taxBlockedCode = 'checkout_tax_unavailable';
        } else {
          taxSnapshot = quoteCheckoutTax({
            lines: taxLinesFor(availableItems, amounts), destination: addr });
          tax = taxSnapshot.taxCents;
        }
        shipping = 0;
      } else if (hasDestination) {
        // Cross-border Haiti returns an honest estimate snapshot
        // (collectible=false); digital Haiti and unknown seller TCA
        // status throw and surface as taxBlockedCode, never a guess.
        taxSnapshot = quoteCheckoutTax({
          lines: taxLinesFor(availableItems, amounts), destination });
        tax = taxSnapshot.taxCents;
        try {
          shipping = (await quoteCheckoutShipping(pool,destination,availableItems.length,0)).amountCents;
        } catch (_) { shipping = null; }
      }
    } catch (taxErr) {
      tax = null; taxSnapshot = null;
      taxBlockedCode = taxErr?.code || 'checkout_tax_unavailable';
      shipping = fulfillmentMethod === 'pickup' ? 0 : null;
    }
    const total = subtotal + (tax || 0) + (shipping || 0);

    // Bonus tender quote (slice D): default-on applied amount for
    // the estimated total; the intent re-quotes authoritatively.
    let bonusTender = null;
    try {
      const quote = await require('../services/bonusTenderService').quoteBonusTender({
        userId, currencyCode: 'USD', totalMinor: total, vertical: 'retail', body: {},
        context: !userId ? 'guest_checkout' : (req.isImpersonated ? 'impersonated_session' : null),
      });
      if (quote.enabled && quote.spendableMinor > 0) {
        bonusTender = {
          currency_code: 'USD',
          spendable_minor: quote.spendableMinor,
          applied_minor: quote.bonusMinor,
        };
      }
    } catch (quoteErr) {
      logger.warn('[checkout] bonus tender quote failed', { error: quoteErr.message });
    }

    // Cashback preview (D-2227/D-2229): platform bonus is zero
    // while no commission is charged; a single-seller merchant
    // boost may preview. Best-effort, absent/zero hides in UI.
    let cashbackPreview = null;
    try {
      cashbackPreview = await require('../services/retailCashbackService').previewForCheckout({
        userId,
        sellerBusinessIds: items.rows.map((i) => i.source_business_id),
        subtotalCents: subtotal,
        currencyCode: 'USD',
        bonusPaidMinor: bonusTender?.applied_minor || 0,
      });
    } catch (previewErr) {
      logger.warn('[checkout] cashback session preview failed', { error: previewErr.message });
    }

    const pickup = buildPickupLocations(items.rows);
    let creditTender = null;
    try {
      const q = await require('../services/marketplaceCreditTender').quoteCreditTender({
        userId,
        items: repriced.map((i) => ({
          sellerBusinessId: i.source_business_id ?? null,
          sellerOwnerId: i.pickup_owner_id ?? null,
          quantity: i.quantity,
          unit_price_cents: i.adjusted_price_cents ?? i.price_cents,
        })),
        totalMinor: total, body: {},
        subtotalCents: subtotal, taxCents: tax || 0, shippingCents: shipping || 0,
      });
      creditTender = {
        available_minor: q.availableMinor, eligible: q.eligible, currency_code: 'USD',
        seller_business_ids: q.sellerBusinessIds,
        allocations: q.allocations.map((a) => ({
          seller_business_id: a.sellerBusinessId, amount_minor: a.amountMinor })),
      };
    } catch (_) { creditTender = null; }
    res.json({
      success: true,
      data: {
        cartId,
        pickupLocations: pickup.locations,
        pickupAvailable: pickup.pickupAvailable,
        credit_tender: creditTender,
        cashback_preview: cashbackPreview,
        bonus_tender: bonusTender,
        // Carts are USD-only today; the currency rides with the amounts
        // so the client never has to assume it (M19).
        currency: 'USD',
        items: repriced.map(i => ({
          id: i.id,
          productId: i.product_id,
          name: i.name,
          quantity: i.quantity,
          unitPrice: i.adjusted_price_cents ?? i.price_cents,
          totalPrice: i.quantity * (i.adjusted_price_cents ?? i.price_cents),
          sellerBusinessId: i.source_business_id ?? null,
        })),
        unavailableItems: unavailable.map(i => ({
          id: i.id, productId: i.product_id, name: i.name, quantity: i.quantity,
        })),
        subtotal,
        tax,
        shipping,
        total,
        fulfillmentMethod: fulfillmentMethod === 'pickup' ? 'pickup' : 'shipping',
        // D-2469 summary truth: no promo or fee is applied at session
        // stage, and shipping is not final until a destination exists.
        discount: 0,
        fees: 0,
        promoApplied: false,
        shippingIsEstimate: shipping == null,
        taxIsEstimate: tax == null || taxSnapshot?.isEstimate === true,
        tax_snapshot: taxSnapshot,
        taxBlockedCode,
        taxKnown: tax != null && taxSnapshot?.collectible === true,
        shippingKnown: shipping != null
      }
    });
  } catch (error) {
    if (error instanceof AppError && error.code === 'checkout_currency_unsupported') {
      return sendError(res, error.status, error.message, error.code);
    }
    logger.error('Error getting checkout session', { error });
    sendError(res, 500, 'Failed to get checkout session');
  }
}

// D-2581: read-only promo quote for the manual-proof path. The
// manual record must carry the discounted total, but the discount is
// only known server-side; quoting here prices the buyer's own cart
// with the same terms card checkout uses and reserves nothing. The
// reserve at record time re-evaluates under the code row lock and
// must match, so a quote can never mint a discount by itself.
async function quotePromo(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const cartId = req.params?.cartId || req.body?.cartId;
    const code = typeof req.body?.discountCode === 'string' && req.body.discountCode.trim()
      ? req.body.discountCode.trim() : null;
    if (!cartId || !code) {
      return sendValidationError(res, { discountCode: 'Promo code could not be applied' });
    }
    const manual = require('../services/manualProofPromoService');
    const priced = await manual.priceManualProofCart(pool, { userId, cartId, body: req.body });
    const evaluation = await promoRedemption.evaluatePromo(pool, {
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
    const total = priced.subtotalCents + taxSnapshot.taxCents + priced.shippingCents;
    return res.json({
      success: true,
      data: {
        promoCode: evaluation.code,
        promoFundedBy: evaluation.fundedBy,
        promoLimited: evaluation.limited === true,
        subtotal: priced.subtotalCents,
        tax: taxSnapshot.taxCents,
        tax_snapshot: taxSnapshot,
        shipping: priced.shippingCents,
        discount: evaluation.discountCents,
        eligibleSubtotal: evaluation.eligibleGrossCents,
        total,
        discountedTotal: total - evaluation.discountCents,
        currency: 'USD',
      },
    });
  } catch (error) {
    if (error && typeof error.code === 'string' && error.code.startsWith('promo_')) {
      return sendValidationError(res, { discountCode: error.message || 'Promo code could not be applied' });
    }
    if (error && typeof error.code === 'string' && error.code.startsWith('checkout_')) {
      return sendError(res, error.status || 409, error.message, error.code);
    }
    logger.error('Error quoting promo', { error });
    return sendError(res, 500, 'Failed to quote promo code');
  }
}

// D-3170: the whole intent create (reuse check, retire prior
// pendings, order, tenders, PaymentIntent) runs under a per-cart
// session advisory lock, so two racers can never mint two
// completable intents or double-spend a tender for one cart.
async function createPaymentIntent(req, res) {
  const cartId = req.params?.cartId || req.body?.cartId;
  if (!cartId || !req.user?.id) return createPaymentIntentLocked(req, res);
  let client = null;
  const key = `marketplace-cart-checkout:${cartId}`;
  try {
    client = await pool.connect();
    await client.query("SET lock_timeout = '30s'").catch(() => null);
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [key]);
  } catch (lockErr) {
    if (client) client.release(lockErr);
    logger.error('Error acquiring checkout lock', { error: lockErr });
    return sendError(res, 503, 'Checkout is busy; try again shortly', 'checkout_busy');
  }
  try {
    return await createPaymentIntentLocked(req, res);
  } finally {
    const unlockErr = await client.query('SELECT pg_advisory_unlock(hashtext($1))', [key])
      .then(() => null).catch((err) => err);
    await client.query('RESET lock_timeout').catch(() => null);
    client.release(unlockErr || undefined);
  }
}

async function createPaymentIntentLocked(req, res) {
  let order = null;
  let paymentIntent = null;
  let checkoutAttempt = null;
  let bonusSpentMinor = 0;
  let creditSpentMinor = 0;
  try {
    const { cartId: bodyCartId, email, discountCode, referralLinkCode } = req.body;
    const fulfillment = parseFulfillment(req.body);
    if (fulfillment.error) return sendValidationError(res, fulfillment.error);
    const shippingAddress = fulfillment.shippingAddress;
    const routeCartId = req.params?.cartId || null;
    if (routeCartId && bodyCartId && String(routeCartId) !== String(bodyCartId)) {
      return sendValidationError(res, { cartId: 'Cart ID does not match the checkout route' });
    }
    const cartId = routeCartId || bodyCartId;
    const userId = req.user?.id;

    if (!userId) return sendError(res, 401, 'Unauthorized');
    if (!cartId) return sendValidationError(res, { cartId: 'Cart ID required' });
    if (req.isImpersonated) {
      return sendError(res, 403, 'Impersonated sessions cannot check out', 'impersonation_blocked');
    }
    const receiptEmail = typeof email === 'string' && email.trim()
      ? email.trim() : (req.user?.email || null);
    if (receiptEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(receiptEmail)) {
      return sendValidationError(res, { email: 'A valid email is required for the receipt' });
    }

    // Fetch cart and items
    const cart = await pool.query(
      'SELECT * FROM shopping_carts WHERE id = $1 AND helper_id = $2',
      [cartId, userId]
    );

    if (!cart.rows.length) return sendError(res, 404, 'Cart not found');
    assertUsdCheckoutCurrency(cart.rows[0].currency);

    const items = await pool.query(
      `SELECT sci.*, mp.id as product_id, mp.price_cents, mp.currency AS product_currency, mp.category, mp.affiliate_url, mp.source,
              mp.quantity_available, mp.reserved_quantity,
              mp.business_product_id, mp.source_business_id, mp.name,
              mp.is_active, mp.is_available, mp.is_digital, ${PICKUP_COLUMNS}
       FROM shopping_cart_items sci
       JOIN marketplace_products mp ON sci.product_id = mp.id
       ${PICKUP_JOIN}
       WHERE sci.cart_id = $1`,
      [cartId]
    );

    if (!items.rows.length) return sendError(res, 400, 'Cart is empty', 'cart_empty');
    assertUsdCheckoutItems(items.rows);
    await require('../services/sharedCartCheckout').validateApprovedSharedCartCheckout(pool,{cartId,payerId:userId,items:items.rows});
    items.rows=await require('../services/marketplaceVariants').applySelections(pool,items.rows);

    // D-3164 orderable-only: pickup with no known seller location
    // cannot complete, so it fails closed before any money moves.
    if (fulfillment.method === 'pickup' && !buildPickupLocations(items.rows).pickupAvailable) {
      return sendError(res, 409, 'Pickup location is not available for this order', 'pickup_location_unknown');
    }

    const unavailable = items.rows.filter(item => item.is_active !== true || item.is_available !== true);
    if (unavailable.length) {
      return sendError(res, 409, `${unavailable.length} item(s) are no longer available`, 'cart_item_unavailable');
    }

    // Self-purchase: buying from your own business mints cashback,
    // affiliate, and Credit value from your own money. Fail closed.
    if (items.rows.some((item) => item.pickup_owner_id
      && String(item.pickup_owner_id) === String(userId))) {
      return sendError(res, 409, 'You cannot buy from your own business', 'self_purchase_blocked');
    }

    // One tender at a time: an open outside-payment record for this
    // cart must be cancelled or confirmed before card checkout, so
    // the buyer can never pay twice for the same cart.
    const { rows: openManual } = await pool.query(
      `SELECT id FROM main_app_payment_requests
        WHERE source_type = 'other' AND source_id = $1
          AND settlement_mode = 'manual_direct'
          AND status IN ('requested', 'viewed')
          AND (payer_id = $2 OR requester_id = $2)
        LIMIT 1`,
      [String(cartId), userId]);
    if (openManual.length) {
      return sendError(res, 409,
        'An outside-payment record is open for this cart; cancel it before paying by card',
        'checkout_manual_open');
    }

    // Phase 4d: apply dynamic pricing rules to business-source items.
    // Non-business items pass through unchanged.
    const { applyDynamicPricingToCartItems } = require('../services/checkoutPricing');
    const repriced = await applyDynamicPricingToCartItems({
      items: items.rows,
      customerId: userId,
    });

    // Calculate totals
    let subtotal = 0;
    const lineItems = [];

    for (const item of repriced) {
      const unit = (item.adjusted_price_cents != null) ? item.adjusted_price_cents : item.price_cents;
      const itemTotal = item.quantity * unit;
      subtotal += itemTotal;
      lineItems.push({
        product_id: item.product_id,
        checkout_cart_item_id: item.id,
        business_variant_id:item.business_variant_id??null,variant_label_snapshot:item.variant_label_snapshot??null,variant_sku_snapshot:item.variant_sku_snapshot??null,variant_base_price_cents:item.variant_base_price_cents??null,
        quantity: item.quantity,
        unit_price_cents: unit,
        total_price_cents: itemTotal,
        affiliate_url: item.affiliate_url,
        source: item.source,
        seller_business_id: item.source_business_id ?? null,
        seller_owner_id: item.pickup_owner_id ?? null,
        pricing_applied: item.applied || [],
      });
    }

    await require('../services/sharedCartCheckout').validateApprovedSharedCartCheckout(pool,{cartId,payerId:userId,items:items.rows,lineItems});

    // D-3169 + batch A: shipping is priced or checkout refuses.
    // Tax is quoted AFTER the promo evaluation below, because the
    // taxable base depends on who funds the discount (platform =
    // gross reimbursed, seller = net). Pickup destination is the
    // seller jurisdiction, never a default rate.
    let shipping,shippingPolicyVersion=null,lockedShippingOrder=null;
    let taxDestination;
    const pendings=await listPendingOrders(cartId,userId);
    const lineFingerprint=(rows,withCart)=>rows.map(r=>`${r.product_id}:${r.quantity}:${r.unit_price_cents}:${r.business_variant_id??''}${withCart?':' + String(r.checkout_cart_item_id??''):''}`).sort().join('|');
    const sameLines=(oldLines,newLines)=> {
      // Old pending orders carry no cart-row provenance; do not invent it.
      const withCart=oldLines.some(r=>r.checkout_cart_item_id!=null);
      return lineFingerprint(oldLines,withCart)===lineFingerprint(newLines,withCart);
    };
    const pendingLinesById=new Map();
    try {
      if (fulfillment.method === 'shipping') {
        taxDestination = shippingAddress;
        // Existing pending order already accepted an exact shipping amount.
        // Price changes are for NEW orders, not a still-payable identical one.
        for(const p of pendings){
          if(p.fulfillment_method!=='shipping'||canonicalJson(p.shipping_address||{})!==canonicalJson(shippingAddress||{})
            ||String(p.promo_code||'').toUpperCase()!==String(discountCode||'').trim().toUpperCase()
            ||!p.payment_intent_id||!['requires_payment_method','requires_confirmation','requires_action'].includes(p.transaction_status)
            ||Date.now()-new Date(p.created_at).getTime()>=30*60*1000
            ||p.shipping_cents==null||!Number.isSafeInteger(Number(p.shipping_cents))||Number(p.shipping_cents)<0)continue;
          const {rows:oldLines}=await pool.query('SELECT product_id, quantity, unit_price_cents, checkout_cart_item_id, business_variant_id FROM marketplace_order_items WHERE order_id = $1 ORDER BY product_id, unit_price_cents',[p.id]);
          pendingLinesById.set(String(p.id),oldLines);
          if(sameLines(oldLines,lineItems)){lockedShippingOrder=p;break;}
        }
        if(lockedShippingOrder){shipping=Number(lockedShippingOrder.shipping_cents);shippingPolicyVersion=lockedShippingOrder.shipping_policy_version??null;}
        else {const quote=await quoteCheckoutShipping(pool,shippingAddress,lineItems.length,0);shipping=quote.amountCents;shippingPolicyVersion=quote.policyVersion;}
      } else {
        const addr = pickupTaxAddress(items.rows);
        if (!addr) {
          return sendError(res, 409,
            'Pickup tax cannot be calculated for these sellers yet',
            'checkout_tax_unavailable');
        }
        taxDestination = addr;
        shipping = 0;
      }
    } catch (shipErr) {
      if (shipErr && typeof shipErr.code === 'string' && shipErr.code.startsWith('checkout_')) {
        return sendError(res, shipErr.status || 409, shipErr.message, shipErr.code);
      }
      throw shipErr;
    }

    // D-2477/D-2478: marketplace promo codes run through the shared
    // redemption lifecycle (platform-funded, merchandise subtotal is
    // the fundable cap; tax/shipping are never discounted). This
    // read-only evaluation prices the checkout; the reservation is
    // taken under the code row lock inside the order transaction
    // below and must match this amount or the order rolls back.
    // A supplied promo that cannot apply fails closed (D-2469)
    // instead of silently charging the undiscounted total.
    let discountCents = 0;
    let promoEvaluation = null;
    const requestedPromoCode = typeof discountCode === 'string' && discountCode.trim()
      ? discountCode.trim() : null;
    if (discountCode != null && discountCode !== '' && !requestedPromoCode) {
      return sendValidationError(res, { discountCode: 'Promo code could not be applied' });
    }
    if (requestedPromoCode) {
      // A live reservation on this cart's pending order (resume or
      // terms-change retire below) must not count against itself.
      const { rows: [stalePromo] } = await pool.query(
        `SELECT pr.reference_id FROM promo_redemptions pr
           JOIN marketplace_orders o ON o.id::text = pr.reference_id
          WHERE pr.surface = 'marketplace' AND pr.status <> 'reversed'
            AND UPPER(pr.code) = UPPER($1) AND pr.user_id = $2
            AND o.cart_id = $3 AND o.customer_id = $2 AND o.status = 'pending'
          ORDER BY pr.id DESC LIMIT 1`,
        [requestedPromoCode, userId, cartId]);
      try {
        promoEvaluation = await promoRedemption.evaluatePromo(pool, {
          excludeReferenceId: stalePromo?.reference_id || null,
          code: requestedPromoCode, userId, surface: 'marketplace',
          currency: 'USD', grossCents: subtotal, fundableCents: subtotal,
          eligibleCategories: items.rows.map((i) => i.category).filter(Boolean),
          eligibleProductIds: lineItems.map((item) => item.product_id),
          eligibleLines: lineItems.map((item, idx) => ({ category: items.rows[idx]?.category, productId: item.product_id, amountCents: item.total_price_cents })),
        });
      } catch (promoErr) {
        if (promoErr && typeof promoErr.code === 'string' && promoErr.code.startsWith('promo_')) {
          return sendValidationError(res, { discountCode: promoErr.message || 'Promo code could not be applied' });
        }
        throw promoErr;
      }
      discountCents = promoEvaluation.discountCents;
    }
    const promoFields = promoEvaluation ? {
      promoCode: promoEvaluation.code,
      promoFundedBy: promoEvaluation.fundedBy,
      promoLimited: promoEvaluation.limited === true,
    } : { promoCode: null, promoFundedBy: null, promoLimited: false };

    let taxSnapshot;
    try {
      taxSnapshot = assertCollectibleTax(quoteCheckoutTax({
        lines: taxLinesFor(items.rows, lineItems.map((i) => i.total_price_cents)),
        destination: taxDestination,
        promoDiscountCents: discountCents,
        promoFundedBy: promoFields.promoFundedBy,
      }));
    } catch (taxErr) {
      if (taxErr && typeof taxErr.code === 'string' && taxErr.code.startsWith('checkout_')) {
        return sendError(res, taxErr.status || 409, taxErr.message, taxErr.code);
      }
      throw taxErr;
    }
    const tax = taxSnapshot.taxCents;
    const total = subtotal + tax + shipping - discountCents;

    if (total < 0) return sendError(res, 400, 'Invalid order total');

    const tenderRequestHash=checkoutAttempts.tenderRequestHash(req.body);
    let pinnedTender=null,pinnedPendingId=null;
    const windowMatches=(p,f)=>!p&&!f||(p&&f&&new Date(p).getTime()===new Date(f).getTime());
    for(const pending of pendings){
      if(pending.checkout_tender_request_hash!==tenderRequestHash||Number(pending.total_cents)!==total||
        pending.fulfillment_method!==fulfillment.method||canonicalJson(pending.shipping_address||{})!==canonicalJson(shippingAddress||{})||
        !windowMatches(pending.pickup_window_start,fulfillment.pickupWindowStart)||!windowMatches(pending.pickup_window_end,fulfillment.pickupWindowEnd)||
        Number(pending.discount_cents||0)!==discountCents||String(pending.promo_code||'').toUpperCase()!==String(promoFields.promoCode||'').toUpperCase()||
        Number(pending.tax_cents)!==tax||Number(pending.shipping_cents)!==shipping||!pending.payment_intent_id||
        !['requires_payment_method','requires_confirmation','requires_action'].includes(pending.transaction_status)||
        Date.now()-new Date(pending.created_at).getTime()>=30*60*1000)continue;
      const oldLines=pendingLinesById.get(String(pending.id))||(await pool.query(
        'SELECT product_id, quantity, unit_price_cents, checkout_cart_item_id FROM marketplace_order_items WHERE order_id = $1 ORDER BY product_id, unit_price_cents',[pending.id])).rows;
      pendingLinesById.set(String(pending.id),oldLines);
      if(!sameLines(oldLines,lineItems))continue;
      pinnedTender=await withTransaction(pool,client=>settlement.readPinnedTender(client,{orderId:pending.id,customerId:userId,cartId,requestHash:tenderRequestHash}));
      pinnedPendingId=String(pending.id);break;
    }
    // A buyer's own reserved tender is not part of spendable balance. If
    // they edited terms, require explicit cancellation/review instead of
    // silently repricing against a temporarily reduced balance.
    if(!pinnedTender&&pendings.some(p=>p.checkout_tender_request_hash&&(Number(p.bonus_paid_minor)>0||Number(p.credit_paid_minor)>0)))
      return sendError(res,409,'Cancel the previous wallet-funded checkout before changing its terms.','checkout_tender_reconcile');
    // Bonus tender (slice D): default-on, opt-out in the UI,
    // capped by spendable balance and total. The seller settles
    // from order totals, so reducing the platform-held charge
    // leaves the platform funding the bonus portion. A leftover
    // charge under the Stripe minimum caps the tender instead,
    // unless bonus covers the whole total (zero-charge path).
    const bonusTender = require('../services/bonusTenderService');
    let bonusPaidMinor = pinnedTender?.bonusPaidMinor??0;
    if (!pinnedTender&&!req.isImpersonated) {
      const quote = await bonusTender.quoteBonusTender({
        userId, currencyCode: 'USD', totalMinor: total,
        vertical: 'retail', body: req.body,
        context: !userId ? 'guest_checkout' : (req.isImpersonated ? 'impersonated_session' : null),
      });
      bonusPaidMinor = quote.bonusMinor;
      const chargeAfterBonus = total - bonusPaidMinor;
      if (chargeAfterBonus > 0 && chargeAfterBonus < 50) {
        bonusPaidMinor = total > 50 ? total - 50 : 0;
      }
    }
    // D-3166 main Credit tender after Bonus, capped by balance and
    // remainder; Stripe minimum rule mirrors bonus.
    const creditTenderSvc = require('../services/marketplaceCreditTender');
    let creditPaidMinor = pinnedTender?.creditPaidMinor??0;
    let creditAllocations = pinnedTender?.creditAllocations??[];
    if (!pinnedTender&&!req.isImpersonated) {
      const cq = await creditTenderSvc.quoteCreditTender({
        userId, items: lineItems, totalMinor: total - bonusPaidMinor, body: req.body,
        subtotalCents: subtotal, taxCents: tax, shippingCents: shipping,
        discountCents, bonusPaidMinor });
      creditPaidMinor = cq.creditMinor;
      creditAllocations = cq.allocations;
      const afterCredit = total - bonusPaidMinor - creditPaidMinor;
      if (afterCredit > 0 && afterCredit < 50) {
        creditPaidMinor = Math.max(0, total - bonusPaidMinor - 50);
        creditAllocations = creditTenderSvc.allocateCreditAmount(
          cq.allocationBasis, creditPaidMinor);
      }
    } else if (req.isImpersonated&&req.body?.useCredit) {
      throw new AppError('Impersonated sessions cannot spend OxSteed Credit', 403, 'impersonation_blocked');
    }
    // Snapshot gate: Bonus/Credit tender funding is recorded on the
    // tax snapshot and must not move the taxable base or tax. A
    // tender that changed tax would be a price cut in disguise.
    const tenderSnapshot = quoteCheckoutTax({
      lines: taxLinesFor(items.rows, lineItems.map((i) => i.total_price_cents)),
      destination: taxDestination,
      promoDiscountCents: discountCents,
      promoFundedBy: promoFields.promoFundedBy,
      bonusPaidMinor, creditPaidMinor,
    });
    if (tenderSnapshot.taxCents !== tax
      || tenderSnapshot.taxableBaseCents !== taxSnapshot.taxableBaseCents) {
      throw new AppError('Tax terms changed; review your order again', 409, 'checkout_tax_terms_changed');
    }
    taxSnapshot = tenderSnapshot;
    const chargeTotal = total - bonusPaidMinor - creditPaidMinor;

    // Cashback preview for the intent response (see session).
    let cashbackPreview = null;
    try {
      cashbackPreview = await require('../services/retailCashbackService').previewForCheckout({
        userId,
        sellerBusinessIds: items.rows.map((i) => i.source_business_id),
        subtotalCents: subtotal,
        discountCents,
        currencyCode: 'USD',
        bonusPaidMinor,
        totalCents: total,
        creditPaidMinor,
        chargeTotalMinor: chargeTotal,
      });
    } catch (previewErr) {
      logger.warn('[checkout] cashback intent preview failed', { error: previewErr.message });
    }

    // D-3170 one completable tender per cart: a pending order
    // resumes ONLY on identical contents and terms (lines, total,
    // fulfillment, address, pickup window, promo, Bonus, Credit).
    // Every other pending order for this cart retires first
    // (verified intent cancel, stock/promo release, tender restore),
    // so edited terms can never leave a second payable intent.
    let reuse = null;
    for (const pending of pendings) {
      const sameWindow = String(pending.pickup_window_start || '') === String(fulfillment.pickupWindowStart?.toISOString?.() || '')
        || (pending.pickup_window_start && fulfillment.pickupWindowStart
          && new Date(pending.pickup_window_start).getTime() === fulfillment.pickupWindowStart.getTime());
      const sameWindowEnd = (pending.pickup_window_end && fulfillment.pickupWindowEnd
          && new Date(pending.pickup_window_end).getTime() === fulfillment.pickupWindowEnd.getTime())
        || (!pending.pickup_window_end && !fulfillment.pickupWindowEnd);
      const sameTerms = Number(pending.total_cents) === total
        && pending.fulfillment_method === fulfillment.method
        && canonicalJson(pending.shipping_address || {}) === canonicalJson(shippingAddress || {})
        && sameWindow && sameWindowEnd
        && Math.max(0, Number(pending.discount_cents) || 0) === discountCents
        && String(pending.promo_code || '').toUpperCase() === String(promoFields.promoCode || '').toUpperCase()
        && Math.max(0, Number(pending.bonus_paid_minor) || 0) === bonusPaidMinor
        && Math.max(0, Number(pending.credit_paid_minor) || 0) === creditPaidMinor
        && (pending.shipping_cents==null || Number(pending.shipping_cents)===shipping)
        && Number(pending.tax_cents) === tax
        && canonicalJson(pending.tax_snapshot || null) === canonicalJson(taxSnapshot)
        && pending.payment_intent_id
        && ['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(pending.transaction_status)
        && Date.now() - new Date(pending.created_at).getTime() < 30 * 60 * 1000;
      if (!sameTerms) continue;
      const pendingLines=pendingLinesById.get(String(pending.id))||(await pool.query(
        `SELECT product_id, quantity, unit_price_cents, checkout_cart_item_id, business_variant_id FROM marketplace_order_items
          WHERE order_id = $1 ORDER BY product_id, unit_price_cents`,[pending.id])).rows;
      if(sameLines(pendingLines,lineItems)){reuse=pending;break;}
    }
    if(pinnedPendingId&&(!reuse||String(reuse.id)!==pinnedPendingId))return sendError(res,409,'The recorded checkout terms changed; cancel and review before continuing.','checkout_tender_reconcile');
    if(lockedShippingOrder&&!reuse){
      // Other accepted terms changed. Do not carry a stale locked rate
      // into a replacement order. Retain the old tender if the current
      // shipping amount is different or unavailable.
      const current=await quoteCheckoutShipping(pool,shippingAddress,lineItems.length,0);
      if(current.amountCents!==shipping)return sendError(res,409,'Shipping terms changed; cancel the existing checkout before starting another','checkout_shipping_terms_changed',{pendingOrderId:lockedShippingOrder.id});
      shippingPolicyVersion=current.policyVersion;
    }
    // Key readiness for a new shadowed order precedes any stale-intent retirement.
    const shippingPathKeys = reuse ? null : marketplaceShippingPaths.prepareWriter();
    for (const pending of pendings) {
      if (reuse && String(pending.id) === String(reuse.id)) continue;
      const retired = await retirePendingOrder(pending, 'checkout_terms_changed');
      if (!retired) {
        throw new AppError('Order state changed while retiring checkout', 409, 'order_state_conflict');
      }
    }
    if (reuse) {
      let intent = null;
      try {
        intent = stripe?.paymentIntents?.retrieve
          ? await stripe.paymentIntents.retrieve(reuse.payment_intent_id)
          : null;
      } catch (retrieveErr) {
        logger.warn('[checkout] PaymentIntent re-fetch failed; resume left retryable', {
          orderId: reuse.id, error: retrieveErr.message,
        });
        return sendError(res, 503,
          'Payment processor is unavailable; try again shortly',
          'payment_intent_unavailable');
      }
      if (!intent || intent.id !== reuse.payment_intent_id
        || !['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(intent.status)
        || typeof intent.client_secret !== 'string' || !intent.client_secret.trim()
        || Number(intent.amount) !== chargeTotal) {
        await retirePendingOrder(reuse, 'checkout_intent_unusable');
        return sendError(res, 503,
          'Payment processor returned an unusable payment session',
          'payment_intent_unavailable');
      }
      // Do not treat sellable stock as the buyer's own reservation. Verify the
      // exact current live order and reserved quantities before reusing its intent.
      await withTransaction(pool,async client=>{
        await require('../services/sharedCartCheckout').validateApprovedSharedCartCheckout(client,{cartId,payerId:userId,items:items.rows,lineItems,existingOrderId:reuse.id,lock:true});
        await assertReusableStockHold(client,{orderId:reuse.id,cartId,userId,paymentIntentId:reuse.payment_intent_id,lines:lineItems});
        if(reuse.checkout_tender_request_hash){
          await settlement.readPinnedTender(client,{orderId:reuse.id,customerId:userId,cartId,requestHash:tenderRequestHash});
          settlement.verifyCardEvidence(reuse,{payment_intent_id:reuse.payment_intent_id,amount_cents:reuse.transaction_amount,currency:reuse.transaction_currency},intent,{requireSucceeded:false});
        }
      });
      return res.json({
        success: true,
        data: {
          orderId: reuse.id,
          clientSecret: intent.client_secret.trim(),
          paymentIntentId: reuse.payment_intent_id,
          total,
          charge_total: chargeTotal,
          bonus_paid_minor: bonusPaidMinor,
          credit_paid_minor: creditPaidMinor,
          credit_allocations: creditAllocations.map((a) => ({
            seller_business_id: a.sellerBusinessId, amount_minor: a.amountMinor })),
          subtotal,
          tax,
          shipping,
          discount: discountCents,
          fees: 0,
          promoApplied: discountCents > 0,
          ...promoFields,
          taxIsEstimate: taxSnapshot.isEstimate,
          tax_snapshot: taxSnapshot,
          shippingIsEstimate: false,
          cashback_preview: cashbackPreview,
          fulfillmentMethod: fulfillment.method,
          email: receiptEmail,
          publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
          resumed: true,
        },
      });
    }

    const requiredStock=require('../services/marketplaceStock').aggregateLines(lineItems);
    const freshStock=await pool.query('SELECT id,quantity_available,reserved_quantity FROM marketplace_products WHERE id=ANY($1::uuid[])',[requiredStock.map(i=>i.product_id)]);
    for(const line of requiredStock){
      const stock=freshStock.rows.find(row=>String(row.id)===String(line.product_id));
      if(!stock||Number(stock.quantity_available)-Number(stock.reserved_quantity)<line.quantity)throw new OutOfStockError(line.product_id);
    }
    if (chargeTotal > 0 && chargeTotal < 50) {
      return sendError(res, 400,
        'Order total is below the minimum card charge; add an item or pay in full with Credit',
        'checkout_below_minimum');
    }
    // D-3170: PaymentIntent first, keyed by the exact terms
    // snapshot, then order + transaction row insert atomically.
    // A crash can no longer strand a chargeable intent with no
    // local transaction, nor an order whose intent is unknown:
    // retrying identical terms replays the same intent, and the
    // retire path cancels it verified before any replacement.
    let validatedPaymentIntent = null;
    if (chargeTotal > 0) {
      validateStripe();
      const snapshotHash = crypto.createHash('sha256').update(JSON.stringify({
        cartId: String(cartId), userId: String(userId), total, chargeTotal,
        lines: lineItems.map((i) => [i.product_id, i.quantity, i.unit_price_cents,i.checkout_cart_item_id,i.business_variant_id]),
        fulfillment: fulfillment.method, shippingAddress: shippingAddress || {},
        pickupWindowStart: fulfillment.pickupWindowStart?.toISOString() || null,
        pickupWindowEnd: fulfillment.pickupWindowEnd?.toISOString() || null,
        discountCents, bonusPaidMinor, creditPaidMinor, taxSnapshot,tenderRequestHash,receiptEmail,
        promoCode: promoFields.promoCode,
      })).digest('hex');
      checkoutAttempt=await checkoutAttempts.reserve(pool,{cartId,customerId:userId,termsHash:snapshotHash});
      paymentIntent = checkoutAttempt.provider_payment_intent_id?await stripe.paymentIntents.retrieve(checkoutAttempt.provider_payment_intent_id):await stripe.paymentIntents.create({
        amount: chargeTotal,
        currency: 'usd',
        receipt_email: receiptEmail || undefined,
        // Card includes Apple Pay / Google Pay through Express
        // Checkout (batch C, same wiring as food). The client
        // renders a wallet button only when Stripe reports one
        // available; the amount is this server recompute, and
        // confirm re-verifies it against the order ledger.
        payment_method_types: ['card'],
        metadata: {
          cartId: cartId.toString(),
          userId: userId.toString(),
          checkoutSnapshot: snapshotHash.slice(0, 32),
          marketplaceAttemptId:String(checkoutAttempt.id),
          ...(bonusPaidMinor > 0 ? { bonus_paid_minor: String(bonusPaidMinor) } : {}),
          ...(creditPaidMinor > 0 ? { credit_paid_minor: String(creditPaidMinor) } : {}),
          ...(discountCents > 0 ? {
            promo_discount_cents: String(discountCents),
            promo_code: promoFields.promoCode,
            promo_funded_by: promoFields.promoFundedBy,
          } : {}),
        },
      }, { idempotencyKey: `marketplace-checkout-attempt:${checkoutAttempt.id}` });
      checkoutAttempt=await checkoutAttempts.recordIntent(pool,checkoutAttempt,paymentIntent);
      if(paymentIntent.status==='succeeded')await checkoutAttempts.findUnboundSuccess(pool,paymentIntent);
      if(paymentIntent.status==='canceled')await checkoutAttempts.markCancelled(pool,checkoutAttempt,paymentIntent.id);
      if(Number(paymentIntent.amount)!==chargeTotal||String(paymentIntent.currency||'').toLowerCase()!=='usd')throw new AppError('Payment session terms do not match checkout',409,'payment_intent_unavailable');
      validatedPaymentIntent = requirePaymentIntentHandoff(paymentIntent);
      if (validatedPaymentIntent.status === 'succeeded') {
        throw new AppError('This checkout has already been paid', 409, 'order_already_paid');
      }
      if (validatedPaymentIntent.status === 'canceled') {
        throw new AppError('Payment session expired; start checkout again', 409, 'payment_intent_expired');
      }
    }

    // Create order and transaction record in one transaction
    order = await withTransaction(pool, async (client) => {
      const sharedHandoff=await require('../services/sharedCartCheckout').validateApprovedSharedCartCheckout(client,{cartId,payerId:userId,items:items.rows,lineItems,lock:true});
      if(lineItems.some(i=>i.business_variant_id)){
        for(const line of [...lineItems].sort((a,b)=>String(a.product_id).localeCompare(String(b.product_id)))){
          if(!line.business_variant_id)continue;
          const fresh=await require('../services/marketplaceVariants').resolveSelection(client,line.product_id,line.business_variant_id,{lock:true,requireAvailable:false});
          if(!fresh||fresh.unitPriceCents!==line.variant_base_price_cents||fresh.variantLabel!==line.variant_label_snapshot||fresh.variantSku!==line.variant_sku_snapshot)throw new AppError('Selected variant changed; review checkout again',409,'marketplace_variant_unavailable');
        }
      }
      // Create order
      const pickupCode = fulfillment.method === 'pickup'
        ? String(crypto.randomInt(100000, 1000000))
        : null;
      const orderResult = await client.query(
        `INSERT INTO marketplace_orders
         (customer_id, cart_id, total_cents, subtotal_cents, tax_cents, shipping_cents,
          discount_cents, status, shipping_address, fulfillment_method,
          pickup_code, pickup_window_start, pickup_window_end,
          platform_fee_cents, currency_code, bonus_paid_minor, bonus_spend_reference, credit_paid_minor, tax_snapshot,shipping_policy_version,checkout_tender_request_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 0, 'USD', $14, $15, $16, $17,$18,$19)
         RETURNING *`,
        [userId, cartId, total, subtotal, tax, shipping, discountCents, 'pending',
         JSON.stringify(shippingAddress || {}), fulfillment.method, pickupCode,
         fulfillment.pickupWindowStart, fulfillment.pickupWindowEnd,
         bonusPaidMinor > 0 ? bonusPaidMinor : null, null, creditPaidMinor > 0 ? creditPaidMinor : null,
         JSON.stringify(taxSnapshot),shippingPolicyVersion,tenderRequestHash]
      );

      const orderId = orderResult.rows[0].id;
      await require('../services/sharedCartCheckout').bindApprovedSharedCartOrder(client,{handoff:sharedHandoff,orderId,payerId:userId,cartId});
      await marketplaceShippingPaths.insertAfterOrder(client, orderId, userId, shippingPathKeys);

      // Batch B: child suborder per seller, allocated to the cent,
      // in the same transaction as the parent. Credit allocations
      // decided by the quote ride on their child; every other
      // component splits proportionally to seller subtotal.
      const subordersSvc = require('../services/marketplaceSuborders');
      const creditBySeller = new Map(creditAllocations.map(
        (a) => [subordersSvc.sellerKey(a.sellerBusinessId), a.amountMinor]));
      const suborderPlan = subordersSvc.planSuborders({
        lines: lineItems.map((i) => ({
          sellerBusinessId: i.seller_business_id,
          sellerOwnerId: i.seller_owner_id,
          quantity: i.quantity,
          unit_price_cents: i.unit_price_cents,
          total_price_cents: i.total_price_cents,
        })),
        subtotalCents: subtotal, taxCents: tax, shippingCents: shipping,
        discountCents, bonusPaidMinor, creditPaidMinor,
        creditAllocations: creditBySeller,
      });
      const createdSuborders = await subordersSvc.createSubordersInTransaction(
        client, { orderId, plan: suborderPlan });

      // AFF-01 / G15-N1: snapshot the REFERRER attribution onto the
      // order lines in the same transaction as the order. The
      // buyer's own program is never the attribution (that was the
      // buyer-rebate model the fraud screen then blocked as
      // self-purchase). Resolution is server-side: explicit referral
      // link, then the cart builder when they are not the buyer,
      // then the buyer's signup referral. No referrer snapshots
      // NULL and earns nothing.
      const { programTypeForAffiliateProduct } = require('../services/affiliateProgramReadiness');
      const attribution = await resolveCheckoutAttribution(client, {
        buyerId: userId,
        cartHelperId: cart.rows[0].helper_id,
        referralLinkCode,
      });

      // Create order items
      for (const item of lineItems) {
        const program = item.affiliate_url
          ? attribution.programForLine(
              programTypeForAffiliateProduct(item.source, item.affiliate_url)
            )
          : null;
        const referrerId = program ? program.referrer_id : null;
        await client.query(
          `INSERT INTO marketplace_order_items
           (order_id, product_id, quantity, unit_price_cents, total_price_cents,
            affiliate_helper_id, affiliate_program_id, attribution_kind, referral_link_id,
            suborder_id, checkout_cart_item_id, business_variant_id,variant_label_snapshot,variant_sku_snapshot)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,$12,$13,$14)`,
          [orderId, item.product_id, item.quantity, item.unit_price_cents, item.total_price_cents,
           referrerId, program ? program.program_id : null,
           program ? 'referrer' : null,
           program ? (program.referral_link_id ?? attribution.referralLinkId ?? null) : null,
           subordersSvc.suborderIdForSeller(createdSuborders, item.seller_business_id),item.checkout_cart_item_id,item.business_variant_id,item.variant_label_snapshot,item.variant_sku_snapshot]
        );
      }

      // MK-02: reserve the stock in the same transaction. The
      // conditional update refuses oversell atomically; a refusal
      // rolls the whole order back and surfaces as out_of_stock.
      await reserveStockForOrder(client, orderId, lineItems);
      // D-2478: reserve the promo in the same transaction as the
      // order (code row locked, limits counted from the ledger). A
      // discount that moved since the read-only evaluation rolls
      // the whole order back instead of charging unpriced terms.
      if (promoEvaluation) {
        let reservation;
        try {
          reservation = await promoRedemption.reservePromo(client, {
            code: requestedPromoCode, userId, surface: 'marketplace',
            referenceId: orderId, idempotencyKey: `marketplace:${orderId}:promo`,
            currency: 'USD', grossCents: subtotal, fundableCents: subtotal,
            eligibleCategories: items.rows.map((i) => i.category).filter(Boolean),
            eligibleProductIds: lineItems.map((item) => item.product_id),
            eligibleLines: lineItems.map((item, idx) => ({ category: items.rows[idx]?.category, productId: item.product_id, amountCents: item.total_price_cents })),
          });
        } catch (promoErr) {
          if (promoErr && typeof promoErr.code === 'string' && promoErr.code.startsWith('promo_')) {
            throw new AppError(promoErr.message, 409, promoErr.code);
          }
          throw promoErr;
        }
        if (reservation.discountCents !== discountCents) {
          throw new AppError('Promo terms changed; review your order again', 409, 'promo_terms_changed');
        }
      }
      if (bonusPaidMinor > 0) {
        await client.query(
          'UPDATE marketplace_orders SET bonus_spend_reference = $2 WHERE id = $1',
          [orderId, `marketplace_order/${orderId}`],
        );
      }
      if (validatedPaymentIntent) {
        await client.query(
          `INSERT INTO marketplace_transactions
           (order_id, payment_intent_id, amount_cents, currency, status)
           VALUES ($1, $2, $3, 'usd', $4)`,
          [orderId, validatedPaymentIntent.id, chargeTotal, validatedPaymentIntent.status]);
        await checkoutAttempts.bind(client,checkoutAttempt,{orderId,customerId:userId,intentId:validatedPaymentIntent.id});
      }

      return orderResult.rows[0];
    });

    // Spend the tender against the order (reserve semantics: any
    // failure below restores in full; abandonment/expiry/cancel
    // restore through their own paths and the sweep).
    if (bonusPaidMinor > 0) {
      const spent = await bonusTender.spendBonusTender({
        userId, currencyCode: 'USD', amountMinor: bonusPaidMinor,
        referenceType: 'marketplace_order', referenceId: String(order.id),
      });
      bonusSpentMinor = spent.spentMinor;
      if (bonusSpentMinor !== bonusPaidMinor) {
        throw new AppError('Bonus balance changed; review your order again', 409, 'bonus_tender_changed');
      }
    }

    if (creditPaidMinor > 0) {
      creditSpentMinor = creditPaidMinor;
      await creditTenderSvc.holdCreditAllocations({
        userId, allocations: creditAllocations, orderId: order.id,
        isImpersonated: Boolean(req.isImpersonated) });
    }

    if (chargeTotal <= 0) {
      // Zero-charge order (Bonus Credit and/or a promo covering the
      // whole total): no Stripe intent exists to confirm, so the
      // order settles paid here, stock commits, the promo redeems,
      // and the earn base already excludes discount/bonus portions.
      await withTransaction(pool,client=>settlement.settleZeroInTransaction(client,{orderId:order.id,customerId:userId,req}),'marketplace_bonus_order_paid');
      await processAffiliateCommissions(order.id, userId);
      await logAdminAction({
        adminId: userId,
        action: 'marketplace_order_paid',
        targetType: 'marketplace_order',
        targetId: String(order.id),
        description: `Marketplace order ${order.id} settled with no card charge (bonus ${bonusPaidMinor}, promo discount ${discountCents} USD minor)`,
        before: { status: 'pending' },
        after: { status: 'paid', amount_cents: 0, bonus_paid_minor: bonusPaidMinor,
          credit_paid_minor: creditPaidMinor, currency: 'usd' },
        throwOnError: true,
        req,
      });
      require('../services/retailCashbackService').hookRetailCashback(order.id, 'earn');
      setImmediate(async () => {
        await sendOrderConfirmationEmail(order.id);
        await sendPaymentReceivedEmail(order.id);
      });
      return res.json({
        success: true,
        data: {
          orderId: order.id,
          paidByBonus: bonusPaidMinor > 0,
          paidByCredit: creditPaidMinor > 0,
          paidInFull: true,
          status: 'paid',
          total,
          charge_total: 0,
          bonus_paid_minor: bonusPaidMinor,
          credit_paid_minor: creditPaidMinor,
          credit_allocations: creditAllocations.map((a) => ({
            seller_business_id: a.sellerBusinessId, amount_minor: a.amountMinor })),
          subtotal,
          tax,
          shipping,
          discount: discountCents,
          fees: 0,
          promoApplied: discountCents > 0,
          ...promoFields,
          taxIsEstimate: taxSnapshot.isEstimate,
          tax_snapshot: taxSnapshot,
          shippingIsEstimate: false,
          cashback_preview: cashbackPreview,
          fulfillmentMethod: fulfillment.method,
          pickupCode: order.pickup_code || null,
          currency: 'USD',
          email: receiptEmail,
        },
      });
    }

    // Stamp the order id onto the intent before the client secret
    // leaves the server, so the signed webhook can route it. The
    // secret is never handed out before this lands.
    if (stripe.paymentIntents.update) {
      paymentIntent = await stripe.paymentIntents.update(validatedPaymentIntent.id, {
        metadata: {
          orderId: order.id.toString(),
          marketplaceAttemptId:String(checkoutAttempt.id),
          cartId: cartId.toString(),
          userId: userId.toString(),
          ...(bonusPaidMinor > 0 ? { bonus_paid_minor: String(bonusPaidMinor) } : {}),
          ...(creditPaidMinor > 0 ? { credit_paid_minor: String(creditPaidMinor) } : {}),
          ...(discountCents > 0 ? {
            promo_discount_cents: String(discountCents),
            promo_code: promoFields.promoCode,
            promo_funded_by: promoFields.promoFundedBy,
          } : {}),
        },
      });
      if(!checkoutAttempts.verifyIntentIdentity(paymentIntent,checkoutAttempt))throw new AppError('Payment session identity changed; contact support',503,'payment_intent_unavailable');
      validatedPaymentIntent = requirePaymentIntentHandoff(paymentIntent);
    }
    if (discountCents > 0) {
      await promoRedemption.attachProviderReference(
        pool,
        (await pool.query(
          `SELECT id FROM promo_redemptions
            WHERE surface = 'marketplace' AND reference_id = $1 AND status = 'reserved'`,
          [String(order.id)])).rows[0]?.id,
        validatedPaymentIntent.id);
    }

    res.json({
      success: true,
      data: {
        orderId: order.id,
        clientSecret: validatedPaymentIntent.clientSecret,
        paymentIntentId: validatedPaymentIntent.id,
        practiceSimulation: isPracticeMode() && !process.env.STRIPE_SECRET_KEY,
        total,
        charge_total: chargeTotal,
        bonus_paid_minor: bonusPaidMinor,
          credit_paid_minor: creditPaidMinor,
        credit_allocations: creditAllocations.map((a) => ({
          seller_business_id: a.sellerBusinessId, amount_minor: a.amountMinor })),
        subtotal,
        tax,
        shipping,
        discount: discountCents,
        fees: 0,
        promoApplied: discountCents > 0,
        ...promoFields,
        taxIsEstimate: taxSnapshot.isEstimate,
          tax_snapshot: taxSnapshot,
        shippingIsEstimate: false,
        cashback_preview: cashbackPreview,
        fulfillmentMethod: fulfillment.method,
        // The currency this intent actually charges in; the client
        // renders amounts in it instead of assuming USD (M19).
        currency: 'USD',
        email: receiptEmail,
        publishableKey: process.env.STRIPE_PUBLISHABLE_KEY
      }
    });
  } catch (error) {
    // The order is created before Stripe because the deterministic idempotency
    // key is derived from its id. If Stripe succeeds but recording the local
    // transaction fails, compensate the external intent and close the local
    // order so retries cannot strand a chargeable, ownerless payment.
    let intentRetired = !paymentIntent?.id;
    if(checkoutAttempt&&!paymentIntent?.id)await checkoutAttempts.report(checkoutAttempt,'provider_response_unverified');
    if (paymentIntent?.id) {
      try {
        // A mismatched provider object is not ours to cancel. Keep the
        // durable attempt unresolved for operations rather than mutate it.
        if(checkoutAttempt&&!checkoutAttempts.verifyIntentIdentity(paymentIntent,checkoutAttempt))throw new Error('Attempt identity unverified');
        intentRetired = await cancelIntentVerified(paymentIntent.id);
        if(checkoutAttempt&&!order?.id&&intentRetired)await checkoutAttempts.markCancelled(pool,checkoutAttempt,paymentIntent.id);
      } catch (cancelError) {
        // Money may still be completable on this intent: leave
        // the order pending and the bonus reserve held. The
        // pending-order expiry reconcile (D-2214) settles it.
        logger.error('Failed to cancel orphaned marketplace PaymentIntent; leaving order pending', {
          orderId: order?.id,
          paymentIntentId: paymentIntent.id,
          error: cancelError.message,
        });
      }
    }
    if (order?.id && intentRetired) {
      const cancelledOrder = await withTransaction(pool, async (client) => {
        const { rows: cancelled } = await client.query(
          `UPDATE marketplace_orders
              SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND status = 'pending'
            RETURNING id`,
          [order.id]
        );
        if (cancelled.length) {
          await releaseStockForOrder(client, order.id);
          await promoRedemption.reversePromo(client, {
            surface: 'marketplace', referenceId: order.id, reason: 'checkout_intent_failed' });
        }
        return cancelled.length > 0;
      }).catch((cancelError) => {
        logger.error('Failed to cancel marketplace order after checkout error', {
          orderId: order.id,
          error: cancelError.message,
        });
        return false;
      });
      if (cancelledOrder && creditSpentMinor > 0) {
        await require('../services/marketplaceCreditTender').restoreCreditTender({
          orderId: order.id, creditPaidMinor: creditSpentMinor, reason: 'checkout_intent_failed' })
          .catch((restoreErr) => logger.error('Credit tender restore failed after checkout error; sweep will retry', {
            orderId: order.id, error: restoreErr.message }));
      }
      if (cancelledOrder && bonusSpentMinor > 0) {
        await require('../services/bonusTenderService').restoreBonusTenderFull({
          userId: req.user.id, currencyCode: 'USD',
          referenceType: 'marketplace_order', referenceId: String(order.id),
          reason: 'checkout_intent_failed',
        }).catch((restoreErr) => logger.error('Bonus tender restore failed after checkout error; sweep will retry', {
          orderId: order.id, error: restoreErr.message }));
      }
    }
    if (error instanceof OutOfStockError) {
      return sendError(res, 409, error.message, error.code);
    }
    logger.error('Error creating payment intent', { error });
    if (error instanceof AppError && typeof error.code === 'string' && error.code.startsWith('promo_')) {
      return sendValidationError(res, { discountCode: error.message });
    }
    if (error instanceof AppError) {
      return sendError(res, error.status, error.message, error.code);
    }
    sendError(res, 500, 'Failed to create payment intent');
  }
}

async function confirmPayment(req, res) {
  try {
    validateStripe();
    const { paymentIntentId, orderId } = req.body;
    const userId = req.user?.id;

    if (!userId) return sendError(res, 401, 'Unauthorized');
    if (!paymentIntentId || !orderId) {
      return sendValidationError(res, { paymentIntentId: 'Required', orderId: 'Required' });
    }

    // Verify order belongs to user
    const routeCartId = req.params?.cartId || null;
    const order = await pool.query(
      `SELECT * FROM marketplace_orders
        WHERE id = $1 AND customer_id = $2
          AND ($3::text IS NULL OR cart_id::text = $3::text)`,
      [orderId, userId, routeCartId]
    );

    if (!order.rows.length) return sendError(res, 404, 'Order not found');

    // Only confirm the PaymentIntent that this order created. Looking up an
    // arbitrary successful intent by ID would let a customer mark their own
    // order paid with somebody else's payment.
    const transaction = await pool.query(
      `SELECT id, payment_intent_id, amount_cents, currency, status
         FROM marketplace_transactions
        WHERE order_id = $1 AND payment_intent_id = $2
        LIMIT 1`,
      [orderId, paymentIntentId]
    );
    const storedTransaction = transaction.rows[0];
    if (!storedTransaction) {
      return sendError(res, 403, 'Payment does not belong to this order');
    }

    // Retrieve PaymentIntent from Stripe and verify the values used to create
    // the order transaction before changing local payment state.
    const paymentIntent = isPracticeMode() && !process.env.STRIPE_SECRET_KEY
      ? {
        id: paymentIntentId,
        status: 'succeeded',
        amount: Number(storedTransaction.amount_cents),
        amount_received: Number(storedTransaction.amount_cents),
        currency: String(storedTransaction.currency || 'usd').toLowerCase(),
        metadata: { orderId: String(orderId), userId: String(userId) },
      }
      : await stripe.paymentIntents.retrieve(paymentIntentId);

    const currentStatus=order.rows[0].status;
    if (currentStatus==='cancelled'||currentStatus==='refunded')return sendError(res,409,'This order was cancelled and cannot be paid','order_not_payable');
    if(paymentIntent.status!=='succeeded')settlement.verifyCardEvidence(order.rows[0],storedTransaction,paymentIntent,{requireSucceeded:false});
    if (paymentIntent.status === 'succeeded') {
      const result=await settlement.settleCard(pool,{orderId,paymentIntent,customerId:userId,req});
      const transitioned=result.transitioned;
      if(!transitioned){
        require('../services/retailCashbackService').hookRetailCashback(orderId,'earn');
        return res.json({success:true,data:{orderId,status:result.order.status,alreadyPaid:true,pickupCode:result.order.pickup_code||null}});
      }
      const paidAmount=Number(paymentIntent.amount_received),actualCurrency='usd';
      // Process affiliate commissions if applicable
      await processAffiliateCommissions(orderId, userId);

      // P3-11-F07: audit the order -> paid money movement. Fail closed
      // (throwOnError): a dropped audit row must surface as a 500 rather
      // than leave a paid order with no audit trail.
      try {
        await logAdminAction({
          adminId: userId,
          action: 'marketplace_order_paid',
          targetType: 'marketplace_order',
          targetId: String(orderId),
          description: `Marketplace order ${orderId} marked paid (${paidAmount} ${actualCurrency})`,
          before: { status: order.rows[0].status },
          after: {
            status: 'paid',
            amount_cents: paidAmount,
            currency: actualCurrency,
            payment_intent_id: paymentIntentId,
          },
          throwOnError: true,
          // Audit fix, finding 35: stamp impersonated_by (NULL direct).
          req,
        });
      } catch (auditErr) {
        logger.error('Marketplace order audit write failed', { orderId, error: auditErr.message });
        return sendError(res, 500, 'Order was paid but could not be audited; contact support');
      }
      // Review P2-9-F13: franchise royalties accrue on marketplace sales too,
      // not just job completion. Non-blocking; the royalty service is
      // idempotent per order.
      try {
        const { accrueTerritoryRoyalty } = require('../services/franchiseRoyaltyService');
        const shipAddr = order.rows[0].shipping_address || {};
        await accrueTerritoryRoyalty({
          client: pool,
          amountCents: Number(order.rows[0].total_cents || 0),
          city: shipAddr.city || null,
          region: shipAddr.state || null,
          // FRA-03: the shipping address country scopes the match; the
          // service fails closed on a missing or non-ISO-2 value.
          country: shipAddr.country || null,
          sourceType: 'marketplace_sale',
          sourceId: String(orderId),
          description: `Territory royalty — marketplace order #${orderId}`,
        });
      } catch (royaltyErr) {
        logger.warn('Failed to accrue franchise royalty for marketplace order (non-fatal)', { error: royaltyErr.message, orderId });
      }

      // Send confirmation and payment emails (async, don't block response).
      // Only when this call transitioned the order (see the guard above):
      // the webhook sends the same two mails when it is the transitioner.
      // Cashback earn at paid (slice C); idempotent, sweep-backed.
      require('../services/retailCashbackService').hookRetailCashback(orderId, 'earn');
      if (transitioned) {
        setImmediate(async () => {
          await sendOrderConfirmationEmail(orderId);
          await sendPaymentReceivedEmail(orderId);
        });
      }

      res.json({
        success: true,
        data: {
          orderId,
          status: 'paid',
          pickupCode: order.rows[0].pickup_code || null,
          message: 'Payment confirmed successfully'
        }
      });
    } else if (paymentIntent.status === 'requires_action') {
      res.json({
        success: false,
        data: {
          requiresAction: true,
          clientSecret: paymentIntent.client_secret
        }
      });
    } else {
      sendError(res, 400, `Payment status: ${paymentIntent.status}`);
    }
  } catch (error) {
    logger.error('Error confirming payment', { error });
    if(error instanceof AppError || error.statusCode===409)return sendError(res,error.statusCode||error.status,error.message,error.code);
    sendError(res, 500, 'Failed to confirm payment');
  }
}

// Server cancel of a pending checkout: the client Cancel button
// retires the intent for real (verified Stripe cancel, tender
// restore) instead of only forgetting it locally while it stays
// completable.
async function cancelPaymentIntent(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const cartId = req.params?.cartId || req.body?.cartId;
    const orderId = req.body?.orderId;
    if (!cartId || !orderId) {
      return sendValidationError(res, { orderId: 'Order ID required' });
    }
    const pendings = await listPendingOrders(cartId, userId);
    const pending = pendings.find((row) => String(row.id) === String(orderId));
    if (!pending) {
      const { rows } = await pool.query(
        'SELECT status FROM marketplace_orders WHERE id = $1 AND customer_id = $2 AND cart_id = $3',
        [orderId, userId, cartId]);
      if (!rows.length) return sendError(res, 404, 'Order not found');
      return res.json({ success: true, data: { orderId, status: rows[0].status, alreadyTerminal: true } });
    }
    await retirePendingOrder(pending, 'checkout_cancelled_by_buyer');
    return res.json({ success: true, data: { orderId, status: 'cancelled' } });
  } catch (error) {
    if (error instanceof AppError) return sendError(res, error.status, error.message, error.code);
    logger.error('Error cancelling payment intent', { error });
    return sendError(res, 500, 'Failed to cancel payment');
  }
}

async function processAffiliateCommissions(orderId, userId) {
  try {
    // AFF-03: join the click log on the product, never on the
    // affiliate URL (not unique: one line matched many log rows and
    // every match inserted a click and bumped conversions). One
    // deterministic log row per product (the earliest), referrer
    // lines only, and the insert is idempotent per (order, link):
    // a confirm retry records nothing twice. The recorded user is
    // the referrer who earned the conversion, not the buyer.
    const orderItems = await pool.query(
      `SELECT oi.product_id, oi.affiliate_helper_id, mp.affiliate_url,
              (SELECT al.id FROM affiliate_links_log al
                WHERE al.product_id = oi.product_id
                ORDER BY al.created_at ASC, al.id ASC LIMIT 1) AS affiliate_link_id
         FROM marketplace_order_items oi
         JOIN marketplace_products mp ON oi.product_id = mp.id
        JOIN marketplace_orders mo ON mo.id = oi.order_id
        WHERE oi.order_id = $1
          AND oi.attribution_kind IS DISTINCT FROM 'legacy_buyer_rebate'
          AND oi.affiliate_helper_id IS NOT NULL
          AND oi.affiliate_helper_id <> mo.customer_id`,
      [orderId]
    );

    for (const item of orderItems.rows) {
      if (!item.affiliate_url || !item.affiliate_link_id) continue;
      const inserted = await pool.query(
        `INSERT INTO affiliate_clicks
           (affiliate_link_id, user_id, converted_to_order_id, session_id)
         SELECT $1, $2, $3, NULL
          WHERE NOT EXISTS (
            SELECT 1 FROM affiliate_clicks
             WHERE converted_to_order_id = $3 AND affiliate_link_id = $1
          )
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [item.affiliate_link_id, item.affiliate_helper_id, orderId]
      );
      if (inserted.rows.length) {
        await pool.query(
          `UPDATE affiliate_links_log
              SET conversions = conversions + 1,
                  confirmed_conversions = confirmed_conversions + 1
            WHERE id = $1`,
          [item.affiliate_link_id]
        );
        logger.debug('Affiliate conversion recorded', {
          orderId, affiliateLinkId: item.affiliate_link_id,
        });
      }
    }

    logger.info('Affiliate conversions processed', { orderId, itemCount: orderItems.rows.length });
  } catch (error) {
    logger.error('Error processing affiliate conversions', { error });
    // Don't fail the order if affiliate processing fails
  }
}

async function getMarketplaceOrder(req, res) {
  // Read-only buyer view of one marketplace order. The order lookup is
  // scoped to the requesting buyer in SQL (id AND customer_id); another
  // buyer's order and a missing order both return the same 404, so no
  // order existence or ownership information leaks across buyers.
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { orderId } = req.params;
    if (!orderId) return sendError(res, 400, 'Order ID required');

    // Slice 6f (D-838/D-839): the buyer sees the stored shipment
    // state (shipped_at, tracking_number) and the delivery stamp
    // (delivered_at, D-842) on the same row. A null tracking number
    // means none was provided, never an invented one.
    const order = await pool.query(
      `SELECT id, customer_id, cart_id, total_cents, subtotal_cents,
              tax_cents, shipping_cents, discount_cents, status,
              currency_code, hub_marketplace_order_id,
              shipping_address, fulfillment_method,
              CASE WHEN hub_marketplace_order_id IS NULL AND NOT EXISTS(SELECT 1 FROM marketplace_suborders s WHERE s.order_id=marketplace_orders.id) AND status IN ('paid', 'processing', 'completed')
                   THEN pickup_code ELSE NULL END AS pickup_code,
              bonus_paid_minor, credit_paid_minor,
              pickup_window_start, pickup_window_end, pickup_ready_at,
              created_at, completed_at,
              shipped_at, tracking_number, delivered_at
         FROM marketplace_orders
        WHERE id = $1 AND customer_id = $2`,
      [orderId, userId]
    );
    if (!order.rows.length) return sendError(res, 404, 'Order not found');

    // Slice 6f (D-840): per-line fulfilled state, stored on the item
    // row; the remaining quantity and the none/partial/full summary are
    // derived here, never stored, so they cannot drift from the lines.
    const items = await pool.query(
      `SELECT oi.id, oi.product_id, oi.suborder_id, oi.quantity, oi.fulfilled_quantity,
              oi.status, oi.unit_price_cents,
              oi.total_price_cents, mp.name AS product_name,to_jsonb(oi)->>'variant_label_snapshot' AS variant_label_snapshot,to_jsonb(oi)->>'variant_sku_snapshot' AS variant_sku_snapshot
         FROM marketplace_order_items oi
         JOIN marketplace_products mp ON mp.id = oi.product_id
        WHERE oi.order_id = $1
        ORDER BY oi.id`,
      [orderId]
    );
    // The canonical marketplace row is an accounting projection for Hub
    // orders, not a Stripe/supplier order. Its parcel collection, holds,
    // returns and settlement evidence live in the authenticated Hub desk.
    if (order.rows[0].hub_marketplace_order_id) {
      return res.json({ success: true, data: {
        order: order.rows[0], items: items.rows, fulfillment: null,
        delays: [], payment: null, cashback: null,
      } });
    }
    const fulfilledQuantity = items.rows.reduce((sum, row) => sum + Number(row.fulfilled_quantity || 0), 0);
    const totalQuantity = items.rows.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
    const fulfillment = {
      status: totalQuantity <= 0 || fulfilledQuantity <= 0
        ? 'none'
        : fulfilledQuantity >= totalQuantity ? 'full' : 'partial',
      fulfilled_quantity: fulfilledQuantity,
      total_quantity: totalQuantity,
    };
    // Slice 6f (D-841): open supplier-flagged delays on this order,
    // reason + message + raised time only — no program internals. An
    // empty list means no delay is flagged, never an invented one.
    const delays = await pool.query(
      `SELECT reason, message, created_at
         FROM affiliate_supplier_order_delays
        WHERE order_id = $1 AND status = 'open'
        ORDER BY created_at DESC`,
      [orderId]
    );

    const payment = await pool.query(
      `SELECT payment_intent_id, amount_cents, currency, status, completed_at
         FROM marketplace_transactions
        WHERE order_id = $1
        ORDER BY created_at DESC
        LIMIT 1`,
      [orderId]
    );

    // Buyer-only Bonus Credit receipt (slice C); the order lookup
    // above is already scoped to this buyer.
    let cashbackReceipt = null;
    try {
      cashbackReceipt = await require('../services/retailCashbackService')
        .receiptForRetailOrder(orderId, userId);
    } catch (receiptErr) {
      logger.warn('[checkout] cashback receipt failed', { error: receiptErr.message });
    }
    const suborders=await require('../services/marketplaceFulfillment').readFulfillment(pool,orderId,{buyer:true});
    res.json({
      success: true,
      data: {
        order: order.rows[0],suborders,
        items: items.rows,
        fulfillment,
        delays: delays.rows,
        payment: payment.rows[0] || null,
        cashback: cashbackReceipt,
      },
    });
  } catch (error) {
    logger.error('Error getting marketplace order', { error });
    sendError(res, 500, 'Failed to get order');
  }
}

module.exports = {
  getCheckoutSession,
  quotePromo,
  createPaymentIntent,
  cancelPaymentIntent,
  confirmPayment,
  retirePendingOrder,
  listPendingOrders,
  getMarketplaceOrder,
  parseFulfillment,
  cancelIntentVerified,
  processAffiliateCommissions,
};
