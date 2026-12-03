'use strict';

const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const AppError = require('../../utils/appError');
const { assertDistinctAdmins } = require('./dualApproval');
const { recordLenderAudit } = require('./audit');

function cleanReason(reason) {
  const text = String(reason == null ? '' : reason).trim();
  if (text.length < 3) throw new AppError('A rejection reason is required.', 400, 'validation_failed');
  if (text.length > 1000) throw new AppError('Rejection reason is too long.', 400, 'validation_failed');
  return text;
}

/** Reject a payout release; the scheduled payout returns to the due queue so it can be re-queued. */
async function rejectPayoutRelease({ releaseId, actorId, reason }) {
  const why = cleanReason(reason);
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM lender_payout_releases WHERE id = $1 FOR UPDATE', [releaseId]);
    const release = rows[0];
    if (!release) throw new AppError('Payout release not found.', 404, 'not_found');
    if (!['pending_first_approval', 'pending_second_approval'].includes(release.status)) {
      throw new AppError('Payout release is not awaiting approval.', 409, 'lender_approval_wrong_state');
    }
    const { rows: pRows } = await client.query(
      `SELECT sp.id, c.lender_user_id
         FROM lender_scheduled_payouts sp
         JOIN lender_commitments c ON c.id = sp.commitment_id
        WHERE sp.id = $1 FOR UPDATE`,
      [release.scheduled_payout_id],
    );
    assertDistinctAdmins(pRows[0]?.lender_user_id, actorId);
    assertDistinctAdmins(release.first_approved_by, actorId);
    const { rows: updated } = await client.query(
      `UPDATE lender_payout_releases
          SET status = 'rejected', reject_reason = $2, rejected_by = $3, rejected_at = NOW()
        WHERE id = $1 AND status IN ('pending_first_approval', 'pending_second_approval')
        RETURNING *`,
      [releaseId, why, actorId],
    );
    if (!updated[0]) throw new AppError('Payout release is not awaiting approval.', 409, 'lender_approval_wrong_state');
    await client.query(
      `UPDATE lender_scheduled_payouts SET status = 'scheduled'
        WHERE id = $1 AND status = 'pending_release'`,
      [release.scheduled_payout_id],
    );
    await recordLenderAudit(client, {
      eventType: 'lender_payout_release_rejected',
      entityType: 'lender_payout_release',
      entityId: releaseId,
      actorUserId: actorId,
      payload: { scheduledPayoutId: release.scheduled_payout_id, reason: why },
    });
    return updated[0];
  }, 'lender_payout_release_reject');
}

async function rejectWithdrawal({ withdrawalId, actorId, reason }) {
  const why = cleanReason(reason);
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM lender_withdrawal_requests WHERE id = $1 FOR UPDATE', [withdrawalId]);
    const row = rows[0];
    if (!row) throw new AppError('Withdrawal not found.', 404, 'not_found');
    if (!['notice_period', 'pending_first_approval', 'pending_second_approval'].includes(row.status)) {
      throw new AppError('Withdrawal is not awaiting approval.', 409, 'lender_approval_wrong_state');
    }
    assertDistinctAdmins(row.lender_user_id, actorId);
    assertDistinctAdmins(row.first_approved_by, actorId);
    const { rows: updated } = await client.query(
      `UPDATE lender_withdrawal_requests
          SET status = 'rejected', reject_reason = $2, rejected_by = $3, rejected_at = NOW()
        WHERE id = $1 AND status IN ('notice_period', 'pending_first_approval', 'pending_second_approval')
        RETURNING *`,
      [withdrawalId, why, actorId],
    );
    if (!updated[0]) throw new AppError('Withdrawal is not awaiting approval.', 409, 'lender_approval_wrong_state');
    await recordLenderAudit(client, {
      eventType: 'lender_withdrawal_rejected',
      entityType: 'lender_withdrawal',
      entityId: withdrawalId,
      actorUserId: actorId,
      payload: { amountCents: row.amount_cents, reason: why },
    });
    return updated[0];
  }, 'lender_withdrawal_reject');
}

/** Reject a proof-of-payment commitment; the raise reservation is released. */
async function rejectProofFunding({ commitmentId, actorId, reason }) {
  const why = cleanReason(reason);
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM lender_commitments WHERE id = $1 FOR UPDATE', [commitmentId]);
    const c = rows[0];
    if (!c) throw new AppError('Commitment not found.', 404, 'not_found');
    if (c.payment_method !== 'proof' || c.status !== 'awaiting_proof_review') {
      throw new AppError('Commitment is not awaiting proof review.', 409, 'lender_commitment_not_confirmable');
    }
    assertDistinctAdmins(c.lender_user_id, actorId);
    assertDistinctAdmins(c.proof_first_confirmed_by, actorId);
    const { rows: updated } = await client.query(
      `UPDATE lender_commitments
          SET status = 'failed', failure_code = 'proof_rejected', failure_reason = $2,
              proof_rejected_by = $3, proof_rejected_at = NOW(), proof_reject_reason = $2,
              updated_at = NOW()
        WHERE id = $1 AND status = 'awaiting_proof_review'
        RETURNING *`,
      [commitmentId, why, actorId],
    );
    if (!updated[0]) throw new AppError('Commitment is not awaiting proof review.', 409, 'lender_approval_wrong_state');
    await client.query(
      `UPDATE lender_raises SET reserved_cents = GREATEST(0, reserved_cents - $2), updated_at = NOW() WHERE id = $1`,
      [c.raise_id, c.amount_cents],
    );
    await recordLenderAudit(client, {
      eventType: 'lender_proof_rejected',
      entityType: 'lender_commitment',
      entityId: commitmentId,
      actorUserId: actorId,
      payload: { amountCents: c.amount_cents, reason: why },
    });
    return updated[0];
  }, 'lender_proof_reject');
}

module.exports = { rejectPayoutRelease, rejectWithdrawal, rejectProofFunding, cleanReason };
