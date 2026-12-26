'use strict';

// Portal schedule/pay truth layer (D-2334, spec Phase 3 slice;
// D-2600..D-2602 complete the Phase 3 remainder: immutable published
// versions captured by trigger, acknowledgement bound to a version,
// manager acknowledgement queue, swap validation against the version).
//
// The employee schedule contract is server truth, never client-guessed:
// only the caller's own published, non-cancelled shifts for this
// restaurant (restaurant_id NULL rows are business-wide schedules, the
// same scope getScheduledHoursByUser prices), inside the caller's
// authorized store scope. Drafts stay manager-only. Each shift carries
// its store, role, expected hours, changed-after-publish evidence from
// business_staff_schedule_changes, and an acknowledgement state from a
// small state machine:
//
//   needs_acknowledgement        no ack row for this employee+shift
//   acknowledged                 ack fingerprint matches current terms
//   changed_since_acknowledgement ack exists but terms moved since
//
// The fingerprint covers the contract terms (date, start, end, role,
// store), so any manager edit re-opens acknowledgement without deleting
// the earlier evidence row. Acknowledging never hides a shift and never
// blocks clock-in (spec decision 7); it records that the employee saw
// these exact terms.
const crypto = require('crypto');
const pool = require('../db');

function datePart(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}
function timePart(value) {
  if (!value) return null;
  return String(value).slice(0, 5);
}

function shiftFingerprint(shift) {
  const terms = [
    datePart(shift.shift_date),
    timePart(shift.start_time),
    timePart(shift.end_time),
    shift.role_label || '',
    shift.location_id == null ? '' : String(shift.location_id),
  ].join('|');
  return crypto.createHash('sha256').update(terms).digest('hex');
}

// Expected paid-window hours from wall-clock start/end; an end at or
// before the start is an overnight shift (same rule the payroll
// scheduled-hours sum uses, so contract and pay agree).
function expectedHours(startTime, endTime) {
  const toMinutes = (value) => {
    const [h, m] = String(value || '').slice(0, 5).split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
  };
  const start = toMinutes(startTime);
  const end = toMinutes(endTime);
  if (start == null || end == null) return null;
  const minutes = end > start ? end - start : end - start + 24 * 60;
  return Math.round((minutes / 60) * 100) / 100;
}

function acknowledgementState(shift, ackFingerprints) {
  const prints = ackFingerprints || [];
  if (!prints.length) return 'needs_acknowledgement';
  return prints.includes(shiftFingerprint(shift))
    ? 'acknowledged'
    : 'changed_since_acknowledgement';
}

function shapeShift(row) {
  const ackFingerprints = Array.isArray(row.ack_fingerprints) ? row.ack_fingerprints : [];
  return {
    id: Number(row.id),
    shift_date: datePart(row.shift_date),
    start_time: timePart(row.start_time),
    end_time: timePart(row.end_time),
    role_label: row.role_label || null,
    location_id: row.location_id == null ? null : Number(row.location_id),
    location_name: row.location_name || null,
    timezone: row.location_timezone || null,
    expected_hours: expectedHours(row.start_time, row.end_time),
    published_at: row.published_at || null,
    changed_after_publish: Boolean(row.changed_after_publish),
    premium_due: Boolean(row.premium_due),
    acknowledgement_state: acknowledgementState(row, ackFingerprints),
    acknowledged_at: row.acknowledged_at || null,
    // D-2600: the immutable version these terms are frozen in. Null
    // only for a shift published before the version migration whose
    // backfill has not run; the UI then shows no version, never a
    // invented one.
    version_number: row.version_number == null ? null : Number(row.version_number),
    version_source: row.version_source || null,
    version_captured_at: row.version_captured_at || null,
    hourly_wage_cents: row.version_hourly_wage_cents == null ? null : Number(row.version_hourly_wage_cents),
    currency_code: row.version_currency_code || null,
    jurisdiction_code: row.version_jurisdiction_code || null,
  };
}

