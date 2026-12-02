'use strict';

const { assertDistinctAdmins } = require('../services/lender/dualApproval');
const { computeLenderInterestOnlyReturn } = require('../validation/lenderInterestOnlyReturn');

describe('lender sector unit', () => {
  test('shared math sanity $100k @ 8% monthly', () => {
    const result = computeLenderInterestOnlyReturn({
      principalCents: 10_000_000,
      annualRateBps: 800,
      termMonths: 12,
      payoutIntervalMonths: 1,
      interestStartDate: '2026-01-01',
    });
    expect(result.ok).toBe(true);
    expect(result.schedule.paymentPerFullPeriodCents).toBe(66667);
  });

  test('self-approval is rejected with lender_self_approval_forbidden', () => {
    expect(() => assertDistinctAdmins('admin-1', 'admin-1')).toThrow();
    try {
      assertDistinctAdmins('admin-1', 'admin-1');
    } catch (err) {
      expect(err.code).toBe('lender_self_approval_forbidden');
    }
  });

  test('distinct approvers pass maker-checker', () => {
    expect(() => assertDistinctAdmins('requester', 'approver-a')).not.toThrow();
    expect(() => assertDistinctAdmins('approver-a', 'approver-b')).not.toThrow();
  });
});