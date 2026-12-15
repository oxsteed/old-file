'use strict';
// Shared helpers for the Groups 5-6 team member services (items 252-300).
const { fail } = require('./common');

const ACTIVE_MEMBER = `status='active' AND member_id IS NOT NULL AND (access_valid_until IS NULL OR access_valid_until > NOW()) AND (expires_at IS NULL OR expires_at > NOW())`;
// Owner + active members of business $1.
const STAFF_SQL = `SELECT user_id FROM businesses WHERE id=$1 UNION SELECT member_id FROM business_members WHERE business_id=$1 AND ${ACTIVE_MEMBER}`;
const OPEN_STATUSES = ['pending', 'confirmed', 'in_progress'];
const MANAGER_RANK = { owner: 5, manager: 4 };

async function tz(db, businessId) {
  const { rows: [b] } = await db.query("SELECT COALESCE(NULLIF(timezone,''),'America/New_York') AS tz FROM businesses WHERE id=$1", [businessId]);
  return b?.tz || 'America/New_York';
}
async function isStaff(db, businessId, userId) {
  const { rows } = await db.query(`SELECT 1 FROM (${STAFF_SQL}) s WHERE s.user_id=$2`, [businessId, userId]);
  return rows.length > 0;
}
// The appointment, if the user works on it (assignee or crew) — else 404.
// A1 (2026-12-12 Group 6 audit): declined crew no longer work the
// appointment, so they lose notes/documents/handoff/checklist/progress
// access. Only the attendance-response path passes allowDeclinedCrew, so
// a declined member can still change their own response. A declined crew
// member who is also a manager keeps manager access via allowManager.
async function workedAppointment(db, businessId, appointmentId, userId, { lock = false, allowManager = null, allowDeclinedCrew = false } = {}) {
  const { rows: [a] } = await db.query(`SELECT a.*, s.name AS service_name FROM business_appointments a LEFT JOIN business_services s ON s.id=a.service_id
    WHERE a.id::text=$1 AND a.business_id=$2 ${lock ? 'FOR UPDATE OF a' : ''}`, [String(appointmentId), businessId]);
  if (!a) fail(404, 'not_found');
  if (String(a.staff_id) === String(userId)) return { appt: a, assignee: true };
  const { rows: crew } = await db.query(
    `SELECT role FROM business_appointment_crew WHERE appointment_id=$1 AND user_id=$2 ${allowDeclinedCrew ? '' : "AND attendance <> 'declined'"}`,
    [a.id, userId]);
  if (crew.length) return { appt: a, assignee: false, crewRole: crew[0].role };
  if (allowManager) return { appt: a, assignee: false, manager: true };
  fail(404, 'not_found');
}
const canManage = (role, perms, code) => role === 'owner' || (MANAGER_RANK[role] && (!code || (perms && perms.has && perms.has(code))));

// People who should hear about something at this business, closest first:
// the location manager for the person's location, then managers, then owner.
async function routeTarget(db, businessId, aboutUserId) {
  if (aboutUserId) {
    const { rows: [l] } = await db.query(`SELECT l.manager_user_id FROM business_service_location_members m JOIN business_service_locations l ON l.id=m.location_id
      WHERE m.user_id=$2 AND l.business_id=$1 AND l.status IN ('active','paused') AND l.manager_user_id IS NOT NULL AND l.manager_user_id <> $2 ORDER BY l.id LIMIT 1`, [businessId, aboutUserId]);
    if (l) return l.manager_user_id;
  }
  const { rows: [m] } = await db.query(`SELECT member_id FROM business_members WHERE business_id=$1 AND role='manager' AND ${ACTIVE_MEMBER}
    AND ($2::uuid IS NULL OR member_id <> $2) ORDER BY accepted_at NULLS LAST, id LIMIT 1`, [businessId, aboutUserId || null]);
  if (m) return m.member_id;
  const { rows: [b] } = await db.query('SELECT user_id FROM businesses WHERE id=$1', [businessId]);
  return b.user_id;
}

