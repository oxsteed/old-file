'use strict';

/**
 * Group 17 slice 10 (Track operations, 896-900; D-1074..D-1078).
 *
 * Reviewer-facing operations reports over the progressive-access queues.
 * Every report is a read-only view over existing data; nothing here
 * changes a request status or a grant state, and nothing writes except
 * the quality-sampling run and its reviews (D-1078), which record on the
 * sample rows only and never mutate the original decision.
 *
 *   896 Queue age report: how long cases have waited in the scoped
 *       queue, age buckets, oldest first, per capability and per queue.
 *   897 Decision volume report: decision counts over time from the
 *       immutable history, by capability, outcome, and reviewer.
 *   898 Pending information summary: cases waiting on applicant
 *       information, with due dates and overdue flags, grouped by case
 *       and by template question.
 *   899 Provisioning delay report: grants approved but not yet
 *       provisioned, with delay since approval, owning team, and
 *       exception state.
 *   900 Decision quality sampling: a sampled subset of decisions for
 *       quality review, with a review workflow that records the sampling
 *       outcome without mutating the original decision.
 *
 * Scope: every read is bound to what the reviewer may decide. A
 * super_admin sees all capabilities and provisioning kinds; an admin
 * sees only their reviewable capabilities (resolver.canReview on the
 * live reviewer, as in policyManagement.js) and the provisioning kinds
 * in their scope (triage.visibleProvisioningKinds). A reviewer with no
 * scope at all reads a 403, never another reviewer's scope.
 */

const crypto = require('crypto');
const pool = require('../../db');
const registry = require('./policyRegistry');
const resolver = require('./resolver');
const access = require('./accessService');
const { loadReviewer } = require('./reviewService');
const triage = require('./triage');

const { err } = access._internal;

// D-1074: the age buckets are the triage escalation thresholds (D-1032):
// under a day, 1 to 7 days, 7 to 30 days, 30 days or more.
const AGE_BUCKETS = Object.freeze([
  { key: 'under_1_day', maxDays: 1 },
  { key: '1_to_7_days', maxDays: 7 },
  { key: '7_to_30_days', maxDays: 30 },
  { key: 'over_30_days', maxDays: null },
]);
const OPEN_REQUEST_STATUSES = Object.freeze(['submitted', 'in_review']);
const VOLUME_DAYS = Object.freeze([7, 30, 90]);
const SAMPLE_PER_CAPABILITY = 5;
const SAMPLE_MAX_DAYS = 90;

function reviewableCapabilities(reviewer) {
  return registry.listCapabilities()
    .filter((c) => resolver.canReview(reviewer, { applicant_id: '__none__', capability: c.key }).allowed)
    .map((c) => c.key);
}

/** The caller's live scope; 403 when they may review nothing at all. */
async function scopedReviewer(user) {
  const reviewer = await loadReviewer(user);
  const caps = reviewableCapabilities(reviewer);
  const kinds = triage.visibleProvisioningKinds(reviewer);
  if (!caps.length && !kinds.length) throw err(403, 'decision_not_permitted', 'You cannot review access applications.');
  return { reviewer, caps: new Set(caps), kinds: new Set(kinds), isSuper: reviewer.isSuper };
}

function displayName(u) {
  if (!u) return null;
  const name = [u.first_name, u.last_name].filter(Boolean).join(' ').trim();
  return name || u.email || null;
}

// G17-B15: the AGE_BUCKETS boundaries (D-1074) in SQL, so report
// totals and buckets aggregate over the full scoped set. The LIMIT
// applies only to the oldest/cases sample lists, which the payload
// labels as capped (listLimit plus a truncated flag per list).
function bucketSql(tsExpr) {
  return `CASE WHEN ${tsExpr} > NOW() - INTERVAL '1 day' THEN 'under_1_day'
               WHEN ${tsExpr} > NOW() - INTERVAL '7 days' THEN '1_to_7_days'
               WHEN ${tsExpr} > NOW() - INTERVAL '30 days' THEN '7_to_30_days'
               ELSE 'over_30_days' END`;
}

