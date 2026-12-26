'use strict';

// Group 11 audit fix batch (2026-12-13): shared rental lifecycle rules.
// Flippable decisions (coordinator allocates decision numbers):
// - A pending booking request expires after 72 hours without owner
//   approval, or once its start date has passed, whichever comes first.
// - A single booking may span at most 90 days (start to end), matching
//   the existing 90-day extension cap.
// - Pickup condition reports and checkout acknowledgment are only valid
//   from one day before the start date through one day after the end
//   date, so condition evidence cannot predate the rental by weeks.
// - Cancellation is forbidden once checkout is acknowledged, and for a
//   payment-confirmed booking once the rental period has begun (start
//   date reached); those bookings route to return or escalation.
// - A booking can only be marked returned once its start date is reached.
// - Slice 3 LOWs: scheduled maintenance blocks (not merely warns on) any
//   booking, extension, reschedule or alternative that overlaps it.
// - A tool with an open damage claim or unresolved missing accessories is
//   auto-held from browse and booking until resolved (fail closed).
// - A return reschedule may move the return at most 90 days past the
//   current end date, mirroring the extension cap.
// - Evidence is capped at 50 photos per booking; escalations are capped
//   at one open thread per booking per party.

const PENDING_BOOKING_TTL_HOURS = 72;
// G11S-A8 (D-2452): the same 72-hour clock runs after owner approval
// (approved but never invoiced) and after invoicing (invoice sent but
// never paid, with no payment proof submitted). Either state otherwise
// blocks the calendar forever.
const APPROVED_UNINVOICED_TTL_HOURS = 72;
const INVOICE_SENT_TTL_HOURS = 72;
const MAX_RENTAL_DAYS = 90;
const CHECKOUT_EARLY_GRACE_DAYS = 1;
const CHECKOUT_LATE_GRACE_DAYS = 1;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RESCHEDULE_EXTENSION_DAYS = 90;
const MAX_EVIDENCE_PER_BOOKING = 50;
const ESCALATION_BOOKING_STATUSES = ['pending', 'invoice_sent', 'payment_confirmed', 'returned', 'completed', 'cancelled'];
const TERMS_ACCEPT_BOOKING_STATUSES = ['pending', 'invoice_sent', 'payment_confirmed', 'returned'];
const EVIDENCE_BOOKING_STATUSES = ['payment_confirmed', 'returned', 'completed'];

