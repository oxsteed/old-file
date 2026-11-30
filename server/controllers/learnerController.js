'use strict';

// Group 16 Slice 8a (801-805): Start learning — learner goals, personalized
// path, skill baseline, lesson prerequisites, preferred-language content.
//
// Owner-scoped throughout: every row is keyed by req.user.id, and a goal
// id in the path that belongs to another learner (or does not exist) is
// the same 404 as a missing one. No money moves anywhere in this slice.
// Prerequisites are admin-managed; the learner side only reads them and
// is gated by them at completion time (see recordCompletion).

const pool = require('../db');
const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const learner = require('../services/learnerPath');

const VALID_LEVELS = new Set(['know', 'learning']);

// created_by is a UUID column; a non-UUID caller id (a stubbed admin id
// in tests) must not reach the insert as a value.
function asUuidOrNull(value) {
  const text = String(value || '');
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text) ? text : null;
}

function validationFailed(res, message) {
  return res.status(400).json({ error: message, code: 'validation_failed' });
}

async function findOwnedGoal(userId, goalId) {
  const { rows } = await pool.query(
    `SELECT g.*, p.slug AS program_slug, p.category AS program_category
       FROM learner_goals g
       LEFT JOIN learn_programs p ON p.id = g.program_id
      WHERE g.id = $1 AND g.user_id = $2 AND g.status = 'active'`,
    [goalId, userId],
  );
  return rows[0] || null;
}

// ── 801: Goal selector ───────────────────────────────────────────────────
// D-883: a learner goal is stored and always tied to stored content — a
// learn_programs row ('program') or a guide category ('category'). One
// current goal per user; creating a goal makes it current. Archive is a
// status, never a delete. No 'skill' kind: the guide-skills vocabulary
// and skills_lookup have zero overlap, so a skill-anchored goal cannot
// derive a path from stored data. No 'custom' kind: a goal with no stored
// content behind it would make the path an empty invention.

async function getLearnerState(req, res, next) {
  try {
    const state = await learner.getLearnerState(req.user.id);
    return res.json(state);
  } catch (err) {
    logger.error('Error loading learner state', { error: err });
    return next(new AppError('Failed to load learning state', 500, 'learner_state_failed'));
  }
}

// ── 806: Lesson progress ─────────────────────────────────────────────────
// D-888: progress is derived live from stored facts — a completion row,
// a view event for this user + guide, else not started. The read is
// owner-scoped by construction (every row is keyed by req.user.id).

async function getLearnerProgress(req, res, next) {
  try {
    const progress = await learner.getLearnerProgress(req.user.id);
    return res.json(progress);
  } catch (err) {
    logger.error('Error loading learner progress', { error: err });
    return next(new AppError('Failed to load learning progress', 500, 'learner_progress_failed'));
  }
}

async function listLearnerGoals(req, res, next) {
  try {
    const rows = await learner.loadGoals(pool, req.user.id);
    return res.json({ goals: rows.map(learner.serializeGoal) });
  } catch (err) {
    logger.error('Error listing learner goals', { error: err });
    return next(new AppError('Failed to list learning goals', 500, 'learner_goals_failed'));
  }
}

async function createLearnerGoal(req, res, next) {
  const { kind, program_slug: programSlug, category } = req.body || {};
  if (kind !== 'program' && kind !== 'category') {
    return validationFailed(res, "kind must be 'program' or 'category'");
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let programId = null;
    let categoryValue = null;
    if (kind === 'program') {
      const slug = String(programSlug || '').trim().slice(0, 80);
      if (!slug) {
        await client.query('ROLLBACK');
        return validationFailed(res, 'program_slug is required');
      }
      const { rows } = await client.query(
        `SELECT id, slug, category FROM learn_programs
          WHERE slug = $1 AND is_active = TRUE`,
        [slug],
      );
      if (!rows.length) {
        await client.query('ROLLBACK');
        return next(new AppError('Program not found', 404, 'program_not_found'));
      }
      programId = rows[0].id;
      categoryValue = rows[0].category;
    } else {
      const name = String(category || '').trim().slice(0, 80);
      const guides = await learner.loadPublishedGuides(client);
      if (!name || !learner.guideCategories(guides).includes(name)) {
        await client.query('ROLLBACK');
        return validationFailed(res, 'category is not a known guide category');
      }
      categoryValue = name;
    }
    // Re-picking the same goal returns the existing row (the enroll
    // pattern): no duplicate active goal for the same target.
    const { rows: existing } = await client.query(
      `SELECT g.*, p.slug AS program_slug
         FROM learner_goals g
         LEFT JOIN learn_programs p ON p.id = g.program_id
        WHERE g.user_id = $1 AND g.status = 'active' AND g.kind = $2
          AND (( $3::uuid IS NOT NULL AND g.program_id = $3 )
            OR ( $3::uuid IS NULL AND g.category = $4 ))`,
      [req.user.id, kind, programId, categoryValue],
    );
    if (existing.length) {
      await client.query('COMMIT');
      return res.json({ goal: learner.serializeGoal(existing[0]), alreadyExists: true });
    }
    await client.query(
      `UPDATE learner_goals SET is_current = FALSE, updated_at = NOW()
        WHERE user_id = $1 AND is_current = TRUE`,
      [req.user.id],
    );
    const { rows: inserted } = await client.query(
      `INSERT INTO learner_goals (user_id, kind, program_id, category, is_current)
       VALUES ($1, $2, $3, $4, TRUE)
       RETURNING *`,
      [req.user.id, kind, programId, kind === 'category' ? categoryValue : null],
    );
    const goal = learner.serializeGoal({
      ...inserted[0],
      program_slug: kind === 'program' ? String(programSlug).trim() : null,
      program_category: kind === 'program' ? categoryValue : null,
    });
    await client.query('COMMIT');
    return res.status(201).json({ goal });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('Error creating learner goal', { error: err });
    return next(new AppError('Failed to create learning goal', 500, 'learner_goal_failed'));
  } finally {
    client.release();
  }
}

