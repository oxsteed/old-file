'use strict';

/**
 * cancellationFeeSchedule.js (G1R2-A1, D-2006)
 *
 * The intended OxSteed cancellation recognition fee schedule, verified
 * firsthand 2026-12-11:
 *   - Cap: 10% of the accepted bid, capped per currency near a $100
 *     equivalent (FEE_CAP_MINOR_BY_CURRENCY, D-2178); USD cap 10000.
 *     Evidence: jobController assignHelper stores
 *     cancellation_policy.fee_cap_cents = min(round(bidCents * 0.1), 10000)
 *     on the bid at acceptance, and helperCancellationPoliciesController
 *     getOxsteadDefaultPolicy publishes fee_cap_cents 10000 /
 *     fee_cap_percent 10.
 *   - Timing tiers on that cap: 0% at 3+ days before the scheduled
 *     start (or no scheduled date), 50% at 24h to 3 days, 100% under
 *     24h (including past the start).
 *   - Split of a charged fee: platform at the registry job rate, Stripe about 2.2%, helper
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

const { normalizeCurrencyCode, minorUnitDecimals } = require('../utils/currencyPrecision');

const EFFECTIVE_AT = '2026-12-19T00:00:00.000Z';
const FEE_CAP_MINOR = 10000;
const FEE_CAP_PERCENT = 10;

// Per-currency cap table (Emile approved 2026-12-14 rec 1, D-2178):
// the flat 10000 minor-unit cap is $100 in USD but only about $67 in
// JPY (10000 yen) and about $32 in KWD (10000 fils). Each entry is
// seeded near a $100 equivalent in that currency's minor units and is
// flippable by editing this table. Forward-only: a cap stored on the
// bid at acceptance still wins when it is at or under the table cap,
// so past acceptances are never re-priced upward.
const FEE_CAP_MINOR_BY_CURRENCY = Object.freeze({
  USD: 10000, EUR: 9200, GBP: 7900, CHF: 8800, CAD: 14000, AUD: 15500,
  NZD: 16700, SGD: 13400, HKD: 78000, JPY: 15000, KRW: 138000,
  CNY: 72000, INR: 845000, BRL: 51000, MXN: 170000, ZAR: 182000,
  AED: 36700, SAR: 37500, QAR: 36400, KWD: 31000, BHD: 37700,
  OMR: 38500, JOD: 71000, HTG: 1320000, DOP: 610000, JMD: 1570000,
  NGN: 15500000, KES: 1290000, GHS: 155000, XOF: 60000, XAF: 60000,
  VND: 2540000, IDR: 162000000, PHP: 580000, THB: 340000, TRY: 345000,
  PLN: 40000, SEK: 105000, NOK: 107000, DKK: 69000, ILS: 37000,
});

// Cap for one currency. Unknown or invalid codes fail closed to a
// safe exponent-aware cap (100 major units, 30 for three-decimal
// currencies) instead of assuming 10000 minor units means $100.
// A missing code is a legacy USD-era bid and keeps the USD cap.
function feeCapMinorForCurrency(currency) {
  if (currency == null || currency === '') return FEE_CAP_MINOR_BY_CURRENCY.USD;
  const code = normalizeCurrencyCode(String(currency));
  if (!code) return 10000;
  if (Object.prototype.hasOwnProperty.call(FEE_CAP_MINOR_BY_CURRENCY, code)) {
    return FEE_CAP_MINOR_BY_CURRENCY[code];
  }
  const decimals = minorUnitDecimals(code);
  if (decimals === 0) return 100;
  if (decimals === 3) return 30000;
  return 10000;
}

function bidCurrency(bid) {
  return (bid && (bid.currency_code || bid.currency
    || (bid.cancellation_policy && bid.cancellation_policy.currency))) || null;
}

function feeCapMinor(bid, nowMs) {
  const policy = bid && typeof bid.cancellation_policy === 'object' && bid.cancellation_policy
    ? bid.cancellation_policy
    : {};
  const currencyCap = feeCapMinorForCurrency(bidCurrency(bid));
  if (nowMs >= Date.parse(EFFECTIVE_AT)) {
    // The cap agreed at acceptance, stored in minor units, wins when
    // at or under the per-currency table cap; a stored cap above the
    // table (flat-cap era) is clamped down, never raised. Fall back
    // to recomputing from the bid minor amount, then from the major
    // amount (legacy rows without amount_cents) using the currency's
    // own exponent, never a hardcoded 100.
    const stored = Number(policy.fee_cap_cents);
    if (Number.isFinite(stored) && stored > 0) return Math.min(Math.round(stored), currencyCap);
    const minor = Number(bid && bid.amount_cents);
    if (Number.isFinite(minor) && minor > 0) {
      return Math.min(Math.round(minor * (FEE_CAP_PERCENT / 100)), currencyCap);
    }
    const major = Number(bid && bid.amount);
    if (Number.isFinite(major) && major > 0) {
      const perMajor = 10 ** minorUnitDecimals(bidCurrency(bid));
      return Math.min(Math.round(major * perMajor * (FEE_CAP_PERCENT / 100)), currencyCap);
    }
    return 0;
  }
  // Notice window: the legacy (100x under) amount customers were shown
  // in the preview before the correction was announced.
  const major = Number(bid && bid.amount);
  if (!Number.isFinite(major) || major <= 0) return 0;
  return Math.min(Math.round(major * 0.1), currencyCap);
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
  const feeToPlatform = feeToPay > 0 ? Math.round(feeToPay * ((require('../pricing/pricingRegistry').currentRule('job', { currency: 'USD' }).rateBps || 0) / 10000)) : 0;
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

module.exports = {
  computeCancellationFee, EFFECTIVE_AT, FEE_CAP_MINOR, FEE_CAP_PERCENT,
  FEE_CAP_MINOR_BY_CURRENCY, feeCapMinorForCurrency,
};