function emptyBuckets() {
  const out = {};
  for (const b of AGE_BUCKETS) out[b.key] = 0;
  return out;
}

function parseLimit(raw, fallback = 50) {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, 100);
}

function parseDays(raw, fallback = 30) {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || !VOLUME_DAYS.includes(n)) return fallback;
  return n;
}

// ── 896 Queue age report ───────────────────────────────────────────────

async function queueAgeReport(user, { limit = 50 } = {}) {
  const scoped = await scopedReviewer(user);
  const lim = parseLimit(limit);
  const caps = [...scoped.caps];
  const kinds = [...scoped.kinds];

  // G17-B15: totals, buckets and byCapability/byKind come from SQL
  // aggregates over the full scoped set (same capability/kind and
  // status predicates as the lists below). Only the oldest and
  // waiting lists are LIMITed samples, labelled capped in the payload.
  const accessAgg = caps.length ? (await pool.query(
    `SELECT capability, status, ${bucketSql('COALESCE(submitted_at, created_at)')} AS bucket,
            COUNT(*)::int AS n
       FROM access_requests
      WHERE capability = ANY($1::text[])
        AND status IN ('submitted', 'in_review', 'needs_information')
      GROUP BY capability, status, bucket`,
    [caps],
  )).rows : [];
  const accessOldestPerCap = caps.length ? (await pool.query(
    `SELECT DISTINCT ON (capability) capability, id, submitted_at,
            EXTRACT(EPOCH FROM (NOW() - COALESCE(submitted_at, created_at)))::int AS age_seconds
       FROM access_requests
      WHERE capability = ANY($1::text[])
        AND status IN ('submitted', 'in_review', 'needs_information')
      ORDER BY capability, COALESCE(submitted_at, created_at) ASC, id ASC`,
    [caps],
  )).rows : [];
  const accessList = async (statuses) => (caps.length ? (await pool.query(
    `SELECT r.id, r.capability, r.status, r.submitted_at, r.created_at,
            EXTRACT(EPOCH FROM (NOW() - COALESCE(r.submitted_at, r.created_at)))::int AS age_seconds,
            NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS applicant_name,
            NULLIF(TRIM(COALESCE(a.first_name,'') || ' ' || COALESCE(a.last_name,'')), '') AS assigned_reviewer_name
       FROM access_requests r
       JOIN users u ON u.id = r.applicant_id
       LEFT JOIN users a ON a.id = r.assigned_reviewer_id
      WHERE r.capability = ANY($1::text[])
        AND r.status = ANY($2::text[])
      ORDER BY COALESCE(r.submitted_at, r.created_at) ASC, r.id ASC
      LIMIT $3`,
    [caps, statuses, lim],
  )).rows : []);
  // D-1074: needs-information cases wait on the applicant, not the
  // reviewer. They are listed separately so the stale queue is reviewer
  // work waiting, and their age is still shown.
  const actionableRows = await accessList(['submitted', 'in_review']);
  const waitingRows = await accessList(['needs_information']);

  const provAgg = kinds.length ? (await pool.query(
    `SELECT kind, ${bucketSql('created_at')} AS bucket, COUNT(*)::int AS n
       FROM signup_provisioning_requests
      WHERE kind = ANY($1::text[]) AND status = 'pending'
      GROUP BY kind, bucket`,
    [kinds],
  )).rows : [];
  const provOldestPerKind = kinds.length ? (await pool.query(
    `SELECT DISTINCT ON (kind) kind, id, created_at,
            EXTRACT(EPOCH FROM (NOW() - created_at))::int AS age_seconds
       FROM signup_provisioning_requests
      WHERE kind = ANY($1::text[]) AND status = 'pending'
      ORDER BY kind, created_at ASC, id ASC`,
    [kinds],
  )).rows : [];
  const provRows = kinds.length ? (await pool.query(
    `SELECT r.id, r.kind, r.status, r.created_at,
            EXTRACT(EPOCH FROM (NOW() - r.created_at))::int AS age_seconds,
            NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS applicant_name
       FROM signup_provisioning_requests r
       JOIN users u ON u.id = r.user_id
      WHERE r.kind = ANY($1::text[]) AND r.status = 'pending'
      ORDER BY r.created_at ASC, r.id ASC
      LIMIT $2`,
    [kinds, lim],
  )).rows : [];

  const byCapability = {};
  for (const cap of caps) byCapability[cap] = { capability: cap, counts: emptyBuckets(), total: 0, oldest: null };
  const actionableCounts = emptyBuckets();
  const waitingCounts = emptyBuckets();
  let openTotal = 0;
  let actionableTotal = 0;
  let waitingTotal = 0;
  for (const r of accessAgg) {
    const b = byCapability[r.capability];
    if (b) { b.counts[r.bucket] += r.n; b.total += r.n; }
    openTotal += r.n;
    if (r.status === 'needs_information') { waitingCounts[r.bucket] += r.n; waitingTotal += r.n; }
    else { actionableCounts[r.bucket] += r.n; actionableTotal += r.n; }
  }
  for (const r of accessOldestPerCap) {
    const b = byCapability[r.capability];
    if (b) b.oldest = { id: String(r.id), ageSeconds: r.age_seconds, submittedAt: r.submitted_at };
  }
  const byKind = {};
  for (const kind of kinds) byKind[kind] = { kind, counts: emptyBuckets(), total: 0, oldest: null };
  const provCounts = emptyBuckets();
  let provTotal = 0;
  for (const r of provAgg) {
    const b = byKind[r.kind];
    if (b) { b.counts[r.bucket] += r.n; b.total += r.n; }
    provCounts[r.bucket] += r.n;
    provTotal += r.n;
  }
  for (const r of provOldestPerKind) {
    const b = byKind[r.kind];
    if (b) b.oldest = { id: String(r.id), ageSeconds: r.age_seconds, createdAt: r.created_at };
  }

  const accessView = (r) => ({
    id: String(r.id), capability: r.capability, status: r.status,
    ageSeconds: r.age_seconds, submittedAt: r.submitted_at,
    applicantName: r.applicant_name || null, assignedReviewerName: r.assigned_reviewer_name || null,
  });

  return {
    generatedAt: new Date().toISOString(),
    buckets: AGE_BUCKETS.map((b) => b.key),
    access: {
      totals: { open: openTotal, actionable: actionableTotal, waitingOnApplicant: waitingTotal },
      countsByBucket: actionableCounts,
      waitingOnApplicantCountsByBucket: waitingCounts,
      byCapability: Object.values(byCapability),
      oldest: actionableRows.map(accessView),
      waitingOnApplicant: waitingRows.map(accessView),
      listLimit: lim,
      oldestTruncated: actionableTotal > actionableRows.length,
      waitingTruncated: waitingTotal > waitingRows.length,
    },
    provisioning: {
      totals: { pending: provTotal },
      countsByBucket: provCounts,
      byKind: Object.values(byKind),
      oldest: provRows.map((r) => ({
        id: String(r.id), kind: r.kind, status: r.status,
        ageSeconds: r.age_seconds, createdAt: r.created_at,
        applicantName: r.applicant_name || null,
      })),
      listLimit: lim,
      oldestTruncated: provTotal > provRows.length,
    },
  };
}

