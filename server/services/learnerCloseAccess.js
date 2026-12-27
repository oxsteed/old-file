'use strict';
const {userContactRead:contactRead}=require('../security/userContactRead');



// Group 16 Slice 8j (846-850): Close access — learner data download
// (847), training record correction (849), program exit plan (850).
//
// Verify-first: no learner-side data download exists (admin exports
// exist, but no learner export); guide completions have no correction
// path (assessments have appeals, submissions have revision); and
// learn_enrollments has no exit state while cohort enrollment has
// withdraw. Mentor access expiry (846) lives in learnerMentoring.js
// and portfolio withdrawal (848) in learnerPortfolioController.js;
// this service holds the three new stored models of this slice.
//
// Nothing here moves money: downloads, corrections, and exits are
// free, and no payment, payout, or rail is consulted on any path.
//
// Fail-closed scope (see fail_closed_money_and_scope): every read
// below is owner-scoped (learner_id = the caller); a stranger's id
// is the same 404 as a missing record. The download never includes
// a bearer token: portfolio link tokens and application result
// tokens are metadata only, so a downloaded file cannot outlive a
// later revocation. A correction voids a completion only through an
// admin decision, never by the learner alone. An exit never deletes
// anything: the enrollment moves to a stored exited state and the
// learner's record stays.

const pool = require('../db');
const AppError = require('../utils/appError');
const learner = require('./learnerPath');
const training = require('./learnerTraining');
const assessment = require('./learnerAssessment');
const portfolio = require('./learnerPortfolio');
const mentoring = require('./learnerMentoring');
const cohorts = require('./learnerCohorts');
const growth = require('./learnerGrowth');
const opportunities = require('./learnerOpportunities');
const transition = require('./learnerTransition');

function notFound(message, code) {
  return new AppError(message, 404, code || 'not_found');
}

function conflict(message, code) {
  return new AppError(message, 409, code);
}

// ── 847: Learner data download ────────────────────────────────────────
// D-996: a JSON export of the learner's own Learn data, generated on
// demand from stored facts (plus the same live derivations the Learn
// pages already show). No stored copy, no file on disk. Tokens are
// never included: a share or link is listed by id, items, expiry,
// and revoked state only.

