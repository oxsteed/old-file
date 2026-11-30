-- Group 16 Slice 8a (801-805, D-883..D-887): Start learning.
--
-- Verify-first: the Learn domain already has a guide catalog
-- (learn_guides, migration 627, 117 published guides, English-only
-- content), per-guide completions (user_guide_completions), workforce
-- programs (learn_programs + learn_enrollments, migration
-- 20261119093003: a program is one guide category, completion is
-- derived), and a skills vocabulary (skills_lookup, migrations 037/053).
-- What does NOT exist: a learning-goal model (the `goals` table in
-- migration 031 is life-dashboard financial/task/career goals), a skill
-- baseline (user_skills in migration 039 is a helper marketplace
-- listing with hourly_rate/years_exp, not a baseline), lesson
-- prerequisites (no relation anywhere in the Learn domain), or guide
-- content in any language but English (no translation table, no locale
-- column). This migration adds exactly the three missing tables; it
-- seeds no goals, baselines, or prerequisites, because none of those
-- facts exist anywhere to seed from.
--
-- D-883 (801): a learner goal is stored, owner-scoped, and always tied
-- to stored content: kind 'program' (a learn_programs row) or kind
-- 'category' (a guide category). One current goal per user (partial
-- unique index); archive is a status, never a delete. No 'skill' kind:
-- the guide-skills vocabulary (349 distinct strings in the catalog)
-- and skills_lookup (1992 names) have zero overlap, so a skill-anchored
-- goal cannot derive a path from stored data; that mapping is a sibling
-- gap, not built here. No 'custom' kind: a goal with no stored content
-- behind it would make the path an empty invention.
-- D-885 (803): the baseline is the learner's own per-skill record
-- (level 'know' or 'learning'), keyed by the skill name exactly as it
-- appears in guide `skills` arrays, so the path can derive overlap
-- from stored facts. Any 1-200 char name may be recorded; the
-- vocabulary endpoint only suggests names that appear in guides.
-- D-886 (804): prerequisites are stored guide-to-guide relations,
-- admin-managed. No cycles by construction is enforced at write time
-- (recursive check in the service); the CHECK here only forbids a
-- guide prerequisiteing itself.

CREATE TABLE IF NOT EXISTS learner_goals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('program', 'category')),
  program_id UUID REFERENCES learn_programs(id) ON DELETE CASCADE,
  category TEXT,
  is_current BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_goals_kind_target_check CHECK (
    (kind = 'program' AND program_id IS NOT NULL AND category IS NULL)
    OR (kind = 'category' AND category IS NOT NULL AND program_id IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_learner_goals_user
  ON learner_goals (user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_goals_one_current
  ON learner_goals (user_id) WHERE is_current AND status = 'active';

CREATE TABLE IF NOT EXISTS learner_skill_baseline (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  skill_name TEXT NOT NULL CHECK (char_length(btrim(skill_name)) BETWEEN 1 AND 200),
  level TEXT NOT NULL CHECK (level IN ('know', 'learning')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_skill_baseline_user_skill_unique UNIQUE (user_id, skill_name)
);
CREATE INDEX IF NOT EXISTS idx_learner_skill_baseline_user
  ON learner_skill_baseline (user_id);

CREATE TABLE IF NOT EXISTS learn_guide_prerequisites (
  guide_id TEXT NOT NULL REFERENCES learn_guides(id) ON DELETE CASCADE,
  prerequisite_guide_id TEXT NOT NULL REFERENCES learn_guides(id) ON DELETE CASCADE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learn_guide_prerequisites_pk
    PRIMARY KEY (guide_id, prerequisite_guide_id),
  CONSTRAINT learn_guide_prerequisites_no_self_check
    CHECK (guide_id <> prerequisite_guide_id)
);
CREATE INDEX IF NOT EXISTS idx_learn_guide_prerequisites_prereq
  ON learn_guide_prerequisites (prerequisite_guide_id);