// Fit of each user for an appointment window: qualified, scheduled, free, not on leave.
async function fitFor(db, businessId, userIds, appt) {
  if (!userIds.length) return [];
  const zone = await tz(db, businessId);
  const { rows } = await db.query(`WITH u AS (SELECT unnest($2::uuid[]) AS user_id),
      w AS (SELECT timezone($3, $4::timestamptz) AS ls, timezone($3, $5::timestamptz) AS le)
    SELECT u.user_id,
      EXISTS (SELECT 1 FROM business_service_staff ss WHERE ss.service_id=$6 AND ss.staff_id=u.user_id AND ss.is_available) AS qualified,
      EXISTS (SELECT 1 FROM business_staff_shifts s, w WHERE s.business_id=$1 AND s.user_id=u.user_id AND s.cancelled_at IS NULL AND s.shift_date=w.ls::date) AS has_shift,
      EXISTS (SELECT 1 FROM business_staff_shifts s, w WHERE s.business_id=$1 AND s.user_id=u.user_id AND s.cancelled_at IS NULL AND s.shift_date=w.ls::date
        AND w.ls::date = w.le::date AND s.start_time <= w.ls::time AND s.end_time >= w.le::time) AS shift_fit,
      EXISTS (SELECT 1 FROM business_staff_availability v, w WHERE v.business_id=$1 AND v.user_id=u.user_id AND v.day_of_week=EXTRACT(DOW FROM w.ls)
        AND w.ls::date = w.le::date AND v.start_time <= w.ls::time AND v.end_time >= w.le::time) AS avail_fit,
      EXISTS (SELECT 1 FROM business_time_off_requests t, w WHERE t.business_id=$1 AND t.user_id=u.user_id AND t.status='approved' AND w.ls::date BETWEEN t.start_date AND t.end_date) AS time_off,
      EXISTS (SELECT 1 FROM business_appointments o WHERE o.business_id=$1 AND o.id::text <> $7 AND o.status IN ('pending','confirmed','in_progress')
        AND (o.staff_id=u.user_id OR EXISTS (SELECT 1 FROM business_appointment_crew c WHERE c.appointment_id=o.id AND c.user_id=u.user_id AND c.attendance <> 'declined'))
        AND o.start_time < $5 AND o.end_time > $4) AS conflict,
      (SELECT COUNT(*)::int FROM business_appointments o, w WHERE o.business_id=$1 AND o.staff_id=u.user_id AND o.status IN ('pending','confirmed','in_progress')
        AND (timezone($3, o.start_time))::date = w.ls::date) AS same_day
    FROM u`, [businessId, userIds, zone, appt.start_time, appt.end_time, appt.service_id, String(appt.id || '')]);
  return rows.map(r => ({ ...r, available: r.has_shift ? r.shift_fit : r.avail_fit }));
}

// Store boundary for per-store rows (restaurant locations): a member with
// active location assignments only sees rows at those stores; members without
// assignments keep all-store access (same rule as getLocationScope).
const storeBoundary = (locCol, bizParam, userParam) => `(${locCol} IS NULL OR NOT EXISTS (SELECT 1 FROM restaurant_location_memberships lm
    JOIN business_members bm ON bm.id=lm.membership_id WHERE bm.business_id=${bizParam} AND bm.member_id=${userParam} AND bm.status='active' AND lm.status='active')
  OR EXISTS (SELECT 1 FROM restaurant_location_memberships lm JOIN business_members bm ON bm.id=lm.membership_id
    WHERE bm.business_id=${bizParam} AND bm.member_id=${userParam} AND bm.status='active' AND lm.status='active' AND lm.location_id=${locCol}))`;

// G5-R10/R22 (slice B, D-1835/D-1836): move a day's appointments with a
// shift (or an absence window). The shift's date + wall-clock times convert
// to instants in the business time zone; an end at or before the start is
// an overnight shift ending the next day.
async function shiftWindow(db, businessId, shift) {
  const zone = await tz(db, businessId);
  const date = shift.shift_date instanceof Date ? shift.shift_date.toISOString().slice(0, 10) : String(shift.shift_date).slice(0, 10);
  const start = String(shift.start_time).slice(0, 8);
  const end = String(shift.end_time).slice(0, 8);
  const { rows: [w] } = await db.query(
    `SELECT (($1::date + $2::time) AT TIME ZONE $4) AS start_at,
            ((CASE WHEN $3::time <= $2::time THEN (($1::date + 1) + $3::time) ELSE ($1::date + $3::time) END) AT TIME ZONE $4) AS end_at`,
    [date, start, end, zone]);
  return w;
}

const WORK_APPT_SELECT = `SELECT a.id, a.start_time, a.end_time, a.customer_name, s.name AS service_name
  FROM business_appointments a LEFT JOIN business_services s ON s.id = a.service_id`;

