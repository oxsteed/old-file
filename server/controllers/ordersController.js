const pool = require('../db');
const logger = require('../utils/logger');
const { sendError } = require('../utils/apiError');
const { AppError } = require('../middleware/errorHandler');
const { sendNotification } = require('../services/notificationService');
const { hasGlobalGrant } = require('../middleware/adminAuth');
const stripe = require('../practice/stripeClient.js').getStripeClient();
const { processMarketplaceRefund } = require('../services/marketplaceRefundService');
const { withTransaction } = require('../utils/transaction');
const { releaseStockForOrder, reconcileOrderPaymentBeforeCancel } = require('../services/marketplaceStock');
const { resolveOpenOrderDelays } = require('../services/affiliateSupplierOrders');
const {
  validateReturnLines,
  recordReturnEvent,
  getReturnReceipt,
  shipReturnBack,
} = require('../services/affiliateSupplierReturns');

async function getOrders(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');

    const { status, skip = 0, limit = 20 } = req.query;
    let query = 'SELECT * FROM marketplace_orders WHERE customer_id = $1';
    const params = [userId];

    if (status) {
      query += ` AND status = $${params.length + 1}`;
      params.push(status);
    }

    query += ' ORDER BY created_at DESC LIMIT $' + (params.length + 1) + ' OFFSET $' + (params.length + 2);
    params.push(limit, skip);

    const orders = await pool.query(query, params);

    res.json({
      success: true,
      data: orders.rows
    });
  } catch (error) {
    logger.error('Error fetching orders', { error });
    sendError(res, 500, 'Failed to fetch orders');
  }
}

async function getOrder(req, res) {
  try {
    const { orderId } = req.params;
    const userId = req.user?.id;

    if (!userId) return sendError(res, 401, 'Unauthorized');

    // Fetch order
    const order = await pool.query(
      'SELECT * FROM marketplace_orders WHERE id = $1 AND customer_id = $2',
      [orderId, userId]
    );

    if (!order.rows.length) return sendError(res, 404, 'Order not found');

    // Fetch order items with product details
    const items = await pool.query(
      `SELECT oi.*, mp.name, mp.description, mp.product_image_url AS image_url
       FROM marketplace_order_items oi
       JOIN marketplace_products mp ON oi.product_id = mp.id
       WHERE oi.order_id = $1`,
      [orderId]
    );

    // Fetch transaction details
    const transaction = await pool.query(
      'SELECT * FROM marketplace_transactions WHERE order_id = $1',
      [orderId]
    );

    // Fetch return requests (Group 1, item 35) so the order page can show
    // the status of any return the customer opened.
    const returns = await pool.query(
      `SELECT * FROM order_return_requests
        WHERE order_id = $1 AND user_id = $2
        ORDER BY created_at DESC`,
      [orderId, userId]
    );

    // Batch B: child suborders, Credit allocations, and the manual
    // record (explicitly not guaranteed) ride with the parent.
    const suborders = await pool.query(
      `SELECT s.*, b.business_name AS seller_business_name
         FROM marketplace_suborders s
         LEFT JOIN businesses b ON b.id = s.seller_business_id
        WHERE s.order_id = $1 ORDER BY s.id`, [orderId])
      .then((r) => r.rows).catch(() => []);
    const creditAllocations = await pool.query(
      `SELECT id, suborder_id, seller_business_id, amount_minor,
              refunded_minor, status
         FROM marketplace_credit_allocations
        WHERE order_id = $1 ORDER BY id`, [orderId])
      .then((r) => r.rows).catch(() => []);
    const manualPayment = await pool.query(
      `SELECT id, payment_request_id, provider, amount_minor, currency_code,
              guarantee_status, status, confirmed_at
         FROM marketplace_manual_payments WHERE order_id = $1`, [orderId])
      .then((r) => r.rows[0] || null).catch(() => null);

    res.json({
      success: true,
      data: {
        ...order.rows[0],
        items: items.rows,
        transaction: transaction.rows[0] || null,
        return_requests: returns.rows,
        suborders,
        credit_allocations: creditAllocations,
        manual_payment: manualPayment,
        payment_guaranteed: manualPayment ? false : null,
      }
    });
  } catch (error) {
    logger.error('Error fetching order', { error });
    sendError(res, 500, 'Failed to fetch order');
  }
}

