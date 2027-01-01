'use strict';
// OxSteed Credit cashback, retail vertical (slice C, D-2227/D-2229).
// Quality and long-term stability over speed. Money fails closed:
// the buyer earns when the marketplace order is paid, the platform
// bonus is capped by the platform fee actually charged and
// persisted on the order (marketplace_orders.platform_fee_cents),
// and every outcome is a durable earn event from slice A.
//
// Commission honesty (D-2227): the retail PaymentIntent charges no
// application fee today, so checkout stamps platform_fee_cents 0
// and platform cashback is honestly zero (reason
// no_platform_commission) until a real commission exists. Legacy
// orders carry NULL (unknown) and earn the same zero. A
// merchant-funded boost may still issue on a single-seller order
// because the merchant funds it.
//
// Sellers are the lines' source_business_id. Multi-seller orders
// get no merchant boost (no single merchant funds the whole base),
// and if ANY line's seller is related to the buyer (owns or is an
// active member of that business) the whole order earns zero:
// splitting the base per line would let self-dealing hide inside a
// mixed cart. Lines with no business seller (external/affiliate
// products) make the order not single-seller.
//
// Eligible base is subtotal - discount - bonus tender (slice D);
// tax and shipping never earn. Bonus vests after the return window
// (vest_delay_days_retail, default 14); refunds claw back by the
// cumulative refunded fraction at any time.
const pool = require('../db');
const logger = require('../utils/logger');
const money = require('../validation/money');
const cashback = require('./creditCashbackService');
const bonusNotify = require('./creditBonusNotifications');

const EARN_WINDOW_DAYS = 30;
const PAID_STATUSES = ['paid', 'processing', 'completed', 'refunded'];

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
// Sweep progress (fix round 2): scans stamp attempted rows and
// order least-recently-attempted first, so a row that stays
// eligible forever rotates to the back instead of starving
// every row past the first batch. Refund attempts stamp the
// transaction metadata (orders carry no metadata column) and
// never touch updated_at, so the 30-day window still expires
// rows honestly; earn/cancelled attempts touch the order
// updated_at, which no retail scan window keys on.
async function stampRefundAttempts(orderIds) {
  if (!orderIds.length) return;
  await pool.query(
    `UPDATE marketplace_transactions
        SET metadata = (CASE WHEN jsonb_typeof(COALESCE(metadata, '{}'::jsonb)) = 'object'
                             THEN COALESCE(metadata, '{}'::jsonb) ELSE '{}'::jsonb END)
          || jsonb_build_object('cashbackSweepAttempts',
               COALESCE(metadata->'cashbackSweepAttempts', '{}'::jsonb)
               || jsonb_build_object('refund',
                    to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
      WHERE order_id = ANY($1::bigint[])`,
    [orderIds.map(String)]).catch((err) => {
    logger.warn('[retailCashback] sweep attempt stamp failed', { error: err.message });
  });
}
async function touchOrderAttempts(orderIds) {
  if (!orderIds.length) return;
  await pool.query(
    'UPDATE marketplace_orders SET updated_at = NOW() WHERE id = ANY($1::bigint[])',
    [orderIds.map(String)]).catch((err) => {
    logger.warn('[retailCashback] sweep attempt touch failed', { error: err.message });
  });
}

function vestAtFor(paidAt, cfg) {
  const days = Number.isSafeInteger(cfg?.vest_delay_days_retail) ? cfg.vest_delay_days_retail : 14;
  const base = paidAt ? new Date(paidAt) : new Date();
  return new Date(base.getTime() + days * 86400000);
}

