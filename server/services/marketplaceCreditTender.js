'use strict';
// D-3166/D-3167/D-3168: main OxSteed Credit tender at marketplace
// checkout. Long-term system: the tender is a HOLD on the buyer's
// wallet from intent creation (seller is never credited before the
// card leg settles), captured atomically inside the paid transition,
// released on retire/cancel/expiry, and restored cumulatively
// (proportional to value returned) on refund/dispute. Legacy orders
// debited at intent (pre-hold) restore through the same cumulative
// ledger refund, so one restore path owns every terminal state.
// Single-seller carts only: a multi-seller split is never guessed.
// Money fails closed: quote eligibility proves the seller participant
// can actually accept the spend, never just a balance.
const { AppError } = require('../middleware/errorHandler');

function parseCreditRequest(body = {}) {
  const useCredit = body.useCredit === true || body.use_credit === true;
  const raw = body.creditAmountMinor ?? body.credit_amount_minor;
  let requestedMinor = null;
  if (raw !== undefined && raw !== null && raw !== '') {
    requestedMinor = Number(raw);
    if (!Number.isSafeInteger(requestedMinor) || requestedMinor < 0) {
      throw new AppError('creditAmountMinor must be a non-negative integer', 400, 'credit_amount_invalid');
    }
  }
  return { useCredit, requestedMinor };
}

function computeCreditTender({ availableMinor, totalMinor, requestedMinor = null, useCredit = false }) {
  if (!useCredit) return 0;
  const cap = Math.min(Math.max(0, Math.floor(availableMinor) || 0), Math.max(0, Math.floor(totalMinor) || 0));
  return requestedMinor == null ? cap : Math.min(cap, requestedMinor);
}

function singleSellerBusinessId(items) {
  const ids = [...new Set((items || []).map((i) => i.source_business_id).filter((v) => v != null))];
  return ids.length === 1 && (items || []).every((i) => i.source_business_id != null) ? ids[0] : null;
}

async function creditBalanceMinor(userId, currencyCode = 'USD') {
  const { rows } = await require('../db').query(
    `SELECT balance_cents, reserved_cents FROM oxsteed_credit_accounts
      WHERE account_type = 'customer_wallet' AND customer_id = $1 AND currency_code = $2
        AND status = 'active' LIMIT 1`, [userId, currencyCode]);
  if (!rows[0]) return 0;
  return Math.max(0, Number(rows[0].balance_cents || 0) - Number(rows[0].reserved_cents || 0));
}

// The quote must not promise what the spend will refuse: participant
// enrolled + active + Didit-fresh + products surface + live agreement
// in USD, and never the buyer's own business (self-purchase mints
// cashback/affiliate value from the buyer's own money).
async function sellerCreditEligibility({ userId, sellerBusinessId }) {
  if (!sellerBusinessId) return { eligible: false, reason: 'multi_seller' };
  const db = require('../db');
  try {
    const { rows } = await db.query(
      'SELECT user_id FROM businesses WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
      [sellerBusinessId]);
    if (!rows[0]) return { eligible: false, reason: 'seller_unknown' };
    if (userId && String(rows[0].user_id) === String(userId)) {
      return { eligible: false, reason: 'self_purchase' };
    }
    const {
      resolveParticipant, assertParticipantActive, assertSurfaceAllowed,
      effectiveParticipantCaps,
    } = require('./creditParticipantService');
    const resolved = await resolveParticipant(db, {
      type: 'product_seller', subjectId: String(sellerBusinessId),
    });
    assertParticipantActive(resolved);
    assertSurfaceAllowed(resolved.participant, 'products');
    if (!resolved.agreement) return { eligible: false, reason: 'no_agreement' };
    const allowedOrderTypes = resolved.agreement.allowed_order_types || [];
    if (allowedOrderTypes.length && !allowedOrderTypes.includes('products')) {
      return { eligible: false, reason: 'order_type_not_covered' };
    }
    const settlement = String(
      resolved.partner?.settlement_currency_code || 'USD').toUpperCase();
    if (settlement !== 'USD') return { eligible: false, reason: 'currency_mismatch' };
    const caps = effectiveParticipantCaps(resolved.participant, resolved.agreement);
    return { eligible: true, maxTicketCents: caps.maxTicketCents || null };
  } catch (_) {
    return { eligible: false, reason: 'participant_unavailable' };
  }
}

