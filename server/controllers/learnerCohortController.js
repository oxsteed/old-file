'use strict';

// Group 16 Slice 8i (841-845): Run cohorts — cohort enrollment
// (841), attendance tracker (842), group schedule (843), cohort
// announcement feed (844), completion roster (845).
//
// Owner-scoped throughout: a cohort a caller is not enrolled in
// reads as the same 404 as a missing one, and withdrawing removes
// access immediately. Admin writes live on the /admin routes
// (moderate_content, like the assessment rubrics). No money moves
// anywhere in this slice: enrollment, attendance, scheduling,
// announcements, and the roster are free.

const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const cohorts = require('../services/learnerCohorts');
const { sendNotification } = require('../services/notificationService');

function validationFailed(res, message) {
  return res.status(400).json({ error: message, code: 'validation_failed' });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function notFound(message, code) {
  return new AppError(message, 404, code || 'not_found');
}

function idParam(req, name) {
  const raw = String(req.params[name] || '');
  if (!UUID_RE.test(raw)) return null;
  return raw;
}

function cleanText(value, max, required) {
  if (value === undefined || value === null || value === '') return required ? false : null;
  if (typeof value !== 'string') return false;
  const text = value.trim();
  return text.length >= 1 && text.length <= max ? text : false;
}

function cleanOptionalText(value, max) {
  return cleanText(value, max, false);
}

function cleanDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return false;
  return value;
}

function cleanInt(value, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) return false;
  return n;
}

function fail(res, next, err, message, code) {
  if (err instanceof AppError) return next(err);
  logger.error(message, { error: err });
  return next(new AppError(message, 500, code));
}

// ── 841: Cohort enrollment ──────────────────────────────────────────

async function listCohorts(req, res, next) {
  try {
    const list = await cohorts.listCohorts(req.user.id);
    return res.json({ cohorts: list });
  } catch (err) {
    return fail(res, next, err, 'Failed to list cohorts', 'cohorts_failed');
  }
}

async function listMyCohorts(req, res, next) {
  try {
    const list = await cohorts.listMyCohorts(req.user.id);
    return res.json({ cohorts: list });
  } catch (err) {
    return fail(res, next, err, 'Failed to list my cohorts', 'my_cohorts_failed');
  }
}

async function enrollInCohort(req, res, next) {
  const cohortId = idParam(req, 'cohortId');
  if (cohortId === null) return next(notFound('Cohort not found', 'cohort_not_found'));
  try {
    const { enrollment, alreadyEnrolled } = await cohorts.enrollInCohort(req.user.id, cohortId);
    return res.status(alreadyEnrolled ? 200 : 201).json({ enrollment, alreadyEnrolled });
  } catch (err) {
    return fail(res, next, err, 'Failed to enroll in cohort', 'cohort_enroll_failed');
  }
}

async function withdrawFromCohort(req, res, next) {
  const cohortId = idParam(req, 'cohortId');
  if (cohortId === null) return next(notFound('Cohort enrollment not found', 'cohort_enrollment_not_found'));
  try {
    const enrollment = await cohorts.withdrawFromCohort(req.user.id, cohortId);
    return res.json({ enrollment });
  } catch (err) {
    return fail(res, next, err, 'Failed to withdraw from cohort', 'cohort_withdraw_failed');
  }
}

// ── 843: Group schedule (learner read) ──────────────────────────────

async function listCohortSessions(req, res, next) {
  const cohortId = idParam(req, 'cohortId');
  if (cohortId === null) return next(notFound('Cohort not found', 'cohort_not_found'));
  try {
    const out = await cohorts.listSessionsForLearner(req.user.id, cohortId);
    return res.json(out);
  } catch (err) {
    return fail(res, next, err, 'Failed to list cohort sessions', 'cohort_sessions_failed');
  }
}

// ── 842: Attendance tracker (learner read) ──────────────────────────

