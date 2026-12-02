'use strict';

const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const payoutService = require('./payoutService');

const RESERVATION_TTL_HOURS = Number(process.env.LENDER_RESERVATION_TTL_HOURS || 48);

async function expireStaleReservations({ limit = 200 } = {}) {
  const { rows } = await pool.query(
    `SELECT c.id, c.raise_id, c.amount_cents, c.status
       FROM lender_commitments c
       JOIN lender_raises r ON r.id = c.raise_id
      WHERE c.status IN ('reserved', 'awaiting_proof_review', 'pending_payment')
        AND c.created_at < NOW() - ($1::text || ' hours')::interval
        AND r.status IN ('open', 'fully_funded')
      ORDER BY c.created_at ASC
      LIMIT $2
      FOR UPDATE SKIP LOCKED`,
    [RESERVATION_TTL_HOURS, limit],
  );
  let count = 0;
  for (const row of rows) {
    // eslint-disable-next-line no-await-in-loop
    await withTransaction(pool, async (client) => {
      await client.query(
        `UPDATE lender_commitments SET status = 'cancelled', updated_at = NOW() WHERE id = $1 AND status = ANY($2)`,
        [row.id, ['reserved', 'awaiting_proof_review', 'pending_payment']],
      );
      await client.query(
        `UPDATE lender_raises SET reserved_cents = GREATEST(0, reserved_cents - $2), updated_at = NOW() WHERE id = $1`,
        [row.raise_id, row.amount_cents],
      );
    }, 'lender_expire_reservation');
    count += 1;
  }
  return { expired: count };
}

async function expireInvitations({ limit = 500 } = {}) {
  const { rowCount } = await pool.query(
    `WITH doomed AS (
       SELECT id FROM lender_invitations
        WHERE status IN ('pending_send_approval', 'approved_to_send', 'sent')
          AND expires_at <= NOW()
          AND consumed_at IS NULL
          AND revoked_at IS NULL
        ORDER BY expires_at ASC
        LIMIT $1
     )
     UPDATE lender_invitations li
        SET status = 'expired'
       FROM doomed d
      WHERE li.id = d.id`,
    [limit],
  );
  return { expired: rowCount || 0 };
}

async function sweepDueInterestPayouts({ limit = 100, requesterId = process.env.LENDER_PAYOUT_WORKER_REQUESTER_ID || null } = {}) {
  if (!requesterId) return { queued: 0, skipped: true };
  const { rows } = await pool.query(
    `SELECT sp.id
       FROM lender_scheduled_payouts sp
       JOIN lender_commitments c ON c.id = sp.commitment_id
      WHERE sp.status = 'scheduled'
        AND sp.kind = 'interest'
        AND sp.due_date <= CURRENT_DATE
      ORDER BY sp.due_date ASC
      LIMIT $1`,
    [limit],
  );
  let queued = 0;
  for (const row of rows) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await payoutService.queuePayoutRelease({ scheduledPayoutId: row.id, requesterId });
      queued += 1;
    } catch {
      // skip rows that fail principal/withdrawal guards
    }
  }
  return { queued };
}

async function matureCommitments({ limit = 200 } = {}) {
  const { rowCount } = await pool.query(
    `WITH ready AS (
       SELECT c.id
         FROM lender_commitments c
        WHERE c.status = 'active'
          AND NOT EXISTS (
            SELECT 1 FROM lender_scheduled_payouts sp
             WHERE sp.commitment_id = c.id
               AND sp.status IN ('scheduled', 'pending_release')
          )
          AND EXISTS (
            SELECT 1 FROM lender_scheduled_payouts sp2
             WHERE sp2.commitment_id = c.id AND sp2.kind = 'principal'
          )
        LIMIT $1
     )
     UPDATE lender_commitments c
        SET status = 'matured', updated_at = NOW()
       FROM ready r
      WHERE c.id = r.id`,
    [limit],
  );
  return { matured: rowCount || 0 };
}

module.exports = {
  expireStaleReservations,
  expireInvitations,
  sweepDueInterestPayouts,
  matureCommitments,
};