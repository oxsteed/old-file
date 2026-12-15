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
    const { rowCount } = await client.query(
      `UPDATE marketplace_products
          SET reserved_quantity = COALESCE(reserved_quantity, 0) + $2,
              updated_at = NOW()
        WHERE id = $1
          AND COALESCE(quantity_available, 0) - COALESCE(reserved_quantity, 0) >= $2`,
      [line.product_id, line.quantity]
    );
    if (!rowCount) throw new OutOfStockError(line.product_id);
    await client.query(
      `INSERT INTO marketplace_stock_reservations (order_id, product_id, quantity, status)
       VALUES ($1, $2, $3, 'reserved')
       ON CONFLICT (order_id, product_id) DO NOTHING`,
      [orderId, line.product_id, line.quantity]
    );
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
 * MK-03: cancel the order's open Stripe PaymentIntents so a
 * cancelled order can never be paid afterwards. Best effort per
 * intent: a provider failure is logged and the local transaction
 * status still moves to 'canceled', and confirmPayment refuses any
 * order that is not pending, so the local state fails closed even
 * if Stripe keeps the intent open.
 */
async function cancelOpenPaymentIntents(pool, stripe, orderId) {
  const { rows } = await pool.query(
    `SELECT payment_intent_id FROM marketplace_transactions
      WHERE order_id = $1
        AND status IN ('requires_payment_method', 'requires_confirmation',
                       'requires_action', 'processing')`,
    [orderId]
  );
  for (const row of rows) {
    if (stripe && typeof stripe.paymentIntents?.cancel === 'function') {
      try {
        await stripe.paymentIntents.cancel(row.payment_intent_id);
      } catch (err) {
        // An already-succeeded or already-canceled intent rejects the
        // cancel; that is not a reason to keep the local row open.
        logger.warn('Failed to cancel marketplace PaymentIntent on order cancel', {
          orderId, paymentIntentId: row.payment_intent_id, error: err.message,
        });
      }
    }
    await pool.query(
      `UPDATE marketplace_transactions
          SET status = 'canceled', updated_at = CURRENT_TIMESTAMP
        WHERE order_id = $1 AND payment_intent_id = $2
          AND status IN ('requires_payment_method', 'requires_confirmation',
                         'requires_action', 'processing')`,
      [orderId, row.payment_intent_id]
    );
  }
  return { cancelled: rows.length };
}

module.exports = {
  OutOfStockError,
  aggregateLines,
  reserveStockForOrder,
  commitStockForOrder,
  releaseStockForOrder,
  cancelOpenPaymentIntents,
};
