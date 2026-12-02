'use strict';

const pool = require('../../db');
const { mintProofDownloadUrl } = require('./proofUploadService');

async function getOversightSnapshot() {
  const [
    raises,
    fundingQueue,
    duePayoutQueue,
    payoutQueue,
    withdrawalQueue,
    inviteQueue,
    openRaises,
  ] = await Promise.all([
    pool.query(
      `SELECT status, COUNT(*)::int AS count,
              COALESCE(SUM(funded_cents), 0)::bigint AS funded_cents,
              COALESCE(SUM(reserved_cents), 0)::bigint AS reserved_cents,
              COALESCE(SUM(goal_cents), 0)::bigint AS goal_cents
         FROM lender_raises
        GROUP BY status`,
    ),
    pool.query(
      `SELECT c.id, c.raise_id, c.lender_user_id, c.amount_cents, c.status, c.proof_submitted_at,
              c.proof_first_confirmed_by, c.proof_reference, c.proof_storage_key
         FROM lender_commitments c
        WHERE c.status = 'awaiting_proof_review'
        ORDER BY c.proof_submitted_at ASC NULLS LAST
        LIMIT 100`,
    ),
    pool.query(
      `SELECT sp.id, sp.commitment_id, sp.due_date, sp.amount_cents, sp.kind, sp.status,
              c.lender_user_id, r.title AS raise_title
         FROM lender_scheduled_payouts sp
         JOIN lender_commitments c ON c.id = sp.commitment_id
         JOIN lender_raises r ON r.id = c.raise_id
        WHERE sp.status = 'scheduled'
          AND sp.due_date <= CURRENT_DATE
        ORDER BY sp.due_date ASC
        LIMIT 100`,
    ),
    pool.query(
      `SELECT pr.*, sp.due_date, sp.amount_cents, sp.kind, sp.id AS scheduled_payout_id
         FROM lender_payout_releases pr
         JOIN lender_scheduled_payouts sp ON sp.id = pr.scheduled_payout_id
        WHERE pr.status IN ('pending_first_approval', 'pending_second_approval')
        ORDER BY sp.due_date ASC
        LIMIT 100`,
    ),
    pool.query(
      `SELECT *
         FROM lender_withdrawal_requests
        WHERE status IN ('notice_period', 'pending_first_approval', 'pending_second_approval')
        ORDER BY earliest_release_at ASC
        LIMIT 100`,
    ),
    pool.query(
      `SELECT id, email, status, created_at, expires_at, created_by, send_approved_by
         FROM lender_invitations
        WHERE status = 'pending_send_approval' AND revoked_at IS NULL
        ORDER BY created_at DESC
        LIMIT 100`,
    ),
    pool.query(
      `SELECT id, title, status, goal_cents, funded_cents, reserved_cents, opened_at
         FROM lender_raises
        WHERE status = 'pending_open_approval'
        ORDER BY created_at DESC
        LIMIT 100`,
    ),
  ]);

  const proofFundingQueue = await Promise.all(
    fundingQueue.rows.map(async (row) => ({
      ...row,
      proofDownloadUrl: await mintProofDownloadUrl(row.proof_storage_key),
    })),
  );

  return {
    raiseSummary: raises.rows,
    proofFundingQueue,
    duePayoutQueue: duePayoutQueue.rows,
    payoutQueue: payoutQueue.rows,
    withdrawalQueue: withdrawalQueue.rows,
    inviteQueue: inviteQueue.rows,
    raiseOpenQueue: openRaises.rows,
  };
}

module.exports = { getOversightSnapshot };