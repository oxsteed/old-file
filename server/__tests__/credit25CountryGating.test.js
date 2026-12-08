'use strict';

/**
 * Country access (Slice A, D-1554..D-1558): allowed countries per feature,
 * verified country, per-person exceptions (maker-checker on money),
 * registry enforcement as absence, and the exceptions report + audit.
 * Mock-based: no database required.
 */

const mockQuery = jest.fn();
jest.mock('../db', () => ({
  query: (...a) => mockQuery(...a),
  connect: jest.fn(async () => ({ query: (...a) => mockQuery(...a), release: jest.fn() })),
}));
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue({}) }));

const rules = require('../services/access/countryRules');
const registry = require('../services/access/featureRegistry');
const { FEATURES } = require('../services/access/featureCatalog');
const countryAccess = require('../services/access/countryAccessService');
const verifiedCountry = require('../services/access/verifiedCountry');
const { logAdminAction } = require('../services/auditService');

const USER = { id: '33333333-3333-4333-8333-333333333333', role: 'customer' };
const ADMIN_A = '11111111-1111-4111-8111-111111111111';
const ADMIN_B = '22222222-2222-4222-8222-222222222222';
const VERIFIED = { didit_status: 'verified', didit_verified_at: new Date().toISOString() };

function state({ countries = {}, grants = [], user = {}, exceptions = [], levels = {} } = {}) {
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (/INSERT INTO platform_features/.test(text)) return { rows: [] };
    if (/FROM platform_features f/.test(text)) {
      return { rows: FEATURES.map((f) => ({ key: f.key, access_level: levels[f.key] || f.defaultLevel, requires_license: false })) };
    }
    if (/FROM platform_feature_countries/.test(text)) {
      return { rows: Object.entries(countries).map(([feature_key, list]) => ({ feature_key, countries: list })) };
    }
    if (/FROM platform_feature_grants WHERE user_id/.test(text)) return { rows: grants.map((k) => ({ feature_key: k })) };
    if (/FROM platform_country_exceptions/.test(text)) return { rows: exceptions };
    if (/FROM users WHERE id/.test(text)) return { rows: [{ role: 'customer', ...user }] };
    return { rows: [] };
  });
}

beforeEach(() => {
  registry._resetForTests();
  mockQuery.mockReset();
  jest.clearAllMocks();
});

describe('country rules (pure)', () => {
  test('codes normalize from alpha-3 and reject unknown codes', () => {
    expect(rules.normalizeCountry('hti')).toBe('HT');
    expect(rules.normalizeCountry('USA')).toBe('US');
    expect(rules.normalizeCountry('uk')).toBe('GB');
    expect(rules.normalizeCountry('ZZZ')).toBeNull();
    expect(rules.normalizeCountryList(['us', 'HTI', 'US'])).toEqual(['HT', 'US']);
    expect(() => rules.normalizeCountryList(['XX1'])).toThrow();
  });

  test('verified country: Didit document first, then a confirmed service area, never an unconfirmed profile', () => {
    expect(rules.verifiedCountryOf({ documentCountry: 'HTI', diditStatus: 'verified', profileCountry: 'US', profileCountryConfirmed: true }))
      .toEqual({ country: 'HT', source: 'identity_document' });
    expect(rules.verifiedCountryOf({ documentCountry: 'HTI', diditStatus: 'pending', profileCountry: 'US', profileCountryConfirmed: true }))
      .toEqual({ country: 'US', source: 'service_area' });
    expect(rules.verifiedCountryOf({ profileCountry: 'US', profileCountryConfirmed: false })).toEqual({ country: null, source: null });
  });

  test('an empty list means everywhere; a restricted feature needs the country or an unexpired exception', () => {
    const map = new Map([['creditWallet', ['US']]]);
    const us = { documentCountry: 'US', diditStatus: 'verified', countryExceptions: new Map() };
    const fr = { documentCountry: 'FR', diditStatus: 'verified', countryExceptions: new Map() };
    expect(rules.countryAllows(new Map(), ['creditWallet'], fr)).toBe(true);
    expect(rules.countryAllows(map, ['creditWallet'], us)).toBe(true);
    expect(rules.countryAllows(map, ['creditWallet'], fr)).toBe(false);
    const withException = { ...fr, countryExceptions: new Map([['creditWallet', { expiresAt: null }]]) };
    expect(rules.countryAllows(map, ['creditWallet'], withException)).toBe(true);
    const expired = { ...fr, countryExceptions: new Map([['creditWallet', { expiresAt: new Date(Date.now() - 1000).toISOString() }]]) };
    expect(rules.countryAllows(map, ['creditWallet'], expired)).toBe(false);
    expect(rules.isMoneyFeature('creditWallet')).toBe(true);
    expect(rules.isMoneyFeature('templates')).toBe(false);
  });
});