// Pure earn-input derivation, exported for unit tests. sellerBusinessIds
// is one entry per line (null when the line has no business seller).
// Batch C tender rule: only par Credit and card (plus a verified
// manual settlement) earn. Bonus and promo leave the base directly;
// comp, unverified manual and the below-par share of Credit remove
// their pro-rata share of what remains, via cashbackTenderBase.
function retailEarnInputs({ order, transaction, sellerBusinessIds = [], tenders = null }) {
  const currencyCode = money.normalizeCurrency(String(order.currency_code || '').toUpperCase())
    || money.normalizeCurrency(String(transaction?.currency || '').toUpperCase()) || 'USD';
  const baseBeforeTenders = Math.max(0,
    (intOrNull(order.subtotal_cents) || 0)
    - (intOrNull(order.discount_cents) || 0)
    - (intOrNull(order.bonus_paid_minor) || 0));
  const totalCents = intOrNull(order.total_cents) || 0;
  const bonusMinor = intOrNull(order.bonus_paid_minor) || 0;
  const dueMinor = Math.max(0, totalCents - bonusMinor);
  let eligibleBaseMinor = baseBeforeTenders;
  const txAmount = transaction ? intOrNull(transaction.amount_cents) : null;
  if (Array.isArray(tenders) || txAmount != null) {
    const piId = String(transaction?.payment_intent_id || '');
    const settled = Array.isArray(tenders) ? tenders : [
      // Zero-charge synthetic legs (credit:/bonus:/promo:) are not
      // card money; a real PaymentIntent amount is card/wallet.
      ...(txAmount > 0 && !/^(credit|bonus|promo|manual|comp):/.test(piId)
        ? [{ kind: 'card', amountMinor: txAmount }] : []),
      {
        kind: 'credit',
        amountMinor: intOrNull(order.credit_paid_minor) || 0,
        parBps: intOrNull(order.credit_par_bps),
      },
      { kind: 'comp', amountMinor: intOrNull(order.comp_paid_minor) || 0 },
      {
        kind: 'manual',
        amountMinor: intOrNull(order.manual_paid_minor) || 0,
        verified: order.manual_verified === true,
      },
      { kind: 'bonus', amountMinor: bonusMinor },
      { kind: 'promo', amountMinor: intOrNull(order.discount_cents) || 0 },
    ];
    eligibleBaseMinor = require('./cashbackTenderBase').proRataEligibleBase({
      baseMinor: baseBeforeTenders, dueMinor, tenders: settled,
    });
  }
  const platformFeeCents = intOrNull(order.platform_fee_cents);
  const commissionMinor = platformFeeCents == null
    ? 0 : Math.min(intOrNull(order.total_cents) || 0, platformFeeCents);
  const sellers = sellerBusinessIds.map((id) => (id == null ? null : Number(id)));
  const distinctSellers = [...new Set(sellers.filter((id) => id != null))];
  const singleSellerBusinessId = sellers.length > 0
    && sellers.every((id) => id != null) && distinctSellers.length === 1
    ? distinctSellers[0] : null;
  return {
    currencyCode, eligibleBaseMinor, commissionMinor,
    platformFeeKnown: platformFeeCents != null,
    platformZeroReason: commissionMinor > 0 ? null : 'no_platform_commission',
    sellerBusinessIds: distinctSellers,
    singleSellerBusinessId,
  };
}

async function loadOrderFacts(client, orderId) {
  const { rows } = await client.query('SELECT * FROM marketplace_orders WHERE id = $1', [orderId]);
  const order = rows[0];
  if (!order) return null;
  const tx = await client.query(
    `SELECT * FROM marketplace_transactions
      WHERE order_id = $1 AND status IN ('succeeded', 'refunded')
      ORDER BY created_at DESC, id DESC LIMIT 1`, [orderId]);
  const lines = await client.query(
    `SELECT mp.source_business_id
       FROM marketplace_order_items oi
       JOIN marketplace_products mp ON mp.id = oi.product_id
      WHERE oi.order_id = $1 ORDER BY oi.id`, [orderId]);
  return {
    order,
    transaction: tx.rows[0] || null,
    sellerBusinessIds: lines.rows.map((r) => r.source_business_id),
  };
}

// Related party: the buyer owns any line seller's business or is an
// active member of it.
async function isRelatedParty(client, buyerId, businessIds) {
  if (!buyerId || !businessIds.length) return false;
  const { rows } = await client.query(
    `SELECT 1 FROM businesses b
      WHERE b.id = ANY($2::bigint[]) AND (b.user_id = $1 OR EXISTS (
        SELECT 1 FROM business_members bm
         WHERE bm.business_id = b.id AND bm.member_id = $1 AND bm.status = 'active'))
      LIMIT 1`, [buyerId, businessIds]);
  return rows.length > 0;
}

/**
 * Earn for one paid marketplace order. Idempotent per
 * cashback:marketplace_order:<id>. Safe to call from confirm, the
 * webhook, payment reconciliation, delivery confirm, and the
 * sweep. Returns { skipped } without recording when the order is
 * not paid yet, so a later paid transition still earns.
 */
