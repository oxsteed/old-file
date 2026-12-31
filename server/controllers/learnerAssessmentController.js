'use strict';

// Group 16 Slice 8d (816-820): Assess skills — assessment rubric
// (816), evidence review (817), assessor decision (818), feedback
// appeal (819), assessment history (820).
//
// Owner-scoped throughout: a learner's assessment is theirs, an
// assessor's queue is theirs, and an id in the path that belongs to
// someone else (or does not exist) is the same 404 as a missing one.
// The assessor is a matched mentor (D-957); the evidence read
// re-checks the granted consent at read time (D-956), so revoking
// the consent closes the read immediately. No money moves anywhere
// in this slice: assessment is free.

const pool = require('../db');
const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const learner = require('../services/learnerPath');
const mentoring = require('../services/learnerMentoring');
const assessment = require('../services/learnerAssessment');
const { sendNotification } = require('../services/notificationService');

function validationFailed(res, message) {
  return res.status(400).json({ error: message, code: 'validation_failed' });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── 816: Assessment rubric ────────────────────────────────────────────
// D-955: a rubric is an admin-managed standard per skill (one row per
// skill_name, keyed exactly as in guide `skills` arrays per D-885)
// plus criteria rows (name, description, ordered levels as JSONB).
// A rubric with any assessment is immutable (409 rubric_in_use):
// decisions reference criterion ids, so replacing criteria would
// orphan past decisions.

function cleanLevels(value) {
  if (!Array.isArray(value) || value.length < 2 || value.length > 6) return false;
  const out = [];
  const seen = new Set();
  for (const level of value) {
    if (!level || typeof level !== 'object' || Array.isArray(level)) return false;
    const label = typeof level.label === 'string' ? level.label.trim() : '';
    if (label.length < 1 || label.length > 50) return false;
    if (seen.has(label)) return false;
    seen.add(label);
    const description = level.description === undefined || level.description === null
      ? null
      : (typeof level.description === 'string' ? level.description.trim() : '');
    if (description !== null && (description.length < 1 || description.length > 200)) return false;
    out.push({ label, description });
  }
  return out;
}

function cleanCriteria(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 10) return false;
  const out = [];
  for (let i = 0; i < value.length; i += 1) {
    const criterion = value[i];
    if (!criterion || typeof criterion !== 'object' || Array.isArray(criterion)) return false;
    const name = typeof criterion.name === 'string' ? criterion.name.trim() : '';
    if (name.length < 1 || name.length > 100) return false;
    const description = criterion.description === undefined || criterion.description === null
      ? null
      : (typeof criterion.description === 'string' ? criterion.description.trim() : '');
    if (description !== null && (description.length < 1 || description.length > 200)) return false;
    const levels = cleanLevels(criterion.levels);
    if (levels === false) return false;
    out.push({ position: i, name, description, levels });
  }
  return out;
}

function cleanSkillName(value) {
  const skill = typeof value === 'string' ? value.trim() : '';
  return skill.length >= 1 && skill.length <= 200 ? skill : null;
}

async function createRubric(req, res, next) {
  const skillName = cleanSkillName(req.body?.skill_name);
  if (!skillName) return validationFailed(res, 'skill_name must be 1-200 characters');
  const criteria = cleanCriteria(req.body?.criteria);
  if (criteria === false) {
    return validationFailed(res, 'criteria must be 1-10 items, each with a name and 2-6 levels');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await assessment.loadRubricBySkill(client, skillName);
    if (existing) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'A rubric already exists for this skill; update it instead',
        code: 'rubric_exists',
        rubricId: String(existing.id),
      });
    }
    const { rows } = await client.query(
      `INSERT INTO learner_assessment_rubrics (skill_name, created_by)
       VALUES ($1, $2) RETURNING *`,
      [skillName, req.user.id],
    );
    for (const criterion of criteria) {
      await client.query(
        `INSERT INTO learner_assessment_rubric_criteria (rubric_id, position, name, description, levels)
         VALUES ($1, $2, $3, $4, $5)`,
        [rows[0].id, criterion.position, criterion.name, criterion.description, JSON.stringify(criterion.levels)],
      );
    }
    await client.query('COMMIT');
    const created = await assessment.loadRubricById(pool, rows[0].id);
    return res.status(201).json({ rubric: assessment.serializeRubric(created, created.criteria) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err?.code === '23505') {
      const existing = await assessment.loadRubricBySkill(pool, skillName).catch(() => null);
      if (existing) {
        return res.status(409).json({
          error: 'A rubric already exists for this skill; update it instead',
          code: 'rubric_exists',
          rubricId: String(existing.id),
        });
      }
    }
    logger.error('Error creating assessment rubric', { error: err });
    return next(new AppError('Failed to create assessment rubric', 500, 'assessment_rubric_failed'));
  } finally {
    client.release();
  }
}

