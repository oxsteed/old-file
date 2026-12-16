'use strict';

// MK-02 (sector audit 2026-12-15): marketplace stock reservation.
// Checkout used to check quantity_available and then do nothing, so
// the last unit could be sold many times. The flow now is:
//   reserve  at payment-intent/order creation (atomic conditional
//            update: quantity_available - reserved_quantity >= qty)
//   commit   when the order transitions pending -> paid
//            (quantity_available and reserved_quantity both drop,
//            quantity_sold rises)
//   release  when a pending order is cancelled or expires
//            (reserved_quantity drops, stock is sellable again)
// marketplace_stock_reservations is the idempotency anchor: only a
// row still 'reserved' can commit or release, so retries of confirm,
// webhook, or cancel never move the same units twice. All functions
// take the caller's transaction client so the stock move commits or
// rolls back with the order transition it belongs to.

const logger = require('../utils/logger');

class OutOfStockError extends Error {
  constructor(productId) {
    super('One or more items are out of stock');
    this.name = 'OutOfStockError';
    this.status = 409;
    this.statusCode = 409;
    this.code = 'out_of_stock';
    this.productId = productId;
  }
}

// Aggregate duplicate product lines so one reservation row carries
// the full quantity for the order.
function aggregateLines(lines) {
  const byProduct = new Map();
  for (const line of lines || []) {
    const productId = line.product_id || line.productId;
    const quantity = Number(line.quantity);
    if (!productId || !Number.isInteger(quantity) || quantity <= 0) {
      throw new OutOfStockError(productId || null);
    }
    byProduct.set(productId, (byProduct.get(productId) || 0) + quantity);
  }
  return [...byProduct.entries()].map(([product_id, quantity]) => ({ product_id, quantity }));
}

/**
 * Reserve stock for a new pending order. Throws OutOfStockError when
 * any line cannot be fully reserved; the caller's transaction rolls
 * back, so a partial reservation never survives.
 */
async function reserveStockForOrder(client, orderId, lines) {
  for (const line of aggregateLines(lines)) {
    // Review fix (LOW 6): insert the idempotency row FIRST. A retry
    // of the same reservation finds its row already there and must
    // not increment reserved_quantity a second time; only the call
    // that inserted the row moves the counter.
    const { rows: inserted } = await client.query(
      `INSERT INTO marketplace_stock_reservations (order_id, product_id, quantity, status)
       VALUES ($1, $2, $3, 'reserved')
       ON CONFLICT (order_id, product_id) DO NOTHING
       RETURNING order_id`,
      [orderId, line.product_id, line.quantity]
    );
    if (!inserted.length) {
      const { rows: existing } = await client.query(
        `SELECT quantity, status FROM marketplace_stock_reservations
          WHERE order_id = $1 AND product_id = $2`,
        [orderId, line.product_id]
      );
      if (existing[0] && existing[0].status === 'reserved'
        && Number(existing[0].quantity) === line.quantity) {
        continue; // idempotent retry: counter already carries these units
      }
      throw new OutOfStockError(line.product_id);
    }
    const { rowCount } = await client.query(
      `UPDATE marketplace_products
          SET reserved_quantity = COALESCE(reserved_quantity, 0) + $2,
              updated_at = NOW()
        WHERE id = $1
          AND COALESCE(quantity_available, 0) - COALESCE(reserved_quantity, 0) >= $2`,
      [line.product_id, line.quantity]
    );
    if (!rowCount) {
      await client.query(
        `DELETE FROM marketplace_stock_reservations
          WHERE order_id = $1 AND product_id = $2 AND status = 'reserved'`,
        [orderId, line.product_id]
      );
      throw new OutOfStockError(line.product_id);
    }
  }
}

/**
 * Commit reservations when the order is paid. Idempotent: rows that
 * already committed or released are untouched. A paid order with no
 * reservation rows (created before reservations existed) decrements
 * directly, floored at zero, because the money already moved and
 * refusing the paid transition would strand a real payment; the
 * shortfall is logged for ops instead of inventing stock.
 */