// Move the appointments overlapping [startAt, endAt) from one member to
// another, staff rows plus crew spots, in the caller's transaction. A move
// resets a pending dispatch so the new assignee must confirm, and writes an
// assignment event per moved visit (source: coverage / shift_swap /
// delegation). When the covering member already holds an overlapping
// appointment of their own, the move must not double-book them: with
// partial=false the whole move is refused ({ blocked: true, conflicts:
// the cover's own clashing appointments }); with partial=true only the
// clashing visits are skipped ({ skipped: [...] }) and the rest still move.
async function reassignWindowWork(db, { businessId, fromUserId, toUserId, startAt, endAt, source, partial = false, actorId = null }) {
  const statuses = OPEN_STATUSES;
  const { rows: staffAppts } = await db.query(
    `${WORK_APPT_SELECT} WHERE a.business_id=$1 AND a.staff_id=$2 AND a.status = ANY($5::text[])
       AND a.start_time < $4 AND a.end_time > $3 ORDER BY a.start_time`,
    [businessId, fromUserId, startAt, endAt, statuses]);
  const { rows: crewAppts } = await db.query(
    `${WORK_APPT_SELECT} JOIN business_appointment_crew c ON c.appointment_id = a.id
      WHERE a.business_id=$1 AND c.user_id=$2 AND c.attendance <> 'declined' AND a.status = ANY($5::text[])
        AND a.start_time < $4 AND a.end_time > $3 ORDER BY a.start_time`,
    [businessId, fromUserId, startAt, endAt, statuses]);
  const staffIds = new Set(staffAppts.map(a => String(a.id)));
  const crewOnly = crewAppts.filter(a => !staffIds.has(String(a.id)));
  const candidates = [...staffAppts, ...crewOnly];
  const candidateIds = candidates.map(a => String(a.id));
  // The cover's own overlapping work, excluding the visits being moved.
  const { rows: coverAppts } = await db.query(
    `${WORK_APPT_SELECT} WHERE a.business_id=$1 AND a.status = ANY($5::text[])
       AND a.start_time < $4 AND a.end_time > $3
       AND (a.staff_id=$2 OR EXISTS (SELECT 1 FROM business_appointment_crew c WHERE c.appointment_id=a.id AND c.user_id=$2 AND c.attendance <> 'declined'))
       AND NOT (a.id::text = ANY($6::text[])) ORDER BY a.start_time`,
    [businessId, toUserId, startAt, endAt, statuses, candidateIds]);
  const overlaps = (a, b) => new Date(a.start_time) < new Date(b.end_time) && new Date(a.end_time) > new Date(b.start_time);
  const clashesFor = (candidate) => coverAppts.filter(c => overlaps(candidate, c));
  const clashing = candidates.filter(c => clashesFor(c).length > 0);
  // Payee guard (Group 6 S3-1 + B2, money fails closed): a staff visit
  // linked to a live booking whose provider (booking_requests.helper_id)
  // is anyone other than the covering member, including an already
  // stranded third person, must not move on coverage/swap/delegation
  // alone. The only recorded payee-transfer leg is the booking transfer
  // endpoint (eligibility, qualification, customer notice, audit); there
  // is no in-transaction leg that also moves a converted job's payee, so
  // inventing one here would silently leave the customer paying the
  // non-working member. Block (or, when partial, skip) those visits until
  // the booking itself is transferred. Crew-spot moves never change the
  // payee, so they are not guarded.
  let payeeBlocked = [];
  if (staffAppts.length) {
    const { rows: linked } = await db.query(
      `SELECT br.id AS booking_id, br.business_appointment_id AS appointment_id,
              br.status AS booking_status, br.converted_to_job_id
         FROM booking_requests br
        WHERE br.business_id=$1 AND br.business_appointment_id::text = ANY($2::text[])
          AND br.helper_id IS NOT NULL AND br.helper_id <> $3
          AND br.status IN ('pending','counter_proposed','accepted')`,
      [businessId, staffAppts.map(a => String(a.id)), toUserId]);
    payeeBlocked = linked.map(r => ({
      appointment_id: r.appointment_id, booking_id: r.booking_id,
      booking_status: r.booking_status, converted_to_job_id: r.converted_to_job_id || null,
    }));
  }
  const payeeIds = new Set(payeeBlocked.map(p => String(p.appointment_id)));
  const blocked = candidates.filter(c => clashing.includes(c) || payeeIds.has(String(c.id)));
  if (blocked.length && !partial) {
    const clashIds = new Set(clashing.flatMap(c => clashesFor(c)).map(c => String(c.id)));
    return { blocked: true, conflicts: coverAppts.filter(c => clashIds.has(String(c.id))), payeeBlocked, moved: [], movedCrew: 0, skipped: [] };
  }
  const moving = partial ? candidates.filter(c => !blocked.includes(c)) : candidates;
  const moved = [];
  for (const a of moving) {
    if (staffIds.has(String(a.id))) {
      await db.query(`UPDATE business_appointments SET staff_id=$2, updated_at=NOW(),
          dispatch_status = CASE WHEN dispatch_status IS NULL THEN NULL ELSE 'pending' END,
          dispatch_responded_at = CASE WHEN dispatch_status IS NULL THEN dispatch_responded_at ELSE NULL END
        WHERE id=$1 AND staff_id=$3 AND status = ANY($4::text[])`,
        [a.id, toUserId, fromUserId, statuses]);
      await db.query(`INSERT INTO business_appointment_assignment_events(appointment_id,business_id,from_staff_id,to_staff_id,actor_id,source)
        VALUES($1,$2,$3,$4,$5,$6)`, [a.id, businessId, fromUserId, toUserId, actorId || toUserId, source]);
      moved.push(a.id);
    }
  }
  let movedCrew = 0;
  for (const a of moving) {
    if (staffIds.has(String(a.id))) continue; // staff move above already owns it
    const { rows: [holder] } = await db.query(
      'SELECT staff_id, EXISTS (SELECT 1 FROM business_appointment_crew WHERE appointment_id=$1 AND user_id=$2) AS already_crew FROM business_appointments WHERE id=$1',
      [a.id, toUserId]);
    if (holder && (String(holder.staff_id) === String(toUserId) || holder.already_crew)) {
      // The cover already holds this visit (as staff or crew): drop the
      // old member's crew spot instead of duplicating the cover onto it.
      await db.query('DELETE FROM business_appointment_crew WHERE appointment_id=$1 AND user_id=$2', [a.id, fromUserId]);
    } else {
      const { rowCount } = await db.query(
        'UPDATE business_appointment_crew SET user_id=$2 WHERE appointment_id=$1 AND user_id=$3', [a.id, toUserId, fromUserId]);
      movedCrew += rowCount || 0;
    }
  }
  const payeeByAppt = new Map(payeeBlocked.map(p => [String(p.appointment_id), p]));
  return { blocked: false, conflicts: [], payeeBlocked, moved, movedCrew,
    skipped: blocked.map(b => (payeeByAppt.has(String(b.id))
      ? { ...b, reason: 'booking_payee', booking_id: payeeByAppt.get(String(b.id)).booking_id, conflicts_with: clashesFor(b) }
      : { ...b, conflicts_with: clashesFor(b) })) };
}

