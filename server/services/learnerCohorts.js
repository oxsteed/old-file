'use strict';

// Group 16 Slice 8i (841-845): Run cohorts — cohort enrollment
// (841), attendance tracker (842), group schedule (843), cohort
// announcement feed (844), completion roster (845).
//
// Verify-first: no cohort model exists anywhere. The word "cohort"
// appears only in analytics completion-cohort tests and metrics,
// which count restaurant cohorts, not learners. What is reused:
// learn_programs + learn_enrollments (a program is a named bundle
// of one guide category; enrollment completes when every published
// guide in the category is completed), learner_mentor_sessions
// (the scheduled/completed/cancelled state CHECK the group
// schedule mirrors), learnerPortfolio.buildVerifiedSkills (the
// D-970 derivation the roster counts), and learnerPath
// .loadPublishedGuides/.loadCompletionDetails (the guide counts
// the roster derives). Nothing here moves money: enrollment,
// attendance, scheduling, announcements, and the roster are free,
// and no payment, payout, or rail is consulted on any path. No
// notice type is registered: the learner reads announcements in
// Learn; senders for cohort/handoff/result-link/first-assignment
// events are sibling gaps.
//
// Fail-closed scope (see fail_closed_money_and_scope): every row
// this service reads or writes is cohort-scoped (the caller is an
// enrolled member, or an admin on the /admin routes). A cohort,
// session, attendance row, announcement, or roster id that belongs
// to another cohort — or a cohort the caller is not enrolled in —
// is the same 404 as a missing one. Withdrawing ends membership but
// keeps read access to the learner's own history (G16-B21): a
// withdrawn learner reads the cohort's sessions, announcements,
// attendance, and roster row, but cannot write to the cohort.
// G16-B22: that history is bounded by the learner's membership
// window(s): a withdrawn learner sees only announcements created and
// sessions scheduled inside an enrollment window, never future
// announcements or upcoming session locations after they left.

// D-990 (841): a cohort is an admin-created group bound to one
// learn_programs row. One active enrollment per (learner, cohort);
// enrolling auto-enrolls the learner in the cohort's program in
// the same transaction. Capacity is enforced at enroll time; a
// closed cohort or one past its end date takes no new enrollments.
// Withdrawing is a status, never a delete; re-enrolling opens a
// new row and the history stays.
// D-991 (842): attendance is an admin-marked record on a completed
// session, one row per (session, learner). Only a currently
// enrolled learner can be marked, and only once the session is
// completed; a cancelled session takes no attendance. Re-marking
// updates the row. Attendance is a record, never a money event.
// D-992 (843): a group session is a stored record on a cohort
// with a scheduled time, duration, mode, optional facilitator,
// and status scheduled/completed/cancelled. Sessions in one cohort
// never overlap, and a facilitator is never double-booked. No
// calendar or video provider is wired: no provider exists for
// Learn.
// D-993 (844): a cohort announcement is an in-app record on the
// cohort, written by an admin and read by enrolled members. Nothing
// is sent anywhere. An admin can delete a wrong notice;
// announcements are admin-authored notices, not learner evidence.
// D-994 (845): the completion roster derives live from stored
// facts; no roster table. Per enrolled learner: the program
// enrollment status, guides completed in the program category over
// published guides in that category, the verified-skill count
// (D-970 derivation), and the attendance rate over completed
// sessions (G16-B19: every completed session is taken, whether or
// not anyone was marked; an unmarked enrolled learner counts as
// absent on a taken session, per D-991). A learner counts against a
// session only when they were a member when it took place
// (G16-B15(ii)). An admin reads the full roster; a learner reads
// only their own row.

const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const portfolio = require('./learnerPortfolio');
const path = require('./learnerPath');

const ATTENDANCE_STATUSES = Object.freeze(['present', 'late', 'absent', 'excused']);
const SESSION_MODES = Object.freeze(['in-person', 'online']);

function notFound(message, code) {
  return new AppError(message, 404, code || 'not_found');
}

function conflict(message, code) {
  return new AppError(message, 409, code);
}

function displayName(row) {
  const first = String(row.first_name || '').trim();
  const last = String(row.last_name || '').trim();
  return [first, last].filter(Boolean).join(' ') || 'Learner';
}

// ── Serializers ─────────────────────────────────────────────────────

