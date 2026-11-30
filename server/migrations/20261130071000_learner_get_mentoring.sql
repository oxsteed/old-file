-- Group 16 Slice 8c (811-815, D-893..D-897): Get mentoring.
--
-- Verify-first: no mentor model exists anywhere. The word "mentor"
-- appears in server code only as a comment in
-- learnerTrainingController.js ("mentor/assessor requests belong to
-- later sections") and as a locale word in pt.json. There is no mentor
-- role (user_role is customer/helper/helper_pro/broker/admin/
-- super_admin), no instructor/coach flag, and learn_programs carries
-- no instructor field. user_skills (migration 039) is a paid
-- marketplace listing (hourly_rate, years_exp) — not mentoring — and
-- the 8a/8b slices established that guide `skills` arrays are the
-- vocabulary mentors teach from (D-885 keying). user_consents
-- (migration 001) is clickwrap legal consent (consent_type enum +
-- version + ip_hash), not a per-person share grant, and access_grants
-- (progressive access) grants capabilities, not access to another
-- person's learning data. The booking model is money-tied
-- (jobs/escrow tiers) and cannot express a free mentoring session.
-- What does exist and is reused: learner_goals, learner_skill_baseline,
-- learner_practice_submissions + learner_practice_revision_requests
-- (8a/8b), user_guide_completions, learn_guides (19 categories, 117
-- published guides), users.preferred_language, and the notifications
-- table (no new notice type is registered here: nothing sends one).
-- This migration adds exactly the five missing tables; it seeds
-- nothing, because no mentor, consent, match, session, or feedback
-- facts exist anywhere to seed from.
--
-- D-893 (811): a mentor is a stored, self-declared profile
-- (learn_mentors), one per user; matching is derived from stored
-- facts — shared skills with the learner's baseline 'learning'
-- skills and shared categories with the learner's goal category —
-- shown as counts and lists, never a score. No approval workflow is
-- invented: any user may opt in as a mentor.
-- D-894 (812): consent is a stored per-(learner, mentor) record with
-- an explicit scope list (goals, baseline, submissions, progress,
-- receipts), granted/revoked states, and history preserved; the preview
-- shows the exact data that would be shared. Nothing is shared without
-- a granted consent, and revoking removes access immediately.
-- D-895 (813): a session is a stored record on an active match
-- (learner, mentor, scheduled_at, duration, status
-- scheduled/completed/cancelled). Overlap for the mentor or the
-- learner is refused; a past time is refused. No calendar or video
-- provider is wired: no provider exists for Learn.
-- D-896 (814): feedback is a stored record from a mentor on a
-- learner's submission or session. It requires an active match, and
-- submission feedback additionally requires a granted consent whose
-- scope includes 'submissions'. Feedback never rewrites the
-- submission; a mentor may attach a revision request to feedback
-- (requested_by is the mentor — see D-890 extension in the service).
-- D-897 (815): reassignment closes the old match as a stored state
-- (status closed + reason + timestamp, never deleted) and opens a new
-- match in the same transaction. The new mentor needs their own
-- granted consent; consent is never inherited. Session history stays
-- on the old match.

CREATE TABLE IF NOT EXISTS learn_mentors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  bio TEXT CHECK (bio IS NULL OR char_length(btrim(bio)) BETWEEN 1 AND 1000),
  skills TEXT[] NOT NULL DEFAULT '{}',
  categories TEXT[] NOT NULL DEFAULT '{}',
  languages TEXT[] NOT NULL DEFAULT '{en}',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  -- Array contents (each skill 1-200 chars; each language one of
  -- en/es/fr/ht/ar) are validated in the controller: Postgres forbids
  -- subqueries in CHECK constraints, so SQL cannot express them.
);
CREATE INDEX IF NOT EXISTS idx_learn_mentors_active
  ON learn_mentors (created_at ASC) WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS learner_mentor_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mentor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT[] NOT NULL,
  status TEXT NOT NULL DEFAULT 'granted' CHECK (status IN ('granted', 'revoked')),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_mentor_consents_scope_check CHECK (
    array_length(scope, 1) >= 1
  ),
  -- Each scope value must be one of goals/baseline/submissions/
  -- progress/receipts; validated in the controller (Postgres forbids
  -- subqueries in CHECK constraints).
  CONSTRAINT learner_mentor_consents_revoked_check CHECK (
    (status = 'granted' AND revoked_at IS NULL)
    OR (status = 'revoked' AND revoked_at IS NOT NULL)
  ),
  CONSTRAINT learner_mentor_consents_not_self CHECK (learner_id <> mentor_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_mentor_consents_one_granted
  ON learner_mentor_consents (learner_id, mentor_id) WHERE status = 'granted';
CREATE INDEX IF NOT EXISTS idx_learner_mentor_consents_learner
  ON learner_mentor_consents (learner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_learner_mentor_consents_mentor
  ON learner_mentor_consents (mentor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS learner_mentor_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mentor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  closed_reason TEXT CHECK (closed_reason IS NULL OR char_length(btrim(closed_reason)) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_mentor_matches_closed_check CHECK (
    (status = 'active' AND closed_at IS NULL AND closed_reason IS NULL)
    OR (status = 'closed' AND closed_at IS NOT NULL AND closed_reason IS NOT NULL)
  ),
  CONSTRAINT learner_mentor_matches_not_self CHECK (learner_id <> mentor_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_mentor_matches_one_active
  ON learner_mentor_matches (learner_id, mentor_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_learner_mentor_matches_learner
  ON learner_mentor_matches (learner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_learner_mentor_matches_mentor
  ON learner_mentor_matches (mentor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS learner_mentor_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES learner_mentor_matches(id) ON DELETE CASCADE,
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mentor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scheduled_at TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 30 CHECK (duration_minutes BETWEEN 15 AND 180),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  cancelled_reason TEXT CHECK (cancelled_reason IS NULL OR char_length(btrim(cancelled_reason)) BETWEEN 1 AND 500),
  completed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_mentor_sessions_state_check CHECK (
    (status = 'scheduled' AND completed_at IS NULL AND cancelled_at IS NULL AND cancelled_reason IS NULL)
    OR (status = 'completed' AND completed_at IS NOT NULL AND cancelled_at IS NULL AND cancelled_reason IS NULL)
    OR (status = 'cancelled' AND cancelled_at IS NOT NULL AND cancelled_reason IS NOT NULL AND completed_at IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_learner_mentor_sessions_match
  ON learner_mentor_sessions (match_id, scheduled_at ASC);
CREATE INDEX IF NOT EXISTS idx_learner_mentor_sessions_mentor
  ON learner_mentor_sessions (mentor_id, scheduled_at ASC) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS idx_learner_mentor_sessions_learner
  ON learner_mentor_sessions (learner_id, scheduled_at ASC) WHERE status = 'scheduled';

CREATE TABLE IF NOT EXISTS learner_mentor_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mentor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  submission_id UUID REFERENCES learner_practice_submissions(id) ON DELETE SET NULL,
  session_id UUID REFERENCES learner_mentor_sessions(id) ON DELETE SET NULL,
  body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_mentor_feedback_anchor_check CHECK (
    submission_id IS NOT NULL OR session_id IS NOT NULL
  ),
  CONSTRAINT learner_mentor_feedback_not_self CHECK (mentor_id <> learner_id)
);
CREATE INDEX IF NOT EXISTS idx_learner_mentor_feedback_learner
  ON learner_mentor_feedback (learner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_learner_mentor_feedback_mentor
  ON learner_mentor_feedback (mentor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_learner_mentor_feedback_submission
  ON learner_mentor_feedback (submission_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_learner_mentor_feedback_session
  ON learner_mentor_feedback (session_id, created_at DESC);