// ── 897 Decision volume report ─────────────────────────────────────────

async function decisionVolumeReport(user, { days = 30 } = {}) {
  const scoped = await scopedReviewer(user);
  const windowDays = parseDays(days);
  const caps = [...scoped.caps];
  const kinds = [...scoped.kinds];
  // G17-B16: one window for query, buckets, and series. The window is
  // the last windowDays UTC calendar days including today: it starts at
  // UTC midnight windowDays-1 days ago and ends at tomorrow's UTC
  // midnight (exclusive). The old query used a rolling now-minus-days
  // instant while the series showed calendar days, and the day bucket
  // used the database session timezone, so totals, byDay, and the
  // series could each count a different set of decisions.
  const now = new Date();
  const todayStartUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const periodStart = new Date(todayStartUtc - (windowDays - 1) * 86400 * 1000);
  const periodEndExclusive = new Date(todayStartUtc + 86400 * 1000);

  // D-1075: counts come only from the immutable history tables, actions
  // approve/decline. A later reason correction is a separate action and
  // never moves the count.
  const accessRows = caps.length ? (await pool.query(
    `SELECT TO_CHAR(DATE_TRUNC('day', d.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
            r.capability AS capability, d.action AS action,
            d.actor_id AS actor_id,
            NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS actor_name,
            COUNT(*)::int AS n
       FROM access_request_decisions d
       JOIN access_requests r ON r.id = d.request_id
       LEFT JOIN users u ON u.id = d.actor_id
      WHERE r.capability = ANY($1::text[])
        AND d.action IN ('approve', 'decline')
        AND d.created_at >= $2 AND d.created_at < $3
      GROUP BY day, r.capability, d.action, d.actor_id, actor_name
      ORDER BY day ASC, r.capability, d.action`,
    [caps, periodStart.toISOString(), periodEndExclusive.toISOString()],
  )).rows : [];

  const provRows = kinds.length ? (await pool.query(
    `SELECT TO_CHAR(DATE_TRUNC('day', d.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
            r.kind AS capability, d.action AS action,
            d.actor_id AS actor_id,
            NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS actor_name,
            COUNT(*)::int AS n
       FROM signup_provisioning_decisions d
       JOIN signup_provisioning_requests r ON r.id = d.request_id
       LEFT JOIN users u ON u.id = d.actor_id
      WHERE r.kind = ANY($1::text[])
        AND d.action IN ('approve', 'decline')
        AND d.created_at >= $2 AND d.created_at < $3
      GROUP BY day, r.kind, d.action, d.actor_id, actor_name
      ORDER BY day ASC, r.kind, d.action`,
    [kinds, periodStart.toISOString(), periodEndExclusive.toISOString()],
  )).rows : [];

  const byDay = {};
  const byCapability = {};
  const byReviewer = {};
  let total = 0;
  let approved = 0;
  let declined = 0;
  const add = (row) => {
    const day = row.day instanceof Date ? row.day.toISOString().slice(0, 10) : String(row.day).slice(0, 10);
    const outcome = row.action === 'approve' ? 'approved' : 'declined';
    const d = (byDay[day] ||= { day, approved: 0, declined: 0, total: 0 });
    d[outcome] += row.n;
    d.total += row.n;
    const c = (byCapability[row.capability] ||= { capability: row.capability, approved: 0, declined: 0, total: 0 });
    c[outcome] += row.n;
    c.total += row.n;
    const key = row.actor_id || 'unknown';
    const rv = (byReviewer[key] ||= { reviewerId: row.actor_id ? String(row.actor_id) : null, reviewerName: row.actor_name || null, approved: 0, declined: 0, total: 0 });
    rv[outcome] += row.n;
    rv.total += row.n;
    total += row.n;
    if (outcome === 'approved') approved += row.n;
    else declined += row.n;
  };
  for (const r of accessRows) add(r);
  for (const r of provRows) add(r);

  // Fill days with no decisions so the series is continuous. The series
  // walks the same UTC calendar days the query window covers, from
  // periodStart through today, so the series sum equals the totals.
  const series = [];
  for (let i = 0; i < windowDays; i += 1) {
    const day = new Date(periodStart.getTime() + i * 86400 * 1000).toISOString().slice(0, 10);
    series.push(byDay[day] || { day, approved: 0, declined: 0, total: 0 });
  }

  return {
    generatedAt: new Date().toISOString(),
    periodDays: windowDays,
    periodStart: series[0].day,
    periodEnd: series[series.length - 1].day,
    totals: { total, approved, declined },
    byDay: series,
    byCapability: Object.values(byCapability).sort((a, b) => b.total - a.total),
    byReviewer: Object.values(byReviewer).sort((a, b) => b.total - a.total),
  };
}