// Window: last 7 days through next 60 days (store-local dates are the
// shift_date values themselves; the window is a date range, not an
// instant range, so no timezone conversion can drop a shift).
async function getMySchedule({ restaurant, userId, locationIds = null }) {
  const params = [restaurant.business_id, userId, restaurant.id];
  let storeClause = '';
  if (Array.isArray(locationIds)) {
    if (!locationIds.length) return { shifts: [] };
    params.push(locationIds.map(Number));
    storeClause = ` AND (s.location_id IS NULL OR s.location_id = ANY($${params.length}::bigint[]))`;
  }
  const { rows } = await pool.query(
    `SELECT s.id, s.shift_date, s.start_time, s.end_time, s.role_label,
            s.location_id, s.published_at,
            l.name AS location_name, l.timezone AS location_timezone,
            EXISTS (
              SELECT 1 FROM business_staff_schedule_changes c
               WHERE c.shift_id = s.id AND c.change_type = 'edited'
            ) AS changed_after_publish,
            EXISTS (
              SELECT 1 FROM business_staff_schedule_changes c
               WHERE c.shift_id = s.id AND c.premium_due
            ) AS premium_due,
            COALESCE((
              SELECT array_agg(a.shift_fingerprint)
                FROM business_staff_shift_acknowledgements a
               WHERE a.shift_id = s.id AND a.user_id = $2
            ), ARRAY[]::text[]) AS ack_fingerprints,
            (SELECT MAX(a.acknowledged_at)
               FROM business_staff_shift_acknowledgements a
              WHERE a.shift_id = s.id AND a.user_id = $2) AS acknowledged_at,
            v.version_number, v.source AS version_source,
            v.captured_at AS version_captured_at,
            v.hourly_wage_cents AS version_hourly_wage_cents,
            v.currency_code AS version_currency_code,
            v.jurisdiction_code AS version_jurisdiction_code
       FROM business_staff_shifts s
       LEFT JOIN LATERAL (
         SELECT * FROM business_staff_shift_versions vv
          WHERE vv.shift_id = s.id
          ORDER BY vv.version_number DESC LIMIT 1
       ) v ON TRUE
       LEFT JOIN restaurant_locations l ON l.id = s.location_id
      WHERE s.business_id = $1
        AND s.user_id = $2
        AND (s.restaurant_id IS NULL OR s.restaurant_id = $3)
        AND s.published_at IS NOT NULL
        AND s.cancelled_at IS NULL
        AND s.shift_date >= CURRENT_DATE - INTERVAL '7 days'
        AND s.shift_date <= CURRENT_DATE + INTERVAL '60 days'
        ${storeClause}
      ORDER BY s.shift_date, s.start_time`,
    params
  );
  return { shifts: rows.map(shapeShift) };
}

// Idempotent: acknowledging the same terms twice is one evidence row.
// Returns null when the shift is not the caller's own published shift
// in this restaurant (missing, draft, cancelled, or someone else's all
// read the same, so existence never leaks).
async function acknowledgeMyShift({ restaurant, userId, shiftId, locationIds = null }) {
  const params = [shiftId, restaurant.business_id, userId, restaurant.id];
  let storeClause = '';
  if (Array.isArray(locationIds)) {
    if (!locationIds.length) return null;
    params.push(locationIds.map(Number));
    storeClause = ` AND (location_id IS NULL OR location_id = ANY($${params.length}::bigint[]))`;
  }
  const { rows: [shift] } = await pool.query(
    `SELECT id, shift_date, start_time, end_time, role_label, location_id, published_at
       FROM business_staff_shifts
      WHERE id = $1 AND business_id = $2 AND user_id = $3
        AND (restaurant_id IS NULL OR restaurant_id = $4)
        AND published_at IS NOT NULL AND cancelled_at IS NULL
        ${storeClause}`,
    params
  );
  if (!shift) return null;
  const fingerprint = shiftFingerprint(shift);
  // D-2601: bind the acknowledgement to the exact immutable version
  // whose fingerprint matches the terms being acknowledged. A version
  // captured for different terms never satisfies this acknowledgement.
  const { rows: [version] } = await pool.query(
    `SELECT id, version_number FROM business_staff_shift_versions
      WHERE shift_id = $1 AND shift_fingerprint = $2
      ORDER BY version_number DESC LIMIT 1`,
    [shift.id, fingerprint]
  );
  const { rows: [ack] } = await pool.query(
    `INSERT INTO business_staff_shift_acknowledgements
       (business_id, restaurant_id, shift_id, user_id, shift_fingerprint, shift_version_id)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (shift_id, user_id, shift_fingerprint) DO NOTHING
     RETURNING acknowledged_at`,
    [restaurant.business_id, restaurant.id, shift.id, userId, fingerprint, version?.id || null]
  );
  let acknowledgedAt = ack?.acknowledged_at || null;
  if (!acknowledgedAt) {
    const { rows: [existing] } = await pool.query(
      `SELECT acknowledged_at FROM business_staff_shift_acknowledgements
        WHERE shift_id = $1 AND user_id = $2 AND shift_fingerprint = $3`,
      [shift.id, userId, fingerprint]
    );
    acknowledgedAt = existing?.acknowledged_at || null;
  }
  return {
    shift_id: Number(shift.id),
    acknowledgement_state: 'acknowledged',
    acknowledged_at: acknowledgedAt,
    version_number: version ? Number(version.version_number) : null,
  };
}