async function quoteCreditTender({ userId, items, totalMinor, body = {} }) {
  const { useCredit, requestedMinor } = parseCreditRequest(body);
  const sellerBusinessId = singleSellerBusinessId(items);
  const availableMinor = userId ? await creditBalanceMinor(userId).catch(() => 0) : 0;
  const seller = sellerBusinessId
    ? await sellerCreditEligibility({ userId, sellerBusinessId })
    : { eligible: false, reason: 'multi_seller' };
  const eligible = Boolean(sellerBusinessId) && availableMinor > 0 && seller.eligible;
  if (useCredit && !eligible) {
    throw new AppError('OxSteed Credit is not available for this order', 409, 'credit_tender_unavailable');
  }
  let creditMinor = computeCreditTender({ availableMinor, totalMinor, requestedMinor, useCredit });
  if (seller.maxTicketCents && creditMinor > seller.maxTicketCents) {
    creditMinor = seller.maxTicketCents;
  }
  return {
    availableMinor, sellerBusinessId, eligible, useCredit, requestedMinor,
    creditMinor, eligibilityReason: seller.reason || null,
  };
}

// Hold (never debit) at intent creation. Idempotent per order.
async function holdCreditTender({ userId, sellerBusinessId, amountMinor, orderId, isImpersonated = false }) {
  const { spendWithCredit } = require('./creditSpendAdapter');
  return spendWithCredit({
    participantRef: { type: 'product_seller', subjectId: String(sellerBusinessId) },
    customerId: String(userId), amountCents: amountMinor, currency: 'USD',
    surface: 'products', mode: 'hold', orderType: 'products',
    referenceType: 'marketplace_order', referenceId: String(orderId),
    idempotencyKey: `marketplace-credit:${orderId}`, isImpersonated,
    description: `Marketplace order ${orderId} OxSteed Credit tender`,
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });
}

// Back-compat name: callers that "spend" at intent now hold.
const spendCreditTender = holdCreditTender;

async function findOrderHold(client, orderId) {
  const { rows } = await client.query(
    `SELECT * FROM oxsteed_credit_holds
      WHERE reference_type = 'marketplace_order' AND reference_id = $1
      ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE`,
    [String(orderId)]);
  return rows[0] || null;
}

async function findOrderPurchase(client, orderId) {
  const { rows } = await client.query(
    `SELECT id, amount_cents FROM oxsteed_credit_transactions
      WHERE transaction_type = 'purchase' AND status = 'posted'
        AND reference_type = 'marketplace_order' AND reference_id = $1
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    [String(orderId)]);
  return rows[0] || null;
}

// Capture inside the paid transition's transaction. A legacy debit
// (purchase already posted, no hold) is already captured. Neither
// hold nor purchase while the order stamps credit_paid_minor is a
// money inconsistency: fail closed so the paid transition rolls back
// and reconcile retries instead of paying the seller nothing.
async function captureCreditTenderInTransaction(client, { orderId, amountMinor }) {
  if (!amountMinor || amountMinor <= 0) return null;
  const hold = await findOrderHold(client, orderId);
  if (hold && hold.status === 'active') {
    if (Number(hold.amount_cents) !== Number(amountMinor)) {
      throw new AppError('OxSteed Credit hold does not match this order', 409, 'credit_hold_mismatch');
    }
    const { finalizeCreditSpendInTransaction } = require('./creditSpendAdapter');
    const finalized = await finalizeCreditSpendInTransaction(client, {
      holdId: hold.id,
      customerId: hold.customer_id,
      finalAmountCents: amountMinor,
      currencyCode: 'USD',
      idempotencyKey: `marketplace-credit-capture:${orderId}`,
      actorType: 'system',
      referenceType: 'marketplace_order',
      referenceId: String(orderId),
      description: `Marketplace order ${orderId} OxSteed Credit tender`,
      orderType: 'products',
      reason: 'marketplace_order_paid',
    });
    if (finalized?.capture?.expired) {
      throw new AppError(
        'OxSteed Credit hold expired before capture; payment needs reconciliation',
        503, 'credit_hold_expired');
    }
    return finalized;
  }
  if (hold && hold.status === 'captured') return { replayed: true, holdId: hold.id };
  const purchase = await findOrderPurchase(client, orderId);
  if (purchase) return { replayed: true, purchaseId: purchase.id };
  throw new AppError(
    'OxSteed Credit tender for this order could not be verified; payment needs reconciliation',
    503, 'credit_tender_unverifiable');
}

// Cumulative restored so far against the order's purchase.
async function creditRestoredMinor(client, orderId) {
  const purchase = await findOrderPurchase(client, orderId);
  if (!purchase) return 0;
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(amount_cents), 0)::bigint AS restored
       FROM oxsteed_credit_transactions
      WHERE transaction_type = 'refund' AND status = 'posted'
        AND reference_type = 'oxsteed_credit_purchase' AND reference_id = $1`,
    [String(purchase.id)]);
  return Math.max(0, Number(rows[0]?.restored) || 0);
}

