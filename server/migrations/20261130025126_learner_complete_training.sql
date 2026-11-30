-- Group 16 Slice 8b (806-810, D-888..D-892): Complete training.
--
-- Verify-first: the Learn domain already has a guide catalog
-- (learn_guides, migration 627), per-guide completions
-- (user_guide_completions, migration 281: guide_id + completed_at only),
-- guide opens (guide_view_events, migration 283: guide_id, user_id,
-- viewed_at), XP events (pulse_score_events, migration 303), category
-- badges (skill_badges, migration 284), and the 8a learner foundation
-- (learner_goals, learner_skill_baseline, learn_guide_prerequisites).
-- What does NOT exist: any started/in-progress lesson state (a completion
-- is the only progress record; a guide's steps are a stored JSONB array
-- with no per-step progress anywhere), any practice-task model
-- (guide_submissions is guide authoring, helper/consultant-gated with
-- admin review that publishes to the catalog — not learner practice
-- work; submitGuideVideo is community video for a guide), any revision
-- request, any completion receipt (no certificate model exists in Learn;
-- certificate hits elsewhere are other domains), or any learning
-- reminder delivery (no worker, no notice type; the per-type opt-out
-- mechanism notification_type_opt_outs exists for future sends).
-- This migration adds exactly the three missing tables; it seeds nothing,
-- because no progress, submission, or reminder facts exist anywhere to
-- seed from.
--
-- D-888 (806): lesson progress is derived live from stored facts —
-- completed (user_guide_completions), started (a guide_view_events row
-- for this user + guide), else not started. No per-step percentage is
-- invented: a guide's steps are stored, but no per-step progress is
-- stored anywhere, so progress is the state plus path counts.
-- D-889 (807): a practice submission is the learner's own text work for
-- a published lesson (body 1-5000 chars, optional http(s) link), one
-- first submission per (user, guide); a second first submission is 409
-- and the learner revises through the 808 flow. No file upload: the
-- platform upload middleware is memory-storage with no Learn storage
-- target, so a file would need a storage decision that is out of scope.
-- D-890 (808): a revision request is a stored record (reason 1-1000,
-- status open/withdrawn/superseded) that never edits the original
-- submission; a new version is a new submission row linked by
-- revision_of_id, and submitting it supersedes the request in the same
-- transaction. In this slice the requester is the submission owner;
-- mentor/assessor requests belong to later sections (811-820).
-- D-891 (809): a completion receipt is derived live from stored facts —
-- the completion row, the XP event, the category badge, and the goal /
-- enrollment it counts toward — never stored, never invented. A missing
-- XP event renders as no XP, never a recomputed number.
-- D-892 (810): learning reminder settings are one stored row per user
-- (enabled, cadence daily/weekly, continue nudges, milestone reminders),
-- default ON. No notice type is registered and no delivery worker is
-- built here: there is no sender yet, and a type with no sender is dead
-- config. Delivery is a sibling gap.

CREATE TABLE IF NOT EXISTS learner_practice_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guide_id TEXT NOT NULL REFERENCES learn_guides(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 5000),
  link_url TEXT CHECK (link_url IS NULL OR link_url ~ '^https?://'),
  version INTEGER NOT NULL DEFAULT 1,
  revision_of_id UUID REFERENCES learner_practice_submissions(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_practice_submissions_version_check CHECK (
    (revision_of_id IS NULL AND version = 1)
    OR (revision_of_id IS NOT NULL AND version >= 2)
  )
);
CREATE INDEX IF NOT EXISTS idx_learner_practice_user
  ON learner_practice_submissions (user_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_learner_practice_guide
  ON learner_practice_submissions (guide_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_practice_one_first
  ON learner_practice_submissions (user_id, guide_id) WHERE revision_of_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_practice_version
  ON learner_practice_submissions (user_id, guide_id, version);

CREATE TABLE IF NOT EXISTS learner_practice_revision_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES learner_practice_submissions(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'withdrawn', 'superseded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  CONSTRAINT learner_practice_revision_requests_resolved_check CHECK (
    (status = 'open' AND resolved_at IS NULL)
    OR (status <> 'open' AND resolved_at IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_learner_practice_revisions_submission
  ON learner_practice_revision_requests (submission_id, created_at DESC);

CREATE TABLE IF NOT EXISTS learner_reminder_settings (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  cadence TEXT NOT NULL DEFAULT 'daily' CHECK (cadence IN ('daily', 'weekly')),
  continue_nudges BOOLEAN NOT NULL DEFAULT TRUE,
  milestone_reminders BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
