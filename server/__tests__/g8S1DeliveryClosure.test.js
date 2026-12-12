'use strict';
// G8 S1: delivery fee/radius single source, guest closure notice,
// pause guard, maintenance impersonation guard.
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

describe('delivery pricing resolver', () => {
  const { resolveDeliveryFeeCents, resolveDeliveryRadiusMeters } = require('../services/restaurantDeliveryPricing');
  test('column fee wins over legacy settings fee', () => {
    expect(resolveDeliveryFeeCents({ delivery_fee_cents: 499, settings: { deliveryFeeCents: 100 } })).toBe(499);
  });
  test('legacy settings fee honored when column is zero or missing', () => {
    expect(resolveDeliveryFeeCents({ delivery_fee_cents: 0, settings: { deliveryFeeCents: 250 } })).toBe(250);
    expect(resolveDeliveryFeeCents({ settings: { delivery_fee_cents: 175 } })).toBe(175);
    expect(resolveDeliveryFeeCents({ delivery_fee_cents: 0, settings: {} })).toBe(0);
    expect(resolveDeliveryFeeCents(null)).toBe(0);
  });
  test('canonical delivery radius wins, legacy service area honored', () => {
    expect(resolveDeliveryRadiusMeters({ delivery_radius_meters: 5000, service_area_radius_meters: 9000 })).toBe(5000);
    expect(resolveDeliveryRadiusMeters({ delivery_radius_meters: null, service_area_radius_meters: 9000 })).toBe(9000);
    expect(resolveDeliveryRadiusMeters({ delivery_radius_meters: 0, service_area_radius_meters: 9000 })).toBe(9000);
    expect(resolveDeliveryRadiusMeters({})).toBeNull();
  });
});

describe('delivery read/write unification wiring', () => {
  const food = read('controllers/foodController.js');
  const appFlow = read('controllers/restaurantAppFlowController.js');
  test('quote and create charge the resolved fee and enforce resolved radius', () => {
    expect((food.match(/resolveDeliveryFeeCents\(restaurant\)/g) || []).length).toBeGreaterThanOrEqual(2);
    expect((food.match(/resolveDeliveryRadiusMeters\(restaurant\)/g) || []).length).toBeGreaterThanOrEqual(2);
    expect(food).not.toMatch(/settings\.deliveryFeeCents \?\? settings\.delivery_fee_cents \?\? 0/);
    expect(food).not.toMatch(/restaurantSettings\.deliveryFeeCents \?\? restaurantSettings\.delivery_fee_cents/);
  });
  test('app flow order create uses the same resolver', () => {
    expect(appFlow).toMatch(/resolveDeliveryFeeCents\(restaurantRow\)/);
    expect(appFlow).toMatch(/resolveDeliveryRadiusMeters\(restaurantRow\)/);
  });
  test('writers sync canonical and legacy radius, fee settings mirror', () => {
    expect(food).toMatch(/delivery_radius_meters/);
    expect(appFlow).toMatch(/service_area_radius_meters = COALESCE\(\$7, service_area_radius_meters\)/);
  });
  test('pause with open orders needs explicit acknowledgement', () => {
    expect(food).toMatch(/pause_open_orders_acknowledgement_required/);
    expect(food).toMatch(/acknowledgeOpenOrders/);
  });
});

describe('closure guest notice and maintenance guard', () => {
  const owner = read('services/restaurantPersona/ownerService.js');
  const maint = read('routes/maintenanceRequests.js');
  test('guest orders get SMS or email notice, undeliverable is recorded', () => {
    expect(owner).toMatch(/guest_phone/);
    expect(owner).toMatch(/guest_email/);
    expect(owner).toMatch(/sendDirectSMS/);
    expect(owner).toMatch(/notice_delivery/);
    expect(owner).toMatch(/undeliverable/);
  });
  test('public maintenance intake rejects impersonated sessions', () => {
    const post = maint.slice(maint.indexOf("router.post(\n  '/public/:businessId'"));
    expect(post.slice(0, 300)).toMatch(/rejectImpersonated/);
  });
});