async function selectLearnerGoal(req, res, next) {
  const goalId = String(req.params.id || '');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // No LEFT JOIN here: Postgres forbids FOR UPDATE on the nullable side
    // of an outer join (0A000). Lock the goal row, then read the program
    // labels in a second query.
    const { rows } = await client.query(
      `SELECT * FROM learner_goals
        WHERE id = $1 AND user_id = $2 AND status = 'active'
        FOR UPDATE`,
      [goalId, req.user.id],
    );
    if (!rows.length) {
      await client.query('ROLLBACK');
      return next(new AppError('Learning goal not found', 404, 'learner_goal_not_found'));
    }
    const goalRow = rows[0];
    let programSlug = null;
    let programCategory = null;
    if (goalRow.program_id) {
      const { rows: programRows } = await client.query(
        `SELECT slug, category FROM learn_programs WHERE id = $1`,
        [goalRow.program_id],
      );
      programSlug = programRows[0]?.slug || null;
      programCategory = programRows[0]?.category || null;
    }
    await client.query(
      `UPDATE learner_goals SET is_current = FALSE, updated_at = NOW()
        WHERE user_id = $1 AND is_current = TRUE`,
      [req.user.id],
    );
    await client.query(
      `UPDATE learner_goals SET is_current = TRUE, updated_at = NOW()
        WHERE id = $1`,
      [goalId],
    );
    await client.query('COMMIT');
    return res.json({
      goal: learner.serializeGoal({
        ...goalRow,
        program_slug: programSlug,
        program_category: programCategory,
        is_current: true,
      }),
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('Error selecting learner goal', { error: err });
    return next(new AppError('Failed to select learning goal', 500, 'learner_goal_failed'));
  } finally {
    client.release();
  }
}

async function archiveLearnerGoal(req, res, next) {
  try {
    const goal = await findOwnedGoal(req.user.id, String(req.params.id || ''));
    if (!goal) {
      return next(new AppError('Learning goal not found', 404, 'learner_goal_not_found'));
    }
    const { rows } = await pool.query(
      `UPDATE learner_goals
          SET status = 'archived', is_current = FALSE, updated_at = NOW()
        WHERE id = $1 RETURNING *`,
      [goal.id],
    );
    return res.json({ goal: learner.serializeGoal({ ...rows[0], program_slug: goal.program_slug, program_category: goal.program_category }) });
  } catch (err) {
    logger.error('Error archiving learner goal', { error: err });
    return next(new AppError('Failed to archive learning goal', 500, 'learner_goal_failed'));
  }
}

// ── 803: Skill baseline checklist ────────────────────────────────────────
// D-885: the baseline is the learner's own per-skill record, keyed by the
// skill name exactly as it appears in guide `skills` arrays, so the path
// can derive overlap from stored facts. The vocabulary endpoint suggests
// names that appear in guides; recording a name no guide teaches is
// still allowed — it is the learner's stated baseline, and it simply
// matches nothing on the path.

async function getBaseline(req, res, next) {
  try {
    const rows = await learner.loadBaseline(pool, req.user.id);
    return res.json({
      baseline: rows.map((r) => ({ skillName: r.skill_name, level: r.level })),
    });
  } catch (err) {
    logger.error('Error loading skill baseline', { error: err });
    return next(new AppError('Failed to load skill baseline', 500, 'learner_baseline_failed'));
  }
}

async function upsertBaseline(req, res, next) {
  const { skill_name: rawName, level } = req.body || {};
  const skillName = String(rawName || '').trim();
  if (skillName.length < 1 || skillName.length > 200) {
    return validationFailed(res, 'skill_name must be 1-200 characters');
  }
  if (!VALID_LEVELS.has(level)) {
    return validationFailed(res, "level must be 'know' or 'learning'");
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO learner_skill_baseline (user_id, skill_name, level)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, skill_name)
       DO UPDATE SET level = EXCLUDED.level, updated_at = NOW()
       RETURNING skill_name, level`,
      [req.user.id, skillName, level],
    );
    return res.json({ baseline: { skillName: rows[0].skill_name, level: rows[0].level } });
  } catch (err) {
    logger.error('Error saving skill baseline', { error: err });
    return next(new AppError('Failed to save skill baseline', 500, 'learner_baseline_failed'));
  }
}

async function deleteBaseline(req, res, next) {
  const skillName = decodeURIComponent(String(req.params.skillName || '')).trim();
  if (!skillName) return validationFailed(res, 'skill_name is required');
  try {
    const { rows } = await pool.query(
      `DELETE FROM learner_skill_baseline
        WHERE user_id = $1 AND skill_name = $2 RETURNING skill_name`,
      [req.user.id, skillName],
    );
    if (!rows.length) {
      return next(new AppError('Baseline entry not found', 404, 'baseline_not_found'));
    }
    return res.json({ deleted: { skillName: rows[0].skill_name } });
  } catch (err) {
    logger.error('Error deleting skill baseline', { error: err });
    return next(new AppError('Failed to delete skill baseline', 500, 'learner_baseline_failed'));
  }
}

async function getSkillVocabulary(req, res, next) {
  try {
    const [guides, baselineRows] = await Promise.all([
      learner.loadPublishedGuides(pool),
      learner.loadBaseline(pool, req.user.id),
    ]);
    const baseline = new Map(baselineRows.map((r) => [r.skill_name, r.level]));
    return res.json({
      skills: learner.skillVocabulary(guides).map((name) => ({
        name,
        level: baseline.get(name) || null,
      })),
    });
  } catch (err) {
    logger.error('Error loading skill vocabulary', { error: err });
    return next(new AppError('Failed to load skill vocabulary', 500, 'learner_skills_failed'));
  }
}

// ── 802/804/805: guide detail for the path ───────────────────────────────
// The path item already carries prerequisites and baseline overlap; this
// detail endpoint is the same read for a single guide (the lesson view).

async function getLearnerGuide(req, res, next) {
  const guideId = String(req.params.id || '');
  try {
    const guides = await learner.loadPublishedGuides(pool);
    const guide = guides.find((g) => g.id === guideId);
    if (!guide) {
      return next(new AppError('Guide not found', 404, 'guide_not_found'));
    }
    const [completions, baselineRows, prereqMap, preferredLanguage] = await Promise.all([
      learner.loadCompletions(pool, req.user.id),
      learner.loadBaseline(pool, req.user.id),
      learner.loadPrerequisites(pool, [guideId]),
      learner.loadPreferredLanguage(pool, req.user.id),
    ]);
    const baseline = new Map(baselineRows.map((r) => [r.skill_name, r.level]));
    const prereqIds = prereqMap.get(guideId) || [];
    const prerequisites = prereqIds.map((id) => {
      const target = guides.find((g) => g.id === id);
      return { id, title: target ? target.title : id, met: completions.has(id) };
    });
    return res.json({
      guide: {
        id: guide.id,
        title: guide.title,
        category: guide.category,
        difficulty: guide.difficulty,
        minutes: guide.minutes,
        xp: guide.xp,
        skills: guide.skills,
      },
      completed: completions.has(guideId),
      prerequisites,
      unmetPrerequisites: prerequisites.filter((p) => !p.met),
      knownSkills: guide.skills.filter((s) => baseline.get(s) === 'know'),
      learningSkills: guide.skills.filter((s) => baseline.get(s) === 'learning'),
      newSkills: guide.skills.filter((s) => baseline.get(s) !== 'know' && baseline.get(s) !== 'learning'),
      language: {
        preferredLanguage,
        contentLanguage: learner.CONTENT_LANGUAGE,
        translationAvailable: preferredLanguage === learner.CONTENT_LANGUAGE,
      },
    });
  } catch (err) {
    logger.error('Error loading learner guide', { error: err });
    return next(new AppError('Failed to load guide', 500, 'learner_guide_failed'));
  }
}

// ── 804: admin prerequisite management ───────────────────────────────────
// D-886: prerequisites are stored guide-to-guide relations, admin-managed
// (same moderate_content gate as guide CRUD). Both ends must be published
// guides — a draft can never be completed, so gating on one would lock
// the lesson forever. A cycle is refused (409); a duplicate is an
// idempotent 200. Nothing is seeded: no prerequisite facts exist anywhere
// to seed from, so the table starts empty and admins record real ones.

async function loadGuideRow(guideId) {
  const { rows } = await pool.query(
    `SELECT id, title, category FROM learn_guides WHERE id = $1`,
    [guideId],
  );
  return rows[0] || null;
}

async function listGuidePrerequisites(req, res, next) {
  const guideId = String(req.params.id || '');
  try {
    const guide = await loadGuideRow(guideId);
    if (!guide) {
      return next(new AppError('Guide not found', 404, 'guide_not_found'));
    }
    const { rows } = await pool.query(
      `SELECT p.prerequisite_guide_id AS id, g.title AS title, p.created_at
         FROM learn_guide_prerequisites p
         LEFT JOIN learn_guides g ON g.id = p.prerequisite_guide_id
        WHERE p.guide_id = $1
        ORDER BY p.prerequisite_guide_id ASC`,
      [guideId],
    );
    return res.json({
      guideId,
      prerequisites: rows.map((r) => ({ id: String(r.id), title: r.title || String(r.id), createdAt: r.created_at })),
    });
  } catch (err) {
    logger.error('Error listing guide prerequisites', { error: err });
    return next(new AppError('Failed to list prerequisites', 500, 'prerequisites_failed'));
  }
}

async function addGuidePrerequisite(req, res, next) {
  const guideId = String(req.params.id || '');
  const prerequisiteId = String(req.body?.prerequisite_guide_id || '').trim();
  if (!prerequisiteId) return validationFailed(res, 'prerequisite_guide_id is required');
  if (prerequisiteId === guideId) {
    return validationFailed(res, 'A guide cannot require itself');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const guides = await learner.loadPublishedGuides(client);
    const known = new Set(guides.map((g) => g.id));
    if (!known.has(guideId)) {
      await client.query('ROLLBACK');
      return next(new AppError('Guide not found', 404, 'guide_not_found'));
    }
    if (!known.has(prerequisiteId)) {
      await client.query('ROLLBACK');
      return validationFailed(res, 'prerequisite_guide_id is not a published guide');
    }
    if (await learner.wouldCreateCycle(client, guideId, prerequisiteId)) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Adding this prerequisite would create a cycle',
        code: 'prerequisite_cycle',
      });
    }
    const { rows } = await client.query(
      `INSERT INTO learn_guide_prerequisites (guide_id, prerequisite_guide_id, created_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (guide_id, prerequisite_guide_id) DO NOTHING
       RETURNING guide_id, prerequisite_guide_id, created_at`,
      [guideId, prerequisiteId, asUuidOrNull(req.user?.id)],
    );
    await client.query('COMMIT');
    if (!rows.length) {
      return res.json({
        prerequisite: { guideId, prerequisiteGuideId: prerequisiteId },
        alreadyExists: true,
      });
    }
    const target = guides.find((g) => g.id === prerequisiteId);
    return res.status(201).json({
      prerequisite: {
        guideId,
        prerequisiteGuideId: prerequisiteId,
        title: target ? target.title : prerequisiteId,
        createdAt: rows[0].created_at,
      },
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('Error adding guide prerequisite', { error: err });
    return next(new AppError('Failed to add prerequisite', 500, 'prerequisites_failed'));
  } finally {
    client.release();
  }
}

async function deleteGuidePrerequisite(req, res, next) {
  const guideId = String(req.params.id || '');
  const prerequisiteId = String(req.params.prerequisiteId || '');
  try {
    const { rows } = await pool.query(
      `DELETE FROM learn_guide_prerequisites
        WHERE guide_id = $1 AND prerequisite_guide_id = $2
        RETURNING guide_id, prerequisite_guide_id`,
      [guideId, prerequisiteId],
    );
    if (!rows.length) {
      return next(new AppError('Prerequisite not found', 404, 'prerequisite_not_found'));
    }
    return res.json({
      deleted: { guideId, prerequisiteGuideId: prerequisiteId },
    });
  } catch (err) {
    logger.error('Error deleting guide prerequisite', { error: err });
    return next(new AppError('Failed to delete prerequisite', 500, 'prerequisites_failed'));
  }
}

module.exports = {
  getLearnerState,
  getLearnerProgress,
  listLearnerGoals,
  createLearnerGoal,
  selectLearnerGoal,
  archiveLearnerGoal,
  getBaseline,
  upsertBaseline,
  deleteBaseline,
  getSkillVocabulary,
  getLearnerGuide,
  listGuidePrerequisites,
  addGuidePrerequisite,
  deleteGuidePrerequisite,
};
