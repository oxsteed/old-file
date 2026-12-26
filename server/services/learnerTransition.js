'use strict';

// Group 16 Slice 8h (836-840): Transition to work — application
// handoff (836), verified progress transfer (837), missing evidence
// checklist (838), application result link (839), first assignment
// support (840).
//
// Verify-first: the application itself already exists —
// career_applications through careers applyAsUser (rate limit, adult
// gate, screener, profile snapshot, employer + applicant notices).
// What is missing is the learner side: no way to apply from Learn,
// no transferable record of verified progress, no per-opening
// evidence checklist beyond the 8f gaps, no shareable result, and no
// first-assignment support once hired. This service builds exactly
// those learner-side pieces on top of the careers apply; it never
// reimplements applying and never changes a careers row except
// through applyAsUser. Nothing here moves money: applying,
// transferring progress, and first-assignment support are free, and
// no payment, payout, or rail is consulted on any path. No notice
// type is registered: the learner reads handoffs and results in
// Learn, the employer reads the normal career application; senders
// for handoff/result/check-in notices are sibling gaps.
//
// Fail-closed scope (see fail_closed_money_and_scope): every row
// this service reads or writes is learner-scoped (learner_id = the
// caller, or an application whose user_id is the caller). A handoff,
// application, link, or assignment id that belongs to someone else
// (or does not exist) is the same 404 as a missing one. A token
// that is expired, revoked, or unknown reads as the same 404.

// D-985 (836): the handoff runs the real careers apply in the same
// transaction as the handoff row, so the application and its record
// are created together or not at all. One LIVE handoff per (learner,
// opening); a learner who already applied through Careers adopts the
// existing application instead of failing. D-1297 (20): a final-stage
// application releases the slot, so a re-application can hand off
// again. An attached portfolio must be the learner's own published
// portfolio (a draft 409s).
// D-986 (837): the verified-progress snapshot is frozen on the
// handoff at handoff time and never rewrites itself. A re-transfer
// while the application is still active replaces the snapshot and
// stamps a new captured_at; a final-stage application 409s.
// D-987 (838): the checklist derives live from the 8f gaps and names
// a next step per item; missing evidence never blocks a handoff.
// D-988 (839): one open token link per application, random 32-byte
// hex token, 7-day expiry (G-6/G-7); stored as a v1 bearer hash
// since D-2640, shown once at creation. The public read
// shows the live stage and the date it was last reached, never the
// learner's identity.
// D-989 (840): first assignment support opens once the application
// stage is hired, and only then. Five fixed starter items plus
// learner-added items; starter items can only be marked done, never
// deleted. A mentor check-in request names an active matched mentor
// and a note; the mentor is notified (D-1298) and confirms the
// check-in themselves — the learner cannot complete it alone.

const { issueBearerToken, bearerTokenCandidates } = require('../security/bearerTokens');
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const portfolio = require('./learnerPortfolio');
const path = require('./learnerPath');
const opportunities = require('./learnerOpportunities');
const openings = require('./careers/openings');
const applications = require('./careers/applications');
const assessment = require('./learnerAssessment');

// Stages the database allows on career_applications (migration 531
// CHECK). The careerCatalog FINAL_STAGES list also names
// offer_declined and closed_unfilled, which the CHECK never admits;
// only the DB-allowed finals close a handoff to re-transfer.
const FINAL_STAGES = Object.freeze(['hired', 'rejected', 'withdrawn']);
const ACTIVE_STAGES = Object.freeze(['received', 'screening', 'interview', 'assessment', 'offer']);
const RESULT_LINK_TTL_DAYS = 7;

const STARTER_ITEMS = Object.freeze([
  'Confirm your start date with the employer',
  'Review your assignment details and work location',
  'Meet your mentor for a first-week check-in',
  'Read the first-day instructions from your employer',
  'Log your first shift or first day',
]);

function lower(value) {
  return String(value || '').trim().toLowerCase();
}

function notFound(message, code) {
  return new AppError(message, 404, code || 'not_found');
}

function conflict(message, code) {
  return new AppError(message, 409, code);
}

// ── 837: Verified progress snapshot (frozen at handoff time) ──────────

