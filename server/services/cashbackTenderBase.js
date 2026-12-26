'use strict';
// Cashback earn tender classification (batch C, 2026-12-23).
// Long-term system: one classifier every vertical's earn inputs use,
// so Bonus/comp/promo/below-par/unverified-manual value can never
// mint cashback while par Credit and card keep earning. Deletes the
// per-vertical ad-hoc tender exclusions. Gate: batchCCashbackTender
// tests pin every kind. Money fails closed: unknown kinds earn zero.

const ELIGIBLE_KINDS = new Set(['card', 'credit_par', 'manual_verified']);
const EXCLUDED_KINDS = new Set([
  'bonus', 'comp', 'promo', 'cash', 'manual_unverified', 'referral_credit',
]);

function minor(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

// Eligible minor units behind one tender. Below-par Credit earns
// only on the par value actually paid for it, pro-rata: face 100
// bought at 97 (parBps 9700) earns on 97, never on the 3 discount.
function tenderEligibleMinor(tender = {}) {
  const amount = minor(tender.amountMinor);
  if (amount <= 0) return 0;
  const kind = String(tender.kind || '');
  if (kind === 'credit_below_par') {
    const parBps = Number(tender.parBps);
    if (!Number.isSafeInteger(parBps) || parBps <= 0) return 0;
    return Math.floor((amount * Math.min(10000, parBps)) / 10000);
  }
  if (kind === 'manual') return tender.verified === true ? amount : 0;
  if (kind === 'credit') {
    // Credit with a stated par below 100% is below-par value.
    if (tender.parBps != null && Number(tender.parBps) < 10000) {
      return tenderEligibleMinor({ ...tender, kind: 'credit_below_par' });
    }
    return amount;
  }
  if (ELIGIBLE_KINDS.has(kind)) return amount;
  if (EXCLUDED_KINDS.has(kind)) return 0;
  return 0; // unknown tender kind: fail closed
}

function tendersEligibleMinor(tenders = []) {
  return (Array.isArray(tenders) ? tenders : [])
    .reduce((sum, tender) => sum + tenderEligibleMinor(tender), 0);
}

// Merchandise base earns only in proportion to eligible tenders
// settling the amount due. A comp/manual/below-par share of the
// bill removes the same share of the base (pro-rata), tax/shipping
// already excluded from baseMinor by the caller.
function proRataEligibleBase({ baseMinor, dueMinor, tenders }) {
  const base = minor(baseMinor);
  const due = minor(dueMinor);
  if (base <= 0) return 0;
  if (due <= 0) return 0;
  const eligible = Math.min(due, tendersEligibleMinor(tenders));
  return Math.floor((base * eligible) / due);
}

module.exports = {
  ELIGIBLE_KINDS, EXCLUDED_KINDS,
  tenderEligibleMinor, tendersEligibleMinor, proRataEligibleBase,
};
