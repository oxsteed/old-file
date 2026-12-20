'use strict';
// OxSteed Credit cashback, bonus tender (slice D, D-2232..).
// Quality and long-term stability over speed. Money fails closed.
//
// Bonus Credit spends FIRST by default at checkout (spec section
// 2.5): the customer may opt out in the UI, or name a smaller
// amount; the server caps whatever was asked at the spendable
// balance and at the order total, so a stale or hostile client can
// never overspend bonus or turn an order negative. The cashable /
// Stripe charge is reduced by the bonus portion and the merchant,
// helper, restaurant or seller still settles in FULL: the platform
// tops the bonus portion up from the bonus liability settlement
// (spendBonus already debits bonus_liability against
// bonus_expense_platform). Each vertical's top-up leg lives here or
// next to its capture path, and refund reconciliation reverses the
// top-up by the same cumulative fraction that restores the spent
// bonus, so neither side can double-recover.
//
// Tender is only offered where settlement can be topped up
// verifiably. The exclusion registry below (D-2379) is the one home
// for every parked context (D-2235): call sites pass their context
// and this service decides, instead of each checkout re-deciding
// and drifting. Quote hides an excluded tender with its reason;
// spend refuses an excluded context outright.
const pool = require('../db');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');
const cashback = require('./creditCashbackService');
const payoutRails = require('./payoutRails');

// Tender exclusion registry (D-2379). A context not listed here is
// eligible; a listed context never quotes or spends bonus, whatever
// the client asked for. Reasons are stable codes the UI localizes.
const TENDER_EXCLUSIONS = Object.freeze({
  offline_job: 'offline_cash',
  cash_job: 'offline_cash',
  food_pay_at_restaurant: 'in_person_no_settlement_leg',
  food_direct_payment: 'in_person_no_settlement_leg',
  guest_checkout: 'guest_no_bonus_account',
  kiosk_checkout: 'kiosk_no_bonus_account',
  impersonated_session: 'impersonated_session',
  fx_converted_job_credit: 'fx_converted_credit',
  job_change_order_repricing: 'change_order_repricing',
  in_person_bonus_spend: 'in_person_no_settlement_leg',
  retail_bonus_only_partial_refund: 'bonus_only_partial_refund',
});
function tenderExclusionReason(context) {
  if (!context) return null;
  return TENDER_EXCLUSIONS[String(context)] || null;
}

