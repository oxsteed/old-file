'use strict';

// Group 16 Slice 8c (811-815): Get mentoring — mentor profiles and
// matching (811), consent (812), sessions (813), feedback (814),
// reassignment (815).
//
// Verify-first: no mentor model exists anywhere. There is no mentor
// role (user_role is customer/helper/helper_pro/broker/admin/
// super_admin), no instructor/coach flag, and learn_programs carries
// no instructor field. user_skills (migration 039) is a paid
// marketplace listing (hourly_rate, years_exp) — not mentoring — and
// the booking model is money-tied (jobs/escrow tiers) and cannot
// express a free mentoring session. user_consents (migration 001) is
// clickwrap legal consent, not a per-person share grant, and
// access_grants grant capabilities, not access to another person's
// learning data. So this slice adds its own minimal stored models:
// learn_mentors, learner_mentor_consents, learner_mentor_matches,
// learner_mentor_sessions, learner_mentor_feedback (migration
// 20261130071000). Nothing here moves money: sessions are free, and
// no payment, payout, or rail is consulted on any path.
//
// Fail-closed scope (see fail_closed_money_and_scope): a mentor sees
// nothing about a learner until the learner grants a consent, and
// revoking the consent removes access immediately. Every mentor read
// below goes through loadActiveConsent / loadSharedLearnerData; a
// missing or revoked consent is the same 404 as a missing learner.

const pool = require('../db');
const learner = require('./learnerPath');
const training = require('./learnerTraining');

const CONSENT_SCOPES = ['goals', 'baseline', 'submissions', 'progress', 'receipts'];
// D-995 (846): a consent grant expires. The learner picks a duration
// at grant time (30/90/180 days, default 90); expires_at is stored
// on the grant row, and "active" is derived at read time: granted
// and not expired. An expired grant reads as no consent anywhere
// loadActiveConsent is used (shared read, match creation,
// reassignment, submission feedback). Grants made before this change
// have expires_at NULL and never expire (grandfathered).
const CONSENT_DURATIONS = [30, 90, 180];
const DEFAULT_CONSENT_DURATION_DAYS = 90;

function consentIsExpired(row) {
  if (!row || !row.expires_at) return false;
  return new Date(row.expires_at).getTime() <= Date.now();
}
const SUPPORTED_LANGUAGES = learner.SUPPORTED_LANGUAGES;

// A mentor is shown by first name plus last initial only — the
// directory is a learning surface, not a hiring marketplace, and the
// full legal name is not needed to choose a mentor.
function displayName(user) {
  if (!user) return null;
  const first = String(user.first_name || '').trim();
  const last = String(user.last_name || '').trim();
  if (!first) return null;
  return last ? `${first} ${last[0].toUpperCase()}.` : first;
}