describe('verified country recording (Didit webhook input)', () => {
  test('the issuing country is read from the Didit id_verification block and normalized', () => {
    expect(verifiedCountry.documentCountryOf({ issuing_state: 'HTI' })).toBe('HT');
    expect(verifiedCountry.documentCountryOf({ issuing_country: 'FRA' })).toBe('FR');
    expect(verifiedCountry.documentCountryOf({})).toBeNull();
    expect(verifiedCountry.documentCountryOf(null)).toBeNull();
  });

  test('recording stores the document country on the user and the session', async () => {
    const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    const saved = await verifiedCountry.recordDocumentCountry(db, {
      userId: USER.id, sessionId: 'sess-1', idVerification: { issuing_state: 'USA' },
    });
    expect(saved).toBe('US');
    expect(db.query).toHaveBeenCalledWith('UPDATE users SET didit_document_country = $2 WHERE id = $1', [USER.id, 'US']);
    expect(db.query).toHaveBeenCalledWith(
      'UPDATE identity_verifications SET document_country = $2 WHERE didit_session_id = $1',
      ['sess-1', 'US'],
    );
  });

  test('a missing column never breaks the verification itself', async () => {
    const db = { query: jest.fn().mockRejectedValue(new Error('column "didit_document_country" does not exist')) };
    await expect(verifiedCountry.recordDocumentCountry(db, {
      userId: USER.id, sessionId: 'sess-1', idVerification: { issuing_state: 'USA' },
    })).resolves.toBeNull();
  });

  test('no document country means nothing is recorded', async () => {
    const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    await expect(verifiedCountry.recordDocumentCountry(db, {
      userId: USER.id, sessionId: 'sess-1', idVerification: {},
    })).resolves.toBeNull();
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('registry enforces country rules as absence', () => {
  test('an invited person outside the allowed countries sees the feature as off (404), with no country wording', async () => {
    state({ countries: { creditWallet: ['US'] }, grants: ['creditWallet'], user: { ...VERIFIED, didit_document_country: 'FRA' } });
    const decision = await registry.resolveAccess('creditWallet', USER);
    expect(decision).toMatchObject({ allowed: false, reason: 'off' });
    expect(JSON.stringify(decision)).not.toMatch(/country|licen/i);
  });

  test('the same person in an allowed country is admitted', async () => {
    state({ countries: { creditWallet: ['US'] }, grants: ['creditWallet'], user: { ...VERIFIED, didit_document_country: 'USA' } });
    expect(await registry.resolveAccess('creditWallet', USER)).toMatchObject({ allowed: true });
  });

  test('an active exception admits; unknown country denies', async () => {
    state({
      countries: { creditWallet: ['US'] }, grants: ['creditWallet'],
      user: { ...VERIFIED, didit_document_country: 'FRA' },
      exceptions: [{ feature_key: 'creditWallet', expires_at: null }],
    });
    expect(await registry.resolveAccess('creditWallet', USER)).toMatchObject({ allowed: true });
    registry._resetForTests();
    state({ countries: { creditWallet: ['US'] }, grants: ['creditWallet'], user: { ...VERIFIED } });
    expect(await registry.resolveAccess('creditWallet', USER)).toMatchObject({ allowed: false, reason: 'off' });
  });

  test('a rule on the parent applies to its children', async () => {
    state({
      countries: { creditWallet: ['HT'] }, grants: ['creditWallet', 'creditCashout'],
      user: { ...VERIFIED, didit_document_country: 'USA' },
    });
    expect(await registry.resolveAccess('creditCashout', USER)).toMatchObject({ allowed: false, reason: 'off' });
  });

  test('admins are exempt (they operate the rules)', async () => {
    state({ countries: { creditWallet: ['US'] } });
    expect(await registry.resolveAccess('creditWallet', { id: ADMIN_A, role: 'admin' })).toMatchObject({ allowed: true });
  });

  test('verifiedCountry reads the cached context', async () => {
    state({ grants: ['creditWallet'], user: { ...VERIFIED, didit_document_country: 'HTI' } });
    await expect(registry.verifiedCountry(USER.id)).resolves.toEqual({ country: 'HT', source: 'identity_document' });
  });
});

describe('country exceptions (maker-checker, audit, report)', () => {
  function serviceState({ exception } = {}) {
    mockQuery.mockImplementation(async (sql, params) => {
      const text = String(sql);
      if (/SELECT id, email FROM users WHERE id/.test(text)) return { rows: [{ id: params[0], email: 'p@example.com' }] };
      if (/INSERT INTO platform_country_exceptions/.test(text)) {
        return { rows: [{ id: '44444444-4444-4444-8444-444444444444', user_id: params[0], email: params[1], feature_key: params[2], reason: params[3], source: params[4], source_id: params[5], expires_at: params[6], status: params[7], requires_second_approval: params[8], requested_by: params[9], approved_by: params[10], approved_at: params[11] }] };
      }
      if (/FROM platform_country_exceptions WHERE id = \$1 FOR UPDATE/.test(text)) return { rows: exception ? [exception] : [] };
      if (/UPDATE platform_country_exceptions/.test(text)) {
        const status = /status = 'rejected'/.test(text) ? 'rejected' : (/status = 'revoked'/.test(text) ? 'revoked' : 'active');
        return { rows: [{ ...exception, status, approved_by: params[1] }] };
      }
      return { rows: [] };
    });
  }

  test('a money exception waits for a second admin; a non-money one is active at once; both are audited', async () => {
    serviceState();
    const money = await countryAccess.createException({ key: 'creditWallet', userId: USER.id, reason: 'Pilot partner abroad', adminId: ADMIN_A });
    expect(money.exception.status).toBe('pending');
    const other = await countryAccess.createException({ key: 'franchise', userId: USER.id, reason: 'Partner visit abroad', adminId: ADMIN_A });
    expect(other.exception.status).toBe('active');
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'access_control.country_exception_requested' }));
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'access_control.country_exception_granted' }));
  });

  test('a reason is required and the end date must be in the future', async () => {
    serviceState();
    await expect(countryAccess.createException({ key: 'creditWallet', userId: USER.id, reason: 'x', adminId: ADMIN_A }))
      .rejects.toMatchObject({ code: 'reason_required' });
    await expect(countryAccess.createException({ key: 'creditWallet', userId: USER.id, reason: 'Valid reason', expiresAt: '2000-01-01', adminId: ADMIN_A }))
      .rejects.toMatchObject({ code: 'country_exception_expiry_past' });
    await expect(countryAccess.createException({ key: 'creditWallet', userId: USER.id, reason: 'Valid reason', expiresAt: '2999-01-01', adminId: ADMIN_A }))
      .rejects.toMatchObject({ code: 'country_exception_expiry_too_far' });
  });

  test('the requesting admin cannot approve their own money exception; another admin can', async () => {
    const exception = { id: '44444444-4444-4444-8444-444444444444', status: 'pending', user_id: USER.id, requested_by: ADMIN_A, feature_key: 'creditWallet' };
    serviceState({ exception });
    await expect(countryAccess.approveException({ id: exception.id, adminId: ADMIN_A })).rejects.toMatchObject({ status: 403 });
    const approved = await countryAccess.approveException({ id: exception.id, adminId: ADMIN_B });
    expect(approved.exception.status).toBe('active');
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'access_control.country_exception_approved' }));
  });

  test('an admin cannot request a money exception for themselves', async () => {
    serviceState();
    await expect(countryAccess.createException({ key: 'creditWallet', userId: ADMIN_A, reason: 'My own exception', adminId: ADMIN_A }))
      .rejects.toMatchObject({ status: 403, code: 'access_control_self_approval' });
  });

  test('a duplicate open exception is refused', async () => {
    mockQuery.mockImplementation(async (sql, params) => {
      const text = String(sql);
      if (/SELECT id, email FROM users WHERE id/.test(text)) return { rows: [{ id: params[0], email: 'p@example.com' }] };
      if (/INSERT INTO platform_country_exceptions/.test(text)) {
        const err = new Error('duplicate key value violates unique constraint');
        err.code = '23505';
        throw err;
      }
      return { rows: [] };
    });
    await expect(countryAccess.createException({ key: 'creditWallet', userId: USER.id, reason: 'Second request', adminId: ADMIN_A }))
      .rejects.toMatchObject({ status: 409, code: 'country_exception_exists' });
  });

  test('a pending exception can be rejected and an active one revoked, both audited', async () => {
    const pending = { id: '44444444-4444-4444-8444-444444444444', status: 'pending', user_id: USER.id, requested_by: ADMIN_A, feature_key: 'creditWallet' };
    serviceState({ exception: pending });
    const rejected = await countryAccess.rejectException({ id: pending.id, adminId: ADMIN_B, reason: 'Not justified' });
    expect(rejected.exception.status).toBe('rejected');
    const active = { ...pending, status: 'active' };
    serviceState({ exception: active });
    const revoked = await countryAccess.revokeException({ id: active.id, adminId: ADMIN_B, reason: 'No longer needed' });
    expect(revoked.exception.status).toBe('revoked');
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'access_control.country_exception_rejected' }));
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'access_control.country_exception_revoked' }));
  });

  test('changing allowed countries is audited with before and after', async () => {
    mockQuery.mockImplementation(async (sql) => (/SELECT countries FROM platform_feature_countries/.test(String(sql)) ? { rows: [{ countries: [] }] } : { rows: [] }));
    const result = await countryAccess.setFeatureCountries({ key: 'creditWallet', countries: ['usa', 'HT'], reason: 'Launch markets', adminId: ADMIN_A });
    expect(result).toMatchObject({ changed: true, countries: ['HT', 'US'], everywhere: false });
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'access_control.country_rule_changed', before: { countries: [] }, after: { countries: ['HT', 'US'] },
    }));
  });

  test('setting the same list again is a no-op and writes no audit row', async () => {
    mockQuery.mockImplementation(async (sql) => (/SELECT countries FROM platform_feature_countries/.test(String(sql)) ? { rows: [{ countries: ['HT', 'US'] }] } : { rows: [] }));
    const result = await countryAccess.setFeatureCountries({ key: 'creditWallet', countries: ['us', 'HTI'], reason: 'Launch markets', adminId: ADMIN_A });
    expect(result).toMatchObject({ changed: false, countries: ['HT', 'US'] });
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  test('the rules list covers every person-facing feature, everywhere by default', async () => {
    mockQuery.mockImplementation(async () => ({ rows: [] }));
    const features = await countryAccess.listCountryRules();
    expect(features.length).toBeGreaterThan(0);
    expect(features.every((f) => f.everywhere && f.countries.length === 0)).toBe(true);
    expect(features.some((f) => f.key === 'creditWallet' && f.money)).toBe(true);
    expect(features.some((f) => f.key === 'qrCredit')).toBe(false);
  });

  test('the exceptions report shows effective state, both admins and the verified country', async () => {
    const rows = [{
      id: '44444444-4444-4444-8444-444444444444', feature_key: 'creditWallet', user_id: USER.id,
      email: null, user_email: 'p@example.com', person_name: 'Pat Example', reason: 'Pilot partner abroad',
      source: 'admin', source_id: null, expires_at: new Date(Date.now() - 1000).toISOString(),
      status: 'active', requires_second_approval: true, requested_by: ADMIN_A, requested_by_name: 'Admin One',
      approved_by: ADMIN_B, approved_by_name: 'Admin Two', approved_at: new Date().toISOString(),
      revoked_at: null, revoke_reason: null, decision_note: null,
      didit_status: 'verified', didit_document_country: 'FRA', country: 'FR', country_confirmed: true,
      created_at: new Date().toISOString(),
    }];
    mockQuery.mockImplementation(async (sql) => (/FROM platform_country_exceptions e/.test(String(sql)) ? { rows } : { rows: [] }));
    const [one] = await countryAccess.listExceptions({});
    expect(one).toMatchObject({
      status: 'expired', featureKey: 'creditWallet', verifiedCountry: 'FR',
      requestedByName: 'Admin One', approvedByName: 'Admin Two', money: true,
    });
  });

  test('email-addressed exceptions bind when the invite is redeemed', async () => {
    const client = { query: jest.fn().mockResolvedValue({ rowCount: 1 }) };
    await expect(countryAccess.bindEmailExceptions(client, { userId: USER.id, email: 'P@Example.com' })).resolves.toBe(1);
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('UPDATE platform_country_exceptions'), [USER.id, 'p@example.com']);
    const missing = { query: jest.fn().mockRejectedValue(Object.assign(new Error('relation does not exist'), { code: '42P01' })) };
    await expect(countryAccess.bindEmailExceptions(missing, { userId: USER.id, email: 'p@example.com' })).resolves.toBe(0);
  });
});
