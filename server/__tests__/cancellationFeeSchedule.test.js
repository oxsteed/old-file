'use strict';

/**
 * G1R2-A1 (D-2006): the cancellation fee was 100x under the intended
 * schedule. Intended, verified firsthand: cap = 10% of the accepted
 * bid capped at 10000 minor units (stored on the bid at acceptance as
 * cancellation_policy.fee_cap_cents; published by
 * getOxsteadDefaultPolicy), tiered 0% / 50% / 100% by timing, split
 * platform 7.1%, Stripe about 2.2%, helper the remainder. The bug
 * multiplied bid.amount (major units) by 0.1 and treated it as cents:
 * a $400 bid capped at 40 cents instead of $40. The corrected
 * schedule applies from the announced effective date; before it the
 * legacy amount applies and past cancellations are never
 * back-charged.
 */

const { computeCancellationFee, EFFECTIVE_AT } = require('../services/cancellationFeeSchedule');

const AFTER = Date.parse(EFFECTIVE_AT) + 1000;
const BEFORE = Date.parse(EFFECTIVE_AT) - 1000;
// $400 bid: amount is major units, amount_cents minor, cap stored at
// acceptance as 10% of 40000 = 4000.
const BID_400 = { amount: '400.00', amount_cents: 40000, cancellation_policy: { fee_cap_cents: 4000 } };

test('reproduction: legacy cap for a $400 bid was 40 cents, intended is $40', () => {
  const legacy = computeCancellationFee({ bid: BID_400, hoursBeforeStart: 1, nowMs: BEFORE });
  expect(legacy.feeCapCents).toBe(40);
  expect(legacy.feeToPay).toBe(40);
  const corrected = computeCancellationFee({ bid: BID_400, hoursBeforeStart: 1, nowMs: AFTER });
  expect(corrected.feeCapCents).toBe(4000);
  expect(corrected.feeToPay).toBe(4000);
  expect(corrected.correctedSchedule).toBe(true);
});

test('timing tiers on the corrected cap: 0% at 3+ days, 50% at 24-72h, 100% under 24h', () => {
  expect(computeCancellationFee({ bid: BID_400, hoursBeforeStart: 72, nowMs: AFTER }).feeToPay).toBe(0);
  expect(computeCancellationFee({ bid: BID_400, hoursBeforeStart: null, nowMs: AFTER }).feeToPay).toBe(0);
  expect(computeCancellationFee({ bid: BID_400, hoursBeforeStart: 24, nowMs: AFTER }).feeToPay).toBe(2000);
  expect(computeCancellationFee({ bid: BID_400, hoursBeforeStart: 71.9, nowMs: AFTER }).feeToPay).toBe(2000);
  expect(computeCancellationFee({ bid: BID_400, hoursBeforeStart: 23.9, nowMs: AFTER }).feeToPay).toBe(4000);
  expect(computeCancellationFee({ bid: BID_400, hoursBeforeStart: -2, nowMs: AFTER }).feeToPay).toBe(4000);
});

test('cap is 10% of bid capped at 10000 minor units without a stored policy cap', () => {
  const big = { amount: '5000.00', amount_cents: 500000, cancellation_policy: {} };
  expect(computeCancellationFee({ bid: big, hoursBeforeStart: 1, nowMs: AFTER }).feeCapCents).toBe(10000);
  const small = { amount: '80.00', amount_cents: 8000, cancellation_policy: {} };
  expect(computeCancellationFee({ bid: small, hoursBeforeStart: 1, nowMs: AFTER }).feeCapCents).toBe(800);
  // Legacy row without amount_cents falls back to major units x100.
  const legacyRow = { amount: '80.00', amount_cents: null, cancellation_policy: {} };
  expect(computeCancellationFee({ bid: legacyRow, hoursBeforeStart: 1, nowMs: AFTER }).feeCapCents).toBe(800);
});

test('stored acceptance cap wins over recomputation', () => {
  const bid = { amount: '400.00', amount_cents: 40000, cancellation_policy: { fee_cap_cents: 2500 } };
  expect(computeCancellationFee({ bid, hoursBeforeStart: 1, nowMs: AFTER }).feeToPay).toBe(2500);
});

test('split: platform 7.1%, Stripe about 2.2%, helper the remainder', () => {
  const fee = computeCancellationFee({ bid: BID_400, hoursBeforeStart: 1, nowMs: AFTER });
  expect(fee.feeToPlatform).toBe(284);
  expect(fee.feeToHelper).toBe(4000 - 284 - 88);
  expect(fee.feeToHelper + fee.feeToPlatform + 88).toBe(fee.feeToPay);
});

test('zero or missing bid amount charges nothing', () => {
  expect(computeCancellationFee({ bid: {}, hoursBeforeStart: 1, nowMs: AFTER }).feeToPay).toBe(0);
  expect(computeCancellationFee({ bid: { amount: 0 }, hoursBeforeStart: 1, nowMs: AFTER }).feeToPay).toBe(0);
});