// ── 898 Pending information summary ────────────────────────────────────

async function pendingInformationSummary(user, { limit = 50 } = {}) {
  const scoped = await scopedReviewer(user);
  const lim = parseLimit(limit);
  const caps = [...scoped.caps];
  if (!caps.length) {
    return {
      generatedAt: new Date().toISOString(), totals: { cases: 0, overdue: 0 },
      byTemplateQuestion: [], cases: [], listLimit: lim, casesTruncated: false,
    };
  }
  // G17-B15: totals and the by-template groups aggregate over the full
  // scoped set; only the cases list is a LIMITed sample, labelled capped.
  // D-1076/D-1046: overdue is derived live, never stored. D-1076: a case
  // with no round row (asked before rounds existed) groups under a null
  // templateKey, never dropped.
  const { rows: aggRows } = await pool.query(
    `SELECT info.template_key AS template_key,
            (ARRAY_AGG(info.question ORDER BY info.due_at ASC NULLS LAST, r.id ASC))[1] AS question,
            COUNT(*)::int AS cases,
            COUNT(*) FILTER (WHERE info.due_at IS NOT NULL AND info.due_at < NOW())::int AS overdue
       FROM access_requests r
       LEFT JOIN LATERAL (
         SELECT template_key, question, due_at
           FROM access_information_requests
          WHERE request_id = r.id AND status = 'open'
          ORDER BY round DESC LIMIT 1
       ) info ON TRUE
      WHERE r.capability = ANY($1::text[]) AND r.status = 'needs_information'
      GROUP BY info.template_key`,
    [caps],
  );
  const byTemplateQuestion = aggRows
    .map((r) => ({ templateKey: r.template_key || null, question: r.question || null, cases: r.cases, overdue: r.overdue }))
    .sort((a, b) => b.cases - a.cases);
  const totals = {
    cases: byTemplateQuestion.reduce((sum, g) => sum + g.cases, 0),
    overdue: byTemplateQuestion.reduce((sum, g) => sum + g.overdue, 0),
  };
  const { rows } = await pool.query(
    `SELECT r.id, r.capability, r.status, r.submitted_at,
            info.round AS round, info.template_key AS template_key,
            info.question AS question, info.asked_at AS asked_at,
            info.due_at AS due_at, info.reminder_count AS reminder_count,
            NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS applicant_name,
            NULLIF(TRIM(COALESCE(a.first_name,'') || ' ' || COALESCE(a.last_name,'')), '') AS assigned_reviewer_name
       FROM access_requests r
       JOIN users u ON u.id = r.applicant_id
       LEFT JOIN users a ON a.id = r.assigned_reviewer_id
       LEFT JOIN LATERAL (
         SELECT round, template_key, question, asked_at, due_at, reminder_count
           FROM access_information_requests
          WHERE request_id = r.id AND status = 'open'
          ORDER BY round DESC LIMIT 1
       ) info ON TRUE
      WHERE r.capability = ANY($1::text[]) AND r.status = 'needs_information'
      ORDER BY info.due_at ASC NULLS LAST, r.submitted_at ASC, r.id ASC
      LIMIT $2`,
    [caps, lim],
  );
  const now = Date.now();
  const cases = rows.map((r) => ({
    id: String(r.id), capability: r.capability, status: r.status,
    applicantName: r.applicant_name || null,
    assignedReviewerName: r.assigned_reviewer_name || null,
    submittedAt: r.submitted_at,
    round: r.round || null,
    templateKey: r.template_key || null,
    question: r.question || null,
    askedAt: r.asked_at || null,
    dueAt: r.due_at || null,
    overdue: Boolean(r.due_at && new Date(r.due_at).getTime() < now),
    reminderCount: r.reminder_count || 0,
  }));
  return {
    generatedAt: new Date().toISOString(),
    totals,
    byTemplateQuestion,
    cases,
    listLimit: lim,
    casesTruncated: totals.cases > cases.length,
  };
}

