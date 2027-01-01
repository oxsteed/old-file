'use strict';

/**
 * server/services/bookingSlotEngine.js
 *
 * Pure (database-reading) function over the business booking schema.
 * Given a service + date range + optional staff filter, returns the
 * availability slots customers can book.
 *
 * Data sources:
 *   business_services             - duration_minutes, max_capacity, min_notice_hours
 *   business_service_staff        - who can perform this service
 *   business_service_availability - weekly recurring windows (per service ± per staff)
 *   business_service_blocked_times- time-bounded exclusions
 *   business_appointments         - existing bookings (taking up capacity)
 *   business_booking_rules        - business-level rules (max_advance_booking_days, etc.)
 *
 * Output shape:
 *   {
 *     service_id, service_duration_minutes, max_capacity,
 *     slots: [{ start, end, staff_id, available_capacity }]
 *   }
 *
 * Notes:
 *  - Times are returned as ISO strings in UTC; the caller renders in business TZ.
 *  - Slots are generated in `service.duration_minutes` increments.
 *  - When a service has no staff_id rows AND no service-wide (staff_id NULL)
 *    availability rows, no slots are produced.
 *  - When a service has staff but a customer doesn't specify staff_id, slots
 *    are unioned across all available staff (each slot keyed by staff_id).
 *  - Cancelled appointments (status='cancelled' or 'no_show') do not consume capacity.
 */

const pool = require('../db');
const logger = require('../utils/logger');
const { localStamp,localInstant }=require('./businessBookingClock');

const SLOT_STATUSES_BLOCKING = ['pending', 'confirmed', 'in_progress', 'completed'];

function toIso(d) { return new Date(d).toISOString(); }
function addMinutes(d, m) { return new Date(d.getTime() + m * 60000); }
function startOfDayUtc(d) {
  const x = new Date(d);
  x.setUTCHours(0, 0, 0, 0);
  return x;
}
function dayOfWeekUtc(d) {
  return new Date(d).getUTCDay();
}
function parseHmsToSeconds(timeStr) {
  // PostgreSQL TIME comes back as 'HH:MM:SS' or 'HH:MM:SS.SSS'
  const m = String(timeStr || '').match(/^(\d{2}):(\d{2}):(\d{2})/);
  if (!m) return 0;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
}
function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * Get business booking rules. Returns defaults if no row exists.
 */
async function loadBookingRules(businessId) {
  try {
    const { rows } = await pool.query(
      `SELECT min_advance_booking_hours, max_advance_booking_days,
              cancellation_allowed_hours_before, require_payment_upfront
         FROM business_booking_rules
        WHERE business_id = $1
        LIMIT 1`,
      [businessId]
    );
    return rows[0] || {
      min_advance_booking_hours: 0,
      max_advance_booking_days: 365,
      cancellation_allowed_hours_before: 24,
      require_payment_upfront: true,
    };
  } catch (err) {
    logger.warn('loadBookingRules failed; using defaults', { businessId, err: err.message });
    return {
      min_advance_booking_hours: 0,
      max_advance_booking_days: 365,
      cancellation_allowed_hours_before: 24,
      require_payment_upfront: true,
    };
  }
}

/**
 * Main entrypoint.
 *
 * @param {object} args
 * @param {number} args.businessId
 * @param {number} args.serviceId
 * @param {Date|string} args.from   - earliest slot start time (inclusive)
 * @param {Date|string} args.to     - latest slot start time (exclusive)
 * @param {string} [args.staffId]   - filter to one staff member
 * @returns {Promise<object>}
 */
