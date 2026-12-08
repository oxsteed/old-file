/**
 * Slice E (message page, items 42/44/46): pure client helpers for the
 * money-and-booking context. Mirrors server/services/msgMoneyContext.js
 * for the values the thread renders without another round trip.
 */

export const BOOKING_STAGES = ['quoted', 'accepted', 'scheduled', 'in_progress', 'completed'];

/**
 * Split a quote valid_until into countdown parts. Date-only values are
 * inclusive through that day, matching isQuoteExpired in messengerQuotes.js.
 */
export function formatQuoteCountdown(validUntil, now = new Date()) {
  if (!validUntil) return { expired: false, hasDeadline: false, days: 0, hours: 0, minutes: 0 };
  const until = new Date(validUntil);
  if (Number.isNaN(until.getTime())) return { expired: false, hasDeadline: false, days: 0, hours: 0, minutes: 0 };
  const raw = String(validUntil);
  let deadline = until;
  if (raw.length <= 10 || /T00:00:00/.test(raw)) {
    // End of the valid day, local time.
    const [y, m, d] = raw.slice(0, 10).split('-').map(Number);
    deadline = new Date(y, (m || 1) - 1, d || 1, 23, 59, 59);
  }
  const diffMs = deadline.getTime() - now.getTime();
  if (diffMs <= 0) return { expired: true, hasDeadline: true, days: 0, hours: 0, minutes: 0 };
  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  return { expired: false, hasDeadline: true, days, hours, minutes };
}

/**
 * D-1637: which countdown unit the quote card renders, if any. Kept pure so
 * the branch QuoteCard renders is node-testable: days wins over hours, hours
 * over minutes; no deadline or an expired quote renders no countdown.
 */
export function resolveQuoteCountdownUnit(countdown) {
  if (!countdown?.hasDeadline || countdown.expired) return null;
  if (countdown.days > 0) return 'days';
  if (countdown.hours > 0) return 'hours';
  return 'minutes';
}

/**
 * D-1637: which scheduling action an accepted quote card offers, if any.
 * Reschedule is the accepted-quote scheduling action when a booking already
 * exists; Schedule covers the no-booking case. Callers without a reschedule
 * flow (history panel, guest inquiry panel) omit the handler and keep the
 * legacy Schedule button exactly as before. A linked booking that is still
 * loading, or is in a non-accepted state (pending/counter_proposed/...),
 * offers neither: the booking card owns those states, and re-running
 * Schedule would only replay the existing booking (scheduleFromQuote treats
 * a linked booking as an idempotent replay and does not move its time).
 */
export function resolveQuoteScheduleAction(input = {}) {
  const {
    status,
    isProvider = false,
    readOnly = false,
    hasRescheduleHandler = false,
    hasLinkedBooking = false,
    linkedBookingLoading = false,
    linkedBookingStatus = null,
  } = input;
  if (readOnly || isProvider || status !== 'accepted') return null;
  if (!hasRescheduleHandler) return 'schedule';
  if (!hasLinkedBooking) return 'schedule';
  if (linkedBookingLoading || !linkedBookingStatus) return null;
  if (linkedBookingStatus === 'accepted') return 'reschedule';
  return null;
}

export function deriveBookingStage(input = {}, now = new Date()) {
  const { hasQuote = false, quoteAccepted = false, booking = null, jobStatus = null } = input;
  const job = String(jobStatus || '').toLowerCase();
  const bookingStatus = String(booking?.status || '').toLowerCase();
  if (job === 'completed' || job === 'closed' || bookingStatus === 'completed') {
    return { stage: 'completed', index: 4 };
  }
  if (job === 'in_progress' || bookingStatus === 'in_progress') {
    return { stage: 'in_progress', index: 3 };
  }
  if (bookingStatus === 'accepted' || bookingStatus === 'confirmed') {
    if (booking?.requested_date && booking?.requested_start_time) {
      const start = new Date(`${booking.requested_date}T${booking.requested_start_time}`);
      if (!Number.isNaN(start.getTime()) && start.getTime() <= now.getTime()) {
        return { stage: 'in_progress', index: 3 };
      }
    }
    return { stage: 'scheduled', index: 2 };
  }
  if (quoteAccepted) return { stage: 'accepted', index: 1 };
  if (hasQuote) return { stage: 'quoted', index: 0 };
  return { stage: null, index: -1 };
}

/**
 * Same stored-data refund states as the server: chat refunds execute
 * immediately, so the line reports refunded / partially refunded / failed.
 */
export function deriveRefundStatus(input = {}) {
  const amount = Number(input.amountCents || 0);
  const refunded = Number(input.refundedAmountCents || 0);
  const refunds = Array.isArray(input.refunds) ? input.refunds : [];
  const posted = refunds.filter((r) => String(r.status || '').toLowerCase() === 'posted');
  const failed = refunds.filter((r) => String(r.status || '').toLowerCase() === 'failed');
  const postedTotal = posted.reduce((sum, r) => sum + Number(r.amount_cents || 0), 0);
  const totalRefunded = Math.max(refunded, postedTotal);
  if (posted.length > 0 || totalRefunded > 0) {
    if (amount > 0 && totalRefunded >= amount) return 'refunded';
    return 'partially_refunded';
  }
  if (failed.length > 0) return 'failed';
  return 'none';
}
