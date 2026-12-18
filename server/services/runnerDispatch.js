'use strict';

// Runner Phase 1 (D-2318): dispatch/presence pure logic shared by the
// context, dispatch-board, and client projections. SQL stays in the
// controllers (store-scoped there); this module owns the vocabulary so
// server and tests never guess blocker, lane, or issue-type names.

const GPS_STATUSES = new Set(['unknown', 'granted', 'denied', 'unavailable']);

const ISSUE_TYPES = new Set([
  'customer_unreachable', 'wrong_address', 'customer_absent', 'damaged',
  'delivery_failure', 'vehicle_failure', 'unsafe_location', 'accident',
  'cash_dispute', 'app_failure', 'other',
]);

// Custody states a manager may still (re)assign. Once picked up, custody
// is physical: reassigning would strand the food with the old runner.
// Issue keeps its runner until recovery names the next state.
const ASSIGNABLE_STATUSES = new Set(['Queued', 'Assigned', 'Ready']);
const ACTIVE_STATUSES = ['Assigned', 'Ready', 'Picked up', 'En route', 'Issue'];

function normalizeGpsStatus(value) {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return GPS_STATUSES.has(raw) ? raw : null;
}

function normalizeIssueType(value) {
  const raw = typeof value === 'string' ? value.trim().toLowerCase().replace(/[\s-]+/g, '_') : '';
  return ISSUE_TYPES.has(raw) ? raw : 'other';
}

// No presence row means online by default (D-2318): existing runners who
// never toggled keep receiving offers; only an explicit offline hides them.
function projectPresence(row) {
  if (!row) {
    return {
      online: true, explicit: false, gps_status: 'unknown',
      location_id: null, online_since: null, last_seen_at: null,
    };
  }
  return {
    online: Boolean(row.is_online),
    explicit: true,
    gps_status: GPS_STATUSES.has(row.gps_status) ? row.gps_status : 'unknown',
    location_id: row.location_id ?? null,
    online_since: row.online_since || null,
    last_seen_at: row.last_seen_at || null,
  };
}

// Setup truth for the runner empty state: named blockers, never a bare
// "no deliveries" that hides why dispatch cannot see the runner.
function setupBlockers(presence) {
  const blockers = [];
  if (!presence.online) blockers.push('offline');
  if (presence.gps_status === 'denied') blockers.push('gps_denied');
  if (presence.gps_status === 'unavailable') blockers.push('gps_unavailable');
  return blockers;
}

const LANE_BY_STATUS = {
  Queued: 'ready_pool',
  Assigned: 'assigned',
  Ready: 'at_store',
  'Picked up': 'picked_up',
  'En route': 'en_route',
  Issue: 'exception',
  Completed: 'delivered_today',
  Cancelled: 'cancelled',
};

function dispatchLane(status) {
  return LANE_BY_STATUS[status] || 'ready_pool';
}

function laneCounts(countRows) {
  const lanes = {
    ready_pool: 0, assigned: 0, at_store: 0, picked_up: 0,
    en_route: 0, exception: 0, delivered_today: 0, cancelled: 0,
  };
  for (const row of countRows || []) {
    lanes[dispatchLane(row.status)] += Number(row.count || 0);
  }
  return lanes;
}

module.exports = {
  GPS_STATUSES,
  ISSUE_TYPES,
  ASSIGNABLE_STATUSES,
  ACTIVE_STATUSES,
  normalizeGpsStatus,
  normalizeIssueType,
  projectPresence,
  setupBlockers,
  dispatchLane,
  laneCounts,
};