async function commitStockForOrder(client, orderId) {
  const { rows: reserved } = await client.query(
    `UPDATE marketplace_stock_reservations
        SET status = 'committed', updated_at = NOW()
      WHERE order_id = $1 AND status = 'reserved'
      RETURNING product_id, quantity`,
    [orderId]
  );
  for (const row of reserved) {
    await client.query(
      `UPDATE marketplace_products
          SET quantity_available = GREATEST(0, COALESCE(quantity_available, 0) - $2),
              reserved_quantity = GREATEST(0, COALESCE(reserved_quantity, 0) - $2),
              quantity_sold = COALESCE(quantity_sold, 0) + $2,
              updated_at = NOW()
        WHERE id = $1`,
      [row.product_id, row.quantity]
    );
  }
  if (reserved.length) return { committed: reserved.length, legacy: false };

  const { rows: existing } = await client.query(
    'SELECT COUNT(*)::int AS n FROM marketplace_stock_reservations WHERE order_id = $1',
    [orderId]
  );
  if (existing[0] && existing[0].n > 0) return { committed: 0, legacy: false };

  const { rows: lines } = await client.query(
    `SELECT product_id, SUM(quantity)::int AS quantity
       FROM marketplace_order_items WHERE order_id = $1 GROUP BY product_id`,
    [orderId]
  );
  for (const line of lines) {
    const { rows: updated } = await client.query(
      `UPDATE marketplace_products
          SET quantity_available = GREATEST(0, COALESCE(quantity_available, 0) - $2),
              quantity_sold = COALESCE(quantity_sold, 0) + $2,
              updated_at = NOW()
        WHERE id = $1
        RETURNING quantity_available`,
      [line.product_id, line.quantity]
    );
    if (!updated.length) {
      logger.warn('Paid marketplace order line has no product row to decrement', {
        orderId, productId: line.product_id,
      });
    }
  }
  return { committed: lines.length, legacy: true };
}

/**
 * Release reservations when a pending order is cancelled or expires.
 * Idempotent for the same reason as commit.
 */
async function releaseStockForOrder(client, orderId) {
  const { rows: released } = await client.query(
    `UPDATE marketplace_stock_reservations
        SET status = 'released', updated_at = NOW()
      WHERE order_id = $1 AND status = 'reserved'
      RETURNING product_id, quantity`,
    [orderId]
  );
  for (const row of released) {
    await client.query(
      `UPDATE marketplace_products
          SET reserved_quantity = GREATEST(0, COALESCE(reserved_quantity, 0) - $2),
              updated_at = NOW()
        WHERE id = $1`,
      [row.product_id, row.quantity]
    );
  }
  return { released: released.length };
}

/**
 * Review fix (MED 2, D-2211): a full refund restocks. Committed
 * reservations return their units to quantity_available and unwind
 * quantity_sold; a reservation still 'reserved' (payment succeeded
 * but the paid transition never ran) simply releases its hold.
 * Idempotent: only rows still committed/reserved move, and the
 * 'restocked' status is the anchor, so a replayed refund settlement
 * never restocks twice. Legacy paid orders with no reservation rows
 * get restocked rows inserted as the anchor before units return.
 * Partial refunds do not restock (D-2211): the amount is not
 * itemized and the buyer may keep the goods.
 */
async function restockStockForOrder(client, orderId) {
  const { rows: moved } = await client.query(
    `WITH prior AS (
       SELECT order_id, product_id, quantity, status AS prior_status
         FROM marketplace_stock_reservations
        WHERE order_id = $1 AND status IN ('committed', 'reserved')
        FOR UPDATE
     ), moved AS (
       UPDATE marketplace_stock_reservations r
          SET status = 'restocked', updated_at = NOW()
         FROM prior
        WHERE r.order_id = prior.order_id AND r.product_id = prior.product_id
          AND r.status = prior.prior_status
       RETURNING r.product_id, r.quantity, prior.prior_status
     )
     SELECT product_id, quantity, prior_status FROM moved`,
    [orderId]
  );
  let restocked = 0;
  for (const row of moved) {
    if (row.prior_status === 'committed') {
      // Units had left quantity_available and entered quantity_sold
      // at payment; a full refund returns both.
      await client.query(
        `UPDATE marketplace_products
            SET quantity_available = COALESCE(quantity_available, 0) + $2,
                quantity_sold = GREATEST(0, COALESCE(quantity_sold, 0) - $2),
                updated_at = NOW()
          WHERE id = $1`,
        [row.product_id, row.quantity]
      );
    } else {
      // Still only a hold: releasing it makes the units sellable
      // again without inventing stock or unwinding a sale.
      await client.query(
        `UPDATE marketplace_products
            SET reserved_quantity = GREATEST(0, COALESCE(reserved_quantity, 0) - $2),
                updated_at = NOW()
          WHERE id = $1`,
        [row.product_id, row.quantity]
      );
    }
    restocked += 1;
  }
  if (moved.length) return { restocked };

  const { rows: existing } = await client.query(
    'SELECT COUNT(*)::int AS n FROM marketplace_stock_reservations WHERE order_id = $1',
    [orderId]
  );
  if (existing[0] && existing[0].n > 0) return { restocked: 0 };

  const { rows: lines } = await client.query(
    `SELECT product_id, SUM(quantity)::int AS quantity
       FROM marketplace_order_items WHERE order_id = $1 GROUP BY product_id`,
    [orderId]
  );
  for (const line of lines) {
    const { rows: inserted } = await client.query(
      `INSERT INTO marketplace_stock_reservations (order_id, product_id, quantity, status)
       VALUES ($1, $2, $3, 'restocked')
       ON CONFLICT (order_id, product_id) DO NOTHING
       RETURNING order_id`,
      [orderId, line.product_id, line.quantity]
    );
    if (!inserted.length) continue;
    await client.query(
      `UPDATE marketplace_products
          SET quantity_available = COALESCE(quantity_available, 0) + $2,
              quantity_sold = GREATEST(0, COALESCE(quantity_sold, 0) - $2),
              updated_at = NOW()
        WHERE id = $1`,
      [line.product_id, line.quantity]
    );
    restocked += 1;
  }
  return { restocked };
}