async function earnForRetailOrder(orderId, { notify = true } = {}) {
  const facts = await loadOrderFacts(pool, orderId);
  if (!facts) return { skipped: 'order_not_found' };
  const { order, transaction } = facts;
  if (!PAID_STATUSES.includes(order.status) || !transaction) {
    return { skipped: 'not_paid' };
  }
  const paidAt = order.completed_at || transaction.completed_at || order.created_at;
  if (paidAt && new Date(paidAt).getTime() < Date.now() - EARN_WINDOW_DAYS * 86400000) {
    return { skipped: 'outside_window' };
  }
  const inputs = retailEarnInputs({ order, transaction, sellerBusinessIds: facts.sellerBusinessIds });
  const cfg = await cashback.getConfig();
  const relatedParty = await isRelatedParty(pool, order.customer_id, inputs.sellerBusinessIds);
  const outcome = await cashback.earn({
    userId: order.customer_id, vertical: 'retail',
    idempotencyKey: `cashback:marketplace_order:${order.id}`,
    referenceType: 'marketplace_order', referenceId: String(order.id),
    vestAt: vestAtFor(paidAt, cfg),
    currencyCode: inputs.currencyCode,
    eligibleBaseMinor: inputs.eligibleBaseMinor,
    commissionMinor: inputs.commissionMinor,
    platformZeroReason: inputs.platformZeroReason,
    merchantBusinessId: inputs.singleSellerBusinessId,
    relatedParty,
  });
  if (notify && outcome.totalMinor > 0 && !outcome.replay) {
    await bonusNotify.notifyEarn({
      userId: order.customer_id, currencyCode: inputs.currencyCode,
      totalMinor: outcome.totalMinor,
      idempotencyKey: `cashback:marketplace_order:${order.id}`,
      referenceType: 'marketplace_order', referenceId: String(order.id),
    });
  }
  // A refund may have settled before the earn existed; reconcile
  // the cumulative fraction now.
  const clawback = await reconcileRetailRefund(order.id).catch((err) => {
    logger.warn('[retailCashback] post-earn refund reconcile failed', { orderId: order.id, error: err.message });
    return null;
  });
  return { ...outcome, clawback };
}

/**
 * Cumulative refund clawback from the transaction's refunded total
 * against the original charge. Used by the settleRefund hook, the
 * post-earn reconcile, and the sweep.
 */
async function reconcileRetailRefund(orderId) {
  const facts = await loadOrderFacts(pool, orderId);
  if (!facts) return { skipped: 'order_not_found' };
  const { order, transaction } = facts;
  if (!transaction) return { skipped: 'no_transaction' };
  const originalMinor = intOrNull(transaction.amount_cents) || 0;
  const cumulativeMinor = Math.min(originalMinor, intOrNull(transaction.refunded_amount_cents) || 0);
  // Bonus-only orders have a zero charge; a refunded status is a
  // full refund of the bonus portion.
  let bps = originalMinor <= 0
    ? (order.status === 'refunded'
      && (Math.max(0, Number(order.bonus_paid_minor) || 0) > 0
        || Math.max(0, Number(order.credit_paid_minor) || 0) > 0) ? 10000 : 0)
    : fractionBps(cumulativeMinor, originalMinor);
  const exact=await require('./marketplaceLineRefundAllocations').exactSettledTargets(pool,orderId);
  // Reviewed return allocations already restore original wallets atomically.
  // Never sweep a cash-ratio-based restoration over these exact allocations.
  if(exact) {
    if(order.status==='refunded') bps=10000;
    else if(exact.unlinked||exact.cash!==cumulativeMinor) return {reconciliationRequired:true,reason:'refund_allocation_required'};
    else if(exact.count>0) {
      const original=retailEarnInputs({order,transaction}).eligibleBaseMinor;
      const returned=retailEarnInputs({order:{...order,subtotal_cents:exact.gross,discount_cents:exact.discount,
        bonus_paid_minor:exact.bonus,credit_paid_minor:exact.credit,total_cents:exact.cash+exact.bonus+exact.credit},
        transaction:{...transaction,amount_cents:exact.cash}}).eligibleBaseMinor;
      bps=original>0?fractionBps(Math.min(returned,original),original):0;
    } else if(cumulativeMinor>0) return {reconciliationRequired:true,reason:'refund_allocation_required'};
    else bps=0;
  }
  if (bps <= 0) return { skipped: 'no_refund' };
  const currencyCode = money.normalizeCurrency(String(order.currency_code || '').toUpperCase())
    || money.normalizeCurrency(String(transaction.currency || '').toUpperCase()) || 'USD';
  const adjusted = await cashback.adjustForRefund({
    referenceType: 'marketplace_order', referenceId: String(orderId),
    refundFractionBps: bps, reason: 'refund',
  });
  // D-3168: external refund/dispute restores main Credit by the
  // same cumulative fraction (internal refunds already restored
  // in-transaction; cumulative target makes this a no-op then).
  const creditPaidMinor = Math.max(0, Number(order.credit_paid_minor) || 0);
  if (!exact && creditPaidMinor > 0) {
    const {rows:[scope]}=await pool.query('SELECT COUNT(*)::int AS n FROM marketplace_credit_allocations WHERE order_id=$1',[orderId]);
    if(bps<10000&&Number(scope?.n)!==1) {
      return {fractionBps:bps,adjusted,reconciliationRequired:true,reason:'credit_allocation_required'};
    }
    const target=originalMinor>0?Number(BigInt(creditPaidMinor)*BigInt(cumulativeMinor)/BigInt(originalMinor)):creditPaidMinor;
    await require('./marketplaceCreditTender').restoreCreditTender({
      orderId, creditPaidMinor,
      targetMinor:target,
      reason: 'external_refund_reconcile',
    }).catch((err) => {
      logger.warn('[retailCashback] credit tender restore failed', { orderId, error: err.message });
    });
  }
  const restored = exact?null:await cashback.restoreSpentBonus({
    userId: order.customer_id, currencyCode, fractionBps: bps,
    referenceType: 'marketplace_order', referenceId: String(orderId),
    idempotencyKey: `restore:marketplace_order:${orderId}:${bps}`,
  }).catch((err) => {
    logger.warn('[retailCashback] bonus tender restore failed', { orderId, error: err.message });
    return null;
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
      ...entry, idempotencyKey: `marketplace_order:${orderId}:refund:${bps}`,
      referenceType: 'marketplace_order', referenceId: String(orderId),
    });
  }
  return { fractionBps: bps, adjusted, restored };
}

