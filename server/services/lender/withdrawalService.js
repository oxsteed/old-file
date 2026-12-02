'use strict';

const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const AppError = require('../../utils/appError');
const { assertDistinctAdmins } = require('./dualApproval');
const { recordLenderAudit } = require('./audit');

const NOTICE_DAYS = 30;

async function requestWithdrawal({
  lenderUserId,
  commitmentId,
  kind,
  amountCents,
  idempotencyKey,
}) {
  const existing = await pool.query(
    'SELECT id FROM lender_withdrawal_requests WHERE idempotency_key = $1',
    [idempotencyKey],
  );
  if (existing.rows[0]) return existing.rows[0];

  const earliest = new Date();
  earliest.setUTCDate(earliest.getUTCDate() + NOTICE_DAYS);

  const { rows } = await pool.query(
    `INSERT INTO lender_withdrawal_requests (
       lender_user_id, commitment_id, kind, amount_cents, status,
       notice_started_at, earliest_release_at, idempotency_key
     ) VALUES ($1, $2, $3, $4, 'notice_period', NOW(), $5, $6)
     RETURNING *`,
    [lenderUserId, commitmentId || null, kind, amountCents, earliest, idempotencyKey],
  );
  await recordLenderAudit(null, {
    eventType: 'lender_withdrawal_requested',
    entityType: 'lender_withdrawal',
    entityId: rows[0].id,
    actorUserId: lenderUserId,
    payload: { kind, amountCents },
  });
  return rows[0];
}

async function approveWithdrawal({ withdrawalId, approverId, stage }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM lender_withdrawal_requests WHERE id = $1 FOR UPDATE', [withdrawalId]);
    const row = rows[0];
    if (!row) throw new AppError('Withdrawal not found.', 404, 'not_found');
    if (new Date(row.earliest_release_at) > new Date()) {
      throw new AppError('The 30-day notice period has not ended.', 409, 'lender_withdrawal_notice_active');
    }
    if (stage === 'first') {
      assertDistinctAdmins(row.lender_user_id, approverId);
      const { rows: updated } = await client.query(
        `UPDATE lender_withdrawal_requests
            SET first_approved_by = $2,
                first_approved_at = NOW(),
                status = 'pending_second_approval'
          WHERE id = $1
          RETURNING *`,
        [withdrawalId, approverId],
      );
      return updated[0];
    }
    if (stage === 'second') {
      assertDistinctAdmins(row.lender_user_id, approverId);
      assertDistinctAdmins(row.first_approved_by, approverId);
      const { rows: updated } = await client.query(
        `UPDATE lender_withdrawal_requests
            SET second_approved_by = $2,
                second_approved_at = NOW(),
                status = 'released',
                released_at = NOW()
          WHERE id = $1
          RETURNING *`,
        [withdrawalId, approverId],
      );
      await recordLenderAudit(client, {
        eventType: 'lender_withdrawal_released',
        entityType: 'lender_withdrawal',
        entityId: withdrawalId,
        actorUserId: approverId,
        payload: { amountCents: row.amount_cents },
      });
      return updated[0];
    }
    throw new AppError('Invalid approval stage.', 400, 'validation_failed');
  }, 'lender_withdrawal_approve');
}

module.exports = { requestWithdrawal, approveWithdrawal, NOTICE_DAYS };