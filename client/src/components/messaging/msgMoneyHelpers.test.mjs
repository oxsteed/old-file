import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatQuoteCountdown,
  resolveQuoteCountdownUnit,
  resolveQuoteScheduleAction,
} from './msgMoneyHelpers.js';

// D-1637 (gap g): the expiry countdown is verify-only — it was already built
// in QuoteCard (Slice E, item 44). These tests prove a live quote with a
// future validUntil renders the countdown in each unit, and an expired quote
// renders none.

const NOW = new Date('2026-12-07T12:00:00');

test('countdown: live quote days ahead yields days', () => {
  const countdown = formatQuoteCountdown('2026-12-10T12:00:00', NOW);
  assert.equal(countdown.hasDeadline, true);
  assert.equal(countdown.expired, false);
  assert.equal(countdown.days, 3);
  assert.equal(resolveQuoteCountdownUnit(countdown), 'days');
});

test('countdown: live quote hours ahead yields hours', () => {
  const countdown = formatQuoteCountdown('2026-12-07T18:30:00', NOW);
  assert.equal(countdown.hasDeadline, true);
  assert.equal(countdown.expired, false);
  assert.equal(countdown.days, 0);
  assert.equal(countdown.hours, 6);
  assert.equal(countdown.minutes, 30);
  assert.equal(resolveQuoteCountdownUnit(countdown), 'hours');
});

test('countdown: live quote minutes ahead yields minutes', () => {
  const countdown = formatQuoteCountdown('2026-12-07T12:45:00', NOW);
  assert.equal(countdown.days, 0);
  assert.equal(countdown.hours, 0);
  assert.equal(countdown.minutes, 45);
  assert.equal(resolveQuoteCountdownUnit(countdown), 'minutes');
});

test('countdown: date-only validUntil is inclusive through that day', () => {
  // The live guest quote was date-only; a quote valid "today" still counts
  // down to end of day, and one valid "tomorrow" counts a full day plus.
  const today = formatQuoteCountdown('2026-12-07', NOW);
  assert.equal(today.expired, false);
  assert.equal(today.days, 0);
  assert.equal(today.hours, 11);
  assert.equal(resolveQuoteCountdownUnit(today), 'hours');
  const tomorrow = formatQuoteCountdown('2026-12-08', NOW);
  assert.equal(tomorrow.days, 1);
  assert.equal(resolveQuoteCountdownUnit(tomorrow), 'days');
});

test('countdown: expired quote yields no countdown unit', () => {
  // The live guest quote (valid until Sep 25, 2026) is in this branch: no
  // countdown is correct behavior, and the card shows "Expired on" instead.
  const countdown = formatQuoteCountdown('2026-09-25', NOW);
  assert.equal(countdown.expired, true);
  assert.equal(countdown.hasDeadline, true);
  assert.equal(resolveQuoteCountdownUnit(countdown), null);
});

test('countdown: no validUntil or an invalid one yields no countdown', () => {
  assert.deepEqual(formatQuoteCountdown(null, NOW), {
    expired: false, hasDeadline: false, days: 0, hours: 0, minutes: 0,
  });
  assert.equal(resolveQuoteCountdownUnit(formatQuoteCountdown(null, NOW)), null);
  assert.equal(resolveQuoteCountdownUnit(formatQuoteCountdown('not-a-date', NOW)), null);
});

// D-1637: Reschedule vs Schedule decision matrix. The mockup quote card
// ("Expires in 2 days", Pay/Reschedule) is an accepted quote with a booking
// already agreed, so Reschedule is the action; Schedule covers no booking.

const base = {
  status: 'accepted',
  isProvider: false,
  readOnly: false,
  hasRescheduleHandler: true,
  hasLinkedBooking: false,
  linkedBookingLoading: false,
  linkedBookingStatus: null,
};

test('schedule action: no linked booking shows Schedule', () => {
  assert.equal(resolveQuoteScheduleAction(base), 'schedule');
});

test('schedule action: linked accepted booking shows Reschedule', () => {
  assert.equal(resolveQuoteScheduleAction({
    ...base, hasLinkedBooking: true, linkedBookingStatus: 'accepted',
  }), 'reschedule');
});

test('schedule action: linked booking still loading shows neither (no flash)', () => {
  assert.equal(resolveQuoteScheduleAction({
    ...base, hasLinkedBooking: true, linkedBookingLoading: true,
  }), null);
});

test('schedule action: linked booking fetch failed (status unknown) shows neither', () => {
  // Fail closed: a Schedule button here could only replay the existing
  // booking while toasting success. The booking card still offers Reschedule.
  assert.equal(resolveQuoteScheduleAction({
    ...base, hasLinkedBooking: true, linkedBookingLoading: false, linkedBookingStatus: null,
  }), null);
});

test('schedule action: linked pending booking shows neither (booking card owns it)', () => {
  assert.equal(resolveQuoteScheduleAction({
    ...base, hasLinkedBooking: true, linkedBookingStatus: 'pending',
  }), null);
  assert.equal(resolveQuoteScheduleAction({
    ...base, hasLinkedBooking: true, linkedBookingStatus: 'counter_proposed',
  }), null);
  assert.equal(resolveQuoteScheduleAction({
    ...base, hasLinkedBooking: true, linkedBookingStatus: 'declined',
  }), null);
});

test('schedule action: provider view shows neither', () => {
  assert.equal(resolveQuoteScheduleAction({
    ...base, isProvider: true, hasLinkedBooking: true, linkedBookingStatus: 'accepted',
  }), null);
  assert.equal(resolveQuoteScheduleAction({ ...base, isProvider: true }), null);
});

test('schedule action: non-accepted quote shows neither', () => {
  for (const status of ['sent', 'declined', 'expired', 'superseded']) {
    assert.equal(resolveQuoteScheduleAction({ ...base, status }), null);
  }
});

test('schedule action: readOnly shows neither', () => {
  assert.equal(resolveQuoteScheduleAction({ ...base, readOnly: true }), null);
});

test('schedule action: without a reschedule handler the legacy Schedule stays', () => {
  // QuoteHistoryPanel / GuestInquiryPanel omit onReschedule: even with a
  // linked accepted booking the card keeps Schedule, as before.
  assert.equal(resolveQuoteScheduleAction({
    ...base, hasRescheduleHandler: false,
  }), 'schedule');
  assert.equal(resolveQuoteScheduleAction({
    ...base, hasRescheduleHandler: false, hasLinkedBooking: true, linkedBookingStatus: 'accepted',
  }), 'schedule');
});
