'use strict';

// Portal review M1: clock-out premium must match payroll tierRows.
// Two 15-minute breaks do not satisfy a 30-minute meal requirement.
const { punchShowsMissedMeal, longestBreakMinutes } = require('../services/restaurantBreakAttestation');
const { businessTeamNotifications } = require('../utils/businessTeamNotificationTemplates');

const rules = { meal_break_after_minutes: 300, meal_break_duration_minutes: 30 };
const at = (min) => new Date(Date.UTC(2026, 11, 16, 12, 0) + min * 60000).toISOString();

test('two short breaks still show a missed meal', () => {
  const entry = {
    hours_worked: 6,
    breaks: [
      { started_at: at(0), ended_at: at(15) },
      { started_at: at(120), ended_at: at(135) },
    ],
  };
  expect(longestBreakMinutes(entry)).toBe(15);
  expect(punchShowsMissedMeal(entry, rules)).toBe(true);
});

test('one continuous meal break satisfies the requirement', () => {
  const entry = {
    hours_worked: 6,
    breaks: [{ started_at: at(0), ended_at: at(30) }],
  };
  expect(punchShowsMissedMeal(entry, rules)).toBe(false);
});

test('clock-out-on-break notification template covers five locales', () => {
  const tpl = businessTeamNotifications.business_clock_out_on_break;
  expect(tpl).toBeTruthy();
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    expect(tpl.title[lang]).toBeTruthy();
    expect(tpl.body[lang]).toContain('{memberName}');
    expect(tpl.body[lang]).toContain('{storeName}');
  }
});
