'use strict';
// OxSteed Credit cashback, food vertical (slice C, D-2227/D-2228).
// Quality and long-term stability over speed. Money fails closed:
// the payer earns only on a completed, paid order, the platform
// bonus is capped by the platform fee actually charged and
// persisted on the order (food_orders.platform_fee_cents), and
// every outcome is a durable earn event from slice A.
//
// Commission honesty (D-2227): the only platform commission in food
// today is the card application fee (FOOD_CARD_FEE_BPS, default 0),
// stamped at order creation from the verified PaymentIntent's
// application_fee_amount. Hosted pay_now, restaurant_credit and
// oxsteed_credit charge no platform fee and stamp 0. Legacy orders
// carry NULL (unknown). NULL and 0 both earn zero platform bonus
// with reason no_platform_commission; a merchant-funded boost may
// still issue because the merchant funds it. Platform cashback on
// food is therefore zero until a real platform commission exists.
//
// Eligible base is subtotal - discount - bonus tender (slice D),
// reduced by the cash-paid share of POS payments. Cash modes
// (pay_at_restaurant, direct_payment) and fully cash-paid POS
// tickets earn zero with reason cash_paid and no merchant boost,
// mirroring the jobs offline rule (D-2223). Guest orders have no
// user to credit, so nothing is recorded for them; a later account
// claim would need its own design. Tips, tax, service and delivery
// fees never earn.
const pool = require('../db');
const logger = require('../utils/logger');
const money = require('../validation/money');
const cashback = require('./creditCashbackService');
const bonusNotify = require('./creditBonusNotifications');
const { readRefundedCents } = require('./foodOrderRefundCounter');

const EARN_WINDOW_DAYS = 30;
const CASH_MODES = new Set(['pay_at_restaurant', 'direct_payment']);
const MODE_ALIASES = {
  pay_at_counter: 'pay_at_restaurant',
  pay_at_restaurant: 'pay_at_restaurant',
  wallet_credit: 'restaurant_credit',
  restaurant_credit: 'restaurant_credit',
  oxsteed_credit: 'oxsteed_credit',
  pay_now: 'pay_now',
  card: 'card',
  direct_payment: 'direct_payment',
};

function intOrNull(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}
function fractionBps(cumulativeMinor, originalMinor) {
  const cum = Number(cumulativeMinor) || 0;
  const orig = Number(originalMinor) || 0;
  if (orig <= 0 || cum <= 0) return 0;
  return Math.min(10000, Math.floor((cum * 10000) / orig));
}
function canonicalMode(order) {
  const meta = order?.metadata && typeof order.metadata === 'object' ? order.metadata : {};
  const raw = meta.restaurantPaymentMode || meta.paymentMode || meta.payment_mode || null;
  return MODE_ALIASES[raw] || null;
}
function vestAtFor(completedAt, cfg) {
  const days = Number.isSafeInteger(cfg?.vest_delay_days_food) ? cfg.vest_delay_days_food : 1;
  const base = completedAt ? new Date(completedAt) : new Date();
  return new Date(base.getTime() + days * 86400000);
}
function cardFeeBps() {
  return Math.max(0, Math.min(10000, Number(process.env.FOOD_CARD_FEE_BPS ?? 0) || 0));
}

// Pure earn-input derivation, exported for unit tests. cashPaidCents
// is the settled POS cash share of the order total.
function foodEarnInputs({ order, cashPaidCents = 0 }) {
  const currencyCode = money.normalizeCurrency(String(order.currency_code || '').toUpperCase()) || 'USD';
  const mode = canonicalMode(order);
  const totalCents = intOrNull(order.total_cents) || 0;
  const baseBeforeCash = Math.max(0,
    (intOrNull(order.subtotal_cents) || 0)
    - (intOrNull(order.discount_cents) || 0)
    - (intOrNull(order.bonus_paid_minor) || 0));
  const cash = Math.min(totalCents, intOrNull(cashPaidCents) || 0);
  // The cash share of the eligible base leaves the base; a fully
  // cash-paid ticket is a cash order, whatever the mode says.
  const cashBaseShare = totalCents > 0 && cash > 0
    ? Math.floor((baseBeforeCash * cash) / totalCents) : 0;
  const eligibleBaseMinor = Math.max(0, baseBeforeCash - cashBaseShare);
  const platformFeeCents = intOrNull(order.platform_fee_cents);
  const commissionMinor = platformFeeCents == null
    ? 0 : Math.min(totalCents, platformFeeCents);
  let zeroReason = null;
  if (order.payment_status === 'comped') zeroReason = 'comped';
  else if (CASH_MODES.has(mode)) zeroReason = 'cash_paid';
  else if (totalCents > 0 && cash >= totalCents) zeroReason = 'cash_paid';
  return {
    mode, currencyCode, totalCents, eligibleBaseMinor, commissionMinor,
    platformFeeKnown: platformFeeCents != null,
    platformZeroReason: commissionMinor > 0 ? null : 'no_platform_commission',
    zeroReason,
  };
}