async function getOrderStats(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');

    const stats = await pool.query(
      `SELECT
        COUNT(*) as total_orders,
        SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END) as completed_orders,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending_orders,
        SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) as cancelled_orders,
        SUM(total_cents) as total_spent_cents,
        AVG(total_cents) as average_order_value_cents
       FROM marketplace_orders
       WHERE customer_id = $1`,
      [userId]
    );

    res.json({
      success: true,
      data: stats.rows[0]
    });
  } catch (error) {
    logger.error('Error fetching order stats', { error });
    sendError(res, 500, 'Failed to fetch order stats');
  }
}

async function cancelOrder(req, res, next) {
  try {
    const { orderId } = req.params;
    const userId = req.user?.id;

    if (!userId) {
      throw new AppError('Authentication required', 401, 'no_auth');
    }

    // Check order exists and belongs to user
    const order = await pool.query(
      'SELECT * FROM marketplace_orders WHERE id = $1 AND customer_id = $2',
      [orderId, userId]
    );

    if (!order.rows.length) {
      throw new AppError('Order not found', 404, 'order_not_found');
    }

    if (order.rows[0].status !== 'pending' && order.rows[0].status !== 'paid') {
      throw new AppError(`Cannot cancel order in ${order.rows[0].status} status`, 400, 'invalid_order_state');
    }

    const currentOrder = order.rows[0];
    if(currentOrder.hub_marketplace_order_id)throw new AppError('Use Hub Station order workflow',409,'hub_commerce_order');
    if (currentOrder.status === 'pending') {
      // Review fix (HIGH 1, D-2214): a pending order whose
      // PaymentIntent already succeeded is a paid order. Reconcile
      // with Stripe before cancelling anything; if the money moved,
      // the order transitions to paid (stock committed) and this
      // cancel becomes the paid-order refund below. If payment
      // state cannot be verified, this throws and nothing cancels.
      const reconciled = await reconcileOrderPaymentBeforeCancel(pool, stripe, orderId);
      if (reconciled.paid) currentOrder.status = 'paid';
    }
    if (currentOrder.status === 'paid') {
      const bonusPaidMinor = Math.max(0, Number(currentOrder.bonus_paid_minor) || 0);
      const creditPaidMinor = Math.max(0, Number(currentOrder.credit_paid_minor) || 0);
      const discountCents = Math.max(0, Number(currentOrder.discount_cents) || 0);
      // Cash leg only: total already includes tax/shipping and the
      // discount comes off before tenders. Ignoring Credit/discount
      // overstated the Stripe refund and made cancel unrefundable.
      const chargeCents = Math.max(0,
        Number(currentOrder.total_cents || 0) - discountCents - bonusPaidMinor - creditPaidMinor);
      if (!stripe && chargeCents > 0) {
        throw new AppError('Refunds are temporarily unavailable. Please contact support.', 503, 'refund_unavailable');
      }

      const refundResult = await processMarketplaceRefund({
        orderId,
        // Bonus tender: only the cash charge refunds through
        // Stripe; the bonus share returns as bonus. A full-bonus
        // order declares fullRefund for local settlement.
        ...(chargeCents > 0
          ? { requestedAmountCents: chargeCents }
          : { fullRefund: true }),
        reason: String(req.body?.reason || 'Cancelled by customer').slice(0, 500),
        actorUserId: userId,
        requestId: req.get('Idempotency-Key') || req.body?.idempotencyKey || `customer-cancel-${orderId}`,
      });
      if (refundResult.refund.status !== 'succeeded') {
        throw new AppError('Refund is still processing. Please check the order again shortly.', 202, 'refund_processing');
      }

      logger.info('Paid marketplace order cancelled and refunded', {
        orderId,
        userId,
        refundId: refundResult.refund.provider_refund_id,
      });
      return res.json({ success: true, data: refundResult.order });
    }

    // Pending and unpaid at Stripe: the reconcile above cancelled
    // the open PaymentIntent, so the order can never be paid after
    // cancellation. Release the stock reservation (MK-02) in the
    // same transaction as the status move.
    const updatedOrder = await withTransaction(pool, async (client) => {
      const result = await client.query(
        `UPDATE marketplace_orders
         SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND customer_id = $2 AND status = 'pending'
         RETURNING *`,
        [orderId, userId]
      );
      if (result.rows.length) {
        await releaseStockForOrder(client, orderId);
        await require('../services/promoRedemptionService').reversePromo(client, {
          surface: 'marketplace', referenceId: orderId, reason: 'order_cancelled' });
      }
      return result;
    });
    if (!updatedOrder.rows.length) {
      throw new AppError('Order state changed while cancelling.', 409, 'order_state_conflict');
    }

    if (Math.max(0, Number(currentOrder.bonus_paid_minor) || 0) > 0) {
      await require('../services/bonusTenderService').restoreBonusTenderFull({
        userId, currencyCode: currentOrder.currency_code || 'USD',
        referenceType: 'marketplace_order', referenceId: String(orderId),
        reason: 'order_cancelled',
      });
    }
    if (Math.max(0, Number(currentOrder.credit_paid_minor) || 0) > 0) {
      await require('../services/marketplaceCreditTender').restoreCreditTender({
        orderId, creditPaidMinor: Number(currentOrder.credit_paid_minor),
        reason: 'order_cancelled',
      });
    }
    logger.info('Order cancelled', { orderId, userId });

    res.json({
      success: true,
      data: updatedOrder.rows[0]
    });
  } catch (error) {
    next(error);
  }
}

