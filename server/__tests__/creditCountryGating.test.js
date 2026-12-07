'use strict';

/**
 * Country access (items 1-5), invite gating (#67 bundle, #69 lender absent,
 * #71 pilot grants) and lending (#41 agreement, #45 sweep, #94 watchdog).
 */

const mockQuery = jest.fn();
jest.mock('../db', () => ({
  query: (...a) => mockQuery(...a),
  connect: jest.fn(async () => ({ query: (...a) => mockQuery(...a), release: jest.fn() })),
}));
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue({}) }));
jest.mock('../services/incidentStore', () => ({ recordIncident: jest.fn().mockResolvedValue({ persisted: true }) }));

const path = require('path');
const fs = require('fs');
const rules = require('../services/access/countryRules');
const registry = require('../services/access/featureRegistry');
const { FEATURES } = require('../services/access/featureCatalog');
const countryAccess = require('../services/access/countryAccessService');
const { logAdminAction } = require('../services/auditService');
const { recordIncident } = require('../services/incidentStore');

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
    state({ countries: { restaurantCredit: ['HT'] }, grants: ['restaurantCredit', 'restaurantCreditCustomer'], user: { ...VERIFIED, didit_document_country: 'USA' } });
    expect(await registry.resolveAccess('restaurantCreditCustomer', USER)).toMatchObject({ allowed: false, reason: 'off' });
  });

  test('admins are exempt (they operate the rules)', async () => {
    state({ countries: { creditWallet: ['US'] } });
    expect(await registry.resolveAccess('creditWallet', { id: ADMIN_A, role: 'admin' })).toMatchObject({ allowed: true });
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
      if (/UPDATE platform_country_exceptions/.test(text)) return { rows: [{ ...exception, status: 'active', approved_by: params[1] }] };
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
  });

  test('the requesting admin cannot approve their own money exception; another admin can', async () => {
    const exception = { id: '44444444-4444-4444-8444-444444444444', status: 'pending', user_id: USER.id, requested_by: ADMIN_A, feature_key: 'creditWallet' };
    serviceState({ exception });
    await expect(countryAccess.approveException({ id: exception.id, adminId: ADMIN_A })).rejects.toMatchObject({ status: 403 });
    const approved = await countryAccess.approveException({ id: exception.id, adminId: ADMIN_B });
    expect(approved.exception.status).toBe('active');
  });

  test('changing allowed countries is audited with before and after', async () => {
    mockQuery.mockImplementation(async (sql) => (/SELECT countries FROM platform_feature_countries/.test(String(sql)) ? { rows: [{ countries: [] }] } : { rows: [] }));
    const result = await countryAccess.setFeatureCountries({ key: 'creditWallet', countries: ['usa', 'HT'], reason: 'Launch markets', adminId: ADMIN_A });
    expect(result).toMatchObject({ changed: true, countries: ['HT', 'US'], everywhere: false });
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'access_control.country_rule_changed', before: { countries: [] }, after: { countries: ['HT', 'US'] },
    }));
  });
});

describe('#67 one Credit program invite', () => {
  test('a creditWallet grant mints the bundle children linked to the parent grant', async () => {
    const { grantAccess } = require('../services/access/featureAccessService')._internals;
    const calls = [];
    const client = {
      query: jest.fn(async (sql, params) => {
        calls.push([String(sql), params]);
        if (/INSERT INTO platform_feature_grants/.test(String(sql)) && params[2] !== 'bundle') return { rows: [{ id: 'parent-grant' }] };
        return { rows: [] };
      }),
    };
    await grantAccess(client, { key: 'creditWallet', userId: USER.id, source: 'invite' });
    const children = calls.filter(([sql, p]) => /INSERT INTO platform_feature_grants/.test(sql) && p[2] === 'parent-grant');
    expect(children.map(([, p]) => p[0]).sort()).toEqual(['creditCashout', 'restaurantCreditCustomer']);
    // Expired grants are retired first so a fresh grant can replace them.
    expect(calls[0][0]).toContain('expires_at <= NOW()');
  });
});

describe('#71 pilot lists become expiring grants', () => {
  test('backfills listed users once, with an expiry, never re-granting a revoked pilot', async () => {
    const { backfillPilotGrants } = require('../services/access/pilotGrants');
    const db = { query: jest.fn(async () => ({ rows: [{ user_id: USER.id }] })) };
    const prev = process.env.LENDER_PILOT_USER_IDS;
    process.env.LENDER_PILOT_USER_IDS = `${USER.id}, not-a-uuid`;
    try {
      const out = await backfillPilotGrants({ db, features: FEATURES.filter((f) => f.key === 'lender') });
      expect(out.granted).toBe(1);
      const [sql, params] = db.query.mock.calls[0];
      expect(sql).toContain("'pilot'");
      expect(sql).toContain("g.source = 'pilot'");
      expect(params[1]).toEqual([USER.id]);
      expect(params[2]).toBe(180);
    } finally {
      if (prev === undefined) delete process.env.LENDER_PILOT_USER_IDS; else process.env.LENDER_PILOT_USER_IDS = prev;
    }
  });
});