async function posCashPaidCents(client, orderId) {
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(amount_cents),0)::bigint AS cash_cents
       FROM restaurant_pos_payments
      WHERE food_order_id = $1 AND payment_type = 'cash'
        AND status IN ('recorded','captured')`, [orderId]);
  return Number(rows[0]?.cash_cents || 0);
}

// Related party: the customer owns the restaurant's business or is
// an active member of it. Self-dealing earns zero.
async function isRelatedParty(client, customerId, businessId) {
  if (!customerId || !businessId) return false;
  const { rows } = await client.query(
    `SELECT 1 FROM businesses b
      WHERE b.id = $2 AND (b.user_id = $1 OR EXISTS (
        SELECT 1 FROM business_members bm
         WHERE bm.business_id = b.id AND bm.member_id = $1 AND bm.status = 'active'))
      LIMIT 1`, [customerId, businessId]);
  return rows.length > 0;
}

/**
 * Earn (and, on Credit-settled orders, payout-boost the restaurant
 * owner) for one completed food order. Idempotent per
 * cashback:food_order:<id>. Safe to call from every completion
 * writer and the sweep. Returns { skipped } without recording when
 * the order is a guest order, not completed, or not paid yet, so a
 * later completion/payment still earns.
 */
async function earnForFoodOrder(orderId, { notify = true } = {}) {
  const { rows } = await pool.query('SELECT * FROM food_orders WHERE id = $1', [orderId]);
  const order = rows[0];
  if (!order) return { skipped: 'order_not_found' };
  if (!order.customer_id) return { skipped: 'guest_order' };
  const completed = order.status === 'completed'
    || (order.status === 'refunded' && order.completed_at);
  if (!completed || !order.completed_at) return { skipped: 'not_completed' };
  if (new Date(order.completed_at).getTime() < Date.now() - EARN_WINDOW_DAYS * 86400000) {
    return { skipped: 'outside_window' };
  }
  if (!['paid', 'partially_refunded', 'refunded', 'comped'].includes(order.payment_status)) {
    return { skipped: 'not_paid' };
  }
  const cashPaidCents = await posCashPaidCents(pool, order.id);
  const inputs = foodEarnInputs({ order, cashPaidCents });
  const cfg = await cashback.getConfig();
  const base = {
    userId: order.customer_id, vertical: 'food',
    idempotencyKey: `cashback:food_order:${order.id}`,
    referenceType: 'food_order', referenceId: String(order.id),
    vestAt: vestAtFor(order.completed_at, cfg),
  };
  let outcome;
  if (inputs.zeroReason) {
    outcome = await cashback.earn({
      ...base, currencyCode: inputs.currencyCode,
      eligibleBaseMinor: inputs.eligibleBaseMinor,
      commissionMinor: 0, zeroReason: inputs.zeroReason,
    });
    return { ...outcome, mode: inputs.mode };
  }
  const relatedParty = await isRelatedParty(pool, order.customer_id, order.business_id);
  outcome = await cashback.earn({
    ...base, currencyCode: inputs.currencyCode,
    eligibleBaseMinor: inputs.eligibleBaseMinor,
    commissionMinor: inputs.commissionMinor,
    platformZeroReason: inputs.platformZeroReason,
    merchantBusinessId: order.business_id || null,
    relatedParty,
  });
  if (notify && outcome.totalMinor > 0 && !outcome.replay) {
    await bonusNotify.notifyEarn({
      userId: order.customer_id, currencyCode: inputs.currencyCode,
      totalMinor: outcome.totalMinor, idempotencyKey: base.idempotencyKey,
      referenceType: 'food_order', referenceId: String(order.id),
    });
  }
  // Payout boost (D-2231): restaurant wallet-earnings payouts are
  // Stripe Transfers (fiat) and earn no boost. The one real Credit
  // settlement is an oxsteed_credit order, whose earnings settle
  // into the restaurant's sub-bank Credit account at payment; at
  // completion those earnings are kept, so the business owner gets
  // the 2% Credit payout boost on the settled net (total minus
  // bonus tender, which the platform funded). Refund clawback
  // adjusts this lot with the payer lots via the shared reference.
  let boost = null;
  if (inputs.mode === 'oxsteed_credit' && order.business_id && !relatedParty) {
    const { rows: owners } = await pool.query(
      'SELECT user_id FROM businesses WHERE id = $1', [order.business_id]);
    const ownerId = owners[0]?.user_id || null;
    const settledMinor = Math.max(0, inputs.totalCents - (intOrNull(order.bonus_paid_minor) || 0));
    if (ownerId && settledMinor > 0) {
      boost = await cashback.payoutBoost({
        userId: ownerId, currencyCode: inputs.currencyCode,
        payoutMinor: settledMinor, referenceType: 'food_order',
        referenceId: String(order.id),
        idempotencyKey: `payout-boost:food_order:${order.id}`, isPayroll: false,
      });
      if (notify && boost.boosted && boost.bonusMinor > 0 && !boost.replay) {
        await bonusNotify.notifyEarn({
          userId: ownerId, currencyCode: inputs.currencyCode,
          totalMinor: boost.bonusMinor,
          idempotencyKey: `payout-boost:food_order:${order.id}`,
          referenceType: 'food_order', referenceId: String(order.id),
        });
      }
    }
  }
  // A refund may have settled before the earn existed; reconcile
  // the cumulative fraction now so bonus never survives money that
  // already went back.
  const clawback = await reconcileFoodRefund(order.id).catch((err) => {
    logger.warn('[foodCashback] post-earn refund reconcile failed', { orderId: order.id, error: err.message });
    return null;
  });
  return { ...outcome, mode: inputs.mode, boost, clawback };
}

/**
 * Cumulative refund clawback: adjustForRefund cancels or claws the
 * earned lots (payer, merchant boost, payout boost) by the
 * cumulative fraction, restoreSpentBonus returns bonus tender by
 * the same fraction, owners are notified once per fraction step.
 */
async function clawbackForFoodOrder({ orderId, cumulativeRefundedCents, totalCents, currencyCode, customerId }) {
  const bps = fractionBps(cumulativeRefundedCents, totalCents);
  if (bps <= 0) return { skipped: 'zero_fraction' };
  const adjusted = await cashback.adjustForRefund({
    referenceType: 'food_order', referenceId: String(orderId),
    refundFractionBps: bps, reason: 'refund',
  });
  let restored = null;
  if (customerId) {
    restored = await cashback.restoreSpentBonus({
      userId: customerId, currencyCode, fractionBps: bps,
      referenceType: 'food_order', referenceId: String(orderId),
      idempotencyKey: `restore:food_order:${orderId}:${bps}`,
    }).catch((err) => {
      logger.warn('[foodCashback] bonus tender restore failed', { orderId, error: err.message });
      return null;
    });
  }
  const byUser = new Map();
  for (const d of adjusted.details || []) {
    const amount = (d.clawedMinor || 0) + (d.offsetMinor || 0);
    if (amount <= 0) continue;
    const key = `${d.userId}:${d.currencyCode}`;
    byUser.set(key, { userId: d.userId, currencyCode: d.currencyCode, amountMinor: (byUser.get(key)?.amountMinor || 0) + amount });
  }
  for (const entry of byUser.values()) {
    await bonusNotify.notifyClawback({
      ...entry, idempotencyKey: `food_order:${orderId}:refund:${bps}`,
      referenceType: 'food_order', referenceId: String(orderId),
    });
  }
  return { fractionBps: bps, adjusted, restored };
}

/**
 * Reconcile clawback from the order itself: the shared refund
 * counter (metadata.refunded_cents, stamped by kitchen/admin/agent
 * executors) and settled POS refund payments, whichever is larger,
 * capped at the order total. Used by every refund hook and the
 * sweep so a missed hook never strands bonus.
 */
async function reconcileFoodRefund(orderId) {
  const { rows } = await pool.query('SELECT * FROM food_orders WHERE id = $1', [orderId]);
  const order = rows[0];
  if (!order) return { skipped: 'order_not_found' };
  const totalCents = intOrNull(order.total_cents) || 0;
  if (totalCents <= 0) return { skipped: 'no_total' };
  const { rows: posRows } = await pool.query(
    `SELECT COALESCE(SUM(amount_cents),0)::bigint AS refunded_cents
       FROM restaurant_pos_payments
      WHERE food_order_id = $1 AND payment_type = 'refund'
        AND status IN ('recorded','captured','refunded')`, [orderId]);
  const cumulative = Math.min(totalCents, Math.max(
    readRefundedCents(order.metadata), Number(posRows[0]?.refunded_cents || 0)));
  if (cumulative <= 0) return { skipped: 'no_refund' };
  return clawbackForFoodOrder({
    orderId: order.id, cumulativeRefundedCents: cumulative, totalCents,
    currencyCode: money.normalizeCurrency(String(order.currency_code || '').toUpperCase()) || 'USD',
    customerId: order.customer_id,
  });
}

/**
 * Reconciliation sweep, run from the cashback worker: earn for
 * recent completed+paid orders whose hook never ran, then claw
 * back recent orders with a refund counter or POS refund and live
 * bonus lots. Bounded, idempotent.
 */
async function sweepFoodCashback({ limit = 100 } = {}) {
  const { rows: due } = await pool.query(
    `SELECT fo.id FROM food_orders fo
      WHERE (fo.status = 'completed'
          OR (fo.status = 'refunded' AND fo.completed_at IS NOT NULL))
        AND fo.customer_id IS NOT NULL
        AND fo.payment_status IN ('paid', 'partially_refunded', 'refunded', 'comped')
        AND fo.completed_at >= NOW() - make_interval(days => $1)
        AND NOT EXISTS (
          SELECT 1 FROM credit_bonus_earn_events e
           WHERE e.idempotency_key = 'cashback:food_order:' || fo.id::text)
      ORDER BY fo.completed_at LIMIT $2`, [EARN_WINDOW_DAYS, limit]);
  let earned = 0; let zero = 0; let failed = 0;
  for (const { id } of due) {
    try {
      const result = await earnForFoodOrder(id);
      if (result.earned) earned += 1;
      else if (!result.skipped) zero += 1;
    } catch (err) {
      failed += 1;
      logger.warn('[foodCashback] sweep earn failed', { orderId: id, error: err.message });
    }
  }
  const { rows: refunded } = await pool.query(
    `SELECT DISTINCT fo.id FROM food_orders fo
      WHERE fo.updated_at >= NOW() - make_interval(days => $1)
        AND EXISTS (SELECT 1 FROM credit_bonus_lots l
                     WHERE l.reference_type = 'food_order' AND l.reference_id = fo.id::text
                       AND l.status IN ('pending', 'vested') AND l.remaining_minor > 0)
        AND (COALESCE((fo.metadata->>'refunded_cents')::bigint, 0) > 0
          OR EXISTS (SELECT 1 FROM restaurant_pos_payments p
                      WHERE p.food_order_id = fo.id AND p.payment_type = 'refund'
                        AND p.status IN ('recorded','captured','refunded')))
      ORDER BY fo.id LIMIT $2`, [EARN_WINDOW_DAYS, limit]);
  let clawed = 0;
  for (const { id } of refunded) {
    try {
      const result = await reconcileFoodRefund(id);
      if (result.adjusted && (result.adjusted.clawedMinor > 0 || result.adjusted.offsetMinor > 0)) clawed += 1;
    } catch (err) {
      failed += 1;
      logger.warn('[foodCashback] sweep clawback failed', { orderId: id, error: err.message });
    }
  }
  return { scanned: due.length, earned, zero, refundScanned: refunded.length, clawed, failed };
}

/**
 * Quote-time preview from the real fee math: card mode estimates
 * commission from FOOD_CARD_FEE_BPS on the quoted total (the fee
 * actually charged is stamped from the verified intent at order
 * creation); every other mode previews zero platform bonus. A
 * merchant boost previews on any non-cash mode. Guests and related
 * parties preview nothing; the client hides absent/zero previews.
 */
async function previewForQuote({ userId, businessId, mode, subtotalCents, discountCents, totalCents, currencyCode }) {
  if (!userId) return null;
  const canonical = MODE_ALIASES[mode] || null;
  if (!canonical || CASH_MODES.has(canonical)) return null;
  if (await isRelatedParty(pool, userId, businessId)) return null;
  const eligibleBaseMinor = Math.max(0, (intOrNull(subtotalCents) || 0) - (intOrNull(discountCents) || 0));
  if (eligibleBaseMinor <= 0) return null;
  const commissionMinor = canonical === 'card'
    ? Math.floor(((intOrNull(totalCents) || 0) * cardFeeBps()) / 10000) : 0;
  const preview = await cashback.preview({
    userId, currencyCode, eligibleBaseMinor, commissionMinor,
    vertical: 'food', merchantBusinessId: businessId || null,
  });
  if (!(preview.totalMinor > 0)) return null;
  return {
    currency_code: currencyCode,
    bonus_minor: preview.totalMinor,
    platform_bonus_minor: preview.bonusMinor,
    merchant_bonus_minor: preview.merchantMinor || 0,
    rate_bps: preview.rateBps,
  };
}

/** Payer-only receipt: the order's bonus lots and earn outcome. */
async function receiptForFoodOrder(orderId, userId) {
  const { rows: lots } = await pool.query(
    `SELECT id, source, status, amount_minor, remaining_minor, currency_code,
            vest_at, vested_at, created_at
       FROM credit_bonus_lots
      WHERE reference_type = 'food_order' AND reference_id = $1 AND user_id = $2
        AND source IN ('cashback', 'merchant_boost')
      ORDER BY created_at`, [String(orderId), userId]);
  const { rows: events } = await pool.query(
    `SELECT outcome, reason, platform_bonus_minor, merchant_bonus_minor, currency_code
       FROM credit_bonus_earn_events WHERE idempotency_key = $1`,
    [`cashback:food_order:${orderId}`]);
  const visible = lots.filter((l) => ['pending', 'vested'].includes(l.status)
    && Number(l.remaining_minor) > 0);
  if (!visible.length) return null;
  return {
    currency_code: visible[0].currency_code,
    pending_minor: visible.filter((l) => l.status === 'pending')
      .reduce((s, l) => s + Number(l.remaining_minor), 0),
    vested_minor: visible.filter((l) => l.status === 'vested')
      .reduce((s, l) => s + Number(l.remaining_minor), 0),
    vest_at: visible.find((l) => l.status === 'pending')?.vest_at || null,
    lots: visible.map((l) => ({
      id: l.id, source: l.source, status: l.status,
      amount_minor: Number(l.amount_minor), remaining_minor: Number(l.remaining_minor),
      currency_code: l.currency_code, vest_at: l.vest_at,
    })),
    earn_event: events[0] || null,
  };
}

// Fire-and-forget hook for completion/refund writers: the order
// transition already committed, so a cashback failure is logged
// and left for the sweep, never surfaced to the customer/staff.
function hookFoodCashback(orderId, action = 'earn') {
  Promise.resolve()
    .then(async () => {
      if (action === 'refund') {
        // Earn first (a completed order refunded before its earn
        // hook ran still records the earn, which reconciles the
        // clawback itself), then reconcile for the tender restore
        // on orders that never completed.
        await earnForFoodOrder(orderId).catch(() => null);
        return reconcileFoodRefund(orderId);
      }
      return earnForFoodOrder(orderId);
    })
    .catch((err) => logger.warn('[foodCashback] hook failed', { orderId, action, error: err.message }));
}

module.exports = {
  EARN_WINDOW_DAYS, canonicalMode, foodEarnInputs, vestAtFor, cardFeeBps,
  isRelatedParty, earnForFoodOrder, clawbackForFoodOrder, reconcileFoodRefund,
  sweepFoodCashback, previewForQuote, receiptForFoodOrder, hookFoodCashback,
};
