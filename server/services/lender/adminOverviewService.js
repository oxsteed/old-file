'use strict';
const { userContactRead:contactRead }=require('../../security/userContactRead');
const fundingContact=[{alias:'lu',prefix:'lender',fields:{email:'lender_email'},deleted:'null'}];
const lenderContact=[{alias:'u',prefix:'lender',fields:{email:'email'},deleted:'null'}];

const pool = require('../../db');
const encryption=require('../../security/lenderProofUploadEncryption');
const { mintProofDownloadUrl,presentCommitment } = require('./proofUploadService');

const NAME = (alias) => `NULLIF(TRIM(CONCAT_WS(' ', ${alias}.first_name, ${alias}.last_name)), '')`;

async function getOversightSnapshot() {
  const [
    raises,
    fundingQueue,
    duePayoutQueue,
    payoutQueue,
    withdrawalQueue,
    inviteQueue,
    openRaises,
    lenderStats,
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
              c.proof_first_confirmed_by, c.proof_reference, c.proof_storage_key, c.payment_method,
              ${encryption.READ_LENDER_PROOF?'c.proof_encrypted_storage_key,c.proof_encrypted_payload_format,c.proof_encrypted_at,c.proof_mime_type,c.proof_size_bytes,':''}
              r.title AS raise_title,
              ${NAME('lu')} AS lender_name, ${contactRead.projectJoined(fundingContact)},
              ${NAME('fa')} AS first_approver_name
         FROM lender_commitments c
         JOIN lender_raises r ON r.id = c.raise_id
         LEFT JOIN users lu ON lu.id = c.lender_user_id
         LEFT JOIN users fa ON fa.id = c.proof_first_confirmed_by
        WHERE c.status = 'awaiting_proof_review'
        ORDER BY c.proof_submitted_at ASC NULLS LAST
        LIMIT 100`,
    ),
    pool.query(
      `SELECT sp.id, sp.commitment_id, sp.due_date, sp.amount_cents, sp.kind, sp.status,
              c.lender_user_id, r.title AS raise_title,
              ${NAME('lu')} AS lender_name
         FROM lender_scheduled_payouts sp
         JOIN lender_commitments c ON c.id = sp.commitment_id
         JOIN lender_raises r ON r.id = c.raise_id
         LEFT JOIN users lu ON lu.id = c.lender_user_id
        WHERE sp.status = 'scheduled'
          AND sp.due_date <= CURRENT_DATE
        ORDER BY sp.due_date ASC
        LIMIT 100`,
    ),
    pool.query(
      `SELECT pr.*, sp.due_date, sp.amount_cents, sp.kind, sp.id AS scheduled_payout_id,
              r.title AS raise_title, c.lender_user_id,
              ${NAME('lu')} AS lender_name,
              ${NAME('fa')} AS first_approver_name,
              ${NAME('rq')} AS requested_by_name
         FROM lender_payout_releases pr
         JOIN lender_scheduled_payouts sp ON sp.id = pr.scheduled_payout_id
         JOIN lender_commitments c ON c.id = sp.commitment_id
         JOIN lender_raises r ON r.id = c.raise_id
         LEFT JOIN users lu ON lu.id = c.lender_user_id
         LEFT JOIN users fa ON fa.id = pr.first_approved_by
         LEFT JOIN users rq ON rq.id = pr.requested_by
        WHERE pr.status IN ('pending_first_approval', 'pending_second_approval')
        ORDER BY sp.due_date ASC
        LIMIT 100`,
    ),
    pool.query(
      `SELECT w.*, ${NAME('lu')} AS lender_name, ${NAME('fa')} AS first_approver_name
         FROM lender_withdrawal_requests w
         LEFT JOIN users lu ON lu.id = w.lender_user_id
         LEFT JOIN users fa ON fa.id = w.first_approved_by
        WHERE w.status IN ('notice_period', 'pending_first_approval', 'pending_second_approval')
        ORDER BY w.earliest_release_at ASC
        LIMIT 100`,
    ),
    pool.query(
      `SELECT i.id, i.email, i.status, i.created_at, i.expires_at, i.created_by, i.send_approved_by,
              ${NAME('cb')} AS created_by_name
         FROM lender_invitations i
         LEFT JOIN users cb ON cb.id = i.created_by
        WHERE i.status = 'pending_send_approval' AND i.revoked_at IS NULL
        ORDER BY i.created_at DESC
        LIMIT 100`,
    ),
    pool.query(
      `SELECT r.id, r.title, r.status, r.goal_cents, r.funded_cents, r.reserved_cents, r.opened_at,
              r.created_by, r.open_requested_by, r.open_first_approved_by,
              ${NAME('rq')} AS requested_by_name,
              ${NAME('fa')} AS first_approver_name
         FROM lender_raises r
         LEFT JOIN users rq ON rq.id = COALESCE(r.open_requested_by, r.created_by)
         LEFT JOIN users fa ON fa.id = r.open_first_approved_by
        WHERE r.status = 'pending_open_approval'
        ORDER BY r.created_at DESC
        LIMIT 100`,
    ),
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE status = 'active')::int AS active,
              COUNT(*) FILTER (WHERE status = 'pending_activation')::int AS pending,
              COUNT(*) FILTER (WHERE status = 'suspended')::int AS suspended,
              COUNT(*)::int AS total
         FROM lender_profiles`,
    ),
  ]);

  const proofFundingQueue = await Promise.all(
    fundingQueue.rows.map(async (row) => ({
      ...presentCommitment(contactRead.hydrateJoined(row,fundingContact)),
      ...(encryption.READ_LENDER_PROOF?{proofAuthenticatedDownload:row.payment_method==='proof'&&encryption.metadataReady(row)}:{}),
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
    lenderCounts: lenderStats.rows[0] || { active: 0, pending: 0, suspended: 0, total: 0 },
  };
}

/** Lender directory: profile, Didit status, bank link and active book per lender. */
async function listLenders() {
  const { rows } = await pool.query(
    `SELECT p.user_id, p.status, p.agreement_signed_at, p.bank_account_linked_at,
            p.bank_account_last_four, p.created_at,
            ${contactRead.projectJoined(lenderContact)}, ${NAME('u')} AS name,
            u.didit_status, u.didit_verified_at, u.didit_enforcement_required,
            COALESCE(b.active_cents, 0)::bigint AS active_book_cents,
            COALESCE(b.active_count, 0)::int AS active_commitments
       FROM lender_profiles p
       JOIN users u ON u.id = p.user_id
       LEFT JOIN (
         SELECT lender_user_id,
                SUM(amount_cents) FILTER (WHERE status = 'active') AS active_cents,
                COUNT(*) FILTER (WHERE status = 'active') AS active_count
           FROM lender_commitments
          GROUP BY lender_user_id
       ) b ON b.lender_user_id = p.user_id
      ORDER BY p.created_at DESC
      LIMIT 500`,
  );
  return rows.map(row=>contactRead.hydrateJoined(row,lenderContact));
}

module.exports = { getOversightSnapshot, listLenders };
