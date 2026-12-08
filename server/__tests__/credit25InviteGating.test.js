'use strict';

/**
 * Credit 25 slice B (invite gating): #67 bundle invites, #69 lender
 * absent, #71 pilot grants, #73 starter limits, #76 direction pauses.
 * Unit tests with fake clients; the freeze/unfreeze transaction lifecycle
 * is covered by credit25InviteGating.db.test.js.
 */

const { mockQuery, resetMocks } = require('./setup');

const starter = require('../services/creditCompliance/starterLimits');
const freeze = require('../services/creditDirectionFreezeService');
const lenderFlags = require('../services/lender/flags');
const { getFeatureDefinition } = require('../services/access/featureCatalog');
const { backfillPilotGrants, pilotIdsFor, pilotGrantDays } = require('../services/access/pilotGrants');
const featureAccess = require('../services/access/featureAccessService');

const USER = '11111111-1111-4111-8111-111111111111';
const ADMIN = '22222222-2222-4222-8222-222222222222';

function fakeClient(handlers) {
  const calls = [];
  return {
    calls,
    query: jest.fn(async (sql, params) => {
      calls.push([String(sql), params]);
      for (const h of handlers) {
        if (String(sql).includes(h.match)) {
          if (h.throws) throw h.throws;
          return { rows: typeof h.rows === 'function' ? h.rows(params) : h.rows, rowCount: h.rowCount ?? (Array.isArray(h.rows) ? h.rows.length : 0) };
        }
      }
      return { rows: [], rowCount: 0 };
    }),
  };
}

const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString();

beforeEach(() => {
  resetMocks();
  mockQuery.mockReset();
  jest.clearAllMocks();
});