async function updateRubric(req, res, next) {
  const rubricId = String(req.params.id || '');
  if (!UUID_RE.test(rubricId)) {
    return next(new AppError('Assessment rubric not found', 404, 'assessment_rubric_not_found'));
  }
  const criteria = cleanCriteria(req.body?.criteria);
  if (criteria === false) {
    return validationFailed(res, 'criteria must be 1-10 items, each with a name and 2-6 levels');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM learner_assessment_rubrics WHERE id=$1 FOR UPDATE',[rubricId]);
    const rubric = await assessment.loadRubricById(client, rubricId);
    if (!rubric) {
      await client.query('ROLLBACK');
      return next(new AppError('Assessment rubric not found', 404, 'assessment_rubric_not_found'));
    }
    if (await assessment.rubricHasAssessments(client, rubricId)) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'This rubric already has assessments; its criteria cannot change',
        code: 'rubric_in_use',
      });
    }
    await client.query(
      `DELETE FROM learner_assessment_rubric_criteria WHERE rubric_id = $1`,
      [rubricId],
    );
    for (const criterion of criteria) {
      await client.query(
        `INSERT INTO learner_assessment_rubric_criteria (rubric_id, position, name, description, levels)
         VALUES ($1, $2, $3, $4, $5)`,
        [rubricId, criterion.position, criterion.name, criterion.description, JSON.stringify(criterion.levels)],
      );
    }
    await client.query(
      `UPDATE learner_assessment_rubrics SET updated_at = NOW() WHERE id = $1`,
      [rubricId],
    );
    await client.query('COMMIT');
    const updated = await assessment.loadRubricById(pool, rubricId);
    return res.json({ rubric: assessment.serializeRubric(updated, updated.criteria) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('Error updating assessment rubric', { error: err });
    return next(new AppError('Failed to update assessment rubric', 500, 'assessment_rubric_failed'));
  } finally {
    client.release();
  }
}

async function deleteRubric(req, res, next) {
  const rubricId = String(req.params.id || '');
  if (!UUID_RE.test(rubricId)) {
    return next(new AppError('Assessment rubric not found', 404, 'assessment_rubric_not_found'));
  }
  try {
    const rubric = await assessment.loadRubricById(pool, rubricId);
    if (!rubric) {
      return next(new AppError('Assessment rubric not found', 404, 'assessment_rubric_not_found'));
    }
    if (await assessment.rubricHasAssessments(pool, rubricId)) {
      return res.status(409).json({
        error: 'This rubric already has assessments; it cannot be deleted',
        code: 'rubric_in_use',
      });
    }
    await pool.query(`DELETE FROM learner_assessment_rubrics WHERE id = $1`, [rubricId]);
    return res.json({ deleted: true });
  } catch (err) {
    logger.error('Error deleting assessment rubric', { error: err });
    return next(new AppError('Failed to delete assessment rubric', 500, 'assessment_rubric_failed'));
  }
}

async function listRubricsAdmin(req, res, next) {
  try {
    const rubrics = await assessment.listRubrics(pool);
    return res.json({ rubrics: rubrics.map((r) => assessment.serializeRubric(r, r.criteria)) });
  } catch (err) {
    logger.error('Error listing assessment rubrics', { error: err });
    return next(new AppError('Failed to list assessment rubrics', 500, 'assessment_rubric_failed'));
  }
}

async function listRubrics(req, res, next) {
  try {
    const rubrics = await assessment.listRubrics(pool);
    return res.json({ rubrics: rubrics.map((r) => assessment.serializeRubric(r, r.criteria)) });
  } catch (err) {
    logger.error('Error listing assessment rubrics', { error: err });
    return next(new AppError('Failed to list assessment rubrics', 500, 'assessment_rubric_failed'));
  }
}

async function getRubricBySkill(req, res, next) {
  const skillName = cleanSkillName(req.params.skillName);
  if (!skillName) {
    return next(new AppError('Assessment rubric not found', 404, 'assessment_rubric_not_found'));
  }
  try {
    const rubric = await assessment.loadRubricBySkill(pool, skillName);
    if (!rubric) {
      return next(new AppError('Assessment rubric not found', 404, 'assessment_rubric_not_found'));
    }
    return res.json({ rubric: assessment.serializeRubric(rubric, rubric.criteria) });
  } catch (err) {
    logger.error('Error loading assessment rubric', { error: err });
    return next(new AppError('Failed to load assessment rubric', 500, 'assessment_rubric_failed'));
  }
}

// ── 818: Assessor decision ────────────────────────────────────────────
// D-957: the assessor is a matched mentor; the decision is an
// append-only row (per-criterion levels + overall outcome + note). A
// decided assessment takes no second decision — appeal is the
// correction path. The assessor may decline a request with a reason;
// the learner may withdraw a requested assessment.

