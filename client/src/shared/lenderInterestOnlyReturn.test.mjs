import test from 'node:test';
import assert from 'node:assert/strict';
import { computeLenderInterestOnlyReturn, interestForPeriodCents } from './lenderInterestOnlyReturn.js';

test('sanity check: $100,000 at 8% monthly interest', () => {
  const monthly = interestForPeriodCents(10_000_000, 800, 1);
  assert.equal(monthly, 66667);
  const bimonthly = interestForPeriodCents(10_000_000, 800, 2);
  assert.equal(bimonthly, 133333);
  const yearly = interestForPeriodCents(10_000_000, 800, 12);
  assert.equal(yearly, 800000);
});

test('full schedule includes principal on maturity', () => {
  const result = computeLenderInterestOnlyReturn({
    principalCents: 10_000_000,
    annualRateBps: 800,
    termMonths: 12,
    payoutIntervalMonths: 1,
    interestStartDate: '2026-01-01',
  });
  assert.equal(result.ok, true);
  assert.equal(result.schedule.interestPayoutCount, 12);
  assert.equal(result.schedule.payouts.at(-1).kind, 'principal');
  assert.equal(result.schedule.totalInterestCents, 800000);
});

test('partial final period is prorated', () => {
  const result = computeLenderInterestOnlyReturn({
    principalCents: 1_000_000,
    annualRateBps: 1200,
    termMonths: 5,
    payoutIntervalMonths: 2,
    interestStartDate: '2026-03-01',
  });
  assert.equal(result.ok, true);
  const interestPayouts = result.schedule.payouts.filter((p) => p.kind === 'interest');
  assert.equal(interestPayouts.length, 3);
  assert.equal(interestPayouts[2].periodMonths, 1);
});

test('rejects oversubscription against remaining capacity', () => {
  const result = computeLenderInterestOnlyReturn({
    principalCents: 500_000,
    annualRateBps: 800,
    termMonths: 12,
    payoutIntervalMonths: 1,
    interestStartDate: '2026-01-01',
    remainingRaiseCents: 100_000,
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes('exceeds_remaining'));
});