async function buildLearnerDataDownload(learnerId) {
  const client = pool;
  const { rows: userRows } = await client.query(
    `SELECT id, ${contactRead.project(['email'])}, first_name, last_name, created_at FROM users WHERE id = $1${contactRead.encrypted?' AND deleted_at IS NULL':''}`,
    [learnerId],
  );
  if (!userRows.length) throw notFound('Learner not found', 'learner_not_found');
  const user = contactRead.hydrate(userRows[0],['email']);

  const [
    baselineRows,
    goalRows,
    enrollmentRows,
    receipts,
    submissions,
    assessmentRows,
    verifiedSkills,
    samples,
    consents,
    matchRows,
    sessionRows,
    feedbackReceived,
    feedbackSent,
    cohortEnrollmentRows,
    attendanceRows,
    growthGoalRows,
    equipmentRows,
    businessPlan,
    handoffs,
    exits,
    corrections,
    // G16-B15(iii): the download omitted the learner's opportunity
    // filters and everything archived (goals, growth goals,
    // business plans), so the export was not the learner's whole
    // record. Archived equipment goals were already included: that
    // query never filtered by status.
    opportunityFiltersRow,
    archivedGoalRows,
    archivedGrowthGoalRows,
    archivedBusinessPlanRows,
  ] = await Promise.all([
    learner.loadBaseline(client, learnerId),
    learner.loadGoals(client, learnerId),
    client.query(
      `SELECT e.*, p.slug AS program_slug, p.category AS program_category
         FROM learn_enrollments e JOIN learn_programs p ON p.id = e.program_id
        WHERE e.user_id = $1 ORDER BY e.enrolled_at DESC`,
      [learnerId],
    ).then((r) => r.rows),
    training.listCompletionReceipts(client, learnerId),
    training.listOwnedPracticeSubmissions(client, learnerId),
    assessment.listAssessmentsForLearner(client, learnerId),
    portfolio.buildVerifiedSkills(client, learnerId),
    portfolio.listWorkSamples(client, learnerId),
    client.query(
      `SELECT c.*, u.first_name AS mentor_first_name, u.last_name AS mentor_last_name
         FROM learner_mentor_consents c
         JOIN users u ON u.id = c.mentor_id
        WHERE c.learner_id = $1 ORDER BY c.created_at DESC`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      `SELECT m.*, mu.first_name AS mentor_first_name, mu.last_name AS mentor_last_name,
              lu.first_name AS learner_first_name, lu.last_name AS learner_last_name
         FROM learner_mentor_matches m
         JOIN users mu ON mu.id = m.mentor_id
         JOIN users lu ON lu.id = m.learner_id
        WHERE m.learner_id = $1 ORDER BY m.created_at DESC`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      `SELECT * FROM learner_mentor_sessions
        WHERE learner_id = $1 ORDER BY scheduled_at DESC`,
      [learnerId],
    ).then((r) => r.rows),
    mentoring.listFeedbackForLearner(client, learnerId),
    mentoring.listFeedbackSentByMentor(client, learnerId),
    client.query(
      `SELECT e.*, c.name AS cohort_name, c.program_id, p.slug AS program_slug
         FROM learner_cohort_enrollments e
         JOIN learner_cohorts c ON c.id = e.cohort_id
         JOIN learn_programs p ON p.id = c.program_id
        WHERE e.learner_id = $1 ORDER BY e.enrolled_at DESC`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      `SELECT a.*, s.title AS session_title, s.scheduled_at
         FROM learner_cohort_attendance a
         JOIN learner_cohort_sessions s ON s.id = a.session_id
        WHERE a.learner_id = $1 ORDER BY s.scheduled_at DESC`,
      [learnerId],
    ).then((r) => r.rows),
    growth.loadGrowthGoals(client, learnerId),
    client.query(
      `SELECT * FROM learner_equipment_goals WHERE learner_id = $1 ORDER BY created_at DESC`,
      [learnerId],
    ).then((r) => r.rows),
    growth.loadBusinessPlan(client, learnerId),
    transition.listHandoffs(learnerId),
    client.query(
      `SELECT x.*, p.slug AS program_slug, p.category AS program_category
         FROM learner_program_exits x
         JOIN learn_programs p ON p.id = x.program_id
        WHERE x.learner_id = $1 ORDER BY x.created_at DESC`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      `SELECT * FROM learner_training_corrections
        WHERE learner_id = $1 ORDER BY created_at DESC`,
      [learnerId],
    ).then((r) => r.rows),
    opportunities.loadFilters(client, learnerId),
    client.query(
      `SELECT g.*, p.slug AS program_slug, p.category AS program_category
         FROM learner_goals g
         LEFT JOIN learn_programs p ON p.id = g.program_id
        WHERE g.user_id = $1 AND g.status = 'archived'
        ORDER BY g.created_at DESC`,
      [learnerId],
    ).then((r) => r.rows),
    growth.loadArchivedGrowthGoals(client, learnerId),
    growth.loadArchivedBusinessPlans(client, learnerId),
  ]);

  // Per-assessment decisions and appeals; per-submission revision
  // requests; portfolio with shares and link metadata (no tokens).
  const assessmentIds = assessmentRows.map((r) => r.id);
  const submissionIds = submissions.map((r) => r.id);
  const [decisionsByAssessment, appealsByAssessment, revisionRequests, shortlistRows, reminderRows] = await Promise.all([
    assessmentIds.length
      ? client.query(
          `SELECT * FROM learner_assessment_decisions
            WHERE assessment_id = ANY($1) ORDER BY created_at ASC`,
          [assessmentIds],
        ).then((r) => r.rows)
      : [],
    assessmentIds.length
      ? client.query(
          `SELECT * FROM learner_assessment_appeals
            WHERE assessment_id = ANY($1) ORDER BY created_at ASC`,
          [assessmentIds],
        ).then((r) => r.rows)
      : [],
    submissionIds.length
      ? client.query(
          `SELECT * FROM learner_practice_revision_requests
            WHERE submission_id = ANY($1) ORDER BY created_at ASC`,
          [submissionIds],
        ).then((r) => r.rows)
      : [],
    client.query(
      `SELECT s.*, o.title AS opening_title
         FROM learner_opportunity_shortlist s
         LEFT JOIN career_openings o ON o.id = s.opening_id
        WHERE s.learner_id = $1 ORDER BY s.created_at DESC`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      `SELECT * FROM learner_opportunity_reminders
        WHERE learner_id = $1 ORDER BY created_at DESC`,
      [learnerId],
    ).then((r) => r.rows),
  ]);

  const decisionsById = new Map();
  for (const d of decisionsByAssessment) {
    const key = String(d.assessment_id);
    if (!decisionsById.has(key)) decisionsById.set(key, []);
    decisionsById.get(key).push(assessment.serializeDecision(d));
  }
  const appealsById = new Map();
  for (const a of appealsByAssessment) {
    const key = String(a.assessment_id);
    if (!appealsById.has(key)) appealsById.set(key, []);
    appealsById.get(key).push(assessment.serializeAppeal(a));
  }
  const revisionsBySubmission = new Map();
  for (const r of revisionRequests) {
    const key = String(r.submission_id);
    if (!revisionsBySubmission.has(key)) revisionsBySubmission.set(key, []);
    revisionsBySubmission.get(key).push(training.serializeRevisionRequest(r));
  }

  const portfolioRow = await portfolio.loadPortfolioForLearner(client, learnerId);
  let portfolioSection = null;
  if (portfolioRow) {
    const view = await portfolio.buildPortfolioView(client, portfolioRow, {});
    const shares = await portfolio.listSharesForPortfolio(client, portfolioRow.id);
    const links = await portfolio.listLinksForPortfolio(client, portfolioRow.id);
    portfolioSection = {
      ...view,
      // Link metadata only: the token itself is a bearer credential
      // and is never written into a downloaded file.
      shares: shares.map((s) => portfolio.serializeShare(s)),
      links: links.map((l) => ({
        id: String(l.id),
        items: portfolio.selectionFromRow(l),
        expiresAt: l.expires_at,
        revokedAt: l.revoked_at || null,
        createdAt: l.created_at,
      })),
    };
  }

  // First assignments hang off handoff applications; load each one
  // the learner owns, with its items.
  const firstAssignments = [];
  for (const handoff of handoffs) {
    const fa = await transition.getFirstAssignment(learnerId, handoff.applicationId);
    if (fa) firstAssignments.push(fa);
  }
  const resultLinks = [];
  for (const handoff of handoffs) {
    const links = await transition.listResultLinks(learnerId, handoff.applicationId);
    for (const link of links) {
      // Metadata only, no token (same bearer-credential rule).
      resultLinks.push({
        id: String(link.id),
        applicationId: String(link.application_id),
        expiresAt: link.expires_at,
        revokedAt: link.revoked_at || null,
        createdAt: link.created_at,
      });
    }
  }

  return {
    exportedAt: new Date().toISOString(),
    learner: {
      id: String(user.id),
      email: user.email,
      firstName: user.first_name,
      lastName: user.last_name,
      createdAt: user.created_at,
    },
    baseline: baselineRows.map((r) => ({ skillName: r.skill_name, level: r.level })),
    goals: goalRows.map((r) => learner.serializeGoal(r)),
    archivedGoals: archivedGoalRows.map((r) => learner.serializeGoal(r)),
    opportunityFilters: opportunities.serializeFilters(opportunityFiltersRow),
    archivedGrowthGoals: archivedGrowthGoalRows,
    archivedBusinessPlans: archivedBusinessPlanRows,
    enrollments: enrollmentRows.map((r) => ({
      programSlug: r.program_slug,
      category: r.program_category,
      status: r.status,
      enrolledAt: r.enrolled_at,
      completedAt: r.completed_at || null,
      exitedAt: r.exited_at || null,
    })),
    completions: receipts,
    practiceSubmissions: submissions.map((s) => ({
      ...training.serializePracticeSubmission(s),
      revisionRequests: revisionsBySubmission.get(String(s.id)) || [],
    })),
    assessments: assessmentRows.map((a) => ({
      ...assessment.serializeAssessment(a),
      decisions: decisionsById.get(String(a.id)) || [],
      appeals: appealsById.get(String(a.id)) || [],
    })),
    verifiedSkills,
    workSamples: samples.map((s) => portfolio.serializeWorkSample(s)),
    portfolio: portfolioSection,
    mentorConsents: consents.map((c) => ({
      ...mentoring.serializeConsent(c),
      mentorDisplayName: mentoring.displayName({ first_name: c.mentor_first_name, last_name: c.mentor_last_name }),
    })),
    mentorMatches: matchRows.map((m) => mentoring.serializeMatch(m)),
    mentorSessions: sessionRows.map((s) => mentoring.serializeSession(s)),
    mentorFeedbackReceived: feedbackReceived.map((f) => mentoring.serializeFeedback(f)),
    mentorFeedbackSent: feedbackSent.map((f) => mentoring.serializeFeedback(f)),
    cohortEnrollments: cohortEnrollmentRows.map((e) => ({
      id: String(e.id),
      cohortId: String(e.cohort_id),
      cohortName: e.cohort_name || null,
      programSlug: e.program_slug || null,
      status: e.status,
      enrolledAt: e.enrolled_at,
      withdrawnAt: e.withdrawn_at || null,
    })),
    cohortAttendance: attendanceRows.map((a) => ({
      ...cohorts.serializeAttendance(a),
      sessionTitle: a.session_title || null,
      sessionScheduledAt: a.scheduled_at || null,
    })),
    growthGoals: growthGoalRows.map((g) => growth.serializeGrowthGoal(g)),
    equipmentGoals: equipmentRows.map((g) => growth.serializeEquipmentGoal(g)),
    businessPlan,
    opportunityShortlist: shortlistRows.map((s) => ({
      openingId: Number(s.opening_id),
      openingTitle: s.opening_title || null,
      createdAt: s.created_at,
    })),
    opportunityReminders: reminderRows.map((r) => ({
      id: String(r.id),
      openingId: Number(r.opening_id),
      remindAt: r.remind_at,
      note: r.note || null,
      status: r.status,
      createdAt: r.created_at,
    })),
    applicationHandoffs: handoffs,
    applicationResultLinks: resultLinks,
    firstAssignments,
    programExits: exits.map((x) => serializeExit(x)),
    trainingCorrections: corrections.map((c) => serializeCorrection(c)),
  };
}

