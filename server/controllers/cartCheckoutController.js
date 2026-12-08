const stripe = process.env.STRIPE_SECRET_KEY ? require('stripe')(process.env.STRIPE_SECRET_KEY) : null;
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const logger = require('../utils/logger');
const { sendError, sendValidationError, AppError } = require('../utils/apiError');
const { calculateTax } = require('../services/taxService');
const { validateAndApplyDiscount, recordDiscountUsage } = require('../services/discountService');
const { calculateShipping, isValidShippingAddress } = require('../services/shippingService');
const { sendOrderConfirmationEmail, sendPaymentReceivedEmail } = require('../services/orderNotificationService');
const { logAdminAction } = require('../services/auditService');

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

    const items = await pool.query(
      `SELECT sci.*, mp.name, mp.price_cents, mp.is_active, mp.is_available
       FROM shopping_cart_items sci
       JOIN marketplace_products mp ON sci.product_id = mp.id
       WHERE sci.cart_id = $1`,
      [cartId]
    );

    if (!items.rows.length) return sendError(res, 400, 'Cart is empty');

    const unavailable = items.rows.filter(item => item.is_active !== true || item.is_available !== true);
    if (unavailable.length) {
      return sendError(res, 409, `${unavailable.length} item(s) are no longer available`, 'cart_item_unavailable');
    }

    // Validate stock and calculate totals
    let subtotal = 0;
    for (const item of items.rows) {
      subtotal += item.quantity * item.price_cents;
    }

    const tax = calculateTax(subtotal, {});
    const total = subtotal + tax;

    res.json({
      success: true,
      data: {
        cartId,
        // Carts are USD-only today; the currency rides with the amounts
        // so the client never has to assume it (M19).
        currency: 'USD',
        items: items.rows.map(i => ({
          id: i.id,
          productId: i.product_id,
          name: i.name,
          quantity: i.quantity,
          unitPrice: i.price_cents,
          totalPrice: i.quantity * i.price_cents
        })),
        subtotal,
        tax,
        total
      }
    });
  } catch (error) {
    logger.error('Error getting checkout session', { error });
    sendError(res, 500, 'Failed to get checkout session');
  }
}