// G1-B6 (D-672/D-673): a return request reaches the seller side and
// the admin side. The marketplace records no seller on the order or the
// product (both are platform-sourced), so the "merchant" is the helper
// who built the cart the order was checked out from
// (shopping_carts.helper_id via marketplace_orders.cart_id). An order
// with no cart has no merchant to notify and reaches the admins only.
// Admins follow the dispute_opened pattern: active admins and
// super_admins, gated on the manage_operations grant the admin return
// queue itself requires. Per-recipient failures are swallowed
// (allSettled): the request row is already stored and the caller
// already has their 201.
async function notifyReturnRequested({ returnRequest, order, customerId }) {
  const data = { return_id: returnRequest.id, order_id: order.id };

  let merchantId = null;
  if (order.cart_id) {
    const { rows: cartRows } = await pool.query(
      'SELECT helper_id FROM shopping_carts WHERE id = $1',
      [order.cart_id]
    );
    merchantId = cartRows[0]?.helper_id || null;
  }

  const { rows: adminRows } = await pool.query(
    `SELECT id, role FROM users
       WHERE role IN ('admin', 'super_admin')
         AND is_active = true
         AND deleted_at IS NULL`
  );
  const eligibleAdminRows = (await Promise.all(
    adminRows.map(async (admin) => (
      admin.role === 'super_admin' || await hasGlobalGrant(admin.id, 'manage_operations')
        ? admin
        : null
    ))
  )).filter(Boolean);

  const sends = [];
  // The helper buying from their own cart is the customer already; a
  // notice about their own request would be noise.
  if (merchantId && merchantId !== customerId) {
    sends.push(sendNotification({
      userId: merchantId,
      type: 'marketplace_return_requested',
      data,
      action_url: '/marketplace/returns',
      idempotencyKey: `marketplace-return:${returnRequest.id}:merchant:${merchantId}`,
    }));
  }
  for (const admin of eligibleAdminRows) {
    sends.push(sendNotification({
      userId: admin.id,
      type: 'marketplace_return_requested',
      data,
      action_url: '/admin/orders',
      idempotencyKey: `marketplace-return:${returnRequest.id}:admin:${admin.id}`,
    }));
  }
  await Promise.allSettled(sends);
}