/**
 * External Stripe refund/dispute on a marketplace charge (MED):
 * stamp the transaction's cumulative refunded total monotonically
 * (the record reconcileRetailRefund and the sweep key on), then
 * reconcile clawback + tender restore. Internal refunds already
 * stamped it, so max() makes those a no-op. A stamp failure
 * throws so the webhook retries; a reconcile failure is swept.
 */
async function applyExternalStripeRetailRefund({
  paymentIntentId = null, amountRefundedMinor, currencyCode = null,
} = {}) {
  if (!paymentIntentId) return { skipped: 'no_payment_intent' };
  const refunded = intOrNull(amountRefundedMinor);
  if (refunded == null || refunded <= 0) return { skipped: 'no_refund' };
  const { withTransaction } = require('../utils/transaction');
  const stamped = await withTransaction(pool, async (client) => {
    // Parent lock first matches reservation/settlement. An echoed
    // charge.refunded event may arrive while an internally reserved
    // refund is waiting on provider evidence. Do not stamp the same
    // cumulative refund ahead of that settlement (which would double
    // count it). The verified webhook retries after the reservation.
    const {rows:[located]}=await client.query('SELECT order_id FROM marketplace_transactions WHERE payment_intent_id=$1',[paymentIntentId]);
    if(!located)return null;
    const {rows:[orderLock]}=await client.query('SELECT * FROM marketplace_orders WHERE id=$1 FOR UPDATE',[located.order_id]);
    if(!orderLock)return null;
    const { rows } = await client.query(
      'SELECT * FROM marketplace_transactions WHERE payment_intent_id = $1 FOR UPDATE',
      [paymentIntentId]);
    const tx = rows[0];
    if (!tx) return null;
    if (tx.currency && currencyCode && String(tx.currency).toUpperCase()!==String(currencyCode).toUpperCase()) return { skipped: 'currency_mismatch' };
    const {rows:pending}=await client.query("SELECT id FROM marketplace_transaction_refunds WHERE order_id=$1 AND status='pending' FOR UPDATE",[tx.order_id]);
    if(pending.length) {
      const error=new Error('Marketplace refund is awaiting internal settlement');error.code='refund_reconciliation_required';error.status=503;throw error;
    }
    const cumulative = Math.max(
      intOrNull(tx.refunded_amount_cents) || 0,
      Math.min(intOrNull(tx.amount_cents) || 0, refunded));
    const exact=await require('./marketplaceLineRefundAllocations').exactSettledTargets(client,tx.order_id);
    if(exact&&cumulative===Number(tx.refunded_amount_cents||0))return {orderId:tx.order_id,cumulativeRefundedMinor:cumulative};
    if(exact&&cumulative<Number(tx.amount_cents)) {
      const error=new Error('External partial refund requires exact line allocation');error.code='refund_reconciliation_required';error.status=503;throw error;
    }
    const charge=Number(tx.amount_cents),bonus=Number(orderLock.bonus_paid_minor||0),credit=Number(orderLock.credit_paid_minor||0);
    const exactTarget=(value)=>Number(BigInt(value)*BigInt(cumulative)/BigInt(charge));
    if(![charge,bonus,credit,Number(orderLock.total_cents)].every(n=>Number.isSafeInteger(n)&&n>=0)
      ||charge<=0||Number(orderLock.total_cents)!==charge+bonus+credit)throw new Error('Marketplace refund tender requires reconciliation');
    if(bonus>0) {
      const restored=await cashback.restoreSpentBonusInTransaction(client,{userId:orderLock.customer_id,currencyCode:String(tx.currency).toUpperCase(),
        referenceType:'marketplace_order',referenceId:String(tx.order_id),targetRestoredMinor:exactTarget(bonus),
        idempotencyKey:`marketplace-external-refund:${tx.order_id}:${cumulative}:bonus`});
      if(Number(restored.totalSpentMinor)!==bonus||Number(restored.cumulativeRestoredMinor)<exactTarget(bonus))throw new Error('Marketplace Bonus return requires reconciliation');
    }
    if(credit>0) {
      const c=require('./marketplaceCreditTender');
      const target=exactTarget(credit);
      // The shared legacy pro-rata path cannot represent a line-specific
      // external partial refund across several sellers. Hold for explicit
      // reconciliation rather than assign money to another seller.
      if(cumulative<charge) {
        const {rows:[count]}=await client.query('SELECT count(*)::int AS n FROM marketplace_credit_allocations WHERE order_id=$1',[tx.order_id]);
        if(Number(count?.n)!==1)throw new Error('Marketplace external refund allocation requires reconciliation');
      }
      await c.restoreCreditTenderInTransaction(client,{orderId:tx.order_id,creditPaidMinor:credit,targetMinor:target,reason:'external_refund_reconcile'});
      if(await c.creditRestoredMinor(client,tx.order_id)<target)throw new Error('Marketplace Credit return requires reconciliation');
    }
    await client.query(
      `UPDATE marketplace_transactions
          SET refunded_amount_cents = $2,
              status = CASE WHEN $2 >= amount_cents AND amount_cents > 0
                            THEN 'refunded' ELSE status END,
              updated_at = NOW()
        WHERE id = $1`,
      [tx.id, cumulative]);
    if (cumulative >= (intOrNull(tx.amount_cents) || 0) && (intOrNull(tx.amount_cents) || 0) > 0) {
      await client.query(
        `UPDATE marketplace_orders SET status = 'refunded', updated_at = NOW()
          WHERE id = $1 AND status IN ('paid', 'processing', 'completed')`,
        [tx.order_id]);
    }
    // D-2580: an external refund pro-rates the promo by the same
    // cumulative fraction as an internal one (cash plus bonus share
    // against the discounted total); full releases the slot. The
    // cumulative key makes webhook replays and the internal-refund
    // echo converge instead of double-reversing.
    {
      const { rows: [order] } = await client.query(
        'SELECT total_cents, bonus_paid_minor,credit_paid_minor FROM marketplace_orders WHERE id = $1', [tx.order_id]);
      const orderTotal = Number(order?.total_cents || 0);
      const charge = intOrNull(tx.amount_cents) || 0;
      const bonusPaid = Math.max(0, Number(order?.bonus_paid_minor) || 0);
      const bonusReturned = charge > 0 ? Math.floor((bonusPaid * cumulative) / charge) : bonusPaid;
      if (orderTotal > 0) {
        await require('./promoRedemptionService').applyPromoValueReturn(client, {
          surface: 'marketplace', referenceId: tx.order_id, kind: 'refund',
          cumulativeValueCents: Math.min(orderTotal, cumulative + bonusReturned + exactTarget(Number(order?.credit_paid_minor||0))),
          originalValueCents: orderTotal, currencyCode: tx.currency || null,
          reason: 'order_refunded_external', sourceReference: paymentIntentId,
          idempotencyKey: `marketplace-external-refund:${tx.order_id}:${cumulative}:promo`,
        });
      }
    }
    return { orderId: tx.order_id, cumulativeRefundedMinor: cumulative };
  });
  if (!stamped || stamped.skipped) return stamped || { skipped: 'transaction_not_found' };
  const reconciled = await reconcileRetailRefund(stamped.orderId).catch((err) => {
    logger.warn('[retailCashback] external refund reconcile failed; sweep will retry', {
      orderId: stamped.orderId, error: err.message,
    });
    return null;
  });
  return { ...stamped, reconciled };
}

