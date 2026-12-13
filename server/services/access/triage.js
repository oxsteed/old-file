'use strict';

/**
 * Group 17 slice 1 (Triage cases, D-1029..D-1033): shared triage
 * derivation for the reviewer queue.
 *
 * Priority and age are computed live from stored facts on every read.
 * Nothing is stored, so nothing can go stale and no migration is needed:
 * the inputs are the existing submitted_at / created_at, capability, kind
 * and status columns plus the reviewer's live grant scope.
 */

const PROVISIONING_KINDS = Object.freeze([
  'staff_reviewer', 'staff_support', 'staff_operations',
  'device', 'service_account', 'partner_application',
]);

// D-1032: an open case escalates one level at 7 days waiting and is urgent
// at 30 days. Needs-information cases never escalate: they wait on the
// applicant, not on the reviewer.
const ESCALATION_DAYS = 7;
const URGENT_DAYS = 30;

// D-1032: invite-only, high-stakes programs start one level above standard.
const HIGH_BASE_CAPABILITIES = new Set([
  'investor.reporting', 'investor.participate', 'franchise.operate',
]);

// D-1029: provisioning kinds a platform reviewer (review_access_requests)
// may see and decide. Staff kinds are super_admin only: staff provisioning
// itself is a super-admin act (a super-admin creates the admin account).
const REVIEWER_PROVISIONING_KINDS = Object.freeze([
  'device', 'service_account', 'partner_application',
]);

// D-1032: an external party waits on a partner application, so it starts high.
const HIGH_BASE_PROVISIONING_KINDS = new Set(['partner_application']);

/**
 * G17-A7: the clock a case's age and priority run from. A resubmission
 * stamps submitted_at = NOW(), so age from submitted_at alone resets
 * the wait every time the applicant answers an information request and
 * an old case drops back to standard priority. The case has been open
 * since it was created, so age runs from the earlier of created_at and
 * submitted_at. submitted_at itself keeps its meaning everywhere else
 * (the last submission time); only the age/priority derivation changes.
 */
function caseAgeStart(row) {
  if (!row) return null;
  const stamps = [row.created_at, row.submitted_at]
    .filter(Boolean)
    .map((v) => new Date(v).getTime())
    .filter(Number.isFinite);
  if (!stamps.length) return null;
  return new Date(Math.min(...stamps));
}

/** Whole seconds since the given timestamp, read at call time. Null when unknown. */
function ageSeconds(since) {
  if (!since) return null;
  const ms = Date.now() - new Date(since).getTime();
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor(ms / 1000));
}

function escalate(base, ageDays) {
  if (ageDays >= URGENT_DAYS) return 'urgent';
  if (ageDays >= ESCALATION_DAYS) return base === 'high' ? 'urgent' : 'high';
  return base;
}

function reasonFor(base, ageDays) {
  if (ageDays >= URGENT_DAYS) return 'waiting_30_days';
  if (ageDays >= ESCALATION_DAYS) return 'waiting_7_days';
  return base === 'high' ? 'high_stakes_program' : 'standard';
}

/**
 * Priority for an access request row. Null when the row is not actionable
 * (decided or withdrawn): a marker on a closed case would be noise.
 */
function accessPriority(row) {
  if (!row) return null;
  if (row.status === 'needs_information') return { level: 'waiting', reason: 'needs_information' };
  if (!['submitted', 'in_review'].includes(row.status)) return null;
  const base = HIGH_BASE_CAPABILITIES.has(row.capability) ? 'high' : 'standard';
  const ageDays = (ageSeconds(caseAgeStart(row)) || 0) / 86400;
  return { level: escalate(base, ageDays), reason: reasonFor(base, ageDays) };
}

/**
 * Priority for a signup provisioning row. Null when the row is not pending.
 */
function provisioningPriority(row) {
  if (!row || row.status !== 'pending') return null;
  const base = HIGH_BASE_PROVISIONING_KINDS.has(row.kind) ? 'high' : 'standard';
  const ageDays = (ageSeconds(row.created_at) || 0) / 86400;
  return { level: escalate(base, ageDays), reason: reasonFor(base, ageDays) };
}

/**
 * D-1029: provisioning kinds this reviewer scope may see and decide.
 * The scope object is the shape reviewService.loadReviewer returns
 * ({ isSuper, permissions }). Empty means no provisioning scope.
 */
function visibleProvisioningKinds(scope) {
  if (!scope) return [];
  if (scope.isSuper) return [...PROVISIONING_KINDS];
  const permissions = scope.permissions instanceof Set
    ? scope.permissions
    : new Set(scope.permissions || []);
  if (permissions.has('review_access_requests')) return [...REVIEWER_PROVISIONING_KINDS];
  return [];
}

// G17-A16: priority levels in triage order (most urgent first). The
// reviewer queue filters and sorts on these server-side; the badge
// alone left an urgent case behind every older standard case.
const PRIORITY_LEVELS = Object.freeze(['urgent', 'high', 'standard', 'waiting']);
const PRIORITY_RANK = Object.freeze({ urgent: 0, high: 1, standard: 2, waiting: 3 });

/**
 * SQL mirror of accessPriority for a row aliased `r` in access_requests,
 * so the queue can filter and sort by the same derivation the badge
 * renders. Keep the two in step: needs_information waits, decided rows
 * have no level, age runs from the earlier stamp (caseAgeStart), and
 * the 7/30 day thresholds escalate exactly as escalate() does. The
 * capability list is interpolated from the frozen constant above, never
 * from request input.
 */
function accessPriorityLevelSql(alias = 'r') {
  const highBase = [...HIGH_BASE_CAPABILITIES].map((c) => `'${c}'`).join(', ');
  const ageStart = `LEAST(COALESCE(${alias}.created_at, ${alias}.submitted_at),`
    + ` COALESCE(${alias}.submitted_at, ${alias}.created_at))`;
  const base = `(CASE WHEN ${alias}.capability IN (${highBase}) THEN 'high' ELSE 'standard' END)`;
  return `(CASE
    WHEN ${alias}.status = 'needs_information' THEN 'waiting'
    WHEN ${alias}.status NOT IN ('submitted', 'in_review') THEN NULL
    WHEN ${ageStart} <= NOW() - INTERVAL '${URGENT_DAYS} days' THEN 'urgent'
    WHEN ${ageStart} <= NOW() - INTERVAL '${ESCALATION_DAYS} days'
      THEN (CASE WHEN ${base} = 'high' THEN 'urgent' ELSE 'high' END)
    ELSE ${base}
  END)`;
}

function accessAgeStartSql(alias = 'r') {
  return `LEAST(COALESCE(${alias}.created_at, ${alias}.submitted_at),`
    + ` COALESCE(${alias}.submitted_at, ${alias}.created_at))`;
}

function accessPriorityRankSql(alias = 'r') {
  const level = accessPriorityLevelSql(alias);
  return `(CASE ${level}
    WHEN 'urgent' THEN 0 WHEN 'high' THEN 1
    WHEN 'standard' THEN 2 WHEN 'waiting' THEN 3 ELSE 4 END)`;
}

module.exports = {
  PROVISIONING_KINDS,
  REVIEWER_PROVISIONING_KINDS,
  ESCALATION_DAYS,
  URGENT_DAYS,
  PRIORITY_LEVELS,
  PRIORITY_RANK,
  ageSeconds,
  caseAgeStart,
  accessPriority,
  accessPriorityLevelSql,
  accessAgeStartSql,
  accessPriorityRankSql,
  provisioningPriority,
  visibleProvisioningKinds,
};
