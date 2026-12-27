'use strict';
// Access page (/access): invited / ready / apply groups computed from sector
// and feature levels, sector grants, invites tied to a verified email and
// the existing application states. Everything fails closed.

const mockQuery = jest.fn();
const mockClient = { query: (...a) => mockQuery(...a), release: jest.fn() };
jest.mock('../db', () => ({ query: (...a) => mockQuery(...a), connect: jest.fn(async () => mockClient) }));
jest.mock('../utils/email', () => ({ sendEmail: jest.fn(async () => ({ success: true })) }));

const registry = require('../services/access/featureRegistry');
const { listAccessAreas, AREAS } = require('../services/access/accessAreas');
const ctrl = require('../controllers/accessControlController');
const { FEATURES } = require('../services/access/featureCatalog');
const { SECTORS } = require('../services/access/sectorCatalog');

const U = '33333333-3333-3333-3333-333333333333';
const USER = { id: U, role: 'customer' };
const INVITE = '44444444-4444-4444-4444-444444444444';

function state({
  levels = {}, sectorLevels = {}, sectorGrants = [], user = {}, extra = [],
} = {}) {
  const calls = [];
  const granted = new Set(sectorGrants);
  mockQuery.mockImplementation(async (sql, params) => {
    calls.push({ sql, params });
    for (const [re, fn] of extra) if (re.test(sql)) return typeof fn === 'function' ? fn(sql, params) : fn;
    if (/INSERT INTO platform_sector_grants/.test(sql)) { granted.add(params[0]); return { rows: [] }; }
    if (/FROM platform_features f\s+LEFT JOIN platform_feature_licenses l ON l.feature_key = f.key\s*$/.test(sql)) {
      return {
        rows: FEATURES.map((f) => ({
          key: f.key, access_level: levels[f.key] || f.defaultLevel, requires_license: f.requiresLicense,
        })),
      };
    }
    if (/FROM platform_sectors$/.test(sql.trim())) {
      return { rows: SECTORS.map((s) => ({ key: s.key, access_level: sectorLevels[s.key] || s.defaultLevel })) };
    }
    if (/FROM platform_starter_set WHERE id = 1$/.test(sql.trim())) return { rows: [] };
    if (/FROM platform_feature_grants WHERE user_id/.test(sql)) return { rows: [] };
    if (/FROM platform_sector_grants WHERE user_id/.test(sql)) return { rows: [...granted].map((k) => ({ sector_key: k })) };
    if (/FROM users WHERE id/.test(sql)) {
      return { rows: [{ id: U, role: 'customer', created_at: '2020-01-01', email: 'marie@example.com', email_verified: true,is_active:true, ...user }] };
    }
    return { rows: [] };
  });
  return calls;
}

const keys = (list) => list.map((a) => a.sector);
const find = (res, sector) => [...res.invited, ...res.ready, ...res.apply].find((a) => a.sector === sector);

beforeEach(() => {
  registry._resetForTests();
  mockQuery.mockReset();
});

