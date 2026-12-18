'use strict';

// Group 16 Slice 8c (811-815): Get mentoring — mentor profiles and
// matching (811), consent (812), sessions (813), feedback (814),
// reassignment (815).
//
// Owner-scoped throughout: a learner's data is theirs, a mentor's
// profile is theirs, and an id in the path that belongs to someone
// else (or does not exist) is the same 404 as a missing one. A mentor
// sees a learner's data only through a granted consent (812); every
// mentor read goes through the consent check in the service. No money
// moves anywhere in this slice: mentoring sessions are free.

const pool = require('../db');
const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const learner = require('../services/learnerPath');
const training = require('../services/learnerTraining');
const mentoring = require('../services/learnerMentoring');
const assessment = require('../services/learnerAssessment');
const { sendNotification } = require('../services/notificationService');

function validationFailed(res, message) {
  return res.status(400).json({ error: message, code: 'validation_failed' });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanStringList(value) {
  if (!Array.isArray(value)) return null;
  const seen = new Set();
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string') return false;
    const trimmed = item.trim();
    if (!trimmed) return false;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

// ── 811: Mentor matching ────────────────────────────────────────────
// D-893: a mentor is a stored, self-declared profile (learn_mentors),
// one per user. Matching is derived from stored facts — shared skills
// with the learner's baseline 'learning' skills and shared categories
// with the learner's goal category — shown as counts and lists, never
// a score. D-1301 (24): a profile appears in the directory only after
// an admin approves it. A new profile starts pending_approval; editing
// an approved profile keeps the approval, and editing a rejected one
// re-opens it for review. Skills are keyed by the guide `skills`
// vocabulary (D-885); recording a name no guide teaches is allowed,
// exactly as the baseline allows it, and it simply matches nothing.

async function putMyMentorProfile(req, res, next) {
  const body = req.body || {};
  try {
    const existing = await mentoring.loadMentorProfile(pool, req.user.id);
    const current = existing
      ? {
          bio: existing.bio,
          skills: existing.skills,
          categories: existing.categories,
          languages: existing.languages,
          is_active: existing.is_active,
        }
      : { bio: null, skills: [], categories: [], languages: ['en'], is_active: true };
    const updates = { ...current };

    if (body.bio !== undefined) {
      if (body.bio === null) {
        updates.bio = null;
      } else if (typeof body.bio === 'string' && body.bio.trim().length >= 1 && body.bio.trim().length <= 1000) {
        updates.bio = body.bio.trim();
      } else {
        return validationFailed(res, 'bio must be 1-1000 characters or null');
      }
    }
    if (body.skills !== undefined) {
      const skills = cleanStringList(body.skills);
      if (skills === false || skills === null || skills.length > 50
        || skills.some((s) => s.length > 200)) {
        return validationFailed(res, 'skills must be a list of up to 50 skill names of 200 characters or fewer');
      }
      updates.skills = skills;
    }
    if (body.categories !== undefined) {
      const categories = cleanStringList(body.categories);
      if (categories === false || categories === null || categories.length > 20) {
        return validationFailed(res, 'categories must be a list of up to 20 categories');
      }
      const guides = await learner.loadPublishedGuides(pool);
      const known = new Set(learner.guideCategories(guides));
      const unknown = categories.filter((c) => !known.has(c));
      if (unknown.length) {
        return validationFailed(res, `unknown guide categories: ${unknown.join(', ')}`);
      }
      updates.categories = categories;
    }
    if (body.languages !== undefined) {
      const languages = cleanStringList(body.languages);
      if (languages === false || languages === null || languages.length < 1
        || languages.some((l) => !mentoring.SUPPORTED_LANGUAGES.has(l))) {
        return validationFailed(res, 'languages must be a non-empty list of supported language codes');
      }
      updates.languages = languages;
    }
    if (body.is_active !== undefined) {
      if (typeof body.is_active !== 'boolean') {
        return validationFailed(res, 'is_active must be a boolean');
      }
      updates.is_active = body.is_active;
    }

    const { rows } = await pool.query(
      `INSERT INTO learn_mentors (user_id, bio, skills, categories, languages, is_active, approval_status)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending_approval')
       ON CONFLICT (user_id) DO UPDATE SET
         bio = EXCLUDED.bio,
         skills = EXCLUDED.skills,
         categories = EXCLUDED.categories,
         languages = EXCLUDED.languages,
         is_active = EXCLUDED.is_active,
         -- D-1301 (24): an approved profile stays approved through an
         -- edit; a rejected profile re-opens for review when corrected.
         approval_status = CASE WHEN learn_mentors.approval_status = 'rejected'
           THEN 'pending_approval' ELSE learn_mentors.approval_status END,
         reviewed_at = CASE WHEN learn_mentors.approval_status = 'rejected'
           THEN NULL ELSE learn_mentors.reviewed_at END,
         reviewed_by = CASE WHEN learn_mentors.approval_status = 'rejected'
           THEN NULL ELSE learn_mentors.reviewed_by END,
         review_note = CASE WHEN learn_mentors.approval_status = 'rejected'
           THEN NULL ELSE learn_mentors.review_note END,
         updated_at = NOW()
       RETURNING *`,
      [req.user.id, updates.bio, updates.skills, updates.categories, updates.languages, updates.is_active],
    );
    const { rows: named } = await pool.query(
      `SELECT m.*, u.first_name, u.last_name FROM learn_mentors m
        JOIN users u ON u.id = m.user_id WHERE m.id = $1`,
      [rows[0].id],
    );
    return res.json({ mentor: mentoring.serializeMentorProfile(named[0], { includeReview: true }) });
  } catch (err) {
    logger.error('Error saving mentor profile', { error: err });
    return next(new AppError('Failed to save mentor profile', 500, 'mentor_profile_failed'));
  }
}

async function getMyMentorProfile(req, res, next) {
  try {
    const row = await mentoring.loadMentorProfile(pool, req.user.id);
    if (!row) {
      return next(new AppError('Mentor profile not found', 404, 'mentor_profile_not_found'));
    }
    return res.json({ mentor: mentoring.serializeMentorProfile(row, { includeReview: true }) });
  } catch (err) {
    logger.error('Error loading mentor profile', { error: err });
    return next(new AppError('Failed to load mentor profile', 500, 'mentor_profile_failed'));
  }
}

async function listMentors(req, res, next) {
  const filters = {
    skill: typeof req.query.skill === 'string' && req.query.skill.trim() ? req.query.skill.trim() : null,
    category: typeof req.query.category === 'string' && req.query.category.trim() ? req.query.category.trim() : null,
    language: typeof req.query.language === 'string' && req.query.language.trim() ? req.query.language.trim() : null,
  };
  try {
    const rows = await mentoring.listActiveMentors(pool, req.user.id, filters);
    return res.json({ mentors: rows.map(mentoring.serializeMentorProfile) });
  } catch (err) {
    logger.error('Error listing mentors', { error: err });
    return next(new AppError('Failed to list mentors', 500, 'mentors_failed'));
  }
}

async function getSuggestedMentors(req, res, next) {
  try {
    const mentors = await mentoring.suggestMentors(pool, req.user.id);
    return res.json({ mentors });
  } catch (err) {
    logger.error('Error suggesting mentors', { error: err });
    return next(new AppError('Failed to suggest mentors', 500, 'mentors_failed'));
  }
}

async function getMentor(req, res, next) {
  const mentorId = String(req.params.mentorId || '');
  if (!UUID_RE.test(mentorId)) {
    return next(new AppError('Mentor not found', 404, 'mentor_not_found'));
  }
  try {
    const row = await mentoring.loadActiveMentor(pool, mentorId);
    if (!row) {
      return next(new AppError('Mentor not found', 404, 'mentor_not_found'));
    }
    return res.json({ mentor: mentoring.serializeMentorProfile(row) });
  } catch (err) {
    logger.error('Error loading mentor', { error: err });
    return next(new AppError('Failed to load mentor', 500, 'mentor_failed'));
  }
}

// ── D-1301 (24): admin mentor approval ────────────────────────────────
// The directory admits approved profiles only. An admin approves or
// rejects a profile with an optional note; a rejected profile stays out
// of the directory until the mentor corrects it (which re-opens it).
async function adminListMentorProfiles(req, res, next) {
  const status = req.query.status || 'pending_approval';
  if (!['pending_approval', 'approved', 'rejected', 'all'].includes(status)) {
    return validationFailed(res, 'status must be pending_approval, approved, rejected, or all');
  }
  try {
    const rows = await mentoring.listMentorProfilesAdmin(pool, status === 'all' ? null : status);
    return res.json({ mentors: rows.map((r) => mentoring.serializeMentorProfile(r, { includeReview: true })) });
  } catch (err) {
    logger.error('Error listing mentor profiles for admin', { error: err });
    return next(new AppError('Failed to list mentor profiles', 500, 'mentor_profiles_failed'));
  }
}

async function adminReviewMentorProfile(req, res, next) {
  const mentorId = String(req.params.mentorId || '');
  if (!UUID_RE.test(mentorId)) {
    return next(new AppError('Mentor not found', 404, 'mentor_not_found'));
  }
  const decision = req.body?.decision === 'approve' ? 'approve'
    : req.body?.decision === 'reject' ? 'reject' : null;
  if (!decision) {
    return validationFailed(res, 'decision must be approve or reject');
  }
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  if (note.length > 500) {
    return validationFailed(res, 'note must be 500 characters or fewer');
  }
  // G16-A15: an admin cannot approve or reject their own mentor
  // profile; another admin must review it. There is no lone-admin
  // exception on this surface, so the refusal fails closed.
  if (mentorId === req.user.id) {
    return res.status(409).json({
      error: 'You cannot review your own mentor profile; another admin must approve or reject it',
      code: 'mentor_profile_self_review',
    });
  }
  try {
    const row = await mentoring.reviewMentorProfile(pool, mentorId, req.user.id, decision, note || null);
    if (!row) {
      return next(new AppError('Mentor profile not found', 404, 'mentor_not_found'));
    }
    // G16-A1: the mentor learns the admin's decision, best-effort; a
    // failed send never fails the review.
    try {
      await sendNotification({
        userId: mentorId,
        type: decision === 'approve' ? 'learn_mentor_approved' : 'learn_mentor_rejected',
        data: { mentor_id: mentorId, decision },
        action_url: '/learn',
        idempotencyKey: `learn-mentor-${decision}:${mentorId}:${row.reviewed_at ? new Date(row.reviewed_at).getTime() : Date.now()}`,
      });
    } catch (notifyErr) {
      logger.warn('Mentor approval notice failed (non-fatal)', { error: notifyErr.message });
    }
    const { rows: named } = await pool.query(
      `SELECT m.*, u.first_name, u.last_name FROM learn_mentors m
        JOIN users u ON u.id = m.user_id WHERE m.user_id = $1`,
      [mentorId],
    );
    return res.json({ mentor: mentoring.serializeMentorProfile(named[0], { includeReview: true }) });
  } catch (err) {
    logger.error('Error reviewing mentor profile', { error: err });
    return next(new AppError('Failed to review mentor profile', 500, 'mentor_profile_failed'));
  }
}

module.exports = {
  putMyMentorProfile,
  getMyMentorProfile,
  listMentors,
  getSuggestedMentors,
  getMentor,
  getConsentPreview,
  getConsent,
  grantConsent,
  revokeConsent,
  getSharedLearner,
  createMatch,
  listMyMatches,
  listMatchesAsMentor,
  bookSession,
  listMatchSessions,
  completeSession,
  cancelSession,
  createFeedback,
  listFeedbackInbox,
  listSentFeedback,
  reassignMatch,
  adminListMentorProfiles,
  adminReviewMentorProfile,
};

// ── 812: Consent preview ────────────────────────────────────────────
// D-894: consent is a stored per-(learner, mentor) record with an
// explicit scope list, granted/revoked states, and history preserved.
// The preview shows the exact data that would be shared — the same
// buildShareableData the mentor's read returns — so what the learner
// approves is what the mentor sees. Nothing is shared without a
// granted consent, and revoking removes access immediately. Granting
// replaces the previous granted row (revoked in the same transaction)
// so the history stays readable; revoking never deletes.

async function loadActiveMentorRow(mentorId) {
  if (!UUID_RE.test(mentorId)) return null;
  return mentoring.loadActiveMentor(pool, mentorId);
}

// The profile without the directory approval gate: consent reads and
// revokes are about the learner's own grant, so a learner can always
// inspect or revoke a consent even after the mentor's profile leaves
// the directory.
async function loadMentorProfileForConsentRow(mentorId) {
  if (!UUID_RE.test(mentorId)) return null;
  return mentoring.loadMentorProfileForConsent(pool, mentorId);
}

async function getConsentPreview(req, res, next) {
  const mentorId = String(req.params.mentorId || '');
  try {
    const mentor = await loadMentorProfileForConsentRow(mentorId);
    if (!mentor) {
      return next(new AppError('Mentor not found', 404, 'mentor_not_found'));
    }
    const [data, consent] = await Promise.all([
      mentoring.buildShareableData(pool, req.user.id),
      mentoring.loadLatestConsent(pool, req.user.id, mentorId),
    ]);
    // G16-A24: an unapproved mentor is invisible here too, unless the
    // learner already holds a consent row for them.
    if (mentor.approval_status !== 'approved' && !consent) {
      return next(new AppError('Mentor not found', 404, 'mentor_not_found'));
    }
    return res.json({
      mentor: mentoring.serializeMentorProfile(mentor),
      consent: mentoring.serializeConsent(consent),
      scopes: mentoring.CONSENT_SCOPES,
      wouldShare: data,
    });
  } catch (err) {
    logger.error('Error loading consent preview', { error: err });
    return next(new AppError('Failed to load consent preview', 500, 'mentor_consent_failed'));
  }
}

async function getConsent(req, res, next) {
  const mentorId = String(req.params.mentorId || '');
  try {
    const mentor = await loadMentorProfileForConsentRow(mentorId);
    if (!mentor) {
      return next(new AppError('Mentor not found', 404, 'mentor_not_found'));
    }
    const consent = await mentoring.loadLatestConsent(pool, req.user.id, mentorId);
    return res.json({ consent: mentoring.serializeConsent(consent) });
  } catch (err) {
    logger.error('Error loading consent', { error: err });
    return next(new AppError('Failed to load consent', 500, 'mentor_consent_failed'));
  }
}

async function grantConsent(req, res, next) {
  const mentorId = String(req.params.mentorId || '');
  const rawScope = req.body?.scope;
  if (!Array.isArray(rawScope) || rawScope.length < 1) {
    return validationFailed(res, 'scope must be a non-empty list');
  }
  const scope = [...new Set(rawScope.map((s) => String(s).trim()))];
  if (scope.some((s) => !mentoring.CONSENT_SCOPES.includes(s))) {
    return validationFailed(res, `scope must only contain: ${mentoring.CONSENT_SCOPES.join(', ')}`);
  }
  // D-995 (846): the learner picks how long the grant lasts. The
  // default is 90 days; an explicit duration must be one of the
  // offered values. The expiry is stamped at grant time, so renewal
  // (a fresh grant) restarts the clock.
  const durationDays = req.body?.duration_days === undefined
    ? mentoring.DEFAULT_CONSENT_DURATION_DAYS
    : Number(req.body.duration_days);
  if (!Number.isInteger(durationDays) || !mentoring.CONSENT_DURATIONS.includes(durationDays)) {
    return validationFailed(res, `duration_days must be one of: ${mentoring.CONSENT_DURATIONS.join(', ')}`);
  }
  if (mentorId === req.user.id) {
    return validationFailed(res, 'you cannot grant consent to yourself');
  }
  const client = await pool.connect();
  try {
    const mentor = await loadActiveMentorRow(mentorId);
    if (!mentor) {
      return next(new AppError('Mentor not found', 404, 'mentor_not_found'));
    }
    await client.query('BEGIN');
    await client.query(
      `UPDATE learner_mentor_consents
          SET status = 'revoked', revoked_at = NOW(), updated_at = NOW()
        WHERE learner_id = $1 AND mentor_id = $2 AND status = 'granted'`,
      [req.user.id, mentorId],
    );
    const expiresAt = new Date(Date.now() + durationDays * 86400000).toISOString();
    const { rows } = await client.query(
      `INSERT INTO learner_mentor_consents (learner_id, mentor_id, scope, expires_at)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.user.id, mentorId, scope, expiresAt],
    );
    await client.query('COMMIT');
    return res.status(201).json({ consent: mentoring.serializeConsent(rows[0]) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('Error granting consent', { error: err });
    return next(new AppError('Failed to grant consent', 500, 'mentor_consent_failed'));
  } finally {
    client.release();
  }
}

async function revokeConsent(req, res, next) {
  const mentorId = String(req.params.mentorId || '');
  try {
    const mentor = await loadMentorProfileForConsentRow(mentorId);
    if (!mentor) {
      return next(new AppError('Mentor not found', 404, 'mentor_not_found'));
    }
    const revoked = await mentoring.revokeConsentForMentor(pool, req.user.id, mentorId, 'learner_revoked');
    if (!revoked) {
      return next(new AppError('No granted consent for this mentor', 404, 'mentor_consent_not_found'));
    }
    return res.json({ consent: mentoring.serializeConsent(revoked) });
  } catch (err) {
    logger.error('Error revoking consent', { error: err });
    return next(new AppError('Failed to revoke consent', 500, 'mentor_consent_failed'));
  }
}

// The mentor's read of a learner who consented to share with them.
// No granted consent is the same 404 as a missing learner, and only
// the granted scopes are returned.
async function getSharedLearner(req, res, next) {
  const learnerId = String(req.params.learnerId || '');
  if (!UUID_RE.test(learnerId)) {
    return next(new AppError('Learner not found', 404, 'shared_learner_not_found'));
  }
  try {
    const shared = await mentoring.loadSharedLearnerData(pool, learnerId, req.user.id);
    if (!shared) {
      return next(new AppError('Learner not found', 404, 'shared_learner_not_found'));
    }
    return res.json(shared);
  } catch (err) {
    logger.error('Error loading shared learner', { error: err });
    return next(new AppError('Failed to load shared learner', 500, 'mentor_consent_failed'));
  }
}

// ── 813: Session booking ────────────────────────────────────────────
// D-895: a match is a stored record between a learner and a mentor,
// created only when the learner holds a granted consent for that
// mentor — consent is the gate, not an afterthought. A session is a
// stored record on an active match. The booking model is money-tied
// (jobs/escrow tiers) and cannot express a free mentoring session.
// Overlap for the mentor or the learner is 409, a past time is 400,
// and a closed match takes no new sessions. Only the learner books;
// either party may complete (after the scheduled time) or cancel.

async function createMatch(req, res, next) {
  const mentorId = String(req.params.mentorId || '');
  try {
    const mentor = await loadActiveMentorRow(mentorId);
    if (!mentor) {
      return next(new AppError('Mentor not found', 404, 'mentor_not_found'));
    }
    if (mentorId === req.user.id) {
      return validationFailed(res, 'you cannot match with yourself');
    }
    const consent = await mentoring.loadActiveConsent(pool, req.user.id, mentorId);
    if (!consent) {
      return res.status(409).json({
        error: 'Grant this mentor consent to share your learning data before matching',
        code: 'consent_required',
      });
    }
    const existing = await mentoring.loadActiveMatch(pool, req.user.id, mentorId);
    if (existing) {
      return res.json({ match: mentoring.serializeMatch(existing) });
    }
    const { rows } = await pool.query(
      `INSERT INTO learner_mentor_matches (learner_id, mentor_id)
       VALUES ($1, $2) RETURNING id`,
      [req.user.id, mentorId],
    );
    const created = await mentoring.loadMatch(pool, rows[0].id);
    try {
      await sendNotification({ userId: mentorId, type: 'learn_mentor_matched',
        data: { learner_id: req.user.id, mentor_id: mentorId, match_id: rows[0].id },
        action_url: '/learn', idempotencyKey: `learn-mentor-matched:${rows[0].id}` });
    } catch (notifyErr) { logger.warn('Mentor matched notice failed (non-fatal)', { error: notifyErr.message }); }
    return res.status(201).json({ match: mentoring.serializeMatch(created) });
  } catch (err) {
    if (err?.code === '23505') {
      // The partial unique index is the race backstop; re-read the row.
      const existing = await mentoring.loadActiveMatch(pool, req.user.id, mentorId)
        .catch(() => null);
      if (existing) return res.json({ match: mentoring.serializeMatch(existing) });
    }
    logger.error('Error creating mentor match', { error: err });
    return next(new AppError('Failed to create mentor match', 500, 'mentor_match_failed'));
  }
}

async function listMyMatches(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT m.*,
              mu.first_name AS mentor_first_name, mu.last_name AS mentor_last_name,
              lu.first_name AS learner_first_name, lu.last_name AS learner_last_name
         FROM learner_mentor_matches m
         JOIN users mu ON mu.id = m.mentor_id
         JOIN users lu ON lu.id = m.learner_id
        WHERE m.learner_id = $1
        ORDER BY m.created_at DESC`,
      [req.user.id],
    );
    return res.json({ matches: rows.map(mentoring.serializeMatch) });
  } catch (err) {
    logger.error('Error listing mentor matches', { error: err });
    return next(new AppError('Failed to list mentor matches', 500, 'mentor_match_failed'));
  }
}

async function listMatchesAsMentor(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT m.*,
              mu.first_name AS mentor_first_name, mu.last_name AS mentor_last_name,
              lu.first_name AS learner_first_name, lu.last_name AS learner_last_name
         FROM learner_mentor_matches m
         JOIN users mu ON mu.id = m.mentor_id
         JOIN users lu ON lu.id = m.learner_id
        WHERE m.mentor_id = $1
        ORDER BY m.created_at DESC`,
      [req.user.id],
    );
    return res.json({ matches: rows.map(mentoring.serializeMatch) });
  } catch (err) {
    logger.error('Error listing mentor matches', { error: err });
    return next(new AppError('Failed to list mentor matches', 500, 'mentor_match_failed'));
  }
}

async function bookSession(req, res, next) {
  const matchId = String(req.params.matchId || '');
  if (!UUID_RE.test(matchId)) {
    return next(new AppError('Mentor match not found', 404, 'mentor_match_not_found'));
  }
  const duration = req.body?.duration_minutes === undefined
    ? 30
    : Number(req.body.duration_minutes);
  if (!Number.isInteger(duration) || duration < 15 || duration > 180) {
    return validationFailed(res, 'duration_minutes must be an integer between 15 and 180');
  }
  const scheduledAt = new Date(req.body?.scheduled_at || '');
  if (Number.isNaN(scheduledAt.getTime())) {
    return validationFailed(res, 'scheduled_at must be a valid date and time');
  }
  if (scheduledAt.getTime() <= Date.now()) {
    return validationFailed(res, 'scheduled_at must be in the future');
  }
  const end = new Date(scheduledAt.getTime() + duration * 60000);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: matchRows } = await client.query(
      `SELECT * FROM learner_mentor_matches WHERE id = $1 FOR UPDATE`,
      [matchId],
    );
    const match = matchRows[0];
    if (!match || match.learner_id !== req.user.id) {
      await client.query('ROLLBACK');
      return next(new AppError('Mentor match not found', 404, 'mentor_match_not_found'));
    }
    if (match.status !== 'active') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'This mentor match is closed; start a new match to book sessions',
        code: 'match_not_active',
      });
    }
    // G16-A7: booking needs an active consent, not just an active
    // match. A consent that expired or was revoked since the match
    // was created refuses with the same consent gate createMatch
    // uses, so an expired grant cannot book new sessions.
    const consent = await mentoring.loadActiveConsent(client, match.learner_id, match.mentor_id);
    if (!consent) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Grant this mentor consent to share your learning data before booking a session',
        code: 'consent_required',
      });
    }
    // Advisory locks serialize concurrent bookings for both parties.
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext('learner-mentor-session:' || $1)),
              pg_advisory_xact_lock(hashtext('learner-mentor-session:' || $2))`,
      [match.mentor_id, match.learner_id],
    );
    const overlap = await mentoring.hasOverlappingSession(
      client, match.mentor_id, match.learner_id, scheduledAt.toISOString(), end.toISOString(),
    );
    if (overlap) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'That time overlaps an already scheduled session',
        code: 'session_conflict',
      });
    }
    const { rows } = await client.query(
      `INSERT INTO learner_mentor_sessions (match_id, learner_id, mentor_id, scheduled_at, duration_minutes)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [matchId, match.learner_id, match.mentor_id, scheduledAt.toISOString(), duration],
    );
    await client.query('COMMIT');
    // G16-A1: the mentor learns a session was booked, best-effort after
    // the commit; a failed send never rolls back a completed booking.
    try {
      await sendNotification({
        userId: match.mentor_id,
        type: 'learn_session_booked',
        data: { learner_id: match.learner_id, match_id: matchId, session_id: rows[0].id },
        action_url: '/learn',
        idempotencyKey: `learn-session-booked:${rows[0].id}`,
      });
    } catch (notifyErr) {
      logger.warn('Session booked notice to mentor failed (non-fatal)', { error: notifyErr.message });
    }
    return res.status(201).json({ session: mentoring.serializeSession(rows[0]) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('Error booking mentor session', { error: err });
    return next(new AppError('Failed to book a mentor session', 500, 'mentor_session_failed'));
  } finally {
    client.release();
  }
}

async function listMatchSessions(req, res, next) {
  const matchId = String(req.params.matchId || '');
  if (!UUID_RE.test(matchId)) {
    return next(new AppError('Mentor match not found', 404, 'mentor_match_not_found'));
  }
  try {
    const match = await mentoring.loadMatchForUser(pool, matchId, req.user.id);
    if (!match) {
      return next(new AppError('Mentor match not found', 404, 'mentor_match_not_found'));
    }
    const { rows } = await pool.query(
      `SELECT * FROM learner_mentor_sessions
        WHERE match_id = $1 ORDER BY scheduled_at ASC`,
      [matchId],
    );
    return res.json({
      match: mentoring.serializeMatch(match),
      sessions: rows.map(mentoring.serializeSession),
    });
  } catch (err) {
    logger.error('Error listing mentor sessions', { error: err });
    return next(new AppError('Failed to list mentor sessions', 500, 'mentor_session_failed'));
  }
}

async function loadSessionForUser(sessionId, userId) {
  if (!UUID_RE.test(sessionId)) return null;
  const { rows } = await pool.query(
    `SELECT * FROM learner_mentor_sessions WHERE id = $1`,
    [sessionId],
  );
  const row = rows[0];
  if (!row) return null;
  if (row.learner_id !== userId && row.mentor_id !== userId) return null;
  return row;
}

async function completeSession(req, res, next) {
  const sessionId = String(req.params.sessionId || '');
  try {
    const session = await loadSessionForUser(sessionId, req.user.id);
    if (!session) {
      return next(new AppError('Mentor session not found', 404, 'mentor_session_not_found'));
    }
    if (session.status !== 'scheduled') {
      return res.status(409).json({
        error: 'Only a scheduled session can be completed',
        code: 'session_not_scheduled',
      });
    }
    if (new Date(session.scheduled_at).getTime() > Date.now()) {
      return res.status(409).json({
        error: 'A session can only be completed after its scheduled time',
        code: 'session_not_yet_due',
      });
    }
    // G16-A16: status-guarded update; a concurrent cancel that won
    // the row leaves zero rows here and the loser 409s.
    const { rows } = await pool.query(
      `UPDATE learner_mentor_sessions
          SET status = 'completed', completed_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND status = 'scheduled' RETURNING *`,
      [sessionId],
    );
    if (!rows.length) {
      return res.status(409).json({
        error: 'Only a scheduled session can be completed',
        code: 'session_not_scheduled',
      });
    }
    return res.json({ session: mentoring.serializeSession(rows[0]) });
  } catch (err) {
    logger.error('Error completing mentor session', { error: err });
    return next(new AppError('Failed to complete a mentor session', 500, 'mentor_session_failed'));
  }
}

async function cancelSession(req, res, next) {
  const sessionId = String(req.params.sessionId || '');
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 1 || reason.length > 500) {
    return validationFailed(res, 'reason must be 1-500 characters');
  }
  try {
    const session = await loadSessionForUser(sessionId, req.user.id);
    if (!session) {
      return next(new AppError('Mentor session not found', 404, 'mentor_session_not_found'));
    }
    if (session.status !== 'scheduled') {
      return res.status(409).json({
        error: 'Only a scheduled session can be cancelled',
        code: 'session_not_scheduled',
      });
    }
    // G16-A16: status-guarded update; a concurrent complete that won
    // the row leaves zero rows here, and the loser 409s without
    // sending a cancellation notice for a session that was held.
    const { rows } = await pool.query(
      `UPDATE learner_mentor_sessions
          SET status = 'cancelled', cancelled_reason = $2, cancelled_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND status = 'scheduled' RETURNING *`,
      [sessionId, reason],
    );
    if (!rows.length) {
      return res.status(409).json({
        error: 'Only a scheduled session can be cancelled',
        code: 'session_not_scheduled',
      });
    }
    // G16-A1: the other party learns the session was cancelled,
    // best-effort; a failed send never fails the cancellation.
    const otherPartyId = session.learner_id === req.user.id ? session.mentor_id : session.learner_id;
    try {
      await sendNotification({
        userId: otherPartyId,
        type: 'learn_session_cancelled',
        data: { learner_id: session.learner_id, match_id: session.match_id, session_id: sessionId },
        action_url: '/learn',
        idempotencyKey: `learn-session-cancelled:${sessionId}`,
      });
    } catch (notifyErr) {
      logger.warn('Session cancelled notice failed (non-fatal)', { error: notifyErr.message });
    }
    return res.json({ session: mentoring.serializeSession(rows[0]) });
  } catch (err) {
    logger.error('Error cancelling mentor session', { error: err });
    return next(new AppError('Failed to cancel a mentor session', 500, 'mentor_session_failed'));
  }
}

// ── 814: Mentor feedback inbox ────────────────────────────────────────
// D-896: feedback is a stored record from a mentor on a learner's
// submission or session. It requires an active match, and submission
// feedback additionally requires a granted consent whose scope
// includes 'submissions' — the mentor reads the submission through
// the shared read, and the same gate guards the write, so a revoked
// consent closes both doors at once. Feedback never rewrites the
// submission. A mentor may attach a revision request to feedback
// (requested_by is the mentor — the D-890 extension); the learner
// answers it through the 808 flow, which accepts requests from the
// owner or from that matched mentor. A missing submission, a missing
// session, or a missing gate is the same 404 either way.

async function createFeedback(req, res, next) {
  const body = req.body || {};
  const text = typeof body.body === 'string' ? body.body.trim() : '';
  if (text.length < 1 || text.length > 2000) {
    return validationFailed(res, 'body must be 1-2000 characters');
  }
  const submissionId = body.submission_id ? String(body.submission_id) : null;
  const sessionId = body.session_id ? String(body.session_id) : null;
  if (!submissionId && !sessionId) {
    return validationFailed(res, 'submission_id or session_id is required');
  }
  if (submissionId && !UUID_RE.test(submissionId)) {
    return next(new AppError('Practice submission not found', 404, 'practice_submission_not_found'));
  }
  if (sessionId && !UUID_RE.test(sessionId)) {
    return next(new AppError('Mentor session not found', 404, 'mentor_session_not_found'));
  }
  const wantRevision = body.request_revision === true;
  let revisionReason = '';
  if (wantRevision) {
    if (!submissionId) {
      return validationFailed(res, 'a revision request needs a submission');
    }
    revisionReason = typeof body.revision_reason === 'string' ? body.revision_reason.trim() : '';
    if (revisionReason.length < 1 || revisionReason.length > 1000) {
      return validationFailed(res, 'revision_reason must be 1-1000 characters');
    }
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let learnerId = null;
    let submissionRow = null;
    if (submissionId) {
      submissionRow = await mentoring.loadPracticeSubmissionRow(client, submissionId);
      if (!submissionRow) {
        await client.query('ROLLBACK');
        return next(new AppError('Practice submission not found', 404, 'practice_submission_not_found'));
      }
      const allowed = await mentoring.mentorMayReviewSubmission(client, req.user.id, submissionRow.user_id);
      if (!allowed) {
        await client.query('ROLLBACK');
        return next(new AppError('Practice submission not found', 404, 'practice_submission_not_found'));
      }
      learnerId = submissionRow.user_id;
    }
    if (sessionId) {
      const session = await mentoring.loadSessionRow(client, sessionId);
      if (!session || session.mentor_id !== req.user.id) {
        await client.query('ROLLBACK');
        return next(new AppError('Mentor session not found', 404, 'mentor_session_not_found'));
      }
      const match = await mentoring.loadMatch(client, session.match_id);
      if (!match || match.status !== 'active') {
        await client.query('ROLLBACK');
        return next(new AppError('Mentor session not found', 404, 'mentor_session_not_found'));
      }
      // G16-A7: session feedback needs an active consent, not just
      // an active match. The submission branch already gates on
      // consent through mentorMayReviewSubmission; the session branch
      // did not, so an expired or revoked grant could still write
      // feedback about a session. Same helper and 409 shape as the
      // createMatch gate.
      const consent = await mentoring.loadActiveConsent(client, session.learner_id, session.mentor_id);
      if (!consent) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'The learner has not granted an active consent to share learning data',
          code: 'consent_required',
        });
      }
      // G16-A18: feedback is about a session that was held. Held
      // follows completeSession's semantics: completed, or scheduled
      // with its time already past (held but not yet marked). A
      // future or cancelled session refuses honestly.
      const held = session.status === 'completed'
        || (session.status === 'scheduled'
          && new Date(session.scheduled_at).getTime() <= Date.now());
      if (!held) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'Feedback can only be given on a session that has been held',
          code: 'session_not_held',
        });
      }
      if (learnerId && learnerId !== session.learner_id) {
        await client.query('ROLLBACK');
        return validationFailed(res, 'submission and session belong to different learners');
      }
      learnerId = session.learner_id;
    }
    const { rows } = await client.query(
      `INSERT INTO learner_mentor_feedback (mentor_id, learner_id, submission_id, session_id, body)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [req.user.id, learnerId, submissionId, sessionId, text],
    );
    let revisionRequest = null;
    if (wantRevision) {
      const rootId = submissionRow.revision_of_id || submissionRow.id;
      const { rows: open } = await client.query(
        `SELECT id FROM learner_practice_revision_requests
          WHERE submission_id = $1 AND status = 'open'`,
        [rootId],
      );
      if (open.length) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'A revision request is already open for this practice work',
          code: 'revision_request_open',
          revisionRequestId: String(open[0].id),
        });
      }
      const { rows: rrRows } = await client.query(
        `INSERT INTO learner_practice_revision_requests (submission_id, requested_by, reason)
         VALUES ($1, $2, $3) RETURNING *`,
        [rootId, req.user.id, revisionReason],
      );
      revisionRequest = training.serializeRevisionRequest(rrRows[0]);
    }
    await client.query('COMMIT');
    const full = await mentoring.loadFeedbackById(pool, rows[0].id);
    // G16-A1: the learner learns their mentor left feedback,
    // best-effort after the commit.
    try {
      await sendNotification({
        userId: learnerId,
        type: 'learn_feedback_received',
        data: { learner_id: learnerId, feedback_id: rows[0].id, session_id: sessionId, submission_id: submissionId },
        action_url: '/learn',
        idempotencyKey: `learn-feedback-received:${rows[0].id}`,
      });
    } catch (notifyErr) {
      logger.warn('Feedback received notice failed (non-fatal)', { error: notifyErr.message });
    }
    return res.status(201).json({
      feedback: mentoring.serializeFeedback(full),
      revisionRequest,
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err?.code === '23505') {
      return res.status(409).json({ error: 'A revision request is already open for this practice work', code: 'revision_request_open' });
    }
    logger.error('Error creating mentor feedback', { error: err });
    return next(new AppError('Failed to give mentor feedback', 500, 'mentor_feedback_failed'));
  } finally {
    client.release();
  }
}

