'use strict';

const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const AppError = require('../../utils/appError');
const { assertDistinctAdmins, deriveWithdrawalStage } = require('./dualApproval');
const { recordLenderAudit } = require('./audit');
const { notifyLender } = require('./notifications');
const { executeWithdrawalTransfer } = require('./stripePayoutRelease');

const NOTICE_DAYS = 30;

async function requestWithdrawal({
  lenderUserId,
  commitmentId,
  kind,
  amountCents,
  idempotencyKey,
}) {
  let notifyAfter = null;
  const row = await withTransaction(pool, async (client) => {
    const scopedKey = `${lenderUserId}:${idempotencyKey}`;
    const existing = await client.query(
      'SELECT * FROM lender_withdrawal_requests WHERE idempotency_key = $1',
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
      const { rows: openWd } = await client.query(
        `SELECT id FROM lender_withdrawal_requests
          WHERE commitment_id = $1
            AND status NOT IN ('released', 'rejected', 'cancelled')`,
        [commitmentId],
      );
      if (openWd[0]) {
        throw new AppError('A withdrawal is already in progress for this commitment.', 409, 'lender_withdrawal_in_progress');
      }
      const { rows: principalPayout } = await client.query(
        `SELECT id, due_date FROM lender_scheduled_payouts
          WHERE commitment_id = $1 AND kind = 'principal' AND status IN ('scheduled', 'pending_release')
          LIMIT 1`,
        [commitmentId],
      );
      scheduledPayoutId = principalPayout[0]?.id || null;
      const normalizedKind = kind === 'maturity' ? 'maturity' : 'early';
      if (normalizedKind === 'maturity' && principalPayout[0] && new Date(principalPayout[0].due_date) > new Date()) {
        throw new AppError('Maturity withdrawal is not available before the principal due date.', 409, 'lender_withdrawal_premature');
      }
      if (normalizedKind === 'early' && amountCents > Number(commitment.amount_cents)) {
        throw new AppError('Withdrawal amount is invalid.', 400, 'validation_failed');
      }
      kind = normalizedKind;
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
    notifyAfter = { userId: lenderUserId, withdrawalId: rows[0].id, amountCents };
    return rows[0];
  }, 'lender_withdrawal_request');
  if (notifyAfter) {
    await notifyLender(notifyAfter.userId, 'lender_withdrawal_requested', {
      context: {
        withdrawalId: notifyAfter.withdrawalId,
        amountCents: notifyAfter.amountCents,
        linkUrl: '/lender/dashboard',
        idempotencyKey: `lender_withdrawal_requested:${notifyAfter.withdrawalId}`,
      },
    });
  }
  return row;
}

async function approveWithdrawal({ withdrawalId, approverId }) {
  let notifyAfter = null;
  const result = await withTransaction(pool, async (client) => {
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
      await recordLenderAudit(client, {
        eventType: 'lender_withdrawal_first_approved',
        entityType: 'lender_withdrawal',
        entityId: withdrawalId,
        actorUserId: approverId,
        payload: { amountCents: row.amount_cents },
      });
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

    if (row.commitment_id) {
      const { rows: cRows } = await client.query(
        'SELECT * FROM lender_commitments WHERE id = $1 FOR UPDATE',
        [row.commitment_id],
      );
      const commitment = cRows[0];
      const withdrawCents = Number(row.amount_cents);
      const isFull = withdrawCents >= Number(commitment.amount_cents);

      await client.query(
        `UPDATE lender_scheduled_payouts SET status = 'cancelled'
          WHERE commitment_id = $1 AND kind = 'interest' AND status IN ('scheduled', 'pending_release')`,
        [row.commitment_id],
      );

      if (isFull) {
        if (row.scheduled_payout_id) {
          await client.query(
            `UPDATE lender_scheduled_payouts SET status = 'released'
              WHERE id = $1 AND status IN ('scheduled', 'pending_release')`,
            [row.scheduled_payout_id],
          );
        } else {
          await client.query(
            `UPDATE lender_scheduled_payouts SET status = 'released'
              WHERE commitment_id = $1 AND kind = 'principal' AND status IN ('scheduled', 'pending_release')`,
            [row.commitment_id],
          );
        }
      } else {
        await client.query(
          `UPDATE lender_scheduled_payouts
              SET amount_cents = GREATEST(0, amount_cents - $2)
            WHERE commitment_id = $1 AND kind = 'principal' AND status IN ('scheduled', 'pending_release')`,
          [row.commitment_id, withdrawCents],
        );
      }

      const { rows: raiseRows } = await client.query(
        'SELECT * FROM lender_raises WHERE id = $1 FOR UPDATE',
        [commitment.raise_id],
      );
      const raise = raiseRows[0];
      await client.query(
        `UPDATE lender_raises
            SET funded_cents = GREATEST(0, funded_cents - $2),
                status = CASE
                  WHEN status = 'fully_funded' AND funded_cents - $2 < goal_cents THEN 'open'
                  ELSE status
                END,
                updated_at = NOW()
          WHERE id = $1`,
        [raise.id, withdrawCents],
      );

      if (isFull) {
        await client.query(
          `UPDATE lender_commitments SET status = 'matured', updated_at = NOW()
            WHERE id = $1 AND status = 'active'`,
          [row.commitment_id],
        );
      } else {
        await client.query(
          `UPDATE lender_commitments
              SET amount_cents = amount_cents - $2,
                  status = 'active',
                  updated_at = NOW()
            WHERE id = $1 AND status = 'active'`,
          [row.commitment_id, withdrawCents],
        );
      }
    }

    await executeWithdrawalTransfer(client, {
      lenderUserId: row.lender_user_id,
      amountCents: row.amount_cents,
      withdrawalId,
    });

    await recordLenderAudit(client, {
      eventType: 'lender_withdrawal_released',
      entityType: 'lender_withdrawal',
      entityId: withdrawalId,
      actorUserId: approverId,
      payload: { amountCents: row.amount_cents },
    });
    notifyAfter = {
      userId: row.lender_user_id,
      withdrawalId,
      amountCents: row.amount_cents,
    };
    return updated[0];
  }, 'lender_withdrawal_approve');

  if (notifyAfter) {
    await notifyLender(notifyAfter.userId, 'lender_withdrawal_released', {
      context: {
        withdrawalId: notifyAfter.withdrawalId,
        amountCents: notifyAfter.amountCents,
        linkUrl: '/lender/dashboard',
        idempotencyKey: `lender_withdrawal_released:${notifyAfter.withdrawalId}`,
      },
    });
  }
  return result;
}

module.exports = { requestWithdrawal, approveWithdrawal, NOTICE_DAYS };