async function requestAssessment(req, res, next) {
  const skillName = cleanSkillName(req.body?.skill_name);
  if (!skillName) return validationFailed(res, 'skill_name must be 1-200 characters');
  const assessorId = String(req.body?.assessor_id || '');
  if (!UUID_RE.test(assessorId)) {
    return validationFailed(res, 'assessor_id must be a user id');
  }
  if (assessorId === req.user.id) {
    return validationFailed(res, 'you cannot assess yourself');
  }
  try {
    const baseline = await learner.loadBaseline(pool, req.user.id);
    if (!baseline.some((b) => b.skill_name === skillName)) {
      return res.status(409).json({
        error: 'Add this skill to your baseline before requesting an assessment',
        code: 'skill_not_in_baseline',
      });
    }
    const rubric = await assessment.loadRubricBySkill(pool, skillName);
    if (!rubric) {
      return res.status(409).json({
        error: 'No assessment rubric exists for this skill yet',
        code: 'rubric_required',
      });
    }
    const mentor = await mentoring.loadActiveMentor(pool, assessorId);
    if (!mentor) {
      return next(new AppError('Mentor not found', 404, 'mentor_not_found'));
    }
    const match = await mentoring.loadActiveMatch(pool, req.user.id, assessorId);
    if (!match) {
      return res.status(409).json({
        error: 'Match with this mentor before requesting an assessment',
        code: 'match_required',
      });
    }
    const consent = await mentoring.loadActiveConsent(pool, req.user.id, assessorId);
    if (!consent || !(consent.scope || []).includes('submissions')) {
      return res.status(409).json({
        error: 'Grant this mentor consent to share your practice work before requesting an assessment',
        code: 'consent_required',
      });
    }
    const open = await assessment.loadOpenAssessment(pool, req.user.id, skillName, assessorId);
    if (open) {
      return res.status(409).json({
        error: 'An assessment for this skill with this mentor is already open',
        code: 'assessment_open',
        assessmentId: String(open.id),
      });
    }
    const rows=await require('../utils/transaction').withTransaction(pool,async client=>{
      const {rows:[locked]}=await client.query('SELECT id FROM learner_assessment_rubrics WHERE id=$1 AND skill_name=$2 FOR SHARE',[rubric.id,skillName]);
      if(!locked)throw new AppError('Assessment rubric changed',409,'rubric_required');
      const currentMatch=await mentoring.loadActiveMatch(client,req.user.id,assessorId,true);
      const currentConsent=await mentoring.loadActiveConsent(client,req.user.id,assessorId,true);
      if(!currentMatch||String(currentMatch.id)!==String(match.id)||!currentConsent?.scope?.includes('submissions'))throw new AppError('Match or consent changed',409,'consent_required');
      return (await client.query(`INSERT INTO learner_skill_assessments (learner_id,assessor_id,match_id,skill_name,rubric_id)
        VALUES($1,$2,$3,$4,$5) RETURNING id`,[req.user.id,assessorId,match.id,skillName,rubric.id])).rows;
    },'request_assessment');
    const created = await assessment.loadAssessment(pool, rows[0].id);
    // G16-A1: the assessor learns a learner asked for an assessment,
    // best-effort; a failed send never fails the request.
    try {
      await sendNotification({
        userId: assessorId,
        type: 'learn_assessment_requested',
        data: { learner_id: req.user.id, assessor_id: assessorId, assessment_id: rows[0].id, skill_name: skillName },
        action_url: '/learn',
        idempotencyKey: `learn-assessment-requested:${rows[0].id}`,
      });
    } catch (notifyErr) {
      logger.warn('Assessment requested notice failed (non-fatal)', { error: notifyErr.message });
    }
    return res.status(201).json({ assessment: assessment.serializeAssessment(created) });
  } catch (err) {
    if (err?.code === '23505') {
      const open = await assessment.loadOpenAssessment(pool, req.user.id, skillName, assessorId)
        .catch(() => null);
      if (open) {
        return res.status(409).json({
          error: 'An assessment for this skill with this mentor is already open',
          code: 'assessment_open',
          assessmentId: String(open.id),
        });
      }
    }
    if(err instanceof AppError)return next(err);
    logger.error('Error requesting skill assessment', { error: err });
    return next(new AppError('Failed to request a skill assessment', 500, 'skill_assessment_failed'));
  }
}

async function attachLatestDecision(rows) {
  // G16-A29: batched, one query per relation, no per-row N+1.
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const rubricIds = [...new Set(rows.map((r) => r.rubric_id).filter(Boolean))];
  const [decisions, appeals, rubrics] = await Promise.all([
    pool.query(
      `SELECT DISTINCT ON (assessment_id) * FROM learner_assessment_decisions
        WHERE assessment_id = ANY($1) ORDER BY assessment_id, created_at DESC`, [ids]),
    pool.query(
      `SELECT DISTINCT ON (assessment_id) id, assessment_id FROM learner_assessment_appeals
        WHERE assessment_id = ANY($1) AND status = 'open' ORDER BY assessment_id, created_at DESC`, [ids]),
    Promise.all(rubricIds.map((id) => assessment.loadRubricById(pool, id))),
  ]);
  const decisionBy = new Map(decisions.rows.map((d) => [String(d.assessment_id), d]));
  const appealBy = new Map(appeals.rows.map((a) => [String(a.assessment_id), a]));
  const rubricBy = new Map(rubrics.filter(Boolean).map((r) => [String(r.id), r]));
  return rows.map((row) => {
    const decision = decisionBy.get(String(row.id));
    const serialized = assessment.serializeAssessment(row);
    serialized.latestDecision = decision
      ? assessment.serializeDecision(decision, rubricBy.get(String(row.rubric_id))?.criteria || [])
      : null;
    const openAppeal = appealBy.get(String(row.id));
    serialized.openAppealId = openAppeal ? String(openAppeal.id) : null;
    return serialized;
  });
}

async function listMyAssessments(req, res, next) {
  try {
    const rows = await assessment.listAssessmentsForLearner(pool, req.user.id);
    return res.json({ assessments: await attachLatestDecision(rows) });
  } catch (err) {
    logger.error('Error listing skill assessments', { error: err });
    return next(new AppError('Failed to list skill assessments', 500, 'skill_assessment_failed'));
  }
}

