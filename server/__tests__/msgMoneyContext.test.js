'use strict';

/**
 * Slice E (message page, items 42/46/48/50): pure money-context derivations.
 */

const {
  BOOKING_STAGES,
  deriveBookingStage,
  deriveRefundStatus,
  derivePayoutStatus,
  buildQuotePriceHistory,
  isTipEligible,
} = require('../services/msgMoneyContext');

describe('msgMoneyContext derivations', () => {
  test('booking stages are ordered quoted to completed', () => {
    expect(BOOKING_STAGES).toEqual(['quoted', 'accepted', 'scheduled', 'in_progress', 'completed']);
  });

  test('deriveBookingStage: no context gives null stage', () => {
    expect(deriveBookingStage({})).toEqual({ stage: null, index: -1 });
  });

  test('deriveBookingStage: quote only is quoted', () => {
    expect(deriveBookingStage({ hasQuote: true })).toEqual({ stage: 'quoted', index: 0 });
  });

  test('deriveBookingStage: accepted quote is accepted', () => {
    expect(deriveBookingStage({ hasQuote: true, quoteAccepted: true })).toEqual({ stage: 'accepted', index: 1 });
  });

  test('deriveBookingStage: accepted booking with a future start is scheduled', () => {
    const now = new Date('2026-12-07T10:00:00Z');
    expect(deriveBookingStage({
      hasQuote: true,
      quoteAccepted: true,
      booking: { status: 'accepted', requested_date: '2026-12-08', requested_start_time: '09:00:00' },
    }, now)).toEqual({ stage: 'scheduled', index: 2 });
  });

  test('deriveBookingStage: accepted booking whose start passed is in progress', () => {
    const now = new Date('2026-12-07T10:00:00Z');
    expect(deriveBookingStage({
      hasQuote: true,
      quoteAccepted: true,
      booking: { status: 'accepted', requested_date: '2026-12-07', requested_start_time: '09:00:00' },
    }, now)).toEqual({ stage: 'in_progress', index: 3 });
  });

  test('deriveBookingStage: completed job wins over everything', () => {
    expect(deriveBookingStage({
      hasQuote: true,
      quoteAccepted: true,
      booking: { status: 'accepted', requested_date: '2026-12-08', requested_start_time: '09:00:00' },
      jobStatus: 'completed',
    })).toEqual({ stage: 'completed', index: 4 });
  });

  test('deriveBookingStage: completed booking completes the timeline', () => {
    expect(deriveBookingStage({ booking: { status: 'completed' } })).toEqual({ stage: 'completed', index: 4 });
  });

  test('deriveRefundStatus: no refund rows is none', () => {
    expect(deriveRefundStatus({ amountCents: 5000, refundedAmountCents: 0, refunds: [] })).toBe('none');
  });

  test('deriveRefundStatus: posted refund covering the amount is refunded', () => {
    expect(deriveRefundStatus({
      amountCents: 5000,
      refundedAmountCents: 5000,
      refunds: [{ status: 'posted', amount_cents: 5000 }],
    })).toBe('refunded');
  });

  test('deriveRefundStatus: posted partial refund is partially_refunded', () => {
    expect(deriveRefundStatus({
      amountCents: 5000,
      refundedAmountCents: 2000,
      refunds: [{ status: 'posted', amount_cents: 2000 }],
    })).toBe('partially_refunded');
  });

  test('deriveRefundStatus: failed-only refund is failed', () => {
    expect(deriveRefundStatus({
      amountCents: 5000,
      refundedAmountCents: 0,
      refunds: [{ status: 'failed', amount_cents: 5000 }],
    })).toBe('failed');
  });

  test('derivePayoutStatus: pending payable, paid is marked paid, none without a row', () => {
    expect(derivePayoutStatus(null)).toEqual({ status: 'none', label: 'none' });
    expect(derivePayoutStatus({ status: 'pending' }).status).toBe('payable_created');
    expect(derivePayoutStatus({ status: 'paid', paid_at: '2026-12-06T00:00:00Z' }).status).toBe('marked_paid');
    expect(derivePayoutStatus({ status: 'void' }).status).toBe('void');
  });

  test('buildQuotePriceHistory: original vs revised with change amounts', () => {
    const history = buildQuotePriceHistory([
      { version: 2, total_cents: 18500, status: 'sent', created_at: '2026-12-06T00:00:00Z' },
      { version: 1, total_cents: 15000, status: 'superseded', created_at: '2026-12-05T00:00:00Z' },
    ]);
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({ version: 1, totalCents: 15000, isOriginal: true, changeCents: null });
    expect(history[1]).toMatchObject({ version: 2, totalCents: 18500, isLatest: true, changeCents: 3500 });
  });

  test('isTipEligible: customer with a completed booking only', () => {
    expect(isTipEligible({ isCustomer: true, hasCompletedBooking: true })).toBe(true);
    expect(isTipEligible({ isCustomer: true, hasCompletedBooking: false })).toBe(false);
    expect(isTipEligible({ isCustomer: false, hasCompletedBooking: true })).toBe(false);
  });
});
