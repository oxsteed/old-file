'use strict';

// Group 10 Slice E (G10-31 residual, D-1429): the assignment capacity
// check is pure date arithmetic over availability rows, so it is covered
// here without the shared test database. The DB-backed assignment path is
// covered by progressiveAccessConsultantNetwork.db.test.js on the merged
// head (full-suite run).
const test = require('node:test');
const assert = require('node:assert/strict');
const { hasBookableDay } = require('../utils/consultingCapacity');

// 2026-12-06 is a Sunday. Fixed dates keep the weekday math stable.
const SUNDAY = new Date('2026-12-06T12:00:00Z');

test('hasBookableDay: no availability rows means no capacity', () => {
  assert.deepEqual(hasBookableDay({ templates: [] }, SUNDAY, 14), { bookable: false, date: null });
  assert.deepEqual(hasBookableDay({}, SUNDAY, 14), { bookable: false, date: null });
});

test('hasBookableDay: an active template for a weekday in the window books', () => {
  // Sunday template: the window starts on a Sunday.
  assert.deepEqual(
    hasBookableDay({ templates: [{ day_of_week: 0, is_active: true }] }, SUNDAY, 14),
    { bookable: true, date: '2026-12-06' },
  );
  // Monday-only template: the first bookable day is the Monday after.
  assert.deepEqual(
    hasBookableDay({ templates: [{ day_of_week: 1, is_active: true }] }, SUNDAY, 14),
    { bookable: true, date: '2026-12-07' },
  );
});

test('hasBookableDay: inactive templates do not count', () => {
  assert.deepEqual(
    hasBookableDay({ templates: [{ day_of_week: 0, is_active: false }] }, SUNDAY, 14),
    { bookable: false, date: null },
  );
});

test('hasBookableDay: a blocked date is skipped for the next open day', () => {
  assert.deepEqual(
    hasBookableDay({
      templates: [{ day_of_week: 0, is_active: true }, { day_of_week: 1, is_active: true }],
      blockedDates: ['2026-12-06'],
    }, SUNDAY, 14),
    { bookable: true, date: '2026-12-07' },
  );
});

test('hasBookableDay: an all-day exception blocks the day, and a full window blocks assignment', () => {
  assert.deepEqual(
    hasBookableDay({
      templates: [{ day_of_week: 0, is_active: true }],
      exceptions: [{ exception_date: '2026-12-06', is_available: false }],
    }, SUNDAY, 1),
    { bookable: false, date: null },
  );
  // An exception that opens the day does not remove the template's day.
  assert.deepEqual(
    hasBookableDay({
      templates: [{ day_of_week: 0, is_active: true }],
      exceptions: [{ exception_date: '2026-12-06', is_available: true }],
    }, SUNDAY, 1),
    { bookable: true, date: '2026-12-06' },
  );
});

test('hasBookableDay: Date objects from pg DATE columns normalize', () => {
  // Sunday blocked and Monday exception-blocked; the next Sunday in the
  // window is the first bookable day, proving both Date inputs parsed.
  assert.deepEqual(
    hasBookableDay({
      templates: [{ day_of_week: 0, is_active: true }, { day_of_week: 1, is_active: true }],
      blockedDates: [new Date('2026-12-06T00:00:00Z')],
      exceptions: [{ exception_date: new Date('2026-12-07T00:00:00Z'), is_available: false }],
    }, SUNDAY, 14),
    { bookable: true, date: '2026-12-13' },
  );
});