async function listMyAttendance(req, res, next) {
  const cohortId = idParam(req, 'cohortId');
  if (cohortId === null) return next(notFound('Cohort not found', 'cohort_not_found'));
  try {
    const out = await cohorts.listMyAttendance(req.user.id, cohortId);
    return res.json(out);
  } catch (err) {
    return fail(res, next, err, 'Failed to list my attendance', 'my_attendance_failed');
  }
}

// ── 844: Cohort announcement feed (learner read) ────────────────────

async function listCohortAnnouncements(req, res, next) {
  const cohortId = idParam(req, 'cohortId');
  if (cohortId === null) return next(notFound('Cohort not found', 'cohort_not_found'));
  try {
    const out = await cohorts.listAnnouncementsForLearner(req.user.id, cohortId);
    return res.json(out);
  } catch (err) {
    return fail(res, next, err, 'Failed to list cohort announcements', 'cohort_announcements_failed');
  }
}

// ── 845: Completion roster (learner reads only their own row) ───────

async function getMyRosterRow(req, res, next) {
  const cohortId = idParam(req, 'cohortId');
  if (cohortId === null) return next(notFound('Cohort not found', 'cohort_not_found'));
  try {
    const out = await cohorts.buildMyRosterRow(req.user.id, cohortId);
    return res.json(out);
  } catch (err) {
    return fail(res, next, err, 'Failed to load my cohort progress', 'my_roster_failed');
  }
}

// ── Admin: cohorts ──────────────────────────────────────────────────

async function listCohortsAdmin(req, res, next) {
  try {
    const list = await cohorts.listCohortsAdmin();
    return res.json({ cohorts: list });
  } catch (err) {
    return fail(res, next, err, 'Failed to list cohorts', 'cohorts_admin_failed');
  }
}

async function createCohort(req, res, next) {
  const body = req.body || {};
  if (typeof body.program_id !== 'string' || !UUID_RE.test(body.program_id)) {
    return validationFailed(res, 'program_id must be a UUID');
  }
  const name = cleanText(body.name, 100, true);
  if (name === false) return validationFailed(res, 'name must be 1-100 characters');
  const description = cleanOptionalText(body.description, 1000);
  if (description === false) return validationFailed(res, 'description must be 1-1000 characters');
  const startsOn = cleanDate(body.starts_on);
  if (startsOn === false) return validationFailed(res, 'starts_on must be a YYYY-MM-DD date');
  const endsOn = cleanDate(body.ends_on);
  if (endsOn === false) return validationFailed(res, 'ends_on must be a YYYY-MM-DD date');
  if (endsOn < startsOn) return validationFailed(res, 'ends_on must be on or after starts_on');
  const capacity = cleanInt(body.capacity, 1, 1000);
  if (capacity === false) return validationFailed(res, 'capacity must be a whole number from 1 to 1000');
  try {
    const cohort = await cohorts.createCohort(req.user.id, {
      programId: body.program_id,
      name,
      description,
      startsOn,
      endsOn,
      capacity,
    });
    return res.status(201).json({ cohort });
  } catch (err) {
    return fail(res, next, err, 'Failed to create cohort', 'cohort_create_failed');
  }
}

async function closeCohort(req, res, next) {
  const cohortId = idParam(req, 'cohortId');
  if (cohortId === null) return next(notFound('Cohort not found', 'cohort_not_found'));
  try {
    const cohort = await cohorts.setCohortStatus(cohortId, 'closed');
    return res.json({ cohort });
  } catch (err) {
    return fail(res, next, err, 'Failed to close cohort', 'cohort_close_failed');
  }
}

async function reopenCohort(req, res, next) {
  const cohortId = idParam(req, 'cohortId');
  if (cohortId === null) return next(notFound('Cohort not found', 'cohort_not_found'));
  try {
    const cohort = await cohorts.setCohortStatus(cohortId, 'open');
    return res.json({ cohort });
  } catch (err) {
    return fail(res, next, err, 'Failed to reopen cohort', 'cohort_reopen_failed');
  }
}

