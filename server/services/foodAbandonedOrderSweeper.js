'use strict';

// Review P1-236: pay_now orders are created before the Stripe Checkout
// session. If the customer abandons checkout, the order used to sit in
// received/requires_payment forever. Stripe Checkout sessions expire after
// at most 24h, so anything older than the grace window can never be paid.
//
// Bonus-tender guard: cancelling restores the bonus reserve, so a
// session that is still completable must never be swept. The
// grace window is floored at 25h and, when a session id is
// stamped, the session is verified expired or expired at Stripe
// before the order moves; anything unverifiable or still open is
// skipped for the next sweep.
//
// Slice C (PR #1042 re-review): the same retire-before-restore rule
// applies to EVERY restore of an unpaid food order, not only this
// sweeper. retireFoodCheckoutSession is the shared gate: it expires
// an open session (or cancels the underlying PaymentIntent for a
// complete-unpaid session / a session-less order) and only reports
// retired when Stripe verifies the money leg can never collect
// again. A paid session reports paid so callers can refuse the
// unpaid cancel instead of restoring bonus against money that
// moved. Anything unverifiable reports neither, and the caller
// must withhold the restore and let a sweep retry.

const pool = require('../db');
const logger = require('../utils/logger');

const ABANDONED_PAY_NOW_HOURS = Number(process.env.FOOD_ABANDONED_PAY_NOW_HOURS || 25);

function sessionOf(row) {
  const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
  return {
    sessionId: meta.checkoutSessionId || meta.stripeCheckout?.sessionId || null,
    connectedAccountId: meta.stripeCheckout?.connectedAccountId
      || meta.stripe_checkout?.connectedAccountId || null,
    paymentIntentId: row.stripe_payment_intent_id || null,
  };
}

function stripeFor(stripeClient) {
  return stripeClient
    || (process.env.STRIPE_SECRET_KEY ? new (require('stripe'))(process.env.STRIPE_SECRET_KEY) : null);
}

// Cancel a PaymentIntent and verify Stripe agrees it is canceled.
// Returns { retired, paid }: succeeded is paid money, processing is
// neither (it may still land), anything unverifiable is neither.
async function retirePaymentIntent(stripe, paymentIntentId, opts) {
  if (!paymentIntentId) return { retired: true, paid: false, reason: 'no_intent' };
  if (!stripe?.paymentIntents?.cancel) {
    return { retired: false, paid: false, reason: 'stripe_unavailable' };
  }
  const retrieve = () => (opts
    ? stripe.paymentIntents.retrieve(paymentIntentId, opts)
    : stripe.paymentIntents.retrieve(paymentIntentId));
  let intent = null;
  if (stripe.paymentIntents.retrieve) {
    try {
      intent = await retrieve();
    } catch (err) {
      // A failed read does not prove the leg is gone; still try
      // the cancel below and verify after it.
      logger.warn('[foodAbandoned] payment intent read failed; attempting cancel', {
        paymentIntentId, error: err.message,
      });
    }
  }
  if (intent?.status === 'canceled') return { retired: true, paid: false, reason: 'intent_canceled' };
  if (intent?.status === 'succeeded') return { retired: false, paid: true, reason: 'intent_succeeded' };
  if (intent?.status === 'processing') {
    return { retired: false, paid: false, reason: 'intent_processing' };
  }
  try {
    const cancelled = opts
      ? await stripe.paymentIntents.cancel(paymentIntentId, {}, opts)
      : await stripe.paymentIntents.cancel(paymentIntentId);
    if (cancelled?.status === 'canceled') {
      return { retired: true, paid: false, reason: 'intent_cancelled_now' };
    }
  } catch (err) {
    let current = null;
    try {
      current = stripe.paymentIntents.retrieve ? await retrieve() : null;
    } catch (_) { /* unverifiable below */ }
    if (current?.status === 'canceled') return { retired: true, paid: false, reason: 'intent_canceled' };
    if (current?.status === 'succeeded') return { retired: false, paid: true, reason: 'intent_succeeded' };
    logger.warn('[foodAbandoned] payment intent cancel unverified; not retiring', {
      paymentIntentId, error: err.message,
    });
  }
  return { retired: false, paid: false, reason: 'intent_cancel_unverified' };
}