class PaymentReconciliationError extends Error {
  constructor(message, code = 'payment_reconciliation_required') {
    super(message);
    this.name = 'PaymentReconciliationError';
    this.status = 409;
    this.statusCode = 409;
    this.code = code;
  }
}

const OPEN_INTENT_STATUSES = [
  'requires_payment_method', 'requires_confirmation',
  'requires_action', 'processing',
];

/**
 * Review fix (HIGH 1, D-2214): before any pending order is
 * cancelled or expired, reconcile its PaymentIntents with Stripe.
 * The old cancel swallowed Stripe's refusal and marked the local
 * transaction canceled even when the intent had already SUCCEEDED:
 * buyer paid, order cancelled, stock released and resold, no
 * refund. Money fails closed now:
 *   - succeeded intent: the order transitions pending -> paid and
 *     stock commits in one transaction; the caller must not cancel.
 *   - open intent: cancelled at Stripe first, only then marked
 *     canceled locally.
 *   - anything unverifiable (no Stripe client, retrieve/cancel
 *     failure, evidence mismatch, terminal order with a succeeded
 *     intent): PaymentReconciliationError, local state untouched,
 *     so the caller refuses or retries instead of stranding money.
 */
async function reconcileOrderPaymentBeforeCancel(pool, stripe, orderId) {
  const { rows } = await pool.query(
    `SELECT mt.payment_intent_id, mt.amount_cents, mt.currency, mt.status,
            mo.status AS order_status, mo.customer_id
       FROM marketplace_transactions mt
       JOIN marketplace_orders mo ON mo.id = mt.order_id
      WHERE mt.order_id = $1
        AND mt.status IN ('requires_payment_method', 'requires_confirmation',
                          'requires_action', 'processing', 'succeeded')`,
    [orderId]
  );
  let cancelled = 0;
  for (const row of rows) {
    if (!stripe || typeof stripe.paymentIntents?.retrieve !== 'function') {
      throw new PaymentReconciliationError(
        'Payment state cannot be verified right now. Please try again shortly.'
      );
    }
    let intent;
    try {
      intent = await stripe.paymentIntents.retrieve(row.payment_intent_id);
    } catch (err) {
      logger.warn('Failed to retrieve marketplace PaymentIntent before cancel', {
        orderId, paymentIntentId: row.payment_intent_id, error: err.message,
      });
      throw new PaymentReconciliationError(
        'Payment state cannot be verified right now. Please try again shortly.'
      );
    }
    if (intent.status === 'succeeded') {
      const paidAmount = Number(intent.amount_received ?? intent.amount ?? 0);
      const metadataOrderId = String(intent.metadata?.orderId || intent.metadata?.order_id || '');
      if (paidAmount !== Number(row.amount_cents)
        || String(intent.currency || '').toLowerCase() !== String(row.currency || 'usd').toLowerCase()
        || (metadataOrderId && metadataOrderId !== String(orderId))) {
        throw new PaymentReconciliationError(
          'Payment evidence does not match this order and needs reconciliation.'
        );
      }
      if (['cancelled', 'refunded'].includes(row.order_status)) {
        // Paid money against a terminal order: never resurrect it
        // and never pretend it was cancelled cleanly. A refund or
        // support reconciliation is required.
        throw new PaymentReconciliationError(
          'This order was already paid and needs a refund, not a cancellation.',
          'order_already_paid'
        );
      }
      const { withTransaction } = require('../utils/transaction');
      const transitioned = await withTransaction(pool, async (client) => {
        const { rows: updated } = await client.query(
          `UPDATE marketplace_orders
              SET status = 'paid', updated_at = CURRENT_TIMESTAMP,
                  completed_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND status = 'pending'
            RETURNING id`,
          [orderId]
        );
        await client.query(
          `UPDATE marketplace_transactions
              SET status = 'succeeded', updated_at = CURRENT_TIMESTAMP,
                  completed_at = CURRENT_TIMESTAMP
            WHERE order_id = $1 AND payment_intent_id = $2`,
          [orderId, row.payment_intent_id]
        );
        if (updated.length) await commitStockForOrder(client, orderId);
        return updated.length > 0;
      }, 'marketplace_paid_reconcile_before_cancel');
      logger.warn('Marketplace order was already paid at cancel time; transitioned to paid', {
        orderId, paymentIntentId: row.payment_intent_id, transitioned,
      });
      // Cashback earn at paid (slice C); idempotent, sweep-backed.
      require('./retailCashbackService').hookRetailCashback(orderId, 'earn');
      return { paid: true, cancelled, paymentIntentId: row.payment_intent_id, transitioned };
    }
    if (intent.status === 'canceled') {
      await pool.query(
        `UPDATE marketplace_transactions
            SET status = 'canceled', updated_at = CURRENT_TIMESTAMP
          WHERE order_id = $1 AND payment_intent_id = $2
            AND status = ANY($3)`,
        [orderId, row.payment_intent_id, OPEN_INTENT_STATUSES]
      );
      cancelled += 1;
      continue;
    }
    if (!OPEN_INTENT_STATUSES.includes(intent.status) || intent.status === 'processing') {
      throw new PaymentReconciliationError(
        'Payment is still processing and cannot be cancelled yet. Please try again shortly.'
      );
    }
    let cancelledIntent;
    try {
      cancelledIntent = await stripe.paymentIntents.cancel(row.payment_intent_id);
    } catch (err) {
      // Stripe refuses to cancel a succeeded intent. Re-read the
      // truth instead of marking the local row canceled on a guess.
      logger.warn('Stripe refused marketplace PaymentIntent cancel; re-checking status', {
        orderId, paymentIntentId: row.payment_intent_id, error: err.message,
      });
      let rechecked = null;
      try {
        rechecked = await stripe.paymentIntents.retrieve(row.payment_intent_id);
      } catch { /* fall through to reconciliation error */ }
      if (rechecked && rechecked.status === 'succeeded') {
        throw new PaymentReconciliationError(
          'This order was already paid and needs a refund, not a cancellation.',
          'order_already_paid'
        );
      }
      if (!rechecked || rechecked.status !== 'canceled') {
        throw new PaymentReconciliationError(
          'Payment cancellation could not be confirmed. Please try again shortly.'
        );
      }
      cancelledIntent = rechecked;
    }
    if (cancelledIntent.status !== 'canceled') {
      throw new PaymentReconciliationError(
        'Payment cancellation could not be confirmed. Please try again shortly.'
      );
    }
    await pool.query(
      `UPDATE marketplace_transactions
          SET status = 'canceled', updated_at = CURRENT_TIMESTAMP
        WHERE order_id = $1 AND payment_intent_id = $2
          AND status = ANY($3)`,
      [orderId, row.payment_intent_id, OPEN_INTENT_STATUSES]
    );
    cancelled += 1;
  }
  return { paid: false, cancelled };
}

/**
 * Backwards-compatible name. Semantics changed by the HIGH 1 fix:
 * this now reconciles first and throws instead of swallowing a
 * Stripe refusal, and reports { paid: true } when the money had
 * already moved. Callers must not cancel the order when paid.
 */
async function cancelOpenPaymentIntents(pool, stripe, orderId) {
  return reconcileOrderPaymentBeforeCancel(pool, stripe, orderId);
}

module.exports = {
  OutOfStockError,
  aggregateLines,
  reserveStockForOrder,
  commitStockForOrder,
  releaseStockForOrder,
  restockStockForOrder,
  PaymentReconciliationError,
  reconcileOrderPaymentBeforeCancel,
  cancelOpenPaymentIntents,
};
