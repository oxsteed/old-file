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

const PENDING_BOOKING_TTL_HOURS = 72;
const MAX_RENTAL_DAYS = 90;
const CHECKOUT_EARLY_GRACE_DAYS = 1;
const CHECKOUT_LATE_GRACE_DAYS = 1;
const DAY_MS = 24 * 60 * 60 * 1000;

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
  if (!booking || booking.status !== 'pending') return false;
  // An approved-but-uninvoiced request is still pending; the owner has
  // acted, so the request TTL no longer applies. A start date in the
  // past still expires it: the rental can no longer begin as booked.
  const start = dateOnlyString(booking.start_date);
  if (start && start < todayUtcString(now)) return true;
  if (booking.owner_approval && booking.owner_approval !== 'pending') return false;
  const created = booking.created_at ? new Date(booking.created_at).getTime() : NaN;
  if (!Number.isFinite(created)) return false;
  return now.getTime() - created >= PENDING_BOOKING_TTL_HOURS * 60 * 60 * 1000;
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
  const { rows } = await queryable.query(
    `UPDATE tool_rentals_bookings
        SET status = 'expired', expired_at = NOW()
      WHERE status = 'pending'
        AND (start_date < CURRENT_DATE
             OR (COALESCE(owner_approval, 'pending') = 'pending'
                 AND created_at <= NOW() - ($1 || ' hours')::interval))
        ${scope}
      RETURNING id, tool_id, customer_id, owner_id, status, start_date, end_date`,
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
function deriveActivation({ tool = {}, grantAllowed = true, emailVerified = true, onboardingCompleted = true, paymentConfigured = true } = {}) {
  if (tool.moderation_hold === true) return { status: 'blocked_hold', reason: 'moderation_hold' };
  if (!grantAllowed) return { status: 'blocked_access', reason: 'owner_access' };
  if (emailVerified !== true) return { status: 'blocked_setup', reason: 'email_not_verified' };
  if (onboardingCompleted !== true) return { status: 'blocked_setup', reason: 'onboarding_incomplete' };
  if (tool.is_available === false) return { status: 'unavailable', reason: 'turned_off' };
  if (!paymentConfigured) return { status: 'blocked_setup', reason: 'payment_method_missing' };
  return { status: 'published', reason: null };
}

module.exports = {
  PENDING_BOOKING_TTL_HOURS,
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
};
