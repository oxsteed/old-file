'use strict';
/**
 * Portal Phase 3 remainder gate (D-2600..D-2604, 2026-12-22):
 * immutable published shift versions, version-bound acknowledgement,
 * manager queue, swap validation against the version, tip pool
 * formula display, estimate-versus-final diff, five-locale keys.
 */
const fs = require('fs');
const path = require('path');
const { shapeShift, acknowledgementState, shiftFingerprint } = require('../services/restaurantPortalSchedulePay');
const { tipPoolFormula, estimateFinalDiff } = require('../services/restaurantPayrollService');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('immutable version migration (D-2600)', () => {
  const migration = read('server/migrations/20261222210000_portal_schedule_versions.sql');
  test('trigger captures publish and term changes, versions reject update', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS business_staff_shift_versions');
    expect(migration).toContain('AFTER INSERT OR UPDATE ON business_staff_shifts');
    expect(migration).toContain("RAISE EXCEPTION 'business_staff_shift_versions are immutable'");
    expect(migration).toContain('UNIQUE (shift_id, version_number)');
    expect(migration).toContain("'backfill'");
    expect(migration).toContain('hourly_wage_cents');
    expect(migration).toContain('jurisdiction_code');
    expect(migration).toContain('rule_snapshot');
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS shift_version_id');
  });
  test('fingerprint format matches the JS contract', () => {
    expect(migration).toContain("to_char(NEW.start_time, 'HH24:MI')");
    const shift = {
      shift_date: '2026-12-23', start_time: '09:00:00', end_time: '17:00:00',
      role_label: 'server', location_id: 3,
    };
    expect(shiftFingerprint(shift)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('version-bound acknowledgement and queue (D-2601)', () => {
  const service = read('server/services/restaurantPortalSchedulePay.js');
  test('ack binds the matching version, queue is scoped and capped', () => {
    expect(service).toContain('shift_version_id');
    expect(service).toContain('WHERE shift_id = $1 AND shift_fingerprint = $2');
    expect(service).toContain('getAcknowledgementQueue');
    expect(service).toContain('truncated');
    expect(service).toContain('s.published_at IS NOT NULL');
  });
  test('route and payroll.manage gate', () => {
    expect(read('server/routes/restaurants.js')).toContain(
      "router.get('/:restaurantId/schedule/acknowledgements', requireRestaurantAccess(), payrollReports.getScheduleAcknowledgementQueue)"
    );
    const controller = read('server/controllers/restaurantPayrollController.js');
    const queue = controller.slice(controller.indexOf('getScheduleAcknowledgementQueue'));
    expect(queue).toContain('requirePayrollManage');
    expect(queue).toContain('scope.location_ids');
  });
  test('shape carries version truth, unknown rate stays null', () => {
    const shaped = shapeShift({
      id: 1, shift_date: '2026-12-23', start_time: '09:00:00', end_time: '17:00:00',
      role_label: 'server', location_id: 3, ack_fingerprints: [],
      version_number: 2, version_source: 'edited',
      version_hourly_wage_cents: null, version_currency_code: 'USD',
      version_jurisdiction_code: 'US-NYC',
    });
    expect(shaped.version_number).toBe(2);
    expect(shaped.hourly_wage_cents).toBeNull();
    expect(shaped.jurisdiction_code).toBe('US-NYC');
    expect(acknowledgementState(shaped, [])).toBe('needs_acknowledgement');
  });
});

describe('swap and pickup validation against version (D-2602)', () => {
  test('both reassignment paths fail closed on stale version', () => {
    expect(read('server/controllers/businessStaffScheduleController.js'))
      .toContain('assertShiftVersionCurrent(client, swap.shift_id)');
    expect(read('server/services/businessOwner/workCommsService.js'))
      .toContain('assertShiftVersionCurrent(db, r.shift_id)');
    const service = read('server/services/restaurantPortalSchedulePay.js');
    expect(service).toContain("code: 'shift_version_missing'");
    expect(service).toContain("code: 'shift_version_stale'");
  });
});

describe('tip pool formula and estimate-final diff (D-2603, D-2604)', () => {
  test('formula is exact, never summarized away', () => {
    expect(tipPoolFormula({
      pooling_enabled: true, source: 'location',
      tip_out_rules: [{ target_type: 'role', target_key: 'cook', percent_bps: 1000, weight_basis: 'hours' }],
    })).toEqual({
      pooling_enabled: true, source: 'location',
      rules: [{ target_type: 'role', target_key: 'cook', percent_bps: 1000, weight_basis: 'hours' }],
    });
    expect(tipPoolFormula(null)).toEqual({ pooling_enabled: false, rules: [], source: null });
  });
  test('diff lines carry estimate, final, difference; unknown stays null', () => {
    const lines = estimateFinalDiff(
      { regular_hours: 40, total_pay_cents: 100000, gross_tips_cents: null },
      { regular_hours: 38.5, total_pay_cents: 96500, gross_tips_cents: 500 }
    );
    const total = lines.find((l) => l.key === 'total_pay_cents');
    expect(total).toEqual({ key: 'total_pay_cents', kind: 'money', estimate: 100000, final: 96500, difference: -3500 });
    expect(lines.find((l) => l.key === 'gross_tips_cents').difference).toBeNull();
    expect(estimateFinalDiff(null, {})).toBeNull();
  });
  test('getMyPay only diffs an exact-period final run', () => {
    const service = read('server/services/restaurantPayrollService.js');
    expect(service).toContain('pr.period_from = $3::date AND pr.period_to = $5::date');
    expect(service).toContain("reason: 'no_final_run_for_period'");
    expect(service).toContain('tip_pool_formula: tipPool');
  });
});

describe('UI wiring and five locales', () => {
  test('panels render version, formula, diff, and manager queue', () => {
    expect(read('client/src/pages/food/RestaurantMySchedulePanel.jsx'))
      .toContain('food.employeePortal.schedule.version');
    const pay = read('client/src/pages/food/RestaurantMyPayPanel.jsx');
    expect(pay).toContain('tip_pool_formula');
    expect(pay).toContain('final_comparison');
    expect(pay).not.toContain('defaultValue');
    expect(read('client/src/pages/food/RestaurantPayrollPanel.jsx'))
      .toContain('restaurants.ops.reports.ackQueue.title');
    expect(read('client/src/api/restaurants.js'))
      .toContain('getScheduleAcknowledgementQueue');
  });
  test('new keys exist in en/es/fr/ht/ar', () => {
    for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(read(`client/src/locales/${locale}.json`));
      const portal = catalog.food.employeePortal;
      expect(portal.schedule.version).toBeTruthy();
      expect(portal.schedule.versionRate).toBeTruthy();
      expect(portal.myPay.tipPoolTitle).toBeTruthy();
      expect(portal.myPay.estimateFinalTitle).toBeTruthy();
      expect(catalog.restaurants.ops.reports.ackQueue.title).toBeTruthy();
    }
  });
});