async function computeSlots(args) {
  const businessId = args.businessId;
  const serviceId  = args.serviceId;
  const fromDate   = new Date(args.from);
  const toDate     = new Date(args.to);
  const staffFilter = args.staffId || null;

  if (!businessId || !serviceId) {
    return { error: 'businessId and serviceId required', slots: [] };
  }
  if (!(fromDate instanceof Date) || isNaN(fromDate) || !(toDate instanceof Date) || isNaN(toDate)) {
    return { error: 'from/to must be valid dates', slots: [] };
  }
  if (toDate <= fromDate) return { service_id: serviceId, slots: [] };

  // 1) Service row
  const svcRes = await pool.query(
    `SELECT id, business_id, duration_minutes, preparation_minutes, max_capacity,
            min_notice_hours, is_active, allow_online_booking, deleted_at, paused_at, paused_until, (SELECT COALESCE(timezone,'America/Chicago') FROM businesses WHERE id=$2) AS timezone
       FROM business_services
      WHERE id = $1 AND business_id = $2`,
    [serviceId, businessId]
  );
  const svc = svcRes.rows[0];
  if (!svc || svc.deleted_at || svc.is_active === false) {
    return { error: 'Service not bookable', slots: [] };
  }
  if (!svc.allow_online_booking || (svc.paused_at && (!svc.paused_until || new Date(svc.paused_until)>new Date()))) {
    return { error: 'Service not available for online booking', slots: [] };
  }
  const zone=svc.timezone||'UTC';
  const duration = Number(svc.duration_minutes);
  const capacity = Math.max(1, Number(svc.max_capacity) || 1);
  if (!Number.isFinite(duration) || duration <= 0) {
    return { error: 'Service has no duration configured', slots: [] };
  }

  // 2) Booking rules
  const rules = await loadBookingRules(businessId);
  const now = new Date();
  const earliest = addMinutes(now, Math.max(Number(svc.min_notice_hours)||0,Number(rules.min_advance_booking_hours)||0) * 60);
  const latest = addMinutes(now, (rules.max_advance_booking_days || 365) * 24 * 60);
  const rangeStart = fromDate < earliest ? earliest : fromDate;
  const rangeEnd   = toDate > latest ? latest : toDate;
  if (rangeEnd <= rangeStart) return { service_id: serviceId, slots: [] };

  // 3) Staff for this service (may be empty -> service-wide availability)
  const staffRes = await pool.query(
    `SELECT staff_id FROM business_service_staff
      WHERE service_id = $1 AND is_available = TRUE
        ${staffFilter ? 'AND staff_id = $2' : ''}`,
    staffFilter ? [serviceId, staffFilter] : [serviceId]
  );
  const staffIds = staffRes.rows.map(r => r.staff_id);
  // If staff filter was given but that staff isn't on the service, return nothing.
  if (staffFilter && !staffIds.length) return { service_id: serviceId, slots: [] };

  // 4) Availability windows (recurring by day_of_week)
  // Review P2-3-F12: merchants have no UI that writes per-service weekly
  // availability (zero client callers of the availability writer), so a
  // service without rows used to offer zero slots. Fall back to the
  // business's business_hours, the same source the customer slots listing
  // (getBusinessAvailableSlots) uses, instead of requiring data nobody can
  // set. allow_online_booking=FALSE above remains the explicit off switch.
  let availRes = await pool.query(
    `SELECT day_of_week, start_time, end_time, staff_id
       FROM business_service_availability
      WHERE service_id = $1 AND is_available = TRUE
        ${staffFilter ? 'AND (staff_id = $2 OR staff_id IS NULL)' : ''}`,
    staffFilter ? [serviceId, staffFilter] : [serviceId]
  );
  if (!availRes.rows.length) {
    const hoursRes = await pool.query(
      `SELECT day_of_week, start_time, end_time, NULL::uuid AS staff_id
         FROM business_hours
        WHERE business_id = $1
          AND is_closed = FALSE
          AND start_time IS NOT NULL
          AND end_time IS NOT NULL`,
      [businessId]
    );
    availRes = { rows: hoursRes.rows };
  }
  if (!availRes.rows.length) return { service_id: serviceId, slots: [],scheduleConfigured:false,service_duration_minutes:duration };

  // 5) Blocked time exclusions in range
  const blockedRes = await pool.query(
    `SELECT staff_id, start_time, end_time
       FROM business_service_blocked_times
      WHERE business_id = $1
        AND (service_id = $2 OR service_id IS NULL)
        AND end_time > $3 AND start_time < $4
        ${staffFilter ? 'AND (staff_id = $5 OR staff_id IS NULL)' : ''}`,
    staffFilter
      ? [businessId, serviceId, rangeStart.toISOString(), rangeEnd.toISOString(), staffFilter]
      : [businessId, serviceId, rangeStart.toISOString(), rangeEnd.toISOString()]
  );
  const blocks = blockedRes.rows.map(r => ({
    staff_id: r.staff_id,
    start: new Date(r.start_time),
    end:   new Date(r.end_time),
  }));

  // 6) Existing appointments in range
  const apptRes = await pool.query(
    `SELECT staff_id, start_time, end_time, status
       FROM business_appointments
      WHERE business_id = $1 AND service_id = $2
        AND end_time > $3 AND start_time < $4
        AND status = ANY($5)
`,
    [businessId, serviceId, addMinutes(rangeStart, -240).toISOString(), addMinutes(rangeEnd, 240).toISOString(), SLOT_STATUSES_BLOCKING]
  );
  const appointments = apptRes.rows.map(r => ({
    staff_id: r.staff_id,
    start: new Date(r.start_time),
    end:   new Date(r.end_time),
  }));

  // Review P1-195: business services get between-appointment turnaround.
  // The owner-set preparation_minutes (stored but never applied) pads every
  // existing appointment on both sides.
  const bufferMs = Math.max(0, Math.min(240, Number(svc.preparation_minutes) || 0)) * 60000;

  // Review P1-192: staff are people on other surfaces too. Their helper
  // appointments, personal time off, Direct visits and this business's other
  // services' appointments block them here.
  const staffBusy = [];
  // Review P1-193: when a staff member has shifts in the range, they are only
  // bookable inside those shifts.
  const shiftsByStaff = new Map();
  if (staffIds.length) {
    const { loadCrossSurfaceBusy } = require('./crossSurfaceBusy');
    const [cross, otherServices, shifts] = await Promise.all([
      loadCrossSurfaceBusy(staffIds, addMinutes(rangeStart, -240), addMinutes(rangeEnd, 240), { exclude: ['business'] }),
      pool.query(
        `SELECT staff_id::text AS staff_id, start_time, end_time
           FROM business_appointments
          WHERE staff_id = ANY($1::uuid[]) AND service_id <> $2
            AND status = ANY($5)
            AND end_time > $3 AND start_time < $4`,
        [staffIds, serviceId, addMinutes(rangeStart, -240).toISOString(), addMinutes(rangeEnd, 240).toISOString(), SLOT_STATUSES_BLOCKING]
      ),
      pool.query(
        `SELECT user_id::text AS user_id, shift_date::text AS shift_date, start_time, end_time
           FROM business_staff_shifts
          WHERE business_id = $1 AND user_id = ANY($2::uuid[])
            AND shift_date BETWEEN $3::date AND $4::date
            -- S-04: unpublished drafts are plans, not commitments; they do
            -- not block customer bookings until a manager publishes them.
            -- A cancelled shift is not a commitment either.
            AND published_at IS NOT NULL AND cancelled_at IS NULL`,
        [businessId, staffIds, localStamp(addMinutes(rangeStart,-1440),zone).slice(0,10), localStamp(rangeEnd,zone).slice(0,10)]
      ),
    ]);
    for (const c of cross) staffBusy.push({ staff_id: c.userId, start: c.startsAt, end: c.endsAt });
    for (const r of (otherServices.rows || [])) staffBusy.push({ staff_id: r.staff_id, start: new Date(r.start_time), end: new Date(r.end_time) });
    for (const r of (shifts.rows || [])) {
      const list = shiftsByStaff.get(r.user_id) || [];
      const next=new Date(Date.parse(r.shift_date+'T00:00:00Z')+86400000).toISOString().slice(0,10);
      const overnight=parseHmsToSeconds(r.end_time)<=parseHmsToSeconds(r.start_time);
      try{const start=localInstant(r.shift_date+'T'+r.start_time,zone).getTime();
      const end=localInstant((overnight?next:r.shift_date)+'T'+r.end_time,zone).getTime();
      list.push({start,end});}catch{/* Ambiguous/nonexistent shift must not advertise a guessed appointment. */}
      shiftsByStaff.set(r.user_id, list);
    }
  }
  function staffUnavailable(staffId, slotStart, slotEnd) {
    if (!staffId) return false;
    const key = String(staffId);
    const shifts = shiftsByStaff.get(key);
    if (shifts && !shifts.some((sh) => sh.start <= slotStart.getTime() && sh.end >= slotEnd.getTime())) return true;
    return staffBusy.concat(appointments).some((b) => String(b.staff_id) === key
      && overlaps(new Date(slotStart.getTime() - bufferMs), new Date(slotEnd.getTime() + bufferMs), b.start, b.end));
  }

  // Pick which "actors" we'll generate slots for.
  // If service has staff: per-staff slots.
  // Else: service-wide slots (staff_id = null).
  const actors = staffIds.length ? staffIds : [null];

  function blockedFor(staffId, slotStart, slotEnd) {
    for (const b of blocks) {
      // Block applies if staff matches OR block.staff_id is null (service-wide block)
      if (b.staff_id && staffId && b.staff_id !== staffId) continue;
      if (overlaps(slotStart, slotEnd, b.start, b.end)) return true;
    }
    return false;
  }
  function consumedCapacity(staffId, slotStart, slotEnd) {
    let n = 0;
    for (const a of appointments) {
      // Capacity is shared across the service; staff-level conflict is separate.
      if (overlaps(new Date(slotStart.getTime() - bufferMs), new Date(slotEnd.getTime() + bufferMs), a.start, a.end)) n++;
    }
    return n;
  }

  // Pre-bucket availability windows by (actor, day_of_week)
  const availByActorDay = new Map(); // key: `${actor||'_'}|${dow}` -> [{startSec, endSec}]
  for (const row of availRes.rows) {
    const actorKeys = [];
    if (row.staff_id) actorKeys.push(row.staff_id);
    else actorKeys.push(null);
    for (const ak of actorKeys) {
      const k = `${ak == null ? '_' : ak}|${row.day_of_week}`;
      if (!availByActorDay.has(k)) availByActorDay.set(k, []);
      availByActorDay.get(k).push({
        startSec: parseHmsToSeconds(row.start_time),
        endSec:   parseHmsToSeconds(row.end_time),
      });
    }
  }

  // 7) Generate slots day-by-day for each actor
  const slots = [];
  const localFirst=new Date(localStamp(rangeStart,zone).slice(0,10)+'T00:00:00Z');
  const localLast=new Date(localStamp(rangeEnd,zone).slice(0,10)+'T00:00:00Z');
  const step=args.incrementMinutes===30?30:duration;
  for (let day=localFirst; day<=localLast; day=addMinutes(day,1440)) {
    const dow = dayOfWeekUtc(day);
    for (const actor of actors) {
      const keyExact = `${actor == null ? '_' : actor}|${dow}`;
      const keyWide  = `_|${dow}`;
      const windows = (availByActorDay.get(keyExact) || []).concat(
        actor != null ? (availByActorDay.get(keyWide) || []) : []
      );
      if (!windows.length) continue;
      for (const w of windows) {
        for (let sec = w.startSec; sec + duration * 60 <= w.endSec; sec += step * 60) {
          let slotStart,slotEnd;
          try{slotStart=localInstant(new Date(day.getTime()+sec*1000).toISOString().slice(0,19),zone);
            slotEnd=localInstant(new Date(day.getTime()+(sec+duration*60)*1000).toISOString().slice(0,19),zone);
          }catch{continue;}
          if(slotEnd-slotStart!==duration*60000)continue;
          if (slotStart < rangeStart) continue;
          if (slotEnd > rangeEnd) break;
          const taken=consumedCapacity(actor,slotStart,slotEnd);
          const available=!blockedFor(actor,slotStart,slotEnd)&&!staffUnavailable(actor,slotStart,slotEnd)&&taken<capacity;
          if(!available&&!args.includeUnavailable)continue;
          slots.push({
            start: toIso(slotStart),
            end:   toIso(slotEnd),
            staff_id: actor,
            available_capacity: available?capacity-taken:0,
          });
        }
      }
    }
  }

  slots.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));

  return {
    service_id: serviceId,
    service_duration_minutes: duration,
    scheduleConfigured:true,
    max_capacity: capacity,
    rules: {
      min_advance_booking_hours: rules.min_advance_booking_hours,
      max_advance_booking_days:  rules.max_advance_booking_days,
    },
    slots,
  };
}

