'use strict';

const { computeLenderInterestOnlyReturn } = require('../validation/lenderInterestOnlyReturn');

describe('lender schedule month-end anchoring', () => {
  test('Jan 31 monthly interest keeps month-end anchor on maturity', () => {
    const result = computeLenderInterestOnlyReturn({
      principalCents: 1_000_000,
      annualRateBps: 800,
      termMonths: 6,
      payoutIntervalMonths: 1,
      interestStartDate: '2026-01-31',
    });
    expect(result.ok).toBe(true);
    const dates = result.schedule.payouts.map((p) => p.paymentDate);
    expect(dates[dates.length - 1]).toBe('2026-07-31');
    expect(dates).not.toContain('2026-07-28');
  });
});