async function buildVerifiedProgressSnapshot(client, learnerId) {
  const [verifiedSkills, guides, completionDetails, badgeRows, decidedRows] = await Promise.all([
    portfolio.buildVerifiedSkills(client, learnerId),
    path.loadPublishedGuides(client),
    path.loadCompletionDetails(client, learnerId),
    client.query(
      `SELECT category, awarded_at FROM skill_badges WHERE user_id = $1 ORDER BY awarded_at ASC`,
      [learnerId],
    ),
    client.query(
      `SELECT DISTINCT ON (a.skill_name) a.skill_name, d.outcome, d.created_at AS decided_at
         FROM learner_skill_assessments a
         JOIN learner_assessment_decisions d ON d.assessment_id = a.id
        WHERE a.learner_id = $1 AND a.status = 'decided'
        ORDER BY a.skill_name, d.created_at DESC`,
      [learnerId],
    ),
  ]);
  const guideById = new Map(guides.map((g) => [String(g.id), g]));
  const completedGuides = [...completionDetails.entries()]
    .filter(([guideId]) => guideById.has(guideId))
    .map(([guideId, completedAt]) => ({
      guideId,
      title: guideById.get(guideId).title,
      category: guideById.get(guideId).category,
      completedAt,
    }))
    .sort((a, b) => new Date(a.completedAt) - new Date(b.completedAt));
  return {
    capturedAt: new Date().toISOString(),
    verifiedSkills: verifiedSkills.map((s) => ({
      skillName: s.skillName,
      verified: s.verified,
      outcome: s.outcome,
      decidedAt: s.decidedAt,
      assessorDisplayName: s.assessorDisplayName,
    })),
    completedGuides,
    badges: badgeRows.rows.map((r) => ({ category: r.category, awardedAt: r.awarded_at })),
    decidedAssessments: decidedRows.rows.map((r) => ({
      skillName: r.skill_name,
      outcome: r.outcome,
      decidedAt: r.decided_at,
    })),
  };
}

// ── Handoffs (836) ────────────────────────────────────────────────────

function serializeHandoff(row, applicationRow) {
  return {
    id: String(row.id),
    learnerId: String(row.learner_id),
    openingId: String(row.opening_id),
    applicationId: String(row.application_id),
    portfolioId: row.portfolio_id ? String(row.portfolio_id) : null,
    verifiedSnapshot: row.verified_snapshot || {},
    missingRequiredCount: Number(row.missing_required_count || 0),
    releasedAt: row.released_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    application: applicationRow ? serializeApplication(applicationRow) : null,
  };
}

