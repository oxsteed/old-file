'use strict';
// Job-surface admission for business team members (items 265/271/272/273).
//
// A2/B-6 (2026-12-12 Group 6 audit): admission used to be "any active
// member of the assigned helper's earliest-joined business", with no
// access-expiry check, so every employee of that business could read and
// raise exceptions, read/post internal team notes, read the handoff, and
// (with messages.reply) message the customer on every job the helper
// held. Admission is now scoped to an actual link to this job:
//
//   linked  - the caller is the assignee of a team task on the job, or
//             works the linked business booking (booking helper,
//             appointment assignee, or non-declined appointment crew);
//   manager - the caller owns or manages (role manager) a business the
//             job is linked to (team task / business booking), or a
//             business the assigned helper actively belongs to, and
//             holds jobs.view_all there (owner holds every permission).
//
// Both membership expiry columns (access_valid_until, expires_at) must
// be live, matching ACTIVE_MEMBER in businessOwner/teamCommon. Declined
// crew are not linked. The client and the assigned helper are admitted
// by the callers that treat them as participants (chat, exceptions);
// internal team notes and handoff exclude the client in workCommsService.
const pool = require('../db');
const { getEffectivePermissions } = require('./permissionsService');

const ACTIVE = (alias) => `${alias}.status = 'active' AND ${alias}.member_id IS NOT NULL
  AND (${alias}.access_valid_until IS NULL OR ${alias}.access_valid_until > NOW())
  AND (${alias}.expires_at IS NULL OR ${alias}.expires_at > NOW())`;

// One row per business where the caller is linked to the job or is a
// manager candidate for it. Ordinary members of the helper's business
// produce no row. $1 job id, $2 caller, $3 assigned helper (nullable).
const CANDIDATES_SQL = `
  WITH linked_businesses AS (
    SELECT t.business_id FROM business_team_tasks t
     WHERE t.job_id = $1 AND t.assignee_id = $2
    UNION
    SELECT COALESCE(br.business_id, a.business_id) FROM booking_requests br
      LEFT JOIN business_appointments a ON a.id = br.business_appointment_id
     WHERE br.converted_to_job_id = $1
       AND COALESCE(br.business_id, a.business_id) IS NOT NULL
       AND (br.helper_id = $2 OR a.staff_id = $2
            OR EXISTS (SELECT 1 FROM business_appointment_crew c
                        WHERE c.appointment_id = a.id AND c.user_id = $2
                          AND c.attendance <> 'declined'))
  ),
  manager_businesses AS (
    SELECT business_id FROM business_team_tasks WHERE job_id = $1
    UNION
    SELECT COALESCE(br.business_id, a.business_id) FROM booking_requests br
      LEFT JOIN business_appointments a ON a.id = br.business_appointment_id
     WHERE br.converted_to_job_id = $1
       AND COALESCE(br.business_id, a.business_id) IS NOT NULL
    UNION
    SELECT bm.business_id FROM business_members bm
      JOIN businesses b ON b.id = bm.business_id
     WHERE $3::uuid IS NOT NULL AND bm.member_id = $3 AND ${ACTIVE('bm')}
       AND b.deleted_at IS NULL AND b.is_active = TRUE
  ),
  caller_businesses AS (
    SELECT b.id AS business_id, 'owner' AS role, NULL::bigint AS membership_id
      FROM businesses b
     WHERE b.user_id = $2 AND b.deleted_at IS NULL AND b.is_active = TRUE
    UNION ALL
    SELECT bm.business_id, bm.role, bm.id
      FROM business_members bm JOIN businesses b ON b.id = bm.business_id
     WHERE bm.member_id = $2 AND ${ACTIVE('bm')}
       AND b.deleted_at IS NULL AND b.is_active = TRUE
  )
  SELECT business_id, role, membership_id, linked, manager_candidate FROM (
    SELECT cb.business_id, cb.role, cb.membership_id,
           EXISTS (SELECT 1 FROM linked_businesses l WHERE l.business_id = cb.business_id) AS linked,
           (cb.role IN ('owner', 'manager')
             AND EXISTS (SELECT 1 FROM manager_businesses m WHERE m.business_id = cb.business_id)) AS manager_candidate
      FROM caller_businesses cb
  ) x
  WHERE linked OR manager_candidate`;

async function admissionCandidates(job, userId) {
  const { rows } = await pool.query(CANDIDATES_SQL, [job.id, userId, job.assigned_helper_id || null]);
  return rows;
}

async function permissionsFor(candidate, userId) {
  if (candidate.role === 'owner') return null; // owner holds every permission
  const { permissions } = await getEffectivePermissions({
    businessId: Number(candidate.business_id),
    userId: String(userId),
    role: candidate.role,
    membershipId: candidate.membership_id,
  });
  return permissions;
}

// True when the caller is linked crew/task/booking staff on this job, or
// a manager with jobs.view_all over it. Used for the internal job
// surfaces: exceptions, team notes, handoff. The client is NOT admitted
// here by link alone; callers decide participant access per surface.
async function isJobLinkedBusinessMember(job, userId) {
  if (!job || !userId) return false;
  const candidates = await admissionCandidates(job, userId);
  for (const candidate of candidates) {
    if (candidate.linked) return true;
    if (candidate.manager_candidate) {
      const permissions = await permissionsFor(candidate, userId);
      if (!permissions || permissions.has('jobs.view_all')) return true;
    }
  }
  return false;
}

// True when userId may message on the job's thread: the client, the
// assigned helper, or a linked crew member / manager (jobs.view_all)
// holding messages.reply in the business that links them to the job.
// Scoped to this job only: the caller gains no access to any other job
// or business thread.
async function canCrewMessageJob(job, userId) {
  if (!job || !userId) return false;
  if (String(job.client_id) === String(userId)) return true;
  if (job.assigned_helper_id && String(job.assigned_helper_id) === String(userId)) return true;
  const candidates = await admissionCandidates(job, userId);
  for (const candidate of candidates) {
    const permissions = await permissionsFor(candidate, userId);
    const admitted = candidate.linked
      || (candidate.manager_candidate && (!permissions || permissions.has('jobs.view_all')));
    if (admitted && (!permissions || permissions.has('messages.reply'))) return true;
  }
  return false;
}

// True when userId may read/send in a job-keyed conversation they are not
// a direct party to. queryable is pool or a transaction client.
async function isCrewMessengerForJobConversation(queryable, conversationId, userId) {
  const { rows: [c] } = await queryable.query(
    'SELECT job_id FROM conversations WHERE id = $1', [conversationId]
  );
  if (!c?.job_id) return false;
  const { rows: [job] } = await queryable.query(
    'SELECT id, client_id, assigned_helper_id FROM jobs WHERE id = $1', [c.job_id]
  );
  if (!job) return false;
  return canCrewMessageJob(job, userId);
}

module.exports = { canCrewMessageJob, isCrewMessengerForJobConversation, isJobLinkedBusinessMember };
