'use strict';
/**
 * Portal schedule/pay checkpoint gate (D-2334..D-2336, 2026-12-19).
 * Schedule contract state machine, pay unknowns, own-scope SQL, tab
 * fold, and locale parity for the new strings.
 */
const fs = require('fs');
const path = require('path');
const {
  shiftFingerprint, expectedHours, acknowledgementState, shapeShift,
} = require('../services/restaurantPortalSchedulePay');
const { payTransparency } = require('../services/restaurantPayrollService');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const shift = {
  id: 7, shift_date: '2026-12-21', start_time: '09:00:00', end_time: '17:30:00',
  role_label: 'server', location_id: 3, published_at: '2026-12-19T12:00:00Z',
};

describe('schedule contract state machine', () => {
  test('fingerprint is stable and moves when terms move', () => {
    expect(shiftFingerprint(shift)).toBe(shiftFingerprint({ ...shift }));
    expect(shiftFingerprint({ ...shift, start_time: '10:00:00' })).not.toBe(shiftFingerprint(shift));
    expect(shiftFingerprint({ ...shift, location_id: 4 })).not.toBe(shiftFingerprint(shift));
    expect(shiftFingerprint({ ...shift, role_label: 'cook' })).not.toBe(shiftFingerprint(shift));
  });

  test('acknowledgement states', () => {
    expect(acknowledgementState(shift, [])).toBe('needs_acknowledgement');
    expect(acknowledgementState(shift, [shiftFingerprint(shift)])).toBe('acknowledged');
    const stale = shiftFingerprint({ ...shift, end_time: '18:00:00' });
    expect(acknowledgementState(shift, [stale])).toBe('changed_since_acknowledgement');
  });

  test('expected hours incl overnight, matching payroll rule', () => {
    expect(expectedHours('09:00:00', '17:30:00')).toBe(8.5);
    expect(expectedHours('22:00:00', '06:00:00')).toBe(8);
    expect(expectedHours('09:00:00', '09:00:00')).toBe(24);
    expect(expectedHours(null, '09:00:00')).toBeNull();
  });

  test('shape carries contract fields only', () => {
    const shaped = shapeShift({
      ...shift, location_name: 'Downtown', location_timezone: 'America/New_York',
      changed_after_publish: true, premium_due: true, ack_fingerprints: [],
    });
    expect(shaped.expected_hours).toBe(8.5);
    expect(shaped.changed_after_publish).toBe(true);
    expect(shaped.premium_due).toBe(true);
    expect(shaped.acknowledgement_state).toBe('needs_acknowledgement');
    expect(shaped).not.toHaveProperty('user_id');
    expect(shaped).not.toHaveProperty('notes');
  });
});

describe('pay transparency unknowns (D-2336)', () => {
  const base = {
    hours: 10, hourly_wage_cents: 1500, scheduled_hours: 12,
    unpriced_premium_hours: 0, system_closed_entries: 0,
    excluded_predictability_premium_cents: 0, tips_by_currency: { USD: {} },
  };
  test('clean estimate has no unknowns and carries rate/scheduled', () => {
    const out = payTransparency(base, 'USD');
    expect(out).toEqual({ estimate: true, hourly_wage_cents: 1500, scheduled_hours: 12, unknowns: [] });
  });
  test('every unknown is named, never zeroed', () => {
    const out = payTransparency({
      ...base, hourly_wage_cents: null, unpriced_premium_hours: 1,
      system_closed_entries: 2, excluded_predictability_premium_cents: 500,
      tips_by_currency: { USD: {}, HTG: {} },
    }, 'USD');
    expect(out.unknowns).toEqual([
      'rate_missing', 'unpriced_premium', 'system_closed_review',
      'excluded_premium_currency', 'other_currency_tips',
    ]);
    expect(out.hourly_wage_cents).toBeNull();
  });
  test('no employee is an honest empty estimate', () => {
    expect(payTransparency(null, 'USD')).toEqual({ estimate: true, unknowns: [] });
  });
  test('no hours means missing rate is not an unknown', () => {
    expect(payTransparency({ ...base, hours: 0, hourly_wage_cents: null }, 'USD').unknowns).toEqual([]);
  });
});

describe('server truth wiring', () => {
  const service = read('server/services/restaurantPortalSchedulePay.js');
  test('own published non-cancelled scope in SQL', () => {
    expect(service).toContain('s.user_id = $2');
    expect(service).toContain('s.published_at IS NOT NULL');
    expect(service).toContain('s.cancelled_at IS NULL');
    expect(service).toContain('ON CONFLICT (shift_id, user_id, shift_fingerprint) DO NOTHING');
  });
  test('routes are self-scoped and ack rejects impersonation', () => {
    const routes = read('server/routes/restaurants.js');
    expect(routes).toContain("router.get('/:restaurantId/schedule/mine', requireRestaurantAccess(), payrollReports.getMySchedule)");
    expect(routes).toContain("router.post('/:restaurantId/schedule/mine/:shiftId/acknowledge', rejectImpersonated, requireRestaurantAccess(), payrollReports.acknowledgeMyShift)");
    const controller = read('server/controllers/restaurantPayrollController.js');
    expect(controller).toContain('userId: req.user.id, locationIds: scope.location_ids');
    expect(controller).not.toContain('req.query.user_id');
  });
  test('migration is additive with fingerprint uniqueness', () => {
    const migration = read('server/migrations/20261219095300_portal_shift_acknowledgements.sql');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS business_staff_shift_acknowledgements');
    expect(migration).toContain('UNIQUE (shift_id, user_id, shift_fingerprint)');
  });
});

describe('portal shell fold (D-2335)', () => {
  const page = read('client/src/pages/food/RestaurantEmployeePortalPage.jsx');
  test('schedule tab exists, tips tab deleted, deep link aliased', () => {
    expect(page).toContain("PORTAL_TAB_IDS = ['myshift', 'schedule', 'mypay', 'availability', 'swaps']");
    expect(page).toContain("PORTAL_TAB_ALIASES = { mytips: 'mypay' }");
    expect(page).toContain('<RestaurantMySchedulePanel');
    expect(page).toContain('<RestaurantMyTipsPanel');
  });
  test('new panel has no defaultValue fallback', () => {
    expect(read('client/src/pages/food/RestaurantMySchedulePanel.jsx')).not.toContain('defaultValue');
    expect(read('client/src/pages/food/RestaurantMyPayPanel.jsx')).toContain('unknownValue');
  });
});

describe('locale parity', () => {
  const keys = [
    ['tabs', 'schedule'],
    ['schedule', 'title'], ['schedule', 'intro'], ['schedule', 'noShifts'],
    ['schedule', 'expectedHours'], ['schedule', 'acknowledge'],
    ['schedule', 'changedSinceAcknowledgement'],
    ['myPay', 'hourlyRate'], ['myPay', 'estimateNote'], ['myPay', 'unknownValue'],
    ['myPay', 'unknown', 'rate_missing'], ['myPay', 'unknown', 'other_currency_tips'],
  ];
  for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
    test(`${locale} carries every new key`, () => {
      const catalog = JSON.parse(read(`client/src/locales/${locale}.json`));
      const portal = catalog.food.employeePortal;
      for (const keyPath of keys) {
        let node = portal;
        for (const part of keyPath) node = node?.[part];
        expect(typeof node).toBe('string');
        expect(node.length).toBeGreaterThan(0);
      }
    });
  }
});
