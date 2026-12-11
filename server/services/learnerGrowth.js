'use strict';

// Group 16 Slice 8g (831-835): Plan growth — growth goals (831),
// Pulse Score explanation (832), learning milestone dashboard (833),
// equipment goal tracker (834), business readiness plan (835).
//
// Verify-first: the Learn domain already has learner_goals (8a:
// kind program/category, no target count, no skill kind), guide
// completions (user_guide_completions), category badges
// (skill_badges, migration 284), decided assessments (8d), mentor
// sessions (8c), enrollments (learn_enrollments), portfolios /
// shares / links (8e), shortlist / reminders (8f), the Pulse Score
// XP ledger (pulse_score_events, migration 303), and a businesses
// table (migration 034). This service derives every progress
// number, milestone, and readiness check live from those stored
// facts on every read; nothing derived is stored.
//
// Fail-closed scope (see fail_closed_money_and_scope): every row
// this service reads or writes is learner-scoped (learner_id = the
// caller). An id that belongs to someone else (or does not exist)
// is the same 404 as a missing one. Nothing here moves money:
// equipment goals track learner-entered numbers only — no
// transfer, hold, or ledger entry, and no rail is consulted on any
// path. planned_needs is not reused: it is a life-domain table with
// job-posting side effects and no equipment category.

const pool = require('../db');
const path = require('./learnerPath');
const portfolio = require('./learnerPortfolio');

function lower(value) {
  return String(value || '').trim().toLowerCase();
}

function dateOnly(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

// ── Shared learner facts ─────────────────────────────────────────────

async function loadGrowthFacts(client, learnerId) {
  const [guides, completions, completionTimes, verifiedSkills, enrollments] = await Promise.all([
    path.loadPublishedGuides(client),
    path.loadCompletions(client, learnerId),
    path.loadCompletionDetails(client, learnerId),
    portfolio.buildVerifiedSkills(client, learnerId),
    client.query(
      `SELECT e.*, p.slug AS program_slug, p.category AS program_category
         FROM learn_enrollments e
         JOIN learn_programs p ON p.id = e.program_id
        WHERE e.user_id = $1
        ORDER BY e.enrolled_at DESC`,
      [learnerId],
    ).then((r) => r.rows),
  ]);
  const completionTimesSorted = [...completionTimes.values()]
    .map((v) => new Date(v))
    .filter((d) => !Number.isNaN(d.getTime()))
    .sort((a, b) => a - b);
  return {
    guides,
    completions,
    completionTimes,
    completionTimesSorted,
    verifiedSkills,
    verifiedNamesLower: new Set(verifiedSkills.map((s) => lower(s.skillName))),
    enrollments,
  };
}

// ── 831: Growth goals ─────────────────────────────────────────────────
// D-980: a growth goal is a measurable target over stored learner
// facts. Progress and the reached date derive live; no progress
// column is stored.

const GROWTH_GOAL_KINDS = Object.freeze(['complete_guides', 'earn_verified_skill', 'complete_program']);

function cleanGrowthGoal(body, { categories, programs }) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const kind = body.kind;
  if (typeof kind !== 'string' || !GROWTH_GOAL_KINDS.includes(kind)) return false;
  const out = { kind, category: null, skillName: null, programId: null, targetCount: null, targetDate: null };
  if (kind === 'complete_guides') {
    if (typeof body.category !== 'string' || !categories.includes(body.category)) return false;
    if (!Number.isInteger(body.target_count) || body.target_count < 1 || body.target_count > 100) return false;
    out.category = body.category;
    out.targetCount = body.target_count;
  } else if (kind === 'earn_verified_skill') {
    if (typeof body.skill_name !== 'string') return false;
    const skill = body.skill_name.trim();
    if (skill.length < 1 || skill.length > 200) return false;
    out.skillName = skill;
  } else if (kind === 'complete_program') {
    if (typeof body.program_id !== 'string' || !programs.some((p) => String(p.id) === body.program_id)) return false;
    out.programId = body.program_id;
  }
  if (body.target_date !== undefined && body.target_date !== null && body.target_date !== '') {
    const date = dateOnly(body.target_date);
    if (!date || date < todayIso()) return false;
    out.targetDate = date;
  }
  return out;
}

