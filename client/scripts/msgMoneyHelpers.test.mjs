import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOKING_STAGES,
  formatQuoteCountdown,
  deriveBookingStage,
  deriveRefundStatus,
} from '../src/components/messaging/msgMoneyHelpers.js';

test('booking stages are ordered quoted to completed', () => {
  assert.deepEqual(BOOKING_STAGES, ['quoted', 'accepted', 'scheduled', 'in_progress', 'completed']);
});

test('quote countdown: days, hours, minutes and expiry', () => {
  const now = new Date('2026-12-07T12:00:00Z');
  const twoDays = formatQuoteCountdown('2026-12-09T12:00:00Z', now);
  assert.equal(twoDays.expired, false);
  assert.equal(twoDays.days, 2);
  assert.equal(twoDays.hours, 0);

  const hours = formatQuoteCountdown('2026-12-07T15:30:00Z', now);
  assert.equal(hours.days, 0);
  assert.equal(hours.hours, 3);
  assert.equal(hours.minutes, 30);

  const past = formatQuoteCountdown('2026-12-06T12:00:00Z', now);
  assert.equal(past.expired, true);

  const noDeadline = formatQuoteCountdown(null, now);
  assert.equal(noDeadline.hasDeadline, false);
});

test('quote countdown: date-only valid_until is inclusive through that day', () => {
  const morning = new Date('2026-12-07T08:00:00Z');
  const sameDay = formatQuoteCountdown('2026-12-07', morning);
  assert.equal(sameDay.expired, false);
  const nextDay = new Date('2026-12-08T08:00:00Z');
  assert.equal(formatQuoteCountdown('2026-12-07', nextDay).expired, true);
});

test('booking stage derivation matches the server rule', () => {
  assert.deepEqual(deriveBookingStage({}), { stage: null, index: -1 });
  assert.deepEqual(deriveBookingStage({ hasQuote: true }), { stage: 'quoted', index: 0 });
  assert.deepEqual(
    deriveBookingStage({ hasQuote: true, quoteAccepted: true, booking: { status: 'accepted', requested_date: '2026-12-08', requested_start_time: '09:00:00' } }, new Date('2026-12-07T10:00:00Z')),
    { stage: 'scheduled', index: 2 },
  );
  assert.deepEqual(deriveBookingStage({ jobStatus: 'completed' }), { stage: 'completed', index: 4 });
});

test('refund status derivation matches the server rule', () => {
  assert.equal(deriveRefundStatus({ amountCents: 5000, refundedAmountCents: 0, refunds: [] }), 'none');
  assert.equal(deriveRefundStatus({ amountCents: 5000, refundedAmountCents: 5000, refunds: [{ status: 'posted', amount_cents: 5000 }] }), 'refunded');
  assert.equal(deriveRefundStatus({ amountCents: 5000, refundedAmountCents: 2000, refunds: [{ status: 'posted', amount_cents: 2000 }] }), 'partially_refunded');
  assert.equal(deriveRefundStatus({ amountCents: 5000, refundedAmountCents: 0, refunds: [{ status: 'failed', amount_cents: 5000 }] }), 'failed');
});
