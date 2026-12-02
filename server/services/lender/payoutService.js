'use strict';

const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const AppError = require('../../utils/appError');
const { assertDistinctAdmins } = require('./dualApproval');
const { recordLenderAudit } = require('./audit');
const { notifyLender } = require('./notifications');

async function queuePayoutRelease({ scheduledPayoutId, requesterId }) {
  const { rows } = await pool.query(
    `INSERT INTO lender_payout_releases (scheduled_payout_id, status, requested_by)
     VALUES ($1, 'pending_first_approval', $2)
     ON CONFLICT (scheduled_payout_id) DO UPDATE
       SET requested_by = COALESCE(lender_payout_releases.requested_by, EXCLUDED.requested_by)
     RETURNING *`,
    [scheduledPayoutId, requesterId],
  );
  await pool.query(
    `UPDATE lender_scheduled_payouts SET status = 'pending_release' WHERE id = $1`,
    [scheduledPayoutId],
  );
  await recordLenderAudit(null, {
    eventType: 'lender_payout_release_queued',
    entityType: 'lender_scheduled_payout',
    entityId: scheduledPayoutId,
    actorUserId: requesterId,
    payload: {},
  });
  return rows[0];
}

async function approvePayoutRelease({ releaseId, approverId, stage }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM lender_payout_releases WHERE id = $1 FOR UPDATE', [releaseId]);
    const release = rows[0];
    if (!release) throw new AppError('Payout release not found.', 404, 'not_found');

    if (stage === 'first') {
      assertDistinctAdmins(release.requested_by, approverId);
      const { rows: updated } = await client.query(
        `UPDATE lender_payout_releases
            SET first_approved_by = $2,
                first_approved_at = NOW(),
                status = 'pending_second_approval'
          WHERE id = $1
          RETURNING *`,
        [releaseId, approverId],
      );
      return updated[0];
    }
    if (stage === 'second') {
      assertDistinctAdmins(release.requested_by, approverId);
      assertDistinctAdmins(release.first_approved_by, approverId);
      const { rows: payoutRows } = await client.query(
        `SELECT sp.*, c.lender_user_id
           FROM lender_scheduled_payouts sp
           JOIN lender_commitments c ON c.id = sp.commitment_id
          WHERE sp.id = $1`,
        [release.scheduled_payout_id],
      );
      const payout = payoutRows[0];
      const { rows: updated } = await client.query(
        `UPDATE lender_payout_releases
            SET second_approved_by = $2,
                second_approved_at = NOW(),
                status = 'released',
                released_at = NOW()
          WHERE id = $1
          RETURNING *`,
        [releaseId, approverId],
      );
      await client.query(
        `UPDATE lender_scheduled_payouts SET status = 'released' WHERE id = $1`,
        [release.scheduled_payout_id],
      );
      await recordLenderAudit(client, {
        eventType: 'lender_payout_released',
        entityType: 'lender_scheduled_payout',
        entityId: release.scheduled_payout_id,
        actorUserId: approverId,
        payload: { amountCents: payout?.amount_cents },
      });
      if (payout?.lender_user_id) {
        await notifyLender(payout.lender_user_id, 'lender_payout_released', {
          context: { scheduledPayoutId: release.scheduled_payout_id, linkUrl: '/lender/dashboard' },
        });
      }
      return updated[0];
    }
    throw new AppError('Invalid approval stage.', 400, 'validation_failed');
  }, 'lender_payout_release');
}

module.exports = { queuePayoutRelease, approvePayoutRelease };