function goalProgress(row, facts) {
  if (row.kind === 'complete_guides') {
    const categoryGuides = facts.guides.filter((g) => g.category === row.category);
    const doneTimes = categoryGuides
      .filter((g) => facts.completions.has(g.id))
      .map((g) => new Date(facts.completionTimes.get(g.id)))
      .filter((d) => !Number.isNaN(d.getTime()))
      .sort((a, b) => a - b);
    const target = Number(row.target_count);
    const reached = doneTimes.length >= target;
    return {
      target,
      current: doneTimes.length,
      reached,
      reachedAt: reached ? doneTimes[target - 1].toISOString() : null,
    };
  }
  if (row.kind === 'earn_verified_skill') {
    const skill = facts.verifiedSkills.find((s) => s.verified && lower(s.skillName) === lower(row.skill_name));
    return {
      target: 1,
      current: skill ? 1 : 0,
      reached: Boolean(skill),
      reachedAt: skill ? skill.decidedAt : null,
    };
  }
  // complete_program: progress is completed guides in the program's
  // category over the category total; reached when the enrollment
  // reads completed, or when every guide in the category is done.
  // The category comes from the enrollment when one exists, else
  // from the program row joined onto the goal.
  const enrollment = facts.enrollments.find((e) => String(e.program_id) === String(row.program_id));
  const category = enrollment ? enrollment.program_category : (row.program_category || null);
  const categoryGuides = category ? facts.guides.filter((g) => g.category === category) : [];
  const doneTimes = categoryGuides
    .filter((g) => facts.completions.has(g.id))
    .map((g) => new Date(facts.completionTimes.get(g.id)))
    .filter((d) => !Number.isNaN(d.getTime()))
    .sort((a, b) => a - b);
  const target = categoryGuides.length;
  const enrolledComplete = enrollment && enrollment.status === 'completed';
  const reached = Boolean(target > 0 && (enrolledComplete || doneTimes.length >= target));
  return {
    target,
    current: doneTimes.length,
    reached,
    reachedAt: reached
      ? (enrollment && enrollment.completed_at
        ? new Date(enrollment.completed_at).toISOString()
        : doneTimes[doneTimes.length - 1].toISOString())
      : null,
  };
}