describe('groups', () => {
  test('guests see public areas with sign-in actions and nothing invited', async () => {
    state();
    const res = await listAccessAreas(null);
    expect(res.signedIn).toBe(false);
    expect(res.invited).toEqual([]);
    expect(keys(res.ready)).toContain('helper');
    expect(keys(res.apply)).toEqual(expect.arrayContaining(['business_owner', 'restaurant_owner', 'consultant']));
    for (const area of [...res.ready, ...res.apply]) {
      expect(area.action).toBe('sign_in');
      expect(area.href).toBe('/login?next=%2Faccess');
    }
  });

  test('signed in with no applications: ready areas open, others route into the existing application flow', async () => {
    state();
    const res = await listAccessAreas(USER);
    expect(find(res, 'helper')).toMatchObject({ group: 'ready', status: 'none', action: 'open', href: '/settings/access?apply=helper.offer_services' });
    expect(find(res, 'product_marketplace')).toMatchObject({ group: 'ready', action: 'open', href: '/products' });
    expect(find(res, 'business_owner')).toMatchObject({ group: 'apply', action: 'apply', href: '/settings/access?apply=business.own' });
    expect(find(res, 'restaurant_owner')).toMatchObject({ group: 'apply', action: 'apply', href: '/settings/access?apply=restaurant.own' });
  });

  test('Off sectors are hidden', async () => {
    state({ sectorLevels: { helper: 'off', franchise: 'off' } });
    const res = await listAccessAreas(USER);
    expect(find(res, 'helper')).toBeUndefined();
    expect(find(res, 'franchise')).toBeUndefined();
  });

  test('an area whose core feature is Off is hidden; an invite-only core feature hides it without an invite', async () => {
    state({ levels: { consulting: 'off', toolRentals: 'invite_only' } });
    const res = await listAccessAreas(USER);
    expect(find(res, 'consultant')).toBeUndefined();
    expect(find(res, 'tool_rental')).toBeUndefined();
  });

  test('franchise and Credit stay hidden while their core features are invite-only', async () => {
    state();
    const res = await listAccessAreas(USER);
    expect(find(res, 'franchise')).toBeUndefined();
    expect(find(res, 'oxsteed_credit')).toBeUndefined();
  });

  test('invite-only sectors are hidden without an invite', async () => {
    state({ sectorLevels: { restaurant_owner: 'invite_only', investor: 'invite_only' } });
    const res = await listAccessAreas(USER);
    expect(find(res, 'restaurant_owner')).toBeUndefined();
    expect(find(res, 'investor')).toBeUndefined();
  });

  test('a sector grant puts the area in the invited group, first, with a welcome screen', async () => {
    state({ sectorLevels: { restaurant_owner: 'invite_only', investor: 'invite_only' }, sectorGrants: ['restaurant_owner', 'investor'] });
    const res = await listAccessAreas(USER);
    expect(keys(res.invited)).toEqual(expect.arrayContaining(['restaurant_owner', 'investor']));
    expect(res.invited.find((a) => a.sector === 'restaurant_owner')).toMatchObject({
      status: 'ready', action: 'open', href: '/food/merchant', welcome: '/access/welcome/restaurant_owner',
    });
    expect(res.invited.find((a) => a.sector === 'investor').href).toBe('/investor/dashboard');
    expect(keys(res.apply)).not.toContain('restaurant_owner');
  });

  test('an invited sector that was later turned Off is not shown', async () => {
    state({ sectorLevels: { restaurant_owner: 'off' }, sectorGrants: ['restaurant_owner'] });
    expect((await listAccessAreas(USER)).invited).toEqual([]);
  });

  test('staff sectors never appear, even with a grant', async () => {
    state({ sectorGrants: ['admin_ops', 'reviewer'] });
    expect((await listAccessAreas(USER)).invited).toEqual([]);
  });

  test('a Pro sector the person cannot use yet offers an upgrade', async () => {
    state({ sectorLevels: { media: 'pro' } });
    expect(find(await listAccessAreas(USER), 'media')).toMatchObject({ group: 'apply', action: 'upgrade', href: '/upgrade' });
  });
});