describe('#69 lender is absent when closed', () => {
  test('closed lender answers 404 and sends no flags', () => {
    const flags = require('../services/lender/flags');
    const prev = process.env.LENDER_ENABLED;
    process.env.LENDER_ENABLED = 'false';
    try {
      expect(() => flags.requireLenderEnabled('u')).toThrow(expect.objectContaining({ status: 404, code: 'not_found' }));
      expect(flags.clientFlags('u')).toBeNull();
    } finally {
      if (prev === undefined) delete process.env.LENDER_ENABLED; else process.env.LENDER_ENABLED = prev;
    }
    expect(flags.clientFlags('u', { canParticipate: false })).toBeNull();
    const open = flags.clientFlags('u', { canParticipate: true });
    expect(open === null || (open.enabled === true && !('lenderPilot' in open))).toBe(true);
  });
});

describe('#41 lender agreement evidence', () => {
  const agreement = require('../services/lender/agreement');

  test('the pinned document matches the English text members see', () => {
    const en = JSON.parse(fs.readFileSync(path.join(__dirname, '../../client/src/locales/en.json'), 'utf8'));
    expect(agreement.DOCUMENT.title).toBe(en.lender.setup.agreementTitle);
    expect(agreement.DOCUMENT.body).toBe(en.lender.setup.agreementIntro);
    expect(agreement.currentAgreement().documentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  test('signing an old version or a different document is refused', async () => {
    await expect(agreement.signAgreement({ userId: USER.id, agreementVersion: 'lender-agreement-0', documentHash: agreement.documentHash() }))
      .rejects.toMatchObject({ status: 409, code: 'lender_agreement_outdated' });
    await expect(agreement.signAgreement({ userId: USER.id, agreementVersion: agreement.VERSION, documentHash: 'f'.repeat(64) }))
      .rejects.toMatchObject({ status: 409 });
  });

  test('a valid signature stores IP, user agent and hash once', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (/UPDATE lender_profiles/.test(String(sql))) return { rows: [{ user_id: USER.id }] };
      return { rows: [] };
    });
    const { VERSION, documentHash } = agreement;
    const result = await agreement.signAgreement({ userId: USER.id, agreementVersion: VERSION, documentHash: documentHash(), ip: '203.0.113.9', userAgent: 'UA/1' });
    expect(result.replayed).toBe(false);
    const insert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO lender_agreement_signatures/.test(String(sql)));
    expect(insert[1]).toEqual([USER.id, VERSION, documentHash(), '203.0.113.9', 'UA/1']);
  });
});

describe('#45 payout sweep records failures', () => {
  const jobs = require('../services/lender/workerJobs');
  const payoutService = require('../services/lender/payoutService');

  test('without a requester the sweep reports it and opens an incident when payouts are due', async () => {
    mockQuery.mockResolvedValue({ rows: [{ id: 'sp1' }] });
    const out = await jobs.sweepDueInterestPayouts({ requesterId: '' });
    expect(out).toMatchObject({ skipped: true, reason: 'requester_not_configured', due: 1 });
    expect(recordIncident).toHaveBeenCalledWith(expect.objectContaining({ type: 'lender_payout_worker_unconfigured' }));
  });

  test('a row that cannot queue is recorded; a row that queues resolves its failure', async () => {
    mockQuery.mockImplementation(async (sql) => (/FROM lender_scheduled_payouts sp/.test(String(sql)) ? { rows: [{ id: 'ok' }, { id: 'bad' }] } : { rows: [] }));
    const spy = jest.spyOn(payoutService, 'queuePayoutRelease').mockImplementation(async ({ scheduledPayoutId }) => {
      if (scheduledPayoutId === 'bad') { const e = new Error('principal guard'); e.code = 'lender_principal_guard'; throw e; }
      return {};
    });
    const out = await jobs.sweepDueInterestPayouts({ requesterId: ADMIN_A });
    expect(out).toMatchObject({ queued: 1, failed: 1 });
    expect(mockQuery.mock.calls.some(([sql, p]) => /INSERT INTO lender_payout_sweep_failures/.test(String(sql)) && p[0] === 'bad' && p[1] === 'lender_principal_guard')).toBe(true);
    expect(mockQuery.mock.calls.some(([sql, p]) => /SET resolved_at = NOW\(\)/.test(String(sql)) && p[0] === 'ok')).toBe(true);
    spy.mockRestore();
  });
});

describe('#94 lender workers in the watchdog', () => {
  test('all four lender jobs are watched and report heartbeats', async () => {
    const { WORKER_CONFIG } = require('../services/oxsteedCreditWorkerConfig');
    const names = WORKER_CONFIG.map((w) => w.jobName);
    expect(names).toEqual(expect.arrayContaining(['lender-reservation-expiry', 'lender-invite-expiry', 'lender-due-interest-payouts', 'lender-maturity-sweep']));
    const jobs = require('../services/lender/workerJobs');
    mockQuery.mockResolvedValue({ rows: [] });
    await expect(jobs.withLenderHeartbeat('lender-maturity-sweep', async () => ({ matured: 2 }))).resolves.toEqual({ matured: 2 });
    expect(mockQuery.mock.calls.some(([sql, p]) => /oxsteed_credit_worker_heartbeats/.test(String(sql)) && p[0] === 'lender-maturity-sweep')).toBe(true);
    await expect(jobs.withLenderHeartbeat('lender-maturity-sweep', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
  });
});