async function applyExternalStripeRetailDispute({
  paymentIntentId = null, disputeId, disputeAmountMinor, currencyCode = null,
} = {}) {
  if (!paymentIntentId || !disputeId) return { skipped: 'no_dispute_reference' };
  const disputeCash = intOrNull(disputeAmountMinor);
  if (disputeCash == null || disputeCash <= 0) return { skipped: 'no_dispute_amount' };
  const { withTransaction } = require('../utils/transaction');
  const stamped = await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM marketplace_transactions WHERE payment_intent_id = $1 FOR UPDATE',
      [paymentIntentId]);
    const tx = rows[0];
    if (!tx) return null;
    if (currencyCode && String(tx.currency || '').toUpperCase()
      !== String(currencyCode).toUpperCase()) return { skipped: 'currency_mismatch' };
    const meta = tx.metadata && typeof tx.metadata === 'object' ? tx.metadata : {};
    const disputeIds = Array.isArray(meta.externalDisputeIds) ? meta.externalDisputeIds : [];
    const already = intOrNull(tx.refunded_amount_cents) || 0;
    const cumulative = disputeIds.includes(String(disputeId)) ? already
      : Math.min(intOrNull(tx.amount_cents) || 0, already + disputeCash);
    await client.query(
      `UPDATE marketplace_transactions
          SET refunded_amount_cents = $2,
              metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb,
              status = CASE WHEN $2 >= amount_cents AND amount_cents > 0
                            THEN 'refunded' ELSE status END,
              updated_at = NOW()
        WHERE id = $1`,
      [tx.id, cumulative, JSON.stringify({
        externalDisputeIds: disputeIds.includes(String(disputeId))
          ? disputeIds : [...disputeIds, String(disputeId)],
      })]);
    return { orderId: tx.order_id, cumulativeRefundedMinor: cumulative };
  });
  if (!stamped || stamped.skipped) return stamped || { skipped: 'transaction_not_found' };
  const reconciled = await reconcileRetailRefund(stamped.orderId).catch((err) => {
    logger.warn('[retailCashback] external dispute reconcile failed; sweep will retry', {
      orderId: stamped.orderId, error: err.message,
    });
    return null;
  });
  return { ...stamped, reconciled };
}

