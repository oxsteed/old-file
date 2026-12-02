'use strict';

const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const AppError = require('../../utils/appError');
const { assertDistinctAdmins, deriveWithdrawalStage } = require('./dualApproval');
const { recordLenderAudit } = require('./audit');

const NOTICE_DAYS = 30;

async function requestWithdrawal({
  lenderUserId,
  commitmentId,
  kind,
  amountCents,
  idempotencyKey,
}) {
  return withTransaction(pool, async (client) => {
    const scopedKey = `${lenderUserId}:${idempotencyKey}`;
    const existing = await client.query(
      'SELECT id FROM lender_withdrawal_requests WHERE idempotency_key = $1',
      [scopedKey],
    );
    if (existing.rows[0]) return existing.rows[0];

    let scheduledPayoutId = null;
    if (commitmentId) {
      const { rows: cRows } = await client.query(
        `SELECT id, lender_user_id, amount_cents, status FROM lender_commitments WHERE id = $1 FOR UPDATE`,
        [commitmentId],
      );
      const commitment = cRows[0];
      if (!commitment || String(commitment.lender_user_id) !== String(lenderUserId)) {
        throw new AppError('Commitment not found.', 404, 'not_found');
      }
      if (commitment.status !== 'active') {
        throw new AppError('Commitment is not active.', 409, 'lender_commitment_not_active');
      }
      if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > Number(commitment.amount_cents)) {
        throw new AppError('Withdrawal amount is invalid.', 400, 'validation_failed');
      }
      const { rows: principalPayout } = await client.query(
        `SELECT id, due_date FROM lender_scheduled_payouts
          WHERE commitment_id = $1 AND kind = 'principal' AND status IN ('scheduled', 'pending_release')
          LIMIT 1`,
        [commitmentId],
      );
      scheduledPayoutId = principalPayout[0]?.id || null;
      if (kind === 'maturity' && principalPayout[0] && new Date(principalPayout[0].due_date) > new Date()) {
        throw new AppError('Maturity withdrawal is not available before the principal due date.', 409, 'lender_withdrawal_premature');
      }
    } else if (!Number.isInteger(amountCents) || amountCents <= 0) {
      throw new AppError('Withdrawal amount is required.', 400, 'validation_failed');
    }

    const earliest = new Date();
    earliest.setUTCDate(earliest.getUTCDate() + NOTICE_DAYS);

    const { rows } = await client.query(
      `INSERT INTO lender_withdrawal_requests (
         lender_user_id, commitment_id, kind, amount_cents, status,
         notice_started_at, earliest_release_at, idempotency_key, scheduled_payout_id
       ) VALUES ($1, $2, $3, $4, 'notice_period', NOW(), $5, $6, $7)
       RETURNING *`,
      [lenderUserId, commitmentId || null, kind, amountCents, earliest, scopedKey, scheduledPayoutId],
    );
    await recordLenderAudit(client, {
      eventType: 'lender_withdrawal_requested',
      entityType: 'lender_withdrawal',
      entityId: rows[0].id,
      actorUserId: lenderUserId,
      payload: { kind, amountCents },
    });
    return rows[0];
  }, 'lender_withdrawal_request');
}

async function approveWithdrawal({ withdrawalId, approverId }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM lender_withdrawal_requests WHERE id = $1 FOR UPDATE', [withdrawalId]);
    const row = rows[0];
    if (!row) throw new AppError('Withdrawal not found.', 404, 'not_found');
    if (['released', 'rejected', 'cancelled'].includes(row.status)) {
      throw new AppError('Withdrawal is closed.', 409, 'lender_approval_wrong_state');
    }
    if (new Date(row.earliest_release_at) > new Date()) {
      throw new AppError('The 30-day notice period has not ended.', 409, 'lender_withdrawal_notice_active');
    }
    const stage = deriveWithdrawalStage(row);

    if (stage === 'first') {
      assertDistinctAdmins(row.lender_user_id, approverId);
      const { rows: updated } = await client.query(
        `UPDATE lender_withdrawal_requests
            SET first_approved_by = $2,
                first_approved_at = NOW(),
                status = 'pending_second_approval'
          WHERE id = $1 AND status IN ('notice_period', 'pending_first_approval')
          RETURNING *`,
        [withdrawalId, approverId],
      );
      if (!updated[0]) throw new AppError('Withdrawal is not awaiting first approval.', 409, 'lender_approval_wrong_state');
      return updated[0];
    }

    assertDistinctAdmins(row.lender_user_id, approverId);
    assertDistinctAdmins(row.first_approved_by, approverId);
    const { rows: updated } = await client.query(
      `UPDATE lender_withdrawal_requests
          SET second_approved_by = $2,
              second_approved_at = NOW(),
              status = 'released',
              released_at = NOW()
        WHERE id = $1
          AND status = 'pending_second_approval'
          AND first_approved_by IS NOT NULL
        RETURNING *`,
      [withdrawalId, approverId],
    );
    if (!updated[0]) {
      throw new AppError('First administrator approval is required before the second.', 409, 'lender_first_approval_required');
    }
    await recordLenderAudit(client, {
      eventType: 'lender_withdrawal_released',
      entityType: 'lender_withdrawal',
      entityId: withdrawalId,
      actorUserId: approverId,
      payload: { amountCents: row.amount_cents },
    });
    if (row.commitment_id) {
      await client.query(
        `UPDATE lender_scheduled_payouts SET status = 'cancelled'
          WHERE commitment_id = $1 AND status IN ('scheduled', 'pending_release')`,
        [row.commitment_id],
      );
      await client.query(
        `UPDATE lender_commitments SET status = 'matured', updated_at = NOW()
          WHERE id = $1 AND status = 'active'`,
        [row.commitment_id],
      );
    }
    return updated[0];
  }, 'lender_withdrawal_approve');
}

module.exports = { requestWithdrawal, approveWithdrawal, NOTICE_DAYS };