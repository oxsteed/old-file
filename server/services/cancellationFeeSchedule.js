'use strict';

/**
 * cancellationFeeSchedule.js (G1R2-A1, D-2006)
 *
 * The intended OxSteed cancellation recognition fee schedule, verified
 * firsthand 2026-12-11:
 *   - Cap: 10% of the accepted bid, capped at 10000 minor units ($100).
 *     Evidence: jobController assignHelper stores
 *     cancellation_policy.fee_cap_cents = min(round(bidCents * 0.1), 10000)
 *     on the bid at acceptance, and helperCancellationPoliciesController
 *     getOxsteadDefaultPolicy publishes fee_cap_cents 10000 /
 *     fee_cap_percent 10.
 *   - Timing tiers on that cap: 0% at 3+ days before the scheduled
 *     start (or no scheduled date), 50% at 24h to 3 days, 100% under
 *     24h (including past the start).
 *   - Split of a charged fee: platform 7.1%, Stripe about 2.2%, helper
 *     receives the remainder.
 *
 * The bug: jobCancellationService computed the cap from bid.amount,
 * which is major units (dollars; bidController stores
 * amount = amountCents / 10^exponent), and treated the result as
 * cents, so the charged fee was 100x under the schedule above (a $400
 * bid capped at 40 cents instead of $40). The customer preview
 * mirrored the bug, so customers were shown the small amount.
 *
 * Correction is forward-only with an announced effective date: before
 * EFFECTIVE_AT the legacy amount still applies (the amount customers
 * were shown), from EFFECTIVE_AT the full schedule applies. Past
 * cancellations are never back-charged. The dated in-app notice lives
 * on the cancellation preview and the cancellation policy surface.
 */

const EFFECTIVE_AT = '2026-12-19T00:00:00.000Z';
const FEE_CAP_MINOR = 10000;
const FEE_CAP_PERCENT = 10;

function feeCapMinor(bid, nowMs) {
  const policy = bid && typeof bid.cancellation_policy === 'object' && bid.cancellation_policy
    ? bid.cancellation_policy
    : {};
  if (nowMs >= Date.parse(EFFECTIVE_AT)) {
    // The cap agreed at acceptance, stored in minor units, wins. Fall
    // back to recomputing from the bid minor amount, then from the
    // major amount (legacy rows without amount_cents).
    const stored = Number(policy.fee_cap_cents);
    if (Number.isFinite(stored) && stored > 0) return Math.round(stored);
    const minor = Number(bid && bid.amount_cents);
    if (Number.isFinite(minor) && minor > 0) {
      return Math.min(Math.round(minor * (FEE_CAP_PERCENT / 100)), FEE_CAP_MINOR);
    }
    const major = Number(bid && bid.amount);
    if (Number.isFinite(major) && major > 0) {
      return Math.min(Math.round(major * 100 * (FEE_CAP_PERCENT / 100)), FEE_CAP_MINOR);
    }
    return 0;
  }
  // Notice window: the legacy (100x under) amount customers were shown
  // in the preview before the correction was announced.
  const major = Number(bid && bid.amount);
  if (!Number.isFinite(major) || major <= 0) return 0;
  return Math.min(Math.round(major * 0.1), FEE_CAP_MINOR);
}

function feePercentageForHours(hoursBeforeStart) {
  if (hoursBeforeStart === null || hoursBeforeStart === undefined
    || Number.isNaN(hoursBeforeStart) || hoursBeforeStart >= 72) return 0;
  if (hoursBeforeStart >= 24) return 50;
  return 100;
}

/**
 * @param {Object} opts
 * @param {Object} opts.bid - accepted bid row (amount, amount_cents, cancellation_policy)
 * @param {number|null} opts.hoursBeforeStart
 * @param {number} [opts.nowMs] - cancellation time; defaults to Date.now()
 * @returns {{feeCapCents:number, feePercentage:number, feeToPay:number,
 *   feeToPlatform:number, feeToHelper:number, correctedSchedule:boolean}}
 *   All amounts in minor units (cents for two-decimal currencies).
 */
function computeCancellationFee({ bid, hoursBeforeStart, nowMs }) {
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  const cap = feeCapMinor(bid, now);
  const feePercentage = feePercentageForHours(hoursBeforeStart);
  const feeToPay = Math.round((cap * feePercentage) / 100);
  const feeToPlatform = feeToPay > 0 ? Math.round(feeToPay * 0.071) : 0;
  const stripeFee = feeToPay > 0 ? Math.round(feeToPay * 0.022) : 0;
  const feeToHelper = feeToPay > 0 ? feeToPay - feeToPlatform - stripeFee : 0;
  return {
    feeCapCents: cap,
    feePercentage,
    feeToPay,
    feeToPlatform,
    feeToHelper,
    correctedSchedule: now >= Date.parse(EFFECTIVE_AT),
  };
}

module.exports = { computeCancellationFee, EFFECTIVE_AT, FEE_CAP_MINOR, FEE_CAP_PERCENT };
