'use strict';
// GENERATED from client/src/shared/lenderInterestOnlyReturn.js by server/scripts/generate-shared-cjs.cjs. Do not edit.
// Shared interest-only lender return schedule (client ESM; server CJS copy in
// server/validation/lenderInterestOnlyReturn.js). Amounts are integer minor
// units (cents). Rates are basis points (800 = 8.00% APR simple).

const { isMinorAmount } = require('./money');

const MAX_TERM_MONTHS = 600;
const MAX_INTERVAL_MONTHS = 120;
const MAX_RATE_BPS = 100_000;

const LENDER_RETURN_ERROR = Object.freeze({
  INVALID_PRINCIPAL: 'invalid_principal',
  INVALID_RATE: 'invalid_rate',
  INVALID_TERM: 'invalid_term',
  INVALID_INTERVAL: 'invalid_interval',
  INTERVAL_EXCEEDS_TERM: 'interval_exceeds_term',
  INVALID_START_DATE: 'invalid_start_date',
  RAISE_FULLY_FUNDED: 'raise_fully_funded',
  BELOW_MINIMUM_SLICE: 'below_minimum_slice',
  EXCEEDS_REMAINING: 'exceeds_remaining',
});

function parseYmd(iso) {
  if (typeof iso !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!Number.isInteger(y) || !Number.isInteger(mo) || !Number.isInteger(d)) return null;
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return date;
}

function addMonthsUtc(date, months) {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth();
  const d = date.getUTCDate();
  const target = new Date(Date.UTC(y, m + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target;
}

function formatYmd(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Interest for `periodMonths` at simple annual rate on principal (rounded half-up). */
function interestForPeriodCents(principalCents, annualRateBps, periodMonths) {
  const num = BigInt(principalCents) * BigInt(annualRateBps) * BigInt(periodMonths);
  const den = BigInt(12) * BigInt(10_000);
  return Number((num + den / 2n) / den);
}

/**
 * Build an interest-only payout schedule with a principal return at maturity.
 * The final partial period is prorated; cent rounding drift lands on the last
 * interest payout before principal is returned.
 */
function computeLenderInterestOnlyReturn(input = {}) {
  const errors = [];
  const principalCents = Number(input.principalCents);
  const annualRateBps = Number(input.annualRateBps);
  const termMonths = Number(input.termMonths);
  const payoutIntervalMonths = Number(input.payoutIntervalMonths);
  const interestStartDate = input.interestStartDate;
  const remainingRaiseCents = input.remainingRaiseCents != null ? Number(input.remainingRaiseCents) : null;
  const minimumSliceCents = input.minimumSliceCents != null ? Number(input.minimumSliceCents) : null;

  if (!isMinorAmount(principalCents) || principalCents === 0) errors.push(LENDER_RETURN_ERROR.INVALID_PRINCIPAL);
  if (!Number.isInteger(annualRateBps) || annualRateBps < 0 || annualRateBps > MAX_RATE_BPS) {
    errors.push(LENDER_RETURN_ERROR.INVALID_RATE);
  }
  if (!Number.isInteger(termMonths) || termMonths <= 0 || termMonths > MAX_TERM_MONTHS) {
    errors.push(LENDER_RETURN_ERROR.INVALID_TERM);
  }
  if (!Number.isInteger(payoutIntervalMonths) || payoutIntervalMonths <= 0 || payoutIntervalMonths > MAX_INTERVAL_MONTHS) {
    errors.push(LENDER_RETURN_ERROR.INVALID_INTERVAL);
  }
  if (Number.isInteger(payoutIntervalMonths) && Number.isInteger(termMonths) && payoutIntervalMonths > termMonths) {
    errors.push(LENDER_RETURN_ERROR.INTERVAL_EXCEEDS_TERM);
  }

  const start = parseYmd(interestStartDate);
  if (!start) errors.push(LENDER_RETURN_ERROR.INVALID_START_DATE);

  if (remainingRaiseCents === 0) errors.push(LENDER_RETURN_ERROR.RAISE_FULLY_FUNDED);
  if (remainingRaiseCents != null && isMinorAmount(principalCents) && principalCents > remainingRaiseCents) {
    errors.push(LENDER_RETURN_ERROR.EXCEEDS_REMAINING);
  }
  if (minimumSliceCents != null && isMinorAmount(minimumSliceCents) && isMinorAmount(principalCents) && principalCents < minimumSliceCents) {
    errors.push(LENDER_RETURN_ERROR.BELOW_MINIMUM_SLICE);
  }

  if (errors.length) {
    return { ok: false, errors, schedule: null };
  }

  const exactTotalInterest = interestForPeriodCents(principalCents, annualRateBps, termMonths);
  const payouts = [];
  let monthsRemaining = termMonths;
  let monthsFromStart = 0;
  let allocatedInterest = 0;
  let interestIndex = 0;

  while (monthsRemaining > 0) {
    const periodMonths = Math.min(payoutIntervalMonths, monthsRemaining);
    let interestCents = interestForPeriodCents(principalCents, annualRateBps, periodMonths);
    const isLastInterest = monthsRemaining === periodMonths;
    if (isLastInterest) {
      interestCents = exactTotalInterest - allocatedInterest;
    }
    allocatedInterest += interestCents;
    monthsRemaining -= periodMonths;
    monthsFromStart += periodMonths;
    const paymentDate = formatYmd(addMonthsUtc(start, monthsFromStart));
    interestIndex += 1;
    payouts.push({
      sequence: interestIndex,
      kind: 'interest',
      periodMonths,
      paymentDate,
      amountCents: interestCents,
    });
  }

  const maturityDate = formatYmd(addMonthsUtc(start, termMonths));
  payouts.push({
    sequence: interestIndex + 1,
    kind: 'principal',
    periodMonths: 0,
    paymentDate: maturityDate,
    amountCents: principalCents,
  });

  const totalReturnedCents = exactTotalInterest + principalCents;
  const effectiveAnnualYieldBps = principalCents > 0 && termMonths > 0
    ? Math.round((exactTotalInterest * 12 * 10_000) / (principalCents * termMonths))
    : 0;

  const fullPeriodInterestCents = payoutIntervalMonths <= termMonths
    ? interestForPeriodCents(principalCents, annualRateBps, payoutIntervalMonths)
    : exactTotalInterest;

  const interestPayoutCount = payouts.filter((p) => p.kind === 'interest').length;

  return {
    ok: true,
    errors: [],
    schedule: {
      principalCents,
      annualRateBps,
      termMonths,
      payoutIntervalMonths,
      interestStartDate,
      maturityDate,
      payouts,
      paymentPerFullPeriodCents: fullPeriodInterestCents,
      interestPayoutCount,
      totalInterestCents: exactTotalInterest,
      totalReturnedCents,
      effectiveAnnualYieldBps,
    },
  };
}
module.exports = { LENDER_RETURN_ERROR, addMonthsUtc, interestForPeriodCents, computeLenderInterestOnlyReturn };
