'use strict';

const {
  assertFirstApprovalPresent,
  derivePayoutReleaseStage,
  deriveWithdrawalStage,
  deriveProofFundingStage,
} = require('../services/lender/dualApproval');

describe('lender dual approval stage derivation', () => {
  test('second payout stage requires first approver on row', () => {
    expect(() => derivePayoutReleaseStage({
      status: 'pending_second_approval',
      first_approved_by: null,
    })).toThrow(expect.objectContaining({ code: 'lender_approval_wrong_state' }));
  });

  test('cannot skip to second payout when still pending first', () => {
    expect(derivePayoutReleaseStage({ status: 'pending_first_approval' })).toBe('first');
    expect(derivePayoutReleaseStage({
      status: 'pending_second_approval',
      first_approved_by: 'admin-a',
    })).toBe('second');
  });

  test('withdrawal second stage requires first approver', () => {
    expect(() => deriveWithdrawalStage({
      status: 'pending_second_approval',
      first_approved_by: null,
    })).toThrow();
    expect(deriveWithdrawalStage({
      status: 'pending_second_approval',
      first_approved_by: 'admin-a',
    })).toBe('second');
  });

  test('proof funding cannot confirm second without first', () => {
    expect(deriveProofFundingStage({
      payment_method: 'proof',
      status: 'awaiting_proof_review',
      proof_first_confirmed_by: null,
    })).toBe('first');
    expect(() => assertFirstApprovalPresent(null)).toThrow(expect.objectContaining({
      code: 'lender_first_approval_required',
    }));
    expect(deriveProofFundingStage({
      payment_method: 'proof',
      status: 'awaiting_proof_review',
      proof_first_confirmed_by: 'admin-a',
      proof_second_confirmed_by: null,
    })).toBe('second');
  });
});