async function listFeedbackInbox(req, res, next) {
  try {
    const rows = await mentoring.listFeedbackForLearner(pool, req.user.id);
    return res.json({ feedback: rows.map(mentoring.serializeFeedback) });
  } catch (err) {
    logger.error('Error listing mentor feedback', { error: err });
    return next(new AppError('Failed to list mentor feedback', 500, 'mentor_feedback_failed'));
  }
}

async function listSentFeedback(req, res, next) {
  try {
    const rows = await mentoring.listFeedbackSentByMentor(pool, req.user.id);
    return res.json({ feedback: rows.map(mentoring.serializeFeedback) });
  } catch (err) {
    logger.error('Error listing sent mentor feedback', { error: err });
    return next(new AppError('Failed to list sent mentor feedback', 500, 'mentor_feedback_failed'));
  }
}

// ── 815: Mentor reassignment ──────────────────────────────────────────
// D-897: reassignment closes the old match as a stored state (status
// closed + reason + timestamp, never deleted) and opens a new match in
// the same transaction. The new mentor needs their own granted consent
// — consent is never inherited from the old mentor.
// D-1295 (18): the old mentor's consent is auto-revoked in that same
// transaction, so the former mentor loses access when the match closes,
// and the old mentor is notified (learn_mentor_reassigned) after the
// commit. The consent follows the active match. Session history stays
// on the old match: its sessions remain listed and completable, but no
// new session can be booked on a closed match, and session feedback
// needs an active match, so the old mentor cannot give new feedback
// after the close.
async function reassignMatch(req, res, next) {
  const matchId = String(req.params.matchId || '');
  if (!UUID_RE.test(matchId)) {
    return next(new AppError('Mentor match not found', 404, 'mentor_match_not_found'));
  }
  const newMentorId = String(req.body?.new_mentor_id || '');
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 1 || reason.length > 500) {
    return validationFailed(res, 'reason must be 1-500 characters');
  }
  if (!UUID_RE.test(newMentorId)) {
    return next(new AppError('Mentor not found', 404, 'mentor_not_found'));
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: matchRows } = await client.query(
      `SELECT * FROM learner_mentor_matches WHERE id = $1 FOR UPDATE`,
      [matchId],
    );
    const match = matchRows[0];
    if (!match || match.learner_id !== req.user.id) {
      await client.query('ROLLBACK');
      return next(new AppError('Mentor match not found', 404, 'mentor_match_not_found'));
    }
    if (match.status !== 'active') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Only an active mentor match can be reassigned',
        code: 'match_not_active',
      });
    }
    if (newMentorId === match.mentor_id) {
      await client.query('ROLLBACK');
      return validationFailed(res, 'the new mentor must be different from the current mentor');
    }
    const newMentor = await mentoring.loadActiveMentor(client, newMentorId);
    if (!newMentor) {
      await client.query('ROLLBACK');
      return next(new AppError('Mentor not found', 404, 'mentor_not_found'));
    }
    const consent = await mentoring.loadActiveConsent(client, req.user.id, newMentorId);
    if (!consent) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Grant the new mentor consent to share your learning data before reassigning',
        code: 'consent_required',
      });
    }
    const { rows: closedRows } = await client.query(
      `UPDATE learner_mentor_matches
          SET status = 'closed', closed_reason = $2, closed_at = NOW(), updated_at = NOW()
        WHERE id = $1 RETURNING id`,
      [matchId, reason],
    );
    // D-1295 (18): the old mentor's consent ends with the match, in the
    // same transaction — a reassignment never leaves the former mentor
    // reading the learner's data for the rest of the grant.
    const revokedConsent = await mentoring.revokeConsentForMentor(
      client, req.user.id, match.mentor_id, 'mentor_reassigned',
    );
    const existing = await mentoring.loadActiveMatch(client, req.user.id, newMentorId);
    let newMatch;
    let status = 201;
    if (existing) {
      newMatch = existing;
      status = 200;
    } else {
      const { rows } = await client.query(
        `INSERT INTO learner_mentor_matches (learner_id, mentor_id)
         VALUES ($1, $2) RETURNING id`,
        [req.user.id, newMentorId],
      );
      newMatch = await mentoring.loadMatch(client, rows[0].id);
    }
    // G16-A8: an in-flight assessment on the old match is stranded by
    // the close — the old assessor can never decide it (recordDecision
    // 409s match_not_active). It is listed on the reassignment result
    // so the learner sees it, and the assessor is notified below.
    const strandedRows = await assessment.listStrandedAssessments(client, matchId);
    const strandedAssessments = strandedRows.map((r) => assessment.serializeAssessment(r));
    await client.query('COMMIT');
    // The notices are best-effort and fire after the commit: a failed
    // send must never roll back a completed reassignment.
    if (revokedConsent) {
      try {
        await sendNotification({
          userId: match.mentor_id,
          type: 'learn_mentor_reassigned',
          data: { learner_id: req.user.id, match_id: matchId },
          action_url: '/learn',
          idempotencyKey: `learn-mentor-reassigned:${matchId}`,
        });
      } catch (notifyErr) {
        logger.warn('Reassignment notice to old mentor failed (non-fatal)', { error: notifyErr.message });
      }
    }
    try {
      await sendNotification({ userId: newMentorId, type: 'learn_mentor_matched',
        data: { learner_id: req.user.id, mentor_id: newMentorId, match_id: newMatch.id },
        action_url: '/learn', idempotencyKey: `learn-mentor-matched:${newMatch.id}` });
    } catch (notifyErr) { logger.warn('New mentor matched notice failed (non-fatal)', { error: notifyErr.message }); }
    for (const stranded of strandedAssessments) {
      try {
        await sendNotification({
          userId: stranded.assessorId,
          type: 'learn_assessment_stranded',
          data: { learner_id: req.user.id, match_id: matchId, assessment_id: stranded.id, skill_name: stranded.skillName },
          action_url: '/learn',
          idempotencyKey: `learn-assessment-stranded:${stranded.id}`,
        });
      } catch (notifyErr) {
        logger.warn('Stranded assessment notice to assessor failed (non-fatal)', { error: notifyErr.message });
      }
    }
    const closed = await mentoring.loadMatch(pool, closedRows[0].id);
    return res.status(status).json({
      closedMatch: mentoring.serializeMatch(closed),
      match: mentoring.serializeMatch(newMatch),
      strandedAssessments,
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err?.code === '23505') {
      const existing = await mentoring.loadActiveMatch(pool, req.user.id, newMentorId)
        .catch(() => null);
      if (existing) {
        const closed = await mentoring.loadMatch(pool, matchId).catch(() => null);
        if (closed && closed.status === 'closed') {
          const strandedRows = await assessment.listStrandedAssessments(pool, matchId)
            .catch(() => []);
          return res.status(200).json({
            closedMatch: mentoring.serializeMatch(closed),
            match: mentoring.serializeMatch(existing),
            strandedAssessments: strandedRows.map((r) => assessment.serializeAssessment(r)),
          });
        }
      }
    }
    logger.error('Error reassigning mentor match', { error: err });
    return next(new AppError('Failed to reassign mentor', 500, 'mentor_match_failed'));
  } finally {
    client.release();
  }
}
