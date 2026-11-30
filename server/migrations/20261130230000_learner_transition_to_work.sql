-- Group 16 Slice 8h (836-840, D-985..D-989): Transition to work.
--
-- Verify-first: the application itself already exists — career_applications
-- through careers applyAsUser (careers spec §4.2, §7): rate limit, adult
-- gate, screener, profile snapshot, employer + applicant notices. A
-- learner has no learner-side way to apply from Learn: 8f only
-- shortlists and reminds. This migration adds exactly the four missing
-- learner-side tables; it seeds nothing, because no handoff, result
-- link, or first-assignment facts exist anywhere to seed from. Nothing
-- here moves money: applying, transferring progress, and first-
-- assignment support are free, and no payment, payout, or rail is
-- consulted on any path. No notice type is registered: the learner
-- reads their handoffs and results in Learn, and the employer reads
-- the normal career application; senders for handoff/result/check-in
-- notices are sibling gaps.
--
-- D-985 (836): an application handoff is the learner-side record of an
-- application (learner_application_handoffs: learner, opening,
-- application, optional published portfolio, frozen verified-progress
-- snapshot, missing-required count at handoff time). One handoff per
-- (learner, opening). The handoff runs the real careers apply in the
-- same transaction as the handoff row, so the application and its
-- record are created together or not at all; a learner who already
-- applied through Careers adopts the existing application instead of
-- failing. An attached portfolio must be the learner's own published
-- portfolio (a draft 409s).
-- D-986 (837): verified progress transfer is the frozen snapshot on
-- the handoff (verified skills per the D-970 derivation, completed
-- guides with timestamps, category badges, decided assessments). A
-- stored snapshot never rewrites itself; the learner can re-transfer
-- while the application is still active, which replaces the snapshot
-- and stamps a new captured_at. A final-stage application 409s.
-- D-987 (838): the missing evidence checklist derives live from the
-- same facts as the 8f match (learnerOpportunities.buildGaps); each
-- item names its next step (complete a guide that teaches the skill,
-- request an assessment where a rubric exists, set the preferred
-- language, complete guides to move the experience band). Missing
-- evidence never blocks a handoff; the handoff records how many
-- required items were missing at handoff time.
-- D-988 (839): an application result link is one open token link per
-- application (learner_application_result_links: token, expires_at,
-- revoked_at), expiring 7 days after creation (the G-6/G-7 link
-- precedent). The public read shows the live stage, opening,
-- employer, and the date the stage was last reached, never the
-- learner's identity. Expired, revoked, unknown, or draft-portfolio
-- links read as the same 404 as a missing link.
-- D-989 (840): first assignment support opens once the application
-- stage is hired (learner_first_assignments + items: one record per
-- application, five fixed starter items plus learner-added items).
-- Starter items can only be marked done, never deleted. A mentor
-- check-in request names an active matched mentor and a note; the
-- mentor is not notified (sibling gap: no notice sender for
-- check-in requests). Completing every item completes the support.

CREATE TABLE IF NOT EXISTS learner_application_handoffs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opening_id BIGINT NOT NULL REFERENCES career_openings(id) ON DELETE CASCADE,
  application_id BIGINT NOT NULL REFERENCES career_applications(id) ON DELETE CASCADE,
  portfolio_id UUID REFERENCES learner_portfolios(id) ON DELETE SET NULL,
  verified_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  missing_required_count INTEGER NOT NULL DEFAULT 0 CHECK (missing_required_count >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_application_handoffs_one_per_opening UNIQUE (learner_id, opening_id)
);
CREATE INDEX IF NOT EXISTS idx_learner_application_handoffs_learner
  ON learner_application_handoffs (learner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_learner_application_handoffs_application
  ON learner_application_handoffs (application_id);

CREATE TABLE IF NOT EXISTS learner_application_result_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id BIGINT NOT NULL REFERENCES career_applications(id) ON DELETE CASCADE,
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE CHECK (char_length(token) = 64),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_application_result_links_revoked_check CHECK (
    revoked_at IS NULL OR revoked_at >= created_at
  )
);
CREATE INDEX IF NOT EXISTS idx_learner_application_result_links_application
  ON learner_application_result_links (application_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_learner_application_result_links_token
  ON learner_application_result_links (token);

CREATE TABLE IF NOT EXISTS learner_first_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  application_id BIGINT NOT NULL REFERENCES career_applications(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  mentor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  mentor_checkin_note TEXT
    CHECK (mentor_checkin_note IS NULL OR char_length(btrim(mentor_checkin_note)) BETWEEN 1 AND 500),
  mentor_checkin_requested_at TIMESTAMPTZ,
  mentor_checkin_completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_first_assignments_one_per_application UNIQUE (application_id),
  CONSTRAINT learner_first_assignments_completed_check CHECK (
    (status = 'active' AND completed_at IS NULL)
    OR (status = 'completed' AND completed_at IS NOT NULL)
  ),
  CONSTRAINT learner_first_assignments_checkin_check CHECK (
    (mentor_checkin_requested_at IS NULL AND mentor_checkin_completed_at IS NULL AND mentor_id IS NULL)
    OR (mentor_checkin_requested_at IS NOT NULL AND mentor_id IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_learner_first_assignments_learner
  ON learner_first_assignments (learner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS learner_first_assignment_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL REFERENCES learner_first_assignments(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 200),
  is_starter BOOLEAN NOT NULL DEFAULT FALSE,
  done BOOLEAN NOT NULL DEFAULT FALSE,
  done_at TIMESTAMPTZ,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_first_assignment_items_done_check CHECK (
    (done = FALSE AND done_at IS NULL)
    OR (done = TRUE AND done_at IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_learner_first_assignment_items_assignment
  ON learner_first_assignment_items (assignment_id, sort ASC);
