-- Group 16 Slice 8d (816-820, D-955..D-959): Assess skills.
--
-- Verify-first: no rubric or assessment model exists anywhere. The
-- word "assessor" appears only in comments in
-- server/services/learnerTraining.js and
-- server/controllers/learnerTrainingController.js pointing at sections
-- 811-820. There is no assessor role (user_role is customer/helper/
-- helper_pro/broker/admin/super_admin), no rubric table, and no
-- assessment, decision, or appeal table. What does exist and is
-- reused: learner_skill_baseline (8a, the learner's per-skill record),
-- learn_mentors + learner_mentor_matches + learner_mentor_consents
-- (8c, the match and the fail-closed consent gate), learner_practice_
-- submissions + learner_practice_revision_requests (8b, the evidence),
-- user_guide_completions + learn_guides (skills TEXT[] is the
-- vocabulary, D-885), learner_mentor_feedback + learner_mentor_
-- sessions (8c/8d evidence), and the admin moderate_content gate the
-- other Learn admin endpoints use. This migration adds exactly the
-- five missing tables; it seeds nothing, because no rubric,
-- assessment, decision, or appeal facts exist anywhere to seed from.
-- Nothing here moves money: assessment is free, and no payment,
-- payout, or rail is consulted on any path. No notice type is
-- registered: the learner reads the assessment in their history and
-- the assessor reads it in their queue; a sender for request/decision/
-- appeal notices is a sibling gap.
--
-- D-955 (816): a rubric is an admin-managed standard per skill
-- (learner_assessment_rubrics, skill_name unique), with criteria rows
-- (learner_assessment_rubric_criteria: name, description, ordered
-- levels as JSONB, following the learn_guides steps/tools precedent).
-- An assessment needs a rubric for its skill. A rubric with any
-- assessment is immutable in the controller (409 rubric_in_use):
-- decisions reference criterion ids, so replacing criteria would
-- orphan past decisions.
-- D-956 (817): evidence is derived live from stored facts through the
-- existing consent-gated share; no evidence table is added here.
-- D-957 (818): an assessment is a stored row (learner_skill_
-- assessments: learner, assessor, match, skill, rubric, status
-- requested/decided/appealed/declined). One open assessment per
-- (learner, skill, assessor). The decision is an append-only row
-- (learner_assessment_decisions: per-criterion levels as JSONB
-- mapping criterion id to level label, overall outcome, note).
-- D-958 (819): an appeal is a stored row (learner_assessment_appeals:
-- reason, open/resolved, admin decision upheld/overturned, note).
-- One open appeal per assessment.
-- D-959 (820): history is the stored assessment with its decisions
-- and appeals; nothing is derived, deleted, or rewritten.

CREATE TABLE IF NOT EXISTS learner_assessment_rubrics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  skill_name TEXT NOT NULL UNIQUE
    CHECK (char_length(btrim(skill_name)) BETWEEN 1 AND 200),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_learner_assessment_rubrics_skill
  ON learner_assessment_rubrics (skill_name);

CREATE TABLE IF NOT EXISTS learner_assessment_rubric_criteria (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rubric_id UUID NOT NULL REFERENCES learner_assessment_rubrics(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  description TEXT
    CHECK (description IS NULL OR char_length(btrim(description)) BETWEEN 1 AND 500),
  levels JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_assessment_rubric_criteria_position_unique
    UNIQUE (rubric_id, position),
  -- Levels are an array of 2-6 {label, description} objects; the
  -- per-level shape is validated in the controller (Postgres cannot
  -- express object-shape checks in a CHECK constraint).
  CONSTRAINT learner_assessment_rubric_criteria_levels_check CHECK (
    jsonb_typeof(levels) = 'array'
    AND jsonb_array_length(levels) BETWEEN 2 AND 6
  )
);
CREATE INDEX IF NOT EXISTS idx_learner_assessment_rubric_criteria_rubric
  ON learner_assessment_rubric_criteria (rubric_id, position ASC);

CREATE TABLE IF NOT EXISTS learner_skill_assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assessor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id UUID NOT NULL REFERENCES learner_mentor_matches(id) ON DELETE CASCADE,
  skill_name TEXT NOT NULL CHECK (char_length(btrim(skill_name)) BETWEEN 1 AND 200),
  rubric_id UUID NOT NULL REFERENCES learner_assessment_rubrics(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'decided', 'appealed', 'declined', 'withdrawn')),
  decline_reason TEXT
    CHECK (decline_reason IS NULL OR char_length(btrim(decline_reason)) BETWEEN 1 AND 500),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ,
  declined_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_skill_assessments_not_self CHECK (learner_id <> assessor_id),
  -- decided_at is set exactly while a current decision stands
  -- (decided/appealed); an overturned appeal clears it, so a
  -- requested assessment never carries a stale decision time.
  CONSTRAINT learner_skill_assessments_state_check CHECK (
    (status = 'requested' AND decided_at IS NULL AND decline_reason IS NULL AND declined_at IS NULL)
    OR (status = 'decided' AND decided_at IS NOT NULL AND decline_reason IS NULL AND declined_at IS NULL)
    OR (status = 'appealed' AND decided_at IS NOT NULL AND decline_reason IS NULL AND declined_at IS NULL)
    OR (status = 'declined' AND decided_at IS NULL AND declined_at IS NOT NULL AND decline_reason IS NOT NULL)
    OR (status = 'withdrawn' AND decided_at IS NULL AND decline_reason IS NULL AND declined_at IS NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_skill_assessments_one_open
  ON learner_skill_assessments (learner_id, skill_name, assessor_id)
  WHERE status IN ('requested', 'appealed');
CREATE INDEX IF NOT EXISTS idx_learner_skill_assessments_learner
  ON learner_skill_assessments (learner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_learner_skill_assessments_assessor
  ON learner_skill_assessments (assessor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS learner_assessment_decisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES learner_skill_assessments(id) ON DELETE CASCADE,
  assessor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  outcome TEXT NOT NULL
    CHECK (outcome IN ('not_yet', 'developing', 'proficient', 'exemplary')),
  levels JSONB NOT NULL DEFAULT '{}'::jsonb,
  note TEXT NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Levels map criterion id to the chosen level label; the controller
  -- validates that every rubric criterion is present, each label is
  -- one of that criterion's level labels, and nothing extra is sent.
  CONSTRAINT learner_assessment_decisions_levels_check CHECK (
    jsonb_typeof(levels) = 'object'
  )
);
CREATE INDEX IF NOT EXISTS idx_learner_assessment_decisions_assessment
  ON learner_assessment_decisions (assessment_id, created_at DESC);

CREATE TABLE IF NOT EXISTS learner_assessment_appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES learner_skill_assessments(id) ON DELETE CASCADE,
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  decision TEXT CHECK (decision IS NULL OR decision IN ('upheld', 'overturned')),
  decision_note TEXT
    CHECK (decision_note IS NULL OR char_length(btrim(decision_note)) BETWEEN 1 AND 500),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_assessment_appeals_state_check CHECK (
    (status = 'open' AND decision IS NULL AND decision_note IS NULL
      AND decided_by IS NULL AND decided_at IS NULL)
    OR (status = 'resolved' AND decision IS NOT NULL AND decision_note IS NOT NULL
      AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_assessment_appeals_one_open
  ON learner_assessment_appeals (assessment_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_learner_assessment_appeals_learner
  ON learner_assessment_appeals (learner_id, created_at DESC);
