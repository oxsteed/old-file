-- Group 16 Slice 8g (831-835, D-980): Plan growth follow-up.
--
-- The 20261130220000 migration created
-- idx_learner_growth_goals_one_active_target as a plain partial
-- unique index, but PostgreSQL treats NULL as distinct in a unique
-- index, so two active goals with the same (learner, kind,
-- category) and NULL skill_name/program_id never conflicted — the
-- duplicate-target 409 never fired (caught by
-- learnerPlanGrowth.db.test.js). This follow-up drops that index
-- and recreates it NULLS NOT DISTINCT (PostgreSQL 15+, already
-- used elsewhere in the codebase), so NULL target columns compare
-- equal and the one-active-goal-per-target rule holds. The
-- 20261130220000 file is untouched: applied migrations are
-- byte-immutable.
DROP INDEX IF EXISTS idx_learner_growth_goals_one_active_target;
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_growth_goals_one_active_target
  ON learner_growth_goals (learner_id, kind, category, skill_name, program_id)
  NULLS NOT DISTINCT
  WHERE status = 'active';
