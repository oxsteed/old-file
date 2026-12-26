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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// created_by is a UUID column; a non-UUID caller id (a stubbed admin id
// in tests) must not reach the insert as a value.
function asUuidOrNull(value) {
  const text = String(value || '');
  return UUID_RE.test(text) ? text : null;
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
// status, never a delete. No 'custom' kind: a goal with no stored content
// behind it would make the path an empty invention.
// D-1302 (25): kind 'skill' is now allowed, but only for a skill the
// admin mapping covers: the path derives from the curated mapping, so a
// skill goal can never be an empty invention or a substring guess.

async function getLearnerState(req, res, next) {
  try {
    const state = await learner.getLearnerState(req.user.id);
    return res.json(state);
  } catch (err) {
    logger.error('Error loading learner state', { error: err });
    return next(new AppError('Failed to load learning state', 500, 'learner_state_failed', { cause: err }));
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
    return next(new AppError('Failed to load learning progress', 500, 'learner_progress_failed', { cause: err }));
  }
}

async function listLearnerGoals(req, res, next) {
  try {
    const rows = await learner.loadGoals(pool, req.user.id);
    return res.json({ goals: rows.map(learner.serializeGoal) });
  } catch (err) {
    logger.error('Error listing learner goals', { error: err });
    return next(new AppError('Failed to list learning goals', 500, 'learner_goals_failed', { cause: err }));
  }
}

async function createLearnerGoal(req, res, next) {
  const { kind, program_slug: programSlug, category, skill } = req.body || {};
  if (kind !== 'program' && kind !== 'category' && kind !== 'skill') {
    return validationFailed(res, "kind must be 'program', 'category', or 'skill'");
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let programId = null;
    let categoryValue = null;
    let skillValue = null;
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
    } else if (kind === 'category') {
      const name = String(category || '').trim().slice(0, 80);
      const guides = await learner.loadPublishedGuides(client);
      if (!name || !learner.guideCategories(guides).includes(name)) {
        await client.query('ROLLBACK');
        return validationFailed(res, 'category is not a known guide category');
      }
      categoryValue = name;
    } else {
      // D-1302 (25): a skill goal is allowed only when the admin mapping
      // names at least one guide for that skill. The skill name is
      // matched exactly (case-insensitive key), never by substring, so a
      // goal can only derive a path from curated content.
      const name = String(skill || '').trim().slice(0, 200);
      if (!name) {
        await client.query('ROLLBACK');
        return validationFailed(res, 'skill is required');
      }
      const mapping = await learner.loadSkillGoalMapping(client, name);
      if (!mapping || !mapping.guideIds.length) {
        await client.query('ROLLBACK');
        return next(new AppError('No learning path is mapped for this skill yet', 404, 'skill_goal_unmapped'));
      }
      skillValue = mapping.skill;
    }
    // Re-picking the same goal returns the existing row (the enroll
    // pattern): no duplicate active goal for the same target.
    const { rows: existing } = await client.query(
      `SELECT g.*, p.slug AS program_slug
         FROM learner_goals g
         LEFT JOIN learn_programs p ON p.id = g.program_id
        WHERE g.user_id = $1 AND g.status = 'active' AND g.kind = $2
          AND (( $3::uuid IS NOT NULL AND g.program_id = $3 )
            OR ( $3::uuid IS NULL AND $5::text IS NULL AND g.category = $4 )
            OR ( $5::text IS NOT NULL AND g.skill = $5 ))`,
      [req.user.id, kind, programId, categoryValue, skillValue],
    );
    if (existing.length) {
      // G16-A20: re-picking a previous goal makes it current again;
      // returning it unchanged left the selector silently on the old goal.
      await client.query(
        `UPDATE learner_goals SET is_current = FALSE, updated_at = NOW()
          WHERE user_id = $1 AND is_current = TRUE AND id <> $2`,
        [req.user.id, existing[0].id]);
      await client.query(
        `UPDATE learner_goals SET is_current = TRUE, updated_at = NOW() WHERE id = $1`,
        [existing[0].id]);
      await client.query('COMMIT');
      return res.json({ goal: learner.serializeGoal({ ...existing[0], is_current: true }), alreadyExists: true });
    }
    await client.query(
      `UPDATE learner_goals SET is_current = FALSE, updated_at = NOW()
        WHERE user_id = $1 AND is_current = TRUE`,
      [req.user.id],
    );
    const { rows: inserted } = await client.query(
      `INSERT INTO learner_goals (user_id, kind, program_id, category, skill, is_current)
       VALUES ($1, $2, $3, $4, $5, TRUE)
       RETURNING *`,
      [req.user.id, kind, programId, kind === 'category' ? categoryValue : null, skillValue],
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
    return next(new AppError('Failed to create learning goal', 500, 'learner_goal_failed', { cause: err }));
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
    return next(new AppError('Failed to select learning goal', 500, 'learner_goal_failed', { cause: err }));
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
    return next(new AppError('Failed to archive learning goal', 500, 'learner_goal_failed', { cause: err }));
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
    return next(new AppError('Failed to load skill baseline', 500, 'learner_baseline_failed', { cause: err }));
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
    return next(new AppError('Failed to save skill baseline', 500, 'learner_baseline_failed', { cause: err }));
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
    return next(new AppError('Failed to delete skill baseline', 500, 'learner_baseline_failed', { cause: err }));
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
    return next(new AppError('Failed to load skill vocabulary', 500, 'learner_skills_failed', { cause: err }));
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
    const [completions, baselineRows, prereqMap, preferredLanguage, locales] = await Promise.all([
      learner.loadCompletions(pool, req.user.id),
      learner.loadBaseline(pool, req.user.id),
      learner.loadPrerequisites(pool, [guideId]),
      learner.loadPreferredLanguage(pool, req.user.id),
      learner.loadTranslatedLocales(pool, [guideId]),
    ]);
    // Re-read for the learner's language so translationAvailable reflects
    // stored facts, not the English default.
    const translated = await learner.loadGuideTranslations(pool, [guideId], preferredLanguage);
    const availableLocales = [learner.CONTENT_LANGUAGE, ...(locales.get(guideId) || [])];
    const baseline = new Map(baselineRows.map((r) => [r.skill_name, r.level]));
    const prereqIds = prereqMap.get(guideId) || [];
    const prerequisites = prereqIds.map((id) => {
      const target = guides.find((g) => g.id === id);
      return { id, title: target ? target.title : id, met: completions.has(id) };
    });
    const translatedRow = translated.get(guideId);
    return res.json({
      guide: {
        id: guide.id,
        title: translatedRow ? translatedRow.title : guide.title,
        category: guide.category,
        difficulty: guide.difficulty,
        minutes: guide.minutes,
        xp: guide.xp,
        skills: translatedRow && Array.isArray(translatedRow.skills) && translatedRow.skills.length
          ? translatedRow.skills.map(String)
          : guide.skills,
      },
      completed: completions.has(guideId),
      prerequisites,
      unmetPrerequisites: prerequisites.filter((p) => !p.met),
      knownSkills: guide.skills.filter((s) => baseline.get(s) === 'know'),
      learningSkills: guide.skills.filter((s) => baseline.get(s) === 'learning'),
      newSkills: guide.skills.filter((s) => baseline.get(s) !== 'know' && baseline.get(s) !== 'learning'),
      language: {
        preferredLanguage,
        contentLanguage: translated.has(guideId) ? preferredLanguage : learner.CONTENT_LANGUAGE,
        translationAvailable: preferredLanguage === learner.CONTENT_LANGUAGE || translated.has(guideId),
        availableLocales,
      },
    });
  } catch (err) {
    logger.error('Error loading learner guide', { error: err });
    return next(new AppError('Failed to load guide', 500, 'learner_guide_failed', { cause: err }));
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
    return next(new AppError('Failed to list prerequisites', 500, 'prerequisites_failed', { cause: err }));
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
    // G16-A17: serialize prerequisite inserts on one graph lock
    // inside the transaction, before the cycle check. Without it two
    // concurrent opposite inserts (A requires B, B requires A) each
    // pass the check against a snapshot missing the other's edge and
    // commit a cycle. Prerequisite edits are rare admin writes, so a
    // single graph-wide lock costs nothing that matters.
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext('learn-guide-prerequisites'))`,
    );
    // A17 lock order (2026-12-13): the published check runs inside the
    // graph lock, and both guide rows are then share-locked and
    // re-checked, so a concurrent unpublish cannot slip between the
    // check and the insert and leave an edge to a draft guide. The
    // share lock waits out an in-flight unpublish and then sees its
    // committed status; an unpublish starting after this transaction
    // waits for the insert, which is the ordinary published-then-
    // unpublished order existing edges already tolerate.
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
    const { rows: guideRows } = await client.query(
      `SELECT id, status FROM learn_guides WHERE id = ANY($1::text[]) ORDER BY id FOR SHARE`,
      [[guideId, prerequisiteId]],
    );
    const statusById = new Map(guideRows.map((r) => [r.id, r.status]));
    // C-N3: a guide deleted between the published check and the share
    // lock leaves no row here; treat missing exactly like unpublished
    // instead of letting the insert fail on the foreign key (500).
    if (!statusById.has(guideId) || statusById.get(guideId) !== 'published') {
      await client.query('ROLLBACK');
      return next(new AppError('Guide not found', 404, 'guide_not_found'));
    }
    if (!statusById.has(prerequisiteId) || statusById.get(prerequisiteId) !== 'published') {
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
    return next(new AppError('Failed to add prerequisite', 500, 'prerequisites_failed', { cause: err }));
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
    return next(new AppError('Failed to delete prerequisite', 500, 'prerequisites_failed', { cause: err }));
  }
}

// ── D-1300 (23): the learner's languages list ────────────────────────
// The list replaces the single preferred language for matching and
// scoring. The primary language is the learner's preferred language;
// PUT replaces the whole list (primary first in the array, or the
// preferred language when the list omits it). An empty list is refused:
// a learner always speaks at least one language.
async function getLearnerLanguages(req, res, next) {
  try {
    const languages = await learner.loadLearnerLanguages(pool, req.user.id);
    return res.json({ languages });
  } catch (err) {
    logger.error('Error loading learner languages', { error: err });
    return next(new AppError('Failed to load languages', 500, 'learner_languages_failed', { cause: err }));
  }
}

async function putLearnerLanguages(req, res, next) {
  const raw = req.body?.languages;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 5) {
    return validationFailed(res, 'languages must be a list of 1-5 language codes');
  }
  const seen = new Set();
  const languages = [];
  for (const item of raw) {
    const code = learner.normalizePreferredLanguage(item);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    languages.push(code);
  }
  if (!languages.length) {
    return validationFailed(res, 'languages must be a list of 1-5 language codes');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: userRows } = await client.query(
      `SELECT preferred_language FROM users WHERE id = $1 FOR UPDATE`,
      [req.user.id],
    );
    if (!userRows.length) {
      await client.query('ROLLBACK');
      return next(new AppError('Learner not found', 404, 'learner_not_found'));
    }
    const primary = learner.normalizePreferredLanguage(userRows[0].preferred_language);
    // The primary language is the preferred language; it leads the list
    // even when the learner lists it later.
    const ordered = [primary, ...languages.filter((l) => l !== primary)];
    await client.query(`DELETE FROM learner_languages WHERE user_id = $1`, [req.user.id]);
    for (let i = 0; i < ordered.length; i += 1) {
      await client.query(
        `INSERT INTO learner_languages (user_id, language, is_primary) VALUES ($1, $2, $3)`,
        [req.user.id, ordered[i], i === 0],
      );
    }
    await client.query('COMMIT');
    return res.json({ languages: ordered });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('Error saving learner languages', { error: err });
    return next(new AppError('Failed to save languages', 500, 'learner_languages_failed', { cause: err }));
  } finally {
    client.release();
  }
}

// ── D-1302 (25): curated skill-goal mapping, admin-maintained ────────
// The mapping is the only way a skill goal derives a path: an admin
// records which guides teach a skill, by exact skill name (the key is
// the lowercased name). No substring matching anywhere: a goal for a
// skill with no mapping row is refused, and a mapping whose guides are
// all drafts or deleted derives an empty path. Guide ids are validated
// against the published catalog at write time.
async function adminListSkillGoalMappings(req, res, next) {
  try {
    const mappings = await learner.loadSkillGoalMappings(pool);
    return res.json({ mappings });
  } catch (err) {
    logger.error('Error listing skill goal mappings', { error: err });
    return next(new AppError('Failed to list skill goal mappings', 500, 'skill_goal_mappings_failed', { cause: err }));
  }
}

function cleanGuideIds(value, knownGuideIds) {
  if (!Array.isArray(value)) return false;
  const seen = new Set();
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string') return false;
    const id = item.trim();
    if (!id || !knownGuideIds.has(id) || seen.has(id)) return false;
    seen.add(id);
    out.push(id);
  }
  return out;
}

async function adminUpsertSkillGoalMapping(req, res, next) {
  const skill = typeof req.body?.skill === 'string' ? req.body.skill.trim() : '';
  if (skill.length < 1 || skill.length > 200) {
    return validationFailed(res, 'skill must be 1-200 characters');
  }
  try {
    const guides = await learner.loadPublishedGuides(pool);
    const knownGuideIds = new Set(guides.map((g) => g.id));
    const guideIds = cleanGuideIds(req.body?.guide_ids, knownGuideIds);
    if (guideIds === false || guideIds.length < 1) {
      return validationFailed(res, 'guide_ids must be a non-empty list of published guide ids');
    }
    const skillKey = learner.normalizeSkillKey(skill);
    const { rows } = await pool.query(
      `INSERT INTO learn_skill_goal_mappings (skill, skill_key, guide_ids, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $4)
       ON CONFLICT (skill_key) DO UPDATE SET
         skill = EXCLUDED.skill, guide_ids = EXCLUDED.guide_ids,
         updated_by = EXCLUDED.updated_by, updated_at = NOW()
       RETURNING id, skill, skill_key, guide_ids, created_at, updated_at`,
      [skill, skillKey, guideIds, req.user.id],
    );
    const r = rows[0];
    return res.json({
      mapping: {
        id: String(r.id),
        skill: r.skill,
        skillKey: r.skill_key,
        guideIds: Array.isArray(r.guide_ids) ? r.guide_ids.map(String) : [],
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      },
    });
  } catch (err) {
    logger.error('Error saving skill goal mapping', { error: err });
    return next(new AppError('Failed to save skill goal mapping', 500, 'skill_goal_mappings_failed', { cause: err }));
  }
}

async function adminDeleteSkillGoalMapping(req, res, next) {
  const mappingId = String(req.params.id || '');
  if (!UUID_RE.test(mappingId)) {
    return next(new AppError('Mapping not found', 404, 'skill_goal_mapping_not_found'));
  }
  try {
    const { rowCount } = await pool.query(
      'DELETE FROM learn_skill_goal_mappings WHERE id = $1',
      [mappingId],
    );
    if (!rowCount) {
      return next(new AppError('Mapping not found', 404, 'skill_goal_mapping_not_found'));
    }
    return res.json({ deleted: true });
  } catch (err) {
    logger.error('Error deleting skill goal mapping', { error: err });
    return next(new AppError('Failed to delete skill goal mapping', 500, 'skill_goal_mappings_failed', { cause: err }));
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
  getLearnerLanguages,
  putLearnerLanguages,
  adminListSkillGoalMappings,
  adminUpsertSkillGoalMapping,
  adminDeleteSkillGoalMapping,
};
