'use strict';
// Portal Phase 5 checkpoint (D-2349..D-2351): versioned rule-pack
// registry, effective-date resolution, franchise rollout exceptions,
// evidence fingerprint. Pure engine plus route permission scan.
const fs = require('fs');
const path = require('path');
const L = require('../services/laborJurisdictionRules');

test('registry covers every preset exactly once, parameters never drift', () => {
  const packs = L.listRulePacks();
  expect(packs.map((p) => p.code).sort()).toEqual(Object.keys(L.PRESETS).sort());
  for (const pack of packs) {
    expect(pack.version).toBe(1);
    expect(pack.parameters).toEqual(L.PRESETS[pack.code]);
    expect(pack.status).toBe(pack.code === 'CUSTOM' ? 'custom_unverified' : 'unverified_seed');
    // No legal claim: seed packs carry a source label that says so.
    if (pack.code !== 'CUSTOM') expect(pack.source).toMatch(/unverified/);
  }
});

test('resolveRulePack returns current version and fails closed', () => {
  expect(L.resolveRulePack('US-CA')).toMatchObject({ code: 'US-CA', version: 1 });
  expect(L.resolveRulePack('HT', '2026-12-19')).toMatchObject({ code: 'HT', version: 1 });
  expect(() => L.resolveRulePack('XX-YY')).toThrow(/Unknown jurisdiction code: XX-YY/);
  expect(() => L.resolveRulePack('US-CA', '19-12-2026')).toThrow(/Invalid work date/);
});

test('effective-date boundary: future version does not cover past work', () => {
  const versions = {
    'US-CA': [
      { version: 1, effective_from: null, effective_to: '2027-01-01', status: 'unverified_seed', source: 'seed' },
      { version: 2, effective_from: '2027-01-01', effective_to: null, status: 'unverified_seed', source: 'seed v2' },
    ],
  };
  expect(L.resolveRulePack('US-CA', '2026-12-31', versions).version).toBe(1);
  expect(L.resolveRulePack('US-CA', '2027-01-01', versions).version).toBe(2);
  expect(L.resolveRulePack('US-CA', null, versions).version).toBe(2);
});

test('gap and overlap fail closed, never a guessed pack', () => {
  const gap = {
    'US-CA': [
      { version: 1, effective_from: null, effective_to: '2026-01-01', status: 'unverified_seed', source: 'seed' },
      { version: 2, effective_from: '2027-01-01', effective_to: null, status: 'unverified_seed', source: 'seed v2' },
    ],
  };
  expect(() => L.resolveRulePack('US-CA', '2026-06-01', gap)).toThrow(/No US-CA rule pack version/);
  const overlap = {
    'US-CA': [
      { version: 1, effective_from: null, effective_to: null, status: 'unverified_seed', source: 'seed' },
      { version: 2, effective_from: '2026-01-01', effective_to: null, status: 'unverified_seed', source: 'seed v2' },
    ],
  };
  expect(() => L.resolveRulePack('US-CA', '2026-06-01', overlap)).toThrow(/Overlapping US-CA/);
});

test('rollout names unconfigured, CUSTOM, and unverified exceptions', () => {
  const report = L.rolloutSummary([
    { restaurant_id: 1, restaurant_name: 'A', location_id: 11, location_name: 'Downtown', configured: true, jurisdiction_code: 'US-CA', override_count: 2 },
    { restaurant_id: 1, restaurant_name: 'A', location_id: 12, location_name: 'Airport', configured: false, jurisdiction_code: null, override_count: 0 },
    { restaurant_id: 2, restaurant_name: 'B', location_id: 21, location_name: 'Port', configured: true, jurisdiction_code: 'CUSTOM', override_count: 5 },
  ]);
  expect(report.summary).toEqual({
    total_stores: 3, configured: 2, unconfigured_default: 1, custom: 1,
    by_code: { 'US-CA': 1, 'US-FED': 1, CUSTOM: 1 },
  });
  const [ca, unconfigured, custom] = report.stores;
  expect(ca).toMatchObject({ pack_version: 1, pack_status: 'unverified_seed', override_count: 2 });
  expect(ca.exceptions).toEqual(['unverified_pack']);
  // Unconfigured prices under US-FED today and must say so.
  expect(unconfigured.jurisdiction_code).toBe('US-FED');
  expect(unconfigured.exceptions).toEqual(['unconfigured_default', 'unverified_pack']);
  expect(custom.exceptions).toEqual(['custom_rules', 'unverified_pack']);
  expect(L.rolloutSummary([]).summary.total_stores).toBe(0);
  // Unknown stored code is named per store, not a franchise-wide throw.
  const unknown = L.rolloutSummary([
    { restaurant_id: 3, restaurant_name: 'C', location_id: 31, location_name: 'Old', configured: true, jurisdiction_code: 'XX-YY', override_count: 0 },
  ]);
  expect(unknown.stores[0]).toMatchObject({ pack_version: null, pack_status: 'unknown' });
  expect(unknown.stores[0].exceptions).toEqual(['unknown_code']);
});

test('evidence fingerprint is stable, order-insensitive, change-sensitive', () => {
  const a = L.evidenceFingerprint({ stores: [{ location_id: 1, code: 'US-CA' }], total: 1 });
  const b = L.evidenceFingerprint({ total: 1, stores: [{ code: 'US-CA', location_id: 1 }] });
  const c = L.evidenceFingerprint({ stores: [{ location_id: 1, code: 'US-FED' }], total: 1 });
  expect(a).toMatch(/^[0-9a-f]{64}$/);
  expect(a).toBe(b);
  expect(a).not.toBe(c);
});

test('rollout route is manager-only with payroll.view', () => {
  const routes = fs.readFileSync(path.join(__dirname, '..', 'routes', 'businessStaff.js'), 'utf8');
  const line = routes.split('\n').find((l) => l.includes('labor-jurisdiction/rollout'));
  expect(line).toBeTruthy();
  expect(line).toContain("requireBusinessAccess({ minRole: 'manager' })");
  expect(line).toContain("requirePermission('payroll.view')");
  expect(line).toContain('ctrl.getLaborJurisdictionRollout');
});

test('pay resolution unchanged: presets still resolve as before', () => {
  expect(L.resolveRules(null).jurisdiction_code).toBe('US-FED');
  expect(L.resolveRules({ jurisdiction_code: 'US-CA' }).daily_overtime_hours).toBe(8);
  expect(() => L.resolveRules({ jurisdiction_code: 'XX-YY' })).toThrow(/Unknown jurisdiction code/);
});