async function listCohortEnrollments(req, res, next) {
  const cohortId = idParam(req, 'cohortId');
  if (cohortId === null) return next(notFound('Cohort not found', 'cohort_not_found'));
  // G16-B16(i): admin-only status filter; default enrolled-only, so
  // withdrawn learners surface only when the admin asks for them.
  const status = req.query?.status === undefined ? 'enrolled' : String(req.query.status);
  if (!cohorts.ENROLLMENT_ADMIN_STATUSES.includes(status)) {
    return validationFailed(res, 'status must be enrolled, withdrawn, or all');
  }
  try {
    const enrollments = await cohorts.listCohortEnrollmentsAdmin(cohortId, { status });
    return res.json({ enrollments });
  } catch (err) {
    return fail(res, next, err, 'Failed to list cohort enrollments', 'cohort_enrollments_failed');
  }
}

// ── Admin: sessions ─────────────────────────────────────────────────

async function createSession(req, res, next) {
  const cohortId = idParam(req, 'cohortId');
  if (cohortId === null) return next(notFound('Cohort not found', 'cohort_not_found'));
  const body = req.body || {};
  const title = cleanText(body.title, 200, true);
  if (title === false) return validationFailed(res, 'title must be 1-200 characters');
  if (typeof body.scheduled_at !== 'string' || Number.isNaN(Date.parse(body.scheduled_at))) {
    return validationFailed(res, 'scheduled_at must be a date and time');
  }
  const durationMinutes = cleanInt(body.duration_minutes, 15, 240);
  if (durationMinutes === false) return validationFailed(res, 'duration_minutes must be a whole number from 15 to 240');
  const mode = body.mode === undefined ? 'online' : body.mode;
  if (!cohorts.SESSION_MODES.includes(mode)) return validationFailed(res, 'mode must be in-person or online');
  const location = cleanOptionalText(body.location, 200);
  if (location === false) return validationFailed(res, 'location must be 1-200 characters');
  if (body.facilitator_id !== undefined && body.facilitator_id !== null && body.facilitator_id !== '') {
    if (typeof body.facilitator_id !== 'string' || !UUID_RE.test(body.facilitator_id)) {
      return validationFailed(res, 'facilitator_id must be a UUID');
    }
  }
  try {
    const session = await cohorts.createSession(req.user.id, cohortId, {
      title,
      scheduledAt: body.scheduled_at,
      durationMinutes,
      mode,
      location,
      facilitatorId: body.facilitator_id || null,
    });
    return res.status(201).json({ session });
  } catch (err) {
    return fail(res, next, err, 'Failed to create cohort session', 'cohort_session_create_failed');
  }
}

async function listSessionsAdmin(req, res, next) {
  const cohortId = idParam(req, 'cohortId');
  if (cohortId === null) return next(notFound('Cohort not found', 'cohort_not_found'));
  try {
    const sessions = await cohorts.listSessionsAdmin(cohortId);
    return res.json({ sessions });
  } catch (err) {
    return fail(res, next, err, 'Failed to list cohort sessions', 'cohort_sessions_admin_failed');
  }
}

async function completeSession(req, res, next) {
  const sessionId = idParam(req, 'sessionId');
  if (sessionId === null) return next(notFound('Session not found', 'session_not_found'));
  try {
    const session = await cohorts.completeSession(sessionId);
    return res.json({ session });
  } catch (err) {
    return fail(res, next, err, 'Failed to complete cohort session', 'cohort_session_complete_failed');
  }
}