async function listAssessmentsAsAssessor(req, res, next) {
  try {
    const rows = await assessment.listAssessmentsForAssessor(pool, req.user.id);
    return res.json({ assessments: await attachLatestDecision(rows) });
  } catch (err) {
    logger.error('Error listing skill assessments', { error: err });
    return next(new AppError('Failed to list skill assessments', 500, 'skill_assessment_failed'));
  }
}

async function getAssessment(req, res, next) {
  const assessmentId = String(req.params.id || '');
  if (!UUID_RE.test(assessmentId)) {
    return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
  }
  try {
    const row = await assessment.loadAssessmentForUser(pool, assessmentId, req.user.id);
    if (!row) {
      return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
    }
    const rubric = await assessment.loadRubricById(pool, row.rubric_id);
    const decisions = await assessment.loadDecisions(pool, assessmentId);
    const appeals = await assessment.loadAppeals(pool, assessmentId);
    return res.json({
      assessment: assessment.serializeAssessment(row),
      rubric: rubric ? assessment.serializeRubric(rubric, rubric.criteria) : null,
      decisions: decisions.map((d) => assessment.serializeDecision(d, rubric?.criteria || [])),
      appeals: appeals.map(assessment.serializeAppeal),
    });
  } catch (err) {
    logger.error('Error loading skill assessment', { error: err });
    return next(new AppError('Failed to load skill assessment', 500, 'skill_assessment_failed'));
  }
}

// ── 817: Evidence review ──────────────────────────────────────────────
// D-956: evidence is derived live from stored facts through the
// existing consent-gated share. The learner reads their own evidence
// without a consent; the assessor re-checks the granted consent
// (including 'submissions') and the active match at read time.

async function getAssessmentEvidence(req, res, next) {
  const assessmentId = String(req.params.id || '');
  if (!UUID_RE.test(assessmentId)) {
    return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
  }
  try {
    const row = await assessment.loadAssessmentForUser(pool, assessmentId, req.user.id);
    if (!row) {
      return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
    }
    if (req.user.id === row.assessor_id) {
      const match = await mentoring.loadActiveMatch(pool, row.learner_id, row.assessor_id);
      if (!match || String(match.id) !== String(row.match_id)) {
        return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
      }
      const consent = await mentoring.loadActiveConsent(pool, row.learner_id, row.assessor_id);
      if (!consent || !(consent.scope || []).includes('submissions')) {
        return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
      }
    }
    const rubric = await assessment.loadRubricById(pool, row.rubric_id);
    const evidence = await assessment.buildAssessmentEvidence(
      pool, row.learner_id, row.skill_name, row.match_id,
    );
    return res.json({
      assessment: assessment.serializeAssessment(row),
      rubric: rubric ? assessment.serializeRubric(rubric, rubric.criteria) : null,
      evidence,
    });
  } catch (err) {
    logger.error('Error loading assessment evidence', { error: err });
    return next(new AppError('Failed to load assessment evidence', 500, 'skill_assessment_failed'));
  }
}

function validateDecisionLevels(levels, criteria) {
  if (!levels || typeof levels !== 'object' || Array.isArray(levels)) return false;
  const byId = new Map(criteria.map((c) => [String(c.id), c]));
  const keys = Object.keys(levels);
  if (keys.length !== criteria.length) return false;
  for (const key of keys) {
    const criterion = byId.get(key);
    if (!criterion) return false;
    const label = levels[key];
    if (typeof label !== 'string') return false;
    const allowed = (Array.isArray(criterion.levels) ? criterion.levels : [])
      .map((l) => l.label);
    if (!allowed.includes(label)) return false;
  }
  return true;
}