/**
 * Returns appointments union availability blocks for a business in a date range,
 * for use by the business workspace calendar view.
 */
async function getBusinessCalendar(businessId, fromIso, toIso, staffId = null) {
  const [appts, blocks] = await Promise.all([
    pool.query(
      `SELECT a.id, a.service_id, a.staff_id, a.customer_id,
              a.customer_name, a.customer_email, a.status,
              a.start_time, a.end_time, a.payment_status,
              a.base_price_cents, a.final_price_cents, a.cancellation_fee_cents,
              a.customer_phone, a.customer_notes,
              s.name AS service_name
         FROM business_appointments a
         LEFT JOIN business_services s ON s.id = a.service_id
        WHERE a.business_id = $1
          AND a.end_time > $2 AND a.start_time < $3
          AND ($4::uuid IS NULL OR a.staff_id = $4)`,
      [businessId, fromIso, toIso, staffId]
    ),
    pool.query(
      `SELECT id, service_id, staff_id, start_time, end_time, reason
         FROM business_service_blocked_times
        WHERE business_id = $1
          AND end_time > $2 AND start_time < $3
          AND ($4::uuid IS NULL OR staff_id = $4 OR staff_id IS NULL)`,
      [businessId, fromIso, toIso, staffId]
    ),
  ]);
  return {
    appointments: appts.rows,
    blocks: blocks.rows,
  };
}

module.exports = { computeSlots, getBusinessCalendar, loadBookingRules };