async function cancelSession(req, res, next) {
  const sessionId = idParam(req, 'sessionId');
  if (sessionId === null) return next(notFound('Session not found', 'session_not_found'));
  const reason = cleanText(req.body?.cancelled_reason, 500, true);
  if (reason === false) return validationFailed(res, 'cancelled_reason must be 1-500 characters');
  try {
    const session = await cohorts.cancelSession(sessionId, reason);
    return res.json({ session });
  } catch (err) {
    return fail(res, next, err, 'Failed to cancel cohort session', 'cohort_session_cancel_failed');
  }
}

// ── Admin: attendance ───────────────────────────────────────────────

async function markAttendance(req, res, next) {
  const sessionId = idParam(req, 'sessionId');
  if (sessionId === null) return next(notFound('Session not found', 'session_not_found'));
  const marks = req.body?.marks;
  if (!Array.isArray(marks) || marks.length === 0 || marks.length > 1000) {
    return validationFailed(res, 'marks must be a non-empty list of at most 1000 entries');
  }
  for (const mark of marks) {
    if (!mark || typeof mark.learner_id !== 'string' || !UUID_RE.test(mark.learner_id)) {
      return validationFailed(res, 'each mark needs a learner_id UUID');
    }
    if (!cohorts.ATTENDANCE_STATUSES.includes(mark.status)) {
      return validationFailed(res, 'each mark status must be present, late, absent, or excused');
    }
    const note = cleanOptionalText(mark.note, 500);
    if (note === false) return validationFailed(res, 'each mark note must be 1-500 characters');
  }
  try {
    // G16-B14: the success path keeps its shape ({ attendance });
    // per-learner failures ride alongside as { errors }, so a batch
    // with one bad learner still commits the good marks.
    const { attendance, errors } = await cohorts.markAttendance(
      req.user.id,
      sessionId,
      marks.map((mark) => ({
        learnerId: mark.learner_id,
        status: mark.status,
        note: cleanOptionalText(mark.note, 500),
      })),
    );
    return res.json({ attendance, errors });
  } catch (err) {
    return fail(res, next, err, 'Failed to mark attendance', 'cohort_attendance_failed');
  }
}

async function listSessionAttendance(req, res, next) {
  const sessionId = idParam(req, 'sessionId');
  if (sessionId === null) return next(notFound('Session not found', 'session_not_found'));
  try {
    const out = await cohorts.listSessionAttendanceAdmin(sessionId);
    return res.json(out);
  } catch (err) {
    return fail(res, next, err, 'Failed to list session attendance', 'cohort_attendance_list_failed');
  }
}

// ── Admin: announcements ────────────────────────────────────────────

// G16-B24: notify enrolled members in capped-concurrency chunks
// instead of one sequential await per member. Idempotency keys are
// unchanged, so a retry never double-notifies. Returns honest
// counts: complete is true only when every attempted send landed.
const ANNOUNCEMENT_NOTIFY_CHUNK = 20;

async function fanOutAnnouncementNotifications({
  memberIds,
  authorId,
  cohortId,
  announcementId,
  send = sendNotification,
  chunkSize = ANNOUNCEMENT_NOTIFY_CHUNK,
}) {
  const recipients = (memberIds || []).filter((memberId) => memberId !== authorId);
  let sent = 0;
  let failed = 0;
  for (let i = 0; i < recipients.length; i += chunkSize) {
    const chunk = recipients.slice(i, i + chunkSize);
    const results = await Promise.allSettled(chunk.map((memberId) => send({
      userId: memberId,
      type: 'learn_cohort_announcement',
      data: { cohort_id: cohortId, announcement_id: announcementId },
      action_url: '/learn',
      idempotencyKey: `learn-cohort-announcement:${announcementId}:${memberId}`,
    })));
    for (const result of results) {
      if (result.status === 'fulfilled') sent += 1;
      else failed += 1;
    }
  }
  return { attempted: recipients.length, sent, failed, complete: failed === 0 };
}