// Restore up to a cumulative target inside a transaction: release an
// uncaptured hold in full (pre-payment terminal states), otherwise
// ledger-refund the delta between target and already-restored.
// Idempotent: same target twice restores once.
async function restoreCreditTenderInTransaction(client, {
  orderId, creditPaidMinor, targetMinor = null, reason = 'checkout_retired',
}) {
  const paid = Math.max(0, Number(creditPaidMinor) || 0);
  if (paid <= 0) return null;
  const target = Math.min(paid, Math.max(0,
    targetMinor == null ? paid : Math.floor(Number(targetMinor) || 0)));
  if (target <= 0) return null;
  const hold = await findOrderHold(client, orderId);
  if (hold && hold.status === 'active') {
    // Pre-capture the whole tender is still the buyer's reserved
    // money; a partial target cannot partially release a hold, and
    // partial value-return only happens after capture. Release in
    // full only when the target is the full tender.
    if (target < paid) {
      throw new AppError('OxSteed Credit hold is not captured yet', 409, 'credit_hold_not_captured');
    }
    const creditService = require('./oxsteedCreditService');
    return creditService.releaseCreditHoldSystemInTransaction(client, {
      holdId: hold.id, reason,
    });
  }
  if (hold && (hold.status === 'released' || hold.status === 'expired')) {
    return { replayed: true, holdId: hold.id };
  }
  const purchase = await findOrderPurchase(client, orderId);
  if (!purchase) return null; // hold never landed; nothing to restore
  const already = await creditRestoredMinor(client, orderId);
  const delta = target - already;
  if (delta <= 0) return { replayed: true, restoredMinor: already };
  const creditService = require('./oxsteedCreditService');
  return creditService.refundCreditForReferenceInTransaction(client, {
    referenceType: 'marketplace_order', referenceId: String(orderId),
    amountCents: delta,
    idempotencyKey: `marketplace-credit-restore:${orderId}:${target}`,
    actorType: 'system', reason,
    metadata: { marketplaceCreditRestore: true, cumulativeTargetMinor: target },
  });
}

async function restoreCreditTender({ orderId, amountMinor, creditPaidMinor, targetMinor, reason = 'checkout_retired' }) {
  const paid = Math.max(0, Number(creditPaidMinor ?? amountMinor) || 0);
  if (paid <= 0) return null;
  return require('../utils/transaction').withTransaction(
    require('../db'),
    (client) => restoreCreditTenderInTransaction(client, {
      orderId, creditPaidMinor: paid, targetMinor, reason,
    }),
    'marketplace_credit_restore');
}

module.exports = {
  parseCreditRequest, computeCreditTender, singleSellerBusinessId,
  quoteCreditTender, sellerCreditEligibility,
  holdCreditTender, spendCreditTender,
  captureCreditTenderInTransaction,
  restoreCreditTender, restoreCreditTenderInTransaction, creditRestoredMinor,
};
