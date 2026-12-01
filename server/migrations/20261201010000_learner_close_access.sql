-- Group 16 Slice 8j (846-850, D-995..D-999): Close access.
--
-- Verify-first: mentor consent has no expiry anywhere (consent rows
-- carry granted_at/revoked_at only; matches carry no expiry; the
-- mentor read gates on status = 'granted' alone). No learner data
-- download exists (admin exports exist, but no learner-side export).
-- A published portfolio can be set back to draft, but its open
-- shares and links stay open, so re-publishing silently resurrects
-- access. Guide completions have no correction path (assessments
-- have appeals, submissions have revision; a completion recorded in
-- error is stuck). learn_enrollments has no exit state (status is
-- enrolled/completed only) and no unenroll path, while cohort
-- enrollment has withdraw. This migration adds exactly the missing
-- pieces; it seeds nothing.
--
-- D-995 (846): mentor access expires. learner_mentor_consents gains
-- expires_at (NULL = no expiry, which grandfathers grants made
-- before this change). New grants set it from a learner-chosen
-- duration (30/90/180 days, default 90). Expiry is enforced at
-- read time by loadActiveConsent, like the portfolio link expiry:
-- an expired grant reads as no consent. No CHECK on expires_at is
-- added: a clock correction, a backfill, or a test that backdates
-- expiry must be able to write a past value (the 8e link-expiry
-- CHECK had to be dropped for the same reason, migration
-- 20261130195600).
-- D-996 (847): no table. The download is generated on demand from
-- stored learner facts; nothing is stored for it, and link tokens
-- are never included (metadata only).
-- D-997 (848): no table. Withdrawal is a status change on the
-- portfolio (draft) plus revoked_at on its open shares and links.
-- D-998 (849): learner_training_corrections is the learner's request
-- to void a guide completion recorded in error. One open request
-- per (learner, guide); approve deletes the completion row (derived
-- receipts, progress, roster, and milestones self-correct; XP
-- events stay as append-only history); reject needs a note. History
-- is preserved: rows are never deleted.
-- D-999 (850): learner_program_exits is the stored exit plan for a
-- program exit. learn_enrollments gains status 'exited' plus
-- exited_at; exit is a status with a timestamp, never a delete, and
-- re-enrolling flips the same row back to enrolled (history stays
-- in the exit row). The plan snapshot records what the exit closed
-- (cohort enrollments withdrawn, program goal archived) and what it
-- kept (completions, receipts, verified skills, portfolio).

ALTER TABLE learner_mentor_consents
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

ALTER TABLE learn_enrollments
  ADD COLUMN IF NOT EXISTS exited_at TIMESTAMPTZ;

ALTER TABLE learn_enrollments
  DROP CONSTRAINT IF EXISTS learn_enrollments_status_check;
ALTER TABLE learn_enrollments
  ADD CONSTRAINT learn_enrollments_status_check
  CHECK (status IN ('enrolled', 'completed', 'exited'));
ALTER TABLE learn_enrollments
  DROP CONSTRAINT IF EXISTS learn_enrollments_exited_check;
ALTER TABLE learn_enrollments
  ADD CONSTRAINT learn_enrollments_exited_check CHECK (
    (status = 'exited' AND exited_at IS NOT NULL AND completed_at IS NULL)
    OR (status <> 'exited' AND exited_at IS NULL)
  );

CREATE TABLE IF NOT EXISTS learner_training_corrections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guide_id TEXT NOT NULL CHECK (char_length(btrim(guide_id)) BETWEEN 1 AND 100),
  reason TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'approved', 'rejected', 'withdrawn')),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note TEXT CHECK (decision_note IS NULL OR char_length(btrim(decision_note)) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_training_corrections_state_check CHECK (
    (status IN ('open', 'withdrawn') AND decided_at IS NULL AND decided_by IS NULL)
    OR (status IN ('approved', 'rejected') AND decided_at IS NOT NULL AND decided_by IS NOT NULL)
  ),
  CONSTRAINT learner_training_corrections_reject_note_check CHECK (
    status <> 'rejected' OR decision_note IS NOT NULL
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_training_corrections_one_open
  ON learner_training_corrections (learner_id, guide_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_learner_training_corrections_learner
  ON learner_training_corrections (learner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_learner_training_corrections_status
  ON learner_training_corrections (status, created_at DESC);

CREATE TABLE IF NOT EXISTS learner_program_exits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  program_id UUID NOT NULL REFERENCES learn_programs(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
  plan JSONB NOT NULL DEFAULT '{}'::jsonb,
  exited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_learner_program_exits_learner
  ON learner_program_exits (learner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_learner_program_exits_program
  ON learner_program_exits (program_id, created_at DESC);
