'use strict';

const { AppError } = require('../middleware/errorHandler');
const logger = require('../utils/logger');

function normalizeString(value, max = 255) {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

// ---------------------------------------------------------------------------
// Shared food-order payable calculation (fix7 slice A). Quality and
// long-term stability over speed; money fails closed. Every surface that
// can collect, refund, split, void, restore bonus, or mint a Checkout
// session for a food order must agree on what is still owed, so the math
// lives here once and callers load it under the order row lock.
//
// Gross vs cash: bonus tender pays part of the gross total, so the cash
// due is total minus the NET unrestored bonus allocation. Bonus already
// restored to the customer no longer discounts anything (H4). POS rows
// are cash amounts, except the online restaurant-credit row, which
// records the gross total; coverage is therefore clamped, never summed
// past the total. A paid or comped order has nothing left to collect at
// the counter whatever the mode alias says (H3), and a live stamped
// Checkout session blocks counter collection until it expires (H1).
// Fix8 F1: a bonus restore that is owed but has not landed yet (a
// failed payment awaiting its full restore, or a refund whose
// fraction restore is still pending) blocks counter collection and
// session minting. Collecting the cash remainder beside a pending
// restore pays the customer twice: once in the reduced cash due,
// once when the bonus lands back in their account. Collection
// resumes at the recomputed balance once the restore settles.
// Fix9 POS phantom: the online restaurant-credit row records the
// gross total while the wallet debit carried only the cash
// remainder, and a POS wallet tender row records cash. Treating the
// gross row as cash made a full POS refund credit the wallet the
// gross total beside the bonus restore, creating the bonus share.
// Wallet rows therefore carry metadata.amountBasis ('gross' or
// 'cash'; legacy rows infer from source), refund availability is
// cash-basis, and comp tender is coverage, never refundable cash.
// ---------------------------------------------------------------------------

const FOOD_PAYMENT_MODE_ALIASES = {
  pay_at_counter: 'pay_at_restaurant',
  pay_at_restaurant: 'pay_at_restaurant',
  pay_at_restaurant_counter: 'pay_at_restaurant',
  wallet_credit: 'restaurant_credit',
  restaurant_credit: 'restaurant_credit',
  oxsteed_credit: 'oxsteed_credit',
  oxsteedcredit: 'oxsteed_credit',
  credit: 'oxsteed_credit',
  pay_now: 'pay_now',
  card: 'card',
  direct: 'direct_payment',
  direct_payment: 'direct_payment',
  off_platform: 'direct_payment',
};
// Modes whose cash leg settles outside the POS ledger (hosted session,
// online card, online Credit). Restaurant credit records a POS row, so
// it is deliberately absent: its row already counts in POS totals.
const NON_POS_PREPAID_MODES = new Set(['pay_now', 'card', 'oxsteed_credit']);

function orderMetadata(order) {
  return order?.metadata && typeof order.metadata === 'object' ? order.metadata : {};
}

function canonicalFoodPaymentMode(order) {
  const meta = orderMetadata(order);
  // Fix11 A: legacy orders can carry the mode only in the top-level
  // payment_mode field (wallet_credit / oxsteed_credit), which the
  // admin refund router has always read. Ignoring it here meant the
  // counterExcess cap below never fired for those orders, so a POS
  // refund after a legacy admin partial re-credited cash the admin
  // leg had already returned. Metadata is the newer stamp and wins;
  // the legacy field is the fallback. Note the migrated schema has
  // no food_orders.payment_mode column, so SQL must never select it;
  // partial-column callers already carry metadata, and constructed
  // or legacy rows carry the field on the object.
  const raw = meta.restaurantPaymentMode || meta.paymentMode || meta.payment_mode
    || order?.payment_mode || null;
  return raw ? (FOOD_PAYMENT_MODE_ALIASES[String(raw).trim().toLowerCase()] || null) : null;
}

function checkoutSessionOf(order) {
  const meta = orderMetadata(order);
  const sessionId = meta.checkoutSessionId
    || meta.stripeCheckout?.sessionId
    || meta.stripe_checkout?.sessionId
    || null;
  if (!sessionId) return null;
  const expiresRaw = meta.stripeCheckout?.expiresAt || meta.stripe_checkout?.expiresAt || null;
  let expiresAtMs = expiresRaw ? new Date(expiresRaw).getTime() : NaN;
  if (!Number.isFinite(expiresAtMs)) {
    // Stripe Checkout sessions live at most 24h; the 25h fallback from
    // order creation can only over-block, never under-block. With no
    // creation stamp either, the session is treated as live forever
    // (fail closed) until an operator retires it.
    const createdMs = order?.created_at ? new Date(order.created_at).getTime() : NaN;
    expiresAtMs = Number.isFinite(createdMs) ? createdMs + 25 * 3600000 : Infinity;
  }
  return { sessionId: String(sessionId), expiresAtMs };
}

function hasLiveCheckoutSession(order, nowMs = Date.now()) {
  const session = checkoutSessionOf(order);
  return Boolean(session && session.expiresAtMs > nowMs);
}

function nonNegInt(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

// Pure payable math. posTotals and bonusAllocations are the aggregates
// loadFoodOrderPayable reads; tests drive this directly.
function computeFoodOrderPayable({ order, posTotals = {}, bonusAllocations = null, nowMs = Date.now() }) {
  const totalCents = nonNegInt(order?.total_cents);
  const bonusPaidMinor = Math.min(totalCents, nonNegInt(order?.bonus_paid_minor));
  const allocationCount = bonusAllocations ? nonNegInt(bonusAllocations.count) : 0;
  // Net unrestored tender discounts the cash due. With no allocation
  // rows the legacy stamp is the only evidence and still discounts;
  // once allocations exist they are authoritative, so a restored
  // bonus stops discounting even though bonus_paid_minor stays gross.
  const netBonusMinor = allocationCount > 0
    ? Math.min(bonusPaidMinor || totalCents, nonNegInt(bonusAllocations.netMinor))
    : bonusPaidMinor;
  const restoredBonusMinor = Math.max(0, bonusPaidMinor - netBonusMinor);
  const cashDueCents = Math.max(0, totalCents - netBonusMinor);
  const originalCashDueCents = Math.max(0, totalCents - bonusPaidMinor);

  const posSettledCents = nonNegInt(posTotals.settledCents);
  const posRefundedCents = nonNegInt(posTotals.refundedCents);
  const posPendingCents = nonNegInt(posTotals.pendingCents);
  const posPendingRefundCents = nonNegInt(posTotals.pendingRefundCents);
  const posNetCents = Math.max(0, posSettledCents - posRefundedCents);
  // Fix9 cash basis: gross wallet rows convert to their cash share
  // (the wallet debit never carried the bonus share), comp rows are
  // coverage with no cash behind them, and every other settled row
  // is cash or stored value actually collected. Refund rows split
  // the same way: basis-cash refunds are cash, legacy gross wallet
  // refunds convert down to their cash share.
  // Fix12 C: the settled side keeps round (a gross wallet row is
  // the whole total, so its cash share is exact); the refund side
  // floors, matching cashPortionOfGrossRefund's cumulative floor.
  // Rounding the refunded share up overstated cash already
  // returned by a cent on a .5+ fraction and understated what
  // remains settled/refundable.
  const cashShareOfGross = (amountCents) => (totalCents > 0 && amountCents > 0
    ? Math.round((amountCents * originalCashDueCents) / totalCents)
    : 0);
  const cashShareOfGrossRefund = (amountCents) => (totalCents > 0 && amountCents > 0
    ? Math.floor((amountCents * originalCashDueCents) / totalCents)
    : 0);
  const grossWalletSettledCents = Math.min(posSettledCents,
    nonNegInt(posTotals.grossWalletSettledCents));
  const compSettledCents = Math.min(posSettledCents - grossWalletSettledCents,
    nonNegInt(posTotals.compSettledCents));
  const grossRefundSplitCents = nonNegInt(posTotals.grossRefundCents);
  const cashRefundSplitCents = posTotals.cashRefundCents != null
    ? nonNegInt(posTotals.cashRefundCents)
    : Math.max(0, posRefundedCents - grossRefundSplitCents);
  const posSettledCashCents = posSettledCents - grossWalletSettledCents
    - compSettledCents + cashShareOfGross(grossWalletSettledCents);
  const posRefundedCashCents = cashRefundSplitCents
    + cashShareOfGrossRefund(grossRefundSplitCents);
  const posCashNetCents = posSettledCashCents - posRefundedCashCents;

  const mode = canonicalFoodPaymentMode(order);
  const paymentStatus = order?.payment_status || 'unpaid';
  const meta = orderMetadata(order);
  const refundedCounterCents = Math.min(totalCents, Math.max(
    nonNegInt(meta.refunded_cents), nonNegInt(meta.admin_refunded_cents)));
  // Cash settled outside the POS ledger, net of the refunded share.
  // Only a prepaid mode in a paid-like state proves it; the gross
  // refund counter converts back to its cash share of the original
  // charge (the charge carried only the cash remainder).
  let nonPosSettledCashCents = 0;
  if (NON_POS_PREPAID_MODES.has(mode)
    && ['paid', 'partially_refunded'].includes(paymentStatus)) {
    const refundedCashCents = totalCents > 0 && refundedCounterCents > 0
      ? Math.min(originalCashDueCents,
        Math.floor((refundedCounterCents * originalCashDueCents) / totalCents))
      : 0;
    nonPosSettledCashCents = Math.max(0, originalCashDueCents - refundedCashCents);
  }

  // Fix8 F1: restore owed but not yet landed. Allocation rows are
  // authoritative; a legacy stamp with no allocations restores zero
  // by design, so it never blocks collection. A failed payment owes
  // the full tender back; a refund owes the cumulative fraction,
  // using the same floor math as clawbackForFoodOrder so the gate
  // opens exactly when the restore the sweep would run has landed.
  const allocAmountMinor = allocationCount > 0
    ? nonNegInt(bonusAllocations.amountMinor) || bonusPaidMinor
    : 0;
  const allocRestoredMinor = allocationCount > 0
    ? (bonusAllocations.restoredMinor != null
      ? nonNegInt(bonusAllocations.restoredMinor)
      : Math.max(0, allocAmountMinor - netBonusMinor))
    : 0;
  const posRefundedGrossCents = posTotals.refundedGrossCents != null
    ? nonNegInt(posTotals.refundedGrossCents)
    : grossRefundedFromPosRefunds({
      order,
      cashRefundCents: posTotals.cashRefundCents != null
        ? nonNegInt(posTotals.cashRefundCents) : posRefundedCents,
      grossRefundCents: nonNegInt(posTotals.grossRefundCents),
    });
  const refundedGrossCents = Math.min(totalCents,
    Math.max(refundedCounterCents, posRefundedGrossCents));
  let expectedRestoredMinor = 0;
  if (allocationCount > 0 && allocAmountMinor > 0) {
    if (paymentStatus === 'failed'
      && !['cancelled', 'completed'].includes(order?.status)) {
      expectedRestoredMinor = allocAmountMinor;
    } else if (totalCents > 0 && refundedGrossCents > 0) {
      const bps = Math.min(10000,
        Math.floor((refundedGrossCents * 10000) / totalCents));
      expectedRestoredMinor = Math.floor((allocAmountMinor * bps) / 10000);
    }
  }
  const restorePendingMinor = Math.max(0, expectedRestoredMinor - allocRestoredMinor);

  const sessionOpen = hasLiveCheckoutSession(order, nowMs);
  const alreadySettled = ['paid', 'comped', 'refunded'].includes(paymentStatus);
  // Pending POS tenders reserve balance; pending refunds do not free
  // it until the money actually returns (H8). Coverage is cash net
  // plus comp coverage; the gross wallet row never covers more
  // than the cash debit behind it (fix9), and availability never
  // exceeds the cash due even beside a legacy over-refund row.
  const availableCents = alreadySettled
    ? 0
    : Math.min(cashDueCents, Math.max(0,
      // A refund row for a non-POS leg (kitchen card refund, admin
      // wallet or Credit refund) makes POS cash net negative; that
      // leg's kept share is already in nonPosSettledCashCents or
      // the refund counter, so a negative net must never inflate
      // what can be collected again.
      cashDueCents - Math.max(0, posCashNetCents) - compSettledCents
        - posPendingCents - nonPosSettledCashCents));
  // Fix10 C: an admin wallet or Credit refund stamps the gross
  // counter but writes no POS refund row, so POS net alone still
  // shows the returned cash as refundable and a blank POS refund
  // would credit it a second time. The counter excess over POS
  // refund evidence is money already returned on those two modes;
  // its cash share leaves refund availability. Card and cash modes
  // are excluded: their counter can belong to a separate leg (a
  // card charge, or an agent manual-settlement mark with no money
  // moved) while the counter tender still needs its own exit.
  const counterExcessGrossCents = ['restaurant_credit', 'oxsteed_credit'].includes(mode)
    ? Math.max(0, refundedCounterCents - posRefundedGrossCents)
    : 0;
  // Fix11 A: ceil, never round. The cash share of the counter excess
  // is money already returned; rounding down (gross excess 3 on a
  // 10000 total with 4000 cash due has share 1.2, round caps 1)
  // leaves a cent of it refundable a second time. Ceil can strand
  // at most a cent of availability, which fails closed.
  const counterExcessCashCents = counterExcessGrossCents > 0 && totalCents > 0
    ? Math.min(originalCashDueCents,
      Math.ceil((counterExcessGrossCents * originalCashDueCents) / totalCents))
    : 0;
  // Fix13 gift double exit: a gift-card refund through the
  // gift-card endpoint restores the card balance but writes no
  // POS refund row, so posCashNetCents still counted the gift
  // leg as refundable and, once the fix12 guard passed, the
  // generic POS refund could hand the same leg back in cash.
  // Gift-ledger refunds linked to this order's gift tenders
  // (capped per tender, net of any POS refund row already
  // allocated to that tender) leave refund availability, so
  // only the remaining cash leg can exit here.
  const giftRefundedCents = nonNegInt(posTotals.giftRefundedCents);
  const refundAvailableCents = Math.max(0,
    posCashNetCents - posPendingRefundCents - counterExcessCashCents
      - giftRefundedCents);
  return {
    mode,
    paymentStatus,
    totalCents,
    bonusPaidMinor,
    netBonusMinor,
    restoredBonusMinor,
    allocationCount,
    cashDueCents,
    originalCashDueCents,
    posSettledCents,
    posRefundedCents,
    posPendingCents,
    posPendingRefundCents,
    posNetCents,
    grossWalletSettledCents,
    compSettledCents,
    posSettledCashCents,
    posRefundedCashCents,
    posCashNetCents,
    nonPosSettledCashCents,
    refundedCounterCents,
    refundedGrossCents,
    allocAmountMinor,
    allocRestoredMinor,
    expectedRestoredMinor,
    restorePendingMinor,
    sessionOpen,
    alreadySettled,
    availableCents,
    refundAvailableCents,
    counterExcessCashCents,
    giftRefundedCents,
    // POS activity that blocks session mint/resume and bonus restore:
    // money pending or net-collected at the counter.
    hasPosBlocker: posPendingCents > 0 || posNetCents > 0,
  };
}

// Load POS aggregates and bonus allocations for one order. The caller
// holds the order row lock when the result gates a write. Tolerates
// empty mock rows so unit fixtures without these tables read as zero.
async function loadFoodOrderPayable(client, order, { nowMs } = {}) {
  const orderId = order?.id;
  const { rows: posRows } = await client.query(
    `SELECT COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type <> 'refund' AND status IN ('recorded','captured')
                  ), 0)::bigint AS settled_cents,
            COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type = 'refund' AND status IN ('recorded','captured','refunded')
                  ), 0)::bigint AS refunded_cents,
            COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type <> 'refund' AND status = 'pending'
                  ), 0)::bigint AS pending_cents,
            COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type = 'refund' AND status = 'pending'
                  ), 0)::bigint AS pending_refund_cents,
            COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type = 'refund'
                      AND status IN ('recorded','captured','refunded')
                      AND provider = 'food_wallet'
                      AND COALESCE(metadata->>'amountBasis', '') <> 'cash'
                  ), 0)::bigint AS gross_refund_cents,
            COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type = 'refund'
                      AND status IN ('recorded','captured','refunded')
                      AND (provider IS DISTINCT FROM 'food_wallet'
                           OR COALESCE(metadata->>'amountBasis', '') = 'cash')
                  ), 0)::bigint AS cash_refund_cents,
            COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type <> 'refund'
                      AND status IN ('recorded','captured')
                      AND provider = 'food_wallet'
                      AND COALESCE(metadata->>'amountBasis', '') <> 'cash'
                      AND COALESCE(metadata->>'source', '') <> 'pos_restaurant_credit'
                  ), 0)::bigint AS gross_wallet_settled_cents,
            COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type = 'comp'
                      AND status IN ('recorded','captured')
                  ), 0)::bigint AS comp_settled_cents,
            COALESCE((
              SELECT SUM(GREATEST(0,
                       LEAST(gp.amount_cents, COALESCE((
                         SELECT SUM(ABS(l.delta_cents))
                           FROM restaurant_gift_card_ledger l
                          WHERE l.restaurant_id = gp.restaurant_id
                            AND l.event_type = 'refund'
                            AND l.metadata->>'originalLedgerId'
                                = gp.metadata->>'giftCardLedgerId'
                       ), 0))
                       - COALESCE(gp.refunded_amount_cents, 0)))
                FROM restaurant_pos_payments gp
               WHERE gp.food_order_id = $1
                 AND gp.payment_type = 'gift_card'
                 AND gp.status IN ('recorded','captured')
            ), 0)::bigint AS gift_refunded_cents
       FROM restaurant_pos_payments
      WHERE food_order_id = $1`,
    [orderId]
  );
  const pos = posRows[0] || {};
  let bonusAllocations = null;
  if (nonNegInt(order?.bonus_paid_minor) > 0) {
    const { rows: allocRows } = await client.query(
      `SELECT COUNT(*)::int AS n,
              COALESCE(SUM(amount_minor - restored_minor), 0)::bigint AS net_minor,
              COALESCE(SUM(amount_minor), 0)::bigint AS amount_minor,
              COALESCE(SUM(restored_minor), 0)::bigint AS restored_minor
         FROM credit_bonus_spend_allocations
        WHERE reference_type = 'food_order' AND reference_id = $1`,
      [String(orderId)]
    );
    const alloc = allocRows[0] || {};
    bonusAllocations = {
      count: Number(alloc.n || 0),
      netMinor: Number(alloc.net_minor || 0),
      amountMinor: Number(alloc.amount_minor || 0),
      restoredMinor: Number(alloc.restored_minor || 0),
    };
  }
  return computeFoodOrderPayable({
    order,
    posTotals: {
      settledCents: Number(pos.settled_cents ?? pos.paid_cents ?? 0),
      refundedCents: Number(pos.refunded_cents || 0),
      pendingCents: Number(pos.pending_cents ?? pos.reserved_cents ?? 0),
      pendingRefundCents: Number(pos.pending_refund_cents || 0),
      grossRefundCents: Number(pos.gross_refund_cents || 0),
      cashRefundCents: Number(pos.cash_refund_cents ?? pos.refunded_cents ?? 0),
      grossWalletSettledCents: Number(pos.gross_wallet_settled_cents || 0),
      compSettledCents: Number(pos.comp_settled_cents || 0),
      giftRefundedCents: Number(pos.gift_refunded_cents || 0),
    },
    bonusAllocations,
    nowMs,
  });
}

// Gate a new counter collection (manual, Terminal, offline) against
// the shared payable state. Throws typed 409s; returns the payable.
function assertPosCollectable(order, payable, amountCents) {
  if (['voided', 'refunded'].includes(order?.pos_ticket_state)
    || ['cancelled', 'refunded'].includes(order?.status)) {
    throw new AppError('This ticket cannot accept payments', 409, 'ticket_not_payable');
  }
  if (payable.sessionOpen) {
    throw new AppError(
      'This order has an open online checkout session; it must expire or be cancelled before counter payment',
      409, 'checkout_session_open');
  }
  if (payable.restorePendingMinor > 0) {
    // Fix8 F1: collecting beside a pending bonus restore double-pays
    // the bonus share (reduced cash due now, bonus back later). The
    // restore sweep or refund hook settles it; collection then
    // resumes at the recomputed balance. Refunds stay open.
    throw new AppError(
      'This order has a bonus restore pending; counter payment must wait until it settles',
      409, 'bonus_restore_pending', {
        restorePendingMinor: payable.restorePendingMinor,
        availableCents: payable.availableCents,
      });
  }
  if (payable.alreadySettled || payable.availableCents <= 0) {
    throw new AppError('This order is already paid', 409, 'order_already_paid', {
      availableCents: payable.availableCents,
    });
  }
  if (amountCents != null && Number(amountCents) > payable.availableCents) {
    throw new AppError('Payment exceeds the remaining ticket balance', 409, 'payment_exceeds_balance', {
      availableCents: payable.availableCents,
      remainingCents: payable.availableCents,
    });
  }
  return payable;
}

// Gate voiding a ticket (H5): paid money routes to refund, and a
// live session, card intent, net bonus, or pending counter tender
// refuses the void outright.
function assertPosVoidable(order, payable) {
  if (['paid', 'comped', 'partially_refunded', 'refunded'].includes(order?.payment_status)
    || payable.posNetCents > 0 || payable.nonPosSettledCashCents > 0) {
    throw new AppError(
      'Paid tickets must be refunded before they can be voided',
      409, 'paid_ticket_requires_refund');
  }
  if (payable.sessionOpen || order?.stripe_payment_intent_id
    || payable.netBonusMinor > 0 || payable.posPendingCents > 0
    || payable.posPendingRefundCents > 0) {
    throw new AppError(
      'This ticket has an online payment session or bonus tender; cancel it through the order flow instead of voiding',
      409, 'pos_ticket_has_online_payment');
  }
  return payable;
}

// Gate minting, resuming, or replaying a hosted Checkout session: any
// POS money pending or net-collected means the session amount (the
// whole cash remainder) would double-collect (H2). Refusal is the
// only safe answer; netting a session against counter tenders is not
// attempted anywhere.
function assertSessionMintable(order, payable) {
  if (payable.restorePendingMinor > 0) {
    // Fix8 F1 mirror: a session minted at the cash remainder beside
    // a pending restore charges the reduced amount while the bonus
    // also lands back. Same refusal as counter collection.
    throw new AppError(
      'This order has a bonus restore pending; online checkout must wait until it settles',
      409, 'bonus_restore_pending', {
        restorePendingMinor: payable.restorePendingMinor,
      });
  }
  if (payable.hasPosBlocker) {
    throw new AppError(
      'This order already has counter payment activity; online checkout cannot be resumed',
      409, 'pos_payment_activity_blocks_checkout', {
        posPendingCents: payable.posPendingCents,
        posNetCents: payable.posNetCents,
      });
  }
  return payable;
}

// Gross-equivalent cumulative refund from POS refund rows (H8). Cash
// refunds return cash, so their gross share scales by total over the
// original cash due; only legacy gross-basis wallet refund rows
// count as-is. New wallet refund rows are basis cash (fix9): the
// wallet credit they record is the cash share, never the gross.
function grossRefundedFromPosRefunds({ order, cashRefundCents = 0, grossRefundCents = 0 }) {
  const totalCents = nonNegInt(order?.total_cents);
  const bonusPaidMinor = Math.min(totalCents, nonNegInt(order?.bonus_paid_minor));
  const originalCashDueCents = Math.max(0, totalCents - bonusPaidMinor);
  const cash = nonNegInt(cashRefundCents);
  const gross = nonNegInt(grossRefundCents);
  const cashGross = cash > 0
    ? (originalCashDueCents > 0
      ? Math.round((cash * totalCents) / originalCashDueCents)
      : totalCents)
    : 0;
  return Math.min(totalCents, gross + cashGross);
}

async function loadPosRefundedGrossCents(client, order) {
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(amount_cents) FILTER (
                    WHERE provider = 'food_wallet'
                      AND COALESCE(metadata->>'amountBasis', '') <> 'cash'
                  ), 0)::bigint AS gross_refund_cents,
            COALESCE(SUM(amount_cents) FILTER (
                    WHERE provider IS DISTINCT FROM 'food_wallet'
                       OR COALESCE(metadata->>'amountBasis', '') = 'cash'
                  ), 0)::bigint AS cash_refund_cents
       FROM restaurant_pos_payments
      WHERE food_order_id = $1 AND payment_type = 'refund'
        AND status IN ('recorded','captured','refunded')`,
    [order.id]
  );
  const row = rows[0] || {};
  return grossRefundedFromPosRefunds({
    order,
    cashRefundCents: Number(row.cash_refund_cents || 0),
    grossRefundCents: Number(row.gross_refund_cents || 0),
  });
}

function assertPosPaymentReplayMatches(existing, {
  orderId,
  amountCents,
  paymentType,
  provider,
  shiftId = null,
  currencyCode = 'USD',
  walletAccountId = null,
  walletLedgerEntryId = null,
  walletRefundLedgerEntryId = null,
  walletOriginalLedgerEntryId = null,
  metadata = {},
}) {
  const existingMetadata = existing.metadata && typeof existing.metadata === 'object'
    ? existing.metadata
    : {};
  const mismatches = {};
  const expectedFields = [
    ['foodOrderId', Number(existing.food_order_id), Number(orderId)],
    ['amountCents', Number(existing.amount_cents || 0), Number(amountCents || 0)],
    ['paymentType', existing.payment_type, paymentType],
    ['provider', existing.provider, provider],
  ];
  if (shiftId !== null && shiftId !== undefined) {
    expectedFields.push(['shiftId', existing.shift_id === null ? null : Number(existing.shift_id), Number(shiftId)]);
  }
  const existingCurrency = normalizeString(existingMetadata.currencyCode, 3)?.toUpperCase() || 'USD';
  const requestedCurrency = normalizeString(currencyCode, 3)?.toUpperCase() || 'USD';
  expectedFields.push(['currencyCode', existingCurrency, requestedCurrency]);

  const walletFields = [
    ['walletAccountId', walletAccountId],
    ['walletLedgerEntryId', walletLedgerEntryId],
    ['walletRefundLedgerEntryId', walletRefundLedgerEntryId],
    ['walletOriginalLedgerEntryId', walletOriginalLedgerEntryId],
    ['customerId', metadata.customerId],
    ['originalPaymentId', metadata.originalPaymentId],
  ];
  for (const [field, requested] of walletFields) {
    if (requested === null || requested === undefined || requested === '') continue;
    const existingValue = existingMetadata[field] === null || existingMetadata[field] === undefined
      ? null
      : String(existingMetadata[field]);
    if (existingValue !== String(requested)) {
      mismatches[field] = { existing: existingValue, requested: String(requested) };
    }
  }
  for (const [field, existingValue, requestedValue] of expectedFields) {
    if (existingValue !== requestedValue) {
      mismatches[field] = { existing: existingValue, requested: requestedValue };
    }
  }
  if (Object.keys(mismatches).length) {
    throw new AppError(
      'POS payment idempotency conflict',
      409,
      'pos_payment_idempotency_conflict',
      { paymentId: existing.id ? String(existing.id) : null, mismatches }
    );
  }
}

async function insertOrReplayWalletPosPayment(client, {
  restaurantId,
  orderId,
  shiftId = null,
  paymentType,
  amountCents,
  idempotencyKey,
  reference,
  note,
  metadata,
  createdByUserId = null,
  replayArgs,
}) {
  // F-02 phase 1: the payment inherits the store of the order it settles.
  const { rows: [orderRow] } = await client.query(
    `SELECT location_id FROM food_orders WHERE id = $1`,
    [orderId]
  );
  const { rows: insertedRows } = await client.query(
    `INSERT INTO restaurant_pos_payments
       (restaurant_id, food_order_id, shift_id, payment_type, amount_cents, status,
        provider, idempotency_key, reference, note, metadata, created_by, location_id)
     VALUES ($1,$2,$3,$4,$5,$6,'food_wallet',$7,$8,$9,$10::jsonb,$11,$12)
     ON CONFLICT (restaurant_id, idempotency_key) WHERE idempotency_key IS NOT NULL
     DO NOTHING
     RETURNING *`,
    [
      restaurantId,
      orderId,
      shiftId,
      paymentType,
      amountCents,
      paymentType === 'refund' ? 'refunded' : 'captured',
      idempotencyKey,
      reference,
      note,
      JSON.stringify(metadata),
      createdByUserId,
      orderRow?.location_id ?? null,
    ]
  );
  if (insertedRows[0]) return { payment: insertedRows[0], replayed: false };

  const { rows: existingRows } = await client.query(
    `SELECT *
       FROM restaurant_pos_payments
      WHERE restaurant_id = $1
        AND idempotency_key = $2
      FOR UPDATE`,
    [restaurantId, idempotencyKey]
  );
  const existing = existingRows[0];
  if (!existing) {
    throw new AppError('POS payment replay could not be resolved', 409, 'pos_payment_replay_unavailable');
  }
  assertPosPaymentReplayMatches(existing, replayArgs);
  return { payment: existing, replayed: true };
}

async function reconcilePosOrderPayment(client, orderId) {
  const { rows: [order] } = await client.query(
    `SELECT * FROM food_orders WHERE id = $1 FOR UPDATE`,
    [orderId]
  );
  if (!order) return null;
  const { rows: [totalsRow] } = await client.query(
    `SELECT COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type <> 'refund' AND status IN ('recorded','captured')
                  ), 0)::int AS paid_cents,
            COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type = 'refund' AND status IN ('recorded','captured','refunded')
                  ), 0)::int AS refunded_cents,
            COUNT(*) FILTER (WHERE payment_type <> 'refund' AND status = 'pending')::int AS pending_payments,
            COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type <> 'refund' AND status = 'pending'
                  ), 0)::int AS pending_cents,
            COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type = 'refund' AND status = 'pending'
                  ), 0)::int AS pending_refund_cents,
            COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type = 'refund'
                      AND status IN ('recorded','captured','refunded')
                      AND provider = 'food_wallet'
                      AND COALESCE(metadata->>'amountBasis', '') <> 'cash'
                  ), 0)::int AS gross_refund_cents,
            COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type = 'refund'
                      AND status IN ('recorded','captured','refunded')
                      AND (provider IS DISTINCT FROM 'food_wallet'
                           OR COALESCE(metadata->>'amountBasis', '') = 'cash')
                  ), 0)::int AS cash_refund_cents,
            COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type <> 'refund'
                      AND status IN ('recorded','captured')
                      AND provider = 'food_wallet'
                      AND COALESCE(metadata->>'amountBasis', '') <> 'cash'
                      AND COALESCE(metadata->>'source', '') <> 'pos_restaurant_credit'
                  ), 0)::int AS gross_wallet_settled_cents,
            COALESCE(SUM(amount_cents) FILTER (
                    WHERE payment_type = 'comp'
                      AND status IN ('recorded','captured')
                  ), 0)::int AS comp_settled_cents,
            EXISTS (SELECT 1 FROM restaurant_pos_late_cash_corrections c
                     WHERE c.food_order_id=$1) AS late_cash_correction
       FROM restaurant_pos_payments
      WHERE food_order_id = $1`,
    [orderId]
  );
  const totals = totalsRow || {};
  const paidCents = Number(totals.paid_cents || 0);
  const refundedCents = Number(totals.refunded_cents || 0);
  const netPaidCents = Math.max(0, paidCents - refundedCents);
  // Global monotonic reconcile (H4/H10): the paid threshold is the
  // cash due (total minus net unrestored bonus), not the gross total,
  // and POS rows alone never downgrade a paid, comped, or refunded
  // order whose money settled outside this ledger. Refund evidence
  // can move paid to partially_refunded or refunded, and a re-pay
  // that covers the cash due again moves partially_refunded back to
  // paid; nothing else moves a settled order backwards.
  let bonusAllocations = null;
  if (nonNegInt(order.bonus_paid_minor) > 0) {
    const { rows: allocRows } = await client.query(
      `SELECT COUNT(*)::int AS n,
              COALESCE(SUM(amount_minor - restored_minor), 0)::bigint AS net_minor,
              COALESCE(SUM(amount_minor), 0)::bigint AS amount_minor,
              COALESCE(SUM(restored_minor), 0)::bigint AS restored_minor
         FROM credit_bonus_spend_allocations
        WHERE reference_type = 'food_order' AND reference_id = $1`,
      [String(orderId)]);
    const alloc = allocRows[0] || {};
    bonusAllocations = {
      count: Number(alloc.n || 0),
      netMinor: Number(alloc.net_minor || 0),
      amountMinor: Number(alloc.amount_minor || 0),
      restoredMinor: Number(alloc.restored_minor || 0),
    };
  }
  const payable = computeFoodOrderPayable({
    order,
    posTotals: {
      settledCents: paidCents,
      refundedCents,
      pendingCents: Number(totals.pending_cents || 0),
      pendingRefundCents: Number(totals.pending_refund_cents || 0),
      grossRefundCents: Number(totals.gross_refund_cents || 0),
      cashRefundCents: Number(totals.cash_refund_cents ?? refundedCents),
      grossWalletSettledCents: Number(totals.gross_wallet_settled_cents || 0),
      compSettledCents: Number(totals.comp_settled_cents || 0),
    },
    bonusAllocations,
  });
  const priorStatus = order.payment_status || 'unpaid';
  // Coverage is cash net plus comp coverage (fix9): the gross
  // wallet row alone never proves the cash due was collected.
  const coverageCents = payable.posCashNetCents + payable.compSettledCents;
  const coversCashDue = payable.totalCents === 0
    ? true
    : payable.cashDueCents > 0
      ? coverageCents + payable.nonPosSettledCashCents >= payable.cashDueCents
        && (coverageCents > 0 || payable.nonPosSettledCashCents > 0)
      : coverageCents > 0;
  const grossRefundedCents = Math.max(
    payable.refundedCounterCents,
    grossRefundedFromPosRefunds({
      order,
      cashRefundCents: Number(totals.cash_refund_cents ?? refundedCents),
      grossRefundCents: Number(totals.gross_refund_cents || 0),
    }));
  let nextPaymentStatus;
  if (priorStatus === 'comped') {
    nextPaymentStatus = 'comped';
  } else if (coversCashDue && grossRefundedCents < payable.totalCents) {
    nextPaymentStatus = 'paid';
  } else if (payable.totalCents > 0 && grossRefundedCents >= payable.totalCents
    && (paidCents > 0 || refundedCents > 0 || ['paid', 'partially_refunded', 'refunded'].includes(priorStatus))) {
    nextPaymentStatus = 'refunded';
  } else if (paidCents > 0 && refundedCents >= paidCents && payable.nonPosSettledCashCents <= 0) {
    nextPaymentStatus = 'refunded';
  } else if (refundedCents > 0 || grossRefundedCents > 0) {
    nextPaymentStatus = ['paid', 'partially_refunded'].includes(priorStatus) || paidCents > 0
      ? 'partially_refunded'
      : priorStatus;
  } else if (['paid', 'refunded', 'partially_refunded'].includes(priorStatus)) {
    // No POS refund evidence: a settled order stays settled even
    // when this ledger has no rows for it (online Credit, hosted
    // session, comp). This is the read-mutates downgrade H10 kills.
    nextPaymentStatus = priorStatus;
  } else if (Number(totals.pending_payments || 0) > 0 || netPaidCents > 0) {
    nextPaymentStatus = 'requires_payment';
  } else {
    nextPaymentStatus = priorStatus === 'failed' ? 'failed' : 'unpaid';
  }
  if (['cancelled', 'refunded'].includes(order.status)
    && nextPaymentStatus === 'paid' && priorStatus !== 'paid') {
    // Money captured against a cancelled order is a refund
    // reconciliation case, never a resurrection to paid.
    nextPaymentStatus = priorStatus;
  }
  const { rows: [updatedOrder] } = await client.query(
    // The $1::text cast is load-bearing: $1 is also a jsonb_build_object
    // value below, and Postgres otherwise deduces it as both varchar
    // (this assignment) and text, failing with 42P08 on a real database.
    `UPDATE food_orders
        SET payment_status = $1::text,
            pos_ticket_state = CASE
              WHEN $1 = 'refunded' THEN 'refunded'
              WHEN $1 = 'paid' AND pos_ticket_state IN ('open','held') THEN 'closed'
              WHEN $1 IN ('unpaid','requires_payment') AND pos_ticket_state = 'closed' THEN 'open'
              ELSE pos_ticket_state
            END,
            refunded_at = CASE WHEN $1 = 'refunded' THEN COALESCE(refunded_at, NOW()) ELSE refunded_at END,
            metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
              'posPaymentSummary',
              jsonb_build_object(
                'paidCents', $3::int,
                'refundedCents', $4::int,
                'netPaidCents', $5::int,
                'pendingPayments', $6::int,
                'availableCents', $7::int,
                'cashDueCents', $8::int,
                -- Fix10 C: cash-basis refund availability so the
                -- merchant surface can offer the refund exit on a
                -- cancelled or partially paid ticket exactly when
                -- settled cash remains, never for comp coverage.
                'refundAvailableCents', $9::int,
                'paymentStatus', $1,
                'updatedAt', NOW()
              )
            ),
            updated_at = NOW()
      WHERE id = $2
      RETURNING *`,
    [
      nextPaymentStatus,
      orderId,
      paidCents,
      refundedCents,
      netPaidCents,
      Number(totals.pending_payments || 0),
      payable.availableCents,
      payable.cashDueCents,
      payable.refundAvailableCents,
    ]
  );
  if (nextPaymentStatus === 'paid') {
    // The order was just marked paid, but a delivery runner task created
    // earlier may still flag cash_collection_required (frozen at task
    // creation). Clear it so the runner is not asked to collect cash the
    // customer already paid.
    await client.query(
      `UPDATE restaurant_runner_tasks
          SET cash_collection_required = FALSE,
              updated_at = NOW()
        WHERE food_order_id = $1
          AND task_type = 'Delivery'
          AND status <> 'Completed'
          AND cash_collection_required = TRUE`,
      [orderId]
    );
  }
  // F-04: fire-on-pay. The POS order was created with an unfired kitchen
  // ticket (kitchen_ticket_fired_at NULL, metadata.kitchenFireMode =
  // 'on_pay'); the first recorded/captured non-refund payment fires it
  // exactly once. Refund-only flows (paidCents = 0) never fire.
  let kitchenTicket = null;
  try {
    const fireMeta = order.metadata && typeof order.metadata === 'object' ? order.metadata : {};
    if (!totals.late_cash_correction && updatedOrder
      && !updatedOrder.kitchen_ticket_fired_at
      && fireMeta.kitchenFireMode === 'on_pay'
      && paidCents > 0) {
      const { fireKitchenTicketForOrder } = require('./restaurantKitchenFireService');
      const fired = await fireKitchenTicketForOrder(client, {
        orderId,
        restaurantId: updatedOrder.restaurant_id,
        createdBy: null,
      });
      const { rows: [refreshed] } = await client.query(
        'SELECT * FROM food_orders WHERE id = $1',
        [orderId]
      );
      kitchenTicket = { fired: fired.fired, jobs: fired.jobs, order: refreshed || updatedOrder };
    }
  } catch (fireErr) {
    // A kitchen-fire failure must never fail the payment itself; the
    // ticket stays unfired (kitchen_ticket_fired_at NULL) and the next
    // payment attempt retries the fire.
    const logger = require('../utils/logger');
    logger.warn('fire-on-pay kitchen ticket failed; will retry on next payment', {
      orderId,
      err: fireErr && fireErr.message,
    });
  }
  if (updatedOrder?.customer_id && order.payment_status !== nextPaymentStatus) {
    const { emitDomainEvent, foodEventProps } = require('../growth/emit');
    if (nextPaymentStatus === 'paid') {
      await emitDomainEvent(client, 'food.order_paid', foodEventProps(updatedOrder), { userId: updatedOrder.customer_id });
    } else if (nextPaymentStatus === 'refunded') {
      await emitDomainEvent(client, 'food.order_refunded', foodEventProps(updatedOrder), { userId: updatedOrder.customer_id });
    }
  }
  return {
    order: kitchenTicket?.order || updatedOrder,
    totals: { ...totals, net_paid_cents: netPaidCents },
    payable,
    ...(kitchenTicket ? { kitchenTicketFired: kitchenTicket.fired, kitchenTicketJobs: kitchenTicket.jobs } : {}),
  };
}

async function recordWalletCreditPaymentForOrder(client, {
  restaurantId,
  orderId,
  amountCents,
  currencyCode = 'USD',
  walletAccountId = null,
  walletLedgerEntryId = null,
  walletBalanceAfterCents = null,
  idempotencyKey,
  shiftId = null,
  createdByUserId = null,
  metadata = {},
}) {
  const normalizedAmount = Math.round(Number(amountCents || 0));
  if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
    return { payment: null, order: null, totals: null, skipped: true };
  }
  const normalizedIdempotencyKey = normalizeString(idempotencyKey, 200)
    || `wallet-credit:${restaurantId}:${orderId}`;
  const paymentMetadata = {
    source: 'food_wallet',
    currencyCode,
    walletAccountId: walletAccountId ? String(walletAccountId) : null,
    walletLedgerEntryId: walletLedgerEntryId ? String(walletLedgerEntryId) : null,
    walletBalanceAfterCents: walletBalanceAfterCents === null || walletBalanceAfterCents === undefined
      ? null
      : Number(walletBalanceAfterCents),
    ...metadata,
    // Fix9: online rows record the gross total, POS tender rows
    // record cash collected. Stamp the basis so payable math never
    // has to guess which money the row represents.
    amountBasis: metadata.amountBasis === 'cash'
      || metadata.source === 'pos_restaurant_credit' ? 'cash' : 'gross',
  };
  const { payment } = await insertOrReplayWalletPosPayment(client, {
    restaurantId,
    orderId,
    shiftId,
    paymentType: 'wallet_credit',
    amountCents: normalizedAmount,
    idempotencyKey: normalizedIdempotencyKey,
    reference: walletLedgerEntryId ? `wallet-ledger:${walletLedgerEntryId}` : `food-order:${orderId}`,
    note: 'Paid with restaurant credit',
    metadata: paymentMetadata,
    createdByUserId,
    replayArgs: {
      orderId,
      amountCents: normalizedAmount,
      paymentType: 'wallet_credit',
      provider: 'food_wallet',
      shiftId,
      currencyCode,
      walletAccountId,
      walletLedgerEntryId,
      metadata: paymentMetadata,
    },
  });
  const reconciliation = await reconcilePosOrderPayment(client, orderId);
  return { payment: payment || null, ...reconciliation, skipped: false };
}

async function recordWalletCreditRefundForOrder(client, {
  restaurantId,
  orderId,
  amountCents,
  currencyCode = 'USD',
  walletAccountId = null,
  walletRefundLedgerEntryId = null,
  walletOriginalLedgerEntryId = null,
  walletBalanceAfterCents = null,
  idempotencyKey,
  createdByUserId = null,
  metadata = {},
}) {
  const normalizedAmount = Math.round(Number(amountCents || 0));
  if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
    return { payment: null, order: null, totals: null, skipped: true };
  }
  const normalizedIdempotencyKey = normalizeString(idempotencyKey, 200)
    || `wallet-credit-refund:${restaurantId}:${orderId}`;
  const paymentMetadata = {
    source: 'food_wallet',
    currencyCode,
    walletAccountId: walletAccountId ? String(walletAccountId) : null,
    walletRefundLedgerEntryId: walletRefundLedgerEntryId ? String(walletRefundLedgerEntryId) : null,
    walletOriginalLedgerEntryId: walletOriginalLedgerEntryId ? String(walletOriginalLedgerEntryId) : null,
    walletBalanceAfterCents: walletBalanceAfterCents === null || walletBalanceAfterCents === undefined
      ? null
      : Number(walletBalanceAfterCents),
    ...metadata,
    // Fix9: every wallet refund executor credits the cash share;
    // the bonus share returns as bonus, never as wallet cash.
    amountBasis: metadata.amountBasis === 'gross' ? 'gross' : 'cash',
  };
  const { payment } = await insertOrReplayWalletPosPayment(client, {
    restaurantId,
    orderId,
    paymentType: 'refund',
    amountCents: normalizedAmount,
    idempotencyKey: normalizedIdempotencyKey,
    reference: walletRefundLedgerEntryId ? `wallet-refund-ledger:${walletRefundLedgerEntryId}` : `food-order-refund:${orderId}`,
    note: 'Refunded to restaurant credit',
    metadata: paymentMetadata,
    createdByUserId,
    replayArgs: {
      orderId,
      amountCents: normalizedAmount,
      paymentType: 'refund',
      provider: 'food_wallet',
      currencyCode,
      walletAccountId,
      walletRefundLedgerEntryId,
      walletOriginalLedgerEntryId,
      metadata: paymentMetadata,
    },
  });
  const reconciliation = await reconcilePosOrderPayment(client, orderId);
  return { payment: payment || null, ...reconciliation, skipped: false };
}

// ---------------------------------------------------------------------------
// Admin wallet/Credit refund allocation (fix11 A). Quality and
// long-term stability over speed; money fails closed.
//
// Fix10 recorded the admin refund as a POS refund row, but never
// allocated it against the original tender rows: refunded_amount_cents
// on the wallet_credit / oxsteed_credit tenders stayed at zero, so
// the POS allocation cap still saw the full tender as refundable. On
// a mixed tender (wallet 50 + cash 50) an admin wallet refund of 50
// followed by a POS refund of 50 re-credited the wallet instead of
// handing back the cash leg. The plan locks the original tenders
// FIFO and is computed BEFORE the provider refund moves, so an
// allocation failure refuses the whole admin refund with no money
// moved; the record step then writes one refund row per tender
// portion (deterministic idempotency suffixes), stamps
// originalPaymentId, and increments refunded_amount_cents, mirroring
// refundPosWalletCreditPayment / refundPosOxsteedCreditPayment.
//
// Orders with no settled POS tender of this provider (online
// OxSteed Credit, whose purchase never wrote a POS row) keep the
// single unallocated refund row. When tenders exist but their cash
// refundable balance cannot cover the admin cash amount, the refund
// fails closed: recording an unallocated remainder would leave the
// POS cap able to credit that cash a second time, and every
// legitimate shape (online gross wallet row at its cash cap, mixed
// tender, remainder after a POS partial) is coverable by
// construction. The operator can still exit through the POS refund,
// which allocates against the same tenders.
// ---------------------------------------------------------------------------

const ADMIN_POS_TENDER_KINDS = {
  wallet: { paymentType: 'wallet_credit', provider: 'food_wallet' },
  oxsteed_credit: { paymentType: 'oxsteed_credit', provider: 'oxsteed_credit' },
};

// Cash refundable balance of one original tender. Gross-basis wallet
// rows (the online row records the gross total while the wallet
// debit carried only the cash remainder) cap at their cash share,
// exactly like refundPosWalletCreditPayment; every other tender row
// is cash actually collected.
function adminTenderCashRefundableCents(order, tender, kind) {
  const rowAmountCents = Math.max(0, Number(tender.amount_cents || 0));
  const alreadyRefundedCents = Math.max(0, Number(tender.refunded_amount_cents || 0));
  const meta = tender.metadata && typeof tender.metadata === 'object' ? tender.metadata : {};
  const grossBasis = kind === 'wallet'
    && meta.amountBasis !== 'cash'
    && meta.source !== 'pos_restaurant_credit';
  if (!grossBasis) return Math.max(0, rowAmountCents - alreadyRefundedCents);
  const totalCents = nonNegInt(order?.total_cents);
  const bonusPaidMinor = Math.min(totalCents, nonNegInt(order?.bonus_paid_minor));
  const originalCashDueCents = Math.max(0, totalCents - bonusPaidMinor);
  // Fix12 C audit: this cap stays round, unlike the refund-share
  // floors above. It caps one tender row (the gross online row is
  // the whole total, exact) and refundPosWalletCreditPayment uses
  // the identical round cap; flooring here alone would strand a
  // cent the POS executor would still refund.
  const cashCapCents = totalCents > 0
    ? Math.round((rowAmountCents * originalCashDueCents) / totalCents)
    : 0;
  return Math.max(0, Math.min(
    rowAmountCents - alreadyRefundedCents,
    cashCapCents - alreadyRefundedCents));
}

async function planAdminPosRefundAllocation(client, { order, kind, amountCents, allowLegScope = false }) {
  const spec = ADMIN_POS_TENDER_KINDS[kind];
  if (!spec) {
    throw new AppError('Unknown admin refund tender kind', 409, 'admin_pos_refund_allocation_failed');
  }
  const { rows: tenders } = await client.query(
    `SELECT p.*
       FROM restaurant_pos_payments p
      WHERE p.restaurant_id = $1
        AND p.food_order_id = $2
        AND p.payment_type = $3
        AND p.provider = $4
        AND p.status IN ('recorded','captured')
      ORDER BY p.created_at ASC, p.id ASC
      FOR UPDATE`,
    [order.restaurant_id, order.id, spec.paymentType, spec.provider]
  );
  if (!tenders.length) return { portions: null, refundableCents: 0 };
  let remainingCents = amountCents;
  let refundableCents = 0;
  const portions = [];
  for (const original of tenders) {
    const cashRefundableCents = adminTenderCashRefundableCents(order, original, kind);
    refundableCents += cashRefundableCents;
    if (remainingCents <= 0 || cashRefundableCents <= 0) continue;
    const portionCents = Math.min(remainingCents, cashRefundableCents);
    portions.push({ original, portionCents });
    remainingCents -= portionCents;
  }
  if (remainingCents > 0) {
    // Fix12 C: agent/kitchen/customer-cancel refunds state the
    // whole remainder, but beside a mixed tender only this kind's
    // leg may exit through this provider; the other leg exits
    // sequentially at the POS. Leg-scope plans the refundable
    // balance of this kind instead of refusing (admin keeps the
    // fail-closed refusal: its amount is operator-chosen).
    if (allowLegScope && refundableCents > 0 && portions.length) {
      return {
        portions, refundableCents, legScoped: true,
        requestedAmountCents: amountCents,
      };
    }
    throw new AppError(
      'Admin refund exceeds the refundable balance of the original POS tender; refund through the POS instead',
      409,
      'admin_pos_refund_allocation_failed',
      { amountCents, refundableCents });
  }
  return { portions, refundableCents, legScoped: false };
}

// Verified OxSteed Credit POS refund insert (fix11 A). The admin
// path previously used INSERT ... ON CONFLICT DO NOTHING and never
// looked at the row: a planted or conflicting idempotency key
// suppressed the refund row, the order was still marked refunded,
// and POS refund availability later credited the same cash again.
// Mirror insertOrReplayWalletPosPayment: insert, or load the
// existing row under lock and verify it is this refund, failing
// closed 409 on any mismatch.
async function insertOrReplayOxsteedCreditPosRefund(client, {
  restaurantId,
  orderId,
  amountCents,
  creditTransactionId = null,
  idempotencyKey,
  createdByUserId = null,
  locationId = null,
  metadata = {},
}) {
  const refundMetadata = {
    source: 'oxsteed_credit',
    amountBasis: 'cash',
    ...metadata,
    creditTransactionId: creditTransactionId ? String(creditTransactionId) : null,
  };
  const { rows: insertedRows } = await client.query(
    `INSERT INTO restaurant_pos_payments
       (restaurant_id, food_order_id, payment_type, amount_cents, status,
        provider, reference, note, metadata, idempotency_key, created_by, location_id)
     VALUES ($1,$2,'refund',$3,'refunded','oxsteed_credit',$4,$5,$6::jsonb,$7,$8,$9)
     ON CONFLICT (restaurant_id, idempotency_key) WHERE idempotency_key IS NOT NULL
     DO NOTHING
     RETURNING *`,
    [
      restaurantId,
      orderId,
      amountCents,
      creditTransactionId ? `credit-refund:${creditTransactionId}` : `food-order:${orderId}`,
      'Admin refund to OxSteed Credit',
      JSON.stringify(refundMetadata),
      idempotencyKey,
      createdByUserId,
      locationId,
    ]
  );
  if (insertedRows[0]) return { payment: insertedRows[0], replayed: false };

  const { rows: existingRows } = await client.query(
    `SELECT *
       FROM restaurant_pos_payments
      WHERE restaurant_id = $1
        AND idempotency_key = $2
      FOR UPDATE`,
    [restaurantId, idempotencyKey]
  );
  const existing = existingRows[0];
  if (!existing) {
    throw new AppError('POS payment replay could not be resolved', 409, 'pos_payment_replay_unavailable');
  }
  const existingMetadata = existing.metadata && typeof existing.metadata === 'object'
    ? existing.metadata
    : {};
  const mismatches = {};
  const expectedFields = [
    ['restaurantId', Number(existing.restaurant_id), Number(restaurantId)],
    ['foodOrderId', Number(existing.food_order_id), Number(orderId)],
    ['amountCents', Number(existing.amount_cents || 0), Number(amountCents || 0)],
    ['paymentType', existing.payment_type, 'refund'],
    ['provider', existing.provider, 'oxsteed_credit'],
    ['status', existing.status, 'refunded'],
  ];
  for (const [field, existingValue, requestedValue] of expectedFields) {
    if (existingValue !== requestedValue) {
      mismatches[field] = { existing: existingValue, requested: requestedValue };
    }
  }
  for (const field of ['creditTransactionId', 'originalPaymentId', 'currencyCode']) {
    const requested = refundMetadata[field];
    if (requested === null || requested === undefined || requested === '') continue;
    const existingValue = existingMetadata[field] === null || existingMetadata[field] === undefined
      ? null
      : String(existingMetadata[field]);
    if (existingValue !== String(requested)) {
      mismatches[field] = { existing: existingValue, requested: String(requested) };
    }
  }
  if (Object.keys(mismatches).length) {
    throw new AppError(
      'POS payment idempotency conflict',
      409,
      'pos_payment_idempotency_conflict',
      { paymentId: existing.id ? String(existing.id) : null, mismatches });
  }
  return { payment: existing, replayed: true };
}

// ---------------------------------------------------------------------------
// Per-portion provider execution (fix12 A). Quality and long-term
// stability over speed; money fails closed.
//
// Fix11 planned the admin refund FIFO across the original tenders
// but still executed the provider leg as one lump against the
// latest wallet debit / Credit purchase: a refund larger than the
// latest tender 409ed, a smaller one marked tender 1 refunded while
// refunding purchase 2 (stranding tender 2 at the POS), every
// portion row carried the same lump provider identity, and a wallet
// tender paid by someone other than order.customer_id credited the
// wrong person. The admin amount is one provider leg exiting
// sequentially, exactly like a POS refund, so provider execution is
// per portion against each original tender. This executor is the
// shared core of the POS refund executors
// (refundPosWalletCreditPayment / refundPosOxsteedCreditPayment,
// which keep their allocation, row recording, and receipt audit)
// and the admin refund, parameterized by actor, source, and
// idempotency-key shape so POS keys and metadata are unchanged.
//
// Every portion is pre-validated before any provider call: a wallet
// portion whose tendering customer cannot be resolved (tender
// metadata customerId, then the order customer for legacy online
// rows) or a Credit portion with no original purchase transaction
// fails closed 409 with zero money moved, never a half-executed
// split the caller then has to unwind.
// ---------------------------------------------------------------------------

function tenderMetadata(original) {
  return original?.metadata && typeof original.metadata === 'object'
    ? original.metadata
    : {};
}

async function executeTenderRefundPortions(client, {
  kind,
  order,
  restaurantId,
  orderId,
  currencyCode,
  portions,
  expectedAmountCents = null,
  baseIdempotencyKey,
  actorType,
  creditActorType = actorType,
  source,
  creditSource = source,
  description = null,
  createdByUserId = null,
  reason = null,
  requestIp = null,
  shiftId = undefined,
  paymentContract = null,
  requestMetadata = {},
  extraMetadata = {},
  walletIdempotencyKey = null,
  creditIdempotencyKey = null,
}) {
  if (!ADMIN_POS_TENDER_KINDS[kind]) {
    throw new AppError('Unknown tender refund kind', 409, 'admin_pos_refund_allocation_failed');
  }
  if (!Array.isArray(portions) || !portions.length) {
    throw new AppError('Tender refund has no portions to execute', 409, 'admin_pos_refund_allocation_failed');
  }
  if (expectedAmountCents !== null
    && portions.reduce((sum, portion) => sum + Number(portion.portionCents || 0), 0)
      !== expectedAmountCents) {
    throw new AppError(
      'Tender refund portions do not sum to the refund amount',
      409,
      'admin_pos_refund_allocation_failed');
  }
  if (new Set(portions.map((portion) => String(portion.original?.id))).size !== portions.length) {
    throw new AppError(
      'Tender refund portions repeat an original tender',
      409,
      'admin_pos_refund_allocation_failed');
  }
  // Pre-validate every portion before the first provider call.
  const prepared = portions.map(({ original, portionCents }) => {
    if (!original || original.id === undefined || original.id === null
      || !Number.isSafeInteger(portionCents) || portionCents <= 0) {
      throw new AppError('Tender refund portion is malformed', 409, 'admin_pos_refund_allocation_failed');
    }
    const meta = tenderMetadata(original);
    if (kind === 'wallet') {
      // Counter rows carry the tendering customer and win; online
      // rows predate the stamp and the order customer is the payer.
      const customerId = normalizeString(original.wallet_customer_id || meta.customerId, 80)
        || normalizeString(order?.customer_id, 80);
      if (!customerId) {
        throw new AppError(
          'Original restaurant-credit payment is missing wallet customer metadata',
          409,
          'wallet_payment_metadata_missing'
        );
      }
      return { original, portionCents, customerId, meta };
    }
    const purchaseTransactionId = normalizeString(
      original.credit_transaction_id || meta.creditTransactionId, 160);
    if (!purchaseTransactionId) {
      throw new AppError(
        'Original OxSteed Credit payment is missing its ledger transaction',
        409,
        'credit_pos_payment_metadata_missing'
      );
    }
    return { original, portionCents, purchaseTransactionId, meta };
  });

  // Lazy requires: this ledger module is loaded by light surfaces
  // that must not pull the wallet/Credit service graphs (and their
  // cycles) in at import time.
  const results = [];
  for (const portion of prepared) {
    const { original, portionCents } = portion;
    if (kind === 'wallet') {
      const { refundFoodWallet } = require('./foodWalletService');
      const originalWalletLedgerEntryId = normalizeString(
        original.wallet_ledger_entry_id || portion.meta.walletLedgerEntryId, 120);
      const originalPaymentSessionId = normalizeString(
        original.payment_session_id || portion.meta.paymentSessionId, 120);
      const walletRefund = await refundFoodWallet(client, {
        restaurantId,
        customerId: portion.customerId,
        currencyCode,
        amountCents: portionCents,
        description,
        referenceType: 'food_order_refund',
        referenceId: `${orderId}:${baseIdempotencyKey}:${original.id}`,
        idempotencyKey: walletIdempotencyKey
          ? walletIdempotencyKey(original)
          : `wallet:${baseIdempotencyKey}:${original.id}`,
        createdByUserId,
        correlationId: baseIdempotencyKey,
        actorType,
        metadata: {
          ...requestMetadata,
          source,
          originalPosPaymentId: String(original.id),
          originalWalletLedgerEntryId,
          originalPaymentSessionId,
          orderId: String(orderId),
          ...(shiftId !== undefined ? { shiftId } : {}),
          reason: normalizeString(reason, 1000),
          ...(paymentContract
            ? { paymentContract: { ...paymentContract, source } }
            : {}),
          ...extraMetadata,
        },
      });
      results.push({
        original,
        portionCents,
        customerId: portion.customerId,
        walletRefund,
        refundId: walletRefund.entry?.id != null ? String(walletRefund.entry.id) : null,
        providerResult: {
          accountId: walletRefund.account?.id
            || normalizeString(original.wallet_account_id || portion.meta.walletAccountId, 120),
          refundLedgerEntryId: walletRefund.entry?.id || null,
          originalLedgerEntryId: originalWalletLedgerEntryId,
          balanceAfterCents: walletRefund.entry?.balance_after_cents ?? null,
          refundId: walletRefund.entry?.id != null ? String(walletRefund.entry.id) : null,
          customerId: portion.customerId,
        },
      });
    } else {
      const { refundCreditInTransaction } = require('./oxsteedCreditService');
      const creditRefund = await refundCreditInTransaction(client, {
        purchaseTransactionId: portion.purchaseTransactionId,
        amountCents: portionCents,
        idempotencyKey: creditIdempotencyKey
          ? creditIdempotencyKey(original)
          : `pos-credit-refund:${baseIdempotencyKey}:${original.id}`,
        actorUserId: createdByUserId,
        actorType: creditActorType,
        reason,
        correlationId: baseIdempotencyKey,
        requestIp: requestIp || null,
        metadata: {
          source: creditSource,
          restaurantId,
          orderId: String(orderId),
          ...(shiftId !== undefined ? { shiftId } : {}),
          originalPaymentId: String(original.id),
          ...(paymentContract
            ? { paymentContract: { ...paymentContract, source: creditSource } }
            : {}),
          ...extraMetadata,
        },
      });
      const refundId = creditRefund?.transaction?.id != null
        ? String(creditRefund.transaction.id)
        : null;
      results.push({
        original,
        portionCents,
        purchaseTransactionId: portion.purchaseTransactionId,
        creditRefund,
        refundId,
        providerResult: {
          creditTransactionId: refundId,
          refundId,
          purchaseTransactionId: portion.purchaseTransactionId,
        },
      });
    }
  }
  return {
    portions: results,
    providerResults: new Map(results.map((r) => [String(r.original.id), r.providerResult])),
  };
}

// Record the admin refund rows for a plan from
// planAdminPosRefundAllocation (portions null means no POS tender:
// one unallocated row, the online Credit shape). Wallet rows go
// through recordWalletCreditRefundForOrder, which already verifies
// idempotent replays; Credit rows through the verified insert above.
// Fix12 A: providerResults carries the per-portion provider outcome
// keyed by original tender id (from executeTenderRefundPortions), so
// each refund row is stamped with its own portion's ledger entry /
// Credit transaction instead of one lump identity; the legacy
// wallet / creditTransactionId params remain the no-tender fallback.
async function recordAdminPosRefund(client, {
  order,
  kind,
  amountCents,
  plan,
  idempotencyKey,
  createdByUserId = null,
  metadata = {},
  wallet = {},
  creditTransactionId = null,
  providerResults = null,
  portionKeySuffix = 'always',
}) {
  const portions = plan?.portions?.length
    ? plan.portions
    : [{ original: null, portionCents: amountCents }];
  const portionSumCents = portions.reduce((sum, p) => sum + Number(p.portionCents || 0), 0);
  if (portionSumCents !== amountCents
    || portions.some((p) => !Number.isSafeInteger(p.portionCents) || p.portionCents <= 0)) {
    throw new AppError(
      'Admin refund portions do not sum to the refund amount',
      409,
      'admin_pos_refund_allocation_failed',
      { amountCents, portionSumCents });
  }
  const providerResultFor = (original) => {
    if (!original || !providerResults) return null;
    return providerResults instanceof Map
      ? providerResults.get(String(original.id)) || null
      : providerResults[String(original.id)] || null;
  };
  const payments = [];
  for (const { original, portionCents } of portions) {
    // Unconditional suffix when an original tender exists (fix12 A):
    // a single-portion row keyed bare collided with the no-tender
    // shape and with a later split of the same leg. Fix12 C paths
    // (agent/kitchen/customer) keep their historical bare key for a
    // single portion so the three paths dedupe on one row, and
    // suffix only when the leg splits across tenders.
    const portionKey = original
      && (portionKeySuffix === 'always' || portions.length > 1)
      ? `${idempotencyKey}:${original.id}`
      : idempotencyKey;
    const portionMetadata = {
      ...metadata,
      ...(original ? { originalPaymentId: String(original.id) } : {}),
    };
    const providerResult = providerResultFor(original);
    let payment = null;
    if (kind === 'wallet') {
      const recorded = await recordWalletCreditRefundForOrder(client, {
        restaurantId: order.restaurant_id,
        orderId: order.id,
        amountCents: portionCents,
        currencyCode: order.currency_code || 'USD',
        walletAccountId: providerResult
          ? providerResult.accountId || null
          : wallet.accountId || null,
        walletRefundLedgerEntryId: providerResult
          ? providerResult.refundLedgerEntryId || null
          : wallet.refundLedgerEntryId || null,
        walletOriginalLedgerEntryId: providerResult
          ? providerResult.originalLedgerEntryId || null
          : wallet.originalLedgerEntryId || null,
        walletBalanceAfterCents: providerResult
          ? providerResult.balanceAfterCents ?? null
          : wallet.balanceAfterCents ?? null,
        idempotencyKey: portionKey,
        createdByUserId,
        metadata: portionMetadata,
      });
      payment = recorded.payment;
    } else {
      const recorded = await insertOrReplayOxsteedCreditPosRefund(client, {
        restaurantId: order.restaurant_id,
        orderId: order.id,
        amountCents: portionCents,
        creditTransactionId: providerResult
          ? providerResult.creditTransactionId || null
          : creditTransactionId,
        idempotencyKey: portionKey,
        createdByUserId,
        locationId: order.location_id ?? null,
        metadata: {
          ...portionMetadata,
          currencyCode: order.currency_code || 'USD',
        },
      });
      payment = recorded.payment;
    }
    if (original) {
      await client.query(
        `UPDATE restaurant_pos_payments
            SET refunded_amount_cents = LEAST(amount_cents, COALESCE(refunded_amount_cents, 0) + $1),
                updated_at = NOW()
          WHERE id = $2`,
        [portionCents, original.id]
      );
    }
    payments.push(payment);
  }
  // Wallet recording reconciles per portion; the Credit insert does
  // not, so reconcile once here like the pre-fix10 admin path did.
  if (kind !== 'wallet') await reconcilePosOrderPayment(client, order.id);
  return { payments };
}

// ---------------------------------------------------------------------------
// Allocated wallet/Credit refund for agent, kitchen, and
// customer-cancel paths (fix12 C). Quality and long-term stability
// over speed; money fails closed.
//
// Those paths refunded the whole remainder as one lump against the
// latest debit / Credit purchase and recorded it unallocated (or,
// for Credit, not at all): refunded_amount_cents on the original
// tenders stayed zero, so the POS cap still saw the returned cash
// as refundable and a cancelled-ticket POS exit could credit it a
// second time. This helper plans the tender allocation first and
// executes per portion through the fix12 A executor, then records
// one refund row per portion. Beside a mixed tender the amount
// leg-scopes to this kind's refundable balance; the other leg
// exits sequentially at the POS, exactly like an admin leg.
//
// Unlike the admin path, a cancel must never strand on an
// allocation failure: when tenders cannot cover the leg (legacy
// rows, a tender already fully exited at the POS, missing tender
// metadata the executor pre-validates), the caller's historical
// lump leg runs instead, its result records as one unallocated
// row, and the fallback logs loudly for ops. Fix13: the lump leg
// is leg-scoped to this kind's refundable balance beside a mixed
// tender (the planned portions when executor pre-validation
// fails, zero when the leg already exited, the whole amount only
// for the no-tender online shape). Refunding the whole remainder
// through one provider leg beside cash stranded the cancel on
// the provider cap (Credit purchase / wallet debit smaller than
// the remainder) and mis-stamped the shared counter. The lump
// leg keeps its own provider caps (original debit / purchase),
// so the fallback cannot create money; it only preserves today's
// exit for this leg, the other leg exits sequentially at the POS.
// Fix14: when the plan found tenders but executor pre-validation
// refused them (missing tender metadata), the fallback result
// records ALLOCATED against the planned portions (FIFO, capped
// at the amount that actually exited) instead of one unallocated
// row: the unallocated row left refunded_amount_cents at zero,
// so the POS cap still saw the returned leg as refundable and a
// cancelled-ticket POS exit could credit it a second time. The
// lump provider identity stamps each portion row; the total is
// what the cap reads. A zero leg (already exited at the POS)
// reports legAlreadyExited so every caller aligns: proceed with
// the cancel/status, stamp zero additional gross, report zero
// moved now, never strand on a leg that already returned.
//
// Idempotency keys keep the historical shapes so the three paths
// dedupe: food-order:<id>:wallet-credit-refund for the wallet POS
// row, food-order:<id>:oxsteed-credit-refund for the Credit
// journal and its POS row. A leg split across tenders suffixes
// each portion with the original tender id. The wallet ledger key
// additionally carries the portion amount: the historical lump
// keys differed per path and a partial-then-remainder refund must
// not replay-mismatch against the first leg.
// ---------------------------------------------------------------------------

const ALLOCATED_REFUND_FALLBACK_CODES = new Set([
  'admin_pos_refund_allocation_failed',
  'wallet_payment_metadata_missing',
  'credit_pos_payment_metadata_missing',
]);

async function executeAllocatedTenderRefund(client, {
  order,
  kind,
  amountCents,
  grossAmountCents = null,
  currencyCode,
  baseIdempotencyKey,
  actorType,
  walletActorType = actorType,
  creditActorType = actorType,
  source,
  description = null,
  createdByUserId = null,
  reason = null,
  requestIp = null,
  metadata = {},
  extraMetadata = {},
  fallback,
}) {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new AppError('Allocated refund amount is invalid', 409,
      'admin_pos_refund_allocation_failed');
  }
  // Gross equivalent of the leg that actually exits, for the
  // shared refund counter: stamping the whole remainder beside a
  // leg-scoped exit makes the counter excess swallow the cash
  // leg's POS refund availability. Proportional to the cash leg;
  // exact when there is no bonus tender.
  const grossLegOf = (legCashCents) => {
    if (grossAmountCents == null) return null;
    if (legCashCents >= amountCents) return grossAmountCents;
    return Math.min(grossAmountCents,
      Math.round((grossAmountCents * legCashCents) / amountCents));
  };
  let plan = null;
  let fallbackReason = null;
  // Fix14: portions the plan found, retained for allocated
  // fallback recording when executor pre-validation refuses.
  let fallbackPlan = null;
  // Fix13 leg scope for the fallback lump leg (see header). The
  // no-tender online shape keeps the whole amount; a plan that
  // found tenders scopes to what this kind can still return.
  let fallbackLegCents = amountCents;
  try {
    plan = await planAdminPosRefundAllocation(client, {
      order, kind, amountCents, allowLegScope: true,
    });
  } catch (err) {
    if (!ALLOCATED_REFUND_FALLBACK_CODES.has(err?.code)) throw err;
    fallbackReason = err.code;
    const refundableCents = Number(err.fields?.refundableCents);
    if (Number.isSafeInteger(refundableCents) && refundableCents >= 0) {
      fallbackLegCents = Math.min(amountCents, refundableCents);
    }
  }
  if (plan?.portions?.length) {
    const legAmountCents = plan.portions
      .reduce((sum, portion) => sum + portion.portionCents, 0);
    const multiPortion = plan.portions.length > 1;
    let executed;
    try {
      executed = await executeTenderRefundPortions(client, {
        kind,
        order,
        restaurantId: order.restaurant_id,
        orderId: order.id,
        currencyCode,
        portions: plan.portions,
        expectedAmountCents: legAmountCents,
        baseIdempotencyKey,
        actorType: walletActorType,
        creditActorType,
        source,
        creditSource: source,
        description,
        createdByUserId,
        reason,
        requestIp,
        extraMetadata,
        walletIdempotencyKey: (original) => {
          const portionCents = plan.portions
            .find((portion) => String(portion.original.id) === String(original.id))
            ?.portionCents;
          return multiPortion
            ? `${baseIdempotencyKey}:${original.id}:${portionCents}`
            : `${baseIdempotencyKey}:${legAmountCents}`;
        },
        creditIdempotencyKey: (original) => (multiPortion
          ? `${baseIdempotencyKey}:${original.id}`
          : baseIdempotencyKey),
      });
    } catch (err) {
      // Pre-validation failures move no money, so the lump leg may
      // still run. Anything else may have moved a portion; the
      // caller's transaction rolls back and the error surfaces.
      if (!ALLOCATED_REFUND_FALLBACK_CODES.has(err?.code)) throw err;
      fallbackReason = err.code;
      fallbackLegCents = legAmountCents;
      fallbackPlan = plan;
      plan = null;
    }
    if (plan) {
      const recorded = await recordAdminPosRefund(client, {
        order,
        kind,
        amountCents: legAmountCents,
        plan,
        idempotencyKey: baseIdempotencyKey,
        createdByUserId,
        metadata,
        providerResults: executed.providerResults,
        portionKeySuffix: 'multi',
      });
      return {
        allocated: true,
        legScoped: Boolean(plan.legScoped),
        legAlreadyExited: false,
        refunded: true,
        amountCents: legAmountCents,
        grossLegCents: grossLegOf(legAmountCents),
        requestedAmountCents: amountCents,
        portions: executed.portions,
        payments: recorded.payments,
        payment: recorded.payments[0] || null,
        refundId: executed.portions[0]?.refundId || null,
        fallbackReason: null,
      };
    }
  } else if (plan && !plan.portions) {
    fallbackReason = fallbackReason || 'no_pos_tender';
  }
  // No tender, uncoverable tender, or unexecutable portions: run
  // the caller's historical lump leg, leg-scoped, and record its
  // result as one unallocated row under the same bare key. A
  // zero leg already exited at the POS: no provider call, no
  // row, refunded stays false (no money moved now) and
  // legAlreadyExited tells callers to proceed and stamp zero
  // instead of stranding; the cash leg exits at the POS.
  const fallbackResult = fallbackLegCents > 0
    ? await fallback(fallbackLegCents)
    : { refunded: false, reason: 'leg_already_exited', amountCents: 0 };
  const fallbackAmountCents = Math.max(0,
    Math.round(Number(fallbackResult?.amountCents || 0)));
  if (fallbackAmountCents > fallbackLegCents) {
    throw new AppError(
      'Allocated refund fallback exceeded the leg balance; refund through the POS instead',
      409,
      'admin_pos_refund_allocation_failed',
      { amountCents, fallbackLegCents, fallbackAmountCents });
  }
  let payments = [];
  // Fix14 allocated fallback recording (see header): allocate the
  // amount that actually exited FIFO across the planned portions
  // so refunded_amount_cents increments and the POS cap cannot
  // re-credit this leg. No plan (no tender / uncoverable) keeps
  // the single unallocated row.
  let recordedPortions = [];
  if (fallbackResult?.refunded !== false && fallbackAmountCents > 0) {
    if (fallbackPlan?.portions?.length) {
      let remainingCents = fallbackAmountCents;
      for (const portion of fallbackPlan.portions) {
        if (remainingCents <= 0) break;
        const portionCents = Math.min(remainingCents, portion.portionCents);
        if (portionCents > 0) {
          recordedPortions.push({ original: portion.original, portionCents });
          remainingCents -= portionCents;
        }
      }
      if (remainingCents > 0) recordedPortions = [];
    }
    const recorded = await recordAdminPosRefund(client, {
      order,
      kind,
      amountCents: fallbackAmountCents,
      plan: recordedPortions.length
        ? { portions: recordedPortions }
        : { portions: null },
      idempotencyKey: baseIdempotencyKey,
      createdByUserId,
      metadata: { ...metadata, allocationFallback: fallbackReason },
      wallet: fallbackResult.wallet || {},
      creditTransactionId: fallbackResult.creditTransactionId || null,
      portionKeySuffix: 'multi',
    });
    payments = recorded.payments;
  }
  if (fallbackReason && fallbackReason !== 'no_pos_tender') {
    logger.error('Allocated tender refund fell back to the lump leg', {
      orderId: order.id,
      restaurantId: order.restaurant_id,
      kind,
      amountCents,
      fallbackLegCents,
      fallbackAmountCents,
      fallbackReason,
      allocatedRecording: recordedPortions.length > 0,
      refunded: fallbackResult?.refunded !== false,
    });
  }
  return {
    allocated: recordedPortions.length > 0,
    legScoped: fallbackLegCents < amountCents,
    legAlreadyExited: fallbackLegCents === 0,
    refunded: fallbackResult?.refunded !== false,
    amountCents: fallbackAmountCents,
    grossLegCents: grossLegOf(fallbackAmountCents),
    requestedAmountCents: amountCents,
    portions: [],
    recordedPortions,
    payments,
    payment: payments[0] || null,
    refundId: fallbackResult?.refundId || null,
    fallbackReason,
    fallbackResult,
  };
}

// ---------------------------------------------------------------------------
// POS capture guards (fix12 C). Quality and long-term stability
// over speed; money fails closed.
//
// Gift-card generic refund: the generic (ledger-only) POS refund
// fell through beside a gift-card tender and recorded a cash row
// while the card balance was never restored. Mirror the
// processor-card guard: refuse while a gift-card tender is still
// unrefunded and route the operator to the gift-card refund
// endpoint (POST /restaurants/:id/gift-cards/refund, which needs
// the tender metadata giftCardId / giftCardLedgerId). A gift
// refund through that endpoint writes no POS row, so the guard
// nets gift-ledger refunds linked by originalLedgerId; once the
// card leg is restored, the remaining cash leg may exit here,
// capped by loadFoodOrderPayable subtracting the gift-ledger
// refunds from refund availability (fix13) so the restored leg
// cannot exit a second time in cash. Auto-recredit of gift
// tenders inside the generic refund stays parked (policy call).
// ---------------------------------------------------------------------------

async function assertNoUnrefundedGiftCardTender(client, { restaurantId, orderId }) {
  const { rows } = await client.query(
    `SELECT p.id, p.amount_cents,
            COALESCE(p.refunded_amount_cents, 0) AS refunded_amount_cents,
            p.metadata->>'giftCardId' AS gift_card_id,
            p.metadata->>'giftCardLedgerId' AS gift_card_ledger_id,
            COALESCE((
              SELECT SUM(ABS(l.delta_cents))
                FROM restaurant_gift_card_ledger l
               WHERE l.restaurant_id = p.restaurant_id
                 AND l.event_type = 'refund'
                 AND l.metadata->>'originalLedgerId'
                     = p.metadata->>'giftCardLedgerId'
            ), 0) AS gift_refunded_cents
       FROM restaurant_pos_payments p
      WHERE p.restaurant_id = $1
        AND p.food_order_id = $2
        AND p.payment_type = 'gift_card'
        AND p.status IN ('recorded','captured')
      ORDER BY p.created_at ASC, p.id ASC
      FOR UPDATE`,
    [restaurantId, orderId]
  );
  const unrefunded = rows
    .map((row) => ({
      paymentId: String(row.id),
      giftCardId: row.gift_card_id || null,
      giftCardLedgerId: row.gift_card_ledger_id || null,
      unrefundedCents: Math.max(0,
        Number(row.amount_cents || 0)
        - Number(row.refunded_amount_cents || 0)
        - Number(row.gift_refunded_cents || 0)),
    }))
    .filter((row) => row.unrefundedCents > 0);
  if (unrefunded.length) {
    throw new AppError(
      'This order has gift-card payments. Refund them through the gift-card refund endpoint, not the generic refund.',
      409,
      'gift_card_payment_requires_gift_card_refund',
      { giftCardTenders: unrefunded });
  }
  return unrefunded;
}

// Generic POS refund amount revalidation (fix14 gift race
// ordering). The POS handler caps the amount against payable
// loaded under the order lock, then runs the wallet/Credit
// executors and the processor/gift guards before inserting the
// cash refund row. A gift-card refund committing between the
// payable load and the gift guard made the guard pass while the
// amount still counted the gift leg, so the generic refund
// handed the restored leg back in cash a second time. The gift
// refund now serializes on the order and tender locks (see
// restaurantGiftCardService), and this revalidation is the
// second line: after the gift guard locks the tenders, reload
// payable and re-cap. A blank refund shrinks to what remains
// refundable; an explicit amount above it fails closed.
async function revalidateGenericPosRefundAmount(client, {
  order, restaurantId, orderId, amountCents, blankAmount = false,
}) {
  await assertNoUnrefundedGiftCardTender(client, { restaurantId, orderId });
  const payable = await loadFoodOrderPayable(client, order);
  const availableCents = payable.refundAvailableCents;
  if (amountCents <= availableCents) return { amountCents, payable };
  if (blankAmount && availableCents >= 1) {
    return { amountCents: availableCents, payable };
  }
  throw new AppError(
    availableCents < 1
      ? 'Nothing is left to refund on this order'
      : 'Refund exceeds the paid balance',
    409,
    'refund_exceeds_payment',
    { availableCents });
}

// Second same-kind POS tender capture (fix12 C, parked full
// multi-tender capture). The wallet ledger dedupes a second debit
// carrying the identical food_order/<orderId> reference on the
// same account: an equal-amount second tender replays the first
// debit while its tender row still records, an under-debit with a
// phantom refundable tender; a different amount replay-mismatches
// 409. OxSteed Credit migration 500 allows one posted purchase
// per food_order reference, so a second Credit tender collides at
// capture. Tender-scoped references would break every reader
// keyed on food_order/<orderId> (refund-by-reference, cashback
// earn/restore lookups, location reconciliation, customer
// activity order parsing), so until that shape is built, capture
// fails closed with a clear 409 and no tender row records. A
// wallet tender by a different customer is a different account
// and still captures; an idempotent replay of the first tender
// returns before these guards in the POS handler.
async function assertPosWalletTenderCaptureAllowed(client, {
  restaurantId, orderId, customerId,
}) {
  const { rows } = await client.query(
    `SELECT l.id
       FROM food_customer_wallet_ledger l
       JOIN food_customer_wallet_accounts a ON a.id = l.account_id
      WHERE a.restaurant_id = $1
        AND a.customer_id = $2
        AND l.entry_type = 'debit'
        AND l.reference_type = 'food_order'
        AND l.reference_id = $3
      LIMIT 1`,
    [restaurantId, customerId, String(orderId)]
  );
  if (rows.length) {
    throw new AppError(
      'This customer already paid part of this ticket with restaurant credit. Combine restaurant credit into one tender, or use a different tender type for the remainder.',
      409,
      'pos_wallet_second_tender_unsupported',
      { orderId: String(orderId) });
  }
}

async function assertPosCreditTenderCaptureAllowed(client, { orderId }) {
  const { rows } = await client.query(
    `SELECT id
       FROM oxsteed_credit_transactions
      WHERE transaction_type = 'purchase'
        AND status = 'posted'
        AND reference_type = 'food_order'
        AND reference_id = $1
      LIMIT 1`,
    [String(orderId)]
  );
  if (rows.length) {
    throw new AppError(
      'This ticket already has an OxSteed Credit payment. Combine OxSteed Credit into one tender, or use a different tender type for the remainder.',
      409,
      'pos_credit_second_tender_unsupported',
      { orderId: String(orderId) });
  }
}

// Settled POS tenders with a refundable balance (fix12 A Stripe
// guard). Comp rows are coverage, never cash; wallet rows use the
// cash-cap math so a gross-basis online row whose cash share is
// already returned does not block. Rows are locked so a concurrent
// POS/card exit cannot race the caller's provider leg.
async function loadSettledPosTendersWithRefundableBalance(client, order) {
  const { rows: tenders } = await client.query(
    `SELECT p.*
       FROM restaurant_pos_payments p
      WHERE p.restaurant_id = $1
        AND p.food_order_id = $2
        AND p.payment_type NOT IN ('refund', 'comp')
        AND p.status IN ('recorded', 'captured')
      ORDER BY p.created_at ASC, p.id ASC
      FOR UPDATE`,
    [order.restaurant_id, order.id]
  );
  return tenders.filter((tender) => {
    if (tender.payment_type === 'wallet_credit' && tender.provider === 'food_wallet') {
      return adminTenderCashRefundableCents(order, tender, 'wallet') > 0;
    }
    if (tender.payment_type === 'oxsteed_credit' && tender.provider === 'oxsteed_credit') {
      return adminTenderCashRefundableCents(order, tender, 'oxsteed_credit') > 0;
    }
    return Number(tender.amount_cents || 0)
      - Number(tender.refunded_amount_cents || 0) > 0;
  });
}

async function applyStripePaymentIntent(client, intent, providerAccountId = null) {
  if (!intent?.id) return null;
  const status = intent.status === 'succeeded'
    ? 'captured'
    : intent.status === 'canceled' || (intent.status === 'requires_payment_method' && intent.last_payment_error)
      ? 'failed'
      : 'pending';
  const { rows: [existingPayment] } = await client.query(
    `SELECT p.*, fo.currency_code AS order_currency
       FROM restaurant_pos_payments p
       JOIN food_orders fo ON fo.id = p.food_order_id
      WHERE p.provider = 'stripe_terminal'
        AND p.provider_payment_intent_id = $1
        AND p.payment_type = 'card'
      FOR UPDATE`,
    [intent.id]
  );
  if (!existingPayment) return null;
  // H9: amount_received is 0 until capture, so a requires_capture
  // authorization validates against the authorized amount; only a
  // succeeded intent validates against what was received.
  const providerAmount = intent.status === 'succeeded'
    ? Number(intent.amount_received ?? intent.amount)
    : Number(intent.amount_capturable ?? intent.amount);
  const providerCurrency = typeof intent.currency === 'string' ? intent.currency.toLowerCase() : '';
  const expectedCurrency = String(existingPayment.order_currency || '').toLowerCase();
  if (!Number.isSafeInteger(providerAmount)
      || providerAmount !== Number(existingPayment.amount_cents)
      || !providerCurrency
      || providerCurrency !== expectedCurrency
      || (existingPayment.provider_account_id && providerAccountId !== existingPayment.provider_account_id)) {
    throw new AppError('Stripe POS payment does not match the local payment record', 409, 'pos_payment_verification_failed');
  }
  const { rows: [payment] } = await client.query(
    `UPDATE restaurant_pos_payments
        SET status = CASE WHEN status = 'captured' THEN status ELSE $1 END,
            provider_charge_id = COALESCE($2, provider_charge_id),
            note = CASE WHEN $1 = 'failed' THEN COALESCE($3, note) ELSE note END,
            metadata = COALESCE(metadata, '{}'::jsonb) || $4::jsonb,
            updated_at = NOW()
      WHERE id = $5
      RETURNING *`,
    [
      status,
      typeof intent.latest_charge === 'string' ? intent.latest_charge : null,
      intent.last_payment_error?.message || intent.cancellation_reason || null,
      JSON.stringify({ stripeStatus: intent.status }),
      existingPayment.id,
    ]
  );
  if (!payment) return null;
  const reconciliation = await reconcilePosOrderPayment(client, payment.food_order_id);
  return { payment, ...reconciliation };
}

async function applyStripeRefund(client, refund, providerAccountId = null) {
  if (!refund?.id) return null;
  const refundPaymentId = Number.parseInt(refund.metadata?.pos_refund_payment_id, 10) || null;
  const status = refund.status === 'succeeded'
    ? 'refunded'
    : ['failed', 'canceled'].includes(refund.status)
      ? 'failed'
      : 'pending';
  const lookup = refundPaymentId
    ? {
      sql: `SELECT p.*, fo.currency_code AS order_currency
              FROM restaurant_pos_payments p
              JOIN food_orders fo ON fo.id = p.food_order_id
             WHERE p.payment_type = 'refund'
               AND p.provider = 'stripe_terminal'
               AND p.id = $1
             FOR UPDATE`,
      params: [refundPaymentId],
    }
    : {
      sql: `SELECT p.*, fo.currency_code AS order_currency
              FROM restaurant_pos_payments p
              JOIN food_orders fo ON fo.id = p.food_order_id
             WHERE p.payment_type = 'refund'
               AND p.provider = 'stripe_terminal'
               AND p.provider_refund_id = $1
             FOR UPDATE`,
      params: [refund.id],
    };
  let { rows: [existingRefund] } = await client.query(lookup.sql, lookup.params);
  if (!existingRefund) {
    // H8: a refund event without our metadata still matches the
    // pending local refund for the same intent and amount before
    // anyone inserts a second row beside it.
    const refundIntentId = typeof refund.payment_intent === 'string'
      ? refund.payment_intent
      : refund.payment_intent?.id || null;
    if (refundIntentId && Number.isSafeInteger(Number(refund.amount))) {
      const { rows: [pendingMatch] } = await client.query(
        `SELECT p.*, fo.currency_code AS order_currency
           FROM restaurant_pos_payments p
           JOIN food_orders fo ON fo.id = p.food_order_id
          WHERE p.payment_type = 'refund'
            AND p.provider = 'stripe_terminal'
            AND p.provider_payment_intent_id = $1
            AND p.amount_cents = $2
            AND p.status = 'pending'
            AND p.provider_refund_id IS NULL
          ORDER BY p.id
          LIMIT 1
          FOR UPDATE`,
        [refundIntentId, Number(refund.amount)]
      );
      existingRefund = pendingMatch || null;
    }
  }
  if (!existingRefund) return null;
  const originalPaymentId = Number(existingRefund.metadata?.originalPaymentId || refund.metadata?.pos_payment_id) || null;
  let originalPayment = null;
  if (originalPaymentId) {
    const { rows: [row] } = await client.query(
      `SELECT id, provider_payment_intent_id, provider_account_id
         FROM restaurant_pos_payments
        WHERE id = $1 AND payment_type = 'card'
        FOR UPDATE`,
      [originalPaymentId]
    );
    originalPayment = row || null;
  }
  const providerAmount = Number(refund.amount);
  const providerCurrency = typeof refund.currency === 'string' ? refund.currency.toLowerCase() : '';
  const expectedCurrency = String(existingRefund.order_currency || '').toLowerCase();
  const providerPaymentIntentId = typeof refund.payment_intent === 'string'
    ? refund.payment_intent
    : refund.payment_intent?.id || null;
  if (!Number.isSafeInteger(providerAmount)
      || providerAmount !== Number(existingRefund.amount_cents)
      || !providerCurrency
      || providerCurrency !== expectedCurrency
      || (originalPaymentId && !originalPayment)
      || (existingRefund.provider_payment_intent_id
        && providerPaymentIntentId !== existingRefund.provider_payment_intent_id)
      || (originalPayment && providerPaymentIntentId !== originalPayment.provider_payment_intent_id)
      || (originalPayment?.provider_account_id && providerAccountId !== originalPayment.provider_account_id)) {
    throw new AppError('Stripe POS refund does not match the local refund record', 409, 'pos_refund_verification_failed');
  }
  const { rows: [payment] } = await client.query(
    // Monotonic (H8): a refunded row never regresses to pending or
    // failed on an out-of-order event; the money already returned.
    `UPDATE restaurant_pos_payments
        SET status = CASE WHEN status = 'refunded' THEN status ELSE $1 END,
            provider_refund_id = COALESCE(provider_refund_id, $2),
            reference = COALESCE(reference, $2),
            metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb,
            updated_at = NOW()
      WHERE id = $4
      RETURNING *`,
    [status, refund.id, JSON.stringify({ stripeStatus: refund.status }), existingRefund.id]
  );
  if (!payment) return null;
  if (originalPaymentId) {
    await client.query(
      `UPDATE restaurant_pos_payments original
          SET refunded_amount_cents = LEAST(
                original.amount_cents,
                COALESCE((
                  SELECT SUM(r.amount_cents)
                    FROM restaurant_pos_payments r
                   WHERE r.payment_type = 'refund'
                     AND r.status = 'refunded'
                     AND r.metadata->>'originalPaymentId' = original.id::text
                ), 0)
              ),
              updated_at = NOW()
        WHERE original.id = $1`,
      [originalPaymentId]
    );
  }
  const reconciliation = await reconcilePosOrderPayment(client, payment.food_order_id);
  return { payment, ...reconciliation };
}

async function applyStripeChargeRefund(client, charge, providerAccountId = null) {
  const paymentIntentId = typeof charge?.payment_intent === 'string'
    ? charge.payment_intent
    : charge?.payment_intent?.id || null;
  if (!paymentIntentId || !Number.isFinite(Number(charge.amount_refunded))) return null;
  const { rows: [original] } = await client.query(
    `SELECT p.*, fo.currency_code AS order_currency
       FROM restaurant_pos_payments p
       JOIN food_orders fo ON fo.id = p.food_order_id
      WHERE p.provider = 'stripe_terminal'
        AND p.provider_payment_intent_id = $1
        AND p.payment_type = 'card'
      FOR UPDATE`,
    [paymentIntentId]
  );
  if (!original) return null;
  const refundedAmount = Number(charge.amount_refunded);
  const providerCurrency = typeof charge.currency === 'string' ? charge.currency.toLowerCase() : '';
  const expectedCurrency = String(original.order_currency || '').toLowerCase();
  if (!Number.isSafeInteger(refundedAmount)
      || refundedAmount < 0
      || refundedAmount > Number(original.amount_cents)
      || !providerCurrency
      || providerCurrency !== expectedCurrency
      || (original.provider_account_id && providerAccountId !== original.provider_account_id)) {
    throw new AppError('Stripe POS refund does not match the local payment record', 409, 'pos_refund_verification_failed');
  }
  const { rows: [totalsRow] } = await client.query(
    `SELECT COALESCE(SUM(amount_cents), 0)::int AS recorded_refund_cents
       FROM restaurant_pos_payments
      WHERE payment_type = 'refund'
        AND status = 'refunded'
        AND metadata->>'originalPaymentId' = $1::text`,
    [original.id]
  );
  const totals = totalsRow || {};
  let recordedRefundCents = Number(totals.recorded_refund_cents || 0);
  let pendingRefundCents = 0;
  // H8: charge.refunded can land before refund.updated. Match the
  // pending local refund rows first and promote them; inserting a
  // reconciled row beside a pending one double-counts the refund
  // when the pending row later settles. A pending row larger than
  // the remaining refunded total is left pending for its own event
  // (fail closed, no partial promotion invented here).
  if (recordedRefundCents < refundedAmount) {
    const { rows: pendingRefunds } = await client.query(
      `SELECT id, amount_cents, provider_refund_id
         FROM restaurant_pos_payments
        WHERE payment_type = 'refund'
          AND status = 'pending'
          AND metadata->>'originalPaymentId' = $1::text
        ORDER BY id
        FOR UPDATE`,
      [original.id]
    );
    const chargeRefunds = Array.isArray(charge.refunds?.data) ? charge.refunds.data : [];
    for (const pending of pendingRefunds) {
      const amount = Number(pending.amount_cents || 0);
      if (amount <= 0) continue;
      if (recordedRefundCents + amount > refundedAmount) {
        pendingRefundCents += amount;
        continue;
      }
      const providerRefund = chargeRefunds.find((entry) => Number(entry?.amount) === amount);
      await client.query(
        `UPDATE restaurant_pos_payments
            SET status = 'refunded',
                provider_refund_id = COALESCE(provider_refund_id, $2),
                reference = COALESCE(reference, $2),
                metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb,
                updated_at = NOW()
          WHERE id = $1 AND status = 'pending'`,
        [
          pending.id,
          providerRefund?.id || pending.provider_refund_id || null,
          JSON.stringify({ stripeStatus: 'succeeded', reconciledFromChargeRefund: true }),
        ]
      );
      recordedRefundCents += amount;
    }
  }
  // Only the share no pending local row can explain is inserted;
  // the rest waits for refund.updated instead of duplicating.
  const missingCents = Math.max(0, refundedAmount - recordedRefundCents - pendingRefundCents);
  if (missingCents > 0) {
    await client.query(
      `INSERT INTO restaurant_pos_payments
         (restaurant_id, food_order_id, shift_id, payment_type, amount_cents, status,
          provider, provider_payment_intent_id, provider_charge_id, idempotency_key,
          reference, note, metadata, location_id)
       VALUES ($1,$2,$3,'refund',$4,'refunded','stripe_terminal',$5,$6,$7,$6,
               'Refund reconciled from Stripe webhook',$8,$9)
       ON CONFLICT (restaurant_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
      [
        original.restaurant_id,
        original.food_order_id,
        original.shift_id,
        missingCents,
        paymentIntentId,
        charge.id,
        `stripe-charge-refund:${charge.id}:${refundedAmount}`,
        JSON.stringify({ originalPaymentId: original.id, reconciledFromWebhook: true }),
        original.location_id ?? null,
      ]
    );
  }
  await client.query(
    `UPDATE restaurant_pos_payments
        SET refunded_amount_cents = LEAST(amount_cents,
              GREATEST(COALESCE(refunded_amount_cents, 0), $1)),
            updated_at = NOW()
      WHERE id = $2`,
    [refundedAmount, original.id]
  );
  const reconciliation = await reconcilePosOrderPayment(client, original.food_order_id);
  return { payment: original, ...reconciliation };
}

module.exports = {
  reconcilePosOrderPayment,
  recordWalletCreditPaymentForOrder,
  recordWalletCreditRefundForOrder,
  applyStripePaymentIntent,
  applyStripeRefund,
  applyStripeChargeRefund,
  canonicalFoodPaymentMode,
  checkoutSessionOf,
  hasLiveCheckoutSession,
  computeFoodOrderPayable,
  loadFoodOrderPayable,
  assertPosCollectable,
  assertPosVoidable,
  assertSessionMintable,
  grossRefundedFromPosRefunds,
  loadPosRefundedGrossCents,
  planAdminPosRefundAllocation,
  executeTenderRefundPortions,
  loadSettledPosTendersWithRefundableBalance,
  recordAdminPosRefund,
  executeAllocatedTenderRefund,
  assertNoUnrefundedGiftCardTender,
  revalidateGenericPosRefundAmount,
  assertPosWalletTenderCaptureAllowed,
  assertPosCreditTenderCaptureAllowed,
  insertOrReplayOxsteedCreditPosRefund,
};