async function createReturnRequest(req, res, next) {
  try {
    const { orderId } = req.params;
    const userId = req.user?.id;

    if (!userId) {
      throw new AppError('Authentication required', 401, 'no_auth');
    }

    const reason = String(req.body?.reason || '').trim();
    if (!reason) {
      throw new AppError('A reason for the return is required.', 400, 'validation_failed');
    }
    if (reason.length > 1000) {
      throw new AppError('Reason must be 1000 characters or fewer.', 400, 'validation_failed');
    }

    // The order must belong to the caller; a stranger gets 404, never a
    // hint that the order exists.
    const order = await pool.query(
      'SELECT * FROM marketplace_orders WHERE id = $1 AND customer_id = $2',
      [orderId, userId]
    );
    if (!order.rows.length) {
      throw new AppError('Order not found', 404, 'order_not_found');
    }

    // Only orders the customer actually paid for (or that are being
    // fulfilled) can be returned. Pending orders are cancelled, not
    // returned; cancelled/refunded orders are already closed.
    if(order.rows[0].hub_marketplace_order_id)throw new AppError('Use Hub Station dispute workflow',409,'hub_commerce_order');
    const status = order.rows[0].status;
    if (!['paid', 'processing', 'completed'].includes(status)) {
      throw new AppError(`Cannot request a return for an order in ${status} status`, 400, 'invalid_order_state');
    }

    // Group 1, item 35: a return request is a record only. It never issues
    // a refund; refunds stay in the existing money-approvals flow.
    // Slice 6h (786, D-866): the request, its lines, and its 'requested'
    // event insert in one transaction, so a request can never exist
    // without its receipt. A re-submit of the same request — same
    // reason and same lines while one is open — is an idempotent 200
    // with the existing request and alreadyOpen, so a double-click or
    // a retried call never 409s the buyer; a different request while
    // one is open is still the 409.
    const rawLines = req.body?.lines;
    const lines = rawLines === undefined ? undefined : rawLines;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [lockedOrder] } = await client.query(
        'SELECT * FROM marketplace_orders WHERE id = $1 FOR UPDATE',
        [orderId]
      );
      if (!lockedOrder) {
        throw new AppError('Order not found', 404, 'order_not_found');
      }
      // Idempotency runs before the cumulative bound: the open
      // request's own lines already count toward that bound, so
      // re-validating the same lines would 409 the very re-submit it
      // should accept.
      const { rows: [open] } = await client.query(
        `SELECT * FROM order_return_requests
          WHERE order_id = $1 AND user_id = $2
            AND status IN ('requested', 'approved', 'return_shipped', 'received')
          ORDER BY created_at DESC LIMIT 1`,
        [orderId, userId]
      );
      if (open) {
        const rawWanted = new Map();
        let rawWellFormed = lines === undefined || lines === null || Array.isArray(lines);
        if (Array.isArray(lines)) {
          for (const entry of lines) {
            const itemId = Number(entry && entry.itemId);
            const quantity = entry && entry.quantity;
            if (!Number.isInteger(itemId) || itemId <= 0
              || !Number.isInteger(quantity) || quantity <= 0
              || rawWanted.has(itemId)) {
              rawWellFormed = false;
              break;
            }
            rawWanted.set(itemId, quantity);
          }
        }
        const { rows: openLines } = await client.query(
          `SELECT order_item_id, quantity FROM order_return_request_lines
            WHERE return_request_id = $1 ORDER BY order_item_id ASC`,
          [open.id]
        );
        const sameReason = open.reason === reason.slice(0, 1000);
        const sortedRaw = [...rawWanted.entries()].sort((a, b) => a[0] - b[0]);
        const sameLines = rawWellFormed
          && openLines.length === sortedRaw.length
          && openLines.every((l, i) => Number(l.order_item_id) === sortedRaw[i][0]
            && Number(l.quantity) === sortedRaw[i][1]);
        if (sameReason && sameLines) {
          await client.query('COMMIT');
          return res.status(200).json({ success: true, data: open, alreadyOpen: true });
        }
        throw new AppError('A return is already open for this order.', 409, 'return_already_open');
      }
      const normalizedLines = await validateReturnLines(client, { orderId, lines });
      let created;
      try {
        const { rows } = await client.query(
          `INSERT INTO order_return_requests (order_id, user_id, reason, status)
           VALUES ($1, $2, $3, 'requested')
           RETURNING *`,
          [orderId, userId, reason.slice(0, 1000)]
        );
        created = rows[0];
      } catch (err) {
        // The partial unique index allows one open request per order.
        if (err.code === '23505') {
          throw new AppError('A return is already open for this order.', 409, 'return_already_open');
        }
        throw err;
      }
      for (const line of normalizedLines) {
        await client.query(
          `INSERT INTO order_return_request_lines (return_request_id, order_item_id, quantity)
           VALUES ($1, $2, $3)`,
          [created.id, line.itemId, line.quantity]
        );
      }
      await recordReturnEvent(client, {
        returnId: created.id, event: 'requested', actorId: userId, note: null,
      });
      await client.query('COMMIT');
      // G1-B6: the request now reaches someone. Notify the helper who
      // sold the order through the cart and the operations admins, after
      // the row is stored. A notification failure never fails the
      // request itself (dispute_opened pattern).
      try {
        await notifyReturnRequested({ returnRequest: created, order: order.rows[0], customerId: userId });
      } catch (notifErr) {
        logger.warn('Marketplace return notification failed', { returnId: created.id, error: notifErr.message });
      }
      logger.info('Marketplace return requested', { orderId, userId, returnId: created.id });
      return res.status(201).json({ success: true, data: created });
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch {}
      throw err;
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
}