describe('status from existing applications', () => {
  test('submitted / in_review requests show In review; a draft continues', async () => {
    state({
      extra: [[/FROM access_requests/, { rows: [
        { id: 7, capability: 'helper.offer_services', status: 'submitted' },
        { id: 8, capability: 'business.own', status: 'draft' },
        { id: 9, capability: 'consultant.accept_paying_clients', status: 'needs_information' },
      ] }]],
    });
    const res = await listAccessAreas(USER);
    expect(find(res, 'helper')).toMatchObject({ status: 'in_review', action: 'view', href: '/settings/access?request=7' });
    expect(find(res, 'business_owner')).toMatchObject({ status: 'draft', action: 'continue', href: '/settings/access?request=8' });
    expect(find(res, 'consultant')).toMatchObject({ status: 'needs_info', action: 'continue' });
  });

  test('an active grant shows Ready and opens the area', async () => {
    state({ extra: [[/FROM access_grants/, { rows: [{ capability: 'restaurant.own' }] }]] });
    const res = await listAccessAreas(USER);
    expect(find(res, 'restaurant_owner')).toMatchObject({ group: 'ready', status: 'ready', action: 'open', href: '/food/merchant' });
    // D-2009: state drives the section, not the catalog group.
    expect(keys(res.ready)).toContain('restaurant_owner');
    expect(keys(res.apply)).not.toContain('restaurant_owner');
  });

  // D-2009 (Emile, 2026-12-11 live): Business owner and Restaurant owner
  // showed Ready with Open but sat under Apply for access. A ready state
  // lands in Ready to use whatever the catalog group; apply and in-progress
  // states keep their catalog group.
  test('state drives the section: ready in Ready, apply and in-progress keep catalog group', async () => {
    state({
      extra: [
        [/FROM businesses b/, { rows: [{ id: 11, business_name: 'to pare food', has_restaurant: true }] }],
        [/FROM access_requests/, { rows: [
          { id: 7, capability: 'helper.offer_services', status: 'submitted' },
          { id: 9, capability: 'consultant.accept_paying_clients', status: 'needs_information' },
          { id: 10, capability: 'tool_owner.list_equipment', status: 'draft' },
        ] }],
      ],
    });
    const res = await listAccessAreas(USER);
    expect(keys(res.ready)).toEqual(expect.arrayContaining(['business_owner', 'restaurant_owner']));
    expect(keys(res.apply)).not.toContain('business_owner');
    expect(keys(res.apply)).not.toContain('restaurant_owner');
    expect(find(res, 'business_owner')).toMatchObject({ group: 'ready', status: 'ready', action: 'open' });
    // In-progress states keep their catalog group, as before.
    expect(keys(res.ready)).toContain('helper');
    expect(find(res, 'helper')).toMatchObject({ group: 'ready', status: 'in_review' });
    expect(keys(res.apply)).toContain('consultant');
    expect(find(res, 'consultant')).toMatchObject({ group: 'apply', status: 'needs_info' });
    expect(keys(res.apply)).toContain('tool_rental');
    expect(find(res, 'tool_rental')).toMatchObject({ group: 'apply', status: 'draft' });
    // An untouched apply area still applies.
    expect(keys(res.apply)).toContain('local_delivery');
    expect(find(res, 'local_delivery')).toMatchObject({ group: 'apply', status: 'none', action: 'apply' });
  });

  // D-1933: canonical ownership is authority for business.own and
  // restaurant.own, the same rule the gate applies per business. An owner
  // without a grant row is Ready, not Apply.
  test('an owner without a grant row is Ready for Business owner', async () => {
    state({ extra: [[/FROM businesses b/, { rows: [{ id: 11, has_restaurant: false }] }]] });
    const res = await listAccessAreas(USER);
    expect(find(res, 'business_owner')).toMatchObject({ status: 'ready', action: 'open', href: '/business-hub' });
    expect(find(res, 'restaurant_owner')).toMatchObject({ status: 'none', action: 'apply' });
  });

  test('an owner whose business has a restaurant is Ready for Restaurant owner too', async () => {
    state({ extra: [[/FROM businesses b/, { rows: [{ id: 11, business_name: 'to pare food', has_restaurant: true }, { id: 12, business_name: 'all car', has_restaurant: false }] }]] });
    const res = await listAccessAreas(USER);
    expect(find(res, 'business_owner')).toMatchObject({ status: 'ready', action: 'open', href: '/business-hub' });
    // One Open row per owned business; Restaurant owner lists only the
    // owned businesses that have a restaurant.
    expect(find(res, 'business_owner').businesses).toEqual([
      { id: 11, name: 'to pare food' }, { id: 12, name: 'all car' },
    ]);
    expect(find(res, 'restaurant_owner')).toMatchObject({ status: 'ready', action: 'open', href: '/food/merchant' });
    expect(find(res, 'restaurant_owner').businesses).toEqual([{ id: 11, name: 'to pare food' }]);
  });

  test('a non-owner without a grant still applies for the business areas', async () => {
    state({ extra: [[/FROM businesses b/, { rows: [] }]] });
    const res = await listAccessAreas(USER);
    expect(find(res, 'business_owner')).toMatchObject({ status: 'none', action: 'apply', href: '/settings/access?apply=business.own' });
    expect(find(res, 'restaurant_owner')).toMatchObject({ status: 'none', action: 'apply' });
  });

  test('franchise, Credit and partner states map to In review / Ready', async () => {
    // Both stay invite-only by default; people already in the program
    // keep seeing their area.
    state({
      extra: [
        [/FROM franchise_applications/, { rows: [{ status: 'screening' }] }],
        [/FROM credit_participants/, { rows: [{ status: 'active' }] }],
        [/FROM signup_provisioning_requests/, { rows: [{ status: 'pending' }] }],
      ],
    });
    const res = await listAccessAreas(USER);
    expect(find(res, 'franchise')).toMatchObject({ status: 'in_review', href: '/franchise/status' });
    expect(find(res, 'oxsteed_credit')).toMatchObject({ status: 'ready', action: 'open' });
    expect(find(res, 'partner_affiliate')).toMatchObject({ status: 'in_review' });
  });

  test('a rejected franchise application leaves the invite-only area hidden', async () => {
    state({ extra: [[/FROM franchise_applications/, { rows: [{ status: 'rejected' }] }]] });
    expect(find(await listAccessAreas(USER), 'franchise')).toBeUndefined();
  });

  test('an unreadable status source shows no status (fail closed)', async () => {
    state({ extra: [[/FROM access_grants|FROM access_requests/, () => { throw new Error('db down'); }]] });
    expect(find(await listAccessAreas(USER), 'restaurant_owner')).toMatchObject({ status: 'none', action: 'apply' });
  });
});

