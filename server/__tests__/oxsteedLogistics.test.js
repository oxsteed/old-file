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
  test('non-USD currency converts at the posted FX rate, never 1:1', () => {
    const q = svc.computeQuote(cfg, {
      distanceKm: 0, weightGrams: 1000, currency: 'JPY',
      fxRateMicros: 150000000, // 150 JPY per USD
    });
    expect(q.baseMinor).toBe(450); // $3.00 at 150 JPY/USD
    expect(q.fxRateMicros).toBe(150000000);
    const htg = svc.computeQuote(cfg, {
      distanceKm: 0, weightGrams: 1000, currency: 'HTG',
      fxRateMicros: 130000000, // 130 HTG per USD
    });
    expect(htg.baseMinor).toBe(39000);
  });
  test('non-USD quote without a posted FX rate fails closed', () => {
    expect(() => svc.computeQuote(cfg, {
      distanceKm: 0, weightGrams: 1000, currency: 'HTG',
    })).toThrow(expect.objectContaining({ code: 'parcel_fx_rate_missing' }));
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
  test('storage is cumulative: paying once does not make later days free', () => {
    const paid = { ...shipment, storage_fee_paid_minor: 150 };
    expect(svc.storageFeeMinor(cfg, paid, new Date('2026-12-11T00:00:00Z'))).toBe(0);
    expect(svc.storageFeeMinor(cfg, paid, new Date('2026-12-14T00:00:00Z'))).toBe(150);
  });
  test('delivered parcels owe no storage', () => {
    expect(svc.storageFeeMinor(cfg,
      { ...shipment, status: 'delivered' }, new Date('2027-01-01T00:00:00Z'))).toBe(0);
  });
  test('returned, cancelled, and lost parcels owe no storage', () => {
    for (const status of ['returned', 'cancelled', 'lost']) {
      expect(svc.storageFeeMinor(cfg,
        { ...shipment, status }, new Date('2027-01-01T00:00:00Z'))).toBe(0);
    }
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
    // Reserved bond does not count twice across parcels.
    expect(svc.driverBondOk(cfg, { bond_minor: 30000, bond_currency: 'USD' },
      50000, 'USD', null, 10000)).toBe(false);
    expect(svc.requiredBondMinor(cfg, 50000, 'USD')).toBe(30000);
  });
});