// D-2602: swap/pickup validation against the immutable version. The
// shift being reassigned must have a latest version whose fingerprint
// and assignee match the live row; a missing or stale version means
// the terms moved outside the versioned path and the reassignment
// fails closed instead of moving unversioned terms. Runs on the
// caller's transaction client when one is supplied.
async function assertShiftVersionCurrent(client, shiftId) {
  const query = client ? client.query.bind(client) : pool.query.bind(pool);
  const { rows: [row] } = await query(
    `SELECT s.id, s.user_id, s.shift_date, s.start_time, s.end_time,
            s.role_label, s.location_id, s.published_at, s.cancelled_at,
            v.shift_fingerprint AS version_fingerprint,
            v.user_id AS version_user_id, v.version_number
       FROM business_staff_shifts s
       LEFT JOIN LATERAL (
         SELECT * FROM business_staff_shift_versions vv
          WHERE vv.shift_id = s.id
          ORDER BY vv.version_number DESC LIMIT 1
       ) v ON TRUE
      WHERE s.id = $1`,
    [shiftId]
  );
  if (!row || row.cancelled_at) return { ok: false, code: 'shift_not_published' };
  // A draft has no published contract version yet; reassignment is
  // validated by the existing conflict rules and versions at publish.
  if (!row.published_at) return { ok: true, version_number: null, unpublished: true };
  if (!row.version_number) return { ok: false, code: 'shift_version_missing' };
  if (row.version_fingerprint !== shiftFingerprint(row)) return { ok: false, code: 'shift_version_stale' };
  if (String(row.version_user_id || '') !== String(row.user_id || '')) return { ok: false, code: 'shift_version_stale' };
  return { ok: true, version_number: Number(row.version_number) };
}

// D-2601: manager acknowledgement queue. Published, non-cancelled
// shifts in the next 60 days for this restaurant, each with its
// current version and acknowledgement state, so a manager can see who
// has not confirmed the current terms without guessing. Store scope
// is the caller's authorized locations; the list is capped and says
// so (truncated) instead of presenting a partial list as complete.
async function getAcknowledgementQueue({ restaurant, locationIds = null, limit = 200 }) {
  const cap = Math.min(Math.max(Number(limit) || 200, 1), 500);
  const params = [restaurant.business_id, restaurant.id];
  let storeClause = '';
  if (Array.isArray(locationIds)) {
    if (!locationIds.length) return { shifts: [], counts: { acknowledged: 0, needs_acknowledgement: 0, changed_since_acknowledgement: 0 }, truncated: false };
    params.push(locationIds.map(Number));
    storeClause = ` AND (s.location_id IS NULL OR s.location_id = ANY($${params.length}::bigint[]))`;
  }
  params.push(cap + 1);
  const { rows } = await pool.query(
    `SELECT s.id, s.user_id, s.shift_date, s.start_time, s.end_time,
            s.role_label, s.location_id, s.published_at,
            l.name AS location_name,
            NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS employee_name,
            v.version_number,
            COALESCE((
              SELECT array_agg(a.shift_fingerprint)
                FROM business_staff_shift_acknowledgements a
               WHERE a.shift_id = s.id AND a.user_id = s.user_id
            ), ARRAY[]::text[]) AS ack_fingerprints,
            (SELECT MAX(a.acknowledged_at)
               FROM business_staff_shift_acknowledgements a
              WHERE a.shift_id = s.id AND a.user_id = s.user_id) AS acknowledged_at
       FROM business_staff_shifts s
       LEFT JOIN restaurant_locations l ON l.id = s.location_id
       LEFT JOIN users u ON u.id = s.user_id
       LEFT JOIN LATERAL (
         SELECT * FROM business_staff_shift_versions vv
          WHERE vv.shift_id = s.id
          ORDER BY vv.version_number DESC LIMIT 1
       ) v ON TRUE
      WHERE s.business_id = $1
        AND (s.restaurant_id IS NULL OR s.restaurant_id = $2)
        AND s.published_at IS NOT NULL
        AND s.cancelled_at IS NULL
        AND s.user_id IS NOT NULL
        AND s.shift_date >= CURRENT_DATE
        AND s.shift_date <= CURRENT_DATE + INTERVAL '60 days'
        ${storeClause}
      ORDER BY s.shift_date, s.start_time, s.id
      LIMIT $${params.length}`,
    params
  );
  const truncated = rows.length > cap;
  const shifts = rows.slice(0, cap).map((row) => ({
    id: Number(row.id),
    employee_name: row.employee_name || null,
    shift_date: datePart(row.shift_date),
    start_time: timePart(row.start_time),
    end_time: timePart(row.end_time),
    role_label: row.role_label || null,
    location_id: row.location_id == null ? null : Number(row.location_id),
    location_name: row.location_name || null,
    version_number: row.version_number == null ? null : Number(row.version_number),
    acknowledgement_state: acknowledgementState(row, Array.isArray(row.ack_fingerprints) ? row.ack_fingerprints : []),
    acknowledged_at: row.acknowledged_at || null,
  }));
  const counts = { acknowledged: 0, needs_acknowledgement: 0, changed_since_acknowledgement: 0 };
  for (const shift of shifts) counts[shift.acknowledgement_state] += 1;
  return { shifts, counts, truncated };
}

module.exports = {
  shiftFingerprint,
  expectedHours,
  acknowledgementState,
  shapeShift,
  getMySchedule,
  acknowledgeMyShift,
  assertShiftVersionCurrent,
  getAcknowledgementQueue,
};
