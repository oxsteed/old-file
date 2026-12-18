'use strict';

// Group 16 Slice 8d (816-820): Assess skills — assessment rubric
// (816), evidence review (817), assessor decision (818), feedback
// appeal (819), assessment history (820).
//
// Verify-first: no rubric or assessment model exists anywhere —
// 'assessor' appears only in comments in learnerTraining.js and
// learnerTrainingController.js pointing at sections 811-820. What
// exists and is reused: learner_skill_baseline (8a, the learner's
// per-skill record), learn_mentors + learner_mentor_matches +
// learner_mentor_consents (8c, the match and the fail-closed consent
// gate), learner_practice_submissions + learner_practice_revision_
// requests (8b, the evidence), user_guide_completions + learn_guides
// (skills TEXT[] is the vocabulary, D-885), learner_mentor_feedback
// + learner_mentor_sessions (8c/8d evidence). Nothing here moves
// money: assessment is free, and no payment, payout, or rail is
// consulted on any path.
//
// Fail-closed scope (see fail_closed_money_and_scope): the assessor
// is a matched mentor, and the evidence read re-checks the granted
// consent (including 'submissions') at read time through
// loadSharedLearnerData's gate — revoking the consent closes the
// read immediately. Decisions are append-only rows; a decided
// assessment changes only through an admin-decided appeal.

const pool = require('../db');
const learner = require('./learnerPath');
const training = require('./learnerTraining');
const mentoring = require('./learnerMentoring');

const OUTCOMES = ['not_yet', 'developing', 'proficient', 'exemplary'];

// ── 816: Assessment rubric ────────────────────────────────────────────
// D-955: a rubric is an admin-managed standard per skill (one row per
// skill_name, keyed exactly as in guide `skills` arrays per D-885)
// plus criteria rows (name, description, ordered levels as JSONB,
// following the learn_guides steps/tools precedent). A rubric with
// any assessment is immutable in the controller: decisions reference
// criterion ids, so replacing criteria would orphan past decisions.

function serializeLevel(level) {
  return {
    label: level.label,
    description: level.description || null,
  };
}

function serializeCriterion(row) {
  const levels = Array.isArray(row.levels) ? row.levels : [];
  return {
    id: String(row.id),
    position: Number(row.position),
    name: row.name,
    description: row.description || null,
    levels: levels.map(serializeLevel),
  };
}