async function recordDecision(req, res, next) {
  const assessmentId = String(req.params.id || '');
  if (!UUID_RE.test(assessmentId)) {
    return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
  }
  const outcome = typeof req.body?.outcome === 'string' ? req.body.outcome.trim() : '';
  if (!assessment.OUTCOMES.includes(outcome)) {
    return validationFailed(res, `outcome must be one of: ${assessment.OUTCOMES.join(', ')}`);
  }
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  if (note.length < 1 || note.length > 1000) {
    return validationFailed(res, 'note must be 1-1000 characters');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const row = await assessment.loadAssessmentForUser(client, assessmentId, req.user.id);
    if (!row || row.assessor_id !== req.user.id) {
      await client.query('ROLLBACK');
      return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
    }
    if (row.status !== 'requested') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Only a requested assessment can be decided; a decided assessment changes through an appeal',
        code: 'assessment_not_decidable',
      });
    }
    const match = await mentoring.loadActiveMatch(client, row.learner_id, row.assessor_id,true);
    if (!match || String(match.id) !== String(row.match_id)) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'This mentor match is closed; the assessment stays requested',
        code: 'match_not_active',
      });
    }
    // G16-A21: consent revocation is fail-closed on the decision write
    // that mints a verified skill, not only on the evidence read.
    const consent = await mentoring.loadActiveConsent(client, row.learner_id, row.assessor_id,true);
    if (!consent || !(consent.scope || []).includes('submissions')) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'The learner has not granted (or has revoked) consent to share practice work',
        code: 'consent_required',
      });
    }
    const rubric = await assessment.loadRubricById(client, row.rubric_id);
    if (!rubric) {
      await client.query('ROLLBACK');
      return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
    }
    if (!validateDecisionLevels(req.body?.levels, rubric.criteria)) {
      await client.query('ROLLBACK');
      return validationFailed(res, 'levels must give one valid level for every rubric criterion');
    }
    // G16-A16: claim the transition atomically. The status-guarded
    // UPDATE takes the row lock; a concurrent decide/decline/withdraw
    // blocks on it and then matches zero rows once the winner commits,
    // so the loser 409s below and never inserts a decision row or
    // sends a losing-outcome notice.
    const claimed = await client.query(
      `UPDATE learner_skill_assessments
          SET status = 'decided', decided_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND status = 'requested'
        RETURNING id`,
      [assessmentId],
    );
    if (!claimed.rows.length) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Only a requested assessment can be decided; a decided assessment changes through an appeal',
        code: 'assessment_not_decidable',
      });
    }
    const { rows } = await client.query(
      `INSERT INTO learner_assessment_decisions (assessment_id, assessor_id, outcome, levels, note)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [assessmentId, req.user.id, outcome, JSON.stringify(req.body.levels), note],
    );
    await client.query('COMMIT');
    const updated = await assessment.loadAssessment(pool, assessmentId);
    // G16-A1: the learner learns their assessment was decided,
    // best-effort after the commit.
    try {
      await sendNotification({
        userId: row.learner_id,
        type: 'learn_assessment_decided',
        data: { learner_id: row.learner_id, assessor_id: req.user.id, assessment_id: assessmentId, outcome },
        action_url: '/learn',
        idempotencyKey: `learn-assessment-decided:${assessmentId}:${rows[0].id}`,
      });
    } catch (notifyErr) {
      logger.warn('Assessment decided notice failed (non-fatal)', { error: notifyErr.message });
    }
    return res.status(201).json({
      assessment: assessment.serializeAssessment(updated),
      decision: assessment.serializeDecision(rows[0], rubric.criteria),
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('Error recording assessment decision', { error: err });
    return next(new AppError('Failed to record an assessment decision', 500, 'skill_assessment_failed'));
  } finally {
    client.release();
  }
}

// Decline is deliberately consent-free (G16-A21): it mints nothing, and
// a revoked consent must not trap the assessor in an open request.
async function declineAssessment(req, res, next) {
  const assessmentId = String(req.params.id || '');
  if (!UUID_RE.test(assessmentId)) {
    return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
  }
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 1 || reason.length > 500) {
    return validationFailed(res, 'reason must be 1-500 characters');
  }
  try {
    const row = await assessment.loadAssessmentForUser(pool, assessmentId, req.user.id);
    if (!row || row.assessor_id !== req.user.id) {
      return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
    }
    if (row.status !== 'requested') {
      return res.status(409).json({
        error: 'Only a requested assessment can be declined',
        code: 'assessment_not_decidable',
      });
    }
    // G16-A16: status-guarded update; a concurrent transition that
    // won the row leaves zero rows here, and the loser 409s without
    // sending a decline notice for an outcome that did not happen.
    const { rows } = await pool.query(
      `UPDATE learner_skill_assessments
          SET status = 'declined', decline_reason = $2, declined_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND status = 'requested' RETURNING *`,
      [assessmentId, reason],
    );
    if (!rows.length) {
      return res.status(409).json({
        error: 'Only a requested assessment can be declined',
        code: 'assessment_not_decidable',
      });
    }
    const updated = await assessment.loadAssessment(pool, rows[0].id);
    // G16-A1: the learner learns their assessment was declined,
    // best-effort; a failed send never fails the decline.
    try {
      await sendNotification({
        userId: row.learner_id,
        type: 'learn_assessment_declined',
        data: { learner_id: row.learner_id, assessor_id: req.user.id, assessment_id: assessmentId },
        action_url: '/learn',
        idempotencyKey: `learn-assessment-declined:${assessmentId}`,
      });
    } catch (notifyErr) {
      logger.warn('Assessment declined notice failed (non-fatal)', { error: notifyErr.message });
    }
    return res.json({ assessment: assessment.serializeAssessment(updated) });
  } catch (err) {
    logger.error('Error declining skill assessment', { error: err });
    return next(new AppError('Failed to decline a skill assessment', 500, 'skill_assessment_failed'));
  }
}

async function withdrawAssessment(req, res, next) {
  const assessmentId = String(req.params.id || '');
  if (!UUID_RE.test(assessmentId)) {
    return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
  }
  try {
    const row = await assessment.loadAssessmentForUser(pool, assessmentId, req.user.id);
    if (!row || row.learner_id !== req.user.id) {
      return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
    }
    if (row.status !== 'requested') {
      return res.status(409).json({
        error: 'Only a requested assessment can be withdrawn',
        code: 'assessment_not_withdrawable',
      });
    }
    // G16-A16: status-guarded update, same race rule as decline.
    const { rows } = await pool.query(
      `UPDATE learner_skill_assessments
          SET status = 'withdrawn', updated_at = NOW()
        WHERE id = $1 AND status = 'requested' RETURNING *`,
      [assessmentId],
    );
    if (!rows.length) {
      return res.status(409).json({
        error: 'Only a requested assessment can be withdrawn',
        code: 'assessment_not_withdrawable',
      });
    }
    const updated = await assessment.loadAssessment(pool, rows[0].id);
    try {
      await sendNotification({ userId: row.assessor_id, type: 'learn_assessment_withdrawn',
        data: { learner_id: row.learner_id, assessor_id: row.assessor_id, assessment_id: assessmentId, skill_name: row.skill_name },
        action_url: '/learn', idempotencyKey: `learn-assessment-withdrawn:${assessmentId}` });
    } catch (notifyErr) { logger.warn('Assessment withdrawn notice failed (non-fatal)', { error: notifyErr.message }); }
    return res.json({ assessment: assessment.serializeAssessment(updated) });
  } catch (err) {
    logger.error('Error withdrawing skill assessment', { error: err });
    return next(new AppError('Failed to withdraw a skill assessment', 500, 'skill_assessment_failed'));
  }
}

// ── G16-A8: Re-request a stranded assessment ────────────────────────
// A reassignment strands an in-flight assessment on the old match:
// the old assessor can never decide it (recordDecision 409s
// match_not_active). One tap withdraws the stranded row and opens a
// fresh request against the new match, in a single transaction, under
// exactly the same gates as a new request (approved mentor, active
// match, consent with the 'submissions' scope, no open assessment
// for the same skill with that assessor). The new assessor is the
// mentor of the new match — the old assessor's match is closed, so
// a request back to them can never be decided.
async function reRequestAssessment(req, res, next) {
  const assessmentId = String(req.params.id || '');
  if (!UUID_RE.test(assessmentId)) {
    return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
  }
  const assessorId = String(req.body?.assessor_id || '');
  if (!UUID_RE.test(assessorId)) {
    return validationFailed(res, 'assessor_id must be a user id');
  }
  if (assessorId === req.user.id) {
    return validationFailed(res, 'you cannot assess yourself');
  }
  const client = await pool.connect();
  let skillName = '';
  try {
    await client.query('BEGIN');
    const row = await assessment.loadAssessmentForUser(client, assessmentId, req.user.id);
    if (!row || row.learner_id !== req.user.id) {
      await client.query('ROLLBACK');
      return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
    }
    skillName = row.skill_name;
    if (row.status !== 'requested') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Only a requested assessment can be re-requested',
        code: 'assessment_not_withdrawable',
      });
    }
    const oldMatch = await mentoring.loadMatch(client, row.match_id);
    if (!oldMatch || oldMatch.status === 'active') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'This assessment is not stranded; its match is still active',
        code: 'assessment_not_stranded',
      });
    }
    const mentor = await mentoring.loadActiveMentor(client, assessorId);
    if (!mentor) {
      await client.query('ROLLBACK');
      return next(new AppError('Mentor not found', 404, 'mentor_not_found'));
    }
    const match = await mentoring.loadActiveMatch(client, req.user.id, assessorId);
    if (!match) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Match with this mentor before requesting an assessment',
        code: 'match_required',
      });
    }
    const consent = await mentoring.loadActiveConsent(client, req.user.id, assessorId);
    if (!consent || !(consent.scope || []).includes('submissions')) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Grant this mentor consent to share your practice work before requesting an assessment',
        code: 'consent_required',
      });
    }
    const open = await assessment.loadOpenAssessment(client, req.user.id, row.skill_name, assessorId);
    if (open) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'An assessment for this skill with this mentor is already open',
        code: 'assessment_open',
        assessmentId: String(open.id),
      });
    }
    // G16-A16 (same race class, inside the A14 function): withdraw
    // only a still-requested row, so a concurrent decide/decline
    // cannot be overwritten into withdrawn under a fresh request.
    const { rows: withdrawnRows } = await client.query(
      `UPDATE learner_skill_assessments
          SET status = 'withdrawn', updated_at = NOW()
        WHERE id = $1 AND status = 'requested' RETURNING *`,
      [assessmentId],
    );
    if (!withdrawnRows.length) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Only a requested assessment can be re-requested',
        code: 'assessment_not_withdrawable',
      });
    }
    const { rows } = await client.query(
      `INSERT INTO learner_skill_assessments (learner_id, assessor_id, match_id, skill_name, rubric_id)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [req.user.id, assessorId, match.id, row.skill_name, row.rubric_id],
    );
    await client.query('COMMIT');
    const withdrawn = await assessment.loadAssessment(pool, withdrawnRows[0].id);
    const created = await assessment.loadAssessment(pool, rows[0].id);
    // G16-A14: the new assessor learns a learner asked for an
    // assessment, with the same notice and idempotency shape as a
    // first request (requestAssessment), best-effort after commit.
    try {
      await sendNotification({
        userId: assessorId,
        type: 'learn_assessment_requested',
        data: { learner_id: req.user.id, assessor_id: assessorId, assessment_id: rows[0].id, skill_name: row.skill_name },
        action_url: '/learn',
        idempotencyKey: `learn-assessment-requested:${rows[0].id}`,
      });
    } catch (notifyErr) {
      logger.warn('Assessment re-requested notice failed (non-fatal)', { error: notifyErr.message });
    }
    return res.status(201).json({
      withdrawnAssessment: assessment.serializeAssessment(withdrawn),
      assessment: assessment.serializeAssessment(created),
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err?.code === '23505') {
      const open = await assessment.loadOpenAssessment(pool, req.user.id, skillName, assessorId)
        .catch(() => null);
      if (open) {
        return res.status(409).json({
          error: 'An assessment for this skill with this mentor is already open',
          code: 'assessment_open',
          assessmentId: String(open.id),
        });
      }
    }
    logger.error('Error re-requesting skill assessment', { error: err });
    return next(new AppError('Failed to re-request a skill assessment', 500, 'skill_assessment_failed'));
  } finally {
    client.release();
  }
}

