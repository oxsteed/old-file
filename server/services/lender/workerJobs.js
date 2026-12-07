'use strict';

const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const payoutService = require('./payoutService');
const { recordIncident } = require('../incidentStore');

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

/**
 * #45 (D-1485): due interest payouts are queued for dual approval. Every
 * row that cannot be queued is recorded in lender_payout_sweep_failures
 * (one open row per scheduled payout, attempts counted) and resolved the
 * next time it queues; nothing is swallowed. With no requester configured
 * the sweep reports `requester_not_configured` and opens an incident when
 * payouts are actually due.
 */
async function sweepDueInterestPayouts({ limit = 100, requesterId = process.env.LENDER_PAYOUT_WORKER_REQUESTER_ID || null } = {}) {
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
  const configured = typeof requesterId === 'string' && requesterId.trim() !== '';
  if (!configured) {
    if (rows.length) {
      await recordIncident({
        type: 'lender_payout_worker_unconfigured',
        severity: 'high',
        message: 'Lender interest payouts are due but no payout requester is configured',
        dedupeKey: 'lender-payout-worker-unconfigured',
        details: { due: rows.length },
      });
    }
    return { queued: 0, failed: 0, due: rows.length, skipped: true, reason: 'requester_not_configured' };
  }
  let queued = 0;
  const failures = [];
  for (const row of rows) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await payoutService.queuePayoutRelease({ scheduledPayoutId: row.id, requesterId: requesterId.trim() });
      queued += 1;
      // eslint-disable-next-line no-await-in-loop
      await pool.query(
        `UPDATE lender_payout_sweep_failures SET resolved_at = NOW()
          WHERE scheduled_payout_id = $1 AND resolved_at IS NULL`,
        [row.id],
      );
    } catch (err) {
      const code = String(err?.code || 'queue_failed').slice(0, 80);
      const message = String(err?.message || 'Queue failed').slice(0, 500);
      failures.push({ scheduledPayoutId: String(row.id), code });
      // eslint-disable-next-line no-await-in-loop
      await pool.query(
        `INSERT INTO lender_payout_sweep_failures (scheduled_payout_id, error_code, error_message)
         VALUES ($1, $2, $3)
         ON CONFLICT (scheduled_payout_id) WHERE resolved_at IS NULL
         DO UPDATE SET attempts = lender_payout_sweep_failures.attempts + 1,
                       error_code = EXCLUDED.error_code,
                       error_message = EXCLUDED.error_message,
                       last_failed_at = NOW()`,
        [row.id, code, message],
      );
    }
  }
  return { queued, failed: failures.length, due: rows.length, failures };
}

/** Open sweep failures for the admin oversight screen. */
async function listSweepFailures({ limit = 100 } = {}) {
  const { rows } = await pool.query(
    `SELECT f.*, sp.due_date, sp.amount_cents, sp.commitment_id
       FROM lender_payout_sweep_failures f
       LEFT JOIN lender_scheduled_payouts sp ON sp.id = f.scheduled_payout_id
      WHERE f.resolved_at IS NULL
      ORDER BY f.last_failed_at DESC
      LIMIT $1`,
    [Math.min(Math.max(Number(limit) || 100, 1), 500)],
  );
  return rows;
}

/**
 * #94 (D-1486): lender jobs report to the Credit worker watchdog so a
 * stopped lender worker raises the same stale-worker alert.
 */
async function withLenderHeartbeat(jobName, fn) {
  const { recordOxsteedCreditWorkerRun, safeResult } = require('../oxsteedCreditWorkerHeartbeat');
  try {
    const result = await fn();
    await recordOxsteedCreditWorkerRun({ jobName, result: typeof safeResult === 'function' ? safeResult(result) : result });
    return result;
  } catch (error) {
    await recordOxsteedCreditWorkerRun({ jobName, error });
    throw error;
  }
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
  listSweepFailures,
  withLenderHeartbeat,
  matureCommitments,
};