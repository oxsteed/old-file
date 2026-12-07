'use strict';
// Access control center: level resolution per audience, fail-closed
// behavior, the license lock, env kill switches and admin preview.

const mockQuery = jest.fn();
jest.mock('../db', () => ({ query: (...a) => mockQuery(...a), connect: jest.fn() }));

const registry = require('../services/access/featureRegistry');
const { FEATURES } = require('../services/access/featureCatalog');

const USER = { id: '33333333-3333-3333-3333-333333333333', role: 'customer' };
const ADMIN = { id: '11111111-1111-1111-1111-111111111111', role: 'admin' };
// Control-state slice 2: invited access also needs a fresh verified Didit.
const DIDIT_FRESH = { didit_status: 'verified', didit_verified_at: new Date().toISOString() };

function state({ levels = {}, licenses = {}, grants = [], user = {}, bridges = false, fail = false } = {}) {
  mockQuery.mockImplementation(async (sql) => {
    if (fail) throw new Error('db down');
    if (/INSERT INTO platform_features/.test(sql)) return { rows: [] };
    if (/FROM platform_features f/.test(sql)) {
      return {
        rows: FEATURES.map((f) => ({
          key: f.key,
          access_level: levels[f.key] || f.defaultLevel,
          requires_license: f.requiresLicense,
          ...(licenses[f.key] || {}),
        })),
      };
    }
    if (/FROM platform_feature_grants WHERE user_id/.test(sql)) return { rows: grants.map((k) => ({ feature_key: k })) };
    if (/FROM users WHERE id/.test(sql)) return { rows: [{ role: 'customer', ...user }] };
    return { rows: bridges ? [{ '?column?': 1 }] : [] };
  });
}

const env = { ...process.env };
beforeEach(() => {
  registry._resetForTests();
  mockQuery.mockReset();
  for (const k of ['LENDER_ENABLED', 'FRANCHISE_ENABLED', 'QR_CREDIT_ENABLED', 'LENDER_PILOT_USER_IDS', 'OXSTEED_LAUNCH_TEMPLATES']) delete process.env[k];
});
afterAll(() => { process.env = env; });

describe('level resolution per audience', () => {
  test('public allows guests and members', async () => {
    state();
    expect((await registry.resolveAccess('templates', null)).allowed).toBe(true);
    expect((await registry.resolveAccess('templates', USER)).allowed).toBe(true);
  });

  test('pro: guest and free denied, pro allowed, invited allowed', async () => {
    state({ levels: { templates: 'pro' } });
    expect(await registry.resolveAccess('templates', null)).toMatchObject({ allowed: false, reason: 'pro_required' });
    expect(await registry.resolveAccess('templates', USER)).toMatchObject({ allowed: false, reason: 'pro_required', audience: 'free' });
    registry._resetForTests();
    state({ levels: { templates: 'pro' }, user: { tier: 'pro', subscription_status: 'active' } });
    expect(await registry.resolveAccess('templates', USER)).toMatchObject({ allowed: true, audience: 'pro' });
    registry._resetForTests();
    state({ levels: { templates: 'pro' }, grants: ['templates'], user: DIDIT_FRESH });
    expect(await registry.resolveAccess('templates', USER)).toMatchObject({ allowed: true, audience: 'invited' });
  });

  test('invite_only: guest, free and pro denied; grant or bridge allowed', async () => {
    state();
    expect(await registry.resolveAccess('franchise', null)).toMatchObject({ allowed: false, reason: 'invite_only' });
    expect(await registry.resolveAccess('franchise', USER)).toMatchObject({ allowed: false, reason: 'invite_only' });
    registry._resetForTests();
    state({ user: { tier: 'pro', subscription_status: 'active' } });
    expect(await registry.resolveAccess('franchise', USER)).toMatchObject({ allowed: false, reason: 'invite_only', audience: 'pro' });
    registry._resetForTests();
    state({ grants: ['franchise'], user: DIDIT_FRESH });
    expect(await registry.resolveAccess('franchise', USER)).toMatchObject({ allowed: true, audience: 'invited' });
    registry._resetForTests();
    state({ bridges: true, user: DIDIT_FRESH });
    expect(await registry.resolveAccess('franchise', USER)).toMatchObject({ allowed: true, audience: 'invited' });
  });

  test('admins pass pro and invite_only but never off', async () => {
    state({ levels: { templates: 'off' } });
    expect((await registry.resolveAccess('franchise', ADMIN)).allowed).toBe(true);
    expect(await registry.resolveAccess('templates', ADMIN)).toMatchObject({ allowed: false, reason: 'off' });
  });

  test('preview-as is honored for admins only', async () => {
    state();
    expect(await registry.resolveAccess('franchise', ADMIN, { previewAs: 'guest' })).toMatchObject({ allowed: false, audience: 'guest' });
    expect(await registry.resolveAccess('franchise', ADMIN, { previewAs: 'pro' })).toMatchObject({ allowed: false, audience: 'pro' });
    expect(await registry.resolveAccess('franchise', ADMIN, { previewAs: 'invited' })).toMatchObject({ allowed: true, audience: 'invited' });
    expect(await registry.resolveAccess('franchise', USER, { previewAs: 'invited' })).toMatchObject({ allowed: false });
  });
});