// ── 819: Feedback appeal ──────────────────────────────────────────────
// D-958: an appeal is a stored record decided by an admin
// (moderate_content); upheld keeps the decision, overturned returns
// the assessment to requested so the assessor records a new decision.
// The old decision stays in history either way.

async function createAppeal(req, res, next) {
  const assessmentId = String(req.params.id || '');
  if (!UUID_RE.test(assessmentId)) {
    return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
  }
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 1 || reason.length > 1000) {
    return validationFailed(res, 'reason must be 1-1000 characters');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const row = await assessment.loadAssessmentForUser(client, assessmentId, req.user.id);
    if (!row || row.learner_id !== req.user.id) {
      await client.query('ROLLBACK');
      return next(new AppError('Skill assessment not found', 404, 'skill_assessment_not_found'));
    }
    // The open-appeal check comes first: while an appeal is open the
    // assessment is 'appealed', so a status check alone would report
    // the wrong reason for the refusal.
    const open = await assessment.loadOpenAppeal(client, assessmentId);
    if (open) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'An appeal is already open for this assessment',
        code: 'appeal_open',
        appealId: String(open.id),
      });
    }
    if (row.status !== 'decided') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Only a decided assessment can be appealed',
        code: 'assessment_not_appealable',
      });
    }
    const { rows } = await client.query(
      `INSERT INTO learner_assessment_appeals (assessment_id, learner_id, reason)
       VALUES ($1, $2, $3) RETURNING *`,
      [assessmentId, req.user.id, reason],
    );
    await client.query(
      `UPDATE learner_skill_assessments
          SET status = 'appealed', updated_at = NOW()
        WHERE id = $1`,
      [assessmentId],
    );
    await client.query('COMMIT');
    const created = await assessment.loadAppealById(pool, rows[0].id);
    const updated = await assessment.loadAssessment(pool, assessmentId);
    // G16-A1: the assessor learns their decision was appealed,
    // best-effort after the commit.
    try {
      await sendNotification({
        userId: row.assessor_id,
        type: 'learn_appeal_filed',
        data: { learner_id: req.user.id, assessor_id: row.assessor_id, assessment_id: assessmentId, appeal_id: rows[0].id },
        action_url: '/learn',
        idempotencyKey: `learn-appeal-filed:${rows[0].id}`,
      });
    } catch (notifyErr) {
      logger.warn('Appeal filed notice failed (non-fatal)', { error: notifyErr.message });
    }
    return res.status(201).json({
      assessment: assessment.serializeAssessment(updated),
      appeal: assessment.serializeAppeal(created),
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err?.code === '23505') {
      const open = await assessment.loadOpenAppeal(pool, assessmentId).catch(() => null);
      if (open) {
        return res.status(409).json({
          error: 'An appeal is already open for this assessment',
          code: 'appeal_open',
          appealId: String(open.id),
        });
      }
    }
    logger.error('Error appealing a skill assessment', { error: err });
    return next(new AppError('Failed to appeal a skill assessment', 500, 'skill_assessment_failed'));
  } finally {
    client.release();
  }
}