describe('invites tied to the verified email', () => {
  test('a pending invite for the verified email is claimed without a code', async () => {
    const calls = state({
      extra: [
        [/SELECT id FROM platform_sector_invites/, { rows: [{ id: INVITE }] }],
        [/SELECT id, sector_keys FROM platform_sector_invites/, { rows: [{ id: INVITE, sector_keys: ['restaurant_owner'] }] }],
      ],
    });
    const res = await listAccessAreas(USER);
    expect(res.claimed).toEqual(['restaurant_owner']);
    expect(res.invited.find((a) => a.sector === 'restaurant_owner')).toMatchObject({ justClaimed: true });
    const lookup = calls.find((c) => /SELECT id FROM platform_sector_invites/.test(c.sql));
    expect(lookup.params).toEqual([U, 'marie@example.com']);
    expect(calls.some((c) => /UPDATE platform_sector_invites SET status = 'redeemed'/.test(c.sql))).toBe(true);
  });

  test('an unverified email never claims an email invite', async () => {
    const calls = state({ user: { email_verified: false } });
    await listAccessAreas(USER);
    // Only invites addressed to the account itself can match: the email
    // parameter is blank, so no email-addressed invite is ever selected.
    const lookup = calls.find((c) => /SELECT id FROM platform_sector_invites/.test(c.sql));
    expect(lookup.params).toEqual([U, '']);
  });

  test('a claim that loses the race (row no longer pending) grants nothing', async () => {
    const calls = state({
      extra: [
        [/SELECT id FROM platform_sector_invites/, { rows: [{ id: INVITE }] }],
        [/SELECT id, sector_keys FROM platform_sector_invites/, { rows: [] }],
      ],
    });
    const res = await listAccessAreas(USER);
    expect(res.claimed).toEqual([]);
    expect(calls.some((c) => /INSERT INTO platform_sector_grants/.test(c.sql))).toBe(false);
  });
});

describe('endpoint', () => {
  const run = async (user) => {
    const res = { headers: {}, statusCode: 200, set(k, v) { this.headers[k] = v; return this; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await ctrl.accessAreas({ user }, res);
    return res;
  };

  test('answers with the groups and no-store', async () => {
    state();
    const res = await run(USER);
    expect(res.statusCode).toBe(200);
    expect(res.headers['Cache-Control']).toBe('no-store');
    expect(keys(res.body.ready)).toContain('helper');
  });

  test('fails closed with empty groups when the registry cannot load', async () => {
    mockQuery.mockImplementation(async () => { throw new Error('db down'); });
    const spy = jest.spyOn(registry, 'getRegistry').mockRejectedValueOnce(new Error('db down'));
    const res = await run(USER);
    spy.mockRestore();
    expect(res.statusCode).toBe(503);
    expect(res.body).toMatchObject({ invited: [], ready: [], apply: [], unavailable: true });
  });

  test('every catalogued area points at a sector that exists and is not staff-only', () => {
    for (const area of AREAS) {
      const def = SECTORS.find((s) => s.key === area.sector);
      expect(def).toBeDefined();
      expect(def.staffOnly).toBeFalsy();
    }
  });
});
