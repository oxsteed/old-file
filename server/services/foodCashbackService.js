'use strict';
// OxSteed Credit cashback, food vertical (slice C, D-2227/D-2228).
// Quality and long-term stability over speed. Money fails closed:
// the payer earns only on a completed, paid order, the platform
// bonus is capped by the platform fee actually charged and
// persisted on the order (food_orders.platform_fee_cents), and
// every outcome is a durable earn event from slice A.
//
// Commission honesty (D-2227): the only platform commission in food
// today is the card application fee (pricing registry food rule, 0 by default),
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
const { readRefundedCents, withRefundedCents } = require('./foodOrderRefundCounter');
const {
  canonicalFoodPaymentMode,
  loadFoodOrderPayable,
  loadPosRefundedGrossCents,
} = require('./restaurantPosPaymentLedgerService');

const EARN_WINDOW_DAYS = 30;
const CASH_MODES = new Set(['pay_at_restaurant', 'direct_payment']);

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
// Fix11 A: one canonical mode reader for every money path. The
// local copy ignored the legacy top-level payment_mode field and
// case variants, so earn and clawback could classify a legacy
// wallet or counter order differently from the payable math.
function canonicalMode(order) {
  return canonicalFoodPaymentMode(order);
}
function vestAtFor(completedAt, cfg) {
  const days = Number.isSafeInteger(cfg?.vest_delay_days_food) ? cfg.vest_delay_days_food : 1;
  const base = completedAt ? new Date(completedAt) : new Date();
  return new Date(base.getTime() + days * 86400000);
}
// Sweep progress (fix round 2): every scan stamps the rows it
// attempts in order metadata and orders least-recently-attempted
// first, so a row that stays eligible forever (prep-fee share
// unrestored, a withheld paid cancel with no counter, a missing
// connected account) rotates to the back instead of starving
// every row past the first batch. The stamp does not touch
// updated_at, so the 30-day scan windows still expire rows
// honestly. Stamp before processing: a crash mid-batch still
// made progress.
async function stampSweepAttempts(ids, scan) {
  if (!ids.length) return;
  await pool.query(
    `UPDATE food_orders
        SET metadata = (CASE WHEN jsonb_typeof(COALESCE(metadata, '{}'::jsonb)) = 'object'
                             THEN COALESCE(metadata, '{}'::jsonb) ELSE '{}'::jsonb END)
          || jsonb_build_object('cashbackSweepAttempts',
               COALESCE(metadata->'cashbackSweepAttempts', '{}'::jsonb)
               || jsonb_build_object($2::text,
                    to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
      WHERE id = ANY($1::bigint[])`,
    [ids.map(String), scan]).catch((err) => {
    logger.warn('[foodCashback] sweep attempt stamp failed', { scan, error: err.message });
  });
}
function attemptOrder(alias, scan) {
  return `(${alias}.metadata->'cashbackSweepAttempts'->>'${scan}') NULLS FIRST, ${alias}.id`;
}
// Refund counter as a SQL expression: canonical and legacy admin
// keys, whichever is larger (mirrors readRefundedCents).
function refundedCounterSql(alias) {
  const key = (k) => `(CASE WHEN COALESCE(${alias}.metadata->>'${k}', '') ~ '^[0-9]+$'
                            THEN (${alias}.metadata->>'${k}')::bigint ELSE 0 END)`;
  return `GREATEST(${key('refunded_cents')}, ${key('admin_refunded_cents')})`;
}

function cardFeeBps() {
  return Math.max(0, Math.min(10000, require('../pricing/pricingRegistry').currentRule('food', { currency: 'USD' }).rateBps || 0));
}

// Pure earn-input derivation, exported for unit tests. cashPaidCents
// is the settled POS cash share of the order total.
function foodEarnInputs({
  order, cashPaidCents = 0, netBonusMinor = null, compPaidCents = 0,
  manualUnverifiedCents = 0, belowParCreditCents = 0, belowParBps = null,
}) {
  const currencyCode = money.normalizeCurrency(String(order.currency_code || '').toUpperCase()) || 'USD';
  const mode = canonicalMode(order);
  const totalCents = intOrNull(order.total_cents) || 0;
  // Net unrestored tender leaves the base; bonus already restored
  // to the customer is not tender on this order any more (H4).
  const bonusMinor = netBonusMinor == null
    ? (intOrNull(order.bonus_paid_minor) || 0)
    : Math.max(0, Math.floor(Number(netBonusMinor) || 0));
  const baseBeforeCash = Math.max(0,
    (intOrNull(order.subtotal_cents) || 0)
    - (intOrNull(order.discount_cents) || 0)
    - bonusMinor);
  const cash = Math.min(totalCents, intOrNull(cashPaidCents) || 0);
  // The cash share of the eligible base leaves the base; a fully
  // cash-paid ticket is a cash order, whatever the mode says. The
  // comp share leaves too (fix9 MED): no money settled behind a
  // comp tender, so a partially comped ticket earns only on the
  // share somebody actually paid for.
  const comp = Math.min(totalCents, intOrNull(compPaidCents) || 0);
  // Batch C: one tender classifier owns the pro-rata exclusion.
  // Cash, comp and unverified manual earn zero; below-par Credit
  // earns only on its par share; the rest of the bill (card, par
  // Credit, restaurant wallet at par) keeps earning.
  const manualUnverified = Math.min(totalCents, intOrNull(manualUnverifiedCents) || 0);
  const belowPar = Math.min(totalCents, intOrNull(belowParCreditCents) || 0);
  const excluded = Math.min(totalCents, cash + comp + manualUnverified + belowPar);
  const { tenderEligibleMinor } = require('./cashbackTenderBase');
  const belowParEligible = tenderEligibleMinor({
    kind: 'credit_below_par', amountMinor: belowPar, parBps: belowParBps,
  });
  const eligibleTenderMinor = Math.max(0, totalCents - excluded) + belowParEligible;
  const eligibleBaseMinor = totalCents > 0
    ? Math.floor((baseBeforeCash * Math.min(totalCents, eligibleTenderMinor)) / totalCents)
    : 0;
  const platformFeeCents = intOrNull(order.platform_fee_cents);
  const commissionMinor = platformFeeCents == null
    ? 0 : Math.min(totalCents, platformFeeCents);
  let zeroReason = null;
  if (order.payment_status === 'comped'
    || (totalCents > 0 && (intOrNull(compPaidCents) || 0) >= totalCents - bonusMinor
      && (intOrNull(compPaidCents) || 0) > 0)) zeroReason = 'comped';
  else if (CASH_MODES.has(mode)) zeroReason = 'cash_paid';
  else if (totalCents > 0 && cash >= totalCents) zeroReason = 'cash_paid';
  return {
    mode, currencyCode, totalCents, eligibleBaseMinor, commissionMinor,
    platformFeeKnown: platformFeeCents != null,
    platformZeroReason: commissionMinor > 0 ? null : 'no_platform_commission',
    zeroReason,
  };
}

// Payout-boost base for a Credit-settled food order: the settled
// amount the restaurant actually earned on, excluding tax and tip
// (pass-through money the restaurant holds for the state/staff,
// never its payout) and excluding the bonus tender portion (the
// platform funded it; boosting it would boost our own top-up).
function foodBoostBaseMinor(order, netBonusMinor = null) {
  return Math.max(0,
    (intOrNull(order.total_cents) || 0)
    - (intOrNull(order.tax_cents) || 0)
    - (intOrNull(order.tip_cents) || 0)
    - (netBonusMinor == null
      ? (intOrNull(order.bonus_paid_minor) || 0)
      : Math.max(0, Math.floor(Number(netBonusMinor) || 0))));
}