function serializeCohort(row, extra) {
  return {
    id: String(row.id),
    programId: String(row.program_id),
    programSlug: row.program_slug || null,
    programCategory: row.program_category || null,
    name: row.name,
    description: row.description || null,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    capacity: Number(row.capacity),
    status: row.status,
    enrolledCount: extra?.enrolledCount == null ? null : Number(extra.enrolledCount),
    seatsLeft: extra?.seatsLeft == null ? null : Number(extra.seatsLeft),
    myStatus: extra?.myStatus || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function serializeEnrollment(row, cohortRow) {
  return {
    id: String(row.id),
    cohortId: String(row.cohort_id),
    learnerId: String(row.learner_id),
    status: row.status,
    enrolledAt: row.enrolled_at,
    withdrawnAt: row.withdrawn_at || null,
    cohort: cohortRow ? serializeCohort(cohortRow) : null,
  };
}

function serializeSession(row) {
  // D-2383 (G16-B20, without reversing D-992): past sessions stay
  // creatable for backfill, but provenance is derived and shown.
  // A session whose record was created at or after its scheduled
  // end was recorded after the fact, never presented as planned.
  const scheduledMs = new Date(row.scheduled_at).getTime();
  const createdMs = new Date(row.created_at).getTime();
  const recordedAfterSession = Number.isFinite(scheduledMs) && Number.isFinite(createdMs)
    && createdMs >= scheduledMs + (Number(row.duration_minutes) || 0) * 60000;
  return {
    id: String(row.id),
    cohortId: String(row.cohort_id),
    title: row.title,
    scheduledAt: row.scheduled_at,
    durationMinutes: Number(row.duration_minutes),
    mode: row.mode,
    location: row.location || null,
    facilitatorId: row.facilitator_id ? String(row.facilitator_id) : null,
    facilitatorName: row.facilitator_name || null,
    status: row.status,
    cancelledReason: row.cancelled_reason || null,
    recordedAfterSession,
    completedAt: row.completed_at || null,
    cancelledAt: row.cancelled_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function serializeAttendance(row) {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    learnerId: String(row.learner_id),
    learnerName: row.learner_name || null,
    status: row.status,
    note: row.note || null,
    markedBy: String(row.marked_by),
    markedAt: row.marked_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function serializeAnnouncement(row) {
  return {
    id: String(row.id),
    cohortId: String(row.cohort_id),
    authorId: String(row.author_id),
    authorName: row.author_name || null,
    title: row.title,
    body: row.body,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ── Cohort reads ────────────────────────────────────────────────────

async function loadCohort(client, cohortId, { forUpdate = false } = {}) {
  const { rows } = await client.query(
    `SELECT c.*, p.slug AS program_slug, p.category AS program_category
       FROM learner_cohorts c
       JOIN learn_programs p ON p.id = c.program_id
      WHERE c.id = $1${forUpdate ? ' FOR UPDATE' : ''}`,
    [cohortId],
  );
  return rows[0] || null;
}

async function enrolledCounts(client, cohortIds) {
  if (!cohortIds.length) return new Map();
  const { rows } = await client.query(
    `SELECT cohort_id, COUNT(*)::int AS n
       FROM learner_cohort_enrollments
      WHERE cohort_id = ANY($1) AND status = 'enrolled'
      GROUP BY cohort_id`,
    [cohortIds],
  );
  return new Map(rows.map((r) => [String(r.cohort_id), r.n]));
}

async function myEnrollmentStatuses(client, learnerId, cohortIds) {
  if (!cohortIds.length) return new Map();
  const { rows } = await client.query(
    `SELECT cohort_id, status FROM learner_cohort_enrollments
      WHERE learner_id = $1 AND cohort_id = ANY($2) AND status = 'enrolled'`,
    [learnerId, cohortIds],
  );
  return new Map(rows.map((r) => [String(r.cohort_id), r.status]));
}

async function listCohorts(learnerId) {
  const rows = await clientQuery(
    `SELECT c.*, p.slug AS program_slug, p.category AS program_category
       FROM learner_cohorts c
       JOIN learn_programs p ON p.id = c.program_id
      WHERE c.status = 'open'
         OR EXISTS (SELECT 1 FROM learner_cohort_enrollments e
                     WHERE e.cohort_id = c.id AND e.learner_id = $1 AND e.status = 'enrolled')
      ORDER BY c.starts_on ASC, c.created_at ASC`,
    [learnerId],
  );
  const counts = await enrolledCounts(pool, rows.map((r) => r.id));
  const mine = await myEnrollmentStatuses(pool, learnerId, rows.map((r) => r.id));
  return rows.map((row) => {
    const enrolled = counts.get(String(row.id)) || 0;
    return serializeCohort(row, {
      enrolledCount: enrolled,
      seatsLeft: Math.max(0, Number(row.capacity) - enrolled),
      myStatus: mine.get(String(row.id)) || null,
    });
  });
}

async function clientQuery(text, params) {
  const { rows } = await pool.query(text, params || []);
  return rows;
}

async function listCohortsAdmin() {
  const rows = await clientQuery(
    `SELECT c.*, p.slug AS program_slug, p.category AS program_category
       FROM learner_cohorts c
       JOIN learn_programs p ON p.id = c.program_id
      ORDER BY c.created_at DESC`,
  );
  const counts = await enrolledCounts(pool, rows.map((r) => r.id));
  return rows.map((row) => {
    const enrolled = counts.get(String(row.id)) || 0;
    return serializeCohort(row, {
      enrolledCount: enrolled,
      seatsLeft: Math.max(0, Number(row.capacity) - enrolled),
    });
  });
}

async function activeEnrollment(client, learnerId, cohortId) {
  const { rows } = await client.query(
    `SELECT * FROM learner_cohort_enrollments
      WHERE learner_id = $1 AND cohort_id = $2 AND status = 'enrolled'`,
    [learnerId, cohortId],
  );
  return rows[0] || null;
}

// A learner reads a cohort's member surface only while enrolled.
// A stranger (or a withdrawn learner) reads the same 404 as a
// missing cohort.
async function requireMember(client, learnerId, cohortId) {
  const cohort = await loadCohort(client, cohortId);
  if (!cohort) throw notFound('Cohort not found', 'cohort_not_found');
  const enrollment = await activeEnrollment(client, learnerId, cohortId);
  if (!enrollment) throw notFound('Cohort not found', 'cohort_not_found');
  return { cohort, enrollment };
}

// G16-B21: withdrawing ends membership but not history. A withdrawn
// member keeps READ access to their own sessions, announcements,
// attendance, and roster row for cohorts they were enrolled in; a
// stranger still reads the same 404 as a missing cohort. Writes
// stay on requireMember: only a currently enrolled member may write.
// G16-B22: the read is bounded by membership window(s) once the
// learner is no longer enrolled. Re-enrollment opens a new row, so
// a learner can hold several windows; content inside ANY window is
// their history, content between or after windows is not. A
// currently enrolled member reads unbounded, exactly as before.
async function allEnrollments(client, learnerId, cohortId) {
  const { rows } = await client.query(
    `SELECT * FROM learner_cohort_enrollments
      WHERE learner_id = $1 AND cohort_id = $2
      ORDER BY enrolled_at DESC`,
    [learnerId, cohortId],
  );
  return rows;
}

async function requireMemberRead(client, learnerId, cohortId) {
  const cohort = await loadCohort(client, cohortId);
  if (!cohort) throw notFound('Cohort not found', 'cohort_not_found');
  const enrollments = await allEnrollments(client, learnerId, cohortId);
  if (!enrollments.length) throw notFound('Cohort not found', 'cohort_not_found');
  return {
    cohort,
    enrollment: enrollments[0],
    enrollments,
    isActiveMember: enrollments.some((e) => e.status === 'enrolled'),
  };
}

// G16-B22: SQL predicate keeping a timestamp column inside one of
// the learner's enrollment windows for this cohort. The caller
// binds cohort id and learner id as $1/$2 (the shape both bounded
// reads already use); `column` is a fixed literal from this file,
// never caller input.
function withinMembershipWindow(column) {
  return `EXISTS (SELECT 1 FROM learner_cohort_enrollments e
                   WHERE e.cohort_id = $1 AND e.learner_id = $2
                     AND ${column} >= e.enrolled_at
                     AND (e.withdrawn_at IS NULL OR ${column} <= e.withdrawn_at))`;
}

// ── 841: Cohort enrollment ──────────────────────────────────────────

async function createCohort(adminId, input) {
  const { rows: programRows } = await pool.query(
    'SELECT id FROM learn_programs WHERE id = $1',
    [input.programId],
  );
  if (!programRows.length) throw notFound('Program not found', 'program_not_found');
  const { rows } = await pool.query(
    `INSERT INTO learner_cohorts
       (program_id, name, description, starts_on, ends_on, capacity, status, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, 'open', $7)
     RETURNING *`,
    [
      input.programId,
      input.name,
      input.description || null,
      input.startsOn,
      input.endsOn,
      input.capacity,
      adminId,
    ],
  );
  const row = rows[0];
  const program = await pool.query(
    'SELECT slug, category FROM learn_programs WHERE id = $1',
    [row.program_id],
  );
  return serializeCohort(
    { ...row, program_slug: program.rows[0].slug, program_category: program.rows[0].category },
    { enrolledCount: 0, seatsLeft: Number(row.capacity) },
  );
}

async function setCohortStatus(cohortId, status) {
  const { rows } = await pool.query(
    `UPDATE learner_cohorts SET status = $2, updated_at = NOW()
      WHERE id = $1 RETURNING *`,
    [cohortId, status],
  );
  if (!rows.length) throw notFound('Cohort not found', 'cohort_not_found');
  const row = rows[0];
  const program = await pool.query(
    'SELECT slug, category FROM learn_programs WHERE id = $1',
    [row.program_id],
  );
  const counts = await enrolledCounts(pool, [row.id]);
  const enrolled = counts.get(String(row.id)) || 0;
  return serializeCohort(
    { ...row, program_slug: program.rows[0].slug, program_category: program.rows[0].category },
    { enrolledCount: enrolled, seatsLeft: Math.max(0, Number(row.capacity) - enrolled) },
  );
}

async function enrollInCohort(learnerId, cohortId) {
  return withTransaction(pool, async (client) => {
    // G16-B6: lock the cohort row for the whole transaction, so the
    // count below and the insert that follows are serialized with
    // every other enroll on this cohort. A plain count-then-INSERT
    // lets two concurrent enrolls both read one free seat and both
    // insert, overshooting capacity. The lock is released at COMMIT
    // or ROLLBACK with the transaction.
    const cohort = await loadCohort(client, cohortId, { forUpdate: true });
    if (!cohort) throw notFound('Cohort not found', 'cohort_not_found');
    const existing = await activeEnrollment(client, learnerId, cohortId);
    if (existing) {
      return { enrollment: serializeEnrollment(existing, cohort), alreadyEnrolled: true };
    }
    if (cohort.status !== 'open') {
      throw conflict('This cohort is closed to new enrollments', 'cohort_closed');
    }
    const today = new Date().toISOString().slice(0, 10);
    const endsOn = new Date(cohort.ends_on).toISOString().slice(0, 10);
    if (endsOn < today) {
      throw conflict('This cohort has ended', 'cohort_ended');
    }
    const { rows: countRows } = await client.query(
      `SELECT COUNT(*)::int AS n FROM learner_cohort_enrollments
        WHERE cohort_id = $1 AND status = 'enrolled'`,
      [cohortId],
    );
    if (countRows[0].n >= Number(cohort.capacity)) {
      throw conflict('This cohort is full', 'cohort_full');
    }
    const { rows } = await client.query(
      `INSERT INTO learner_cohort_enrollments (cohort_id, learner_id, status)
       VALUES ($1, $2, 'enrolled') RETURNING *`,
      [cohortId, learnerId],
    );
    // The cohort never strands a learner outside the program it
    // teaches: enroll in the program in the same transaction. A
    // completed program enrollment stays completed.
    await client.query(
      `INSERT INTO learn_enrollments (user_id, program_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, program_id) DO NOTHING`,
      [learnerId, cohort.program_id],
    );
    return { enrollment: serializeEnrollment(rows[0], cohort), alreadyEnrolled: false };
  }, 'cohort_enroll');
}

async function withdrawFromCohort(learnerId, cohortId) {
  const { rows } = await pool.query(
    `UPDATE learner_cohort_enrollments
        SET status = 'withdrawn', withdrawn_at = NOW(), updated_at = NOW()
      WHERE learner_id = $1 AND cohort_id = $2 AND status = 'enrolled'
      RETURNING *`,
    [learnerId, cohortId],
  );
  if (!rows.length) throw notFound('Cohort enrollment not found', 'cohort_enrollment_not_found');
  const cohort = await loadCohort(pool, cohortId);
  return serializeEnrollment(rows[0], cohort);
}

async function listMyCohorts(learnerId) {
  // G16-B21: withdrawn cohorts stay listed, so the learner can
  // still reach their own history. The client splits enrolled from
  // withdrawn into current and past sections. One row per cohort:
  // the latest enrollment wins, so a learner who withdrew and
  // re-enrolled sees the cohort once, as current.
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT DISTINCT ON (e.cohort_id)
              e.*, c.program_id, c.name, c.description, c.starts_on, c.ends_on,
              c.capacity, c.status AS cohort_status, c.created_at AS cohort_created_at,
              c.updated_at AS cohort_updated_at,
              p.slug AS program_slug, p.category AS program_category
         FROM learner_cohort_enrollments e
         JOIN learner_cohorts c ON c.id = e.cohort_id
         JOIN learn_programs p ON p.id = c.program_id
        WHERE e.learner_id = $1 AND e.status IN ('enrolled', 'withdrawn')
        ORDER BY e.cohort_id, e.enrolled_at DESC
     ) latest
     ORDER BY starts_on ASC, enrolled_at ASC`,
    [learnerId],
  );
  const counts = await enrolledCounts(pool, rows.map((r) => r.cohort_id));
  return rows.map((row) => {
    const enrolled = counts.get(String(row.cohort_id)) || 0;
    const cohortRow = {
      id: row.cohort_id,
      program_id: row.program_id,
      program_slug: row.program_slug,
      program_category: row.program_category,
      name: row.name,
      description: row.description,
      starts_on: row.starts_on,
      ends_on: row.ends_on,
      capacity: row.capacity,
      status: row.cohort_status,
      created_at: row.cohort_created_at,
      updated_at: row.cohort_updated_at,
    };
    const enrollment = serializeEnrollment(row, cohortRow);
    enrollment.cohort.enrolledCount = enrolled;
    enrollment.cohort.seatsLeft = Math.max(0, Number(row.capacity) - enrolled);
    return enrollment;
  });
}

const ENROLLMENT_ADMIN_STATUSES = Object.freeze(['enrolled', 'withdrawn', 'all']);

// G16-B16(i): admins can see withdrawn enrollments, not only the
// currently enrolled. Admin-only surface (the route is gated); the
// default stays enrolled-only so existing callers (attendance) keep
// their shape, and withdrawn rows surface only on explicit request.
async function listCohortEnrollmentsAdmin(cohortId, { status = 'enrolled' } = {}) {
  if (!ENROLLMENT_ADMIN_STATUSES.includes(status)) {
    throw new AppError('status must be enrolled, withdrawn, or all', 400, 'validation_failed');
  }
  const cohort = await loadCohort(pool, cohortId);
  if (!cohort) throw notFound('Cohort not found', 'cohort_not_found');
  const { rows } = await pool.query(
    `SELECT e.*, u.first_name, u.last_name
       FROM learner_cohort_enrollments e
       JOIN users u ON u.id = e.learner_id
      WHERE e.cohort_id = $1 AND ($2 = 'all' OR e.status = $2)
      ORDER BY e.enrolled_at ASC`,
    [cohortId, status],
  );
  return rows.map((row) => ({
    ...serializeEnrollment(row, cohort),
    learnerName: displayName(row),
  }));
}

// ── 843: Group schedule ─────────────────────────────────────────────

async function loadSession(client, sessionId) {
  const { rows } = await client.query(
    `SELECT s.*, u.first_name AS facilitator_first_name, u.last_name AS facilitator_last_name
       FROM learner_cohort_sessions s
       LEFT JOIN users u ON u.id = s.facilitator_id
      WHERE s.id = $1`,
    [sessionId],
  );
  if (!rows.length) return null;
  const row = rows[0];
  return {
    ...row,
    facilitator_name:
      row.facilitator_id && row.facilitator_first_name
        ? displayName({ first_name: row.facilitator_first_name, last_name: row.facilitator_last_name })
        : null,
  };
}

function sessionWindow(scheduledAt, durationMinutes) {
  const start = new Date(scheduledAt).getTime();
  return { start, end: start + Number(durationMinutes) * 60000 };
}

async function assertNoOverlap(client, cohortId, scheduledAt, durationMinutes, facilitatorId, excludeSessionId) {
  const { start, end } = sessionWindow(scheduledAt, durationMinutes);
  // G16-B12: the facilitator check spans every cohort, not just this
  // one. A facilitator booked in cohort A at 14:00 cannot take a
  // 14:30 session in cohort B. The same-cohort check stays scoped
  // to this cohort: two cohorts may run at the same time.
  const { rows } = await client.query(
    `SELECT id, cohort_id, facilitator_id, scheduled_at, duration_minutes
       FROM learner_cohort_sessions
      WHERE status = 'scheduled'
        AND (cohort_id = $1 OR ($3::uuid IS NOT NULL AND facilitator_id = $3))
        AND ($2::uuid IS NULL OR id <> $2)`,
    [cohortId, excludeSessionId || null, facilitatorId || null],
  );
  for (const row of rows) {
    const other = sessionWindow(row.scheduled_at, row.duration_minutes);
    const overlaps = start < other.end && other.start < end;
    if (!overlaps) continue;
    if (facilitatorId && row.facilitator_id && String(row.facilitator_id) === String(facilitatorId)) {
      throw conflict('The facilitator already has a session at that time', 'session_facilitator_overlap');
    }
    if (String(row.cohort_id) === String(cohortId)) {
      throw conflict('The cohort already has a session at that time', 'session_overlap');
    }
  }
}

async function createSession(adminId, cohortId, input) {
  const cohort = await loadCohort(pool, cohortId);
  if (!cohort) throw notFound('Cohort not found', 'cohort_not_found');
  // G16-B16(ii): a closed cohort takes no new sessions. Reopening
  // the cohort is the way back; sessions are never added to a
  // cohort that already closed.
  if (cohort.status !== 'open') {
    throw conflict('This cohort is closed to new sessions', 'cohort_closed');
  }
  if (input.facilitatorId) {
    const { rows } = await pool.query('SELECT id FROM users WHERE id = $1', [input.facilitatorId]);
    if (!rows.length) throw notFound('Facilitator not found', 'facilitator_not_found');
  }
  if (input.mode === 'in-person' && !input.location) {
    throw new AppError('An in-person session needs a location', 400, 'validation_failed');
  }
  await assertNoOverlap(pool, cohortId, input.scheduledAt, input.durationMinutes, input.facilitatorId || null, null);
  const { rows } = await pool.query(
    `INSERT INTO learner_cohort_sessions
       (cohort_id, title, scheduled_at, duration_minutes, mode, location, facilitator_id, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'scheduled')
     RETURNING *`,
    [
      cohortId,
      input.title,
      input.scheduledAt,
      input.durationMinutes,
      input.mode,
      input.location || null,
      input.facilitatorId || null,
    ],
  );
  const session = await loadSession(pool, rows[0].id);
  return serializeSession(session);
}

async function listSessionsForLearner(learnerId, cohortId) {
  const { cohort, isActiveMember } = await requireMemberRead(pool, learnerId, cohortId);
  // G16-B22: a withdrawn learner keeps only the sessions scheduled
  // inside their membership window(s); upcoming session locations
  // after they left are not theirs to read.
  const { rows } = await pool.query(
    `SELECT s.*, u.first_name AS facilitator_first_name, u.last_name AS facilitator_last_name
       FROM learner_cohort_sessions s
       LEFT JOIN users u ON u.id = s.facilitator_id
      WHERE s.cohort_id = $1
        ${isActiveMember ? '' : `AND ${withinMembershipWindow('s.scheduled_at')}`}
      ORDER BY s.scheduled_at ASC`,
    isActiveMember ? [cohortId] : [cohortId, learnerId],
  );
  return {
    cohort: serializeCohort(cohort),
    sessions: rows.map((row) => serializeSession({
      ...row,
      facilitator_name:
        row.facilitator_id && row.facilitator_first_name
          ? displayName({ first_name: row.facilitator_first_name, last_name: row.facilitator_last_name })
          : null,
    })),
  };
}

async function listSessionsAdmin(cohortId) {
  const cohort = await loadCohort(pool, cohortId);
  if (!cohort) throw notFound('Cohort not found', 'cohort_not_found');
  const { rows } = await pool.query(
    `SELECT s.*, u.first_name AS facilitator_first_name, u.last_name AS facilitator_last_name
       FROM learner_cohort_sessions s
       LEFT JOIN users u ON u.id = s.facilitator_id
      WHERE s.cohort_id = $1
      ORDER BY s.scheduled_at ASC`,
    [cohortId],
  );
  return rows.map((row) => serializeSession({
    ...row,
    facilitator_name:
      row.facilitator_id && row.facilitator_first_name
        ? displayName({ first_name: row.facilitator_first_name, last_name: row.facilitator_last_name })
        : null,
  }));
}

async function completeSession(sessionId) {
  const session = await loadSession(pool, sessionId);
  if (!session) throw notFound('Session not found', 'session_not_found');
  if (session.status !== 'scheduled') {
    throw conflict('Only a scheduled session can be completed', 'session_not_scheduled');
  }
  // G16-B16(iii): a session cannot complete before its scheduled
  // time. The time is the server's clock; a session that has not
  // happened yet has no attendance to record.
  if (new Date(session.scheduled_at).getTime() > Date.now()) {
    throw conflict('This session cannot be completed before its scheduled time', 'session_not_yet_due');
  }
  const { rows } = await pool.query(
    `UPDATE learner_cohort_sessions
        SET status = 'completed', completed_at = NOW(), updated_at = NOW()
      WHERE id = $1 AND status = 'scheduled'
      RETURNING *`,
    [sessionId],
  );
  if (!rows.length) {
    throw conflict('Only a scheduled session can be completed', 'session_not_scheduled');
  }
  const completed = await loadSession(pool, rows[0].id);
  return serializeSession(completed);
}

async function cancelSession(sessionId, reason) {
  const { rows } = await pool.query(
    `UPDATE learner_cohort_sessions
        SET status = 'cancelled', cancelled_at = NOW(), cancelled_reason = $2, updated_at = NOW()
      WHERE id = $1 AND status = 'scheduled'
      RETURNING *`,
    [sessionId, reason],
  );
  if (!rows.length) {
    const existing = await loadSession(pool, sessionId);
    if (!existing) throw notFound('Session not found', 'session_not_found');
    throw conflict('Only a scheduled session can be cancelled', 'session_not_scheduled');
  }
  const session = await loadSession(pool, rows[0].id);
  return serializeSession(session);
}

// ── 842: Attendance tracker ─────────────────────────────────────────

async function markAttendance(adminId, sessionId, marks) {
  return withTransaction(pool, async (client) => {
    const session = await loadSession(client, sessionId);
    if (!session) throw notFound('Session not found', 'session_not_found');
    if (session.status !== 'completed') {
      throw conflict('Attendance can only be marked on a completed session', 'session_not_completed');
    }
    // One enrollment read for the whole batch: active status and the
    // membership windows for every marked learner, joined in memory.
    const learnerIds = [...new Set(marks.map((m) => String(m.learnerId)))];
    const { rows: enrollmentRows } = await client.query(
      `SELECT learner_id, status, enrolled_at, withdrawn_at
         FROM learner_cohort_enrollments
        WHERE cohort_id = $1 AND learner_id = ANY($2)`,
      [session.cohort_id, learnerIds],
    );
    const enrollmentsByLearner = new Map();
    for (const row of enrollmentRows) {
      const key = String(row.learner_id);
      if (!enrollmentsByLearner.has(key)) enrollmentsByLearner.set(key, []);
      enrollmentsByLearner.get(key).push(row);
    }
    const out = [];
    // G16-B14: a bad learner no longer fails the whole batch. Valid
    // marks commit; each invalid learner gets its own error entry.
    const errors = [];
    for (const mark of marks) {
      const key = String(mark.learnerId);
      const rowsForLearner = enrollmentsByLearner.get(key) || [];
      const active = rowsForLearner.some((r) => r.status === 'enrolled');
      if (!active) {
        errors.push({
          learnerId: key,
          code: 'learner_not_enrolled',
          message: 'Only a currently enrolled learner can be marked present',
        });
        continue;
      }
      // G16-B15(ii): a learner counts against a session only when
      // they were a member when it took place. Marking a learner who
      // joined after the session is a per-learner error, not a row.
      const windows = rowsForLearner.map((r) => ({
        enrolledAt: new Date(r.enrolled_at),
        withdrawnAt: r.withdrawn_at ? new Date(r.withdrawn_at) : null,
      }));
      if (!enrolledAtSession(windows, session.scheduled_at)) {
        errors.push({
          learnerId: key,
          code: 'learner_not_enrolled_at_session',
          message: 'This learner was not enrolled when the session took place',
        });
        continue;
      }
      const { rows } = await client.query(
        `INSERT INTO learner_cohort_attendance (session_id, learner_id, status, note, marked_by, marked_at)
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT (session_id, learner_id)
         DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note,
                       marked_by = EXCLUDED.marked_by, marked_at = NOW(), updated_at = NOW()
         RETURNING *`,
        [sessionId, mark.learnerId, mark.status, mark.note || null, adminId],
      );
      out.push(rows[0]);
    }
    const learnerIdsOut = out.map((r) => r.learner_id);
    const { rows: named } = learnerIdsOut.length
      ? await client.query(
          'SELECT id, first_name, last_name FROM users WHERE id = ANY($1)',
          [learnerIdsOut],
        )
      : { rows: [] };
    const names = new Map(named.map((r) => [String(r.id), displayName(r)]));
    return {
      attendance: out.map((row) => serializeAttendance({ ...row, learner_name: names.get(String(row.learner_id)) || null })),
      errors,
    };
  }, 'cohort_attendance_mark');
}

async function listSessionAttendanceAdmin(sessionId) {
  const session = await loadSession(pool, sessionId);
  if (!session) throw notFound('Session not found', 'session_not_found');
  const { rows } = await pool.query(
    `SELECT a.*, u.first_name, u.last_name
       FROM learner_cohort_attendance a
       JOIN users u ON u.id = a.learner_id
      WHERE a.session_id = $1
      ORDER BY u.first_name ASC, u.last_name ASC`,
    [sessionId],
  );
  return {
    session: serializeSession(session),
    attendance: rows.map((row) => serializeAttendance({ ...row, learner_name: displayName(row) })),
  };
}

async function listMyAttendance(learnerId, cohortId) {
  const { cohort } = await requireMemberRead(pool, learnerId, cohortId);
  const { rows } = await pool.query(
    `SELECT a.*, s.id AS session_id, s.title AS session_title, s.scheduled_at AS session_scheduled_at
       FROM learner_cohort_attendance a
       JOIN learner_cohort_sessions s ON s.id = a.session_id
      WHERE a.learner_id = $1 AND s.cohort_id = $2
      ORDER BY s.scheduled_at ASC`,
    [learnerId, cohortId],
  );
  const windows = await loadEnrollmentWindows(pool, cohortId, [learnerId]);
  const memberWindows = windows.get(String(learnerId)) || [];
  const { rows: completedSessions } = await pool.query(
    `SELECT id, title, scheduled_at FROM learner_cohort_sessions
      WHERE cohort_id = $1 AND status = 'completed'
      ORDER BY scheduled_at ASC`,
    [cohortId],
  );
  const markedSessionIds = new Set(rows.map((r) => String(r.session_id)));
  const attendance = rows.map((row) => ({
    ...serializeAttendance(row),
    sessionId: String(row.session_id),
    sessionTitle: row.session_title,
    sessionScheduledAt: row.session_scheduled_at,
  }));
  // G16-B15(i): a completed session with no attendance row for the
  // learner surfaces as unmarked (D-991: unmarked = absent), so the
  // learner can see what was missed. Sessions from before the
  // learner enrolled never appear (G16-B15(ii)).
  for (const session of completedSessions) {
    if (markedSessionIds.has(String(session.id))) continue;
    if (!enrolledAtSession(memberWindows, session.scheduled_at)) continue;
    attendance.push({
      id: null,
      sessionId: String(session.id),
      learnerId: String(learnerId),
      learnerName: null,
      status: 'unmarked',
      note: null,
      markedBy: null,
      markedAt: null,
      createdAt: null,
      updatedAt: null,
      sessionTitle: session.title,
      sessionScheduledAt: session.scheduled_at,
    });
  }
  attendance.sort((a, b) => new Date(a.sessionScheduledAt) - new Date(b.sessionScheduledAt));
  return {
    cohort: serializeCohort(cohort),
    attendance,
  };
}

// ── 844: Cohort announcement feed ───────────────────────────────────

async function createAnnouncement(adminId, cohortId, input) {
  const cohort = await loadCohort(pool, cohortId);
  if (!cohort) throw notFound('Cohort not found', 'cohort_not_found');
  const { rows } = await pool.query(
    `INSERT INTO learner_cohort_announcements (cohort_id, author_id, title, body)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [cohortId, adminId, input.title, input.body],
  );
  const { rows: authorRows } = await pool.query(
    'SELECT first_name, last_name FROM users WHERE id = $1',
    [adminId],
  );
  return serializeAnnouncement({
    ...rows[0],
    author_name: authorRows.length ? displayName(authorRows[0]) : null,
  });
}

// G16-A1: the enrolled members of a cohort, for announcement
// delivery. Withdrawn members are not notified: they left the cohort.
async function listEnrolledLearnerIds(client, cohortId) {
  const { rows } = await client.query(
    `SELECT learner_id FROM learner_cohort_enrollments
      WHERE cohort_id = $1 AND status = 'enrolled'
      ORDER BY enrolled_at ASC`,
    [cohortId],
  );
  return rows.map((r) => String(r.learner_id));
}

async function listAnnouncementsForLearner(learnerId, cohortId) {
  const { cohort, isActiveMember } = await requireMemberRead(pool, learnerId, cohortId);
  // G16-B22: a withdrawn learner keeps only announcements created
  // inside their membership window(s); later announcements are for
  // current members.
  const { rows } = await pool.query(
    `SELECT a.*, u.first_name, u.last_name
       FROM learner_cohort_announcements a
       JOIN users u ON u.id = a.author_id
      WHERE a.cohort_id = $1
        ${isActiveMember ? '' : `AND ${withinMembershipWindow('a.created_at')}`}
      ORDER BY a.created_at DESC`,
    isActiveMember ? [cohortId] : [cohortId, learnerId],
  );
  return {
    cohort: serializeCohort(cohort),
    announcements: rows.map((row) => serializeAnnouncement({ ...row, author_name: displayName(row) })),
  };
}

async function listAnnouncementsAdmin(cohortId) {
  const cohort = await loadCohort(pool, cohortId);
  if (!cohort) throw notFound('Cohort not found', 'cohort_not_found');
  const { rows } = await pool.query(
    `SELECT a.*, u.first_name, u.last_name
       FROM learner_cohort_announcements a
       JOIN users u ON u.id = a.author_id
      WHERE a.cohort_id = $1
      ORDER BY a.created_at DESC`,
    [cohortId],
  );
  return rows.map((row) => serializeAnnouncement({ ...row, author_name: displayName(row) }));
}

async function deleteAnnouncement(cohortId, announcementId) {
  const { rows } = await pool.query(
    'DELETE FROM learner_cohort_announcements WHERE id = $1 AND cohort_id = $2 RETURNING id',
    [announcementId, cohortId],
  );
  if (!rows.length) throw notFound('Announcement not found', 'announcement_not_found');
  return { deleted: true };
}

// ── 845: Completion roster (derived live, never stored) ─────────────

// G16-B15(ii): a learner counts against a session only when they
// were a member when the session took place. Every enrollment row
// for the learner in this cohort is a membership window
// [enrolled_at, withdrawn_at]; a session counts when its scheduled
// time falls inside any window. A learner who joined after the
// session, or had already withdrawn, is never counted absent for it.
async function loadEnrollmentWindows(client, cohortId, learnerIds) {
  if (!learnerIds.length) return new Map();
  const { rows } = await client.query(
    `SELECT learner_id, enrolled_at, withdrawn_at
       FROM learner_cohort_enrollments
      WHERE cohort_id = $1 AND learner_id = ANY($2)`,
    [cohortId, learnerIds],
  );
  const out = new Map();
  for (const row of rows) {
    const key = String(row.learner_id);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push({
      enrolledAt: new Date(row.enrolled_at),
      withdrawnAt: row.withdrawn_at ? new Date(row.withdrawn_at) : null,
    });
  }
  return out;
}

function enrolledAtSession(windows, scheduledAt) {
  const when = new Date(scheduledAt);
  return (windows || []).some(
    (w) => w.enrolledAt <= when && (!w.withdrawnAt || when <= w.withdrawnAt),
  );
}

async function loadRosterMembers(client, cohort) {
  const { rows } = await client.query(
    `SELECT e.learner_id, u.first_name, u.last_name, le.status AS program_status
       FROM learner_cohort_enrollments e
       JOIN users u ON u.id = e.learner_id
       LEFT JOIN learn_enrollments le
         ON le.user_id = e.learner_id AND le.program_id = $2
      WHERE e.cohort_id = $1 AND e.status = 'enrolled'
      ORDER BY u.first_name ASC, u.last_name ASC`,
    [cohort.id, cohort.program_id],
  );
  return rows;
}

// A withdrawn learner's own row: the member record survives
// withdrawal (G16-B21), so their progress still derives from the
// same stored facts, scoped to the sessions they were a member for.
async function loadRosterMemberForLearner(client, cohort, learnerId) {
  const { rows } = await client.query(
    `SELECT e.learner_id, u.first_name, u.last_name, le.status AS program_status
       FROM learner_cohort_enrollments e
       JOIN users u ON u.id = e.learner_id
       LEFT JOIN learn_enrollments le
         ON le.user_id = e.learner_id AND le.program_id = $2
      WHERE e.cohort_id = $1 AND e.learner_id = $3
      ORDER BY e.enrolled_at DESC LIMIT 1`,
    [cohort.id, cohort.program_id, learnerId],
  );
  return rows[0] || null;
}

async function buildRosterRows(client, cohort, members) {
  const learnerIds = members.map((m) => m.learner_id);
  const guides = await path.loadPublishedGuides(client);
  const categoryGuides = guides.filter((g) => g.category === cohort.program_category);
  const totalGuides = categoryGuides.length;
  const categoryGuideIds = new Set(categoryGuides.map((g) => String(g.id)));
  // G16-B19: a taken session is a completed session, whether or not
  // anyone was marked. A completed session nobody was marked for
  // used to vanish from the denominator entirely.
  const { rows: completedSessions } = await client.query(
    `SELECT id, scheduled_at FROM learner_cohort_sessions
      WHERE cohort_id = $1 AND status = 'completed'
      ORDER BY scheduled_at ASC`,
    [cohort.id],
  );
  const completedSessionIds = completedSessions.map((r) => String(r.id));
  const { rows: attendanceRows } = completedSessionIds.length
    ? await client.query(
        `SELECT session_id, learner_id, status FROM learner_cohort_attendance
          WHERE session_id = ANY($1)`,
        [completedSessionIds],
      )
    : { rows: [] };
  const windows = await loadEnrollmentWindows(client, cohort.id, learnerIds);
  // G16-B17: completions and verified skills load once for the whole
  // roster, then join in memory, instead of once per learner.
  const completionsByLearner = await path.loadCompletionDetailsForUsers(client, learnerIds);
  const verifiedByLearner = await portfolio.buildVerifiedSkillsForLearners(client, learnerIds);
  const sessionById = new Map(completedSessions.map((s) => [String(s.id), s]));
  const attendanceByLearner = new Map();
  const markedSessionsByLearner = new Map();
  for (const row of attendanceRows) {
    const session = sessionById.get(String(row.session_id));
    if (!session) continue;
    const key = String(row.learner_id);
    // G16-B15(ii): a mark on a session from before the learner
    // enrolled (or after they withdrew) is not their record.
    if (!enrolledAtSession(windows.get(key), session.scheduled_at)) continue;
    const agg = attendanceByLearner.get(key) || { present: 0, late: 0, absent: 0, excused: 0 };
    if (row.status === 'present') agg.present += 1;
    else if (row.status === 'late') agg.late += 1;
    else if (row.status === 'absent') agg.absent += 1;
    else if (row.status === 'excused') agg.excused += 1;
    attendanceByLearner.set(key, agg);
    if (!markedSessionsByLearner.has(key)) markedSessionsByLearner.set(key, new Set());
    markedSessionsByLearner.get(key).add(String(row.session_id));
  }
  const out = [];
  for (const row of members) {
    const learnerId = String(row.learner_id);
    const memberWindows = windows.get(learnerId) || [];
    const eligibleSessions = completedSessions.filter((s) => enrolledAtSession(memberWindows, s.scheduled_at));
    const sessionsTaken = eligibleSessions.length;
    const marked = markedSessionsByLearner.get(learnerId) || new Set();
    // G16-B19: an enrolled learner with no mark for a taken session
    // counts as absent on it (D-991: unmarked = absent).
    const unmarkedAbsent = eligibleSessions.filter((s) => !marked.has(String(s.id))).length;
    const completions = completionsByLearner.get(learnerId) || new Map();
    let guidesCompleted = 0;
    for (const guideId of categoryGuideIds) {
      if (completions.has(guideId)) guidesCompleted += 1;
    }
    const verified = verifiedByLearner.get(learnerId) || [];
    const att = attendanceByLearner.get(learnerId) || { present: 0, late: 0, absent: 0, excused: 0 };
    att.absent += unmarkedAbsent;
    const attended = att.present + att.late;
    out.push({
      learnerId,
      learnerName: displayName(row),
      programStatus: row.program_status || 'not_enrolled',
      guidesCompleted,
      guidesTotal: totalGuides,
      verifiedSkills: verified.filter((s) => s.verified).length,
      attendance: {
        present: att.present,
        late: att.late,
        absent: att.absent,
        excused: att.excused,
        sessionsTaken,
        rate: sessionsTaken === 0 ? null : Math.round((attended / sessionsTaken) * 100),
      },
      completed: row.program_status === 'completed',
    });
  }
  return out;
}

async function buildRosterAdmin(cohortId) {
  const cohort = await loadCohort(pool, cohortId);
  if (!cohort) throw notFound('Cohort not found', 'cohort_not_found');
  const members = await loadRosterMembers(pool, cohort);
  const rows = await buildRosterRows(pool, cohort, members);
  return { cohort: serializeCohort(cohort), roster: rows };
}

async function buildMyRosterRow(learnerId, cohortId) {
  const { cohort } = await requireMemberRead(pool, learnerId, cohortId);
  const members = await loadRosterMembers(pool, cohort);
  let mine = members.find((m) => String(m.learner_id) === String(learnerId));
  if (mine) {
    const rows = await buildRosterRows(pool, cohort, members);
    mine = rows.find((r) => r.learnerId === String(learnerId));
  } else {
    // Withdrawn members read their own row from their enrollment
    // history (G16-B21); the admin roster never lists them.
    const single = await loadRosterMemberForLearner(pool, cohort, learnerId);
    if (!single) throw notFound('Cohort enrollment not found', 'cohort_enrollment_not_found');
    const rows = await buildRosterRows(pool, cohort, [single]);
    mine = rows[0];
  }
  if (!mine) throw notFound('Cohort enrollment not found', 'cohort_enrollment_not_found');
  return { cohort: serializeCohort(cohort), row: mine };
}

module.exports = {
  pool,
  ATTENDANCE_STATUSES,
  SESSION_MODES,
  ENROLLMENT_ADMIN_STATUSES,
  serializeCohort,
  serializeEnrollment,
  serializeSession,
  serializeAttendance,
  serializeAnnouncement,
  loadCohort,
  listCohorts,
  listCohortsAdmin,
  createCohort,
  setCohortStatus,
  enrollInCohort,
  withdrawFromCohort,
  listMyCohorts,
  listCohortEnrollmentsAdmin,
  createSession,
  listSessionsForLearner,
  listSessionsAdmin,
  completeSession,
  cancelSession,
  markAttendance,
  listSessionAttendanceAdmin,
  listMyAttendance,
  createAnnouncement,
  listEnrolledLearnerIds,
  listAnnouncementsForLearner,
  listAnnouncementsAdmin,
  deleteAnnouncement,
  buildRosterAdmin,
  buildMyRosterRow,
};