function serializeApplication(row) {
  return {
    id: String(row.id),
    openingId: String(row.opening_id),
    stage: row.stage,
    applicantNumber: row.applicant_number == null ? null : Number(row.applicant_number),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadHandoff(client, learnerId, handoffId) {
  const { rows } = await client.query(
    `SELECT h.*, a.stage AS app_stage, a.opening_id AS app_opening_id,
            a.applicant_number AS app_applicant_number, a.created_at AS app_created_at,
            a.updated_at AS app_updated_at
       FROM learner_application_handoffs h
       JOIN career_applications a ON a.id = h.application_id
      WHERE h.id = $1 AND h.learner_id = $2`,
    [handoffId, learnerId],
  );
  return rows[0] || null;
}

async function loadApplicationForLearner(client, learnerId, applicationId) {
  const { rows } = await client.query(
    `SELECT a.*, o.title AS opening_title, o.department AS opening_department,
            CASE WHEN o.employer_type = 'platform' THEN 'OxSteed' ELSE b.business_name END AS employer_name
       FROM career_applications a
       JOIN career_openings o ON o.id = a.opening_id
       LEFT JOIN businesses b ON b.id = o.business_id
      WHERE a.id = $1 AND a.user_id = $2`,
    [applicationId, learnerId],
  );
  return rows[0] || null;
}

async function loadOpenApplicationForLearner(client, learnerId, openingId) {
  const { rows } = await client.query(
    `SELECT * FROM career_applications
      WHERE user_id = $1 AND opening_id = $2
        AND stage NOT IN ('withdrawn', 'rejected')
      ORDER BY created_at DESC LIMIT 1`,
    [learnerId, openingId],
  );
  return rows[0] || null;
}

async function countMissingRequired(client, learnerId, openingId) {
  // G16-B27: promoted openings still have real gaps; never freeze 0.
  const detail = await opportunities.getMatchedOpening(learnerId, openingId, { includePromoted: true });
  if (!detail) return 0;
  return detail.gaps.filter((g) => g.required && g.status !== 'met').length;
}

// The handoff runs the real careers apply in the same transaction as
// the handoff row (D-985). `body` is passed through to applyAsUser
// for the answers it requires (authorized_to_work, needs_sponsorship,
// cover letter, resume, screener answers); the handoff adds the
// learner's portfolio and the frozen snapshot around it.
async function createApplicationHandoff({ learnerId, openingId, body, req }) {
  return withTransaction(pool, async (client) => {
    const opening = await openings.getPublic(client, { id: openingId });
    if (!opening) throw notFound('Opening not found', 'not_found');
    const existing = await client.query(
      `SELECT h.*, a.stage AS app_stage, a.opening_id AS app_opening_id,
              a.applicant_number AS app_applicant_number, a.created_at AS app_created_at,
              a.updated_at AS app_updated_at
         FROM learner_application_handoffs h
         JOIN career_applications a ON a.id = h.application_id
        WHERE h.learner_id = $1 AND h.opening_id = $2`,
      [learnerId, openingId],
    );
    // D-1297 (20): one LIVE handoff per (learner, opening). A handoff
    // whose linked application reached a final stage (hired, rejected,
    // withdrawn) releases the slot: the old row is stamped released and
    // a new handoff row is allowed for the re-application. A live
    // (non-final) handoff still refuses with handoff_exists, and the
    // partial unique index on released_at IS NULL enforces the one-live
    // rule in the database as well.
    const live = existing.rows.filter((r) => !FINAL_STAGES.includes(r.app_stage));
    if (live.length) throw conflict('You already handed off an application for this opening', 'handoff_exists');
    if (existing.rows.length) {
      await client.query(
        `UPDATE learner_application_handoffs
            SET released_at = NOW(), updated_at = NOW()
          WHERE learner_id = $1 AND opening_id = $2 AND released_at IS NULL`,
        [learnerId, openingId],
      );
    }

    let portfolioId = null;
    if (body.portfolio_id !== undefined && body.portfolio_id !== null && body.portfolio_id !== '') {
      const { rows: [row] } = await client.query(
        `SELECT * FROM learner_portfolios WHERE id = $1 AND learner_id = $2`,
        [body.portfolio_id, learnerId],
      );
      if (!row) throw notFound('Portfolio not found', 'portfolio_not_found');
      if (row.status !== 'published') {
        throw conflict('Only a published portfolio can be attached to a handoff', 'portfolio_not_published');
      }
      portfolioId = row.id;
    }

    let application = await loadOpenApplicationForLearner(client, learnerId, openingId);
    if (!application) {
      // The careers apply owns the answers validation, the adult gate,
      // the daily limit, the screener, and both notices; the handoff
      // never reimplements any of it.
      application = await applications.applyAsUser(client, {
        opening,
        user: { id: learnerId },
        body: body || {},
        req,
      });
    }

    const snapshot = await buildVerifiedProgressSnapshot(client, learnerId);
    const missingRequiredCount = await countMissingRequired(client, learnerId, openingId);
    const { rows: [handoff] } = await client.query(
      `INSERT INTO learner_application_handoffs
         (learner_id, opening_id, application_id, portfolio_id, verified_snapshot, missing_required_count)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)
       RETURNING *`,
      [learnerId, openingId, application.id, portfolioId, JSON.stringify(snapshot), missingRequiredCount],
    );
    return serializeHandoff(handoff, application);
  }, 'learner_application_handoff');
}

async function listHandoffs(learnerId) {
  const { rows } = await pool.query(
    `SELECT h.*, a.stage AS app_stage, a.opening_id AS app_opening_id,
            a.applicant_number AS app_applicant_number, a.created_at AS app_created_at,
            a.updated_at AS app_updated_at,
            o.title AS opening_title,
            CASE WHEN o.employer_type = 'platform' THEN 'OxSteed' ELSE b.business_name END AS employer_name
       FROM learner_application_handoffs h
       JOIN career_applications a ON a.id = h.application_id
       JOIN career_openings o ON o.id = h.opening_id
       LEFT JOIN businesses b ON b.id = o.business_id
      WHERE h.learner_id = $1
      ORDER BY h.created_at DESC`,
    [learnerId],
  );
  return rows.map((row) => ({
    ...serializeHandoff(row, {
      id: row.application_id,
      opening_id: row.app_opening_id,
      stage: row.app_stage,
      applicant_number: row.app_applicant_number,
      created_at: row.app_created_at,
      updated_at: row.app_updated_at,
    }),
    openingTitle: row.opening_title,
    employerName: row.employer_name,
  }));
}

// ── 837: Re-transfer ──────────────────────────────────────────────────

async function retransferVerifiedProgress(learnerId, handoffId) {
  return withTransaction(pool, async (client) => {
    const handoff = await loadHandoff(client, learnerId, handoffId);
    if (!handoff) throw notFound('Application handoff not found', 'handoff_not_found');
    if (FINAL_STAGES.includes(handoff.app_stage)) {
      throw conflict('This application is decided; its transferred progress is frozen', 'application_final');
    }
    const snapshot = await buildVerifiedProgressSnapshot(client, learnerId);
    const missingRequiredCount = await countMissingRequired(client, learnerId, handoff.opening_id);
    const { rows: [updated] } = await client.query(
      `UPDATE learner_application_handoffs
          SET verified_snapshot = $1::jsonb, missing_required_count = $2, updated_at = NOW()
        WHERE id = $3
        RETURNING *`,
      [JSON.stringify(snapshot), missingRequiredCount, handoffId],
    );
    const application = await loadApplicationForLearner(client, learnerId, handoff.application_id);
    return serializeHandoff(updated, application);
  }, 'learner_retransfer');
}

// ── 838: Missing evidence checklist ───────────────────────────────────

async function buildEvidenceChecklist(learnerId, openingId) {
  const detail = await opportunities.getMatchedOpening(learnerId, openingId, { includePromoted: true });
  if (!detail) return null;
  const readiness = await opportunities.loadReadiness(pool, learnerId);
  const guides = readiness.allGuides || [];
  const rubricNames = new Set(
    (await pool.query(`SELECT lower(skill_name) AS skill FROM learner_assessment_rubrics`)).rows.map((r) => r.skill),
  );
  const guideForSkill = (code) => {
    const wanted = lower(code);
    return guides.find((g) => (g.skills || []).some((s) => lower(s) === wanted)) || null;
  };
  const items = detail.gaps.map((gap) => {
    let nextStep = null;
    if (gap.kind === 'credential') {
      if (gap.status === 'met') nextStep = { type: 'already_shown' };
      else {
        const guide = guideForSkill(gap.code);
        if (guide) nextStep = { type: 'complete_guide', guideId: String(guide.id), title: guide.title };
        else if (rubricNames.has(lower(gap.code))) nextStep = { type: 'request_assessment', skillName: gap.code };
        else nextStep = { type: 'no_mapped_step' };
      }
    } else if (gap.kind === 'language') {
      nextStep = gap.status === 'met'
        ? { type: 'already_shown' }
        : { type: 'update_language', language: gap.code };
    } else if (gap.kind === 'experience') {
      nextStep = gap.status === 'met'
        ? { type: 'already_shown' }
        : { type: 'gain_experience', neededBand: gap.neededBand, band: gap.band };
    } else if (gap.kind === 'guides') {
      nextStep = gap.status === 'met'
        ? { type: 'already_shown' }
        : { type: 'complete_guides', remaining: gap.remaining || 0, guides: gap.guides || [] };
    }
    return { ...gap, nextStep, blocksHandoff: false };
  });
  return {
    opening: detail.opening,
    match: detail.match,
    band: readiness.band,
    missingRequired: items.filter((i) => i.required && i.status !== 'met').length,
    items,
  };
}

// ── 839: Application result link ──────────────────────────────────────

function serializeResultLink(row, plaintextToken = null) {
  return {
    id: String(row.id),
    applicationId: String(row.application_id),
    token: plaintextToken,
    tokenOnFile: true,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at || null,
    createdAt: row.created_at,
  };
}

function linkIsLive(link) {
  if (!link) return false;
  if (link.revoked_at) return false;
  if (link.expires_at && new Date(link.expires_at) <= new Date()) return false;
  return true;
}

async function createResultLink(learnerId, applicationId) {
  const application = await loadApplicationForLearner(pool, learnerId, applicationId);
  if (!application) throw notFound('Application not found', 'application_not_found');
  try {
    return await withTransaction(pool, async (client) => {
      // G16-B25: lock the application row for the whole transaction so
      // two concurrent creates serialize on it; the check-then-insert
      // below can no longer interleave. The partial unique index
      // (migration 20261213150000) is the backstop, mapped to the same
      // 409 below.
      const { rows: [locked] } = await client.query(
        'SELECT id FROM career_applications WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [applicationId, learnerId],
      );
      if (!locked) throw notFound('Application not found', 'application_not_found');
      // Expired links are dead rows; clear them so a fresh link can be
      // issued, then refuse while a live link is still open (D-988).
      await client.query(
        `DELETE FROM learner_application_result_links
          WHERE application_id = $1 AND revoked_at IS NULL AND expires_at <= NOW()`,
        [applicationId],
      );
      const { rows: [live] } = await client.query(
        `SELECT * FROM learner_application_result_links
          WHERE application_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
          ORDER BY created_at DESC LIMIT 1`,
        [applicationId],
      );
      if (live) throw conflict('This application already has an open result link', 'result_link_exists');
      const { token, stored: storedToken } = issueBearerToken();
      const { rows: [row] } = await client.query(
        `INSERT INTO learner_application_result_links (application_id, learner_id, token, expires_at)
         VALUES ($1, $2, $3, NOW() + ($4 || ' days')::interval)
         RETURNING *`,
        [applicationId, learnerId, storedToken, String(RESULT_LINK_TTL_DAYS)],
      );
      return serializeResultLink(row, token);
    }, 'learner_result_link_create');
  } catch (err) {
    // G16-B25: the one-open partial unique index lost the race for
    // us; that is the same refusal as the live-link check above.
    if (err && err.code === '23505'
      && (!err.constraint || err.constraint === 'learner_result_link_one_open_idx')) {
      throw conflict('This application already has an open result link', 'result_link_exists');
    }
    throw err;
  }
}

async function listResultLinks(learnerId, applicationId) {
  const application = await loadApplicationForLearner(pool, learnerId, applicationId);
  if (!application) throw notFound('Application not found', 'application_not_found');
  const { rows } = await pool.query(
    `SELECT * FROM learner_application_result_links
      WHERE application_id = $1 AND learner_id = $2 ORDER BY created_at DESC`,
    [applicationId, learnerId],
  );
  return rows.map(serializeResultLink);
}

async function revokeResultLink(learnerId, applicationId, linkId) {
  const application = await loadApplicationForLearner(pool, learnerId, applicationId);
  if (!application) throw notFound('Application not found', 'application_not_found');
  const { rows: [row] } = await pool.query(
    `UPDATE learner_application_result_links
        SET revoked_at = NOW()
      WHERE id = $1 AND application_id = $2 AND learner_id = $3 AND revoked_at IS NULL
      RETURNING *`,
    [linkId, applicationId, learnerId],
  );
  if (!row) throw notFound('Result link not found', 'result_link_not_found');
  return serializeResultLink(row);
}

async function getPublicApplicationResult(token) {
  const { rows: [link] } = await pool.query(
    `SELECT * FROM learner_application_result_links WHERE token = ANY($1::text[])`,
    [bearerTokenCandidates(token)],
  );
  if (!linkIsLive(link)) return null;
  const { rows: [application] } = await pool.query(
    `SELECT a.*, o.title AS opening_title, o.department AS opening_department,
            CASE WHEN o.employer_type = 'platform' THEN 'OxSteed' ELSE b.business_name END AS employer_name
       FROM career_applications a
       JOIN career_openings o ON o.id = a.opening_id
       LEFT JOIN businesses b ON b.id = o.business_id
      WHERE a.id = $1`,
    [link.application_id],
  );
  if (!application) return null;
  const { rows: [event] } = await pool.query(
    `SELECT created_at FROM career_application_events
      WHERE application_id = $1 AND to_stage = $2
      ORDER BY created_at DESC LIMIT 1`,
    [application.id, application.stage],
  );
  return {
    openingTitle: application.opening_title,
    openingDepartment: application.opening_department,
    employerName: application.employer_name,
    stage: application.stage,
    isFinal: FINAL_STAGES.includes(application.stage),
    appliedAt: application.created_at,
    stageReachedAt: event ? event.created_at : application.updated_at,
    expiresAt: link.expires_at,
  };
}

// ── 840: First assignment support ─────────────────────────────────────

function serializeFirstAssignment(row, items) {
  return {
    id: String(row.id),
    learnerId: String(row.learner_id),
    applicationId: String(row.application_id),
    status: row.status,
    startedAt: row.started_at,
    completedAt: row.completed_at || null,
    mentorId: row.mentor_id ? String(row.mentor_id) : null,
    mentorCheckinNote: row.mentor_checkin_note || null,
    mentorCheckinRequestedAt: row.mentor_checkin_requested_at || null,
    mentorCheckinCompletedAt: row.mentor_checkin_completed_at || null,
    mentorCheckinConfirmedBy: row.mentor_checkin_confirmed_by
      ? String(row.mentor_checkin_confirmed_by)
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: (items || []).map((item) => ({
      id: String(item.id),
      label: item.label,
      isStarter: Boolean(item.is_starter),
      done: Boolean(item.done),
      doneAt: item.done_at || null,
      sort: Number(item.sort),
    })),
  };
}

async function loadFirstAssignment(client, learnerId, assignmentId, { lock = false } = {}) {
  const { rows } = await client.query(
    `SELECT * FROM learner_first_assignments WHERE id = $1 AND learner_id = $2${lock ? ' FOR UPDATE' : ''}`,
    [assignmentId, learnerId],
  );
  return rows[0] || null;
}

async function loadFirstAssignmentItems(client, assignmentId) {
  const { rows } = await client.query(
    `SELECT * FROM learner_first_assignment_items WHERE assignment_id = $1 ORDER BY sort ASC, created_at ASC`,
    [assignmentId],
  );
  return rows;
}

async function createFirstAssignment(learnerId, applicationId) {
  const application = await loadApplicationForLearner(pool, learnerId, applicationId);
  if (!application) throw notFound('Application not found', 'application_not_found');
  if (application.stage !== 'hired') {
    throw conflict('First assignment support opens once you are hired', 'not_hired_yet');
  }
  return withTransaction(pool, async (client) => {
    const { rows: [existing] } = await client.query(
      `SELECT * FROM learner_first_assignments WHERE application_id = $1`,
      [applicationId],
    );
    if (existing) throw conflict('First assignment support is already open for this application', 'assignment_exists');
    const { rows: [row] } = await client.query(
      `INSERT INTO learner_first_assignments (learner_id, application_id)
       VALUES ($1, $2) RETURNING *`,
      [learnerId, applicationId],
    );
    // One multi-row insert for the fixed starter checklist (D-989).
    await client.query(
      `INSERT INTO learner_first_assignment_items (assignment_id, label, is_starter, sort)
       VALUES ${STARTER_ITEMS.map((_, i) => `($1, $${i + 2}, TRUE, ${i})`).join(', ')}`,
      [row.id, ...STARTER_ITEMS],
    );
    const items = await loadFirstAssignmentItems(client, row.id);
    return serializeFirstAssignment(row, items);
  }, 'learner_first_assignment_create');
}

async function getFirstAssignment(learnerId, applicationId) {
  const application = await loadApplicationForLearner(pool, learnerId, applicationId);
  if (!application) throw notFound('Application not found', 'application_not_found');
  const { rows: [row] } = await pool.query(
    `SELECT * FROM learner_first_assignments WHERE application_id = $1 AND learner_id = $2`,
    [applicationId, learnerId],
  );
  if (!row) return null;
  const items = await loadFirstAssignmentItems(pool, row.id);
  return serializeFirstAssignment(row, items);
}

async function addFirstAssignmentItem(learnerId, assignmentId, label) {
  return withTransaction(pool, async (client) => {
  const assignment = await loadFirstAssignment(client, learnerId, assignmentId, { lock: true });
  if (!assignment) throw notFound('First assignment support not found', 'assignment_not_found');
  if (assignment.status !== 'active') throw conflict('This support is completed', 'assignment_completed');
  const { rows: [row] } = await client.query(
    `INSERT INTO learner_first_assignment_items (assignment_id, label, is_starter, sort)
       VALUES ($1, $2, FALSE, (SELECT COALESCE(MAX(sort), -1) + 1 FROM learner_first_assignment_items WHERE assignment_id = $1))
       RETURNING *`,
    [assignmentId, label],
  );
  return row;
  }, 'learner_first_assignment_add');
}

async function setFirstAssignmentItemDone(learnerId, assignmentId, itemId, done) {
  return withTransaction(pool, async (client) => {
    const assignment = await loadFirstAssignment(client, learnerId, assignmentId, { lock: true });
    if (!assignment) throw notFound('First assignment support not found', 'assignment_not_found');
    if (assignment.status !== 'active') throw conflict('This support is completed', 'assignment_completed');
    const { rows: [row] } = await client.query(
      `UPDATE learner_first_assignment_items
          SET done = $1, done_at = CASE WHEN $1 THEN NOW() ELSE NULL END
        WHERE id = $2 AND assignment_id = $3
        RETURNING *`,
      [done, itemId, assignmentId],
    );
    if (!row) throw notFound('Checklist item not found', 'item_not_found');
    const items = await loadFirstAssignmentItems(client, assignmentId);
    return serializeFirstAssignment(assignment, items);
  }, 'learner_first_assignment_item');
}

async function deleteFirstAssignmentItem(learnerId, assignmentId, itemId) {
  return withTransaction(pool, async (client) => {
  const assignment = await loadFirstAssignment(client, learnerId, assignmentId, { lock: true });
  if (!assignment) throw notFound('First assignment support not found', 'assignment_not_found');
  if (assignment.status !== 'active') throw conflict('This support is completed', 'assignment_completed');
  const { rows: [row] } = await client.query(
    `SELECT * FROM learner_first_assignment_items WHERE id = $1 AND assignment_id = $2`,
    [itemId, assignmentId],
  );
  if (!row) throw notFound('Checklist item not found', 'item_not_found');
  if (row.is_starter) {
    throw conflict('Starter items stay on the checklist; mark them done instead', 'starter_item');
  }
  await client.query(`DELETE FROM learner_first_assignment_items WHERE id = $1`, [itemId]);
  return true;
  }, 'learner_first_assignment_delete');
}

async function requestMentorCheckin(learnerId, assignmentId, mentorId, note) {
  return withTransaction(pool, async (client) => {
    const assignment = await loadFirstAssignment(client, learnerId, assignmentId, { lock: true });
    if (!assignment) throw notFound('First assignment support not found', 'assignment_not_found');
    if (assignment.status !== 'active') throw conflict('This support is completed', 'assignment_completed');
    const { rows: [match] } = await client.query(
      `SELECT id FROM learner_mentor_matches
        WHERE learner_id = $1 AND mentor_id = $2 AND status = 'active'`,
      [learnerId, mentorId],
    );
    if (!match) throw notFound('Mentor match not found', 'mentor_match_not_found');
    const { rows: [row] } = await client.query(
      `UPDATE learner_first_assignments
          SET mentor_id = $1, mentor_checkin_note = $2,
              mentor_checkin_requested_at = NOW(), mentor_checkin_completed_at = NULL,
              updated_at = NOW()
        WHERE id = $3
        RETURNING *`,
      [mentorId, note, assignmentId],
    );
    const items = await loadFirstAssignmentItems(client, assignmentId);
    return serializeFirstAssignment(row, items);
  }, 'learner_first_assignment_checkin');
}

// D-1298 (21): the mentor confirms a mentor check-in. Learner
// self-certification alone no longer completes it: the learner requests,
// the mentor confirms from their check-in list, and the record names the
// mentor who confirmed. The old learner-completes path is removed (the
// route now refuses with checkin_requires_mentor_confirmation).
async function confirmMentorCheckin(mentorId, assignmentId) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM learner_first_assignments WHERE id = $1 FOR UPDATE`,
      [assignmentId],
    );
    const assignment = rows[0];
    if (!assignment) throw notFound('First assignment support not found', 'assignment_not_found');
    if (assignment.mentor_id !== mentorId) {
      throw notFound('Mentor check-in not found', 'checkin_not_found');
    }
    if (!assignment.mentor_checkin_requested_at) {
      throw conflict('No mentor check-in has been requested', 'checkin_not_requested');
    }
    if (assignment.mentor_checkin_completed_at) {
      throw conflict('This mentor check-in is already done', 'checkin_completed');
    }
    const { rows: [row] } = await client.query(
      `UPDATE learner_first_assignments
          SET mentor_checkin_completed_at = NOW(), mentor_checkin_confirmed_by = $2, updated_at = NOW()
        WHERE id = $1 RETURNING *`,
      [assignmentId, mentorId],
    );
    const items = await loadFirstAssignmentItems(client, assignmentId);
    return serializeFirstAssignment(row, items);
  }, 'learner_first_assignment_checkin_confirm');
}

// D-1298 (21): the mentor's check-in surface — every requested, not yet
// confirmed check-in naming them as mentor, newest request first.
async function listMentorCheckins(mentorId) {
  const { rows } = await pool.query(
    `SELECT a.*, u.first_name AS learner_first_name, u.last_name AS learner_last_name,
            o.title AS opening_title
       FROM learner_first_assignments a
       JOIN users u ON u.id = a.learner_id
       JOIN career_applications ca ON ca.id = a.application_id
       JOIN career_openings o ON o.id = ca.opening_id
      WHERE a.mentor_id = $1
        AND a.mentor_checkin_requested_at IS NOT NULL
        AND a.mentor_checkin_completed_at IS NULL
      ORDER BY a.mentor_checkin_requested_at DESC`,
    [mentorId],
  );
  return rows.map((row) => ({
    ...serializeFirstAssignment(row, []),
    learnerDisplayName: [row.learner_first_name, row.learner_last_name].filter(Boolean).join(' ') || null,
    openingTitle: row.opening_title || null,
  }));
}

async function completeFirstAssignment(learnerId, assignmentId) {
  return withTransaction(pool, async (client) => {
    const assignment = await loadFirstAssignment(client, learnerId, assignmentId, { lock: true });
    if (!assignment) throw notFound('First assignment support not found', 'assignment_not_found');
    if (assignment.status !== 'active') throw conflict('This support is already completed', 'assignment_completed');
    const items = await loadFirstAssignmentItems(client, assignmentId);
    if (items.some((item) => !item.done)) {
      throw conflict('Finish every checklist item before completing first assignment support', 'items_incomplete');
    }
    const { rows: [row] } = await client.query(
      `UPDATE learner_first_assignments
          SET status = 'completed', completed_at = NOW(), updated_at = NOW()
        WHERE id = $1 RETURNING *`,
      [assignmentId],
    );
    return serializeFirstAssignment(row, items);
  }, 'learner_first_assignment_complete');
}

module.exports = {
  FINAL_STAGES,
  ACTIVE_STAGES,
  RESULT_LINK_TTL_DAYS,
  STARTER_ITEMS,
  buildVerifiedProgressSnapshot,
  serializeHandoff,
  serializeApplication,
  loadHandoff,
  loadApplicationForLearner,
  createApplicationHandoff,
  listHandoffs,
  retransferVerifiedProgress,
  buildEvidenceChecklist,
  serializeResultLink,
  linkIsLive,
  createResultLink,
  listResultLinks,
  revokeResultLink,
  getPublicApplicationResult,
  serializeFirstAssignment,
  loadFirstAssignment,
  createFirstAssignment,
  getFirstAssignment,
  addFirstAssignmentItem,
  setFirstAssignmentItemDone,
  deleteFirstAssignmentItem,
  requestMentorCheckin,
  confirmMentorCheckin,
  listMentorCheckins,
  completeFirstAssignment,
  pool,
};