/**
 * Reconciliation sweep, run from the cashback worker: earn for
 * recent paid orders whose hook never ran, then claw back recent
 * refunded transactions with live bonus lots. Bounded, idempotent.
 */
async function sweepRetailCashback({ limit = 100, stripeClient = null } = {}) {
  const { rows: due } = await pool.query(
    `SELECT mo.id FROM marketplace_orders mo
      WHERE mo.status IN ('paid', 'processing', 'completed', 'refunded')
        AND COALESCE(mo.completed_at, mo.created_at) >= NOW() - make_interval(days => $1)
        AND EXISTS (SELECT 1 FROM marketplace_transactions mt
                     WHERE mt.order_id = mo.id
                       AND mt.status IN ('succeeded', 'refunded'))
        AND NOT EXISTS (
          SELECT 1 FROM credit_bonus_earn_events e
           WHERE e.idempotency_key = 'cashback:marketplace_order:' || mo.id::text)
      ORDER BY mo.updated_at, mo.id LIMIT $2`, [EARN_WINDOW_DAYS, limit]);
  await touchOrderAttempts(due.map((r) => r.id));
  let earned = 0; let zero = 0; let failed = 0;
  for (const { id } of due) {
    try {
      const result = await earnForRetailOrder(id);
      if (result.earned) earned += 1;
      else if (!result.skipped) zero += 1;
    } catch (err) {
      failed += 1;
      logger.warn('[retailCashback] sweep earn failed', { orderId: id, error: err.message });
    }
  }
  // HIGH8: unrestored tender allocations scan too, not only live
  // earn lots; a bonus-only refunded order (zero charge) counts.
  const { rows: refunded } = await pool.query(
    `SELECT mt.order_id AS id FROM marketplace_transactions mt
      JOIN marketplace_orders mo ON mo.id = mt.order_id
      WHERE mt.updated_at >= NOW() - make_interval(days => $1)
        AND (COALESCE(mt.refunded_amount_cents, 0) > 0
          OR EXISTS (SELECT 1 FROM marketplace_transaction_refunds r WHERE r.order_id=mo.id AND r.status='succeeded' AND r.settlement_kind='wallet')
          OR (mo.status = 'refunded' AND (COALESCE(mo.bonus_paid_minor, 0) > 0 OR COALESCE(mo.credit_paid_minor, 0) > 0)))
        AND (EXISTS (SELECT 1 FROM credit_bonus_lots l
                     WHERE l.reference_type = 'marketplace_order' AND l.reference_id = mt.order_id::text
                       AND l.status IN ('pending', 'vested') AND l.remaining_minor > 0)
          OR EXISTS (SELECT 1 FROM credit_bonus_spend_allocations a
                      WHERE a.reference_type = 'marketplace_order'
                        AND a.reference_id = mt.order_id::text
                        AND a.restored_minor < a.amount_minor))
      GROUP BY mt.order_id
      ORDER BY MIN(mt.metadata->'cashbackSweepAttempts'->>'refund') NULLS FIRST, mt.order_id
      LIMIT $2`, [EARN_WINDOW_DAYS, limit]);
  await stampRefundAttempts(refunded.map((r) => r.id));
  let clawed = 0;
  for (const { id } of refunded) {
    try {
      const result = await reconcileRetailRefund(id);
      if (result.adjusted && (result.adjusted.clawedMinor > 0 || result.adjusted.offsetMinor > 0)) clawed += 1;
    } catch (err) {
      failed += 1;
      logger.warn('[retailCashback] sweep clawback failed', { orderId: id, error: err.message });
    }
  }
  // Tender backstop: cancelled pending orders with unrestored
  // bonus restore in full (missed cancel/expiry hooks).
  let restoredCancelled = 0;
  const { rows: cancelled } = await pool.query(
    `SELECT id, customer_id, currency_code, bonus_paid_minor, credit_paid_minor
       FROM marketplace_orders
      WHERE status = 'cancelled'
        AND ((COALESCE(bonus_paid_minor, 0) > 0
          AND EXISTS (SELECT 1 FROM credit_bonus_spend_allocations a
                       WHERE a.reference_type = 'marketplace_order'
                         AND a.reference_id = marketplace_orders.id::text
                         AND a.restored_minor < a.amount_minor))
          OR (COALESCE(credit_paid_minor, 0) > 0
          AND (EXISTS (SELECT 1 FROM oxsteed_credit_holds h
                        WHERE h.reference_type = 'marketplace_order'
                          AND h.reference_id = marketplace_orders.id::text
                          AND h.status = 'active')
            OR EXISTS (SELECT 1 FROM oxsteed_credit_transactions pt
                        WHERE pt.transaction_type = 'purchase' AND pt.status = 'posted'
                          AND pt.reference_type = 'marketplace_order'
                          AND pt.reference_id = marketplace_orders.id::text
                          AND COALESCE((SELECT SUM(rt.amount_cents)
                                          FROM oxsteed_credit_transactions rt
                                         WHERE rt.transaction_type = 'refund' AND rt.status = 'posted'
                                           AND rt.reference_type = 'oxsteed_credit_purchase'
                                           AND rt.reference_id = pt.id::text), 0)
                              < marketplace_orders.credit_paid_minor))))
      ORDER BY updated_at, id LIMIT $1`, [limit]);
  await touchOrderAttempts(cancelled.map((r) => r.id));
  for (const row of cancelled) {
    // Slice C: never restore against a still-payable intent. The
    // cancel writers reconcile first, but this sweep is the
    // backstop for every cancelled writer, including legacy rows
    // whose local transaction was marked canceled while the
    // Stripe intent stayed open. Verify (and cancel) each intent
    // at Stripe first; a succeeded or unverifiable intent withholds
    // the restore for the next sweep.
    let txRows;
    try {
      ({ rows: txRows } = await pool.query(
        `SELECT payment_intent_id FROM marketplace_transactions
          WHERE order_id = $1 AND payment_intent_id IS NOT NULL
            AND payment_intent_id NOT LIKE 'bonus:%' AND payment_intent_id NOT LIKE 'credit:%' AND payment_intent_id NOT LIKE 'promo:%'`,
        [row.id]));
    } catch (err) {
      failed += 1;
      logger.warn('[retailCashback] cancelled order leg check failed; tender restore withheld', {
        orderId: row.id, error: err.message,
      });
      continue;
    }
    let moneyLegRetired = true;
    if (txRows.length) {
      const stripe = stripeClient
        || (process.env.STRIPE_SECRET_KEY ? new (require('stripe'))(process.env.STRIPE_SECRET_KEY) : null);
      const { retirePaymentIntent } = require('./foodAbandonedOrderSweeper');
      for (const tx of txRows) {
        const retired = await retirePaymentIntent(stripe, tx.payment_intent_id);
        if (!retired.retired) {
          moneyLegRetired = false;
          failed += 1;
          logger.warn('[retailCashback] cancelled order intent not retired; tender restore withheld', {
            orderId: row.id, reason: retired.reason, paid: retired.paid,
          });
          break;
        }
      }
    }
    if (!moneyLegRetired) continue;
    // The order's own currency: hardcoding USD restored zero on
    // every non-USD order and stranded it in this scan forever.
    let restored = null;
    if (Math.max(0, Number(row.bonus_paid_minor) || 0) > 0) {
      restored = await require('./bonusTenderService').restoreBonusTenderFull({
        userId: row.customer_id,
        currencyCode: money.normalizeCurrency(String(row.currency_code || '').toUpperCase()) || 'USD',
        referenceType: 'marketplace_order', referenceId: String(row.id),
        reason: 'order_cancelled_sweep',
      });
    }
    if (Math.max(0, Number(row.credit_paid_minor) || 0) > 0) {
      const creditRestored = await require('./marketplaceCreditTender').restoreCreditTender({
        orderId: row.id, creditPaidMinor: Number(row.credit_paid_minor),
        reason: 'order_cancelled_sweep',
      }).catch((err) => {
        logger.warn('[retailCashback] cancelled credit restore failed', { orderId: row.id, error: err.message });
        return null;
      });
      if (creditRestored) restored = creditRestored;
    }
    if (restored) restoredCancelled += 1;
  }
  return { scanned: due.length, earned, zero, refundScanned: refunded.length, clawed, failed, restoredCancelled };
}