// Return request receipt (786, D-866): the stored request plus its
// lines, its transition events, and its replacement, with the derived
// tracking state. Buyer-scoped: another buyer's return and a missing
// return both answer the same 404.
async function getReturnReceiptById(req, res, next) {
  try {
    const { orderId, returnId } = req.params;
    const userId = req.user?.id;
    if (!userId) {
      throw new AppError('Authentication required', 401, 'no_auth');
    }
    const receipt = await getReturnReceipt(pool, { orderId, userId, returnId });
    if (!receipt) {
      throw new AppError('Return not found', 404, 'return_not_found');
    }
    res.json({ success: true, data: receipt });
  } catch (error) {
    next(error);
  }
}

// Return tracking (789, D-869): the buyer ships the approved return
// back. The service enforces the state rule and stores the tracking
// number; the order row is never touched.
// G15-B3 (D-906): the supplier hears the ship-back after commit. The
// supplier resolves from the return lines' snapshot program (the
// commission rows are the pre-snapshot fallback, the same durable
// branch the inbox uses); a mixed return notifies each distinct
// program owner once. A notify failure is logged (and incidented) and
// never fails the ship-back.
async function shipBackReturn(req, res, next) {
  try {
    const { orderId, returnId } = req.params;
    const userId = req.user?.id;
    if (!userId) {
      throw new AppError('Authentication required', 401, 'no_auth');
    }
    const { trackingNumber } = req.body || {};
    const { return: updated } = await shipReturnBack({
      pool, orderId, userId, returnId, trackingNumber,
    });
    res.json({ success: true, data: updated });
    try {
      const { rows: suppliers } = await pool.query(
        `SELECT DISTINCT ap.helper_id
           FROM order_return_request_lines l
           JOIN marketplace_order_items oi ON oi.id = l.order_item_id
           JOIN affiliate_programs ap ON ap.id = oi.affiliate_program_id
          WHERE l.return_request_id = $1 AND oi.affiliate_program_id IS NOT NULL
          UNION
         SELECT DISTINCT ap.helper_id
           FROM affiliate_commissions ac
           JOIN affiliate_programs ap ON ap.id = ac.affiliate_program_id
          WHERE ac.order_id = $2
            AND NOT EXISTS (
              SELECT 1 FROM order_return_request_lines l2
              JOIN marketplace_order_items oi2 ON oi2.id = l2.order_item_id
              WHERE l2.return_request_id = $1 AND oi2.affiliate_program_id IS NOT NULL
            )`,
        [returnId, orderId]
      );
      await Promise.allSettled(suppliers.map(async ({ helper_id: supplierId }) => {
        try {
          const result = await sendNotification({
            userId: supplierId,
            type: 'supplier_return_shipped_back',
            data: { order_id: orderId, return_id: returnId, tracking_number: updated.return_tracking_number || undefined, params: { orderId } },
            action_url: '/affiliate',
            idempotencyKey: `supplier-return-shipped-back:${returnId}:${supplierId}`,
          });
          if (result && result.success !== true) {
            logger.warn('Failed to notify supplier of return ship-back', { orderId, returnId, supplierId, error: result.error || 'send_failed' });
            try {
              await require('../services/incidentStore').recordIncident({
                type: 'supplier_return_shipback_notice_failed',
                severity: 'medium',
                message: `Supplier return ship-back notice failed for return ${returnId}`,
                dedupeKey: `supplier-return-shipback-notify:${returnId}:${supplierId}`,
                details: { orderId, returnId, supplierId, error: result.error || 'send_failed' },
              });
            } catch (incidentError) {
              logger.warn('Supplier return ship-back notice incident failed', { returnId, error: incidentError.message });
            }
          }
        } catch (err) {
          logger.warn('Failed to notify supplier of return ship-back', { orderId, returnId, supplierId, error: err.message });
        }
      }));
    } catch (err) {
      logger.warn('Failed to resolve suppliers for return ship-back notice', { orderId, returnId, error: err.message });
    }
  } catch (error) {
    next(error);
  }
}