// Net cash-like POS share for earn (fix7 MED): cash and external
// tenders settled, minus refunds linked to those tenders. A refund
// with no original link reduces the cash share pro-rata by staying
// in the refund total the caller reconciles separately; comp tenders
// are reported apart so a fully comped ticket earns zero as comped.
async function posCashPaidCents(client, orderId) {
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type IN ('cash','external')
                      AND status IN ('recorded','captured')),0)::bigint AS cash_cents,
            COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type = 'comp'
                      AND status IN ('recorded','captured')),0)::bigint AS comp_cents,
            COALESCE((SELECT SUM(r.amount_cents)
                        FROM restaurant_pos_payments r
                        JOIN restaurant_pos_payments orig
                          ON orig.id::text = r.metadata->>'originalPaymentId'
                       WHERE r.food_order_id = $1 AND r.payment_type = 'refund'
                         AND r.status IN ('recorded','captured','refunded')
                         AND orig.payment_type IN ('cash','external')),0)::bigint AS cash_refunded_cents
       FROM restaurant_pos_payments
      WHERE food_order_id = $1`, [orderId]);
  const row = rows[0] || {};
  return {
    cashPaidCents: Math.max(0, Number(row.cash_cents || 0) - Number(row.cash_refunded_cents || 0)),
    compPaidCents: Number(row.comp_cents || 0),
  };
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
  const { cashPaidCents, compPaidCents } = await posCashPaidCents(pool, order.id);
  const payable = await loadFoodOrderPayable(pool, order).catch(() => null);
  const inputs = foodEarnInputs({
    order, cashPaidCents, compPaidCents,
    netBonusMinor: payable ? payable.netBonusMinor : null,
  });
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
  // the 2% Credit payout boost on the settled net excluding tax,
  // tip and the bonus tender portion. Refund clawback
  // adjusts this lot with the payer lots via the shared reference.
  let boost = null;
  if (inputs.mode === 'oxsteed_credit' && order.business_id && !relatedParty) {
    const { rows: owners } = await pool.query(
      'SELECT user_id FROM businesses WHERE id = $1', [order.business_id]);
    const ownerId = owners[0]?.user_id || null;
    const settledMinor = foodBoostBaseMinor(order, payable ? payable.netBonusMinor : null);
    if (ownerId && settledMinor > 0) {
      boost = await cashback.payoutBoost({
        userId: ownerId, currencyCode: inputs.currencyCode,
        payoutMinor: settledMinor, referenceType: 'food_order',
        referenceId: String(order.id),
        idempotencyKey: `payout-boost:food_order:${order.id}`, isPayroll: false,
        relatedParty, vertical: 'food',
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
  // Reverse the settlement top-up by the same cumulative fraction
  // (slice D): the restaurant keeps only the un-refunded share of
  // the bonus portion, whichever leg topped it up.
  const reversal = await reverseFoodBonusTopUp(orderId, bps).then(() => true).catch((err) => {
    logger.warn('[foodCashback] bonus top-up reversal failed', { orderId, error: err.message });
    return false;
  });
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
  return { fractionBps: bps, adjusted, restored,
    restoreOk: !customerId || restored !== null, reversalOk: reversal };
}


function orderMeta(order) {
  return order?.metadata && typeof order.metadata === 'object' ? order.metadata : {};
}

// Per-order lock serializing top-up ensure/reversal (MED
// concurrency + HIGH7 order independence): two reversals at
// different fractions, or a reversal racing the top-up itself,
// must never both read the same already-reversed stamp and reverse
// more than the bonus, and a reversal recorded before the transfer
// exists must be applied by the ensure that creates it. Slice C:
// the lock runs on ONE pool client with bounded in-process
// concurrency (bonusTopUpLock); every query below runs on that
// client, never the pool, so concurrent reversals cannot exhaust
// the pool holding lock clients while waiting for nested ones.
async function withFoodTopUpLock(orderId, fn) {
  const { withBonusTopUpLock } = require('./bonusTopUpLock');
  return withBonusTopUpLock(`food-bonus-topup:${orderId}`, fn);
}
function metaMinor(meta, key) {
  const n = Number(meta?.[key]);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}
// Monotonic metadata stamps: a stale writer can never regress the
// reversed/target counters (regex guard tolerates pre-fix forged
// non-numeric values instead of throwing on cast).
async function stampTopUpCounters(client, orderId, { reversedMinor = 0, targetMinor = 0 } = {}) {
  const safe = (key) => `(CASE WHEN COALESCE(metadata->>'${key}', '') ~ '^[0-9]+$'
      THEN (metadata->>'${key}')::bigint ELSE 0 END)`;
  await client.query(
    `UPDATE food_orders
        SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
              'bonusTopupReversedMinor', GREATEST(${safe('bonusTopupReversedMinor')}, $2::bigint),
              'bonusTopupReversalTargetMinor', GREATEST(${safe('bonusTopupReversalTargetMinor')}, $3::bigint)),
            updated_at = NOW()
      WHERE id = $1
        AND (${safe('bonusTopupReversedMinor')} < $2::bigint
          OR ${safe('bonusTopupReversalTargetMinor')} < $3::bigint)`,
    [orderId, Math.max(0, Math.floor(reversedMinor) || 0), Math.max(0, Math.floor(targetMinor) || 0)]);
}

// Cumulative reversal to an absolute target, assuming the top-up
// lock is held. The target is recorded first, so a reversal that
// arrives before the Stripe transfer exists (refund before the
// paid webhook's top-up) is durable and the later ensure applies
// it; order of refund vs top-up no longer matters (HIGH7).
async function reverseFoodTopUpToTargetLocked(client, order, targetMinor, stripeClient = null) {
  const tender = require('./bonusTenderService');
  const bonus = Math.max(0, Number(order.bonus_paid_minor) || 0);
  const target = Math.min(bonus, Math.max(0, Math.floor(Number(targetMinor) || 0)));
  if (bonus <= 0 || target <= 0) return null;
  const meta = orderMeta(order);
  await stampTopUpCounters(client, order.id, { targetMinor: target });
  const currency = String(order.currency_code || 'USD').toUpperCase();
  if (meta.bonusTopupTransferId) {
    const stripe = stripeClient || new (require('stripe'))(process.env.STRIPE_SECRET_KEY);
    const already = Math.min(bonus, metaMinor(meta, 'bonusTopupReversedMinor'));
    // bonusMinor=target at 10000bps makes the tender helper's
    // cumulative target exactly the recorded target (a bps derived
    // from the full bonus could over/under-shoot by rounding).
    // Persist the reversal attempt before the Stripe call so a
    // retry past the 24h idempotency horizon reconciles the
    // reversal list instead of reversing twice (slice C).
    const attemptAt = meta.bonusTopupReversalAttemptAt || null;
    if (!attemptAt || metaMinor(meta, 'bonusTopupReversalAttemptTargetMinor') !== target) {
      await client.query(
        `UPDATE food_orders
            SET metadata = COALESCE(metadata, '{}'::jsonb)
              || jsonb_build_object('bonusTopupReversalAttemptAt', $2::text,
                                    'bonusTopupReversalAttemptTargetMinor', $3::bigint),
                updated_at = NOW()
          WHERE id = $1`,
        [order.id, attemptAt || new Date().toISOString(), target]);
    }
    const reversal = await tender.stripeTopUpReversalCumulative({
      stripe, transferId: meta.bonusTopupTransferId, bonusMinor: target,
      fractionBps: 10000,
      alreadyReversedMinor: already,
      idempotencyKey: `bonus-topup-reversal:food_order:${order.id}`,
      // Earliest attempt time governs: a crashed smaller-target
      // reversal is found by the same list reconcile.
      attemptStartedAt: attemptAt,
    });
    // Stamp monotonically from what actually reversed.
    const cumulative = Math.max(already, Math.min(bonus, Number(reversal.cumulativeMinor) || 0));
    await stampTopUpCounters(client, order.id, { reversedMinor: cumulative, targetMinor: target });
    return { ...reversal, cumulativeMinor: cumulative, targetMinor: target };
  }
  const mode = canonicalMode(order);
  const { withClientTransaction } = require('./bonusTopUpLock');
  const fractionBps = 10000; // bonusMinor below is the target itself
  if (mode === 'restaurant_credit') {
    return withClientTransaction(client, (tx) => tender.reverseCreditTopUpCumulative(tx, {
      accountType: 'restaurant_sub_bank', restaurantId: order.restaurant_id,
      bonusMinor: target, fractionBps, currencyCode: currency,
      referenceType: 'food_order', referenceId: String(order.id),
    }));
  }
  if (mode === 'oxsteed_credit') {
    const { resolveSpendParticipant } = require('./creditSpendAdapter');
    return withClientTransaction(client, async (tx) => {
      const { partnerId } = await resolveSpendParticipant(tx,
        { type: 'restaurant', subjectId: String(order.restaurant_id) });
      return tender.reverseCreditTopUpCumulative(tx, {
        accountType: 'partner_payable', partnerId,
        bonusMinor: target, fractionBps, currencyCode: currency,
        referenceType: 'food_order', referenceId: String(order.id),
      });
    });
  }
  // Card/pay_now with no transfer yet: target recorded above; the
  // ensure path applies it immediately after topping up.
  return { deferred: true, reversedMinor: 0, cumulativeMinor: metaMinor(meta, 'bonusTopupReversedMinor'), targetMinor: target };
}

/**
 * Stripe top-up ensure (slice D): card and pay_now charges carried
 * only the cash remainder, so the platform transfers the bonus
 * portion to the restaurant's connected account once the order is
 * paid. Idempotent per order; the transfer id stamps into order
 * metadata for cumulative refund reversal. Called post-commit from
 * order creation (card), the paid webhooks, checkout completion,
 * and the sweep. Throws on failure so callers/sweep retry; never
 * silently leaves the restaurant short. A refund that landed first
 * is honored: fully refunded orders are never topped up, and a
 * recorded reversal target / refund counter is reversed right
 * after the transfer under the same lock (HIGH7).
 */
async function ensureFoodStripeTopUp(orderId, { stripeClient = null } = {}) {
  return withFoodTopUpLock(orderId, async (client) => {
    const { rows } = await client.query('SELECT * FROM food_orders WHERE id = $1', [orderId]);
    const order = rows[0];
    if (!order) return { skipped: 'order_not_found' };
    const bonus = Math.max(0, Number(order.bonus_paid_minor) || 0);
    if (bonus <= 0) return { skipped: 'no_bonus' };
    const meta = orderMeta(order);
    const totalCents = intOrNull(order.total_cents) || 0;
    // Fix7 H8: POS refunds are cash amounts; convert to the gross
    // equivalent before comparing with the gross total. No
    // catch-to-zero: a failed read throws so ensure retries.
    const posRefundedGrossCents = await loadPosRefundedGrossCents(client, order);
    const refundedCents = Math.max(readRefundedCents(meta), posRefundedGrossCents);
    const counterTarget = totalCents > 0 && refundedCents > 0
      ? Math.floor((bonus * Math.min(totalCents, refundedCents)) / totalCents) : 0;
    const reversalTarget = Math.max(metaMinor(meta, 'bonusTopupReversalTargetMinor'), counterTarget);
    if (meta.bonusTopupTransferId) {
      if (reversalTarget > metaMinor(meta, 'bonusTopupReversedMinor')) {
        await reverseFoodTopUpToTargetLocked(client, order, reversalTarget, stripeClient);
      }
      return { skipped: 'already_topped_up', transferId: meta.bonusTopupTransferId };
    }
    const mode = canonicalMode(order);
    if (!['card', 'pay_now'].includes(mode)) return { skipped: 'not_stripe_mode' };
    // Prep-fee cancels stamp payment_status 'refunded' with a
    // PARTIAL counter (the restaurant kept the fee). Skipping on
    // status alone stranded the restaurant's bonus share of the
    // kept fee forever (fix round 2): only a counter that
    // reaches the total is a full refund. A refunded status
    // with a partial counter tops up and immediately reverses
    // the refunded share below; a refunded status with NO
    // counter fails closed, because the kept share is unproven.
    if (totalCents > 0 && refundedCents >= totalCents) {
      return { skipped: 'fully_refunded' };
    }
    const refundedPartial = order.payment_status === 'refunded'
      && refundedCents > 0 && refundedCents < totalCents;
    if (!['paid', 'partially_refunded'].includes(order.payment_status) && !refundedPartial) {
      return { skipped: order.payment_status === 'refunded' ? 'fully_refunded' : 'not_paid' };
    }
    // Fix round 6 MED: never top up bonus the customer already
    // holds again. Net unrestored tender must cover the kept
    // share (bonus minus the refund reversal target).
    const { rows: allocRows } = await client.query(
      `SELECT COALESCE(SUM(amount_minor - restored_minor), 0)::bigint AS net,
              COUNT(*)::int AS n
         FROM credit_bonus_spend_allocations
        WHERE reference_type = 'food_order' AND reference_id = $1`,
      [String(order.id)]);
    const netTender = Math.max(0, Number(allocRows[0]?.net) || 0);
    if (Number(allocRows[0]?.n) > 0 && netTender < bonus - reversalTarget) {
      logger.error('[foodCashback] bonus tender already restored; top-up withheld', {
        orderId: order.id, bonus, netTender, reversalTarget,
      });
      return { skipped: 'bonus_restored' };
    }
    const { rows: acctRows } = await client.query(
      `SELECT rca.stripe_account_id
         FROM food_restaurants fr
         LEFT JOIN restaurant_connect_accounts rca ON rca.restaurant_id = fr.id
        WHERE fr.id = $1`, [order.restaurant_id]);
    const destination = acctRows[0]?.stripe_account_id
      || meta.stripeCheckout?.connectedAccountId || null;
    if (!destination) {
      throw new Error(`Restaurant connected account missing for bonus top-up on order ${orderId}`);
    }
    const stripe = stripeClient || new (require('stripe'))(process.env.STRIPE_SECRET_KEY);
    // Persist the attempt before the Stripe call: a crash after
    // the transfer exists but before its id stamps must reconcile
    // by metadata on a retry past the idempotency horizon, never
    // transfer twice (slice C).
    const attemptAt = meta.bonusTopupAttemptAt || null;
    if (!attemptAt) {
      await client.query(
        `UPDATE food_orders
            SET metadata = COALESCE(metadata, '{}'::jsonb)
              || jsonb_build_object('bonusTopupAttemptAt', $2::text),
                updated_at = NOW()
          WHERE id = $1 AND metadata->>'bonusTopupAttemptAt' IS NULL`,
        [order.id, new Date().toISOString()]);
    }
    const transfer = await require('./bonusTenderService').stripeTopUp({
      stripe,
      amountMinor: bonus,
      currencyCode: String(order.currency_code || 'USD').toUpperCase(),
      destinationAccountId: destination,
      idempotencyKey: `bonus-topup:food_order:${order.id}`,
      metadata: { food_order_id: String(order.id), bonus_tender_topup: 'true' },
      attemptStartedAt: attemptAt,
    });
    await client.query(
      `UPDATE food_orders
          SET metadata = COALESCE(metadata, '{}'::jsonb)
            || jsonb_build_object('bonusTopupTransferId', $2::text), updated_at = NOW()
        WHERE id = $1 AND metadata->>'bonusTopupTransferId' IS NULL`,
      [order.id, transfer.id]);
    if (reversalTarget > 0) {
      const { rows: fresh } = await client.query('SELECT * FROM food_orders WHERE id = $1', [orderId]);
      await reverseFoodTopUpToTargetLocked(client, fresh[0] || order, reversalTarget, stripeClient);
    }
    return { transferId: transfer.id, amountMinor: bonus };
  });
}

/** Cumulative reversal of whichever top-up leg settled the bonus. */
async function reverseFoodBonusTopUp(orderId, bps, { stripeClient = null } = {}) {
  return withFoodTopUpLock(orderId, async (client) => {
    const { rows } = await client.query('SELECT * FROM food_orders WHERE id = $1', [orderId]);
    const order = rows[0];
    if (!order) return null;
    const bonus = Math.max(0, Number(order.bonus_paid_minor) || 0);
    if (bonus <= 0 || bps <= 0) return null;
    const target = Math.floor((bonus * Math.min(10000, bps)) / 10000);
    return reverseFoodTopUpToTargetLocked(client, order, target, stripeClient);
  });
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
  // Fix7 H8: a full cash refund returns only the cash remainder,
  // but it refunds the whole order. Gross-equivalent conversion
  // makes the claw/restore fraction reach 100 percent.
  const posRefundedGrossCents = await loadPosRefundedGrossCents(pool, order);
  let cumulative = Math.min(totalCents, Math.max(
    readRefundedCents(order.metadata), posRefundedGrossCents));
  if (cumulative <= 0) return { skipped: 'no_refund' };
  if (order.status === 'cancelled') {
    const payable = await loadFoodOrderPayable(pool, order);
    if (payable.posPendingCents > 0) {
      // Fix10 C: a pending counter tender may still capture beside
      // the settled refund. Restoring bonus now double-counts if it
      // lands; withhold the whole reconcile (the sweep already did,
      // the refund hook did not) until the tender settles or fails,
      // then the cancelled scan or a later refund hook re-runs this.
      logger.warn('[foodCashback] cancelled order has pending POS tender; refund reconcile withheld', {
        orderId: order.id, posPendingCents: payable.posPendingCents,
      });
      return { skipped: 'pos_pending', posPendingCents: payable.posPendingCents };
    }
    // Fix10 C: a partial counter tender refunded in full leaves the
    // restaurant keeping nothing, so the whole bonus tender returns,
    // not only the refund fraction. The fraction alone stranded the
    // never-paid share once the reconciled stamp excluded the order
    // from the cancelled scan. Fail closed on every other kept-money
    // signal: cash net, comp coverage, non-POS settled cash, a
    // pending refund, or a refund counter beyond the POS refund
    // evidence (a prep-fee or card executor kept a share) all keep
    // the ordinary fraction.
    if (payable.posSettledCashCents > 0
      && payable.posCashNetCents === 0
      && payable.posPendingRefundCents === 0
      && payable.compSettledCents === 0
      && payable.nonPosSettledCashCents === 0
      && posRefundedGrossCents > 0
      && readRefundedCents(order.metadata) <= posRefundedGrossCents) {
      cumulative = totalCents;
    }
  }
  return clawbackForFoodOrder({
    orderId: order.id, cumulativeRefundedCents: cumulative, totalCents,
    currencyCode: money.normalizeCurrency(String(order.currency_code || '').toUpperCase()) || 'USD',
    customerId: order.customer_id,
  });
}

// Gross cumulative refund implied by a Stripe charge's cumulative
// amount_refunded: the charge carried only the cash remainder, so
// the refunded fraction of the charge is the refunded fraction of
// the gross order total. Pure, exported for tests.
function grossRefundedFromCharge({ totalCents, chargeAmountMinor, amountRefundedMinor }) {
  const total = intOrNull(totalCents) || 0;
  const charge = intOrNull(chargeAmountMinor) || 0;
  const refunded = intOrNull(amountRefundedMinor) || 0;
  if (total <= 0 || charge <= 0 || refunded <= 0) return 0;
  if (refunded >= charge) return total;
  return Math.min(total, Math.floor((total * refunded) / charge));
}

async function loadFoodOrderForExternal({ foodOrderId, paymentIntentId }) {
  if (foodOrderId) {
    const { rows } = await pool.query('SELECT * FROM food_orders WHERE id = $1', [foodOrderId]);
    if (rows[0]) return rows[0];
  }
  if (paymentIntentId) {
    const { rows } = await pool.query(
      'SELECT * FROM food_orders WHERE stripe_payment_intent_id = $1 ORDER BY id LIMIT 1',
      [paymentIntentId]);
    return rows[0] || null;
  }
  return null;
}

// Stamp the shared refund counter monotonically and reconcile
// clawback/restore/top-up reversal. The stamp is the durable
// record the sweep reconciles from, so it commits before the
// reconcile; a reconcile failure is logged and swept, a stamp
// failure throws so the webhook retries (MED external refunds).
async function stampExternalFoodRefund(order, grossTargetCents, disputeId = null) {
  const totalCents = intOrNull(order.total_cents) || 0;
  const target = Math.min(totalCents, Math.max(0, Math.floor(Number(grossTargetCents) || 0)));
  const { withTransaction } = require('../utils/transaction');
  const stamped = await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM food_orders WHERE id = $1 FOR UPDATE', [order.id]);
    const fresh = rows[0];
    if (!fresh) return null;
    const meta = orderMeta(fresh);
    const disputeIds = Array.isArray(meta.externalDisputeIds) ? meta.externalDisputeIds : [];
    const alreadyCounted = disputeId && disputeIds.includes(disputeId);
    const cumulative = alreadyCounted
      ? readRefundedCents(meta)
      : Math.max(readRefundedCents(meta), target);
    const nextMeta = withRefundedCents(meta, cumulative);
    if (disputeId && !alreadyCounted) nextMeta.externalDisputeIds = [...disputeIds, disputeId];
    const paymentStatus = cumulative >= totalCents && totalCents > 0 ? 'refunded'
      : cumulative > 0 && fresh.payment_status === 'paid' ? 'partially_refunded'
        : fresh.payment_status;
    await client.query(
      `UPDATE food_orders SET metadata = $2::jsonb, payment_status = $3, updated_at = NOW()
        WHERE id = $1`,
      [fresh.id, JSON.stringify(nextMeta), paymentStatus]);
    // D-2580: an external partial refund pro-rates the
    // restaurant-funded promo by the stamped gross fraction in the
    // same transaction. A lost dispute stamps here too, but its
    // promo leg runs through applyPromoDispute after this stamp so
    // the hold/lost/won lifecycle stays in one place.
    if (!disputeId && totalCents > 0 && cumulative > 0) {
      await require('./promoRedemptionService').applyPromoValueReturn(client, {
        surface: 'food', referenceId: fresh.id, kind: 'refund',
        cumulativeValueCents: cumulative, originalValueCents: totalCents,
        currencyCode: fresh.currency_code || null,
        reason: 'order_refunded_external',
        sourceReference: fresh.stripe_payment_intent_id || null,
        idempotencyKey: `food-external-refund:${fresh.id}:${cumulative}:promo`,
      });
    }
    return cumulative;
  });
  if (stamped == null) return { skipped: 'order_not_found' };
  const reconciled = await reconcileFoodRefund(order.id).catch((err) => {
    logger.warn('[foodCashback] external refund reconcile failed; sweep will retry', {
      orderId: order.id, error: err.message,
    });
    return null;
  });
  return { orderId: order.id, cumulativeRefundedCents: stamped, reconciled };
}

/**
 * External Stripe refund (dashboard/API refund outside OxSteed):
 * charge.amount_refunded is cumulative cash refunded. Convert to
 * the gross counter and claw back. Internal refunds already
 * stamped the counter, so the max() makes this a no-op for them.
 */
async function applyExternalStripeFoodRefund({
  foodOrderId = null, paymentIntentId = null,
  chargeAmountMinor, amountRefundedMinor, currencyCode = null,
} = {}) {
  const order = await loadFoodOrderForExternal({ foodOrderId, paymentIntentId });
  if (!order) return { skipped: 'order_not_found' };
  if (currencyCode && String(order.currency_code || '').toUpperCase()
    !== String(currencyCode).toUpperCase()) return { skipped: 'currency_mismatch' };
  // Only the order's own cash charge maps fraction-to-gross. A
  // split POS payment charge carrying the order id in metadata is
  // reconciled through POS refund payments, not this conversion.
  const expectedCash = Math.max(0, (intOrNull(order.total_cents) || 0)
    - Math.max(0, Number(order.bonus_paid_minor) || 0));
  const piMatches = paymentIntentId && order.stripe_payment_intent_id
    && String(order.stripe_payment_intent_id) === String(paymentIntentId);
  if (!piMatches && (intOrNull(chargeAmountMinor) || 0) !== expectedCash) {
    return { skipped: 'charge_mismatch' };
  }
  const gross = grossRefundedFromCharge({
    totalCents: order.total_cents, chargeAmountMinor, amountRefundedMinor,
  });
  if (gross <= 0) return { skipped: 'no_refund' };
  return stampExternalFoodRefund(order, gross);
}

/**
 * Lost Stripe dispute on a food charge: the dispute amount is
 * cash taken back, grossed up by the bonus share. Counted once
 * per dispute id on top of the existing counter.
 */
async function applyExternalStripeFoodDispute({
  foodOrderId = null, paymentIntentId = null,
  disputeId, disputeAmountMinor, currencyCode = null,
} = {}) {
  if (!disputeId) return { skipped: 'no_dispute_id' };
  const order = await loadFoodOrderForExternal({ foodOrderId, paymentIntentId });
  if (!order) return { skipped: 'order_not_found' };
  if (currencyCode && String(order.currency_code || '').toUpperCase()
    !== String(currencyCode).toUpperCase()) return { skipped: 'currency_mismatch' };
  const totalCents = intOrNull(order.total_cents) || 0;
  const bonus = Math.min(totalCents, Math.max(0, Number(order.bonus_paid_minor) || 0));
  const cashTotal = totalCents - bonus;
  const disputeCash = intOrNull(disputeAmountMinor) || 0;
  if (totalCents <= 0 || disputeCash <= 0) return { skipped: 'no_dispute_amount' };
  const grossDispute = cashTotal > 0
    ? Math.min(totalCents, Math.ceil((disputeCash * totalCents) / cashTotal))
    : totalCents;
  const target = Math.min(totalCents, readRefundedCents(order.metadata) + grossDispute);
  return stampExternalFoodRefund(order, target, String(disputeId));
}

/**
 * Reconciliation sweep, run from the cashback worker: earn for
 * recent completed+paid orders whose hook never ran, then claw
 * back recent orders with a refund counter or POS refund and live
 * bonus lots. Bounded, idempotent.
 */
async function sweepFoodCashback({ limit = 100, stripeClient = null } = {}) {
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
      ORDER BY ${attemptOrder('fo', 'earn')}, fo.completed_at LIMIT $2`, [EARN_WINDOW_DAYS, limit]);
  await stampSweepAttempts(due.map((r) => r.id), 'earn');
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
  // HIGH8: scan unrestored tender allocations and unreversed
  // top-ups, not only live earn lots. An order whose earn was zero
  // or whose lots are spent/cancelled still owes the customer
  // their bonus tender back and the restaurant a top-up reversal.
  const { rows: refunded } = await pool.query(
    `SELECT fo.id FROM food_orders fo
      WHERE fo.updated_at >= NOW() - make_interval(days => $1)
        AND (EXISTS (SELECT 1 FROM credit_bonus_lots l
                     WHERE l.reference_type = 'food_order' AND l.reference_id = fo.id::text
                       AND l.status IN ('pending', 'vested') AND l.remaining_minor > 0)
          OR EXISTS (SELECT 1 FROM credit_bonus_spend_allocations a
                      WHERE a.reference_type = 'food_order' AND a.reference_id = fo.id::text
                        AND a.restored_minor < a.amount_minor)
          OR COALESCE(fo.bonus_paid_minor, 0) > 0)
        AND (${refundedCounterSql('fo')} > 0
          OR EXISTS (SELECT 1 FROM restaurant_pos_payments p
                      WHERE p.food_order_id = fo.id AND p.payment_type = 'refund'
                        AND p.status IN ('recorded','captured','refunded')))
      GROUP BY fo.id
      ORDER BY ${attemptOrder('fo', 'refund')} LIMIT $2`, [EARN_WINDOW_DAYS, limit]);
  await stampSweepAttempts(refunded.map((r) => r.id), 'refund');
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
  // Tender backstops (slice D): stale card-intent bonus reserves
  // whose order never arrived restore in full; paid Stripe orders
  // missing their top-up transfer get it; cancelled orders with
  // unrestored tender restore in full.
  const tender = require('./bonusTenderService');
  let restoredIntents = 0; let toppedUp = 0; let restoredCancelled = 0;
  const { rows: staleIntents } = await pool.query(
    `SELECT i.id, i.restaurant_id, i.customer_id, i.idempotency_key,
            i.bonus_paid_minor, i.currency_code, i.stripe_payment_intent_id,
            i.created_at
       FROM food_card_payment_intents i
      WHERE COALESCE(i.bonus_paid_minor, 0) > 0 AND i.status = 'created'
        AND i.created_at < NOW() - make_interval(hours => 2)
        AND NOT EXISTS (SELECT 1 FROM food_orders o
                         WHERE o.stripe_payment_intent_id = i.stripe_payment_intent_id)
      ORDER BY i.updated_at, i.id LIMIT $1`, [limit]).catch(() => ({ rows: [] }));
  for (const row of staleIntents) {
    // HIGH4 safety + liveness (fix round 2, slices B+C merged):
    // age alone never proves abandonment, and restoring against a
    // completable intent would let the customer pay the reduced
    // charge AND hold the bonus again. Only a Stripe-verified
    // canceled intent restores. Liveness: after 24 hours with no
    // order, a still-unpaid intent in a cancelable state is
    // canceled by the sweep itself (retirePaymentIntent verifies
    // canceled before restore); processing / requires_capture /
    // succeeded are never canceled here. Young intents restore
    // only if already canceled. Anything unverifiable fails
    // closed and rotates via updated_at so a stuck head row does
    // not starve the batch. The 24h bound is flippable.
    const stripe = stripeClient
      || (process.env.STRIPE_SECRET_KEY ? new (require('stripe'))(process.env.STRIPE_SECRET_KEY) : null);
    const { retirePaymentIntent } = require('./foodAbandonedOrderSweeper');
    const ageMs = Date.now() - new Date(row.created_at).getTime();
    let retired;
    if (ageMs > 24 * 3600000) {
      retired = await retirePaymentIntent(stripe, row.stripe_payment_intent_id);
    } else {
      let intentStatus = null;
      let unverifiable = false;
      try {
        const intent = stripe?.paymentIntents?.retrieve
          ? await stripe.paymentIntents.retrieve(row.stripe_payment_intent_id) : null;
        intentStatus = intent?.status || null;
        if (!intentStatus) unverifiable = true;
      } catch (_) { unverifiable = true; }
      retired = intentStatus === 'canceled'
        ? { retired: true, paid: false, reason: 'intent_canceled' }
        : { retired: false, paid: intentStatus === 'succeeded',
            reason: unverifiable ? 'intent_unverifiable' : 'intent_young_not_canceled' };
    }
    if (!retired.retired) {
      if (!retired.paid && (ageMs > 24 * 3600000 || retired.reason === 'intent_unverifiable')) failed += 1;
      logger.warn('[foodCashback] stale intent not retired; bonus reserve held', {
        intentId: row.id, reason: retired.reason,
      });
      await pool.query(
        `UPDATE food_card_payment_intents SET updated_at = NOW()
          WHERE id = $1 AND status = 'created'`, [row.id]).catch(() => null);
      continue;
    }
    // Claim the row atomically before restoring so a concurrent
    // order creation / second sweep cannot also act on it; a
    // failed restore hands the claim back for the next sweep.
    // Order creation also requires status 'created' plus a
    // succeeded intent, and the intent is verified canceled
    // above, so no completable leg survives the claim.
    const { rows: claimed } = await pool.query(
      `UPDATE food_card_payment_intents SET status = 'expired', updated_at = NOW()
        WHERE id = $1 AND status = 'created' RETURNING id`,
      [row.id]).catch(() => ({ rows: [] }));
    if (!claimed.length) continue;
    const restored = await tender.restoreBonusTenderFull({
      userId: row.customer_id, currencyCode: row.currency_code,
      referenceType: 'food_card_intent',
      referenceId: `${row.restaurant_id}:${row.idempotency_key}`,
      reason: 'card_intent_abandoned',
    });
    if (restored) {
      restoredIntents += 1;
    } else {
      failed += 1;
      await pool.query(
        `UPDATE food_card_payment_intents SET status = 'created', updated_at = NOW()
          WHERE id = $1 AND status = 'expired'`,
        [row.id]).catch(() => null);
    }
  }
  const { rows: missingTopUps } = await pool.query(
    `SELECT fo.id FROM food_orders fo
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(amount_cents),0) AS refunded_cents
          FROM restaurant_pos_payments
         WHERE food_order_id = fo.id AND payment_type = 'refund'
           AND status IN ('recorded','captured','refunded')
      ) pos ON TRUE
      WHERE COALESCE(fo.bonus_paid_minor, 0) > 0
        AND (fo.payment_status IN ('paid', 'partially_refunded')
          OR (fo.payment_status = 'refunded'
            AND GREATEST(${refundedCounterSql('fo')}, COALESCE(pos.refunded_cents, 0)) > 0
            AND GREATEST(${refundedCounterSql('fo')}, COALESCE(pos.refunded_cents, 0)) < fo.total_cents))
        AND fo.metadata->>'bonusTopupTransferId' IS NULL
        AND COALESCE(fo.metadata->>'restaurantPaymentMode', fo.metadata->>'paymentMode',
                         fo.metadata->>'payment_mode') IN ('card', 'pay_now')
      ORDER BY ${attemptOrder('fo', 'topup')} LIMIT $1`, [limit]);
  await stampSweepAttempts(missingTopUps.map((r) => r.id), 'topup');
  for (const { id } of missingTopUps) {
    try {
      const result = await ensureFoodStripeTopUp(id);
      if (result.transferId) toppedUp += 1;
    } catch (err) {
      failed += 1;
      logger.warn('[foodCashback] top-up sweep failed', { orderId: id, error: err.message });
    }
  }
  // HIGH5: a cancelled order restores tender by its refund
  // counter, not in full. A prep-fee cancel refunded total-fee, so
  // only that fraction of the bonus returns; the fee share stays
  // spent. Full restore is only for never-paid cancels (unpaid,
  // requires_payment, or a failed payment: no money moved) and
  // full-counter refunds. A paid cancel with no counter
  // fails closed (logged, left for the refund scan / operators)
  // rather than returning bonus against cash the restaurant kept.
  // Partial-counter cancels reconcile here too (the refund scan's
  // 30-day window may have passed); a reconciled-cents stamp keeps
  // prep-fee orders, whose fee share stays unrestored forever,
  // from starving the scan.
  // Strand cases (fix round 2): the effective refund is the
  // largest of the canonical counter, the legacy admin-only
  // counter, and settled POS refund payments. Keying only on
  // refunded_cents stranded POS-refund-only and admin-only
  // cancels in the withheld branch forever, and the reconciled
  // stamp never excluded them, so they also starved the scan.
  const { rows: cancelled } = await pool.query(
    `SELECT fo.id, fo.customer_id, fo.currency_code, fo.total_cents,
            fo.bonus_paid_minor, fo.created_at,
            fo.payment_status, fo.metadata, fo.stripe_payment_intent_id,
            COALESCE(pos.refunded_cents, 0)::bigint AS pos_refunded_cents
       FROM food_orders fo
       LEFT JOIN LATERAL (
         -- Gross-equivalent POS refund (H8), mirroring
         -- loadPosRefundedGrossCents: legacy gross-basis wallet
         -- rows count as-is, cash-basis rows scale by total over
         -- the original cash due (fix9).
         -- The reconciled stamp below is gross, so the exclusion
         -- must compare gross to gross; comparing it to the raw
         -- cash sum stranded incremental POS refunds whose raw
         -- total still sat under the earlier gross stamp.
         SELECT COALESCE(SUM(amount_cents) FILTER (
                  WHERE payment_type = 'refund'
                    AND status IN ('recorded','captured','refunded')),0) AS refunded_cents,
                COALESCE(SUM(amount_cents) FILTER (
                  WHERE payment_type <> 'refund'
                    AND status IN ('recorded','captured')),0) AS settled_cents,
                COALESCE(SUM(amount_cents) FILTER (
                  WHERE payment_type <> 'refund'
                    AND status IN ('recorded','captured')),0)
                - COALESCE(SUM(amount_cents) FILTER (
                  WHERE payment_type = 'refund'
                    AND status IN ('recorded','captured','refunded')),0) AS pos_net_cents,
                COALESCE(SUM(amount_cents) FILTER (
                  WHERE payment_type <> 'refund' AND status = 'pending'),0) AS pending_cents,
                COALESCE(SUM(amount_cents) FILTER (
                  WHERE payment_type = 'refund' AND status = 'pending'),0) AS pending_refund_cents,
                COALESCE(SUM(amount_cents) FILTER (
                  WHERE payment_type = 'comp'
                    AND status IN ('recorded','captured')),0) AS comp_cents,
                LEAST(COALESCE(fo.total_cents, 0),
                  COALESCE(SUM(amount_cents) FILTER (WHERE payment_type = 'refund' AND status IN ('recorded','captured','refunded') AND provider = 'food_wallet' AND COALESCE(metadata->>'amountBasis', '') <> 'cash'),0)
                  + CASE
                      WHEN COALESCE(SUM(amount_cents) FILTER (WHERE payment_type = 'refund' AND status IN ('recorded','captured','refunded') AND (provider IS DISTINCT FROM 'food_wallet' OR COALESCE(metadata->>'amountBasis', '') = 'cash')),0) <= 0 THEN 0
                      WHEN fo.total_cents - LEAST(COALESCE(fo.total_cents,0), COALESCE(fo.bonus_paid_minor,0)) > 0
                        THEN ROUND(COALESCE(SUM(amount_cents) FILTER (WHERE payment_type = 'refund' AND status IN ('recorded','captured','refunded') AND (provider IS DISTINCT FROM 'food_wallet' OR COALESCE(metadata->>'amountBasis', '') = 'cash')),0)::numeric
                                   * fo.total_cents
                                   / (fo.total_cents - LEAST(fo.total_cents, COALESCE(fo.bonus_paid_minor,0))))
                      ELSE COALESCE(fo.total_cents, 0)
                    END) AS gross_refunded_cents
           FROM restaurant_pos_payments
          WHERE food_order_id = fo.id
       ) pos ON TRUE
      WHERE fo.status = 'cancelled' AND COALESCE(fo.bonus_paid_minor, 0) > 0
        AND fo.customer_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM credit_bonus_spend_allocations a
                     WHERE a.reference_type = 'food_order' AND a.reference_id = fo.id::text
                       AND a.restored_minor < a.amount_minor)
        AND NOT (GREATEST(${refundedCounterSql('fo')}, COALESCE(pos.gross_refunded_cents, 0)) > 0
          AND (CASE WHEN COALESCE(fo.metadata->>'cancelledTenderReconciledCents', '') ~ '^[0-9]+$'
                     THEN (fo.metadata->>'cancelledTenderReconciledCents')::bigint ELSE 0 END)
              >= GREATEST(${refundedCounterSql('fo')}, COALESCE(pos.gross_refunded_cents, 0))
          -- Fix10 C healing: a partial tender refunded in full was
          -- stamped at its refund fraction with the never-paid bonus
          -- share still unrestored. That row must re-enter the scan
          -- so reconcile can restore the remainder in full. Every
          -- kept-money signal closes the exception again.
          AND NOT (COALESCE(pos.settled_cents, 0) > 0
            AND COALESCE(pos.pos_net_cents, 1) = 0
            AND COALESCE(pos.pending_cents, 0) = 0
            AND COALESCE(pos.pending_refund_cents, 0) = 0
            AND COALESCE(pos.comp_cents, 0) = 0
            AND ${refundedCounterSql('fo')} <= COALESCE(pos.gross_refunded_cents, 0)))
      ORDER BY ${attemptOrder('fo', 'cancelled')} LIMIT $1`, [limit]);
  await stampSweepAttempts(cancelled.map((r) => r.id), 'cancelled');
  for (const row of cancelled) {
    const totalCents = intOrNull(row.total_cents) || 0;
    try {
      // Fix7 H7: retire the money leg FIRST, whatever the refund
      // counter says. A partial-refund cancel with a still-payable
      // session stranded the remainder and left the session
      // collectable at total-minus-bonus beside the restored share.
      const { retireFoodCheckoutSession } = require('./foodAbandonedOrderSweeper');
      const retired = await retireFoodCheckoutSession(row, stripeClient);
      if (!retired.retired) {
        failed += 1;
        logger.warn('[foodCashback] cancelled order money leg not retired; tender restore withheld', {
          orderId: row.id, reason: retired.reason, paid: retired.paid,
        });
        continue;
      }
      const payable = await loadFoodOrderPayable(pool, row);
      const refundedCents = Math.max(
        readRefundedCents(row.metadata),
        await loadPosRefundedGrossCents(pool, row));
      if (refundedCents > 0) {
        if (payable.posPendingCents > 0) {
          // A pending counter tender may still capture; restoring
          // beside it double-counts. Withhold until it settles or
          // fails, then the fraction restore runs.
          failed += 1;
          logger.warn('[foodCashback] cancelled order has pending POS tender; tender restore withheld', {
            orderId: row.id, posPendingCents: payable.posPendingCents,
          });
          continue;
        }
        const result = await reconcileFoodRefund(row.id);
        if (result.restored && result.restored.restoredMinor > 0) restoredCancelled += 1;
        if (result.skipped || result.restoreOk === false || result.reversalOk === false) {
          // A withheld reconcile (pending tender landed between the
          // payable read and here) must never stamp done.
          failed += 1;
          continue;
        }
        // Stamp done only when allocations actually match the
        // refund fraction; a short restore rotates and retries
        // instead of stranding the remainder past the scan.
        const { rows: allocRows } = await pool.query(
          `SELECT COALESCE(SUM(amount_minor),0)::bigint AS amount_minor,
                  COALESCE(SUM(restored_minor),0)::bigint AS restored_minor
             FROM credit_bonus_spend_allocations
            WHERE reference_type = 'food_order' AND reference_id = $1`,
          [String(row.id)]);
        const allocAmount = Number(allocRows[0]?.amount_minor || 0);
        const allocRestored = Number(allocRows[0]?.restored_minor || 0);
        const bps = result.fractionBps != null
          ? result.fractionBps
          : fractionBps(refundedCents, totalCents);
        const expectedRestored = Math.floor((allocAmount * Math.min(10000, bps)) / 10000);
        if (allocAmount > 0 && allocRestored < expectedRestored) {
          failed += 1;
          logger.warn('[foodCashback] cancelled tender restore short of refund fraction; not stamping done', {
            orderId: row.id, allocAmount, allocRestored, expectedRestored,
          });
          continue;
        }
        await pool.query(
          `UPDATE food_orders
              SET metadata = COALESCE(metadata, '{}'::jsonb)
                || jsonb_build_object('cancelledTenderReconciledCents', $2::bigint),
                  updated_at = NOW()
            WHERE id = $1`,
          // A full restore (partial tender all returned, fix10 C)
          // stamps the whole total so the scan exclusion matches
          // the restored allocations, not the refund fraction.
          [row.id, bps >= 10000 && totalCents > 0
            ? totalCents
            : Math.min(refundedCents, totalCents || refundedCents)]);
      } else if (['unpaid', 'requires_payment', 'failed'].includes(row.payment_status)) {
        if (payable.hasPosBlocker) {
          // Fix7 H6: no full restore beside live counter money.
          // The POS leg must refund or fail first; then this scan
          // restores in full.
          failed += 1;
          logger.warn('[foodCashback] cancelled unpaid order has POS activity; tender restore withheld', {
            orderId: row.id, posPendingCents: payable.posPendingCents, posNetCents: payable.posNetCents,
          });
          continue;
        }
        const restored = await tender.restoreBonusTenderFull({
          userId: row.customer_id, currencyCode: row.currency_code,
          referenceType: 'food_order', referenceId: String(row.id),
          reason: 'order_cancelled_sweep',
        });
        if (restored && restored.restoredMinor > 0) restoredCancelled += 1;
      } else {
        logger.warn('[foodCashback] cancelled paid order has no refund counter; tender restore withheld', {
          orderId: row.id, paymentStatus: row.payment_status,
        });
      }
    } catch (err) {
      failed += 1;
      logger.warn('[foodCashback] cancelled restore sweep failed', { orderId: row.id, error: err.message });
    }
  }
  // Fix round 4 (async failed scan / webhook strand): an
  // async_payment_failed order whose restore was withheld by the
  // retire gate is payment_status='failed' and NOT cancelled, so
  // it fell out of every scan predicate (cancelled needs status
  // cancelled, abandoned needs requires_payment) and webhook
  // redelivery could not re-drive it. This scan keys on the
  // failed state plus unrestored allocations, retire-then-restore
  // with the webhook's own reason so idempotency makes the two
  // paths replay-safe against each other. No date window, like
  // the cancelled scan; attempt rotation prevents starvation.
  let restoredFailed = 0;
  const { rows: failedOrders } = await pool.query(
    `SELECT fo.id, fo.customer_id, fo.currency_code, fo.metadata,
            fo.stripe_payment_intent_id
       FROM food_orders fo
      WHERE fo.payment_status = 'failed'
        AND fo.status NOT IN ('cancelled', 'completed')
        AND COALESCE(fo.bonus_paid_minor, 0) > 0
        AND fo.customer_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM credit_bonus_spend_allocations a
                     WHERE a.reference_type = 'food_order' AND a.reference_id = fo.id::text
                       AND a.restored_minor < a.amount_minor)
      ORDER BY ${attemptOrder('fo', 'failedPayment')} LIMIT $1`, [limit]);
  await stampSweepAttempts(failedOrders.map((r) => r.id), 'failedPayment');
  for (const row of failedOrders) {
    try {
      const { retireFoodCheckoutSession } = require('./foodAbandonedOrderSweeper');
      const retired = await retireFoodCheckoutSession(row, stripeClient);
      if (!retired.retired) {
        // Paid leg: never restore; the succeeded webhook flips the
        // order to paid and it leaves this scan. Unverifiable:
        // withhold and rotate.
        failed += 1;
        logger.warn('[foodCashback] failed order money leg not retired; tender restore withheld', {
          orderId: row.id, reason: retired.reason, paid: retired.paid,
        });
        continue;
      }
      const payable = await loadFoodOrderPayable(pool, row);
      if (payable.hasPosBlocker) {
        failed += 1;
        logger.warn('[foodCashback] failed order has POS activity; tender restore withheld', {
          orderId: row.id, posPendingCents: payable.posPendingCents, posNetCents: payable.posNetCents,
        });
        continue;
      }
      const restored = await tender.restoreBonusTenderFull({
        userId: row.customer_id, currencyCode: row.currency_code,
        referenceType: 'food_order', referenceId: String(row.id),
        reason: 'checkout_session_not_paid',
      });
      if (!restored) { failed += 1; continue; }
      if (restored.restoredMinor > 0) restoredFailed += 1;
    } catch (err) {
      failed += 1;
      logger.warn('[foodCashback] failed-payment restore sweep failed', { orderId: row.id, error: err.message });
    }
  }
  // Payout-boost durable retry: a completed Credit-settled order
  // whose boost hook died before recording an outcome (no boost
  // earn event) is re-run; earn replays and the boost issues or
  // records its terminal zero. Recorded zeros are not retried.
  let boostRetried = 0;
  const { rows: boostDue } = await pool.query(
    `SELECT fo.id FROM food_orders fo
      WHERE (fo.status = 'completed'
          OR (fo.status = 'refunded' AND fo.completed_at IS NOT NULL))
        AND fo.completed_at >= NOW() - make_interval(days => $1)
        AND COALESCE(fo.metadata->>'restaurantPaymentMode', fo.metadata->>'paymentMode',
                         fo.metadata->>'payment_mode') = 'oxsteed_credit'
        AND EXISTS (SELECT 1 FROM credit_bonus_earn_events e
                     WHERE e.idempotency_key = 'cashback:food_order:' || fo.id::text)
        AND NOT EXISTS (SELECT 1 FROM credit_bonus_earn_events b
                         WHERE b.idempotency_key = 'payout-boost:food_order:' || fo.id::text)
      ORDER BY ${attemptOrder('fo', 'boost')}, fo.completed_at LIMIT $2`, [EARN_WINDOW_DAYS, limit]).catch(() => ({ rows: [] }));
  await stampSweepAttempts(boostDue.map((r) => r.id), 'boost');
  for (const { id } of boostDue) {
    try {
      const result = await earnForFoodOrder(id);
      if (result.boost) boostRetried += 1;
    } catch (err) {
      failed += 1;
      logger.warn('[foodCashback] boost retry failed', { orderId: id, error: err.message });
    }
  }
  return {
    scanned: due.length, earned, zero, refundScanned: refunded.length,
    clawed, failed, restoredIntents, toppedUp, restoredCancelled, restoredFailed, boostRetried,
  };
}