async function listAppeals(req, res, next) {
  const status = typeof req.query.status === 'string' ? req.query.status : 'open';
  if (!['open', 'resolved', 'all'].includes(status)) {
    return validationFailed(res, "status must be 'open', 'resolved', or 'all'");
  }
  try {
    let rows;
    if (status === 'all') {
      const { rows: all } = await pool.query(
        `SELECT p.*, lu.first_name AS learner_first_name, lu.last_name AS learner_last_name
           FROM learner_assessment_appeals p
           JOIN users lu ON lu.id = p.learner_id
          ORDER BY p.created_at DESC`,
      );
      rows = all;
    } else if (status === 'resolved') {
      const { rows: resolved } = await pool.query(
        `SELECT p.*, lu.first_name AS learner_first_name, lu.last_name AS learner_last_name
           FROM learner_assessment_appeals p
           JOIN users lu ON lu.id = p.learner_id
          WHERE p.status = 'resolved' ORDER BY p.created_at DESC`,
      );
      rows = resolved;
    } else {
      rows = await assessment.listOpenAppeals(pool);
    }
    return res.json({ appeals: rows.map(assessment.serializeAppeal) });
  } catch (err) {
    logger.error('Error listing assessment appeals', { error: err });
    return next(new AppError('Failed to list assessment appeals', 500, 'skill_assessment_failed'));
  }
}