// ── 899 Provisioning delay report ──────────────────────────────────────

async function provisioningDelayReport(user, { limit = 50 } = {}) {
  const scoped = await scopedReviewer(user);
  const lim = parseLimit(limit);
  const kinds = [...scoped.kinds];
  if (!kinds.length) {
    return {
      generatedAt: new Date().toISOString(),
      totals: { delayed: 0, stalled: 0, failed: 0 },
      cases: [], listLimit: lim, casesTruncated: false,
    };
  }
  // G17-B15: totals aggregate over the full scoped set; only the cases
  // list is a LIMITed sample, labelled capped. D-1077/D-1063: stalled is
  // pending issuance more than 7 days since handoff; failed is a failed
  // issuance still on the list until the team reports issued.
  const { rows: aggRows } = await pool.query(
    `SELECT COUNT(*)::int AS delayed,
            COUNT(*) FILTER (WHERE issuance_status = 'pending'
                               AND handoff_at IS NOT NULL
                               AND handoff_at < NOW() - INTERVAL '7 days')::int AS stalled,
            COUNT(*) FILTER (WHERE issuance_status = 'failed')::int AS failed
       FROM signup_provisioning_requests
      WHERE kind = ANY($1::text[])
        AND status = 'approved'
        AND issuance_status <> 'issued'`,
    [kinds],
  );
  const totals = {
    delayed: aggRows[0].delayed, stalled: aggRows[0].stalled, failed: aggRows[0].failed,
  };
  const { rows } = await pool.query(
    `SELECT r.id, r.kind, r.status, r.issuance_status, r.owning_team,
            r.decided_at, r.handoff_at, r.issued_at,
            EXTRACT(EPOCH FROM (NOW() - r.decided_at))::int AS delay_seconds,
            COALESCE(ex.open_exceptions, 0)::int AS open_exceptions
       FROM signup_provisioning_requests r
       LEFT JOIN LATERAL (
         SELECT COUNT(*) AS open_exceptions
           FROM provisioning_exceptions
          WHERE request_id = r.id AND status = 'open'
       ) ex ON TRUE
      WHERE r.kind = ANY($1::text[])
        AND r.status = 'approved'
        AND r.issuance_status <> 'issued'
      ORDER BY r.decided_at ASC NULLS LAST, r.id ASC
      LIMIT $2`,
    [kinds, lim],
  );
  const now = Date.now();
  const cases = rows.map((r) => ({
    id: String(r.id), kind: r.kind, status: r.status,
    issuanceStatus: r.issuance_status, owningTeam: r.owning_team || null,
    decidedAt: r.decided_at, handoffAt: r.handoff_at || null,
    delaySeconds: r.delay_seconds,
    openExceptions: r.open_exceptions,
    stalled: r.issuance_status === 'pending' && r.handoff_at
      ? (now - new Date(r.handoff_at).getTime()) > 7 * 86400 * 1000
      : false,
  }));
  return {
    generatedAt: new Date().toISOString(),
    totals,
    cases,
    listLimit: lim,
    casesTruncated: totals.delayed > cases.length,
  };
}