// Retire the money leg behind an unpaid food order. Row needs
// metadata and, when known, stripe_payment_intent_id.
async function retireFoodCheckoutSession(row, stripeClient = null) {
  const { sessionId, connectedAccountId, paymentIntentId } = sessionOf(row || {});
  const stripe = stripeFor(stripeClient);
  const opts = connectedAccountId ? { stripeAccount: connectedAccountId } : undefined;
  if (!sessionId) {
    if (!paymentIntentId) return { retired: true, paid: false, reason: 'no_money_leg' };
    return retirePaymentIntent(stripe, paymentIntentId, opts);
  }
  if (!stripe?.checkout?.sessions?.retrieve) {
    return { retired: false, paid: false, reason: 'stripe_unavailable' };
  }
  let session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId, opts);
  } catch (err) {
    logger.warn('[foodAbandoned] checkout session unverifiable; not retiring', {
      orderId: row.id, error: err.message,
    });
    return { retired: false, paid: false, reason: 'session_unverifiable' };
  }
  if (session?.payment_status === 'paid') {
    return { retired: false, paid: true, reason: 'session_paid' };
  }
  if (session?.status === 'expired') {
    return { retired: true, paid: false, reason: 'session_expired' };
  }
  if (session?.status === 'complete') {
    // Complete-unpaid: the hosted page is done, but a delayed
    // payment method can still land through the intent. Only a
    // verified-canceled intent retires this leg.
    const intentId = typeof session.payment_intent === 'string'
      ? session.payment_intent
      : session.payment_intent?.id || paymentIntentId;
    if (!intentId) return { retired: false, paid: false, reason: 'complete_unpaid_no_intent' };
    return retirePaymentIntent(stripe, intentId, opts);
  }
  if (session?.status === 'open' && stripe.checkout.sessions.expire) {
    try {
      const expired = await stripe.checkout.sessions.expire(sessionId, opts);
      if (expired?.status === 'expired') {
        return { retired: true, paid: false, reason: 'session_expired_now' };
      }
      if (expired?.payment_status === 'paid') {
        return { retired: false, paid: true, reason: 'session_paid' };
      }
    } catch (err) {
      let current = null;
      try {
        current = await stripe.checkout.sessions.retrieve(sessionId, opts);
      } catch (_) { /* unverifiable below */ }
      if (current?.payment_status === 'paid') {
        return { retired: false, paid: true, reason: 'session_paid' };
      }
      if (current?.status === 'expired') {
        return { retired: true, paid: false, reason: 'session_expired' };
      }
      if (current?.status === 'complete') {
        const intentId = typeof current.payment_intent === 'string'
          ? current.payment_intent
          : current.payment_intent?.id || paymentIntentId;
        if (intentId) return retirePaymentIntent(stripe, intentId, opts);
      }
      logger.warn('[foodAbandoned] checkout session expire failed; not retiring', {
        orderId: row.id, error: err.message,
      });
    }
  }
  return { retired: false, paid: false, reason: `session_${session?.status || 'unknown'}` };
}

// True only when the session can never collect money again.
async function sessionRetired(row, stripeClient) {
  const result = await retireFoodCheckoutSession(row, stripeClient);
  return result.retired === true;
}

async function cancelAbandonedPayNowOrders(db = pool, { hours = ABANDONED_PAY_NOW_HOURS, stripeClient = null } = {}) {
  const effectiveHours = Math.max(25, Number(hours) || 25);
  const { rows: candidates } = await db.query(
    `SELECT id, restaurant_id, customer_id, currency_code, bonus_paid_minor, metadata,
            stripe_payment_intent_id
       FROM food_orders
      WHERE status IN ('received', 'accepted')
        AND payment_status IN ('requires_payment', 'unpaid')
        AND COALESCE(metadata->>'restaurantPaymentMode', metadata->>'paymentMode',
                     metadata->>'payment_mode', '') = 'pay_now'
        AND created_at < NOW() - ($1::int * INTERVAL '1 hour')
        -- Fix7 H6: counter money pending or net-collected blocks
        -- the abandon cancel and its full bonus restore.
        AND COALESCE((SELECT SUM(amount_cents) FROM restaurant_pos_payments pos
                       WHERE pos.food_order_id = food_orders.id
                         AND pos.payment_type <> 'refund' AND pos.status = 'pending'), 0) = 0
        AND COALESCE((SELECT SUM(amount_cents) FROM restaurant_pos_payments pos
                       WHERE pos.food_order_id = food_orders.id
                         AND pos.payment_type <> 'refund'
                         AND pos.status IN ('recorded','captured')), 0)
            <= COALESCE((SELECT SUM(amount_cents) FROM restaurant_pos_payments pos
                          WHERE pos.food_order_id = food_orders.id
                            AND pos.payment_type = 'refund'
                            AND pos.status IN ('recorded','captured','refunded')), 0)
      ORDER BY (metadata->>'abandonedSweepAttemptAt') NULLS FIRST, id LIMIT 200`,
    [effectiveHours]
  );
  if (candidates.length) {
    await db.query(
      `UPDATE food_orders
          SET metadata = COALESCE(metadata, '{}'::jsonb)
            || jsonb_build_object('abandonedSweepAttemptAt',
                 to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
        WHERE id = ANY($1::bigint[])`,
      [candidates.map((r) => r.id)]).catch(() => null);
  }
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
        WHERE id = $1 AND status IN ('received', 'accepted')
          AND payment_status IN ('requires_payment', 'unpaid')
          AND COALESCE(metadata->>'restaurantPaymentMode', metadata->>'paymentMode',
                       metadata->>'payment_mode', '') = 'pay_now'
          AND COALESCE((SELECT SUM(amount_cents) FROM restaurant_pos_payments pos
                         WHERE pos.food_order_id = food_orders.id
                           AND pos.payment_type <> 'refund' AND pos.status = 'pending'), 0) = 0
          AND COALESCE((SELECT SUM(amount_cents) FROM restaurant_pos_payments pos
                         WHERE pos.food_order_id = food_orders.id
                           AND pos.payment_type <> 'refund'
                           AND pos.status IN ('recorded','captured')), 0)
              <= COALESCE((SELECT SUM(amount_cents) FROM restaurant_pos_payments pos
                            WHERE pos.food_order_id = food_orders.id
                              AND pos.payment_type = 'refund'
                              AND pos.status IN ('recorded','captured','refunded')), 0)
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

module.exports = {
  ABANDONED_PAY_NOW_HOURS,
  cancelAbandonedPayNowOrders,
  sessionRetired,
  retireFoodCheckoutSession,
  retirePaymentIntent,
};