function serializeMentorProfile(row, { includeReview = false } = {}) {
  return {
    id: String(row.id),
    mentorId: String(row.user_id),
    displayName: displayName(row),
    bio: row.bio || null,
    skills: Array.isArray(row.skills) ? row.skills.map(String) : [],
    categories: Array.isArray(row.categories) ? row.categories.map(String) : [],
    languages: Array.isArray(row.languages) ? row.languages.map(String) : [],
    isActive: row.is_active === true,
    // D-1301 (24): the directory shows approved profiles only; the
    // status is visible so the owner knows where their profile stands.
    approvalStatus: row.approval_status || 'pending_approval',
    // G16-A24: admin review fields are owner/admin only, never public.
    ...(includeReview ? { reviewedAt: row.reviewed_at || null, reviewNote: row.review_note || null } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mentorProfileSelect() {
  return `SELECT m.*, u.first_name, u.last_name
       FROM learn_mentors m
       JOIN users u ON u.id = m.user_id`;
}

async function loadMentorProfile(client, userId) {
  const { rows } = await client.query(
    `${mentorProfileSelect()} WHERE m.user_id = $1`,
    [userId],
  );
  return rows[0] || null;
}

async function loadActiveMentor(client, userId) {
  // D-1301 (24): only an admin-approved profile is a mentor for matching,
  // consent, and the directory. An unapproved profile is the same 404 as
  // a missing one, so no vetting step can be skipped by guessing an id.
  const { rows } = await client.query(
    `${mentorProfileSelect()} WHERE m.user_id = $1 AND m.is_active = TRUE AND m.approval_status = 'approved'`,
    [userId],
  );
  return rows[0] || null;
}

// The profile without the approval gate: consent reads and revokes are
// about the learner's own grant, so a learner can always inspect or
// revoke a consent even after the mentor's profile leaves the directory.
async function loadMentorProfileForConsent(client, userId) {
  const { rows } = await client.query(
    `${mentorProfileSelect()} WHERE m.user_id = $1 AND m.is_active = TRUE`,
    [userId],
  );
  return rows[0] || null;
}

// ── 811: Mentor matching ────────────────────────────────────────────
// D-893: a mentor is a stored, self-declared profile (learn_mentors),
// one per user. Matching is derived from stored facts — shared skills
// with the learner's baseline 'learning' skills and shared categories
// with the learner's goal category — shown as counts and lists, never
// a score. The directory lists active mentors; the caller never sees
// their own profile in it (the /profile/mine endpoint is for that).
async function listActiveMentors(client, viewerId, filters) {
  const conditions = ['m.is_active = TRUE', "m.approval_status = 'approved'", 'm.user_id <> $1'];
  const params = [viewerId];
  if (filters.skill) {
    params.push(filters.skill);
    conditions.push(`$${params.length} = ANY(m.skills)`);
  }
  if (filters.category) {
    params.push(filters.category);
    conditions.push(`$${params.length} = ANY(m.categories)`);
  }
  if (filters.language) {
    params.push(filters.language);
    conditions.push(`$${params.length} = ANY(m.languages)`);
  }
  const { rows } = await client.query(
    `${mentorProfileSelect()} WHERE ${conditions.join(' AND ')} ORDER BY m.created_at ASC LIMIT 200`,
    params,
  );
  return rows;
}

async function suggestMentors(client, learnerId) {
  const [goal, baselineRows, mentors] = await Promise.all([
    learner.loadCurrentGoal(client, learnerId),
    learner.loadBaseline(client, learnerId),
    listActiveMentors(client, learnerId, {}),
  ]);
  const learningSkills = new Set(
    baselineRows.filter((b) => b.level === 'learning').map((b) => b.skill_name),
  );
  // A program goal stores category NULL; the path scope is the
  // program's category, carried on the joined program row.
  const goalCategory = goal ? (goal.category || goal.program_category || null) : null;
  return mentors
    .map((row) => {
      const profile = serializeMentorProfile(row);
      const sharedSkills = profile.skills.filter((s) => learningSkills.has(s));
      const sharedCategories = goalCategory
        ? profile.categories.filter((c) => c === goalCategory)
        : [];
      return {
        ...profile,
        sharedSkills,
        sharedCategories,
        sharedSkillCount: sharedSkills.length,
        sharedCategoryCount: sharedCategories.length,
      };
    })
    .sort((a, b) => (
      (b.sharedSkillCount - a.sharedSkillCount)
      || (b.sharedCategoryCount - a.sharedCategoryCount)
      || (new Date(a.createdAt) - new Date(b.createdAt))
    ));
}

module.exports = {
  CONSENT_SCOPES,
  CONSENT_DURATIONS,
  DEFAULT_CONSENT_DURATION_DAYS,
  consentIsExpired,
  SUPPORTED_LANGUAGES,
  displayName,
  serializeMentorProfile,
  loadMentorProfile,
  loadActiveMentor,
  loadMentorProfileForConsent,
  listActiveMentors,
  suggestMentors,
  serializeConsent,
  loadActiveConsent,
  loadLatestConsent,
  revokeConsentForMentor,
  listMentorProfilesAdmin,
  reviewMentorProfile,
  buildShareableData,
  loadSharedLearnerData,
  serializeMatch,
  loadMatch,
  loadActiveMatch,
  loadMatchForUser,
  serializeSession,
  hasOverlappingSession,
  serializeFeedback,
  loadPracticeSubmissionRow,
  loadSessionRow,
  mentorMayReviewSubmission,
  listFeedbackForLearner,
  listFeedbackSentByMentor,
  loadFeedbackById,
  pool,
};

// ── 812: Consent preview ────────────────────────────────────────────
// D-894: consent is a stored per-(learner, mentor) record with an
// explicit scope list, granted/revoked states, and history preserved.
// The preview shows the exact data that would be shared — the same
// buildShareableData the mentor's read returns — so what the learner
// approves is what the mentor sees, nothing more. A mentor reads
// only the scopes in the granted consent; revoking removes access
// immediately, and a missing or revoked consent is the same 404 as a
// missing learner.
function serializeConsent(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    learnerId: String(row.learner_id),
    mentorId: String(row.mentor_id),
    scope: Array.isArray(row.scope) ? row.scope.map(String) : [],
    status: row.status,
    grantedAt: row.granted_at,
    revokedAt: row.revoked_at || null,
    // D-995: expiry is stored; expired is derived at read time, so a
    // grant that lapsed since it was written still reads as expired.
    expiresAt: row.expires_at || null,
    expired: consentIsExpired(row),
    createdAt: row.created_at,
  };
}

// D-995: only a granted, unexpired consent counts as active. An
// expired grant is the same as no consent for every read below.
async function loadActiveConsent(client, learnerId, mentorId, lock=false) {
  const { rows } = await client.query(
    `SELECT * FROM learner_mentor_consents
      WHERE learner_id = $1 AND mentor_id = $2 AND status = 'granted'
        AND (expires_at IS NULL OR expires_at > NOW())
      ORDER BY granted_at DESC LIMIT 1 ${lock?"FOR SHARE":""}`,
    [learnerId, mentorId],
  );
  return rows[0] || null;
}

async function loadLatestConsent(client, learnerId, mentorId) {
  const { rows } = await client.query(
    `SELECT * FROM learner_mentor_consents
      WHERE learner_id = $1 AND mentor_id = $2
      ORDER BY created_at DESC LIMIT 1`,
    [learnerId, mentorId],
  );
  return rows[0] || null;
}

// D-1295 (18) / D-1296 (19): revoke a granted consent in the caller's
// transaction and record why, so the consent history explains the loss
// of access. Returns the revoked row, or null when no granted consent
// existed. Revoking never deletes: the row stays as history.
async function revokeConsentForMentor(client, learnerId, mentorId, reason) {
  const { rows } = await client.query(
    `UPDATE learner_mentor_consents
        SET status = 'revoked', revoked_at = NOW(), revoked_reason = $3, updated_at = NOW()
      WHERE learner_id = $1 AND mentor_id = $2 AND status = 'granted'
      RETURNING *`,
    [learnerId, mentorId, reason || null],
  );
  return rows[0] || null;
}

// D-1301 (24): the admin mentor queue. An admin approves or rejects a
// profile; approval admits it to the directory, rejection keeps it out.
// Editing an approved profile keeps the approval (the vetting is of the
// person, not the bio text); editing a rejected profile re-opens it for
// review, so a corrected profile is not stuck rejected forever.
async function listMentorProfilesAdmin(client, statusFilter) {
  const conditions = [];
  const params = [];
  if (statusFilter) {
    params.push(statusFilter);
    conditions.push(`m.approval_status = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const { rows } = await client.query(
    `${mentorProfileSelect()} ${where} ORDER BY m.created_at DESC`,
    params,
  );
  return rows;
}

async function reviewMentorProfile(client, userId, adminId, decision, note) {
  const status = decision === 'approve' ? 'approved' : 'rejected';
  // G16-A15: the self-review refusal also lives in the write itself
  // (user_id <> reviewer), so no caller can approve its own profile
  // by skipping the controller check; a self-review matches zero
  // rows and returns null like a missing profile.
  const { rows } = await client.query(
    `UPDATE learn_mentors
        SET approval_status = $2, reviewed_by = $3, reviewed_at = NOW(),
            review_note = $4, updated_at = NOW()
      WHERE user_id = $1 AND user_id <> $3 RETURNING *`,
    [userId, status, adminId, note ? String(note).trim().slice(0, 500) : null],
  );
  return rows[0] || null;
}

// The exact learner data a consent would share, per scope. The
// preview and the mentor's read return this same object, so the
// learner approves exactly what the mentor can see.
async function buildShareableData(client, learnerId) {
  const [goalRow, baselineRows, submissionRows, receipts, progress] = await Promise.all([
    learner.loadCurrentGoal(client, learnerId),
    learner.loadBaseline(client, learnerId),
    training.listOwnedPracticeSubmissions(client, learnerId),
    training.listCompletionReceipts(client, learnerId),
    learner.getLearnerProgress(learnerId),
  ]);
  const pathSummary = progress.path
    ? {
        total: progress.path.total,
        completed: progress.path.completed,
        started: progress.path.started,
        known: progress.path.known,
      }
    : null;
  return {
    goals: {
      goal: learner.serializeGoal(goalRow),
      enrollments: progress.enrollments || [],
    },
    baseline: baselineRows.map((r) => ({ skillName: r.skill_name, level: r.level })),
    submissions: submissionRows.map((r) => ({
      id: String(r.id),
      guideId: String(r.guide_id),
      guideTitle: r.guide_title || null,
      body: r.body,
      linkUrl: r.link_url || null,
      version: Number(r.version),
      submittedAt: r.submitted_at,
    })),
    progress: {
      goal: learner.serializeGoal(goalRow),
      pathSummary,
      items: (progress.path?.items || []).map((item) => ({
        guideId: item.guideId,
        title: item.title,
        state: item.state,
        progress: item.progress,
      })),
    },
    receipts,
  };
}

// Returns null when there is no granted consent — the caller turns
// that into the same 404 as a missing learner. When a consent exists,
// returns only the scopes it grants.
async function loadSharedLearnerData(client, learnerId, mentorId) {
  const consent = await loadActiveConsent(client, learnerId, mentorId);
  if (!consent) return null;
  const { rows: userRows } = await client.query(
    `SELECT first_name, last_name FROM users WHERE id = $1`,
    [learnerId],
  );
  if (!userRows.length) return null;
  const all = await buildShareableData(client, learnerId);
  const scope = new Set(consent.scope);
  const data = {};
  for (const key of CONSENT_SCOPES) {
    if (scope.has(key)) data[key] = all[key];
  }
  return {
    learner: { learnerId: String(learnerId), displayName: displayName(userRows[0]) },
    consent: serializeConsent(consent),
    data,
  };
}

// ── 813: Session booking ────────────────────────────────────────────
// D-895: a session is a stored record on an active match (learner,
// mentor, scheduled_at, duration, status scheduled/completed/
// cancelled). The booking model is money-tied (jobs/escrow tiers)
// and cannot express a free mentoring session, so sessions are their
// own table with the same state discipline: overlap for the mentor or
// the learner is refused, a past time is refused, and a closed match
// takes no new sessions. Session history stays on the match that held
// it, so reassignment (815) never rewrites the past.
function serializeMatch(row) {
  return {
    id: String(row.id),
    learnerId: String(row.learner_id),
    mentorId: String(row.mentor_id),
    learnerDisplayName: displayName({ first_name: row.learner_first_name, last_name: row.learner_last_name }),
    mentorDisplayName: displayName({ first_name: row.mentor_first_name, last_name: row.mentor_last_name }),
    status: row.status,
    closedReason: row.closed_reason || null,
    createdAt: row.created_at,
    closedAt: row.closed_at || null,
    updatedAt: row.updated_at,
  };
}

function matchSelect() {
  return `SELECT m.*,
            mu.first_name AS mentor_first_name, mu.last_name AS mentor_last_name,
            lu.first_name AS learner_first_name, lu.last_name AS learner_last_name
       FROM learner_mentor_matches m
       JOIN users mu ON mu.id = m.mentor_id
       JOIN users lu ON lu.id = m.learner_id`;
}

async function loadMatch(client, matchId) {
  const { rows } = await client.query(`${matchSelect()} WHERE m.id = $1`, [matchId]);
  return rows[0] || null;
}

async function loadActiveMatch(client, learnerId, mentorId, lock=false) {
  const { rows } = await client.query(
    `${matchSelect()} WHERE m.learner_id = $1 AND m.mentor_id = $2 AND m.status = 'active' ${lock?'FOR SHARE OF m':''}`,
    [learnerId, mentorId],
  );
  return rows[0] || null;
}

async function loadMatchForUser(client, matchId, userId) {
  const { rows } = await client.query(
    `${matchSelect()} WHERE m.id = $1 AND (m.learner_id = $2 OR m.mentor_id = $2)`,
    [matchId, userId],
  );
  return rows[0] || null;
}

function serializeSession(row) {
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    learnerId: String(row.learner_id),
    mentorId: String(row.mentor_id),
    scheduledAt: row.scheduled_at,
    durationMinutes: Number(row.duration_minutes),
    status: row.status,
    cancelledReason: row.cancelled_reason || null,
    completedAt: row.completed_at || null,
    cancelledAt: row.cancelled_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// A scheduled session for the mentor or the learner overlapping
// [start, end). Runs inside the booking transaction with advisory
// locks held for both parties, so concurrent bookings serialize.
async function hasOverlappingSession(client, mentorId, learnerId, start, end) {
  const { rows } = await client.query(
    `SELECT id FROM learner_mentor_sessions
      WHERE status = 'scheduled'
        AND (mentor_id = $1 OR learner_id = $2)
        AND scheduled_at < $4
        AND scheduled_at + (duration_minutes || ' minutes')::interval > $3
      LIMIT 1`,
    [mentorId, learnerId, start, end],
  );
  return rows.length > 0;
}

// ── 814: Mentor feedback inbox ──────────────────────────────────────
// D-896: feedback is a stored record from a mentor on a learner's
// submission or session. It requires an active match, and submission
// feedback additionally requires a granted consent whose scope
// includes 'submissions'. Feedback never rewrites the submission. A
// mentor may attach a revision request to feedback (requested_by is
// the mentor — the D-890 extension); the learner answers it through
// the 808 flow, which accepts requests from the owner or from that
// matched mentor. The open revision request a feedback created is
// derived on read (same submission, same requester, still open), so
// no extra column is needed.
function serializeFeedback(row) {
  return {
    id: String(row.id),
    mentorId: String(row.mentor_id),
    learnerId: String(row.learner_id),
    mentorDisplayName: displayName({ first_name: row.mentor_first_name, last_name: row.mentor_last_name }),
    learnerDisplayName: displayName({ first_name: row.learner_first_name, last_name: row.learner_last_name }),
    submissionId: row.submission_id ? String(row.submission_id) : null,
    sessionId: row.session_id ? String(row.session_id) : null,
    guideTitle: row.guide_title || null,
    sessionScheduledAt: row.session_scheduled_at || null,
    body: row.body,
    openRevisionRequestId: row.revision_request_id ? String(row.revision_request_id) : null,
    createdAt: row.created_at,
  };
}

function feedbackSelect() {
  return `SELECT f.*,
            mu.first_name AS mentor_first_name, mu.last_name AS mentor_last_name,
            lu.first_name AS learner_first_name, lu.last_name AS learner_last_name,
            g.title AS guide_title,
            s.scheduled_at AS session_scheduled_at,
            rr.id AS revision_request_id
       FROM learner_mentor_feedback f
       JOIN users mu ON mu.id = f.mentor_id
       JOIN users lu ON lu.id = f.learner_id
       LEFT JOIN learner_practice_submissions sub ON sub.id = f.submission_id
       LEFT JOIN learn_guides g ON g.id = sub.guide_id
       LEFT JOIN learner_mentor_sessions s ON s.id = f.session_id
       LEFT JOIN learner_practice_revision_requests rr
         ON rr.submission_id = COALESCE(sub.revision_of_id, f.submission_id)
        AND rr.requested_by = f.mentor_id
        AND rr.status = 'open'`;
}

async function listFeedbackForLearner(client, learnerId) {
  const { rows } = await client.query(
    `${feedbackSelect()} WHERE f.learner_id = $1 ORDER BY f.created_at DESC LIMIT 200`,
    [learnerId],
  );
  return rows;
}

async function listFeedbackSentByMentor(client, mentorId) {
  const { rows } = await client.query(
    `${feedbackSelect()} WHERE f.mentor_id = $1 ORDER BY f.created_at DESC LIMIT 200`,
    [mentorId],
  );
  return rows;
}

async function loadFeedbackById(client, feedbackId) {
  const { rows } = await client.query(
    `${feedbackSelect()} WHERE f.id = $1`,
    [feedbackId],
  );
  return rows[0] || null;
}

async function loadPracticeSubmissionRow(client, submissionId) {
  const { rows } = await client.query(
    `SELECT s.*, g.title AS guide_title
       FROM learner_practice_submissions s
       LEFT JOIN learn_guides g ON g.id = s.guide_id
      WHERE s.id = $1`,
    [submissionId],
  );
  return rows[0] || null;
}

async function loadSessionRow(client, sessionId) {
  const { rows } = await client.query(
    `SELECT * FROM learner_mentor_sessions WHERE id = $1`,
    [sessionId],
  );
  return rows[0] || null;
}

// The mentor may review a learner's submission only with an active
// match and a granted consent whose scope includes 'submissions'.
async function mentorMayReviewSubmission(client, mentorId, learnerId) {
  const match = await loadActiveMatch(client, learnerId, mentorId);
  if (!match) return false;
  const consent = await loadActiveConsent(client, learnerId, mentorId);
  if (!consent) return false;
  return (consent.scope || []).includes('submissions');
}