// Shift-shaped wrapper: the shift row carries a date + wall-clock times.
async function reassignShiftWork(db, opts) {
  const w = await shiftWindow(db, opts.businessId, opts.shift);
  return reassignWindowWork(db, { ...opts, startAt: w.start_at, endAt: w.end_at });
}


// G6R-N2 (D-2180): the linked live bookings for one visit, and the
// payee rule every staff-move path shares. A visit may move to a new
// staff member only when the linked booking's provider already is
// that member, or the booking is still pending/counter-proposed with
// no provider and the move co-sets it in the same transaction. An
// accepted booking, or a provider who is a third person, blocks with
// booking_transfer_required: the booking transfer endpoint is the
// only leg that moves an accepted payee, with customer notice.
async function linkedLiveBookings(db, businessId, appointmentId) {
  const { rows } = await db.query(
    `SELECT id, helper_id, status, converted_to_job_id, customer_id
       FROM booking_requests
      WHERE business_id=$1 AND business_appointment_id::text=$2
        AND status IN ('pending','counter_proposed','accepted')`,
    [businessId, String(appointmentId)]);
  return rows;
}

async function assertVisitPayeeMove(db, { businessId, appointmentId, toUserId }) {
  const linked = await linkedLiveBookings(db, businessId, appointmentId);
  for (const booking of linked) {
    if (booking.helper_id && String(booking.helper_id) === String(toUserId)) continue;
    if (!booking.helper_id && booking.status !== 'accepted') continue;
    fail(409, 'booking_transfer_required',
      'This visit is linked to a booking whose provider is someone else. Transfer the booking first so the customer pays the person who does the work.');
  }
  return linked;
}

// Co-set a pending linked booking's provider with the visit move, in
// the caller's transaction. Accepted bookings never reach here
// (assertVisitPayeeMove blocks them unless the provider already is
// the target).
async function coMovePendingBookingProvider(db, linked, toUserId) {
  for (const booking of linked) {
    if (!booking.helper_id && toUserId && booking.status !== 'accepted') {
      await db.query(
        `UPDATE booking_requests SET helper_id=$2, updated_at=CURRENT_TIMESTAMP
          WHERE id=$1 AND helper_id IS NULL AND status IN ('pending','counter_proposed')`,
        [booking.id, toUserId]);
    }
  }
}

module.exports = { storeBoundary, ACTIVE_MEMBER, STAFF_SQL, OPEN_STATUSES, tz, isStaff, workedAppointment, canManage, routeTarget, fitFor, shiftWindow, reassignWindowWork, reassignShiftWork, linkedLiveBookings, assertVisitPayeeMove, coMovePendingBookingProvider };
