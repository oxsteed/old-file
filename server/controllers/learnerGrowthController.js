'use strict';

// Group 16 Slice 8g (831-835): Plan growth — growth goals (831),
// Pulse Score explanation (832), learning milestone dashboard (833),
// equipment goal tracker (834), business readiness plan (835).
//
// Owner-scoped throughout: a learner's goals, equipment goals, and
// business plan are theirs, and an id in the path that belongs to
// someone else (or does not exist) is the same 404 as a missing
// one. Progress, milestones, and readiness checks derive live from
// stored learner facts on every read. No money moves anywhere in
// this slice: equipment amounts are learner-entered numbers only,
// and no notice is sent anywhere.

const pool = require('../db');
const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const growth = require('../services/learnerGrowth');
const path = require('../services/learnerPath');

function validationFailed(res, message) {
  return res.status(400).json({ error: message, code: 'validation_failed' });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function notFound(message, code) {
  return new AppError(message, 404, code || 'not_found');
}

function idParam(req) {
  const raw = String(req.params.id || req.params.stepId || '');
  return UUID_RE.test(raw) ? raw : null;
}

async function goalValidationLists() {
  const guides = await path.loadPublishedGuides(pool);
  const programs = await path.loadActivePrograms(pool);
  return { categories: path.guideCategories(guides), programs };
}

// ── 831: Growth goals ─────────────────────────────────────────────────
// D-980: measurable targets over stored facts; progress derives live.

async function listGrowthGoals(req, res, next) {
  try {
    const goals = await growth.loadGrowthGoals(pool, req.user.id);
    return res.json({ goals });
  } catch (err) {
    logger.error('Error listing growth goals', { error: err });
    return next(new AppError('Failed to list growth goals', 500, 'growth_goals_failed'));
  }
}

async function createGrowthGoal(req, res, next) {
  let cleaned;
  try {
    cleaned = growth.cleanGrowthGoal(req.body || {}, await goalValidationLists());
  } catch (err) {
    logger.error('Error validating growth goal', { error: err });
    return next(new AppError('Failed to create growth goal', 500, 'growth_goals_failed'));
  }
  if (cleaned === false) return validationFailed(res, 'growth goal is invalid');
  if (cleaned === null) return validationFailed(res, 'growth goal must be an object');
  try {
    const { rows } = await pool.query(
      `INSERT INTO learner_growth_goals
         (learner_id, kind, category, skill_name, program_id, target_count, target_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [req.user.id, cleaned.kind, cleaned.category, cleaned.skillName, cleaned.programId, cleaned.targetCount, cleaned.targetDate],
    );
    const goals = await growth.loadGrowthGoals(pool, req.user.id);
    return res.status(201).json({ goal: goals.find((g) => g.id === String(rows[0].id)) });
  } catch (err) {
    if (err?.code === '23505') {
      return res.status(409).json({
        error: 'You already have an active goal for this target',
        code: 'growth_goal_exists',
      });
    }
    logger.error('Error creating growth goal', { error: err });
    return next(new AppError('Failed to create growth goal', 500, 'growth_goals_failed'));
  }
}

async function archiveGrowthGoal(req, res, next) {
  const goalId = idParam(req);
  if (goalId === null) return next(notFound('Growth goal not found', 'growth_goal_not_found'));
  try {
    const { rows } = await pool.query(
      `UPDATE learner_growth_goals
          SET status = 'archived', updated_at = NOW()
        WHERE id = $1 AND learner_id = $2 AND status = 'active'
        RETURNING *`,
      [goalId, req.user.id],
    );
    if (!rows[0]) {
      const existing = await pool.query(
        `SELECT id FROM learner_growth_goals WHERE id = $1 AND learner_id = $2`,
        [goalId, req.user.id],
      );
      if (!existing.rows[0]) return next(notFound('Growth goal not found', 'growth_goal_not_found'));
      return res.status(409).json({
        error: 'This growth goal is already archived',
        code: 'growth_goal_archived',
      });
    }
    const goals = await growth.loadGrowthGoals(pool, req.user.id);
    return res.json({ goal: goals.find((g) => g.id === goalId) || null, archived: true });
  } catch (err) {
    logger.error('Error archiving growth goal', { error: err });
    return next(new AppError('Failed to archive growth goal', 500, 'growth_goals_failed'));
  }
}

// ── 832: Pulse Score explanation ──────────────────────────────────────
// D-981: the formula, the components, and the learner's XP ledger.
// Learning XP does not move the life Pulse Score number.

async function getPulseExplanation(req, res, next) {
  try {
    const explanation = await growth.loadPulseExplanation(pool, req.user.id);
    return res.json(explanation);
  } catch (err) {
    logger.error('Error loading Pulse Score explanation', { error: err });
    return next(new AppError('Failed to load Pulse Score explanation', 500, 'pulse_explanation_failed'));
  }
}

// ── 833: Learning milestone dashboard ─────────────────────────────────
// D-982: milestones derive live from stored facts; no milestone table.

async function listMilestones(req, res, next) {
  try {
    const result = await growth.listMilestones(pool, req.user.id);
    return res.json(result);
  } catch (err) {
    logger.error('Error listing learning milestones', { error: err });
    return next(new AppError('Failed to list learning milestones', 500, 'milestones_failed'));
  }
}

// ── 834: Equipment goal tracker ───────────────────────────────────────
// D-983: learner-entered amounts only; funded reads live. No money
// moves: no transfer, hold, or ledger entry on any path.

async function listEquipmentGoals(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT * FROM learner_equipment_goals
        WHERE learner_id = $1 AND status = 'active'
        ORDER BY created_at ASC`,
      [req.user.id],
    );
    return res.json({ equipmentGoals: rows.map((r) => growth.serializeEquipmentGoal(r)) });
  } catch (err) {
    logger.error('Error listing equipment goals', { error: err });
    return next(new AppError('Failed to list equipment goals', 500, 'equipment_goals_failed'));
  }
}

async function createEquipmentGoal(req, res, next) {
  const cleaned = growth.cleanEquipmentGoal(req.body || {});
  if (cleaned === false) return validationFailed(res, 'equipment goal is invalid');
  if (cleaned === null) return validationFailed(res, 'equipment goal must be an object');
  try {
    const { rows } = await pool.query(
      `INSERT INTO learner_equipment_goals
         (learner_id, title, note, estimated_cost, saved_amount, target_date)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [req.user.id, cleaned.title, cleaned.note ?? null, cleaned.estimatedCost, cleaned.savedAmount ?? 0, cleaned.targetDate ?? null],
    );
    return res.status(201).json({ equipmentGoal: growth.serializeEquipmentGoal(rows[0]) });
  } catch (err) {
    logger.error('Error creating equipment goal', { error: err });
    return next(new AppError('Failed to create equipment goal', 500, 'equipment_goals_failed'));
  }
}

function equipmentSetClause(cleaned) {
  const sets = [];
  const values = [];
  const push = (column, value) => {
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  };
  if (cleaned.title !== undefined) push('title', cleaned.title);
  if (cleaned.note !== undefined) push('note', cleaned.note);
  if (cleaned.estimatedCost !== undefined) push('estimated_cost', cleaned.estimatedCost);
  if (cleaned.savedAmount !== undefined) push('saved_amount', cleaned.savedAmount);
  if (cleaned.targetDate !== undefined) push('target_date', cleaned.targetDate);
  return { sets, values };
}

async function updateEquipmentGoal(req, res, next) {
  const goalId = idParam(req);
  if (goalId === null) return next(notFound('Equipment goal not found', 'equipment_goal_not_found'));
  const cleaned = growth.cleanEquipmentGoal(req.body || {}, { partial: true });
  if (cleaned === false) return validationFailed(res, 'equipment goal is invalid');
  if (cleaned === null) return validationFailed(res, 'equipment goal must be an object');
  const { sets, values } = equipmentSetClause(cleaned);
  if (!sets.length) return validationFailed(res, 'nothing to update');
  try {
    const { rows } = await pool.query(
      `UPDATE learner_equipment_goals
          SET ${sets.join(', ')}, updated_at = NOW()
        WHERE id = $${values.length + 1} AND learner_id = $${values.length + 2} AND status = 'active'
        RETURNING *`,
      [...values, goalId, req.user.id],
    );
    if (!rows[0]) {
      const existing = await pool.query(
        `SELECT id FROM learner_equipment_goals WHERE id = $1 AND learner_id = $2`,
        [goalId, req.user.id],
      );
      if (!existing.rows[0]) return next(notFound('Equipment goal not found', 'equipment_goal_not_found'));
      return res.status(409).json({
        error: 'This equipment goal is archived',
        code: 'equipment_goal_archived',
      });
    }
    return res.json({ equipmentGoal: growth.serializeEquipmentGoal(rows[0]) });
  } catch (err) {
    logger.error('Error updating equipment goal', { error: err });
    return next(new AppError('Failed to update equipment goal', 500, 'equipment_goals_failed'));
  }
}

async function archiveEquipmentGoal(req, res, next) {
  const goalId = idParam(req);
  if (goalId === null) return next(notFound('Equipment goal not found', 'equipment_goal_not_found'));
  try {
    const { rows } = await pool.query(
      `UPDATE learner_equipment_goals
          SET status = 'archived', updated_at = NOW()
        WHERE id = $1 AND learner_id = $2 AND status = 'active'
        RETURNING *`,
      [goalId, req.user.id],
    );
    if (!rows[0]) {
      const existing = await pool.query(
        `SELECT id FROM learner_equipment_goals WHERE id = $1 AND learner_id = $2`,
        [goalId, req.user.id],
      );
      if (!existing.rows[0]) return next(notFound('Equipment goal not found', 'equipment_goal_not_found'));
      return res.status(409).json({
        error: 'This equipment goal is already archived',
        code: 'equipment_goal_archived',
      });
    }
    return res.json({ equipmentGoal: growth.serializeEquipmentGoal(rows[0]), archived: true });
  } catch (err) {
    logger.error('Error archiving equipment goal', { error: err });
    return next(new AppError('Failed to archive equipment goal', 500, 'equipment_goals_failed'));
  }
}

// ── 835: Business readiness plan ──────────────────────────────────────
// D-984: derived checks (live) plus the learner's own manual steps.
// Ready means every derived check is met and every manual step is done.

async function getBusinessPlan(req, res, next) {
  try {
    const result = await growth.loadBusinessPlan(pool, req.user.id);
    return res.json(result);
  } catch (err) {
    logger.error('Error loading business readiness plan', { error: err });
    return next(new AppError('Failed to load business readiness plan', 500, 'business_plan_failed'));
  }
}

async function createBusinessPlan(req, res, next) {
  const cleaned = growth.cleanBusinessPlan(req.body || {});
  if (cleaned === false) return validationFailed(res, 'business plan is invalid');
  if (cleaned === null) return validationFailed(res, 'business plan must be an object');
  try {
    const { rows } = await pool.query(
      `INSERT INTO learner_business_plans (learner_id, business_name, target_date)
       VALUES ($1, $2, $3) RETURNING id`,
      [req.user.id, cleaned.businessName ?? null, cleaned.targetDate ?? null],
    );
    const result = await growth.loadBusinessPlan(pool, req.user.id);
    return res.status(201).json({ ...result, planId: String(rows[0].id) });
  } catch (err) {
    if (err?.code === '23505') {
      return res.status(409).json({
        error: 'You already have an active business plan',
        code: 'business_plan_exists',
      });
    }
    logger.error('Error creating business readiness plan', { error: err });
    return next(new AppError('Failed to create business readiness plan', 500, 'business_plan_failed'));
  }
}

async function updateBusinessPlan(req, res, next) {
  const cleaned = growth.cleanBusinessPlan(req.body || {}, { partial: true });
  if (cleaned === false) return validationFailed(res, 'business plan is invalid');
  if (cleaned === null) return validationFailed(res, 'business plan must be an object');
  const sets = [];
  const values = [];
  if (cleaned.businessName !== undefined) { values.push(cleaned.businessName); sets.push(`business_name = $${values.length}`); }
  if (cleaned.targetDate !== undefined) { values.push(cleaned.targetDate); sets.push(`target_date = $${values.length}`); }
  if (!sets.length) return validationFailed(res, 'nothing to update');
  try {
    const { rows } = await pool.query(
      `UPDATE learner_business_plans
          SET ${sets.join(', ')}, updated_at = NOW()
        WHERE learner_id = $${values.length + 1} AND status = 'active'
        RETURNING id`,
      [...values, req.user.id],
    );
    if (!rows[0]) return next(notFound('Business plan not found', 'business_plan_not_found'));
    const result = await growth.loadBusinessPlan(pool, req.user.id);
    return res.json(result);
  } catch (err) {
    logger.error('Error updating business readiness plan', { error: err });
    return next(new AppError('Failed to update business readiness plan', 500, 'business_plan_failed'));
  }
}

async function archiveBusinessPlan(req, res, next) {
  try {
    const { rows } = await pool.query(
      `UPDATE learner_business_plans
          SET status = 'archived', updated_at = NOW()
        WHERE learner_id = $1 AND status = 'active'
        RETURNING id`,
      [req.user.id],
    );
    if (!rows[0]) return next(notFound('Business plan not found', 'business_plan_not_found'));
    return res.json({ archived: true });
  } catch (err) {
    logger.error('Error archiving business readiness plan', { error: err });
    return next(new AppError('Failed to archive business readiness plan', 500, 'business_plan_failed'));
  }
}

async function activePlanId(learnerId) {
  const { rows } = await pool.query(
    `SELECT id FROM learner_business_plans WHERE learner_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`,
    [learnerId],
  );
  return rows[0] ? String(rows[0].id) : null;
}

async function createBusinessPlanStep(req, res, next) {
  const cleaned = growth.cleanBusinessPlanStep(req.body || {});
  if (cleaned === false) return validationFailed(res, 'plan step is invalid');
  if (cleaned === null) return validationFailed(res, 'plan step must be an object');
  try {
    const planId = await activePlanId(req.user.id);
    if (!planId) return next(notFound('Business plan not found', 'business_plan_not_found'));
    const { rows: maxRows } = await pool.query(
      `SELECT COALESCE(MAX(position), -1) AS max_position FROM learner_business_plan_steps WHERE plan_id = $1`,
      [planId],
    );
    const { rows } = await pool.query(
      `INSERT INTO learner_business_plan_steps (plan_id, label, position)
       VALUES ($1, $2, $3) RETURNING *`,
      [planId, cleaned.label, Number(maxRows[0].max_position) + 1],
    );
    const result = await growth.loadBusinessPlan(pool, req.user.id);
    const step = result.steps.find((s) => s.id === String(rows[0].id));
    return res.status(201).json({ step, ...result });
  } catch (err) {
    logger.error('Error creating business plan step', { error: err });
    return next(new AppError('Failed to create business plan step', 500, 'business_plan_failed'));
  }
}

async function updateBusinessPlanStep(req, res, next) {
  const stepId = idParam(req);
  if (stepId === null) return next(notFound('Plan step not found', 'business_plan_step_not_found'));
  const cleaned = growth.cleanBusinessPlanStep(req.body || {}, { partial: true });
  if (cleaned === false) return validationFailed(res, 'plan step is invalid');
  if (cleaned === null) return validationFailed(res, 'plan step must be an object');
  const sets = [];
  const values = [];
  if (cleaned.label !== undefined) { values.push(cleaned.label); sets.push(`label = $${values.length}`); }
  if (cleaned.done !== undefined) { values.push(cleaned.done); sets.push(`done = $${values.length}`); }
  if (cleaned.position !== undefined) { values.push(cleaned.position); sets.push(`position = $${values.length}`); }
  if (!sets.length) return validationFailed(res, 'nothing to update');
  try {
    const { rows } = await pool.query(
      `UPDATE learner_business_plan_steps s
          SET ${sets.join(', ')}, updated_at = NOW()
         FROM learner_business_plans p
        WHERE s.id = $${values.length + 1}
          AND s.plan_id = p.id
          AND p.learner_id = $${values.length + 2}
          AND p.status = 'active'
        RETURNING s.*`,
      [...values, stepId, req.user.id],
    );
    if (!rows[0]) return next(notFound('Plan step not found', 'business_plan_step_not_found'));
    const result = await growth.loadBusinessPlan(pool, req.user.id);
    return res.json(result);
  } catch (err) {
    logger.error('Error updating business plan step', { error: err });
    return next(new AppError('Failed to update business plan step', 500, 'business_plan_failed'));
  }
}

async function deleteBusinessPlanStep(req, res, next) {
  const stepId = idParam(req);
  if (stepId === null) return next(notFound('Plan step not found', 'business_plan_step_not_found'));
  try {
    const { rowCount } = await pool.query(
      `DELETE FROM learner_business_plan_steps s
        USING learner_business_plans p
        WHERE s.id = $1
          AND s.plan_id = p.id
          AND p.learner_id = $2
          AND p.status = 'active'`,
      [stepId, req.user.id],
    );
    if (!rowCount) return next(notFound('Plan step not found', 'business_plan_step_not_found'));
    return res.json({ removed: true });
  } catch (err) {
    logger.error('Error deleting business plan step', { error: err });
    return next(new AppError('Failed to delete business plan step', 500, 'business_plan_failed'));
  }
}

module.exports = {
  listGrowthGoals,
  createGrowthGoal,
  archiveGrowthGoal,
  getPulseExplanation,
  listMilestones,
  listEquipmentGoals,
  createEquipmentGoal,
  updateEquipmentGoal,
  archiveEquipmentGoal,
  getBusinessPlan,
  createBusinessPlan,
  updateBusinessPlan,
  archiveBusinessPlan,
  createBusinessPlanStep,
  updateBusinessPlanStep,
  deleteBusinessPlanStep,
};
