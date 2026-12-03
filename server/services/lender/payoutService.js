'use strict';

const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const AppError = require('../../utils/appError');
const { assertDistinctAdmins, derivePayoutReleaseStage } = require('./dualApproval');
const { recordLenderAudit } = require('./audit');
const { notifyLender } = require('./notifications');
const { executePayoutReleaseTransfer } = require('./stripePayoutRelease');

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
      throw new AppError(
        'Principal is released only through the withdrawal approval flow.',
        409,
        'lender_principal_via_withdrawal',
      );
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
        `SELECT * FROM lender_payout_releases WHERE scheduled_payout_id = $1 FOR UPDATE`,
        [scheduledPayoutId],
      );
      if (existing[0]?.status !== 'rejected') return existing[0];
      // A rejected release can be re-queued: reset it for a fresh two-person review.
      const { rows: reopened } = await client.query(
        `UPDATE lender_payout_releases
            SET status = 'pending_first_approval', requested_by = $2,
                first_approved_by = NULL, first_approved_at = NULL,
                second_approved_by = NULL, second_approved_at = NULL,
                rejected_by = NULL, rejected_at = NULL, reject_reason = NULL
          WHERE id = $1 AND status = 'rejected'
          RETURNING *`,
        [existing[0].id, requesterId],
      );
      await client.query(
        `UPDATE lender_scheduled_payouts SET status = 'pending_release'
          WHERE id = $1 AND status = 'scheduled'`,
        [scheduledPayoutId],
      );
      await recordLenderAudit(client, {
        eventType: 'lender_payout_release_requeued',
        entityType: 'lender_scheduled_payout',
        entityId: scheduledPayoutId,
        actorUserId: requesterId,
        payload: {},
      });
      return reopened[0];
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
  let notifyAfter = null;
  const releaseRow = await withTransaction(pool, async (client) => {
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
      await recordLenderAudit(client, {
        eventType: 'lender_payout_release_first_approved',
        entityType: 'lender_payout_release',
        entityId: releaseId,
        actorUserId: approverId,
        payload: { scheduledPayoutId: release.scheduled_payout_id },
      });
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
    await executePayoutReleaseTransfer(client, {
      lenderUserId: payout.lender_user_id,
      amountCents: payout.amount_cents,
      releaseId,
    });
    notifyAfter = payout?.lender_user_id ? {
      userId: payout.lender_user_id,
      scheduledPayoutId: release.scheduled_payout_id,
      commitmentId: payout.commitment_id,
    } : null;
    return updated[0];
  }, 'lender_payout_release');
  if (notifyAfter) {
    await notifyLender(notifyAfter.userId, 'lender_payout_released', {
      context: {
        scheduledPayoutId: notifyAfter.scheduledPayoutId,
        commitmentId: notifyAfter.commitmentId,
        userId: notifyAfter.userId,
        linkUrl: '/lender/dashboard',
        idempotencyKey: `lender_payout_released:${notifyAfter.scheduledPayoutId}`,
      },
    });
  }
  return releaseRow;
}

module.exports = { queuePayoutRelease, approvePayoutRelease };