describe('custody state machine', () => {
  test('delivered is terminal and cannot be reached from created', () => {
    expect(svc.TRANSITIONS.delivered).toEqual([]);
    expect(svc.TRANSITIONS.created).not.toContain('delivered');
    expect(svc.TRANSITIONS.at_dest_station).toContain('delivered');
    // Exception is never a shortcut forward to a later stage.
    expect(svc.TRANSITIONS.exception).toEqual(['returned', 'cancelled']);
    expect(svc.TRANSITIONS.created).not.toContain('exception');
    expect(svc.TRANSITIONS.lost).toEqual([]);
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

describe('prohibited category variants and config bounds', () => {
  test('renamed prohibited categories still refuse', () => {
    for (const c of ['Weapons', 'firearms', 'guns and ammo', 'illicit-drugs',
      'live animals', 'hazardous-chemicals', 'counterfeit goods', 'narcotics']) {
      expect(svc.isProhibitedCategory(c, cfg)).toBe(true);
    }
    expect(svc.isProhibitedCategory('clothing', cfg)).toBe(false);
    expect(svc.isProhibitedCategory('general', cfg)).toBe(false);
  });
  test('core prohibited categories cannot be configured away', () => {
    const stripped = svc.sanitizeConfig({ prohibited_categories: [] });
    expect(svc.isProhibitedCategory('weapons', stripped)).toBe(true);
  });
  test('out-of-bounds config values fall back to defaults at read', () => {
    const bad = svc.sanitizeConfig({
      driver_share_bps: 20000, urgent_multiplier_bps: 5000,
      insurance_rate_bps: -5, storage_free_days: 400,
      storage_hold_days: 3, enabled: 'yes',
    });
    expect(bad.driver_share_bps).toBe(cfg.driver_share_bps);
    expect(bad.urgent_multiplier_bps).toBe(cfg.urgent_multiplier_bps);
    expect(bad.insurance_rate_bps).toBe(cfg.insurance_rate_bps);
    expect(bad.storage_free_days).toBe(cfg.storage_free_days);
    expect(bad.enabled).toBe(true);
  });
  test('setConfig refuses out-of-bounds values', async () => {
    await expect(svc.setConfig({ key: 'driver_share_bps', value: 10001 }))
      .rejects.toMatchObject({ code: 'parcel_config_invalid' });
    await expect(svc.setConfig({ key: 'urgent_multiplier_bps', value: 9999 }))
      .rejects.toMatchObject({ code: 'parcel_config_invalid' });
  });
});

describe('pending handoff privacy', () => {
  const row = {
    id: 'shipment-1', tracking_code: 'OX1', status: 'dropped_off',
    service_type: 'station_station', currency: 'USD', weight_grams: 1000,
    total_minor: 1000, declared_value_minor: 0, insurance_minor: 0,
    sender_paid_minor: 1000, recipient_fee_minor: 0,
    prepaid_funded_minor: 0, driver_bond_hold_minor: 0,
    storage_fee_paid_minor: 0, payment_mode: 'credit_escrow',
    pending_handoff: 'dispatch', pending_handoff_by: 'driver-user-id',
    sender_user_id: 'sender-user-id', recipient_phone: '+50900000000',
  };
  test('custodian sees a boolean, never the initiator account id', () => {
    const initiator = svc.presentShipment(row, cfg, ['driver'], 'driver-user-id');
    expect(initiator.pending_handoff_by).toBeUndefined();
    expect(initiator.pending_handoff_by_me).toBe(true);
    const receiver = svc.presentShipment(
      row, cfg, ['origin_station'], 'origin-user-id');
    expect(receiver.pending_handoff_by).toBeUndefined();
    expect(receiver.pending_handoff_by_me).toBe(false);
    expect(JSON.stringify(receiver)).not.toContain('driver-user-id');
  });
  test('privileged views also carry only the boolean', () => {
    const sender = svc.presentShipment(row, cfg, ['sender'], 'sender-user-id');
    expect(sender.pending_handoff_by).toBeUndefined();
    expect(sender.pending_handoff_by_me).toBe(false);
  });
});

describe('station owner cannot drive their own station parcel (D-2289)', () => {
  const base = { origin_owner_id: 'origin-owner', dest_owner_id: 'dest-owner' };
  test('origin and destination owners are blocked, others are not', () => {
    expect(svc.isStationOwnerDriver(base, 'origin-owner')).toBe(true);
    expect(svc.isStationOwnerDriver(base, 'dest-owner')).toBe(true);
    expect(svc.isStationOwnerDriver(base, 'another-driver')).toBe(false);
    expect(svc.isStationOwnerDriver(
      { origin_owner_id: null, dest_owner_id: null }, 'another-driver')).toBe(false);
    expect(svc.isStationOwnerDriver(base, null)).toBe(false);
  });
});

describe('driver bond forfeiture attribution (D-2292)', () => {
  const ev = (...types) => types.map((event_type) => ({ event_type }));
  const ship = (status, extra = {}) => ({
    status, driver_user_id: 'driver-1', ...extra,
  });
  test('driver leg with dispatch scan supports attribution', () => {
    const e = svc.bondCustodyEvidence(ship('in_transit'),
      ev('created', 'intake', 'driver_accepted', 'dispatched'));
    expect(e.custodian).toBe('driver');
    expect(e.driverCustodySupported).toBe(true);
    // Dest receipt pending is still the driver leg.
    expect(svc.bondCustodyEvidence(
      ship('in_transit', { pending_handoff: 'dest_receipt' }),
      ev('dispatched', 'handoff_pending')).driverCustodySupported).toBe(true);
    // Exception from the driver leg keeps the leg; the admin may
    // still record exculpated instead of slashing.
    expect(svc.bondCustodyEvidence(
      ship('exception', { exception_from_status: 'in_transit' }),
      ev('dispatched', 'exception')).driverCustodySupported).toBe(true);
    expect(svc.bondCustodyEvidence(ship('out_for_delivery'),
      ev('dispatched', 'arrived_dest', 'out_for_delivery'))
      .driverCustodySupported).toBe(true);
  });
  test('station legs never support a slash', () => {
    // Accepted but not dispatched: origin station still holds it.
    expect(svc.bondCustodyEvidence(
      ship('dropped_off', { pending_handoff: 'dispatch' }),
      ev('intake', 'driver_accepted')).custodian).toBe('station');
    expect(svc.bondCustodyEvidence(ship('at_dest_station'),
      ev('dispatched', 'arrived_dest')).custodian).toBe('station');
    expect(svc.bondCustodyEvidence(
      ship('at_dest_station', { pending_handoff: 'last_mile_release' }),
      ev('dispatched', 'arrived_dest', 'handoff_pending'))
      .driverCustodySupported).toBe(false);
    expect(svc.bondCustodyEvidence(
      ship('exception', { exception_from_status: 'at_dest_station' }),
      ev('dispatched', 'arrived_dest', 'exception')).custodian)
      .toBe('station');
  });
  test('missing scans and terminal custody fail closed', () => {
    expect(svc.bondCustodyEvidence(ship('in_transit'), ev('intake'))
      .driverCustodySupported).toBe(false);
    expect(svc.bondCustodyEvidence(ship('out_for_delivery'),
      ev('dispatched', 'arrived_dest')).driverCustodySupported).toBe(false);
    for (const status of ['delivered', 'returned', 'cancelled', 'lost']) {
      expect(svc.bondCustodyEvidence(ship(status),
        ev('dispatched', status)).driverCustodySupported).toBe(false);
    }
    expect(svc.bondCustodyEvidence(
      { status: 'in_transit', driver_user_id: null }, ev('dispatched'))
      .custodian).toBe('unknown');
  });
  test('slash caps at reservation, claim, and bond held', () => {
    const base = { kind: 'loss', attribution: 'driver_custody' };
    expect(svc.bondSlashMinor({ ...base, claimAmountMinor: 50000,
      reservedMinor: 31600, bondMinor: 40000 })).toBe(31600);
    expect(svc.bondSlashMinor({ ...base, claimAmountMinor: 100,
      reservedMinor: 31600, bondMinor: 40000 })).toBe(100);
    expect(svc.bondSlashMinor({ ...base, claimAmountMinor: 50000,
      reservedMinor: 31600, bondMinor: 20000 })).toBe(20000);
    expect(svc.bondSlashMinor({ ...base, claimAmountMinor: 50000,
      reservedMinor: 0, bondMinor: 40000 })).toBe(0);
  });
  test('only driver-custody loss slashes; other attributions free', () => {
    for (const attribution of ['station_custody', 'unattributed',
      'exculpated', null]) {
      expect(svc.bondSlashMinor({ kind: 'loss', attribution,
        claimAmountMinor: 50000, reservedMinor: 31600, bondMinor: 40000 }))
        .toBe(0);
    }
    for (const kind of ['damage', 'delay']) {
      expect(svc.bondSlashMinor({ kind, attribution: 'driver_custody',
        claimAmountMinor: 50000, reservedMinor: 31600, bondMinor: 40000 }))
        .toBe(0);
    }
  });
  test('reduction detection covers currency change release', () => {
    const prior = { bond_minor: 40000, bond_currency: 'EUR' };
    expect(svc.isBondReduction(prior, 39999, 'EUR')).toBe(true);
    expect(svc.isBondReduction(prior, 40000, 'EUR')).toBe(false);
    expect(svc.isBondReduction(prior, 41000, 'EUR')).toBe(false);
    expect(svc.isBondReduction(prior, 40000, 'USD')).toBe(true);
    expect(svc.isBondReduction(
      { bond_minor: 0, bond_currency: 'EUR' }, 0, 'USD')).toBe(false);
    expect(svc.isBondReduction(null, 0, 'EUR')).toBe(false);
  });
});
