'use strict';

/**
 * Franchise territory lifecycle state machine (G12S-A1/B1, D-2314).
 *
 * One shared definition of the territory (franchise application)
 * lifecycle, used by every claim / assign / approve / reactivate path
 * instead of ad hoc `['rejected', 'archived']` arrays scattered across
 * controllers, jobs, and access services.
 *
 * `rejected` and `archived` are dead (terminal) states:
 *   - a dead territory grants no operator or member access, and its
 *     bundle is not served on the owner leg;
 *   - no claim, assignment, approval, or other territory mutation may
 *     proceed on it (cleanup removals/cancels and HQ record-keeping
 *     are the documented exemptions, D-2316);
 *   - the only way back is the explicit audited HQ restore (D-2315):
 *     dead -> a pre-approval pipeline status, with a reason, recorded
 *     in the activity log. A dead territory can never jump straight
 *     to `approved` or `launched`; it re-earns approval and launch
 *     through the normal gates.
 */

const APPLICATION_STATUSES = new Set([
  'inquiry',
  'screening',
  'application_review',
  'diligence',
  'agreement_pending',
  'approved',
  'rejected',
  'archived',
  'launched',
]);

// Pre-approval pipeline: the only statuses a restore may land on.
const PIPELINE_STATUSES = new Set([
  'inquiry',
  'screening',
  'application_review',
  'diligence',
  'agreement_pending',
]);

const DEAD_STATUSES = new Set(['rejected', 'archived']);

function isDeadTerritoryStatus(status) {
  return DEAD_STATUSES.has(status);
}

/**
 * SQL predicate for "this application row is not dead", built from the
 * one DEAD_STATUSES definition so query text cannot drift from the JS
 * guard. `column` is a trusted code literal (never user input).
 */
function notDeadSql(column = 'status') {
  const list = [...DEAD_STATUSES].map((status) => `'${status}'`).join(', ');
  return `${column} NOT IN (${list})`;
}

/**
 * Classify an HQ status transition.
 * Returns { allowed, kind } where kind is one of:
 *   'same' | 'pipeline' | 'close' | 'dead_housekeeping' | 'restore'
 * or { allowed: false, code } for a refused transition:
 *   'territory_restore_required' — dead -> live without the explicit
 *     audited restore flag + reason;
 *   'territory_restore_target' — restore aimed at approved/launched.
 */
function classifyTerritoryTransition(fromStatus, toStatus, { restore = false, restoreReason = null } = {}) {
  if (!APPLICATION_STATUSES.has(toStatus)) {
    return { allowed: false, code: 'invalid_territory_status' };
  }
  if (fromStatus === toStatus) return { allowed: true, kind: 'same' };
  const fromDead = isDeadTerritoryStatus(fromStatus);
  const toDead = isDeadTerritoryStatus(toStatus);
  if (fromDead && toDead) return { allowed: true, kind: 'dead_housekeeping' };
  if (!fromDead && toDead) return { allowed: true, kind: 'close' };
  if (fromDead && !toDead) {
    if (!PIPELINE_STATUSES.has(toStatus)) {
      return { allowed: false, code: 'territory_restore_target' };
    }
    if (restore !== true || !String(restoreReason || '').trim()) {
      return { allowed: false, code: 'territory_restore_required' };
    }
    return { allowed: true, kind: 'restore' };
  }
  return { allowed: true, kind: 'pipeline' };
}

const TERRITORY_CLOSED_ERROR = Object.freeze({
  status: 409,
  body: Object.freeze({
    error: 'This franchise territory is rejected or archived and cannot be changed. Restore it first.',
    code: 'franchise_territory_closed',
  }),
});

/**
 * Load an application row and refuse when it is dead. Returns
 * { application } when open, { application, error } when dead, and
 * { application: null } when missing (callers keep their own 404).
 * Pass lock: true inside a transaction on claim/assign/approve paths
 * so the check serializes against a concurrent HQ close/restore,
 * which takes the same row lock in updateFranchiseApplication.
 */
async function loadOpenTerritory(client, applicationId, { lock = false } = {}) {
  const { rows } = await client.query(
    `SELECT id, applicant_user_id, owner_user_id, status
       FROM franchise_applications
      WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
    [applicationId],
  );
  const application = rows[0] || null;
  if (!application) return { application: null };
  if (isDeadTerritoryStatus(application.status)) {
    return { application, error: TERRITORY_CLOSED_ERROR };
  }
  return { application };
}

module.exports = {
  APPLICATION_STATUSES,
  PIPELINE_STATUSES,
  DEAD_STATUSES,
  isDeadTerritoryStatus,
  notDeadSql,
  classifyTerritoryTransition,
  TERRITORY_CLOSED_ERROR,
  loadOpenTerritory,
};
