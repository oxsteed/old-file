'use strict';
// OxSteed Logistics parcel pure core (approved spec 2026-12-15,
// section 17): quote bands, storage window, driver bond tiers,
// custody state machine shape.
const svc = require('../services/oxsteedLogisticsService');
const cfg = { ...svc.DEFAULTS };

describe('parcel quote', () => {
  test('station to station price is posted in full before confirm', () => {
    const q = svc.computeQuote(cfg, {
      distanceKm: 100, weightGrams: 2500, declaredValueMinor: 10000,
    });
    expect(q.baseMinor).toBe(300);
    expect(q.distanceMinor).toBe(1200);
    expect(q.weightMinor).toBe(450);
    expect(q.handlingOriginMinor).toBe(75);
    expect(q.handlingDestMinor).toBe(75);
    expect(q.insuranceMinor).toBe(300);
    expect(q.totalMinor).toBe(2400);
    expect(q.driverNeverCash).toBe(true);
    expect(q.storageFreeDays).toBe(7);
  });
  test('urgent multiplier and last mile handling', () => {
    const q = svc.computeQuote(cfg, {
      distanceKm: 10, weightGrams: 1000, urgency: 'urgent',
      serviceType: 'last_mile', declaredValueMinor: 0,
    });
    expect(q.urgencyMinor).toBe(Math.round((300 + 120 + 150) / 2));
    expect(q.handlingDestMinor).toBe(0);
    expect(q.insuranceMinor).toBe(0);
  });
  test('unknown distance is honest, never invented', () => {
    const q = svc.computeQuote(cfg, { distanceKm: null, weightGrams: 500 });
    expect(q.distanceKnown).toBe(false);
    expect(q.distanceMinor).toBe(0);
  });
  test('zero-decimal currency scales by exponent', () => {
    const q = svc.computeQuote(cfg, {
      distanceKm: 0, weightGrams: 1000, currency: 'JPY',
    });
    expect(q.baseMinor).toBe(3);
  });
  test('invalid weight, service, urgency, currency refuse', () => {
    expect(() => svc.computeQuote(cfg, { weightGrams: 0 })).toThrow();
    expect(() => svc.computeQuote(cfg, { weightGrams: 100, serviceType: 'rocket' })).toThrow();
    expect(() => svc.computeQuote(cfg, { weightGrams: 100, urgency: 'whenever' })).toThrow();
    expect(() => svc.computeQuote(cfg, { weightGrams: 100, currency: 'US' })).toThrow();
  });
});

describe('storage window (seven days free, then posted fee)', () => {
  const shipment = {
    arrived_dest_at: new Date('2026-12-01T00:00:00Z'),
    status: 'at_dest_station', currency: 'USD',
  };
  test('free inside the window', () => {
    expect(svc.storageFeeMinor(cfg, shipment, new Date('2026-12-08T00:00:00Z'))).toBe(0);
  });
  test('daily fee after the window', () => {
    expect(svc.storageFeeMinor(cfg, shipment, new Date('2026-12-11T00:00:00Z'))).toBe(150);
  });
  test('delivered parcels owe no storage', () => {
    expect(svc.storageFeeMinor(cfg,
      { ...shipment, status: 'delivered' }, new Date('2027-01-01T00:00:00Z'))).toBe(0);
  });
});

describe('driver bond tiers by declared value', () => {
  test('small parcels need no bond', () => {
    expect(svc.driverBondOk(cfg, null, 20000, 'USD')).toBe(true);
  });
  test('high value needs bond covering the excess, same currency', () => {
    expect(svc.driverBondOk(cfg, { bond_minor: 29999, bond_currency: 'USD' }, 50000, 'USD')).toBe(false);
    expect(svc.driverBondOk(cfg, { bond_minor: 30000, bond_currency: 'USD' }, 50000, 'USD')).toBe(true);
    expect(svc.driverBondOk(cfg, { bond_minor: 999999, bond_currency: 'HTG' }, 50000, 'USD')).toBe(false);
  });
});

describe('custody state machine', () => {
  test('delivered is terminal and cannot be reached from created', () => {
    expect(svc.TRANSITIONS.delivered).toEqual([]);
    expect(svc.TRANSITIONS.created).not.toContain('delivered');
    expect(svc.TRANSITIONS.at_dest_station).toContain('delivered');
    expect(svc.TRANSITIONS.out_for_delivery).toContain('delivered');
  });
  test('haversine distance between stations', () => {
    const km = svc.haversineKm(
      { latitude: 18.54, longitude: -72.34 },
      { latitude: 19.76, longitude: -72.20 });
    expect(km).toBeGreaterThan(130);
    expect(km).toBeLessThan(145);
    expect(svc.haversineKm({ latitude: null }, { latitude: 1, longitude: 1 })).toBeNull();
  });
  test('kill switches ship ON per standing order', () => {
    expect(cfg.enabled).toBe(true);
    expect(cfg.station_parcels_enabled).toBe(true);
    expect(cfg.last_mile_enabled).toBe(true);
    expect(cfg.diaspora_enabled).toBe(true);
    expect(cfg.merchant_enabled).toBe(true);
  });
});