describe('#67 one Credit program invite bundle', () => {
  test('creditWallet bundles cash-out and restaurant Credit together', () => {
    expect(getFeatureDefinition('creditWallet').bundle).toEqual(['creditCashout', 'restaurantCreditCustomer']);
    expect(getFeatureDefinition('restaurantCreditCustomer')).toMatchObject({
      parent: 'restaurantCredit',
      restaurantScopedCustomer: true,
    });
    expect(getFeatureDefinition('restaurantCreditCustomer').apiPrefixes).toContain('/api/restaurants/:id/topups');
  });

  test('grantAccess mints bundle children linked to the parent, inheriting expiry', async () => {
    const client = fakeClient([]);
    // The parent INSERT must return the grant id; the child INSERTs return none.
    client.query.mockImplementation(async (sql, params) => {
      client.calls.push([String(sql), params]);
      if (String(sql).includes('UPDATE platform_feature_grants SET revoked_at')) return { rows: [], rowCount: 0 };
      if (String(sql).includes('INSERT INTO platform_feature_grants')) {
        return { rows: String(sql).includes("'bundle'") ? [] : [{ id: 'parent-grant-1' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const expiresAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const id = await featureAccess._internals.grantAccess(client, {
      key: 'creditWallet', userId: USER, source: 'invite', sourceId: 'invite-1', grantedBy: ADMIN, expiresAt,
    });
    expect(id).toBe('parent-grant-1');
    const childInserts = client.calls.filter(([sql]) => sql.includes('INSERT INTO platform_feature_grants') && sql.includes("'bundle'"));
    expect(childInserts).toHaveLength(2);
    expect(childInserts.map(([, params]) => params[0]).sort()).toEqual(['creditCashout', 'restaurantCreditCustomer']);
    // Children link to the parent grant and inherit its expiry.
    for (const [, params] of childInserts) {
      expect(params[2]).toBe('parent-grant-1');
      expect(params[4]).toBe(expiresAt);
    }
  });

  test('revoking a bundle parent revokes its children', async () => {
    const client = fakeClient([
      { match: "source = 'bundle'", rows: [], rowCount: 2 },
    ]);
    const revoked = await featureAccess._internals.revokeBundleChildren(client, { parentGrantId: 'parent-grant-1', adminId: ADMIN });
    expect(revoked).toBe(2);
    const [sql, params] = client.calls.find(([s]) => s.includes("source = 'bundle'"));
    expect(params).toEqual(['parent-grant-1', ADMIN]);
    expect(sql).toContain('revoked_at = NOW()');
  });

  test('a non-bundle grant mints no children', async () => {
    const client = fakeClient([]);
    client.query.mockImplementation(async (sql, params) => {
      client.calls.push([String(sql), params]);
      if (String(sql).includes('UPDATE platform_feature_grants SET revoked_at')) return { rows: [], rowCount: 0 };
      if (String(sql).includes('INSERT INTO platform_feature_grants')) return { rows: [{ id: 'g-1' }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    await featureAccess._internals.grantAccess(client, { key: 'lender', userId: USER, source: 'admin', grantedBy: ADMIN });
    expect(client.calls.filter(([sql]) => sql.includes("'bundle'"))).toHaveLength(0);
  });
});

describe('#69 lender absent, no flags to the browser', () => {
  const savedEnv = {};
  beforeEach(() => {
    for (const k of ['LENDER_ENABLED', 'LENDER_PILOT_USER_IDS']) savedEnv[k] = process.env[k];
    delete process.env.LENDER_PILOT_USER_IDS;
  });
  afterEach(() => {
    for (const k of ['LENDER_ENABLED', 'LENDER_PILOT_USER_IDS']) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  test('a closed Lender is a 404, not a 503', () => {
    process.env.LENDER_ENABLED = 'false';
    expect(() => lenderFlags.requireLenderEnabled(USER)).toThrow(expect.objectContaining({ status: 404, code: 'not_found' }));
    expect(() => lenderFlags.requireLenderEnabled(USER)).not.toThrow(expect.objectContaining({ status: 503 }));
  });

  test('clientFlags sends { enabled: true } only to someone who can use it', () => {
    delete process.env.LENDER_ENABLED;
    expect(lenderFlags.clientFlags(USER, { canParticipate: true })).toEqual({ enabled: true });
    expect(lenderFlags.clientFlags(USER, { canParticipate: false })).toBeNull();
    process.env.LENDER_ENABLED = 'false';
    expect(lenderFlags.clientFlags(USER, { canParticipate: true })).toBeNull();
    expect(lenderFlags.clientFlags(USER)).toBeNull();
  });
});

describe('#71 pilot lists become expiring grants', () => {
  test('pilotGrantDays defaults to 180 and clamps', () => {
    delete process.env.PILOT_GRANT_DAYS;
    expect(pilotGrantDays()).toBe(180);
    process.env.PILOT_GRANT_DAYS = '90';
    expect(pilotGrantDays()).toBe(90);
    process.env.PILOT_GRANT_DAYS = '0';
    expect(pilotGrantDays()).toBe(180);
    process.env.PILOT_GRANT_DAYS = '9999';
    expect(pilotGrantDays()).toBe(180);
    delete process.env.PILOT_GRANT_DAYS;
  });

  test('pilotIdsFor keeps only UUIDs, deduplicated', () => {
    process.env.LENDER_PILOT_USER_IDS = ` ${USER}, not-a-uuid, ${USER} `;
    expect(pilotIdsFor('LENDER_PILOT_USER_IDS')).toEqual([USER]);
    delete process.env.LENDER_PILOT_USER_IDS;
  });

  test('backfill inserts expiring pilot grants and never re-grants', async () => {
    process.env.LENDER_PILOT_USER_IDS = USER;
    const queries = [];
    const db = {
      query: jest.fn(async (sql, params) => {
        queries.push(String(sql));
        return { rows: [{ user_id: USER }], rowCount: 1 };
      }),
    };
    const { FEATURES } = require('../services/access/featureCatalog');
    const out = await backfillPilotGrants({ db, features: FEATURES.filter((f) => f.key === 'lender') });
    expect(out.granted).toBe(1);
    expect(out.results[0]).toMatchObject({ featureKey: 'lender', listed: 1, granted: 1 });
    const sql = queries.join('\n');
    expect(sql).toContain("source, expires_at");
    expect(sql).toContain("NOW() + ($3::int * INTERVAL '1 day')");
    // A user who ever held a pilot grant is never re-granted.
    expect(sql).toContain("AND g.source = 'pilot'");
    expect(sql).toContain('NOT EXISTS');
    delete process.env.LENDER_PILOT_USER_IDS;
  });

  test('backfill skips features with no pilot list', async () => {
    const db = { query: jest.fn(async () => ({ rows: [], rowCount: 0 })) };
    const out = await backfillPilotGrants({ db, features: [{ key: 'creditWallet' }] });
    expect(out).toEqual({ results: [], granted: 0 });
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('#73 starter limits', () => {
  test('tiers grow with tenure, identity, KYC and a clean chargeback record', () => {
    expect(starter.tierFromFacts({ createdAt: daysAgo(5), diditVerified: true, kycTier: 3 })).toBe('starter');
    expect(starter.tierFromFacts({ createdAt: daysAgo(400), diditVerified: false, kycTier: 3 })).toBe('starter');
    expect(starter.tierFromFacts({ createdAt: daysAgo(45), diditVerified: true, kycTier: 3 })).toBe('growing');
    expect(starter.tierFromFacts({ createdAt: daysAgo(120), diditVerified: true, kycTier: 1 })).toBe('growing');
    expect(starter.tierFromFacts({ createdAt: daysAgo(120), diditVerified: true, kycTier: 2, recentChargebacks: 1 })).toBe('growing');
    expect(starter.tierFromFacts({ createdAt: daysAgo(120), diditVerified: true, kycTier: 2 })).toBe('established');
  });

  test('limits scale 0.25 / 0.5 / 1 by tier', () => {
    expect(starter.scaleLimit(100000, 'starter')).toBe(25000);
    expect(starter.scaleLimit(100000, 'growing')).toBe(50000);
    expect(starter.scaleLimit(100000, 'established')).toBe(100000);
    expect(starter.scaleLimit(100000, 'unknown')).toBe(25000);
  });

  test('unknown chargeback history never promotes', async () => {
    const client = fakeClient([
      { match: 'FROM users', rows: [{ created_at: daysAgo(200), didit_status: 'verified' }] },
      { match: 'oxsteed_credit_disputes', throws: new Error('relation missing') },
    ]);
    const tier = await starter.tierFor(client, USER);
    expect(['starter', 'growing']).toContain(tier);
    expect(tier).not.toBe('established');
  });

  test('a new load above the personal daily limit is refused with the current numbers', async () => {
    const client = fakeClient([
      { match: 'FROM users', rows: [{ created_at: daysAgo(2), didit_status: 'pending' }] },
      { match: 'FROM oxsteed_credit_topups', rows: [{ n: '240000' }] },
    ]);
    await expect(starter.assertTopupWithinPersonalLimit(client, { customerId: USER, amountCents: 20000, currencyCode: 'USD' }))
      .rejects.toMatchObject({ code: 'credit_daily_issuance_limit', fields: expect.objectContaining({ tier: 'starter' }) });
  });
});

describe('#76 direction pauses', () => {
  test('an open freeze blocks only its direction; an unreadable state fails closed', async () => {
    await expect(freeze.assertDirectionOpen(fakeClient([{ match: 'direction_freezes', rows: [{ id: 1 }] }]), 'money_in'))
      .rejects.toMatchObject({ code: 'credit_money_in_paused', status: 503 });
    await expect(freeze.assertDirectionOpen(fakeClient([{ match: 'direction_freezes', rows: [] }]), 'cash_out'))
      .resolves.toBeUndefined();
    await expect(freeze.assertDirectionOpen(fakeClient([{ match: 'direction_freezes', throws: new Error('down') }]), 'cash_out'))
      .rejects.toMatchObject({ code: 'credit_cash_out_paused' });
  });

  test('an unknown direction is rejected, never treated as open', async () => {
    await expect(freeze.assertDirectionOpen(fakeClient([]), 'sideways'))
      .rejects.toMatchObject({ code: 'credit_direction_invalid', status: 400 });
  });

  test('getDirectionFreezes reports both directions', async () => {
    const rows = [{ id: 7, direction: 'cash_out', reason: 'wave', frozen_by: ADMIN, frozen_at: new Date().toISOString(), cleared_at: null, cleared_by: null, clear_reason: null }];
    const out = await freeze.getDirectionFreezes(fakeClient([{ match: 'direction_freezes', rows }]));
    expect(out).toEqual([
      { direction: 'money_in', frozen: false, freeze: null },
      { direction: 'cash_out', frozen: true, freeze: expect.objectContaining({ id: '7', reason: 'wave' }) },
    ]);
  });
});