async function decideAppeal(req, res, next) {
  const appealId = String(req.params.appealId || '');
  if (!UUID_RE.test(appealId)) {
    return next(new AppError('Assessment appeal not found', 404, 'assessment_appeal_not_found'));
  }
  const decision = typeof req.body?.decision === 'string' ? req.body.decision.trim() : '';
  if (decision !== 'upheld' && decision !== 'overturned') {
    return validationFailed(res, "decision must be 'upheld' or 'overturned'");
  }
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  if (note.length < 1 || note.length > 500) {
    return validationFailed(res, 'note must be 1-500 characters');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // G16-A16: serialize concurrent deciders on the appeal row before
    // reading any state. Without the lock, the loser could read the
    // appeal as open, then read the assessment after the winner
    // committed, and 409 with assessment_not_appealed instead of the
    // deterministic appeal_not_open (the PR1245 shard-2 flake). With
    // the lock the loser waits for the winner's commit, then reads
    // the resolved appeal and 409s appeal_not_open every time; if the
    // winner rolls back, the loser proceeds against the open appeal.
    const { rows: locked } = await client.query(
      `SELECT id FROM learner_assessment_appeals WHERE id = $1 FOR UPDATE`,
      [appealId],
    );
    if (!locked.length) {
      await client.query('ROLLBACK');
      return next(new AppError('Assessment appeal not found', 404, 'assessment_appeal_not_found'));
    }
    const appeal = await assessment.loadAppealById(client, appealId);
    if (!appeal) {
      await client.query('ROLLBACK');
      return next(new AppError('Assessment appeal not found', 404, 'assessment_appeal_not_found'));
    }
    if (appeal.status !== 'open') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Only an open appeal can be decided',
        code: 'appeal_not_open',
      });
    }
    const row = await assessment.loadAssessment(client, appeal.assessment_id);
    if (!row || row.status !== 'appealed') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'The assessment for this appeal is not awaiting an appeal decision',
        code: 'assessment_not_appealed',
      });
    }
    // G16-A11: the assessor of this assessment cannot decide its
    // appeal — they would be ruling on their own decision. Another
    // admin must decide it.
    if (String(row.assessor_id) === String(req.user.id)) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'The assessor of this assessment cannot decide its appeal; another admin must decide it',
        code: 'appeal_assessor_conflict',
      });
    }
    // G16-A16: claim both transitions atomically under the appeal row
    // lock taken above, so the loser 409s and the learner only ever
    // gets the winning outcome's notice. The guarded assessment
    // UPDATE is the second leg: if it matches zero rows the whole
    // transaction rolls back, appeal included.
    const { rows } = await client.query(
      `UPDATE learner_assessment_appeals
          SET status = 'resolved', decision = $2, decision_note = $3,
              decided_by = $4, decided_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND status = 'open' RETURNING *`,
      [appealId, decision, note, req.user.id],
    );
    if (!rows.length) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Only an open appeal can be decided',
        code: 'appeal_not_open',
      });
    }
    const transitioned = decision === 'upheld'
      ? await client.query(
        `UPDATE learner_skill_assessments
            SET status = 'decided', updated_at = NOW()
          WHERE id = $1 AND status = 'appealed' RETURNING id`,
        [row.id],
      )
      : await client.query(
        `UPDATE learner_skill_assessments
            SET status = 'requested', decided_at = NULL, updated_at = NOW()
          WHERE id = $1 AND status = 'appealed' RETURNING id`,
        [row.id],
      );
    if (!transitioned.rows.length) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'The assessment for this appeal is not awaiting an appeal decision',
        code: 'assessment_not_appealed',
      });
    }
    await client.query('COMMIT');
    const decided = await assessment.loadAppealById(pool, rows[0].id);
    const updated = await assessment.loadAssessment(pool, row.id);
    // G16-A1: the learner learns their appeal was decided, best-effort
    // after the commit.
    try {
      await sendNotification({
        userId: appeal.learner_id,
        type: 'learn_appeal_decided',
        data: { learner_id: appeal.learner_id, assessor_id: row.assessor_id, assessment_id: row.id, appeal_id: appealId, decision },
        action_url: '/learn',
        idempotencyKey: `learn-appeal-decided:${appealId}`,
      });
    } catch (notifyErr) {
      logger.warn('Appeal decided notice failed (non-fatal)', { error: notifyErr.message });
    }
    // G16-A29: an overturned appeal returns the assessment to the
    // assessor, who must hear they need to re-decide.
    if (decision !== 'upheld') {
      try {
        await sendNotification({ userId: row.assessor_id, type: 'learn_assessment_requested',
          data: { learner_id: appeal.learner_id, assessor_id: row.assessor_id, assessment_id: row.id, skill_name: row.skill_name },
          action_url: '/learn', idempotencyKey: `learn-appeal-overturned-assessor:${appealId}` });
      } catch (notifyErr) { logger.warn('Appeal overturned assessor notice failed (non-fatal)', { error: notifyErr.message }); }
    }
    return res.json({
      assessment: assessment.serializeAssessment(updated),
      appeal: assessment.serializeAppeal(decided),
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('Error deciding an assessment appeal', { error: err });
    return next(new AppError('Failed to decide an assessment appeal', 500, 'skill_assessment_failed'));
  } finally {
    client.release();
  }
}

module.exports = {
  createRubric,
  updateRubric,
  deleteRubric,
  listRubricsAdmin,
  listRubrics,
  getRubricBySkill,
  requestAssessment,
  listMyAssessments,
  listAssessmentsAsAssessor,
  getAssessment,
  getAssessmentEvidence,
  recordDecision,
  declineAssessment,
  withdrawAssessment,
  reRequestAssessment,
  createAppeal,
  listAppeals,
  decideAppeal,
};
