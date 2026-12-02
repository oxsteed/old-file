'use strict';

const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const AppError = require('../../utils/appError');
const { assertDistinctAdmins, derivePayoutReleaseStage } = require('./dualApproval');
const { recordLenderAudit } = require('./audit');
const { notifyLender } = require('./notifications');
const { executePayoutToBank } = require('./stripePayoutRelease');

async function queuePayoutRelease({ scheduledPayoutId, requesterId }) {
  return withTransaction(pool, async (client) => {
    const { rows: payoutRows } = await client.query(
      `SELECT sp.*, c.lender_user_id, c.status AS commitment_status
         FROM lender_scheduled_payouts sp
         JOIN lender_commitments c ON c.id = sp.commitment_id
        WHERE sp.id = $1
        FOR UPDATE`,
      [scheduledPayoutId],
    );
    const payout = payoutRows[0];
    if (!payout) throw new AppError('Scheduled payout not found.', 404, 'not_found');
    if (payout.status !== 'scheduled') {
      throw new AppError('This payout is not queued for release.', 409, 'lender_payout_not_queueable');
    }
    if (payout.commitment_status !== 'active') {
      throw new AppError('Commitment is not active.', 409, 'lender_commitment_not_active');
    }
    if (payout.kind === 'principal') {
      const { rows: wd } = await client.query(
        `SELECT id, status, earliest_release_at
           FROM lender_withdrawal_requests
          WHERE commitment_id = $1
            AND (scheduled_payout_id = $2 OR scheduled_payout_id IS NULL)
            AND status IN ('pending_second_approval', 'released')
          ORDER BY created_at DESC
          LIMIT 1`,
        [payout.commitment_id, scheduledPayoutId],
      );
      if (!wd[0]) {
        throw new AppError('Principal release requires a withdrawal in approval or released.', 409, 'lender_withdrawal_required');
      }
      if (wd[0].status !== 'released' && new Date(wd[0].earliest_release_at) > new Date()) {
        throw new AppError('The 30-day notice period has not ended.', 409, 'lender_withdrawal_notice_active');
      }
    }
    const { rows } = await client.query(
      `INSERT INTO lender_payout_releases (scheduled_payout_id, status, requested_by)
       VALUES ($1, 'pending_first_approval', $2)
       ON CONFLICT (scheduled_payout_id) DO NOTHING
       RETURNING *`,
      [scheduledPayoutId, requesterId],
    );
    if (!rows[0]) {
      const { rows: existing } = await client.query(
        `SELECT * FROM lender_payout_releases WHERE scheduled_payout_id = $1`,
        [scheduledPayoutId],
      );
      return existing[0];
    }
    await client.query(
      `UPDATE lender_scheduled_payouts SET status = 'pending_release'
        WHERE id = $1 AND status = 'scheduled'`,
      [scheduledPayoutId],
    );
    await recordLenderAudit(client, {
      eventType: 'lender_payout_release_queued',
      entityType: 'lender_scheduled_payout',
      entityId: scheduledPayoutId,
      actorUserId: requesterId,
      payload: {},
    });
    return rows[0];
  }, 'lender_payout_release_queue');
}

async function approvePayoutRelease({ releaseId, approverId }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM lender_payout_releases WHERE id = $1 FOR UPDATE', [releaseId]);
    const release = rows[0];
    if (!release) throw new AppError('Payout release not found.', 404, 'not_found');
    const stage = derivePayoutReleaseStage(release);
    if (release.status === 'released' || release.status === 'rejected' || release.status === 'cancelled') {
      throw new AppError('Payout release is closed.', 409, 'lender_approval_wrong_state');
    }

    const { rows: payoutRows } = await client.query(
      `SELECT sp.*, c.lender_user_id, c.status AS commitment_status
         FROM lender_scheduled_payouts sp
         JOIN lender_commitments c ON c.id = sp.commitment_id
        WHERE sp.id = $1 FOR UPDATE`,
      [release.scheduled_payout_id],
    );
    const payout = payoutRows[0];
    if (!payout || payout.commitment_status !== 'active') {
      throw new AppError('Commitment is not active.', 409, 'lender_commitment_not_active');
    }

    if (stage === 'first') {
      assertDistinctAdmins(release.requested_by, approverId);
      assertDistinctAdmins(payout.lender_user_id, approverId);
      const { rows: updated } = await client.query(
        `UPDATE lender_payout_releases
            SET first_approved_by = $2,
                first_approved_at = NOW(),
                status = 'pending_second_approval'
          WHERE id = $1 AND status = 'pending_first_approval'
          RETURNING *`,
        [releaseId, approverId],
      );
      if (!updated[0]) throw new AppError('Payout release is not awaiting first approval.', 409, 'lender_approval_wrong_state');
      return updated[0];
    }

    assertDistinctAdmins(release.requested_by, approverId);
    assertDistinctAdmins(release.first_approved_by, approverId);
    assertDistinctAdmins(payout.lender_user_id, approverId);
    const { rows: updated } = await client.query(
      `UPDATE lender_payout_releases
          SET second_approved_by = $2,
              second_approved_at = NOW(),
              status = 'released',
              released_at = NOW()
        WHERE id = $1
          AND status = 'pending_second_approval'
          AND first_approved_by IS NOT NULL
        RETURNING *`,
      [releaseId, approverId],
    );
    if (!updated[0]) {
      throw new AppError('First administrator approval is required before the second.', 409, 'lender_first_approval_required');
    }
    await client.query(
      `UPDATE lender_scheduled_payouts SET status = 'released'
        WHERE id = $1 AND status IN ('scheduled', 'pending_release')`,
      [release.scheduled_payout_id],
    );
    await recordLenderAudit(client, {
      eventType: 'lender_payout_released',
      entityType: 'lender_scheduled_payout',
      entityId: release.scheduled_payout_id,
      actorUserId: approverId,
      payload: { amountCents: payout?.amount_cents },
    });
    await executePayoutToBank(client, {
      lenderUserId: payout.lender_user_id,
      amountCents: payout.amount_cents,
      releaseId,
    });
    if (payout?.lender_user_id) {
      await notifyLender(payout.lender_user_id, 'lender_payout_released', {
        context: {
          scheduledPayoutId: release.scheduled_payout_id,
          commitmentId: payout.commitment_id,
          userId: payout.lender_user_id,
          linkUrl: '/lender/dashboard',
        },
      });
    }
    return updated[0];
  }, 'lender_payout_release');
}

module.exports = { queuePayoutRelease, approvePayoutRelease };