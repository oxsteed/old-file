'use strict';

const { userContactRead } = require('../security/userContactRead');
const OPENER_CONTACT = [{alias:'u_op',prefix:'dispute_opener',fields:{email:'opened_by_email'},deleted:'null'}];

/**
 * Shared dispute read model (review P3-817, P3-820).
 *
 * The dispute pages render job_title, job_amount, against_user_name,
 * evidence_deadline and evidence/message counts; the API used to return
 * none of them. Every dispute read goes through this select so customer,
 * helper and admin views stay in step.
 *
 * G18-A1: the party view is the default and is internal-notes-free. The
 * opener's email and the admin notes (also aliased resolution_notes) are
 * staff-only: they are selected only for the explicit admin view, and
 * presentDisputeRow strips them from any row handed to a party (d.*
 * carries admin_notes itself, so the select alone cannot hide it).
 */

function evidenceWindowDays() {
  const n = Number.parseInt(process.env.DISPUTE_EVIDENCE_WINDOW_DAYS || '7', 10);
  return Number.isInteger(n) && n > 0 && n <= 90 ? n : 7;
}

const DISPUTE_VIEW_FROM = `
  FROM disputes d
  LEFT JOIN jobs j ON j.id = d.job_id
  LEFT JOIN payments p ON p.id = COALESCE(
    d.payment_id,
    (SELECT id FROM payments WHERE job_id = d.job_id ORDER BY id DESC LIMIT 1)
  )
  LEFT JOIN users u_op ON u_op.id = d.opened_by
  LEFT JOIN users u_against ON u_against.id = COALESCE(
    d.against_user,
    CASE WHEN d.opened_by = j.client_id THEN j.assigned_helper_id ELSE j.client_id END
  )
  LEFT JOIN users u_res ON u_res.id = d.resolved_by`;

function disputeViewSelect({ admin = false } = {}) {
  const days = evidenceWindowDays();
  return `
    d.*,
    j.title AS job_title,
    COALESCE(p.amount, j.final_price, j.job_value) AS job_amount,
    j.client_id,
    j.assigned_helper_id,
    u_against.id AS against_user_id,
    NULLIF(TRIM(COALESCE(u_against.first_name, '') || ' ' || COALESCE(u_against.last_name, '')), '') AS against_user_name,
    u_against.profile_photo_url AS against_user_avatar,
    u_op.profile_photo_url AS opened_by_avatar,
    u_op.first_name || ' ' || u_op.last_name AS opener_full_name,
    ${admin ? userContactRead.projectJoined(OPENER_CONTACT) : 'NULL AS opened_by_email'},
    u_res.first_name || ' ' || u_res.last_name AS resolved_by_name,
    ${admin ? 'd.admin_notes' : 'NULL'} AS resolution_notes,
    (GREATEST(COALESCE(d.opened_at, d.created_at), d.reopened_at) + INTERVAL '${days} days') AS evidence_deadline,
    (SELECT COUNT(*) FROM dispute_evidence de WHERE de.dispute_id = d.id)::int AS evidence_count,
    (SELECT COUNT(*) FROM dispute_messages dm WHERE dm.dispute_id = d.id AND dm.is_admin_only = FALSE)::int AS message_count`;
}

/** SQL predicate: $n is a party to the dispute (opener, accused, or job party). */
function partyPredicate(param) {
  return `(d.opened_by = ${param} OR d.against_user = ${param}
           OR j.client_id = ${param} OR j.assigned_helper_id = ${param})`;
}

/** In-memory check for a dispute row joined with its job. */
function isDisputeParty(row, userId) {
  if (!row || !userId) return false;
  const id = String(userId);
  return [row.opened_by, row.against_user, row.client_id, row.assigned_helper_id]
    .some((v) => v != null && String(v) === id);
}

/**
 * SQL predicate: $n is an owner/manager of a business owned by the job's
 * client (jobs carry no business_id; the business resolves via the client).
 * G-21: the owning business's team may read the dispute and submit
 * evidence. Resolution stays admin-only; dispute messages stay party-only.
 * Used with the jobs join (alias j) from DISPUTE_VIEW_FROM.
 */
function businessPartyPredicate(param) {
  return `EXISTS (
    SELECT 1 FROM businesses b
    JOIN business_members bm ON bm.business_id = b.id
    WHERE b.user_id = j.client_id
      AND bm.member_id = ${param}
      AND bm.status = 'active'
      AND bm.role IN ('manager', 'owner')
  )`;
}

/**
 * G18-A1: shape a dispute row for its audience. Parties (and business
 * readers) never receive admin_notes, resolution_notes or the opener's
 * email, whatever the query selected; admins keep the full row.
 */
function presentDisputeRow(row, { admin = false } = {}) {
  if (!row) return row;
  if (admin) {
    // The source-off staff view historically returned the exact row object.
    // Preserve that contract only when no contact metadata needs removal.
    if (!userContactRead.encrypted && !Object.keys(row).some(key =>
      key.startsWith('__uc_') || ['email_encrypted','email_blind_index','phone_encrypted','phone_blind_index'].includes(key))) return row;
    return userContactRead.hydrateJoined(row, OPENER_CONTACT);
  }
  // A party must never receive accidentally projected contact metadata.
  if (Object.keys(row).some(key => key.startsWith('__uc_'))) throw new Error('Unexpected dispute contact projection');
  const { admin_notes, resolution_notes, opened_by_email, ...partyRow } = row;
  return partyRow;
}

/**
 * G18-A4: the evidence deadline for a dispute row, mirroring the SQL
 * evidence_deadline above. A reopen (admin reopen or approved appeal)
 * starts a fresh window; the original open starts the first one.
 */
function evidenceDeadlineFor(row) {
  if (!row) return null;
  const starts = [row.opened_at, row.created_at, row.reopened_at]
    .map((v) => (v ? new Date(v).getTime() : NaN))
    .filter((v) => Number.isFinite(v));
  if (!starts.length) return null;
  return new Date(Math.max(...starts) + evidenceWindowDays() * 24 * 60 * 60 * 1000);
}

module.exports = { DISPUTE_VIEW_FROM, disputeViewSelect, partyPredicate, isDisputeParty, businessPartyPredicate, evidenceWindowDays, presentDisputeRow, evidenceDeadlineFor };