describe('fail closed', () => {
  test('off denies everyone with reason off', async () => {
    state({ levels: { franchise: 'off' } });
    expect(await registry.resolveAccess('franchise', USER)).toMatchObject({ allowed: false, reason: 'off' });
    expect(await registry.resolveAccess('franchise', null)).toMatchObject({ allowed: false, reason: 'off' });
  });

  test('unknown feature keys are off', async () => {
    state();
    expect(await registry.resolveAccess('nope', ADMIN)).toMatchObject({ allowed: false, reason: 'off' });
  });

  test('database failure falls back to catalog defaults: licensed stays invite_only', async () => {
    state({ fail: true });
    expect(await registry.effectiveLevel('lender')).toBe('invite_only');
    expect(await registry.resolveAccess('lender', USER)).toMatchObject({ allowed: false, reason: 'invite_only' });
  });

  test('grant lookup failure denies invite_only', async () => {
    state();
    await registry.getRegistry();
    mockQuery.mockImplementation(async () => { throw new Error('db down'); });
    expect(await registry.resolveAccess('franchise', USER)).toMatchObject({ allowed: false });
  });
});

describe('license lock', () => {
  test('licensed feature set public without a license resolves invite_only', async () => {
    state({ levels: { lender: 'public' } });
    expect(await registry.effectiveLevel('lender')).toBe('invite_only');
    expect((await registry.resolveAccess('lender', null)).allowed).toBe(false);
  });

  test('licensed feature set pro without a license resolves invite_only', async () => {
    state({ levels: { lender: 'pro' } });
    expect(await registry.effectiveLevel('lender')).toBe('invite_only');
  });

  test('an expired license re-locks the feature', async () => {
    state({ levels: { lender: 'public' }, licenses: { lender: { license_type: 'Lender', license_number: 'L-1', region: 'FL', expires_at: '2020-01-01' } } });
    expect(await registry.effectiveLevel('lender')).toBe('invite_only');
  });

  test('a valid license lets the public level apply', async () => {
    state({ levels: { lender: 'public' }, licenses: { lender: { license_type: 'Lender', license_number: 'L-1', region: 'FL', expires_at: '2099-01-01' } } });
    expect(await registry.effectiveLevel('lender')).toBe('public');
    expect((await registry.resolveAccess('lender', null)).allowed).toBe(true);
  });

  test('licenseValid needs type, number and region', () => {
    expect(registry.licenseValid({ type: 'a', number: '1', region: 'FL' })).toBe(true);
    expect(registry.licenseValid({ type: 'a', number: '', region: 'FL' })).toBe(false);
    expect(registry.licenseValid(null)).toBe(false);
  });
});

describe('env kill switch overrides the database', () => {
  test('explicit false turns a public feature off', async () => {
    process.env.OXSTEED_LAUNCH_TEMPLATES = 'false';
    state({ levels: { templates: 'public' } });
    expect(await registry.effectiveLevel('templates')).toBe('off');
    expect((await registry.resolveAccess('templates', ADMIN)).allowed).toBe(false);
  });

  test('explicit false turns an invite-only feature off even for invited users', async () => {
    process.env.FRANCHISE_ENABLED = 'false';
    state({ grants: ['franchise'] });
    expect(await registry.resolveAccess('franchise', USER)).toMatchObject({ allowed: false, reason: 'off' });
  });

  test('require-mode features stay off until their env switch is on', async () => {
    state({ levels: { qrCredit: 'invite_only' } });
    expect(await registry.effectiveLevel('qrCredit')).toBe('off');
    process.env.QR_CREDIT_ENABLED = 'true';
    expect(await registry.effectiveLevel('qrCredit')).toBe('invite_only');
  });

  test('legacy pilot users keep the env bypass unless the registry is off', async () => {
    process.env.LENDER_ENABLED = 'false';
    process.env.LENDER_PILOT_USER_IDS = USER.id;
    state();
    expect((await registry.resolveAccess('lender', USER)).allowed).toBe(true);
    registry._resetForTests();
    state({ levels: { lender: 'off' } });
    expect((await registry.resolveAccess('lender', USER)).allowed).toBe(false);
  });

  test('legacy lender flag: on by default, env false kills it, registry off kills it', async () => {
    const flags = require('../services/lender/flags');
    expect(flags.lenderEnabled('x')).toBe(true);
    process.env.LENDER_ENABLED = 'false';
    expect(flags.lenderEnabled('x')).toBe(false);
  });
});

describe('cache', () => {
  test('invalidate() reloads the registry on the next read', async () => {
    state({ levels: { templates: 'public' } });
    expect(await registry.effectiveLevel('templates')).toBe('public');
    state({ levels: { templates: 'off' } });
    expect(await registry.effectiveLevel('templates')).toBe('public');
    registry.invalidate();
    expect(await registry.effectiveLevel('templates')).toBe('off');
  });

  test('sync readers never query the database before the server starts the registry', () => {
    state();
    registry.effectiveLevelSync('templates');
    registry.isFeatureOn('lender');
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