// ── 849: Training record correction ───────────────────────────────────
// D-998: a correction is a learner request to void a guide completion
// recorded in error. Assessments already have appeals and submissions
// already have revision; only completions lacked a correction path.
// One open request per (learner, guide). An admin with
// moderate_content approves (the completion row is deleted in the
// same transaction; derived receipts, progress, roster, and
// milestones self-correct) or rejects with a note. The learner can
// withdraw an open request. History is preserved: correction rows
// are never deleted.

function serializeCorrection(row, guideTitle) {
  return {
    id: String(row.id),
    learnerId: String(row.learner_id),
    learnerDisplayName: row.learner_first_name !== undefined
      ? mentoring.displayName({ first_name: row.learner_first_name, last_name: row.learner_last_name })
      : null,
    guideId: String(row.guide_id),
    guideTitle: guideTitle || String(row.guide_id),
    reason: row.reason,
    status: row.status,
    decidedBy: row.decided_by ? String(row.decided_by) : null,
    decidedAt: row.decided_at || null,
    decisionNote: row.decision_note || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadGuideTitleForCorrection(client, guideId) {
  // Display-only title: the catalog row when the guide is stored,
  // otherwise the guide id itself (JSON-only guides have no row).
  const { rows } = await client.query(
    `SELECT title FROM learn_guides WHERE id = $1`,
    [guideId],
  );
  return rows.length && rows[0].title ? rows[0].title : String(guideId);
}

async function requestCorrection(learnerId, guideId, reason) {
  const client = pool;
  const { rows: completionRows } = await client.query(
    `SELECT guide_id FROM user_guide_completions WHERE user_id = $1 AND guide_id = $2`,
    [learnerId, guideId],
  );
  if (!completionRows.length) {
    throw notFound('No completion record for this guide', 'completion_not_found');
  }
  // Title first: nothing is inserted until every read has succeeded,
  // so a failure here cannot leave a half-created request behind.
  const title = await loadGuideTitleForCorrection(client, guideId);
  try {
    const { rows } = await client.query(
      `INSERT INTO learner_training_corrections (learner_id, guide_id, reason)
       VALUES ($1, $2, $3) RETURNING *`,
      [learnerId, guideId, reason],
    );
    return serializeCorrection(rows[0], title);
  } catch (err) {
    if (err?.code === '23505') {
      throw conflict('A correction request is already open for this guide', 'correction_open');
    }
    throw err;
  }
}

async function loadOwnedCorrection(learnerId, correctionId) {
  const client = pool;
  const { rows } = await client.query(
    `SELECT * FROM learner_training_corrections WHERE id = $1 AND learner_id = $2`,
    [correctionId, learnerId],
  );
  return rows[0] || null;
}

async function listMyCorrections(learnerId) {
  const client = pool;
  const { rows } = await client.query(
    `SELECT * FROM learner_training_corrections WHERE learner_id = $1 ORDER BY created_at DESC`,
    [learnerId],
  );
  const out = [];
  for (const row of rows) {
    out.push(serializeCorrection(row, await loadGuideTitleForCorrection(client, row.guide_id)));
  }
  return out;
}

async function withdrawCorrection(learnerId, correctionId) {
  const client = pool;
  const { rows } = await client.query(
    `UPDATE learner_training_corrections
        SET status = 'withdrawn', updated_at = NOW()
      WHERE id = $1 AND learner_id = $2 AND status = 'open'
      RETURNING *`,
    [correctionId, learnerId],
  );
  if (!rows.length) throw notFound('Open correction request not found', 'correction_not_found');
  const title = await loadGuideTitleForCorrection(client, rows[0].guide_id);
  return serializeCorrection(rows[0], title);
}

async function listCorrectionsAdmin(statusFilter) {
  const client = pool;
  const conditions = [];
  const params = [];
  if (statusFilter) {
    params.push(statusFilter);
    conditions.push(`c.status = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const { rows } = await client.query(
    `SELECT c.*, u.first_name AS learner_first_name, u.last_name AS learner_last_name,
            g.title AS guide_title
       FROM learner_training_corrections c
       JOIN users u ON u.id = c.learner_id
       LEFT JOIN learn_guides g ON g.id = c.guide_id
      ${where}
      ORDER BY c.created_at DESC`,
    params,
  );
  return rows.map((row) => serializeCorrection(row, row.guide_title || String(row.guide_id)));
}

async function decideCorrection(client, correctionId, adminId, decision, note) {
  const { rows } = await client.query(
    `SELECT * FROM learner_training_corrections WHERE id = $1 FOR UPDATE`,
    [correctionId],
  );
  const row = rows[0];
  if (!row) throw notFound('Correction request not found', 'correction_not_found');
  if (row.status !== 'open') {
    throw conflict('Only an open correction request can be decided', 'correction_not_open');
  }
  // Approve voids the completion in the same transaction as the
  // decision, so the record and the decision never disagree. The XP
  // event stays: pulse_score_events is append-only history, and the
  // correction row is the explanation. An already-completed
  // enrollment keeps its completed status: completion is a one-way
  // milestone, not re-derived.
  // D-1299 (22): voiding the completion also voids the category badge
  // it earned. Badges are stored rows, not derived, so they do not
  // self-correct: when the category is no longer fully complete, the
  // badge row is deleted in the same transaction, and the badge list
  // and first_badge/badges_3 milestones stop showing it.
  if (decision === 'approved') {
    await client.query(
      `DELETE FROM user_guide_completions WHERE user_id = $1 AND guide_id = $2`,
      [row.learner_id, row.guide_id],
    );
    const { rows: guideRows } = await client.query(
      `SELECT category FROM learn_guides WHERE id = $1`,
      [row.guide_id],
    );
    const category = guideRows[0]?.category || null;
    if (category) {
      const { rows: countRows } = await client.query(
        `SELECT (SELECT COUNT(*)::int FROM learn_guides WHERE category = $2) AS total,
                (SELECT COUNT(*)::int FROM user_guide_completions c
                   JOIN learn_guides g ON g.id = c.guide_id
                  WHERE c.user_id = $1 AND g.category = $2) AS done`,
        [row.learner_id, category],
      );
      if (Number(countRows[0]?.done || 0) < Number(countRows[0]?.total || 0)) {
        await client.query(
          `DELETE FROM skill_badges WHERE user_id = $1 AND category = $2`,
          [row.learner_id, category],
        );
      }
    }
  }
  const { rows: updated } = await client.query(
    `UPDATE learner_training_corrections
        SET status = $2, decided_by = $3, decided_at = NOW(),
            decision_note = $4, updated_at = NOW()
      WHERE id = $1 RETURNING *`,
    [correctionId, decision === 'approved' ? 'approved' : 'rejected', adminId, note || null],
  );
  const title = await loadGuideTitleForCorrection(client, updated[0].guide_id);
  return serializeCorrection(updated[0], title);
}

// ── 850: Program exit plan ────────────────────────────────────────────
// D-999: a program exit is a stored exit plan. The enrollment moves
// enrolled -> exited with a timestamp, never deleted. In the same
// transaction, active cohort enrollments in that program's cohorts
// are withdrawn and the current program goal for that program is
// archived; completions, receipts, verified skills, portfolio, and
// assessments are kept. The exit row snapshots what was open and
// what closed at exit time. A completed program cannot be exited;
// re-enrolling after an exit flips the same row back to enrolled
// (see enrollInProgram in learnController.js).
// D-1296 (19): the same transaction also cancels every scheduled mentor
// session and revokes every granted mentor consent, so no booking or
// live access dangles past the exit; the controller notifies the
// affected mentors and the assessors of open assessments after commit.

function serializeExit(row) {
  return {
    id: String(row.id),
    learnerId: String(row.learner_id),
    programId: String(row.program_id),
    programSlug: row.program_slug || null,
    programCategory: row.program_category || null,
    reason: row.reason,
    plan: row.plan || {},
    exitedAt: row.exited_at,
    createdAt: row.created_at,
  };
}

async function requestProgramExit(client, learnerId, programSlug, reason) {
  const { rows: programRows } = await client.query(
    `SELECT id, slug, category FROM learn_programs WHERE slug = $1`,
    [programSlug],
  );
  if (!programRows.length) throw notFound('Program not found', 'program_not_found');
  const program = programRows[0];
  const { rows: enrollmentRows } = await client.query(
    `SELECT * FROM learn_enrollments WHERE user_id = $1 AND program_id = $2 FOR UPDATE`,
    [learnerId, program.id],
  );
  const enrollment = enrollmentRows[0];
  if (!enrollment) throw notFound('Program enrollment not found', 'enrollment_not_found');
  if (enrollment.status === 'completed') {
    throw conflict('A completed program cannot be exited', 'program_already_completed');
  }
  if (enrollment.status === 'exited') {
    throw conflict('This program enrollment is already exited', 'program_already_exited');
  }

  // Snapshot what the exit closes and what it keeps, before closing
  // anything: open cohort enrollments in this program's cohorts, the
  // current program goal, open assessments, scheduled mentor
  // sessions, and the completions the learner keeps.
  const [cohortRows, goalRows, openAssessmentRows, sessionRows, completionRows, assessorRows] = await Promise.all([
    client.query(
      `SELECT e.cohort_id, c.name AS cohort_name
         FROM learner_cohort_enrollments e
         JOIN learner_cohorts c ON c.id = e.cohort_id
        WHERE e.learner_id = $1 AND c.program_id = $2 AND e.status = 'enrolled'
        ORDER BY c.starts_on ASC`,
      [learnerId, program.id],
    ).then((r) => r.rows),
    client.query(
      `SELECT id FROM learner_goals
        WHERE user_id = $1 AND kind = 'program' AND program_id = $2
          AND status = 'active' AND is_current = TRUE`,
      [learnerId, program.id],
    ).then((r) => r.rows),
    client.query(
      `SELECT COUNT(*)::int AS n FROM learner_skill_assessments
        WHERE learner_id = $1 AND status IN ('requested', 'appealed')`,
      [learnerId],
    ).then((r) => r.rows[0].n),
    client.query(
      `SELECT COUNT(*)::int AS n FROM learner_mentor_sessions
        WHERE learner_id = $1 AND status = 'scheduled'`,
      [learnerId],
    ).then((r) => r.rows[0].n),
    client.query(
      `SELECT COUNT(*)::int AS n FROM user_guide_completions c
        JOIN learn_guides g ON g.id = c.guide_id
        WHERE c.user_id = $1 AND g.category = $2`,
      [learnerId, program.category],
    ).then((r) => r.rows[0].n),
    client.query(
      `SELECT DISTINCT assessor_id FROM learner_skill_assessments
        WHERE learner_id = $1 AND status IN ('requested', 'appealed')`,
      [learnerId],
    ).then((r) => r.rows),
  ]);

  const plan = {
    programSlug: program.slug,
    cohortsClosed: cohortRows.map((r) => ({ cohortId: String(r.cohort_id), name: r.cohort_name })),
    goalArchived: goalRows.length > 0,
    openAssessments: openAssessmentRows,
    scheduledMentorSessions: sessionRows,
    completionsKept: completionRows,
    kept: ['completions', 'receipts', 'verified skills', 'portfolio', 'assessments'],
  };

  await client.query(
    `UPDATE learn_enrollments
        SET status = 'exited', exited_at = NOW(), updated_at = NOW()
      WHERE id = $1`,
    [enrollment.id],
  );
  if (cohortRows.length) {
    await client.query(
      `UPDATE learner_cohort_enrollments
          SET status = 'withdrawn', withdrawn_at = NOW(), updated_at = NOW()
        WHERE learner_id = $1 AND cohort_id = ANY($2) AND status = 'enrolled'`,
      [learnerId, cohortRows.map((r) => r.cohort_id)],
    );
  }
  if (goalRows.length) {
    await client.query(
      `UPDATE learner_goals
          SET status = 'archived', is_current = FALSE, updated_at = NOW()
        WHERE id = $1`,
      [goalRows[0].id],
    );
  }
  // D-1296 (19): an exit must not leave dangling bookings or live mentor
  // access. Scheduled sessions are cancelled (with the exit as the
  // reason, so the mentor sees why), and every granted mentor consent
  // is revoked in the same transaction as the exit itself. Open
  // assessments stay open — the assessor is notified so they can
  // decide or withdraw them, but the exit does not decide them.
  const { rows: cancelledSessions } = await client.query(
    `UPDATE learner_mentor_sessions
        SET status = 'cancelled', cancelled_reason = 'Learner exited the program',
            cancelled_at = NOW(), updated_at = NOW()
      WHERE learner_id = $1 AND status = 'scheduled'
      RETURNING mentor_id`,
    [learnerId],
  );
  const { rows: revokedConsents } = await client.query(
    `UPDATE learner_mentor_consents
        SET status = 'revoked', revoked_at = NOW(), revoked_reason = 'program_exit',
            updated_at = NOW()
      WHERE learner_id = $1 AND status = 'granted'
      RETURNING mentor_id`,
    [learnerId],
  );
  const mentorIds = [...new Set([
    ...cancelledSessions.map((r) => String(r.mentor_id)),
    ...revokedConsents.map((r) => String(r.mentor_id)),
  ])];
  const assessorIds = assessorRows.map((r) => String(r.assessor_id));
  plan.sessionsCancelled = cancelledSessions.length;
  plan.consentsRevoked = revokedConsents.length;
  const { rows: exitRows } = await client.query(
    `INSERT INTO learner_program_exits (learner_id, program_id, reason, plan)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [learnerId, program.id, reason, JSON.stringify(plan)],
  );
  return {
    ...serializeExit({ ...exitRows[0], program_slug: program.slug, program_category: program.category }),
    // The controller notifies these users after the commit; the notice
    // is best-effort and never rolls the exit back.
    notices: { mentorIds, assessorIds },
  };
}

async function listMyExits(learnerId) {
  const client = pool;
  const { rows } = await client.query(
    `SELECT x.*, p.slug AS program_slug, p.category AS program_category
       FROM learner_program_exits x
       JOIN learn_programs p ON p.id = x.program_id
      WHERE x.learner_id = $1 ORDER BY x.created_at DESC`,
    [learnerId],
  );
  return rows.map((row) => serializeExit(row));
}

async function loadExitForLearner(learnerId, exitId) {
  const client = pool;
  const { rows } = await client.query(
    `SELECT x.*, p.slug AS program_slug, p.category AS program_category
       FROM learner_program_exits x
       JOIN learn_programs p ON p.id = x.program_id
      WHERE x.id = $1 AND x.learner_id = $2`,
    [exitId, learnerId],
  );
  return rows[0] ? serializeExit(rows[0]) : null;
}

module.exports = {
  buildLearnerDataDownload,
  serializeCorrection,
  requestCorrection,
  loadOwnedCorrection,
  listMyCorrections,
  withdrawCorrection,
  listCorrectionsAdmin,
  decideCorrection,
  serializeExit,
  requestProgramExit,
  listMyExits,
  loadExitForLearner,
  pool,
};