function intOrNull(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

// Pure tender math, exported for unit tests. requestedMinor null
// means "apply the maximum" (the default-on behaviour); an explicit
// amount is capped, never honoured above balance or total.
// minChargeMinor keeps a real charge/hold alive on rails that
// cannot settle a zero amount (Stripe jobs/food card, Credit job
// hold); rails that can settle zero pass 0 and full-bonus orders
// complete without a card.
function computeBonusTender({ spendableMinor, totalMinor, requestedMinor = null, useBonus = true, minChargeMinor = 0 }) {
  const total = Math.max(0, Math.floor(Number(totalMinor) || 0));
  const spendable = Math.max(0, Math.floor(Number(spendableMinor) || 0));
  if (!useBonus || total <= 0 || spendable <= 0) return 0;
  const cap = Math.max(0, total - Math.max(0, Math.floor(Number(minChargeMinor) || 0)));
  const wanted = requestedMinor == null ? spendable : Math.max(0, Math.floor(Number(requestedMinor) || 0));
  return Math.min(wanted, spendable, cap);
}

// Client tender fields, shared by every checkout: useBonus
// (default true; only an explicit false opts out) and
// bonusAmountMinor (optional smaller amount). A malformed amount
// fails closed instead of silently spending the maximum.
function parseBonusRequest(body = {}) {
  const rawUse = body.useBonus ?? body.use_bonus;
  const useBonus = rawUse !== false && rawUse !== 'false';
  const rawAmount = body.bonusAmountMinor ?? body.bonus_amount_minor;
  let requestedMinor = null;
  if (rawAmount != null && rawAmount !== '') {
    requestedMinor = intOrNull(rawAmount);
    if (requestedMinor == null) {
      throw new AppError('bonusAmountMinor must be a non-negative integer', 400, 'bonus_amount_invalid');
    }
  }
  return { useBonus, requestedMinor };
}

// Quote the tender for one checkout without spending: kill switch
// and per-vertical gate hide the tender (amount 0), never error,
// so a paused cashback program cannot break checkout. The spend
// itself re-checks balance under lock in spendBonus.
async function quoteBonusTender({ userId, currencyCode, totalMinor, vertical, body = {}, minChargeMinor = 0, context = null }) {
  const { useBonus, requestedMinor } = parseBonusRequest(body);
  const excludedReason = tenderExclusionReason(context);
  const empty = { bonusMinor: 0, spendableMinor: 0, useBonus, requestedMinor, enabled: false, excludedReason };
  if (excludedReason) return empty;
  if (!userId || !useBonus) return empty;
  const cfg = await cashback.getConfig().catch(() => null);
  if (!cfg || !cfg.enabled || (vertical && cfg.verticals?.[vertical] === false)) return empty;
  const cur = String(currencyCode || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(cur)) return empty;
  const bal = await cashback.bonusBalance(pool, userId, cur).catch(() => null);
  if (!bal) return empty;
  const bonusMinor = computeBonusTender({
    spendableMinor: bal.spendableMinor, totalMinor, requestedMinor, useBonus, minChargeMinor,
  });
  return { bonusMinor, spendableMinor: bal.spendableMinor, useBonus, requestedMinor, enabled: true, currencyCode: cur, excludedReason: null };
}

function spendKey(referenceType, referenceId) {
  return `bonus-tender:${referenceType}:${referenceId}`;
}
function referenceLabel(referenceType, referenceId) {
  return `${referenceType}/${referenceId}`;
}

// Spend the quoted tender against a real purchase reference.
// Idempotent per reference: a retried checkout replays the first
// spend instead of debiting twice. A replay whose amount differs
// from the quote means the first attempt already bound this
// reference; the caller must use the replayed amount, never the
// fresh quote. HIGH3: the replayed amount is the NET live tender
// (gross minus any restore already given back), so a checkout
// retried after an abandon/refund restore charges the customer
// for the restored share instead of discounting it twice.
async function spendBonusTender({ userId, currencyCode, amountMinor, referenceType, referenceId, context = null }) {
  const excludedReason = tenderExclusionReason(context);
  if (excludedReason) {
    throw new AppError('Bonus tender is not available for this checkout', 409, 'bonus_tender_excluded');
  }
  if (!amountMinor || amountMinor <= 0) return { spentMinor: 0, replay: false };
  const result = await cashback.spendBonus({
    userId, currencyCode, amountMinor, referenceType,
    referenceId: String(referenceId),
    idempotencyKey: spendKey(referenceType, referenceId),
  });
  return {
    // A replay is re-capped at amountMinor (the fresh quote
    // against the current total) inside spendBonus; any excess
    // over the cap was restored in that transaction.
    spentMinor: result.spentMinor, replay: Boolean(result.replay),
    grossSpentMinor: result.grossSpentMinor ?? result.spentMinor,
    restoredMinor: result.restoredMinor ?? 0,
    excessRestoredMinor: result.excessRestoredMinor ?? 0,
    allocations: result.allocations,
  };
}

// Restore the whole tender spent on a reference (abandoned or
// cancelled before settlement). Cumulative-target semantics in
// restoreSpentBonus make replays and partial-then-full safe.
// Best-effort wrapper for cleanup paths: a failed restore is
// logged and left for the reconciliation sweeps, never thrown
// over the customer's cancel/abandon response.
async function restoreBonusTenderFull({ userId, currencyCode, referenceType, referenceId, reason = 'abandoned' }) {
  if (!userId) return null;
  try {
    return await cashback.restoreSpentBonus({
      userId, currencyCode, fractionBps: 10000,
      referenceType, referenceId: String(referenceId),
      // Reason rides along so a stale hire_failed restore can be
      // recognized and skipped when a re-hire already re-bound
      // the tender (creditCashbackService guard).
      reason,
      idempotencyKey: `restore:${referenceType}:${referenceId}:10000:${reason}`,
    });
  } catch (err) {
    logger.warn('[bonusTender] full restore failed', {
      referenceType, referenceId: String(referenceId), reason, error: err.message,
    });
    return null;
  }
}

// Rebind a reserved spend to its final purchase reference (food
// card intent -> food order). Allocations and the spend ledger
// legs move together so refund restore, which keys on the order
// reference, finds the exact lots. Runs on the caller's client.
async function rebindBonusSpendReference(client, { userId, fromType, fromId, toType, toId, expectedMinor = null }) {
  // HIGH4: the reserve being rebound must still be fully
  // unrestored. If a sweep/abandon restore already returned part
  // of it, binding the gross bonus to the order would discount
  // the charge by bonus the customer holds again. Lock the
  // allocations and fail closed on any shortfall; the caller's
  // transaction rolls the order back.
  const { rows: heldRows } = await client.query(
    `SELECT amount_minor, restored_minor
       FROM credit_bonus_spend_allocations
      WHERE user_id = $1 AND reference_type = $2 AND reference_id = $3
      ORDER BY id FOR UPDATE`,
    [userId, fromType, String(fromId)],
  );
  const held = [{
    unrestored_minor: heldRows.reduce((sum, r) => sum + Number(r.amount_minor) - Number(r.restored_minor), 0),
    gross_minor: heldRows.reduce((sum, r) => sum + Number(r.amount_minor), 0),
  }];
  const unrestoredMinor = Number(held[0]?.unrestored_minor || 0);
  if (expectedMinor != null && unrestoredMinor !== Number(expectedMinor)) {
    throw new AppError(
      'Bonus reserve for this payment was already restored; start checkout again',
      409, 'bonus_reserve_restored');
  }
  const allocs = await client.query(
    `UPDATE credit_bonus_spend_allocations
        SET reference_type = $2, reference_id = $3, updated_at = NOW()
      WHERE user_id = $1 AND reference_type = $4 AND reference_id = $5
      RETURNING id`,
    [userId, toType, String(toId), fromType, String(fromId)],
  );
  await client.query(
    `UPDATE credit_bonus_ledger
        SET reference_type = $2, reference_id = $3
      WHERE user_id = $1 AND reference_type = $4 AND reference_id = $5
        AND reason_code IN ('bonus_spend', 'bonus_spend_settlement')`,
    [userId, toType, String(toId), fromType, String(fromId)],
  );
  return { rebound: allocs.rowCount, unrestoredMinor, grossMinor: Number(held[0]?.gross_minor || 0) };
}

// Cash portion of a gross refund on an order that paid part bonus:
// refunds are stated gross (order total terms) by every executor,
// but only the cash share may move back through Stripe / Credit /
// wallet; the bonus share returns as bonus via restoreSpentBonus.
// Cumulative-target math keeps partial-then-full exact: at a full
// gross refund the cash moved is exactly total - bonus.
function cashPortionOfGrossRefund({ totalMinor, bonusMinor, alreadyRefundedGrossMinor = 0, refundGrossMinor }) {
  const total = Math.max(0, Math.floor(Number(totalMinor) || 0));
  const bonus = Math.min(total, Math.max(0, Math.floor(Number(bonusMinor) || 0)));
  const cashTotal = total - bonus;
  if (total <= 0 || cashTotal <= 0) return 0;
  const already = Math.min(total, Math.max(0, Math.floor(Number(alreadyRefundedGrossMinor) || 0)));
  const refund = Math.max(0, Math.floor(Number(refundGrossMinor) || 0));
  const cumulative = Math.min(total, already + refund);
  const cashCumulative = Math.floor((cumulative * cashTotal) / total);
  const cashAlready = Math.floor((already * cashTotal) / total);
  return Math.max(0, cashCumulative - cashAlready);
}
function bonusPortionOfGrossRefund(args) {
  const refund = Math.max(0, Math.floor(Number(args.refundGrossMinor) || 0));
  return Math.max(0, refund - cashPortionOfGrossRefund(args));
}

// ── Credit-journal top-ups ──────────────────────────────────────
// Treasury -> partner_payable (the same account a Credit purchase
// or hold capture credits) or -> restaurant_sub_bank (the payoutable
// wallet-earnings balance). Mirrors creditCashbackService.walletMove:
// a treasury issuance needs the configured service admin actor and
// fails closed without it, never minting unattributed Credit.
async function topUpCreditAccount(client, { accountType, partnerId = null, restaurantId = null, amountMinor, currencyCode, idempotencyKey, referenceType, referenceId, reason }) {
  if (!amountMinor || amountMinor <= 0) return null;
  const credit = require('./oxsteedCreditService');
  await credit.assertCreditRailEnabled(client);
  const serviceAdminId = process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID || null;
  if (!serviceAdminId) {
    throw new AppError('Credit service admin is not configured', 503, 'credit_service_admin_required');
  }
  const treasury = await credit.ensureAccount(client, { accountType: 'platform_treasury', currencyCode });
  const target = accountType === 'restaurant_sub_bank'
    ? await require('./oxsteedCreditSubBankService').ensureRestaurantSubBankAccount(client, { restaurantId, currencyCode })
    : await credit.ensureAccount(client, { accountType: 'partner_payable', partnerId, currencyCode });
  return credit.postJournalTransaction(client, {
    transactionType: 'bonus_topup',
    debitAccountId: treasury.id,
    creditAccountId: target.id,
    amountCents: amountMinor,
    currencyCode,
    partnerId: partnerId || null,
    idempotencyKey: String(idempotencyKey).slice(0, 160),
    actorType: 'admin',
    actorUserId: serviceAdminId,
    referenceType,
    referenceId: referenceId ? String(referenceId) : null,
    reason,
    description: reason,
    metadata: { bonusTenderTopUp: true },
  });
}

// Reverse a Credit top-up by the cumulative refunded fraction.
// Prior reversals are summed from the journal itself (reference
// type bonus_topup_reversal), so partial-then-full moves only the
// difference and replays are no-ops. The debit leg is the account
// the top-up credited; if that balance was already paid out the
// journal guard refuses and the sweep retries, money never
// auto-corrects.
async function reverseCreditTopUpCumulative(client, {
  accountType, partnerId = null, restaurantId = null, bonusMinor, fractionBps,
  currencyCode, referenceType, referenceId,
}) {
  const bonus = Math.max(0, Math.floor(Number(bonusMinor) || 0));
  const bps = Math.min(10000, Math.max(0, Math.floor(Number(fractionBps) || 0)));
  if (bonus <= 0 || bps <= 0) return { reversedMinor: 0 };
  const target = Math.floor((bonus * bps) / 10000);
  if (target <= 0) return { reversedMinor: 0 };
  const credit = require('./oxsteedCreditService');
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(amount_cents),0)::bigint AS reversed
       FROM oxsteed_credit_transactions
      WHERE reference_type = 'bonus_topup_reversal' AND reference_id = $1
        AND currency_code = $2`,
    [`${referenceType}/${referenceId}`, currencyCode],
  ).catch(() => ({ rows: [{ reversed: 0 }] }));
  const already = Number(rows[0]?.reversed || 0);
  const due = target - already;
  if (due <= 0) return { reversedMinor: 0, cumulativeMinor: already };
  const treasury = await credit.ensureAccount(client, { accountType: 'platform_treasury', currencyCode });
  const source = accountType === 'restaurant_sub_bank'
    ? await require('./oxsteedCreditSubBankService').ensureRestaurantSubBankAccount(client, { restaurantId, currencyCode })
    : await credit.ensureAccount(client, { accountType: 'partner_payable', partnerId, currencyCode });
  await credit.postJournalTransaction(client, {
    transactionType: 'bonus_topup_reversal',
    debitAccountId: source.id,
    creditAccountId: treasury.id,
    amountCents: due,
    currencyCode,
    partnerId: partnerId || null,
    idempotencyKey: `bonus-topup-reversal:${referenceType}:${referenceId}:${target}`.slice(0, 160),
    actorType: 'system',
    actorUserId: null,
    referenceType: 'bonus_topup_reversal',
    referenceId: `${referenceType}/${referenceId}`,
    reason: 'Bonus tender top-up reversal on refund',
    description: 'Bonus tender top-up reversal on refund',
    metadata: { bonusTenderTopUpReversal: true, cumulativeTargetMinor: target },
  });
  return { reversedMinor: due, cumulativeMinor: target };
}

// ── Stripe top-ups ──────────────────────────────────────────────
// Platform -> connected account Transfer for the bonus portion a
// reduced destination/direct charge did not carry. Idempotent per
// purchase; the transfer id is stamped by the caller so refund
// reconciliation can reverse it cumulatively.
//
// Crash window past the 24h Stripe idempotency horizon (slice C):
// a process that dies after Stripe created the transfer but before
// the caller stamped its id would, on a retry more than 24h later,
// mint a SECOND transfer under the same key. Callers therefore
// persist an attempt stamp BEFORE the first create and pass
// attemptStartedAt on every retry. Inside the horizon the
// idempotency key replays safely; past it, the transfer list for
// the destination is reconciled by metadata marker before any new
// create: a match is adopted, a proven-empty list allows the
// create, and anything unprovable (list unavailable, pagination
// exhausted) fails closed to manual reconciliation instead of
// risking a double top-up. The same rule covers reversals, whose
// marker carries the cumulative target.
const STRIPE_IDEMPOTENCY_HORIZON_MS = 20 * 60 * 60 * 1000;

function attemptPastHorizon(attemptStartedAt) {
  if (!attemptStartedAt) return false;
  const started = new Date(attemptStartedAt).getTime();
  return Number.isFinite(started) && Date.now() - started > STRIPE_IDEMPOTENCY_HORIZON_MS;
}

async function reconcileStripeTopUp({ stripe, amountMinor, currencyCode, destinationAccountId, idempotencyKey, metadata, attemptStartedAt }) {
  if (!stripe?.transfers?.list) {
    throw new AppError(
      'Bonus settlement transfer needs manual reconciliation before it can be retried',
      503, 'bonus_topup_reconcile_required');
  }
  const startedSec = Math.floor(new Date(attemptStartedAt).getTime() / 1000) - 3600;
  let startingAfter = null;
  for (let page = 0; page < 10; page += 1) {
    let result;
    try {
      result = await stripe.transfers.list({
        destination: destinationAccountId,
        created: { gte: startedSec },
        limit: 100,
        ...(startingAfter ? { starting_after: startingAfter } : {}),
      });
    } catch (err) {
      logger.warn('[bonusTender] top-up reconcile list failed; failing closed', {
        idempotencyKey, error: err.message,
      });
      throw new AppError(
        'Bonus settlement transfer needs manual reconciliation before it can be retried',
        503, 'bonus_topup_reconcile_required');
    }
    const rows = Array.isArray(result?.data) ? result.data : [];
    const match = rows.find((t) => t?.metadata?.oxsteed_idempotency_key === idempotencyKey
      || (t?.metadata?.bonus_tender_topup === 'true'
        && Number(t.amount) === amountMinor
        && String(t.currency || '').toLowerCase() === String(currencyCode).toLowerCase()
        && Object.entries(metadata || {}).every(([k, v]) => String(t.metadata?.[k] ?? '') === String(v))));
    if (match?.id) return match;
    if (!result?.has_more || !rows.length) return null;
    startingAfter = rows[rows.length - 1].id;
  }
  throw new AppError(
    'Bonus settlement transfer needs manual reconciliation before it can be retried',
    503, 'bonus_topup_reconcile_required');
}

async function stripeTopUp({ stripe, amountMinor, currencyCode, destinationAccountId, idempotencyKey, metadata = {}, attemptStartedAt = null }) {
  if (!amountMinor || amountMinor <= 0) return null;
  if (!stripe?.transfers?.create || !destinationAccountId) {
    throw new AppError('Bonus settlement transfer is unavailable', 503, 'bonus_topup_unavailable');
  }
  const markedMetadata = { ...metadata, oxsteed_idempotency_key: String(idempotencyKey) };
  if (attemptPastHorizon(attemptStartedAt)) {
    const existing = await reconcileStripeTopUp({
      stripe, amountMinor, currencyCode, destinationAccountId,
      idempotencyKey: String(idempotencyKey), metadata, attemptStartedAt,
    });
    if (existing) return existing;
  }
  return payoutRails.executeTransfer({
    purpose: 'bonus_settlement_topup',
    stripe,
    amountMinor,
    currency: String(currencyCode).toLowerCase(),
    destinationAccountId,
    metadata: markedMetadata,
    idempotencyKey,
    referenceError: { message: 'Bonus settlement transfer could not be verified', status: 502, code: 'bonus_topup_unverified' },
  });
}

// Reverse a Stripe top-up transfer by the cumulative refunded
// fraction. Prior reversals ride in the order/job metadata the
// caller persists (reversedMinor), because Stripe has no local
// ledger here; the idempotency key carries the cumulative target
// so a replayed step returns the same reversal. Past the
// idempotency horizon the reversal list is reconciled by marker
// first: a reversal already created for this target is adopted
// (never created twice), and an unprovable list fails closed.
async function stripeTopUpReversalCumulative({ stripe, transferId, bonusMinor, fractionBps, alreadyReversedMinor = 0, idempotencyKey, attemptStartedAt = null }) {
  const bonus = Math.max(0, Math.floor(Number(bonusMinor) || 0));
  const bps = Math.min(10000, Math.max(0, Math.floor(Number(fractionBps) || 0)));
  if (!transferId || bonus <= 0 || bps <= 0) return { reversedMinor: 0, cumulativeMinor: alreadyReversedMinor };
  const target = Math.floor((bonus * bps) / 10000);
  let already = Math.max(0, Math.floor(Number(alreadyReversedMinor) || 0));
  if (target <= already) return { reversedMinor: 0, cumulativeMinor: already };
  if (!stripe?.transfers?.createReversal) {
    throw new AppError('Bonus settlement reversal is unavailable', 503, 'bonus_topup_reversal_unavailable');
  }
  if (attemptPastHorizon(attemptStartedAt)) {
    if (!stripe.transfers.listReversals) {
      throw new AppError(
        'Bonus settlement reversal needs manual reconciliation before it can be retried',
        503, 'bonus_topup_reversal_reconcile_required');
    }
    let startingAfter = null;
    let proven = false;
    for (let page = 0; page < 10 && !proven; page += 1) {
      let result;
      try {
        result = await stripe.transfers.listReversals(transferId, {
          limit: 100,
          ...(startingAfter ? { starting_after: startingAfter } : {}),
        });
      } catch (err) {
        logger.warn('[bonusTender] reversal reconcile list failed; failing closed', {
          transferId, error: err.message,
        });
        throw new AppError(
          'Bonus settlement reversal needs manual reconciliation before it can be retried',
          503, 'bonus_topup_reversal_reconcile_required');
      }
      const rows = Array.isArray(result?.data) ? result.data : [];
      for (const reversal of rows) {
        const markedTarget = Number(reversal?.metadata?.oxsteed_cumulative_target_minor);
        if (reversal?.metadata?.oxsteed_idempotency_key === `${idempotencyKey}:${markedTarget}`
          && Number.isSafeInteger(markedTarget) && markedTarget > already) {
          already = Math.min(bonus, markedTarget);
        }
      }
      if (!result?.has_more || !rows.length) proven = true;
      else startingAfter = rows[rows.length - 1].id;
    }
    if (!proven) {
      throw new AppError(
        'Bonus settlement reversal needs manual reconciliation before it can be retried',
        503, 'bonus_topup_reversal_reconcile_required');
    }
    if (target <= already) return { reversedMinor: 0, cumulativeMinor: already, adopted: true };
  }
  const due = target - already;
  const reversal = await payoutRails.reverseTransfer({
    purpose: 'bonus_settlement_reversal',
    stripe,
    transferId,
    amountMinor: due,
    metadata: {
      bonus_tender_reversal: 'true',
      oxsteed_idempotency_key: `${idempotencyKey}:${target}`,
      oxsteed_cumulative_target_minor: String(target),
    },
    idempotencyKey: `${idempotencyKey}:${target}`,
    referenceError: { message: 'Bonus settlement reversal could not be verified', status: 502, code: 'bonus_topup_reversal_unverified' },
  });
  return { reversedMinor: due, cumulativeMinor: target, reversalId: reversal.id };
}

module.exports = {
  TENDER_EXCLUSIONS,
  tenderExclusionReason,
  computeBonusTender,
  parseBonusRequest,
  quoteBonusTender,
  spendBonusTender,
  restoreBonusTenderFull,
  rebindBonusSpendReference,
  cashPortionOfGrossRefund,
  bonusPortionOfGrossRefund,
  topUpCreditAccount,
  reverseCreditTopUpCumulative,
  stripeTopUp,
  stripeTopUpReversalCumulative,
  spendKey,
  referenceLabel,
};