async function getReturnRequests(req, res, next) {
  try {
    const { orderId } = req.params;
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');

    const order = await pool.query(
      'SELECT id FROM marketplace_orders WHERE id = $1 AND customer_id = $2',
      [orderId, userId]
    );
    if (!order.rows.length) return sendError(res, 404, 'Order not found');

    const { rows } = await pool.query(
      `SELECT * FROM order_return_requests
        WHERE order_id = $1 AND user_id = $2
        ORDER BY created_at DESC`,
      [orderId, userId]
    );
    res.json({ success: true, data: rows });
  } catch (error) {
    next(error);
  }
}

async function cancelReturnRequest(req, res, next) {
  try {
    const { orderId, returnId } = req.params;
    const userId = req.user?.id;
    if (!userId) {
      throw new AppError('Authentication required', 401, 'no_auth');
    }
    // Slice 6h (786): the cancellation and its event move together, so
    // the timeline can never miss a terminal state.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `UPDATE order_return_requests
            SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
          WHERE id = $1 AND order_id = $2 AND user_id = $3 AND status = 'requested'
          RETURNING *`,
        [returnId, orderId, userId]
      );
      if (!rows.length) {
        await client.query('ROLLBACK');
        throw new AppError('Return request not found or no longer open', 404, 'return_not_found');
      }
      await recordReturnEvent(client, {
        returnId, event: 'cancelled', actorId: userId, note: null,
      });
      await client.query('COMMIT');
      res.json({ success: true, data: rows[0] });
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch {}
      throw err;
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
}

// Group 15 Slice 6f (780, D-842): the buyer confirms delivery. The
// confirmation is a state change and an audit record only: it moves no
// money and changes no payout state. Commissions are created by the
// nightly batch from paid/processing/completed orders (D-838) and
// confirmed by time/refund guards, never by order status, and refunds
// stay available on completed orders (the migration-603 graph allows
// completed -> refunded). The only legal source transition is
// processing -> completed (migration 603), so a paid order must ship
// first; the graph is the second line of defense (23514 -> 409).
// Confirming twice is an idempotent 200 with alreadyConfirmed. Any
// open supplier delay on the order resolves in the same transaction
// (resolved_by_delivery), so the delay episode closes with the
// delivery. The supplier sees the completed status + delivered_at in
// their inbox; no notice is sent on confirmation.
async function confirmDelivery(req, res, next) {
  try {
    const { orderId } = req.params;
    const userId = req.user?.id;
    if (!userId) {
      throw new AppError('Authentication required', 401, 'no_auth');
    }

    // Owner check in SQL: another buyer's order and a missing order
    // both return the same 404, the same shape as getMarketplaceOrder.
    const { rows: [order] } = await pool.query(
      'SELECT * FROM marketplace_orders WHERE id = $1 AND customer_id = $2',
      [orderId, userId]
    );
    if (!order) {
      throw new AppError('Order not found', 404, 'order_not_found');
    }
    if(order.hub_marketplace_order_id)throw new AppError('Use Station recipient proof',409,'hub_commerce_order');
    if (order.status === 'completed' && order.delivered_at) {
      return res.json({ success: true, data: order, alreadyConfirmed: true });
    }
    if (order.status !== 'processing' && order.status !== 'completed') {
      throw new AppError(
        `Delivery can only be confirmed for a shipped order, not a ${order.status} order`,
        409,
        'invalid_order_state'
      );
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [locked] } = await client.query(
        'SELECT * FROM marketplace_orders WHERE id = $1 FOR UPDATE',
        [orderId]
      );
      if (!locked || (locked.status !== 'processing' && locked.status !== 'completed')) {
        throw new AppError(
          `Delivery can only be confirmed for a shipped order, not a ${locked ? locked.status : 'missing'} order`,
          409,
          'invalid_order_state'
        );
      }
      const alreadyConfirmed = locked.status === 'completed' && locked.delivered_at;
      const { rows: [updated] } = await client.query(
        `UPDATE marketplace_orders
            SET status = 'completed', delivered_at = COALESCE(delivered_at, CURRENT_TIMESTAMP),
                updated_at = CURRENT_TIMESTAMP
          WHERE id = $1
          RETURNING *`,
        [orderId]
      );
      if (!alreadyConfirmed) {
        await client.query(
          `INSERT INTO order_action_log (order_id, action_type, action_details, performed_by)
           VALUES ($1, 'delivery_confirmed', $2, $3)`,
          [orderId, JSON.stringify({ confirmedBy: 'buyer' }), userId]
        );
      }
      // Delivery closes any open delay episode on this order, across
      // programs: the order is in the buyer's hands.
      await resolveOpenOrderDelays(client, { orderId, programId: null, resolution: 'resolved_by_delivery', userId });
      await client.query('COMMIT');
      // Cashback earn backstop (slice C): earn fires at paid, this
      // idempotent hook covers a missed paid hook.
      require('../services/retailCashbackService').hookRetailCashback(orderId, 'earn');
      return res.json({ success: true, data: updated, alreadyConfirmed: Boolean(alreadyConfirmed) });
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch {}
      if (err && err.code === '23514') {
        throw new AppError('Delivery can only be confirmed for a shipped order', 409, 'invalid_order_state');
      }
      throw err;
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
}

module.exports = {
  getOrders,
  getOrder,
  getOrderStats,
  cancelOrder,
  createReturnRequest,
  getReturnRequests,
  getReturnReceiptById,
  shipBackReturn,
  cancelReturnRequest,
  confirmDelivery
};