function serializeGrowthGoal(row, facts) {
  const progress = goalProgress(row, facts);
  return {
    id: String(row.id),
    kind: row.kind,
    category: row.category || null,
    skillName: row.skill_name || null,
    programId: row.program_id ? String(row.program_id) : null,
    programSlug: row.program_slug || null,
    programCategory: row.program_category || null,
    targetCount: row.target_count == null ? null : Number(row.target_count),
    target: progress.target,
    current: progress.current,
    reached: progress.reached,
    reachedAt: progress.reachedAt,
    targetDate: dateOnly(row.target_date),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadGrowthGoals(client, learnerId) {
  const { rows } = await client.query(
    `SELECT g.*, p.slug AS program_slug, p.category AS program_category
       FROM learner_growth_goals g
       LEFT JOIN learn_programs p ON p.id = g.program_id
      WHERE g.learner_id = $1 AND g.status = 'active'
      ORDER BY g.created_at ASC`,
    [learnerId],
  );
  const facts = await loadGrowthFacts(client, learnerId);
  return rows.map((row) => serializeGrowthGoal(row, facts));
}

// G16-B15(iii): the learner data download must include archived
// growth goals too; the active-only loader above would drop them.
async function loadArchivedGrowthGoals(client, learnerId) {
  const { rows } = await client.query(
    `SELECT g.*, p.slug AS program_slug, p.category AS program_category
       FROM learner_growth_goals g
       LEFT JOIN learn_programs p ON p.id = g.program_id
      WHERE g.learner_id = $1 AND g.status = 'archived'
      ORDER BY g.created_at ASC`,
    [learnerId],
  );
  const facts = await loadGrowthFacts(client, learnerId);
  return rows.map((row) => serializeGrowthGoal(row, facts));
}

// ── 832: Pulse Score explanation ──────────────────────────────────────
// D-981: the life Pulse Score is round(income / obligations * 100),
// capped at 100, null when no data (lifePulseController.js), and it
// never reads pulse_score_events — verified firsthand, so learning
// XP does not move that number. The endpoint returns the formula,
// the component names, the learner's XP ledger, and the live
// endpoint where the number itself lives; it never recomputes the
// life score. XP awards per difficulty are the learnController.js
// XP_BY_DIFFICULTY table (Easy 10, Medium 25, Hard 50).

const XP_BY_DIFFICULTY = Object.freeze({ Easy: 10, Medium: 25, Hard: 50 });
const PULSE_COMPONENTS = Object.freeze(['coverage', 'buffer', 'reliability', 'obligations']);

async function loadPulseExplanation(client, learnerId) {
  // G16-B10: the totals are uncapped SUM/COUNT over every XP event,
  // the same derivation the milestone dashboard uses — the 100-row
  // list below is display-only, so a learner with more than 100
  // events can never see two different totals.
  const { rows: totalRows } = await client.query(
    `SELECT event_type,
            COUNT(*) AS type_count,
            COALESCE(SUM(xp_awarded), 0) AS type_total
       FROM pulse_score_events
      WHERE user_id = $1
      GROUP BY event_type`,
    [learnerId],
  );
  let totalXp = 0;
  let eventCount = 0;
  const byType = {};
  for (const row of totalRows) {
    totalXp += Number(row.type_total || 0);
    eventCount += Number(row.type_count || 0);
    byType[row.event_type] = Number(row.type_count || 0);
  }
  const { rows } = await client.query(
    `SELECT event_type, source, source_id, xp_awarded, metadata, created_at
       FROM pulse_score_events
      WHERE user_id = $1
      ORDER BY created_at DESC
      LIMIT 100`,
    [learnerId],
  );
  return {
    formula: {
      kind: 'income_over_obligations',
      cap: 100,
      noData: 'null',
    },
    components: [...PULSE_COMPONENTS],
    learningAffectsScore: false,
    lifePulseEndpoint: '/api/life/pulse',
    xpByDifficulty: { ...XP_BY_DIFFICULTY },
    xp: {
      total: totalXp,
      eventCount,
      byType,
      events: rows.map((row) => ({
        eventType: row.event_type,
        source: row.source,
        sourceId: String(row.source_id),
        xpAwarded: Number(row.xp_awarded),
        difficulty: row.metadata && typeof row.metadata === 'object' ? (row.metadata.difficulty || null) : null,
        createdAt: row.created_at,
      })),
    },
  };
}

// ── 833: Learning milestone dashboard ─────────────────────────────────
// D-982: milestones derive live from stored facts; no milestone
// table. A count milestone's achieved date is the Nth event's
// timestamp, so the date is a stored fact, never invented.

const MILESTONE_DEFS = Object.freeze([
  { key: 'first_guide', source: 'completionTimes', target: 1 },
  { key: 'guides_5', source: 'completionTimes', target: 5 },
  { key: 'guides_10', source: 'completionTimes', target: 10 },
  { key: 'guides_25', source: 'completionTimes', target: 25 },
  { key: 'first_badge', source: 'badgeTimes', target: 1 },
  { key: 'badges_3', source: 'badgeTimes', target: 3 },
  { key: 'first_verified_skill', source: 'verifiedTimes', target: 1 },
  { key: 'verified_skills_3', source: 'verifiedTimes', target: 3 },
  { key: 'first_assessment', source: 'assessmentTimes', target: 1 },
  { key: 'first_session', source: 'sessionTimes', target: 1 },
  { key: 'sessions_5', source: 'sessionTimes', target: 5 },
  { key: 'first_program', source: 'programTimes', target: 1 },
  { key: 'first_work_sample', source: 'sampleTimes', target: 1 },
  { key: 'portfolio_published', source: 'portfolioPublishedAt', target: 1 },
  { key: 'first_share', source: 'shareTimes', target: 1 },
  { key: 'first_link', source: 'linkTimes', target: 1 },
  { key: 'first_shortlist', source: 'shortlistTimes', target: 1 },
  { key: 'first_reminder_done', source: 'reminderDoneTimes', target: 1 },
]);

function sortedDates(rows, column) {
  return rows
    .map((r) => new Date(r[column]))
    .filter((d) => !Number.isNaN(d.getTime()))
    .sort((a, b) => a - b);
}

async function loadMilestoneFacts(client, learnerId) {
  const [
    completionRows,
    badgeRows,
    verifiedSkills,
    assessmentRows,
    sessionRows,
    programRows,
    sampleRows,
    portfolioRows,
    shareRows,
    linkRows,
    shortlistRows,
    reminderRows,
    xpRows,
  ] = await Promise.all([
    client.query(
      `SELECT completed_at FROM user_guide_completions WHERE user_id = $1 ORDER BY completed_at ASC`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      `SELECT awarded_at FROM skill_badges WHERE user_id = $1 ORDER BY awarded_at ASC`,
      [learnerId],
    ).then((r) => r.rows),
    portfolio.buildVerifiedSkills(client, learnerId),
    client.query(
      `SELECT decided_at FROM learner_skill_assessments
        WHERE learner_id = $1 AND status IN ('decided', 'appealed') AND decided_at IS NOT NULL
        ORDER BY decided_at ASC`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      `SELECT completed_at FROM learner_mentor_sessions
        WHERE learner_id = $1 AND status = 'completed' ORDER BY completed_at ASC`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      `SELECT completed_at FROM learn_enrollments
        WHERE user_id = $1 AND status = 'completed' ORDER BY completed_at ASC`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      `SELECT created_at FROM learner_work_samples WHERE learner_id = $1 ORDER BY created_at ASC`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      `SELECT status, published_at, updated_at FROM learner_portfolios WHERE learner_id = $1`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      `SELECT s.created_at FROM learner_portfolio_shares s
         JOIN learner_portfolios p ON p.id = s.portfolio_id
        WHERE p.learner_id = $1 ORDER BY s.created_at ASC`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      `SELECT l.created_at FROM learner_portfolio_links l
         JOIN learner_portfolios p ON p.id = l.portfolio_id
        WHERE p.learner_id = $1 ORDER BY l.created_at ASC`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      `SELECT created_at FROM learner_opportunity_shortlist WHERE learner_id = $1 ORDER BY created_at ASC`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      // A reminder's updated_at is the close time: the only update a
      // reminder ever takes is done/dismiss, so it is the done time.
      `SELECT updated_at FROM learner_opportunity_reminders
        WHERE learner_id = $1 AND status = 'done' ORDER BY updated_at ASC`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      `SELECT COALESCE(SUM(xp_awarded), 0) AS total FROM pulse_score_events WHERE user_id = $1`,
      [learnerId],
    ).then((r) => r.rows),
  ]);
  const verifiedTimes = verifiedSkills
    .filter((s) => s.verified)
    .map((s) => new Date(s.decidedAt))
    .filter((d) => !Number.isNaN(d.getTime()))
    .sort((a, b) => a - b);
  const portfolioRow = portfolioRows[0] || null;
  return {
    completionTimes: sortedDates(completionRows, 'completed_at'),
    badgeTimes: sortedDates(badgeRows, 'awarded_at'),
    verifiedTimes,
    assessmentTimes: sortedDates(assessmentRows, 'decided_at'),
    sessionTimes: sortedDates(sessionRows, 'completed_at'),
    programTimes: sortedDates(programRows, 'completed_at'),
    sampleTimes: sortedDates(sampleRows, 'created_at'),
    // G16-B11: the milestone uses the stored first-publish time; the
    // updated_at fallback covers only rows the backfill could not
    // reach (there should be none after the migration).
    portfolioPublishedAt: portfolioRow && portfolioRow.status === 'published'
      ? new Date(portfolioRow.published_at || portfolioRow.updated_at)
      : null,
    shareTimes: sortedDates(shareRows, 'created_at'),
    linkTimes: sortedDates(linkRows, 'created_at'),
    shortlistTimes: sortedDates(shortlistRows, 'created_at'),
    reminderDoneTimes: sortedDates(reminderRows, 'updated_at'),
    totalXp: Number(xpRows[0]?.total || 0),
  };
}

function buildMilestones(facts) {
  return MILESTONE_DEFS.map((def) => {
    const source = def.source === 'portfolioPublishedAt'
      ? (facts.portfolioPublishedAt ? [facts.portfolioPublishedAt] : [])
      : facts[def.source];
    const current = source.length;
    const achieved = current >= def.target;
    return {
      key: def.key,
      target: def.target,
      current,
      achieved,
      achievedAt: achieved ? source[def.target - 1].toISOString() : null,
    };
  });
}

async function listMilestones(client, learnerId) {
  const facts = await loadMilestoneFacts(client, learnerId);
  return {
    milestones: buildMilestones(facts),
    summary: {
      completedGuides: facts.completionTimes.length,
      verifiedSkills: facts.verifiedTimes.length,
      badges: facts.badgeTimes.length,
      completedSessions: facts.sessionTimes.length,
      totalXp: facts.totalXp,
    },
  };
}

// ── 834: Equipment goal tracker ───────────────────────────────────────
// D-983: a learner-entered target cost and an amount set aside, both
// plain numbers. Funded reads live (saved >= cost); progress caps
// at 100 for display. No money moves anywhere.

const MAX_MONEY = 1000000;

function cleanMoney(value) {
  if (typeof value === 'string' && value.trim() !== '') value = Number(value.trim());
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  return Math.round(value * 100) / 100;
}

function cleanEquipmentGoal(body, { partial = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const out = {};
  if (body.title !== undefined || !partial) {
    if (typeof body.title !== 'string') return false;
    const title = body.title.trim();
    if (title.length < 1 || title.length > 200) return false;
    out.title = title;
  }
  if (body.note !== undefined) {
    if (body.note === null || body.note === '') out.note = null;
    else if (typeof body.note !== 'string') return false;
    else {
      const note = body.note.trim();
      if (note.length < 1 || note.length > 500) return false;
      out.note = note;
    }
  }
  if (body.estimated_cost !== undefined || !partial) {
    const cost = cleanMoney(body.estimated_cost);
    if (cost === false || cost <= 0 || cost > MAX_MONEY) return false;
    out.estimatedCost = cost;
  }
  if (body.saved_amount !== undefined) {
    const saved = cleanMoney(body.saved_amount);
    if (saved === false || saved < 0 || saved > MAX_MONEY) return false;
    out.savedAmount = saved;
  }
  if (body.target_date !== undefined) {
    if (body.target_date === null || body.target_date === '') out.targetDate = null;
    else {
      const date = dateOnly(body.target_date);
      if (!date || date < todayIso()) return false;
      out.targetDate = date;
    }
  }
  return out;
}

function serializeEquipmentGoal(row) {
  const cost = Number(row.estimated_cost);
  const saved = Number(row.saved_amount);
  return {
    id: String(row.id),
    title: row.title,
    note: row.note || null,
    estimatedCost: cost,
    savedAmount: saved,
    progressPct: Math.min(100, Math.round((saved / cost) * 100)),
    funded: saved >= cost,
    targetDate: dateOnly(row.target_date),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ── 835: Business readiness plan ──────────────────────────────────────
// D-984: derived checks (live) plus the learner's own manual steps.
// Ready means every derived check is met and every manual step is
// done; with no manual steps, the derived checks alone decide.

const DERIVED_CHECK_DEFS = Object.freeze([
  { key: 'verified_skill', threshold: 1 },
  { key: 'guides_completed', threshold: 5 },
  { key: 'mentor_session', threshold: 1 },
  { key: 'portfolio_published', threshold: 1 },
  { key: 'opportunity_shortlisted', threshold: 1 },
  { key: 'business_created', threshold: 1 },
]);

async function loadDerivedChecks(client, learnerId) {
  const [facts, portfolioRows, shortlistRows, businessRows] = await Promise.all([
    loadGrowthFacts(client, learnerId),
    client.query(
      `SELECT status FROM learner_portfolios WHERE learner_id = $1`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      `SELECT COUNT(*) AS n FROM learner_opportunity_shortlist WHERE learner_id = $1`,
      [learnerId],
    ).then((r) => r.rows),
    client.query(
      `SELECT COUNT(*) AS n FROM businesses WHERE user_id = $1 AND is_active = TRUE`,
      [learnerId],
    ).then((r) => r.rows),
  ]);
  const sessionRows = await client.query(
    `SELECT COUNT(*) AS n FROM learner_mentor_sessions WHERE learner_id = $1 AND status = 'completed'`,
    [learnerId],
  ).then((r) => r.rows);
  const currents = {
    verified_skill: facts.verifiedSkills.filter((s) => s.verified).length,
    guides_completed: facts.completionTimesSorted.length,
    mentor_session: Number(sessionRows[0]?.n || 0),
    portfolio_published: portfolioRows.some((p) => p.status === 'published') ? 1 : 0,
    opportunity_shortlisted: Number(shortlistRows[0]?.n || 0),
    business_created: Number(businessRows[0]?.n || 0),
  };
  return DERIVED_CHECK_DEFS.map((def) => ({
    key: def.key,
    threshold: def.threshold,
    current: currents[def.key],
    met: currents[def.key] >= def.threshold,
  }));
}

function cleanBusinessPlan(body, { partial = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const out = {};
  if (body.business_name !== undefined || !partial) {
    if (body.business_name === null || body.business_name === '') out.businessName = null;
    else if (typeof body.business_name !== 'string') return false;
    else {
      const name = body.business_name.trim();
      if (name.length < 1 || name.length > 200) return false;
      out.businessName = name;
    }
  }
  if (body.target_date !== undefined) {
    if (body.target_date === null || body.target_date === '') out.targetDate = null;
    else {
      const date = dateOnly(body.target_date);
      if (!date || date < todayIso()) return false;
      out.targetDate = date;
    }
  }
  return out;
}

function cleanBusinessPlanStep(body, { partial = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const out = {};
  if (body.label !== undefined || !partial) {
    if (typeof body.label !== 'string') return false;
    const label = body.label.trim();
    if (label.length < 1 || label.length > 200) return false;
    out.label = label;
  }
  if (body.done !== undefined) {
    if (typeof body.done !== 'boolean') return false;
    out.done = body.done;
  }
  if (body.position !== undefined) {
    if (!Number.isInteger(body.position) || body.position < 0) return false;
    out.position = body.position;
  }
  return out;
}

async function loadBusinessPlan(client, learnerId) {
  const [planRows, derivedChecks] = await Promise.all([
    client.query(
      `SELECT * FROM learner_business_plans WHERE learner_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`,
      [learnerId],
    ).then((r) => r.rows),
    loadDerivedChecks(client, learnerId),
  ]);
  const planRow = planRows[0] || null;
  const stepRows = planRow
    ? await client.query(
      `SELECT * FROM learner_business_plan_steps WHERE plan_id = $1 ORDER BY position ASC, created_at ASC`,
      [planRow.id],
    ).then((r) => r.rows)
    : [];
  const steps = stepRows.map((row) => ({
    id: String(row.id),
    label: row.label,
    done: row.done === true,
    position: Number(row.position),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
  const derivedMet = derivedChecks.every((c) => c.met);
  const stepsDone = steps.every((s) => s.done);
  return {
    plan: planRow ? {
      id: String(planRow.id),
      businessName: planRow.business_name || null,
      targetDate: dateOnly(planRow.target_date),
      status: planRow.status,
      createdAt: planRow.created_at,
      updatedAt: planRow.updated_at,
    } : null,
    derivedChecks,
    steps,
    ready: Boolean(planRow) && derivedMet && stepsDone,
    derivedMet,
    stepsDone,
  };
}

// G16-B15(iii): the learner data download must include archived
// business plans too, with their steps; the active-only loader
// above would drop them.
async function loadArchivedBusinessPlans(client, learnerId) {
  const { rows: planRows } = await client.query(
    `SELECT * FROM learner_business_plans WHERE learner_id = $1 AND status = 'archived' ORDER BY created_at DESC`,
    [learnerId],
  );
  const out = [];
  for (const planRow of planRows) {
    const { rows: stepRows } = await client.query(
      `SELECT * FROM learner_business_plan_steps WHERE plan_id = $1 ORDER BY position ASC, created_at ASC`,
      [planRow.id],
    );
    out.push({
      id: String(planRow.id),
      businessName: planRow.business_name || null,
      targetDate: dateOnly(planRow.target_date),
      status: planRow.status,
      createdAt: planRow.created_at,
      updatedAt: planRow.updated_at,
      steps: stepRows.map((row) => ({
        id: String(row.id),
        label: row.label,
        done: row.done === true,
        position: Number(row.position),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    });
  }
  return out;
}

module.exports = {
  GROWTH_GOAL_KINDS,
  XP_BY_DIFFICULTY,
  PULSE_COMPONENTS,
  MILESTONE_DEFS,
  DERIVED_CHECK_DEFS,
  loadGrowthFacts,
  cleanGrowthGoal,
  serializeGrowthGoal,
  loadGrowthGoals,
  loadArchivedGrowthGoals,
  loadPulseExplanation,
  loadMilestoneFacts,
  buildMilestones,
  listMilestones,
  cleanMoney,
  cleanEquipmentGoal,
  serializeEquipmentGoal,
  loadDerivedChecks,
  cleanBusinessPlan,
  cleanBusinessPlanStep,
  loadBusinessPlan,
  loadArchivedBusinessPlans,
  dateOnly,
  pool,
};