async function createPaymentIntent(req, res) {
  let order = null;
  let paymentIntent = null;
  try {
    validateStripe();
    const { cartId: bodyCartId, email, shippingAddress, discountCode } = req.body;
    const routeCartId = req.params?.cartId || null;
    if (routeCartId && bodyCartId && String(routeCartId) !== String(bodyCartId)) {
      return sendValidationError(res, { cartId: 'Cart ID does not match the checkout route' });
    }
    const cartId = routeCartId || bodyCartId;
    const userId = req.user?.id;

    if (!userId) return sendError(res, 401, 'Unauthorized');
    if (!cartId) return sendValidationError(res, { cartId: 'Cart ID required' });

    // Fetch cart and items
    const cart = await pool.query(
      'SELECT * FROM shopping_carts WHERE id = $1 AND helper_id = $2',
      [cartId, userId]
    );

    if (!cart.rows.length) return sendError(res, 404, 'Cart not found');

    const items = await pool.query(
      `SELECT sci.*, mp.id as product_id, mp.price_cents, mp.affiliate_url, mp.source,
              mp.quantity_available, mp.business_product_id, mp.source_business_id,
              mp.is_active, mp.is_available
       FROM shopping_cart_items sci
       JOIN marketplace_products mp ON sci.product_id = mp.id
       WHERE sci.cart_id = $1`,
      [cartId]
    );

    if (!items.rows.length) return sendError(res, 400, 'Cart is empty');

    const unavailable = items.rows.filter(item => item.is_active !== true || item.is_available !== true);
    if (unavailable.length) {
      return sendError(res, 409, `${unavailable.length} item(s) are no longer available`, 'cart_item_unavailable');
    }

    // Validate all items are in stock
    const outOfStock = items.rows.filter(item => !item.quantity_available || item.quantity > item.quantity_available);
    if (outOfStock.length > 0) {
      return sendError(res, 400, `${outOfStock.length} item(s) out of stock`);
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
        quantity: item.quantity,
        unit_price_cents: unit,
        total_price_cents: itemTotal,
        affiliate_url: item.affiliate_url,
        source: item.source,
        pricing_applied: item.applied || [],
      });
    }

    const tax = calculateTax(subtotal, shippingAddress);

    // Calculate shipping if shipping address is provided
    let shipping = 0;
    if (shippingAddress && isValidShippingAddress(shippingAddress)) {
      shipping = calculateShipping(shippingAddress, lineItems.length, 0);
    }

    // Apply discount code if provided
    let discountCents = 0;
    let discountCodeId = null;
    let discountValidation = null;

    if (discountCode) {
      const productIds = lineItems.map(item => item.product_id);
      discountValidation = await validateAndApplyDiscount(discountCode, subtotal, null, productIds);
      if (discountValidation.isValid) {
        discountCents = discountValidation.discountCents;
        discountCodeId = discountValidation.codeId;
      }
    }

    const total = subtotal + tax + shipping - discountCents;

    if (total <= 0) return sendError(res, 400, 'Invalid order total');

    // Review P3-1092: a double-submit or retry for the same cart and total
    // resumes the existing pending order/PaymentIntent instead of minting a
    // second completable one. A per-cart advisory lock serialises racers.
    const reuse = await withTransaction(pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`marketplace-cart-checkout:${cartId}`]);
      const { rows } = await client.query(
        `SELECT o.id, mt.payment_intent_id, mt.client_secret
           FROM marketplace_orders o
           JOIN marketplace_transactions mt ON mt.order_id = o.id
          WHERE o.cart_id = $1 AND o.customer_id = $2 AND o.status = 'pending'
            AND o.total_cents = $3 AND o.created_at > NOW() - INTERVAL '30 minutes'
            AND mt.status IN ('requires_payment_method', 'requires_confirmation', 'requires_action')
          ORDER BY o.created_at DESC LIMIT 1`,
        [cartId, userId, total]
      );
      return rows[0] || null;
    });
    if (reuse) {
      if (!reuse.payment_intent_id || !reuse.client_secret) {
        if (reuse.payment_intent_id && typeof stripe?.paymentIntents?.cancel === 'function') {
          await stripe.paymentIntents.cancel(reuse.payment_intent_id).catch((cancelError) => logger.warn('Failed to cancel unusable marketplace replay intent', {
            paymentIntentId: reuse.payment_intent_id,
            error: cancelError.message,
          }));
        }
        await pool.query(
          `UPDATE marketplace_transactions
              SET status = 'canceled', updated_at = CURRENT_TIMESTAMP
            WHERE order_id = $1 AND payment_intent_id = $2
              AND status IN ('requires_payment_method', 'requires_confirmation', 'requires_action')`,
          [reuse.id, reuse.payment_intent_id],
        );
        await pool.query(
          `UPDATE marketplace_orders
              SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND status = 'pending'`,
          [reuse.id],
        );
        return sendError(
          res,
          503,
          'Payment processor returned an unusable payment session',
          'payment_intent_unavailable'
        );
      }
      return res.json({
        success: true,
        data: {
          orderId: reuse.id,
          clientSecret: reuse.client_secret,
          paymentIntentId: reuse.payment_intent_id,
          total,
          email,
          publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
          resumed: true,
        },
      });
    }

    // Create order and payment intent in transaction
    order = await withTransaction(pool, async (client) => {
      // Create order
      const orderResult = await client.query(
        `INSERT INTO marketplace_orders
         (customer_id, cart_id, total_cents, subtotal_cents, tax_cents, shipping_cents, discount_cents, status, shipping_address)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [userId, cartId, total, subtotal, tax, shipping, discountCents, 'pending', JSON.stringify(shippingAddress || {})]
      );

      const orderId = orderResult.rows[0].id;

      // G15-A5 (D-900): snapshot the attribution onto the order lines
      // in the same transaction as the order. The buyer's active
      // program of the derived type (same home_depot/custom rule as
      // the batch) is resolved once; a line with no matching active
      // program snapshots NULL on both columns, and the batch and the
      // inbox never read the cart row again. The snapshot is the
      // anchor from here on: deleting the cart cannot orphan it.
      const { programTypeForAffiliateProduct, PAYABLE_PROGRAM_TYPES } = require('../services/affiliateProgramReadiness');
      const { rows: buyerPrograms } = await client.query(
        `SELECT id, program_type FROM affiliate_programs
          WHERE helper_id = $1 AND status = 'active' AND program_type = ANY($2)`,
        [userId, [...PAYABLE_PROGRAM_TYPES]]
      );
      const programByType = new Map(buyerPrograms.map((p) => [p.program_type, p]));

      // Create order items
      for (const item of lineItems) {
        const program = item.affiliate_url
          ? programByType.get(programTypeForAffiliateProduct(item.source, item.affiliate_url)) || null
          : null;
        await client.query(
          `INSERT INTO marketplace_order_items
           (order_id, product_id, quantity, unit_price_cents, total_price_cents, affiliate_helper_id, affiliate_program_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [orderId, item.product_id, item.quantity, item.unit_price_cents, item.total_price_cents,
           program ? userId : null, program ? program.id : null]
        );
      }

      return orderResult.rows[0];
    });

    // Create Stripe PaymentIntent
    paymentIntent = await stripe.paymentIntents.create({
      amount: total,
      currency: 'usd',
      receipt_email: email,
      metadata: {
        orderId: order.id.toString(),
        cartId: cartId.toString(),
        userId: userId.toString()
      }
    }, { idempotencyKey: `marketplace-order-pi:${order.id}` });
    const validatedPaymentIntent = requirePaymentIntentHandoff(paymentIntent);

    // Store transaction record
    await pool.query(
      `INSERT INTO marketplace_transactions
       (order_id, payment_intent_id, amount_cents, currency, status, client_secret)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [order.id, validatedPaymentIntent.id, total, 'usd', validatedPaymentIntent.status, validatedPaymentIntent.clientSecret]
    );

    res.json({
      success: true,
      data: {
        orderId: order.id,
        clientSecret: validatedPaymentIntent.clientSecret,
        paymentIntentId: validatedPaymentIntent.id,
        total,
        // The currency this intent actually charges in; the client
        // renders amounts in it instead of assuming USD (M19).
        currency: 'USD',
        email,
        publishableKey: process.env.STRIPE_PUBLISHABLE_KEY
      }
    });
  } catch (error) {
    // The order is created before Stripe because the deterministic idempotency
    // key is derived from its id. If Stripe succeeds but recording the local
    // transaction fails, compensate the external intent and close the local
    // order so retries cannot strand a chargeable, ownerless payment.
    if (paymentIntent?.id && typeof stripe?.paymentIntents?.cancel === 'function') {
      try {
        await stripe.paymentIntents.cancel(paymentIntent.id);
      } catch (cancelError) {
        logger.error('Failed to cancel orphaned marketplace PaymentIntent', {
          orderId: order?.id,
          paymentIntentId: paymentIntent.id,
          error: cancelError.message,
        });
      }
    }
    if (order?.id) {
      await pool.query(
        `UPDATE marketplace_orders
            SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
          WHERE id = $1 AND status = 'pending'`,
        [order.id]
      ).catch((cancelError) => logger.error('Failed to cancel marketplace order after checkout error', {
        orderId: order.id,
        error: cancelError.message,
      }));
    }
    logger.error('Error creating payment intent', { error });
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
    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);

    const expectedAmount = Number(storedTransaction.amount_cents);
    const paidAmount = Number(paymentIntent.amount_received || paymentIntent.amount || 0);
    const expectedCurrency = String(storedTransaction.currency || 'usd').toLowerCase();
    const actualCurrency = String(paymentIntent.currency || '').toLowerCase();
    const metadataOrderId = String(paymentIntent.metadata?.orderId || '');
    const metadataUserId = String(paymentIntent.metadata?.userId || '');

    if (
      paidAmount !== expectedAmount ||
      actualCurrency !== expectedCurrency ||
      metadataOrderId !== String(orderId) ||
      (metadataUserId && metadataUserId !== String(userId))
    ) {
      logger.warn('PaymentIntent validation failed during checkout confirmation', {
        orderId,
        paymentIntentId,
        expectedAmount,
        paidAmount,
        expectedCurrency,
        actualCurrency,
      });
      return sendError(res, 409, 'Payment does not match this order');
    }

    if (paymentIntent.status === 'succeeded') {
      // Keep the paid transition and its growth event in one transaction so
      // an outbox row can never describe a payment state that did not commit.
      // Dec 2 audit batch (C7): the order-lifecycle mails were restored from
      // commented-out dead code, so the send below must fire only when THIS
      // call transitioned the order. The webhook path already guards on its
      // own transitioned flag; without this guard, a webhook that won the
      // race would send one copy and this path would send a second.
      const transitioned = await withTransaction(pool, async (client) => {
        const transitioned = await client.query(
          `UPDATE marketplace_orders
           SET status = $1, updated_at = CURRENT_TIMESTAMP, completed_at = CURRENT_TIMESTAMP
           WHERE id = $2 AND status IS DISTINCT FROM $1
           RETURNING id`,
          ['paid', orderId]
        );

        await client.query(
          `UPDATE marketplace_transactions
           SET status = $1, updated_at = CURRENT_TIMESTAMP, completed_at = CURRENT_TIMESTAMP
           WHERE order_id = $2`,
          ['succeeded', orderId]
        );

        if (transitioned.rows.length) {
          const { emitDomainEvent, commerceEventProps } = require('../growth/emit');
          await emitDomainEvent(client, 'marketplace.order_paid', commerceEventProps({
            id: orderId,
            amount_minor: paidAmount,
            currency: actualCurrency.toUpperCase(),
          }), { userId, req });
        }

        return transitioned.rows.length > 0;
      }, 'marketplace_order_paid_growth');

      // Clear cart items after successful payment
      if (order.rows[0].cart_id) {
        await pool.query(
          'DELETE FROM shopping_cart_items WHERE cart_id = $1',
          [order.rows[0].cart_id]
        );
        logger.info('Cart cleared after payment', { cartId: order.rows[0].cart_id, orderId });
      }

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
    sendError(res, 500, 'Failed to confirm payment');
  }
}

async function processAffiliateCommissions(orderId, userId) {
  try {
    const orderItems = await pool.query(
      `SELECT oi.*, mp.affiliate_url, al.id as affiliate_link_id
       FROM marketplace_order_items oi
       JOIN marketplace_products mp ON oi.product_id = mp.id
       LEFT JOIN affiliate_links_log al ON mp.affiliate_url = al.affiliate_url
       WHERE oi.order_id = $1`,
      [orderId]
    );

    for (const item of orderItems.rows) {
      if (item.affiliate_url && item.affiliate_link_id) {
        // Track click/conversion in affiliate_clicks table
        await pool.query(
          `INSERT INTO affiliate_clicks
           (affiliate_link_id, user_id, converted_to_order_id, session_id)
           VALUES ($1, $2, $3, $4)`,
          [
            item.affiliate_link_id,
            userId,
            orderId,
            null // Session ID would come from tracking pixel if available
          ]
        );

        // Update affiliate_links_log conversion count
        await pool.query(
          `UPDATE affiliate_links_log
           SET conversions = conversions + 1, confirmed_conversions = confirmed_conversions + 1
           WHERE id = $1`,
          [item.affiliate_link_id]
        );

        logger.debug('Affiliate click recorded', { orderId, affiliateLinkId: item.affiliate_link_id });
      }
    }

    logger.info('Affiliate clicks processed', { orderId, itemCount: orderItems.rows.length });
  } catch (error) {
    logger.error('Error processing affiliate clicks', { error });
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
              shipping_address, created_at, completed_at,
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
      `SELECT oi.id, oi.product_id, oi.quantity, oi.fulfilled_quantity,
              oi.status, oi.unit_price_cents,
              oi.total_price_cents, mp.name AS product_name
         FROM marketplace_order_items oi
         JOIN marketplace_products mp ON mp.id = oi.product_id
        WHERE oi.order_id = $1
        ORDER BY oi.id`,
      [orderId]
    );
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

    res.json({
      success: true,
      data: {
        order: order.rows[0],
        items: items.rows,
        fulfillment,
        delays: delays.rows,
        payment: payment.rows[0] || null,
      },
    });
  } catch (error) {
    logger.error('Error getting marketplace order', { error });
    sendError(res, 500, 'Failed to get order');
  }
}

module.exports = {
  getCheckoutSession,
  createPaymentIntent,
  confirmPayment,
  getMarketplaceOrder
};