/**
 * Quote-time preview from the real fee math: card mode estimates
 * commission from the pricing registry food rule on the quoted total (the fee
 * actually charged is stamped from the verified intent at order
 * creation); every other mode previews zero platform bonus. A
 * merchant boost previews on any non-cash mode. Guests and related
 * parties preview nothing; the client hides absent/zero previews.
 */
async function previewForQuote({
  userId, businessId, mode, subtotalCents, discountCents, totalCents, currencyCode,
  bonusPaidMinor = null, body = null,
}) {
  if (!userId) return null;
  const canonical = canonicalFoodPaymentMode({ metadata: { paymentMode: mode } });
  if (!canonical || CASH_MODES.has(canonical)) return null;
  if (await isRelatedParty(pool, userId, businessId)) return null;
  // Bonus tender never earns: the preview base excludes the bonus
  // portion the customer will actually apply (default-on quote,
  // honoring an explicit opt-out in the request body), or the
  // preview overstates what completion will earn (MED preview).
  let bonusMinor = intOrNull(bonusPaidMinor);
  if (bonusMinor == null) {
    try {
      const quote = await require('./bonusTenderService').quoteBonusTender({
        userId, currencyCode, totalMinor: intOrNull(totalCents) || 0,
        vertical: 'food', body: body || {},
        minChargeMinor: canonical === 'pay_now' ? 50 : 0,
      });
      bonusMinor = Math.max(0, Number(quote.bonusMinor) || 0);
    } catch {
      return null; // fail closed rather than overstate
    }
  }
  const eligibleBaseMinor = Math.max(0,
    (intOrNull(subtotalCents) || 0) - (intOrNull(discountCents) || 0) - bonusMinor);
  if (eligibleBaseMinor <= 0) return null;
  const commissionMinor = canonical === 'card'
    ? Math.floor((Math.max(0, (intOrNull(totalCents) || 0) - bonusMinor) * cardFeeBps()) / 10000) : 0;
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

// Cancelled-but-never-paid tender restore, shared by every cancel
// writer through the refund hook (customer, kitchen, admin, agent)
// and mirrored by the sweep backstop. Slice C HIGH: the money leg
// (hosted Checkout session at total-minus-bonus, or a card intent)
// must be expired/cancelled and Stripe-verified BEFORE the bonus
// returns; if it cannot be retired the restore is withheld and
// the sweep retries. A leg that turns out paid is never restored
// against. Exported for tests.
async function restoreCancelledUnpaidFoodOrder(orderId, { stripeClient = null } = {}) {
  const { rows } = await pool.query('SELECT * FROM food_orders WHERE id = $1', [orderId]);
  const order = rows[0];
  if (!order || order.status !== 'cancelled') return { skipped: 'not_cancelled' };
  if (!['unpaid', 'requires_payment', 'failed'].includes(order.payment_status)) {
    return { skipped: 'not_unpaid' };
  }
  if (Math.max(0, Number(order.bonus_paid_minor) || 0) <= 0 || !order.customer_id) {
    return { skipped: 'no_bonus' };
  }
  if (readRefundedCents(order.metadata) > 0) return { skipped: 'refund_counter' };
  const payable = await loadFoodOrderPayable(pool, order);
  if (payable.hasPosBlocker) {
    logger.warn('[foodCashback] cancelled order has POS activity; tender restore withheld', {
      orderId, posPendingCents: payable.posPendingCents, posNetCents: payable.posNetCents,
    });
    return { skipped: 'pos_activity', posPendingCents: payable.posPendingCents, posNetCents: payable.posNetCents };
  }
  const { retireFoodCheckoutSession } = require('./foodAbandonedOrderSweeper');
  const retired = await retireFoodCheckoutSession(order, stripeClient);
  if (!retired.retired) {
    logger.warn('[foodCashback] cancelled order money leg not retired; tender restore withheld', {
      orderId, reason: retired.reason, paid: retired.paid,
    });
    return { skipped: 'money_leg_not_retired', reason: retired.reason, paid: retired.paid };
  }
  const restored = await require('./bonusTenderService').restoreBonusTenderFull({
    userId: order.customer_id, currencyCode: order.currency_code || 'USD',
    referenceType: 'food_order', referenceId: String(order.id),
    reason: 'order_cancelled',
  });
  return { restored };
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
        // on orders that never completed, then the cancelled-unpaid
        // restore behind its money-leg retire gate.
        await earnForFoodOrder(orderId).catch(() => null);
        const reconciled = await reconcileFoodRefund(orderId);
        await restoreCancelledUnpaidFoodOrder(orderId).catch((err) => {
          logger.warn('[foodCashback] cancelled-unpaid restore failed; sweep will retry', {
            orderId, error: err.message,
          });
        });
        return reconciled;
      }
      return earnForFoodOrder(orderId);
    })
    .catch((err) => logger.warn('[foodCashback] hook failed', { orderId, action, error: err.message }));
}

module.exports = {
  EARN_WINDOW_DAYS, canonicalMode, foodEarnInputs, foodBoostBaseMinor, vestAtFor, cardFeeBps,
  isRelatedParty, earnForFoodOrder, clawbackForFoodOrder, reconcileFoodRefund,
  sweepFoodCashback, previewForQuote, receiptForFoodOrder, hookFoodCashback,
  ensureFoodStripeTopUp, reverseFoodBonusTopUp, restoreCancelledUnpaidFoodOrder,
  grossRefundedFromCharge, applyExternalStripeFoodRefund, applyExternalStripeFoodDispute,
};