/**
 * Checkout preview: platform bonus is zero while no commission is
 * charged; a single-seller merchant boost previews on the eligible
 * base. Related buyers preview nothing; absent/zero hides in UI.
 */
async function previewForCheckout({
  userId, sellerBusinessIds = [], subtotalCents, discountCents = 0,
  currencyCode = 'USD', bonusPaidMinor = 0,
  totalCents = null, creditPaidMinor = null, chargeTotalMinor = null,
}) {
  if (!userId) return null;
  // Intent-stage preview knows the real tender split: card charge
  // plus par Credit earn, everything else leaves pro-rata. The
  // session-stage preview has no split yet and assumes the card
  // remainder, then the intent re-preview replaces it.
  const knownSplit = totalCents != null && chargeTotalMinor != null;
  const inputs = retailEarnInputs({
    order: {
      subtotal_cents: subtotalCents, discount_cents: discountCents,
      // Bonus tender never earns; exclude the applied portion or
      // the preview overstates completion earnings (MED preview).
      bonus_paid_minor: intOrNull(bonusPaidMinor) || 0,
      credit_paid_minor: intOrNull(creditPaidMinor) || 0,
      total_cents: knownSplit ? totalCents : subtotalCents,
      platform_fee_cents: 0, currency_code: currencyCode,
    },
    transaction: null, sellerBusinessIds,
    tenders: knownSplit ? [
      { kind: 'card', amountMinor: intOrNull(chargeTotalMinor) || 0 },
      { kind: 'credit', amountMinor: intOrNull(creditPaidMinor) || 0 },
    ] : null,
  });
  if (inputs.eligibleBaseMinor <= 0) return null;
  // No commission and no single merchant to fund a boost: the
  // preview is honestly zero without touching the database.
  if (!inputs.singleSellerBusinessId) return null;
  if (await isRelatedParty(pool, userId, inputs.sellerBusinessIds)) return null;
  const preview = await cashback.preview({
    userId, currencyCode: inputs.currencyCode,
    eligibleBaseMinor: inputs.eligibleBaseMinor, commissionMinor: 0,
    vertical: 'retail', merchantBusinessId: inputs.singleSellerBusinessId,
  });
  if (!(preview.totalMinor > 0)) return null;
  return {
    currency_code: inputs.currencyCode,
    bonus_minor: preview.totalMinor,
    platform_bonus_minor: preview.bonusMinor,
    merchant_bonus_minor: preview.merchantMinor || 0,
    rate_bps: preview.rateBps,
  };
}

