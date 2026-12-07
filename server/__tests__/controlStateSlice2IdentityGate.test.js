'use strict';

// Control-state slice 2 (D-1237/D-1238): the identity gate wired into the
// feature registry, the single choke point for invite-only feature use.
// Mocked pool, modeled on accessControlRegistry / accessControlSectors.

const mockQuery = jest.fn();
jest.mock('../db', () => ({ query: (...a) => mockQuery(...a), connect: jest.fn() }));

const registry = require('../services/access/featureRegistry');
const { FEATURES } = require('../services/access/featureCatalog');
const { SECTORS } = require('../services/access/sectorCatalog');

const USER = { id: '33333333-3333-3333-3333-333333333333', role: 'customer' };
const ADMIN = { id: '11111111-1111-1111-1111-111111111111', role: 'admin' };
const FRESH = new Date().toISOString();
const STALE = '2020-01-01T00:00:00.000Z';

// 'investor' is the sector of the invite-only 'lender'/'invest' features.
const SECTOR = 'investor';

function state({ levels = {}, sectorLevels = {}, grants = [], sectorGrants = [], user = {}, bridges = false } = {}) {
  mockQuery.mockImplementation(async (sql) => {
    if (/INSERT INTO platform_features/.test(sql)) return { rows: [] };
    if (/FROM platform_features f/.test(sql)) {
      return {
        rows: FEATURES.map((f) => ({
          key: f.key,
          access_level: levels[f.key] || f.defaultLevel,
          requires_license: f.requiresLicense,
        })),
      };
    }
    if (/FROM platform_sectors/.test(sql)) {
      return { rows: SECTORS.map((s) => ({ key: s.key, access_level: sectorLevels[s.key] || s.defaultLevel })) };
    }
    if (/FROM platform_starter_set/.test(sql)) return { rows: [] };
    if (/FROM platform_feature_grants WHERE user_id/.test(sql)) return { rows: grants.map((k) => ({ feature_key: k })) };
    if (/FROM platform_sector_grants WHERE user_id/.test(sql)) return { rows: sectorGrants.map((k) => ({ sector_key: k })) };
    if (/FROM users WHERE id/.test(sql)) return { rows: [{ role: 'customer', created_at: '2020-01-01', ...user }] };
    return { rows: bridges ? [{ '?column?': 1 }] : [] };
  });
}

const env = { ...process.env };
beforeEach(() => {
  registry._resetForTests();
  mockQuery.mockReset();
  for (const k of ['LENDER_ENABLED', 'FRANCHISE_ENABLED', 'QR_CREDIT_ENABLED', 'LENDER_PILOT_USER_IDS', 'INVEST_PILOT_USER_IDS', 'OXSTEED_LAUNCH_TEMPLATES']) delete process.env[k];
});
afterAll(() => { process.env = env; });

describe('identity gate on invite-only feature use', () => {
  test('grant without Didit denies with identity_verification_required', async () => {
    state({ grants: ['franchise'] });
    expect(await registry.resolveAccess('franchise', USER)).toMatchObject({
      allowed: false, reason: 'identity_verification_required', audience: 'invited',
    });
  });

  test('grant with stale Didit denies with identity_verification_stale', async () => {
    state({ grants: ['franchise'], user: { didit_status: 'verified', didit_verified_at: STALE } });
    expect(await registry.resolveAccess('franchise', USER)).toMatchObject({
      allowed: false, reason: 'identity_verification_stale', audience: 'invited',
    });
  });

  test('grant with skipped Didit denies as required, not stale', async () => {
    state({ grants: ['franchise'], user: { didit_status: 'skipped', didit_verified_at: null } });
    expect(await registry.resolveAccess('franchise', USER)).toMatchObject({
      allowed: false, reason: 'identity_verification_required',
    });
  });

  test('grant with verified fresh Didit allows, no re-verification needed', async () => {
    state({ grants: ['franchise'], user: { didit_status: 'verified', didit_verified_at: FRESH } });
    expect(await registry.resolveAccess('franchise', USER)).toMatchObject({
      allowed: true, reason: 'ok', audience: 'invited',
    });
  });

  test('a brand-new account (email age zero) with fresh Didit still allows: email age never blocks', async () => {
    state({
      grants: ['franchise'],
      user: { didit_status: 'verified', didit_verified_at: FRESH, created_at: new Date().toISOString() },
    });
    expect(await registry.resolveAccess('franchise', USER)).toMatchObject({ allowed: true, audience: 'invited' });
  });

  test('pro-paying access is not gated: pro user without Didit allows', async () => {
    state({ levels: { templates: 'pro' }, user: { tier: 'pro', subscription_status: 'active' } });
    expect(await registry.resolveAccess('templates', USER)).toMatchObject({ allowed: true, audience: 'pro' });
  });

  test('pro feature reached by grant (not by paying) is gated', async () => {
    state({ levels: { templates: 'pro' }, grants: ['templates'] });
    expect(await registry.resolveAccess('templates', USER)).toMatchObject({
      allowed: false, reason: 'identity_verification_required',
    });
    registry._resetForTests();
    state({
      levels: { templates: 'pro' }, grants: ['templates'],
      user: { didit_status: 'verified', didit_verified_at: FRESH },
    });
    expect(await registry.resolveAccess('templates', USER)).toMatchObject({ allowed: true, audience: 'invited' });
  });

  test('admins are not gated', async () => {
    state({ grants: [] });
    expect(await registry.resolveAccess('franchise', ADMIN)).toMatchObject({ allowed: true, audience: 'admin' });
  });

  test('a legacy bridge admission without Didit is gated too', async () => {
    // 'lender' has bridge lenderAdmission; bridges:true makes the bridge query hit.
    state({ bridges: true });
    expect(await registry.resolveAccess('lender', USER)).toMatchObject({
      allowed: false, reason: 'identity_verification_required',
    });
    registry._resetForTests();
    state({ bridges: true, user: { didit_status: 'verified', didit_verified_at: FRESH } });
    expect(await registry.resolveAccess('lender', USER)).toMatchObject({ allowed: true, audience: 'invited' });
  });

  test('public features are not gated', async () => {
    state({});
    expect((await registry.resolveAccess('templates', USER)).allowed).toBe(true);
  });
});

describe('identity gate on invite-only sector use', () => {
  test('sector grant without Didit denies; with fresh Didit allows', async () => {
    state({ sectorLevels: { [SECTOR]: 'invite_only' }, sectorGrants: [SECTOR] });
    expect(await registry.resolveSectorAccess(SECTOR, USER)).toMatchObject({
      allowed: false, reason: 'identity_verification_required',
    });
    registry._resetForTests();
    state({
      sectorLevels: { [SECTOR]: 'invite_only' }, sectorGrants: [SECTOR],
      user: { didit_status: 'verified', didit_verified_at: FRESH },
    });
    expect(await registry.resolveSectorAccess(SECTOR, USER)).toMatchObject({ allowed: true, audience: 'invited' });
  });

  test('pro sector access by paying is not gated', async () => {
    state({ sectorLevels: { [SECTOR]: 'pro' }, user: { tier: 'pro', subscription_status: 'active' } });
    expect(await registry.resolveSectorAccess(SECTOR, USER)).toMatchObject({ allowed: true, audience: 'pro' });
  });
});
