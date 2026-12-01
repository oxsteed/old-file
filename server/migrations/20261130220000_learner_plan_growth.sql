-- Group 16 Slice 8g (831-835, D-980..D-984): Plan growth.
--
-- Verify-first: the Learn domain already has a learning-goal model
-- (learner_goals, 8a: kind program/category, one current goal, tied
-- to stored content), guide completions (user_guide_completions),
-- category badges (skill_badges, migration 284), decided
-- assessments (learner_skill_assessments + learner_assessment_decisions,
-- 8d), mentor sessions (learner_mentor_sessions, 8c), enrollments
-- (learn_enrollments, migration 20261119093003), portfolios/shares/
-- links (8e), shortlist/reminders (8f), the Pulse Score XP ledger
-- (pulse_score_events, migration 303: a learn_guide_completion
-- awards 10/25/50 XP by difficulty), and a businesses table
-- (migration 034). What does not exist: a measurable growth-goal
-- model (learner_goals has no target count and no skill kind — the
-- 8a decision refused both), a Pulse Score explanation anywhere
-- (the Life pulse score never reads pulse_score_events, verified
-- firsthand: lifePulseController.js has no reference to it), a
-- milestone read, an equipment-goal model (planned_needs is a
-- life-domain table with job-posting side effects and only
-- car_care/personal_care/other categories, so it is not reused),
-- or a business-readiness plan. This migration adds exactly the
-- four missing tables; progress, milestones, XP, and readiness
-- checks are all derived live from stored facts, never stored.
-- Nothing here moves money: equipment goals track learner-entered
-- numbers only, no payment, payout, or rail is consulted on any
-- path. No notice type is registered: nothing is sent anywhere.
--
-- D-980 (831): a growth goal is a measurable target over stored
-- learner facts — complete N guides in a category, earn a verified
-- skill, or complete a program. Progress and the reached date
-- derive live (the Nth completion's timestamp, the deciding
-- decision's time, the enrollment's completed_at); no progress
-- column is stored. One active goal per (learner, kind, target);
-- archive is a status, never a delete.
-- D-981 (832): the Pulse Score explanation states the life score
-- honestly — round(income / obligations * 100), capped at 100,
-- null when no income, expense, or obligation data exists — and
-- that learning XP is recorded in pulse_score_events but does not
-- move that number. The endpoint never recomputes the life score
-- (that is ~700 lines in lifePulseController.js); it returns the
-- formula, the learner's XP ledger, and the live endpoint
-- (GET /api/life/pulse) where the number itself lives.
-- D-982 (833): learning milestones derive live from stored facts
-- (completions, badges, decided assessments, completed sessions,
-- completed enrollments, work samples, published portfolio, shares,
-- links, shortlist, done reminders). No milestone table is added;
-- a count milestone's achieved date is the Nth event's timestamp.
-- D-983 (834): an equipment goal is a learner-entered target cost
-- and an amount set aside, both plain numbers. Funded reads live
-- (saved >= cost); progress is capped at 100 for display. The
-- amounts are never a transfer, a hold, or a ledger entry.
-- D-984 (835): a business readiness plan is one active plan per
-- learner with derived checks (verified skill, 5 completed guides,
-- a completed mentor session, a published portfolio, a shortlisted
-- opportunity, a businesses row) plus the learner's own manual
-- steps. Ready means every derived check is met and every manual
-- step is done; with no manual steps, the derived checks alone
-- decide. Archive is a status, never a delete.

CREATE TABLE IF NOT EXISTS learner_growth_goals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('complete_guides', 'earn_verified_skill', 'complete_program')),
  category TEXT
    CHECK (category IS NULL OR char_length(btrim(category)) BETWEEN 1 AND 100),
  skill_name TEXT
    CHECK (skill_name IS NULL OR char_length(btrim(skill_name)) BETWEEN 1 AND 200),
  program_id UUID REFERENCES learn_programs(id) ON DELETE CASCADE,
  target_count INTEGER
    CHECK (target_count IS NULL OR target_count BETWEEN 1 AND 100),
  target_date DATE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_growth_goals_kind_target_check CHECK (
    (kind = 'complete_guides' AND category IS NOT NULL AND target_count IS NOT NULL
      AND skill_name IS NULL AND program_id IS NULL)
    OR (kind = 'earn_verified_skill' AND skill_name IS NOT NULL
      AND category IS NULL AND target_count IS NULL AND program_id IS NULL)
    OR (kind = 'complete_program' AND program_id IS NOT NULL
      AND category IS NULL AND skill_name IS NULL AND target_count IS NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_growth_goals_one_active_target
  ON learner_growth_goals (learner_id, kind, category, skill_name, program_id)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_learner_growth_goals_learner
  ON learner_growth_goals (learner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS learner_equipment_goals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  note TEXT
    CHECK (note IS NULL OR char_length(btrim(note)) BETWEEN 1 AND 500),
  estimated_cost NUMERIC(10,2) NOT NULL
    CHECK (estimated_cost > 0 AND estimated_cost <= 1000000),
  saved_amount NUMERIC(10,2) NOT NULL DEFAULT 0
    CHECK (saved_amount >= 0 AND saved_amount <= 1000000),
  target_date DATE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_learner_equipment_goals_learner
  ON learner_equipment_goals (learner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS learner_business_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_name TEXT
    CHECK (business_name IS NULL OR char_length(btrim(business_name)) BETWEEN 1 AND 200),
  target_date DATE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_business_plans_one_active
  ON learner_business_plans (learner_id)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_learner_business_plans_learner
  ON learner_business_plans (learner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS learner_business_plan_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID NOT NULL REFERENCES learner_business_plans(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 200),
  done BOOLEAN NOT NULL DEFAULT FALSE,
  position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_learner_business_plan_steps_plan
  ON learner_business_plan_steps (plan_id, position ASC, created_at ASC);