/** Buyer-only receipt: the order's bonus lots and earn outcome. */
async function receiptForRetailOrder(orderId, userId) {
  const { rows: lots } = await pool.query(
    `SELECT id, source, status, amount_minor, remaining_minor, currency_code,
            vest_at, vested_at, created_at
       FROM credit_bonus_lots
      WHERE reference_type = 'marketplace_order' AND reference_id = $1 AND user_id = $2
        AND source IN ('cashback', 'merchant_boost')
      ORDER BY created_at`, [String(orderId), userId]);
  const { rows: events } = await pool.query(
    `SELECT outcome, reason, platform_bonus_minor, merchant_bonus_minor, currency_code
       FROM credit_bonus_earn_events WHERE idempotency_key = $1`,
    [`cashback:marketplace_order:${orderId}`]);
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

// Fire-and-forget hook for paid/refund writers; failures are logged
// and left for the sweep.
function hookRetailCashback(orderId, action = 'earn') {
  Promise.resolve()
    .then(async () => {
      if (action === 'refund') {
        await earnForRetailOrder(orderId).catch(() => null);
        return reconcileRetailRefund(orderId);
      }
      return earnForRetailOrder(orderId);
    })
    .catch((err) => logger.warn('[retailCashback] hook failed', { orderId, action, error: err.message }));
}

module.exports = {
  EARN_WINDOW_DAYS, retailEarnInputs, vestAtFor, isRelatedParty,
  earnForRetailOrder, reconcileRetailRefund, sweepRetailCashback,
  applyExternalStripeRetailRefund, applyExternalStripeRetailDispute,
  previewForCheckout, receiptForRetailOrder, hookRetailCashback,
};