function serializeRubric(row, criteria) {
  return {
    id: String(row.id),
    skillName: row.skill_name,
    createdBy: row.created_by ? String(row.created_by) : null,
    criteria: (criteria || []).map(serializeCriterion),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadRubricCriteria(client, rubricId) {
  const { rows } = await client.query(
    `SELECT * FROM learner_assessment_rubric_criteria
      WHERE rubric_id = $1 ORDER BY position ASC`,
    [rubricId],
  );
  return rows;
}

async function loadRubricBySkill(client, skillName) {
  const { rows } = await client.query(
    `SELECT * FROM learner_assessment_rubrics WHERE skill_name = $1`,
    [skillName],
  );
  if (!rows.length) return null;
  const criteria = await loadRubricCriteria(client, rows[0].id);
  return { ...rows[0], criteria };
}

async function loadRubricById(client, rubricId) {
  const { rows } = await client.query(
    `SELECT * FROM learner_assessment_rubrics WHERE id = $1`,
    [rubricId],
  );
  if (!rows.length) return null;
  const criteria = await loadRubricCriteria(client, rows[0].id);
  return { ...rows[0], criteria };
}

async function listRubrics(client) {
  const { rows } = await client.query(
    `SELECT * FROM learner_assessment_rubrics ORDER BY skill_name ASC`,
  );
  const out = [];
  for (const row of rows) {
    const criteria = await loadRubricCriteria(client, row.id);
    out.push({ ...row, criteria });
  }
  return out;
}

async function rubricHasAssessments(client, rubricId) {
  const { rows } = await client.query(
    `SELECT 1 FROM learner_skill_assessments WHERE rubric_id = $1 LIMIT 1`,
    [rubricId],
  );
  return rows.length > 0;
}

// ── 818: Assessor decision ────────────────────────────────────────────
// D-957: the assessor is a matched mentor; the decision is an
// append-only row (per-criterion levels + overall outcome + note).
// A decided assessment takes no second decision — appeal is the
// correction path.

function serializeAssessment(row) {
  return {
    id: String(row.id),
    learnerId: String(row.learner_id),
    assessorId: String(row.assessor_id),
    learnerDisplayName: mentoring.displayName({ first_name: row.learner_first_name, last_name: row.learner_last_name }),
    assessorDisplayName: mentoring.displayName({ first_name: row.assessor_first_name, last_name: row.assessor_last_name }),
    matchId: String(row.match_id),
    // G16-A8: the match state rides along so a learner can tell a
    // stranded assessment (requested, match closed) from a live one
    // without a second call.
    matchStatus: row.match_status || null,
    skillName: row.skill_name,
    rubricId: String(row.rubric_id),
    status: row.status,
    declineReason: row.decline_reason || null,
    requestedAt: row.requested_at,
    decidedAt: row.decided_at || null,
    declinedAt: row.declined_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function assessmentSelect() {
  return `SELECT a.*,
            lu.first_name AS learner_first_name, lu.last_name AS learner_last_name,
            au.first_name AS assessor_first_name, au.last_name AS assessor_last_name,
            m.status AS match_status
       FROM learner_skill_assessments a
       JOIN users lu ON lu.id = a.learner_id
       JOIN users au ON au.id = a.assessor_id
       LEFT JOIN learner_mentor_matches m ON m.id = a.match_id`;
}

async function loadAssessment(client, assessmentId) {
  const { rows } = await client.query(
    `${assessmentSelect()} WHERE a.id = $1`,
    [assessmentId],
  );
  return rows[0] || null;
}

async function loadAssessmentForUser(client, assessmentId, userId) {
  const { rows } = await client.query(
    `${assessmentSelect()} WHERE a.id = $1 AND (a.learner_id = $2 OR a.assessor_id = $2)`,
    [assessmentId, userId],
  );
  return rows[0] || null;
}

async function loadOpenAssessment(client, learnerId, skillName, assessorId) {
  const { rows } = await client.query(
    `${assessmentSelect()}
      WHERE a.learner_id = $1 AND a.skill_name = $2 AND a.assessor_id = $3
        AND a.status IN ('requested', 'appealed')`,
    [learnerId, skillName, assessorId],
  );
  return rows[0] || null;
}

async function listAssessmentsForLearner(client, learnerId) {
  const { rows } = await client.query(
    `${assessmentSelect()} WHERE a.learner_id = $1 ORDER BY a.created_at DESC LIMIT 200`,
    [learnerId],
  );
  return rows;
}

async function listAssessmentsForAssessor(client, assessorId) {
  const { rows } = await client.query(
    `${assessmentSelect()} WHERE a.assessor_id = $1 ORDER BY a.created_at DESC LIMIT 200`,
    [assessorId],
  );
  return rows;
}

// G16-A8: the in-flight assessments a reassignment strands — still
// 'requested' on a match that is about to close (or already closed).
// A decided, declined, or withdrawn assessment is never stranded:
// its outcome already stands.
async function listStrandedAssessments(client, matchId) {
  const { rows } = await client.query(
    `${assessmentSelect()} WHERE a.match_id = $1 AND a.status = 'requested' ORDER BY a.created_at ASC`,
    [matchId],
  );
  return rows;
}

function serializeDecision(row, criteria) {
  const byId = new Map((criteria || []).map((c) => [String(c.id), c]));
  const levels = row.levels && typeof row.levels === 'object' ? row.levels : {};
  return {
    id: String(row.id),
    assessmentId: String(row.assessment_id),
    assessorId: String(row.assessor_id),
    outcome: row.outcome,
    levels: Object.entries(levels).map(([criterionId, label]) => ({
      criterionId: String(criterionId),
      criterionName: byId.get(String(criterionId))?.name || null,
      level: String(label),
    })),
    note: row.note,
    createdAt: row.created_at,
  };
}

async function loadDecisions(client, assessmentId) {
  const { rows } = await client.query(
    `SELECT * FROM learner_assessment_decisions
      WHERE assessment_id = $1 ORDER BY created_at DESC`,
    [assessmentId],
  );
  return rows;
}

async function loadLatestDecision(client, assessmentId) {
  const { rows } = await client.query(
    `SELECT * FROM learner_assessment_decisions
      WHERE assessment_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [assessmentId],
  );
  return rows[0] || null;
}

// ── 819: Feedback appeal ──────────────────────────────────────────────
// D-958: an appeal is a stored record decided by an admin
// (moderate_content); upheld keeps the decision, overturned returns
// the assessment to requested so the assessor records a new decision.
// The old decision stays in history either way.

function serializeAppeal(row) {
  return {
    id: String(row.id),
    assessmentId: String(row.assessment_id),
    learnerId: String(row.learner_id),
    learnerDisplayName: mentoring.displayName({ first_name: row.learner_first_name, last_name: row.learner_last_name }),
    // G16-A11: the assessor is named on every appeal so the admin
    // queue can show (and enforce) the conflict of interest, and so
    // the learner's history can say who assessed the appealed skill.
    // The skill name was missing here too, so the admin list rendered
    // an empty label after the learner's name; it now reads it.
    skillName: row.skill_name || null,
    assessorId: row.assessor_id ? String(row.assessor_id) : null,
    assessorDisplayName: row.assessor_first_name !== undefined
      ? mentoring.displayName({ first_name: row.assessor_first_name, last_name: row.assessor_last_name })
      : null,
    reason: row.reason,
    status: row.status,
    decision: row.decision || null,
    decisionNote: row.decision_note || null,
    decidedBy: row.decided_by ? String(row.decided_by) : null,
    decidedAt: row.decided_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function appealSelect() {
  return `SELECT p.*,
            lu.first_name AS learner_first_name, lu.last_name AS learner_last_name,
            a.skill_name AS skill_name, a.assessor_id AS assessor_id,
            au.first_name AS assessor_first_name, au.last_name AS assessor_last_name
       FROM learner_assessment_appeals p
       JOIN users lu ON lu.id = p.learner_id
       JOIN learner_skill_assessments a ON a.id = p.assessment_id
       JOIN users au ON au.id = a.assessor_id`;
}

async function loadAppeals(client, assessmentId) {
  const { rows } = await client.query(
    `${appealSelect()} WHERE p.assessment_id = $1 ORDER BY p.created_at DESC`,
    [assessmentId],
  );
  return rows;
}

async function loadOpenAppeal(client, assessmentId) {
  const { rows } = await client.query(
    `${appealSelect()} WHERE p.assessment_id = $1 AND p.status = 'open' ORDER BY p.created_at DESC LIMIT 1`,
    [assessmentId],
  );
  return rows[0] || null;
}

async function loadAppealById(client, appealId) {
  const { rows } = await client.query(
    `${appealSelect()} WHERE p.id = $1`,
    [appealId],
  );
  return rows[0] || null;
}

async function listOpenAppeals(client) {
  const { rows } = await client.query(
    `${appealSelect()} WHERE p.status = 'open' ORDER BY p.created_at ASC`,
  );
  return rows;
}

// ── 817: Evidence review ──────────────────────────────────────────────
// D-956: evidence is derived live from stored facts through the
// existing consent-gated share — the learner's practice submissions
// for guides whose skills include the assessed skill, completion
// receipts for those guides, mentor feedback on those submissions,
// and sessions on the match. Nothing is stored here. The caller
// (controller) re-checks the granted consent before calling this for
// an assessor; the learner reads their own evidence without one.

async function buildAssessmentEvidence(client, learnerId, skillName, matchId) {
  const { rows: submissionRows } = await client.query(
    `SELECT s.*, g.title AS guide_title
       FROM learner_practice_submissions s
       JOIN learn_guides g ON g.id = s.guide_id
      WHERE s.user_id = $1 AND $2 = ANY(g.skills)
      ORDER BY s.submitted_at DESC, s.version DESC`,
    [learnerId, skillName],
  );
  const submissions = submissionRows.map(training.serializePracticeSubmission);
  const submissionIds = new Set(submissionRows.map((r) => String(r.id)));

  const { rows: receiptRows } = await client.query(
    `SELECT c.guide_id, c.completed_at, g.title, g.category,
            (SELECT xp_awarded FROM pulse_score_events p
              WHERE p.user_id = $1 AND p.event_type = 'learn_guide_completion'
                AND p.source_id = c.guide_id) AS xp_awarded
       FROM user_guide_completions c
       JOIN learn_guides g ON g.id = c.guide_id
      WHERE c.user_id = $1 AND $2 = ANY(g.skills)
      ORDER BY c.completed_at DESC`,
    [learnerId, skillName],
  );
  const receipts = receiptRows.map((r) => ({
    guideId: String(r.guide_id),
    title: r.title,
    category: String(r.category),
    completedAt: r.completed_at,
    xpAwarded: r.xp_awarded == null ? null : Number(r.xp_awarded),
  }));

  const allFeedback = await mentoring.listFeedbackForLearner(client, learnerId);
  const feedback = allFeedback.filter((f) => (
    f.submission_id && submissionIds.has(String(f.submission_id))
  ));
  // Session feedback carries no submission; keep it when the session
  // belongs to this match.
  const { rows: sessionRows } = await client.query(
    `SELECT * FROM learner_mentor_sessions WHERE match_id = $1 ORDER BY scheduled_at ASC`,
    [matchId],
  );
  const matchSessionIds = new Set(sessionRows.map((r) => String(r.id)));
  const sessionFeedback = allFeedback.filter((f) => (
    f.session_id && matchSessionIds.has(String(f.session_id))
  ));
  const seenFeedback = new Set();
  const mergedFeedback = [...feedback, ...sessionFeedback].filter((f) => {
    const key = String(f.id);
    if (seenFeedback.has(key)) return false;
    seenFeedback.add(key);
    return true;
  });

  return {
    skillName,
    submissions,
    receipts,
    feedback: mergedFeedback.map(mentoring.serializeFeedback),
    sessions: sessionRows.map(mentoring.serializeSession),
  };
}

module.exports = {
  OUTCOMES,
  serializeRubric,
  serializeCriterion,
  loadRubricCriteria,
  loadRubricBySkill,
  loadRubricById,
  listRubrics,
  rubricHasAssessments,
  serializeAssessment,
  loadAssessment,
  loadAssessmentForUser,
  loadOpenAssessment,
  listAssessmentsForLearner,
  listAssessmentsForAssessor,
  listStrandedAssessments,
  serializeDecision,
  loadDecisions,
  loadLatestDecision,
  serializeAppeal,
  loadAppeals,
  loadOpenAppeal,
  loadAppealById,
  listOpenAppeals,
  buildAssessmentEvidence,
  pool,
};
