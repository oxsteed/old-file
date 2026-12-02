'use strict';

const AppError = require('../../utils/appError');

function assertDistinctAdmins(makerId, checkerId, code = 'lender_self_approval_forbidden') {
  if (makerId != null && checkerId != null && String(makerId) === String(checkerId)) {
    throw new AppError('A second, different administrator must approve this action.', 403, code);
  }
}

/** Reject second-stage approval when the first approver was never recorded. */
function assertFirstApprovalPresent(firstApproverId, code = 'lender_first_approval_required') {
  if (firstApproverId == null || firstApproverId === '') {
    throw new AppError('First administrator approval is required before the second.', 409, code);
  }
}

/**
 * Resolve which approval stage applies from the row state (client cannot skip first).
 * @returns {'first'|'second'}
 */
function resolveDualApprovalStage(record, {
  pendingFirstStatuses,
  pendingSecondStatuses,
  firstField = 'first_approved_by',
}) {
  const status = record?.status;
  if (pendingSecondStatuses.includes(status) && record[firstField] != null) {
    return 'second';
  }
  if (pendingFirstStatuses.includes(status)) {
    return 'first';
  }
  throw new AppError('This item is not awaiting approval.', 409, 'lender_approval_wrong_state');
}

function derivePayoutReleaseStage(release) {
  if (!release) throw new AppError('Payout release not found.', 404, 'not_found');
  if (release.status === 'pending_first_approval') return 'first';
  if (release.status === 'pending_second_approval' && release.first_approved_by != null) return 'second';
  throw new AppError('Payout release is not awaiting approval.', 409, 'lender_approval_wrong_state');
}

function deriveWithdrawalStage(row) {
  if (!row) throw new AppError('Withdrawal not found.', 404, 'not_found');
  if (row.status === 'notice_period' || row.status === 'pending_first_approval') return 'first';
  if (row.status === 'pending_second_approval' && row.first_approved_by != null) return 'second';
  throw new AppError('Withdrawal is not awaiting approval.', 409, 'lender_approval_wrong_state');
}

function deriveProofFundingStage(commitment) {
  if (!commitment || commitment.payment_method !== 'proof') {
    throw new AppError('Commitment is not a proof funding item.', 409, 'lender_commitment_not_confirmable');
  }
  if (commitment.status !== 'awaiting_proof_review') {
    throw new AppError('Commitment is not awaiting proof confirmation.', 409, 'lender_commitment_not_confirmable');
  }
  if (!commitment.proof_first_confirmed_by) return 'first';
  if (!commitment.proof_second_confirmed_by) return 'second';
  throw new AppError('Proof confirmation is already complete.', 409, 'lender_approval_wrong_state');
}

module.exports = {
  assertDistinctAdmins,
  assertFirstApprovalPresent,
  resolveDualApprovalStage,
  derivePayoutReleaseStage,
  deriveWithdrawalStage,
  deriveProofFundingStage,
};