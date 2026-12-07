'use strict';

/**
 * Slice E (message page, items 42/46/48/50): pure derivations for the
 * money-and-booking context shown in chat. No I/O here so the rules are
 * unit-testable without a database.
 */

const BOOKING_STAGES = ['quoted', 'accepted', 'scheduled', 'in_progress', 'completed'];

/**
 * Derive the booking timeline stage from the thread's quote, booking-request
 * and job state. Precedence is completion first, then in-progress, then
 * scheduled, accepted, quoted. An accepted booking whose start time has
 * passed counts as in progress.
 *
 * @param {{ hasQuote?: boolean, quoteAccepted?: boolean, booking?: { status?: string, requested_date?: string, requested_start_time?: string } | null, jobStatus?: string | null }} input
 * @param {Date} [now]
 */
function deriveBookingStage(input = {}, now = new Date()) {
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
  if (quoteAccepted || bookingStatus === 'accepted') {
    return { stage: 'accepted', index: 1 };
  }
  if (hasQuote || quoteAccepted) {
    return { stage: 'quoted', index: 0 };
  }
  return { stage: null, index: -1 };
}

/**
 * Derive the refund status line for a payment request from stored refund
 * data. Chat refunds execute immediately (provider-only), so there is no
 * requested/approved workflow to report; the stored states are posted and
 * failed rows in chat_credit_refunds plus the request's refunded total.
 *
 * @param {{ amountCents?: number, refundedAmountCents?: number, refunds?: Array<{ status?: string, amount_cents?: number }> }} input
 */
function deriveRefundStatus(input = {}) {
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

/**
 * Map a consulting_session_payouts row to the provider payout line.
 * Display-only: pending means the payable was created by session
 * completion, paid means an admin marked it paid.
 */
function derivePayoutStatus(payout) {
  if (!payout) return { status: 'none', label: 'none' };
  const status = String(payout.status || '').toLowerCase();
  if (status === 'paid') return { status: 'marked_paid', label: 'marked_paid', paidAt: payout.paid_at || null };
  if (status === 'void') return { status: 'void', label: 'void' };
  return { status: 'payable_created', label: 'payable_created', createdAt: payout.created_at || null };
}

/**
 * Sort a quote version chain oldest-first and annotate each version with
 * the change versus the previous version (original vs revised amounts).
 */
function buildQuotePriceHistory(rows = []) {
  const sorted = [...rows]
    .filter(Boolean)
    .sort((a, b) => {
      const va = Number(a.version || 0);
      const vb = Number(b.version || 0);
      if (va !== vb) return va - vb;
      return new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
    });
  return sorted.map((row, index) => {
    const totalCents = Number(row.total_cents || 0);
    const previous = index > 0 ? Number(sorted[index - 1].total_cents || 0) : null;
    return {
      version: Number(row.version || index + 1),
      totalCents,
      status: row.status || null,
      createdAt: row.created_at || null,
      changeCents: previous == null ? null : totalCents - previous,
      isOriginal: index === 0,
      isLatest: index === sorted.length - 1,
    };
  });
}

function isTipEligible({ isCustomer = false, hasCompletedBooking = false } = {}) {
  return Boolean(isCustomer && hasCompletedBooking);
}

module.exports = {
  BOOKING_STAGES,
  deriveBookingStage,
  deriveRefundStatus,
  derivePayoutStatus,
  buildQuotePriceHistory,
  isTipEligible,
};