async function createAnnouncement(req, res, next) {
  const cohortId = idParam(req, 'cohortId');
  if (cohortId === null) return next(notFound('Cohort not found', 'cohort_not_found'));
  const title = cleanText(req.body?.title, 200, true);
  if (title === false) return validationFailed(res, 'title must be 1-200 characters');
  const body = cleanText(req.body?.body, 5000, true);
  if (body === false) return validationFailed(res, 'body must be 1-5000 characters');
  try {
    const announcement = await cohorts.createAnnouncement(req.user.id, cohortId, { title, body });
    // G16-A1: every enrolled member learns about the announcement,
    // best-effort after the create; a failed send never fails it. The
    // author is not notified about their own announcement.
    // G16-B24: capped-concurrency fan-out with honest counts, so a
    // 1000-member cohort no longer serializes 1000 sends inside the
    // request and a partial failure never looks complete.
    let notifications;
    try {
      const memberIds = await cohorts.listEnrolledLearnerIds(cohorts.pool, cohortId);
      notifications = await fanOutAnnouncementNotifications({
        memberIds,
        authorId: req.user.id,
        cohortId,
        announcementId: announcement.id,
      });
    } catch (notifyErr) {
      logger.warn('Cohort announcement fan-out failed (non-fatal)', { error: notifyErr.message });
      notifications = { attempted: 0, sent: 0, failed: 0, complete: false };
    }
    if (!notifications.complete) {
      logger.warn('Cohort announcement notices incomplete', {
        announcementId: announcement.id,
        attempted: notifications.attempted,
        sent: notifications.sent,
        failed: notifications.failed,
      });
    }
    return res.status(201).json({ announcement, notifications });
  } catch (err) {
    return fail(res, next, err, 'Failed to create cohort announcement', 'cohort_announcement_create_failed');
  }
}

async function listAnnouncementsAdmin(req, res, next) {
  const cohortId = idParam(req, 'cohortId');
  if (cohortId === null) return next(notFound('Cohort not found', 'cohort_not_found'));
  try {
    const announcements = await cohorts.listAnnouncementsAdmin(cohortId);
    return res.json({ announcements });
  } catch (err) {
    return fail(res, next, err, 'Failed to list cohort announcements', 'cohort_announcements_admin_failed');
  }
}

async function deleteAnnouncement(req, res, next) {
  const cohortId = idParam(req, 'cohortId');
  if (cohortId === null) return next(notFound('Cohort not found', 'cohort_not_found'));
  const announcementId = idParam(req, 'announcementId');
  if (announcementId === null) return next(notFound('Announcement not found', 'announcement_not_found'));
  try {
    await cohorts.deleteAnnouncement(cohortId, announcementId);
    return res.json({ deleted: true });
  } catch (err) {
    return fail(res, next, err, 'Failed to delete cohort announcement', 'cohort_announcement_delete_failed');
  }
}

// ── Admin: roster ───────────────────────────────────────────────────

async function getRoster(req, res, next) {
  const cohortId = idParam(req, 'cohortId');
  if (cohortId === null) return next(notFound('Cohort not found', 'cohort_not_found'));
  try {
    const out = await cohorts.buildRosterAdmin(cohortId);
    return res.json(out);
  } catch (err) {
    return fail(res, next, err, 'Failed to load cohort roster', 'cohort_roster_failed');
  }
}

module.exports = {
  listCohorts,
  listMyCohorts,
  enrollInCohort,
  withdrawFromCohort,
  listCohortSessions,
  listMyAttendance,
  listCohortAnnouncements,
  getMyRosterRow,
  listCohortsAdmin,
  createCohort,
  closeCohort,
  reopenCohort,
  listCohortEnrollments,
  createSession,
  listSessionsAdmin,
  completeSession,
  cancelSession,
  markAttendance,
  listSessionAttendance,
  createAnnouncement,
  fanOutAnnouncementNotifications,
  ANNOUNCEMENT_NOTIFY_CHUNK,
  listAnnouncementsAdmin,
  deleteAnnouncement,
  getRoster,
};
