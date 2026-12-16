'use strict';

// Review P1-236: pay_now orders are created before the Stripe Checkout
// session. If the customer abandons checkout, the order used to sit in
// received/requires_payment forever. Stripe Checkout sessions expire after
// at most 24h, so anything older than the grace window can never be paid.
//
// Bonus-tender guard: cancelling restores the bonus reserve, so a
// session that is still completable must never be swept. The
// grace window is floored at 25h and, when a session id is
// stamped, the session is verified expired/complete-unpaid or
// expired at Stripe before the order moves; anything
// unverifiable or still open is skipped for the next sweep.

const pool = require('../db');
const logger = require('../utils/logger');

const ABANDONED_PAY_NOW_HOURS = Number(process.env.FOOD_ABANDONED_PAY_NOW_HOURS || 25);

function sessionOf(row) {
  const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
  return {
    sessionId: meta.checkoutSessionId || meta.stripeCheckout?.sessionId || null,
    connectedAccountId: meta.stripeCheckout?.connectedAccountId || null,
  };
}

// True only when the session can never collect money again.
async function sessionRetired(row, stripeClient) {
  const { sessionId, connectedAccountId } = sessionOf(row);
  if (!sessionId) return true;
  const stripe = stripeClient
    || (process.env.STRIPE_SECRET_KEY ? new (require('stripe'))(process.env.STRIPE_SECRET_KEY) : null);
  if (!stripe?.checkout?.sessions?.retrieve) return false;
  const opts = connectedAccountId ? { stripeAccount: connectedAccountId } : undefined;
  let session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId, opts);
  } catch (err) {
    logger.warn('[foodAbandoned] checkout session unverifiable; not sweeping', {
      orderId: row.id, error: err.message,
    });
    return false;
  }
  if (session?.payment_status === 'paid') return false;
  if (session?.status === 'expired') return true;
  if (session?.status === 'complete') return session.payment_status !== 'paid';
  if (session?.status === 'open' && stripe.checkout.sessions.expire) {
    try {
      const expired = await stripe.checkout.sessions.expire(sessionId, opts);
      return expired?.status === 'expired';
    } catch (err) {
      logger.warn('[foodAbandoned] checkout session expire failed; not sweeping', {
        orderId: row.id, error: err.message,
      });
      return false;
    }
  }
  return false;
}

async function cancelAbandonedPayNowOrders(db = pool, { hours = ABANDONED_PAY_NOW_HOURS, stripeClient = null } = {}) {
  const effectiveHours = Math.max(25, Number(hours) || 25);
  const { rows: candidates } = await db.query(
    `SELECT id, restaurant_id, customer_id, currency_code, bonus_paid_minor, metadata
       FROM food_orders
      WHERE status = 'received'
        AND payment_status = 'requires_payment'
        AND COALESCE(metadata->>'paymentMode', '') = 'pay_now'
        AND created_at < NOW() - ($1::int * INTERVAL '1 hour')
      ORDER BY id LIMIT 200`,
    [effectiveHours]
  );
  const cancelledRows = [];
  for (const row of candidates) {
    if (!(await sessionRetired(row, stripeClient))) continue;
    const { rows } = await db.query(
      `UPDATE food_orders
          SET status = 'cancelled',
              cancelled_at = COALESCE(cancelled_at, NOW()),
              payment_status = 'failed',
              metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('cancelReason', 'payment_abandoned'),
              updated_at = NOW()
        WHERE id = $1 AND status = 'received'
          AND payment_status = 'requires_payment'
          AND COALESCE(metadata->>'paymentMode', '') = 'pay_now'
        RETURNING id, restaurant_id, customer_id, currency_code, bonus_paid_minor`,
      [row.id]
    );
    if (rows[0]) cancelledRows.push(rows[0]);
  }
  // Bonus tender on abandoned orders returns in full (slice D),
  // only after the session is verified non-completable above.
  for (const row of cancelledRows) {
    if (Math.max(0, Number(row.bonus_paid_minor) || 0) > 0 && row.customer_id) {
      await require('./bonusTenderService').restoreBonusTenderFull({
        userId: row.customer_id, currencyCode: row.currency_code || 'USD',
        referenceType: 'food_order', referenceId: String(row.id),
        reason: 'pay_now_abandoned',
      });
    }
  }
  if (cancelledRows.length) logger.info('Cancelled abandoned pay_now food orders', { count: cancelledRows.length });
  return { cancelled: cancelledRows.length, orderIds: cancelledRows.map((r) => r.id) };
}

module.exports = { ABANDONED_PAY_NOW_HOURS, cancelAbandonedPayNowOrders, sessionRetired };