// ── 900 Decision quality sampling ──────────────────────────────────────

function parseSampleDays(raw, fallback = 30) {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, SAMPLE_MAX_DAYS);
}

async function createQualitySample(user, { periodDays = 30, perCapability = SAMPLE_PER_CAPABILITY } = {}) {
  const scoped = await scopedReviewer(user);
  const days = parseSampleDays(periodDays);
  const per = Math.max(1, Math.min(20, Number.parseInt(perCapability, 10) || SAMPLE_PER_CAPABILITY));
  const periodEnd = new Date();
  const periodStart = new Date(Date.now() - days * 86400 * 1000);
  const runId = crypto.randomUUID();
  const caps = [...scoped.caps];
  const kinds = [...scoped.kinds];

  const drawn = [];
  // D-1078: the draw is uniformly random per capability/kind, and the
  // sampled ids are stored, so re-reading the run returns the same sample.
  for (const cap of caps) {
    const { rows } = await pool.query(
      `SELECT d.id AS decision_id, d.request_id AS request_id
         FROM access_request_decisions d
         JOIN access_requests r ON r.id = d.request_id
        WHERE r.capability = $1 AND d.action IN ('approve', 'decline')
          AND d.created_at >= $2 AND d.created_at <= $3
        ORDER BY RANDOM() LIMIT $4`,
      [cap, periodStart.toISOString(), periodEnd.toISOString(), per],
    );
    for (const r of rows) drawn.push({ source: 'access', decisionId: r.decision_id, requestId: String(r.request_id), capability: cap });
  }
  for (const kind of kinds) {
    const { rows } = await pool.query(
      `SELECT d.id AS decision_id, d.request_id AS request_id
         FROM signup_provisioning_decisions d
         JOIN signup_provisioning_requests r ON r.id = d.request_id
        WHERE r.kind = $1 AND d.action IN ('approve', 'decline')
          AND d.created_at >= $2 AND d.created_at <= $3
        ORDER BY RANDOM() LIMIT $4`,
      [kind, periodStart.toISOString(), periodEnd.toISOString(), per],
    );
    for (const r of rows) drawn.push({ source: 'provisioning', decisionId: r.decision_id, requestId: String(r.request_id), capability: kind });
  }

  if (drawn.length) {
    const values = [];
    const params = [];
    drawn.forEach((d, i) => {
      const base = i * 8;
      values.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8})`);
      params.push(runId, d.source, d.decisionId, d.requestId, d.capability, periodStart.toISOString().slice(0, 10), periodEnd.toISOString().slice(0, 10), user.id);
    });
    await pool.query(
      `INSERT INTO access_decision_quality_samples
         (run_id, source, decision_id, request_id, capability, period_start, period_end, sampled_by)
       VALUES ${values.join(', ')}`,
      params,
    );
  }
  return {
    runId, periodDays: days, periodStart: periodStart.toISOString(), periodEnd: periodEnd.toISOString(),
    sampledBy: String(user.id), sampled: drawn.length,
    byCapability: caps.concat(kinds).map((c) => ({
      capability: c,
      sampled: drawn.filter((d) => d.capability === c).length,
    })),
  };
}

async function listQualitySamples(user, { runId = null, limit = 50 } = {}) {
  const scoped = await scopedReviewer(user);
  const lim = parseLimit(limit);
  const caps = [...scoped.caps, ...scoped.kinds];
  const params = [caps, lim];
  let where = 's.capability = ANY($1::text[])';
  if (runId) {
    if (!/^[0-9a-f-]{36}$/i.test(String(runId))) throw err(404, 'unknown_sample_run', 'Unknown sample run.');
    where += ' AND s.run_id = $3';
    params.push(String(runId));
  }
  const { rows } = await pool.query(
    `SELECT s.id, s.run_id, s.source, s.decision_id, s.request_id, s.capability,
            s.period_start, s.period_end, s.sampled_by, s.sampled_at,
            s.review_outcome, s.review_note, s.reviewed_by, s.reviewed_at,
            COALESCE(d.action, pd.action) AS decision_action,
            COALESCE(d.created_at, pd.created_at) AS decided_at,
            NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS decided_by_name
       FROM access_decision_quality_samples s
       LEFT JOIN access_request_decisions d ON s.source = 'access' AND d.id = s.decision_id
       LEFT JOIN signup_provisioning_decisions pd ON s.source = 'provisioning' AND pd.id = s.decision_id
       LEFT JOIN users u ON u.id = COALESCE(d.actor_id, pd.actor_id)
      WHERE ${where}
      ORDER BY s.sampled_at DESC, s.id ASC
      LIMIT $2`,
    params,
  );
  // G17-B18: a provisioning decision's action and date live on pd, not
  // d. Both are COALESCEed in the query above; the old patch-up query
  // backfilled only the action, so provisioning samples always showed
  // decidedAt null.
  return {
    samples: rows.map((r) => ({
      id: String(r.id), runId: String(r.run_id), source: r.source,
      decisionId: String(r.decision_id), requestId: String(r.request_id),
      capability: r.capability,
      decisionAction: r.decision_action || null,
      decidedAt: r.decided_at || null, decidedByName: r.decided_by_name || null,
      periodStart: r.period_start, periodEnd: r.period_end,
      sampledBy: String(r.sampled_by), sampledAt: r.sampled_at,
      reviewOutcome: r.review_outcome, reviewNote: r.review_note || null,
      reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null, reviewedAt: r.reviewed_at || null,
    })),
  };
}

async function reviewQualitySample(user, sampleId, { outcome, note = null } = {}) {
  if (!['confirmed', 'concern'].includes(outcome)) {
    throw err(400, 'validation_failed', 'A review outcome is required.', { fields: { outcome: 'invalid' } });
  }
  if (note != null && (typeof note !== 'string' || note.length > 2000)) {
    throw err(400, 'validation_failed', 'The review note is too long.', { fields: { note: 'too_long' } });
  }
  const scoped = await scopedReviewer(user);
  const id = Number.parseInt(sampleId, 10);
  if (!Number.isFinite(id)) throw err(404, 'unknown_sample', 'Unknown sample.');
  const { rows } = await pool.query(
    `SELECT s.*, d.actor_id AS access_actor_id, pd.actor_id AS prov_actor_id
       FROM access_decision_quality_samples s
       LEFT JOIN access_request_decisions d ON s.source = 'access' AND d.id = s.decision_id
       LEFT JOIN signup_provisioning_decisions pd ON s.source = 'provisioning' AND pd.id = s.decision_id
      WHERE s.id = $1`,
    [id],
  );
  const sample = rows[0];
  if (!sample) throw err(404, 'unknown_sample', 'Unknown sample.');
  const inScope = sample.source === 'access'
    ? scoped.caps.has(sample.capability)
    : scoped.kinds.has(sample.capability);
  if (!inScope) throw err(404, 'unknown_sample', 'Unknown sample.');
  // D-1078: a second pair of eyes is the point of sampling — the
  // reviewer who decided the case may not review their own sample.
  const decider = sample.access_actor_id || sample.prov_actor_id;
  if (decider && String(decider) === String(user.id)) {
    throw err(403, 'self_review_forbidden', 'You cannot review a sample of your own decision.');
  }
  if (sample.review_outcome !== 'pending') {
    throw err(409, 'sample_already_reviewed', 'This sample was already reviewed.');
  }
  // D-1078: the review writes only the sample row. The original decision
  // and its history row are never touched.
  const { rows: updated } = await pool.query(
    `UPDATE access_decision_quality_samples
        SET review_outcome = $1, review_note = $2, reviewed_by = $3, reviewed_at = NOW(), updated_at = NOW()
      WHERE id = $4 AND review_outcome = 'pending'
      RETURNING id, run_id, source, decision_id, request_id, capability,
                period_start, period_end, sampled_by, sampled_at,
                review_outcome, review_note, reviewed_by, reviewed_at`,
    [outcome, typeof note === 'string' && note.trim() ? note.trim() : null, user.id, id],
  );
  if (!updated.length) throw err(409, 'sample_already_reviewed', 'This sample was already reviewed.');
  const u = updated[0];
  return {
    sample: {
      id: String(u.id), runId: String(u.run_id), source: u.source,
      decisionId: String(u.decision_id), requestId: String(u.request_id),
      capability: u.capability, periodStart: u.period_start, periodEnd: u.period_end,
      sampledBy: String(u.sampled_by), sampledAt: u.sampled_at,
      reviewOutcome: u.review_outcome, reviewNote: u.review_note || null,
      reviewedBy: String(u.reviewed_by), reviewedAt: u.reviewed_at,
    },
  };
}

module.exports = {
  AGE_BUCKETS, queueAgeReport, decisionVolumeReport, pendingInformationSummary,
  provisioningDelayReport, createQualitySample, listQualitySamples, reviewQualitySample,
};
