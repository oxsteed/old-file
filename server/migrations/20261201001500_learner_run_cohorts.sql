-- Group 16 Slice 8i (841-845, D-990..D-994): Run cohorts.
--
-- Verify-first: no cohort model exists anywhere. The word "cohort"
-- appears in server code only in analytics completion-cohort tests
-- and metrics, which count restaurant cohorts, not learners. What
-- does exist and is reused: learn_programs + learn_enrollments
-- (migration 20261119093003: a program is a named bundle of one
-- guide category; enrollment completes when every published guide
-- in the category is completed), learner_mentor_sessions (8c:
-- scheduled/completed/cancelled with a state CHECK, the shape the
-- group schedule mirrors), learnerPortfolio.buildVerifiedSkills
-- (the D-970 derivation the roster counts), learnerPath
-- .loadPublishedGuides/.loadCompletionDetails (the guide counts the
-- roster derives), and the notifications table (no new notice type
-- is registered here: nothing sends one). This migration adds
-- exactly the five missing tables; it seeds nothing, because no
-- cohort, session, attendance, announcement, or roster facts exist
-- anywhere to seed from. Nothing here moves money: enrollment,
-- attendance, scheduling, announcements, and the roster are free,
-- and no payment, payout, or rail is consulted on any path.
--
-- D-990 (841): a cohort is an admin-created group bound to one
-- learn_programs row (learner_cohorts: name, description, start
-- and end dates, capacity, open/closed status). Enrollment
-- (learner_cohort_enrollments) is one active row per (learner,
-- cohort); enrolling auto-enrolls the learner in the cohort's
-- program in the same transaction, so the cohort never strands a
-- learner outside the program it teaches. Capacity is enforced at
-- enroll time; a closed cohort or a cohort past its end date
-- takes no new enrollments. Withdrawing is a status with a
-- timestamp, never a delete; re-enrolling opens a new row and the
-- history stays.
-- D-991 (842): attendance is an admin-marked record on a completed
-- session (learner_cohort_attendance: one row per (session,
-- learner), status present/late/absent/excused, who marked it and
-- when). Only a currently enrolled learner can be marked, and only
-- once the session is completed; a cancelled session takes no
-- attendance. Re-marking updates the row. Attendance is a record,
-- never a money event.
-- D-992 (843): a group session is a stored record on a cohort
-- (learner_cohort_sessions: title, scheduled time, duration,
-- in-person/online mode, location, optional facilitator, status
-- scheduled/completed/cancelled). Sessions in one cohort never
-- overlap, and a facilitator is never double-booked. No calendar
-- or video provider is wired: no provider exists for Learn.
-- D-993 (844): a cohort announcement is an in-app record on the
-- cohort (learner_cohort_announcements: title, body, admin
-- author), read by enrolled members in Learn. Nothing is sent
-- anywhere: no notice sender exists for cohort announcements.
-- An admin can delete a wrong notice; announcements are
-- admin-authored notices, not learner evidence, so no history is
-- lost that belongs to a learner.
-- D-994 (845): the completion roster derives live from stored
-- facts; no roster table. Per enrolled learner: the program
-- enrollment status (learn_enrollments), guides completed in the
-- program category over published guides in that category, the
-- verified-skill count (D-970 derivation), and the attendance
-- rate over completed sessions where attendance was taken
-- (present + late over sessions taken; unmarked learners count
-- as absent on a taken session). An admin reads the full roster;
-- a learner reads only their own row.

CREATE TABLE IF NOT EXISTS learner_cohorts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id UUID NOT NULL REFERENCES learn_programs(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  description TEXT CHECK (description IS NULL OR char_length(btrim(description)) BETWEEN 1 AND 1000),
  starts_on DATE NOT NULL,
  ends_on DATE NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 1000),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_cohorts_dates_check CHECK (ends_on >= starts_on)
);
CREATE INDEX IF NOT EXISTS idx_learner_cohorts_program
  ON learner_cohorts (program_id, starts_on ASC);
CREATE INDEX IF NOT EXISTS idx_learner_cohorts_open
  ON learner_cohorts (starts_on ASC) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS learner_cohort_enrollments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cohort_id UUID NOT NULL REFERENCES learner_cohorts(id) ON DELETE CASCADE,
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'enrolled' CHECK (status IN ('enrolled', 'withdrawn')),
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  withdrawn_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_cohort_enrollments_withdrawn_check CHECK (
    (status = 'enrolled' AND withdrawn_at IS NULL)
    OR (status = 'withdrawn' AND withdrawn_at IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_cohort_enrollments_one_active
  ON learner_cohort_enrollments (learner_id, cohort_id) WHERE status = 'enrolled';
CREATE INDEX IF NOT EXISTS idx_learner_cohort_enrollments_cohort
  ON learner_cohort_enrollments (cohort_id, enrolled_at ASC);
CREATE INDEX IF NOT EXISTS idx_learner_cohort_enrollments_learner
  ON learner_cohort_enrollments (learner_id, enrolled_at DESC);

CREATE TABLE IF NOT EXISTS learner_cohort_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cohort_id UUID NOT NULL REFERENCES learner_cohorts(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  scheduled_at TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 60 CHECK (duration_minutes BETWEEN 15 AND 240),
  mode TEXT NOT NULL DEFAULT 'online' CHECK (mode IN ('in-person', 'online')),
  location TEXT CHECK (location IS NULL OR char_length(btrim(location)) BETWEEN 1 AND 200),
  facilitator_id UUID REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  cancelled_reason TEXT CHECK (cancelled_reason IS NULL OR char_length(btrim(cancelled_reason)) BETWEEN 1 AND 500),
  completed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_cohort_sessions_state_check CHECK (
    (status = 'scheduled' AND completed_at IS NULL AND cancelled_at IS NULL AND cancelled_reason IS NULL)
    OR (status = 'completed' AND completed_at IS NOT NULL AND cancelled_at IS NULL AND cancelled_reason IS NULL)
    OR (status = 'cancelled' AND cancelled_at IS NOT NULL AND cancelled_reason IS NOT NULL AND completed_at IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_learner_cohort_sessions_cohort
  ON learner_cohort_sessions (cohort_id, scheduled_at ASC);
CREATE INDEX IF NOT EXISTS idx_learner_cohort_sessions_facilitator
  ON learner_cohort_sessions (facilitator_id, scheduled_at ASC);

CREATE TABLE IF NOT EXISTS learner_cohort_attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES learner_cohort_sessions(id) ON DELETE CASCADE,
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('present', 'late', 'absent', 'excused')),
  note TEXT CHECK (note IS NULL OR char_length(btrim(note)) BETWEEN 1 AND 500),
  marked_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  marked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_cohort_attendance_one_per_session UNIQUE (session_id, learner_id)
);
CREATE INDEX IF NOT EXISTS idx_learner_cohort_attendance_session
  ON learner_cohort_attendance (session_id, learner_id);
CREATE INDEX IF NOT EXISTS idx_learner_cohort_attendance_learner
  ON learner_cohort_attendance (learner_id, marked_at DESC);

CREATE TABLE IF NOT EXISTS learner_cohort_announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cohort_id UUID NOT NULL REFERENCES learner_cohorts(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 5000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_learner_cohort_announcements_cohort
  ON learner_cohort_announcements (cohort_id, created_at DESC);