function dateOnlyString(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function todayUtcString(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

function addDays(dateString, days) {
  const base = Date.parse(`${dateString}T00:00:00.000Z`);
  if (!Number.isFinite(base)) return null;
  return new Date(base + days * DAY_MS).toISOString().slice(0, 10);
}

// Returns null when valid, otherwise { field, message }.
function validateBookingDates(startDate, endDate, now = new Date()) {
  const start = dateOnlyString(startDate);
  const end = dateOnlyString(endDate);
  if (!start || !end) return { field: 'startDate', message: 'Invalid date' };
  if (end <= start) return { field: 'endDate', message: 'Must be after startDate' };
  if (start < todayUtcString(now)) {
    return { field: 'startDate', message: 'Start date cannot be in the past' };
  }
  const spanDays = Math.round((Date.parse(`${end}T00:00:00.000Z`) - Date.parse(`${start}T00:00:00.000Z`)) / DAY_MS);
  if (spanDays > MAX_RENTAL_DAYS) {
    return { field: 'endDate', message: `A rental can be at most ${MAX_RENTAL_DAYS} days` };
  }
  return null;
}

function isPendingExpired(booking, now = new Date()) {
  if (!booking || !['pending', 'invoice_sent'].includes(booking.status)) return false;
  // G11S-A8 (D-2452): expiry covers every unpaid pre-rental state, not
  // only an unapproved request. A start date in the past expires any of
  // them: the rental can no longer begin as booked. An invoice with
  // payment proof submitted never expires here; the owner confirming
  // receipt late must not lose a paid booking.
  if (booking.status === 'invoice_sent' && booking.payment_proof_submitted_at) return false;
  const start = dateOnlyString(booking.start_date);
  if (start && start < todayUtcString(now)) return true;
  const ttlMs = (hours) => hours * 60 * 60 * 1000;
  const ageMs = (value) => {
    const at = value ? new Date(value).getTime() : NaN;
    return Number.isFinite(at) ? now.getTime() - at : null;
  };
  if (booking.status === 'invoice_sent') {
    const age = ageMs(booking.invoice_sent_at);
    return age !== null && age >= ttlMs(INVOICE_SENT_TTL_HOURS);
  }
  if (booking.owner_approval === 'approved') {
    const age = ageMs(booking.owner_approval_at);
    return age !== null && age >= ttlMs(APPROVED_UNINVOICED_TTL_HOURS);
  }
  if (booking.owner_approval && booking.owner_approval !== 'pending') return false;
  const age = ageMs(booking.created_at);
  return age !== null && age >= ttlMs(PENDING_BOOKING_TTL_HOURS);
}

// Lazily expire stale pending bookings. `queryable` is a pg pool or a
// transaction client. Scope with toolId and/or bookingId when the caller
// only needs one listing or booking freed. Returns the expired rows so
// the caller can notify both parties after any transaction commits.
// The status CHECK gains 'expired' in migration 20261213031000.
async function expireStalePendingBookings(queryable, { toolId = null, bookingId = null } = {}) {
  const params = [PENDING_BOOKING_TTL_HOURS];
  let scope = '';
  if (toolId != null) { params.push(toolId); scope += ` AND tool_id = $${params.length}`; }
  if (bookingId != null) { params.push(bookingId); scope += ` AND id = $${params.length}`; }
  // G11S-A8 (D-2452): mirror isPendingExpired in SQL. All three TTLs
  // are 72 hours today, so one interval parameter serves every leg;
  // the constants above are the flippable record if they diverge.
  const { rows } = await queryable.query(
    `UPDATE tool_rentals_bookings b
        SET status = 'expired', expired_at = NOW()
      WHERE (
        (b.status = 'pending'
          AND (b.start_date < CURRENT_DATE
               OR (COALESCE(b.owner_approval, 'pending') = 'pending'
                   AND b.created_at <= NOW() - ($1 || ' hours')::interval)
               OR (b.owner_approval = 'approved'
                   AND b.owner_approval_at IS NOT NULL
                   AND b.owner_approval_at <= NOW() - ($1 || ' hours')::interval)))
        OR (b.status = 'invoice_sent'
          AND (b.start_date < CURRENT_DATE
               OR (b.invoice_sent_at IS NOT NULL
                   AND b.invoice_sent_at <= NOW() - ($1 || ' hours')::interval))
          AND NOT EXISTS (
            SELECT 1 FROM tool_rental_invoices inv
             WHERE inv.booking_id = b.id
               AND inv.payment_proof_submitted_at IS NOT NULL))
      )
        ${scope.replace('tool_id', 'b.tool_id').replace(' id =', ' b.id =')}
      RETURNING b.id, b.tool_id, b.customer_id, b.owner_id, b.status, b.start_date, b.end_date`,
    params,
  );
  return rows;
}

async function notifyExpiredBookings(expiredRows) {
  if (!expiredRows || !expiredRows.length) return;
  const { notifyRental } = require('./toolRentalNotifications');
  for (const booking of expiredRows) {
    for (const userId of [booking.customer_id, booking.owner_id]) {
      await notifyRental({
        userId,
        type: 'tool_rental_booking_expired',
        bookingId: booking.id,
        eventKey: `expired:${booking.id}`,
      });
    }
  }
}

function checkoutWindowOpen(booking, now = new Date()) {
  const start = dateOnlyString(booking?.start_date);
  const end = dateOnlyString(booking?.end_date);
  if (!start || !end) return false;
  const today = todayUtcString(now);
  return today >= addDays(start, -CHECKOUT_EARLY_GRACE_DAYS)
    && today <= addDays(end, CHECKOUT_LATE_GRACE_DAYS);
}

// Returns null when cancellation is allowed, otherwise a reason code.
function cancelBlockReason(booking, now = new Date()) {
  if (!booking) return 'state_conflict';
  if (booking.checkout_acknowledged_at) return 'checkout_acknowledged';
  const start = dateOnlyString(booking.start_date);
  if (booking.status === 'payment_confirmed' && start && todayUtcString(now) >= start) {
    return 'rental_started';
  }
  return null;
}

function returnAllowed(booking, now = new Date()) {
  const start = dateOnlyString(booking?.start_date);
  return Boolean(start) && todayUtcString(now) >= start;
}

// G11R-A1: exact pickup coordinates never ride a public or shared
// listing payload. Distance (when the caller asked for it) is computed
// in SQL and stays; city and state stay. The owner read (GET /me) and
// the confirmed-renter booking view are the only surfaces that reveal
// the coordinates.
function stripPublicToolLocation(row) {
  if (!row || typeof row !== 'object') return row;
  const { location_lat, location_lng, ...rest } = row;
  void location_lat;
  void location_lng;
  return rest;
}

// G11R-A7: activation mirrors every browse gate, with a machine reason
// so the owner UI can say exactly what keeps the listing unpublished.
function deriveActivation({ tool = {}, grantAllowed = true, emailVerified = true, onboardingCompleted = true, paymentConfigured = true, damageHold = false } = {}) {
  if (tool.moderation_hold === true) return { status: 'blocked_hold', reason: 'moderation_hold' };
  // G11S-A2: browse hides damage-held tools, so activation must say so
  // instead of reading published while no bookings can arrive.
  if (damageHold === true || tool.damage_hold === true) return { status: 'blocked_hold', reason: 'damage_hold' };
  if (!grantAllowed) return { status: 'blocked_access', reason: 'owner_access' };
  if (emailVerified !== true) return { status: 'blocked_setup', reason: 'email_not_verified' };
  if (onboardingCompleted !== true) return { status: 'blocked_setup', reason: 'onboarding_incomplete' };
  if (tool.is_available === false) return { status: 'unavailable', reason: 'turned_off' };
  if (!paymentConfigured) return { status: 'blocked_setup', reason: 'payment_method_missing' };
  return { status: 'published', reason: null };
}


// G11-B4 (D-611): a paid rental ending before database today is
// physically out until the return is recorded. End date equal to today
// is not overdue. Shared by public browse, alternatives and calendar.
function overdueUnreturnedSql(toolExpr) {
  return `EXISTS (
    SELECT 1 FROM tool_rentals_bookings b
     WHERE b.tool_id = ${toolExpr}
       AND b.status = 'payment_confirmed'
       AND b.end_date < CURRENT_DATE
  )`;
}

// G11R-B6: a scheduled (not completed/cancelled) maintenance day inside
// the requested range blocks it. `toolExpr` is the SQL expression for the
// tool id; start/end are parameter placeholders or expressions.
function maintenanceOverlapSql(toolExpr, startExpr, endExpr) {
  return `EXISTS (
    SELECT 1 FROM tool_rental_maintenance_events me
     WHERE me.tool_id = ${toolExpr}
       AND me.status = 'scheduled'
       AND me.scheduled_date >= ${startExpr}
       AND me.scheduled_date <= ${endExpr}
  )`;
}

// G11R-B12: auto-hold while a damage claim is open or missing
// accessories are unresolved for any booking of this tool. The toggle
// checklist (595) still gates turning a listing back on; this closes
// the never-toggled-off bypass on browse, public detail, alternatives
// and booking creation.
function unresolvedDamageHoldSql(toolExpr) {
  return `(EXISTS (
    SELECT 1 FROM tool_rental_damage_claims c
     WHERE c.tool_id = ${toolExpr} AND c.status = 'open'
  ) OR EXISTS (
    SELECT 1 FROM equipment_missing_accessories m
      JOIN equipment_reports r ON r.id = m.report_id
      JOIN tool_rentals_bookings b ON b.id = r.booking_id
     WHERE b.tool_id = ${toolExpr} AND m.resolved_at IS NULL
  ))`;
}

// G11R-B7: a proposed return date must be today or later, after the
// start, and at most 90 days past the current end date. Returns null
// when valid, otherwise a message. Used at propose and at approve, so a
// proposal that ages past its date cannot move end_date into the past.
function validateRescheduleDate({ proposedEndDate, startDate, currentEndDate }, now = new Date()) {
  const proposed = dateOnlyString(proposedEndDate);
  const start = dateOnlyString(startDate);
  const currentEnd = dateOnlyString(currentEndDate);
  if (!proposed) return 'Proposed return date is required and must be a valid date';
  if (proposed < todayUtcString(now)) return 'The new return date cannot be in the past';
  if (start && proposed <= start) return 'The new return date must be after the pickup date';
  if (currentEnd && proposed > addDays(currentEnd, MAX_RESCHEDULE_EXTENSION_DAYS)) {
    return `The new return date can be at most ${MAX_RESCHEDULE_EXTENSION_DAYS} days after the current return date`;
  }
  return null;
}

// G11R-A9: a listing timezone must be a real IANA zone; anything else is
// honestly null rather than a guessed zone.
function validTimezone(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const zone = value.trim();
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch { return null; }
}

// G11R-A11: paging is clamped, never passed raw to SQL (a negative
// limit/offset is a Postgres error, not a page).
function clampPaging(limit, offset, { defaultLimit = 30, maxLimit = 100 } = {}) {
  const parsedLimit = parseInt(limit, 10);
  const parsedOffset = parseInt(offset, 10);
  return {
    limit: Number.isFinite(parsedLimit) ? Math.min(Math.max(1, parsedLimit), maxLimit) : defaultLimit,
    offset: Number.isFinite(parsedOffset) ? Math.max(0, parsedOffset) : 0,
  };
}

// G11S-A6 (D-2455): the appointment both parties see. The timezone is
// the one frozen in the agreement snapshot at booking time, never the
// viewer's zone, and owner_confirmed is true only while the owner
// approval stands on a live booking. A pickup time without owner
// confirmation reads as awaiting, not as a made appointment.
function deriveAppointment(booking = {}) {
  const rental = booking.agreement_snapshot?.rental || {};
  const live = ['pending', 'invoice_sent', 'payment_confirmed'].includes(booking.status);
  return {
    pickup_time: booking.pickup_time || rental.pickupTime || null,
    return_time: booking.return_time || rental.returnTime || null,
    arrange_in_chat: rental.pickupArrangeInChat === true,
    timezone: validTimezone(rental.pickupTimezone),
    owner_confirmed: live && booking.owner_approval === 'approved',
    owner_approval: booking.owner_approval || 'pending',
  };
}

module.exports = {
  PENDING_BOOKING_TTL_HOURS,
  APPROVED_UNINVOICED_TTL_HOURS,
  INVOICE_SENT_TTL_HOURS,
  MAX_RENTAL_DAYS,
  CHECKOUT_EARLY_GRACE_DAYS,
  CHECKOUT_LATE_GRACE_DAYS,
  dateOnlyString,
  todayUtcString,
  validateBookingDates,
  isPendingExpired,
  expireStalePendingBookings,
  notifyExpiredBookings,
  checkoutWindowOpen,
  cancelBlockReason,
  returnAllowed,
  stripPublicToolLocation,
  deriveActivation,
  MAX_RESCHEDULE_EXTENSION_DAYS,
  MAX_EVIDENCE_PER_BOOKING,
  ESCALATION_BOOKING_STATUSES,
  TERMS_ACCEPT_BOOKING_STATUSES,
  EVIDENCE_BOOKING_STATUSES,
  maintenanceOverlapSql,
  overdueUnreturnedSql,
  unresolvedDamageHoldSql,
  validateRescheduleDate,
  validTimezone,
  deriveAppointment,
  clampPaging,
  addDays,
};
