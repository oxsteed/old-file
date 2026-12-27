'use strict';
// Access control center, sector layer: the stricter-of rule, the license
// lock under sector and bulk switches, maker-checker (same admin blocked),
// fail-closed behavior, env kill switches, sector invites and the starter set.

const mockQuery = jest.fn();
const mockClient = { query: (...a) => mockQuery(...a), release: jest.fn() };
jest.mock('../db', () => ({ query: (...a) => mockQuery(...a), connect: jest.fn(async () => mockClient) }));
jest.mock('../utils/email', () => ({ sendEmail: jest.fn(async () => ({ success: true })) }));

const registry = require('../services/access/featureRegistry');
const sectors = require('../services/access/sectorAccessService');
const { featureAccessGate, matchSector } = require('../middleware/featureAccessGate');
const { FEATURES } = require('../services/access/featureCatalog');
const { SECTORS, FEATURE_SECTOR, stricterLevel } = require('../services/access/sectorCatalog');

const A1 = '11111111-1111-1111-1111-111111111111';
const A2 = '22222222-2222-2222-2222-222222222222';
const U = '33333333-3333-3333-3333-333333333333';
const USER = { id: U, role: 'customer', email: 'ana@example.com' };
const ADMIN = { id: A1, role: 'admin' };
const LICENSE = { license_type: 'Lender', license_number: 'L-1', region: 'FL', expires_at: '2099-01-01' };

/**
 * Route SQL to canned answers. state: { levels, licenses, sectorLevels,
 * grants, sectorGrants, user, starter, extra: [[re, answer]] }.
 */
function state({
  levels = {}, licenses = {}, legalHolds = {}, sectorLevels = {}, grants = [], sectorGrants = [], user = {},
  starter = null, extra = [], sectorFail = false,
} = {}) {
  const calls = [];
  mockQuery.mockImplementation(async (sql, params) => {
    calls.push({ sql, params });
    for (const [re, fn] of extra) if (re.test(sql)) return typeof fn === 'function' ? fn(sql, params) : fn;
    if (/INSERT INTO platform_features/.test(sql)) return { rows: [] };
    if (/FROM platform_features f\s+LEFT JOIN platform_feature_licenses l ON l.feature_key = f.key\s*$/.test(sql)) {
      return {
        rows: FEATURES.map((f) => ({
          key: f.key,
          access_level: levels[f.key] || f.defaultLevel,
          requires_license: f.requiresLicense,
          legal_hold: Boolean(legalHolds[f.key]),
          ...(licenses[f.key] || {}),
        })),
      };
    }
    if (/FROM platform_sectors$/.test(sql.trim())) {
      if (sectorFail) throw new Error('db down');
      return { rows: SECTORS.map((s) => ({ key: s.key, access_level: sectorLevels[s.key] || s.defaultLevel })) };
    }
    if (/FROM platform_starter_set WHERE id = 1$/.test(sql.trim())) {
      return { rows: starter ? [starter] : [] };
    }
    if (/FROM platform_feature_grants WHERE user_id/.test(sql)) return { rows: grants.map((k) => ({ feature_key: k })) };
    if (/FROM platform_sector_grants WHERE user_id/.test(sql)) return { rows: sectorGrants.map((k) => ({ sector_key: k })) };
    if (/FROM users WHERE id/.test(sql)) return { rows: [{ id:U,email:USER.email,email_verified:true,is_active:true,role: 'customer', created_at: '2020-01-01', ...user }] };
    return { rows: [] };
  });
  return calls;
}
const audits = (calls) => calls.filter((c) => /INSERT INTO admin_audit_log/.test(c.sql)).map((c) => c.params[1]);

const env = { ...process.env };
beforeEach(() => {
  registry._resetForTests();
  mockQuery.mockReset();
  for (const k of ['LENDER_ENABLED', 'FRANCHISE_ENABLED', 'QR_CREDIT_ENABLED', 'LENDER_PILOT_USER_IDS', 'OXSTEED_LAUNCH_TEMPLATES']) delete process.env[k];
});
afterAll(() => { process.env = env; });

describe('catalog', () => {
  test('35 sectors, every feature mapped to a known sector', () => {
    expect(SECTORS).toHaveLength(35);
    expect(SECTORS.map((s) => s.key)).not.toContain('translator');
    const keys = new Set(SECTORS.map((s) => s.key));
    for (const f of FEATURES) expect(keys.has(FEATURE_SECTOR[f.key])).toBe(true);
  });

  test('stricterLevel orders off > invite_only > pro > public and fails closed', () => {
    expect(stricterLevel('public', 'pro')).toBe('pro');
    expect(stricterLevel('invite_only', 'pro')).toBe('invite_only');
    expect(stricterLevel('public', 'off')).toBe('off');
    expect(stricterLevel('public', 'nonsense')).toBe('off');
  });
});

describe('stricter-of rule', () => {
  test('feature public + sector invite_only -> invite_only for guests and free members', async () => {
    state({ sectorLevels: { product_marketplace: 'invite_only' } });
    expect(await registry.resolveAccess('templates', null)).toMatchObject({ level: 'invite_only', allowed: false, reason: 'invite_only' });
    expect(await registry.resolveAccess('templates', USER)).toMatchObject({ level: 'invite_only', allowed: false });
  });

  test('feature pro + sector public -> pro; feature public + sector pro -> pro', async () => {
    state({ levels: { templates: 'pro' } });
    expect(await registry.resolveAccess('templates', USER)).toMatchObject({ level: 'pro', reason: 'pro_required' });
    registry._resetForTests();
    state({ sectorLevels: { product_marketplace: 'pro' } });
    expect(await registry.resolveAccess('templates', USER)).toMatchObject({ level: 'pro', reason: 'pro_required' });
    registry._resetForTests();
    state({ sectorLevels: { product_marketplace: 'pro' }, user: { tier: 'pro', subscription_status: 'active' } });
    expect(await registry.resolveAccess('templates', USER)).toMatchObject({ allowed: true });
  });

  test('a sector grant opens an invite-only sector for its open features', async () => {
    // Control-state slice 2: the sector grant also needs a fresh verified Didit.
    state({
      sectorLevels: { product_marketplace: 'invite_only' },
      sectorGrants: ['product_marketplace'],
      user: { didit_status: 'verified', didit_verified_at: new Date().toISOString() },
    });
    expect(await registry.resolveAccess('templates', USER)).toMatchObject({ allowed: true, audience: 'invited' });
  });

  test('a sector grant never opens a feature that is itself invite-only', async () => {
    state({ levels: { templates: 'invite_only' }, sectorGrants: ['product_marketplace'] });
    expect(await registry.resolveAccess('templates', USER)).toMatchObject({ allowed: false, reason: 'invite_only' });
  });

  test('sector Off closes every feature in it, even for admins and grants (fail closed)', async () => {
    state({ sectorLevels: { product_marketplace: 'off' }, grants: ['templates'] });
    expect(await registry.resolveAccess('templates', USER)).toMatchObject({ level: 'off', allowed: false, reason: 'off' });
    expect(await registry.resolveAccess('templates', ADMIN)).toMatchObject({ allowed: false, reason: 'off' });
    expect(registry.isFeatureOn('templates')).toBe(false);
  });

  test('an unknown stored sector level fails closed to off', async () => {
    state({ sectorLevels: { product_marketplace: 'beta' } });
    expect(await registry.resolveAccess('templates', null)).toMatchObject({ level: 'off', allowed: false });
  });

  test('missing sector grants (query error) never open an invite-only sector', async () => {
    state({
      sectorLevels: { product_marketplace: 'invite_only' },
      extra: [[/FROM platform_sector_grants WHERE user_id/, () => { throw new Error('db down'); }]],
    });
    expect(await registry.resolveAccess('templates', USER)).toMatchObject({ allowed: false });
  });

  test('env kill switch still wins over an open sector', async () => {
    process.env.LENDER_ENABLED = 'false';
    state({ levels: { lender: 'public' }, licenses: { lender: LICENSE } });
    expect(await registry.resolveAccess('lender', ADMIN)).toMatchObject({ level: 'off', allowed: false });
  });
});

describe('license lock under sector switches', () => {
  test('opening the sector never opens a licensed feature without a license', async () => {
    state({ levels: { lender: 'public' }, sectorLevels: { investor: 'public' } });
    expect(await registry.resolveAccess('lender', null)).toMatchObject({ level: 'invite_only', allowed: false });
    expect(await registry.resolveAccess('lender', USER)).toMatchObject({ level: 'invite_only', allowed: false });
  });

  test('bulk sector preview lists licensed features as held back and applies without a second admin', async () => {
    // The investor feature itself sits at invite_only here, so opening the
    // sector opens nothing non-licensed: only the unlicensed lender is held
    // back, and the sector change applies at once. (Slice 0: with the
    // investor feature public, the same open would wait for a second admin.)
    state({ sectorLevels: { investor: 'invite_only' }, levels: { lender: 'public', investor: 'invite_only' } });
    const out = await sectors.previewSectorBulk({ keys: ['investor'], level: 'public' });
    const item = out.items.find((i) => i.key === 'investor');
    expect(item.action).toBe('apply');
    expect(item.heldBack.map((h) => h.key)).toContain('lender');
    expect(item.impacts.find((i) => i.key === 'lender')).toBeUndefined();
  });

  test('opening a sector that would open a licensed feature (valid license) waits for a second admin', async () => {
    const calls = state({
      sectorLevels: { investor: 'invite_only' },
      levels: { lender: 'public' },
      licenses: { lender: LICENSE },
      extra: [
        [/FROM platform_sectors WHERE key = ANY/, { rows: [{ key: 'investor', access_level: 'invite_only' }] }],
        [/INSERT INTO platform_sector_level_changes/, { rows: [{ id: 'c1' }] }],
      ],
    });
    const out = await sectors.applySectorBulk({ keys: ['investor'], level: 'public', reason: 'open investing', adminId: A1 });
    expect(out.items[0]).toMatchObject({ action: 'pending_second_approval', changeId: 'c1' });
    expect(calls.some((c) => /UPDATE platform_sectors SET access_level/.test(c.sql))).toBe(false);
    expect(audits(calls)).toEqual(['access_control.sector_change_requested']);
  });

  test('feature bulk: licensed without license held back, licensed with license pending, non-licensed opening waits', async () => {
    const calls = state({
      extra: [
        [/FOR UPDATE OF f/, {
          rows: [
            { key: 'lender', access_level: 'invite_only', requires_license: true },
            { key: 'invest', access_level: 'invite_only', requires_license: true, ...LICENSE },
            { key: 'templates', access_level: 'pro', requires_license: false },
          ],
        }],
        [/INSERT INTO platform_feature_level_changes[\s\S]*pending_second_approval/, { rows: [{ id: 'p1' }] }],
      ],
    });
    const out = await sectors.applyFeatureBulk({ keys: ['lender', 'invest', 'templates'], level: 'public', reason: 'launch day', adminId: A1 });
    const by = Object.fromEntries(out.items.map((i) => [i.key, i.action]));
    // Slice 0 (D-1276): the non-licensed templates graduation pro -> public
    // waits for a second admin like the licensed invest opening; nothing
    // applies at once in this batch.
    expect(by).toEqual({ lender: 'held_back', invest: 'pending_second_approval', templates: 'pending_second_approval' });
    const updates = calls.filter((c) => /UPDATE platform_features SET access_level/.test(c.sql));
    expect(updates).toEqual([]);
    expect(out.batchId).toMatch(/^[0-9a-f-]{36}$/);
    expect(out.summary).toMatchObject({ apply: 0, pending_second_approval: 2, held_back: 1 });
    expect(audits(calls)).toEqual(expect.arrayContaining(['access_control.level_change_requested', 'access_control.bulk_held_back']));
    expect(audits(calls)).not.toContain('access_control.level_changed');
  });

  test('feature bulk: a non-licensed opening waits, a demotion applies at once', async () => {
    const calls = state({
      extra: [
        [/FOR UPDATE OF f/, {
          rows: [
            { key: 'templates', access_level: 'invite_only', requires_license: false },
          ],
        }],
        [/INSERT INTO platform_feature_level_changes[\s\S]*pending_second_approval/, { rows: [{ id: 'p1' }] }],
      ],
    });
    const out = await sectors.applyFeatureBulk({ keys: ['templates'], level: 'public', reason: 'open templates', adminId: A1 });
    expect(out.items[0]).toMatchObject({ action: 'pending_second_approval', changeId: 'p1' });
    expect(out.summary).toMatchObject({ apply: 0, pending_second_approval: 1 });
    expect(calls.some((c) => /UPDATE platform_features SET access_level/.test(c.sql))).toBe(false);

    const demoteCalls = state({
      extra: [[/FOR UPDATE OF f/, {
        rows: [{ key: 'templates', access_level: 'public', requires_license: false }],
      }]],
    });
    const demoted = await sectors.applyFeatureBulk({ keys: ['templates'], level: 'invite_only', reason: 'pull back', adminId: A1 });
    expect(demoted.items[0]).toMatchObject({ action: 'apply' });
    expect(demoted.summary).toMatchObject({ apply: 1, pending_second_approval: 0 });
    expect(demoteCalls.some((c) => /UPDATE platform_features SET access_level/.test(c.sql))).toBe(true);
  });

  test('feature bulk: a legal-held feature never graduates, the rest of the batch still moves', async () => {
    const calls = state({
      extra: [
        [/FOR UPDATE OF f/, {
          rows: [
            { key: 'templates', access_level: 'pro', requires_license: false, legal_hold: true },
            { key: 'invest', access_level: 'invite_only', requires_license: true, ...LICENSE },
          ],
        }],
        [/INSERT INTO platform_feature_level_changes[\s\S]*pending_second_approval/, { rows: [{ id: 'p1' }] }],
      ],
    });
    const out = await sectors.applyFeatureBulk({ keys: ['templates', 'invest'], level: 'public', reason: 'launch day', adminId: A1 });
    const by = Object.fromEntries(out.items.map((i) => [i.key, i.action]));
    expect(by).toEqual({ templates: 'held_back', invest: 'pending_second_approval' });
    expect(out.items.find((i) => i.key === 'templates')).toMatchObject({ skip: 'legal_hold' });
    expect(out.summary).toMatchObject({ pending_second_approval: 1, held_back: 1 });
    expect(calls.some((c) => /UPDATE platform_features SET access_level/.test(c.sql))).toBe(false);
    expect(audits(calls)).toEqual(expect.arrayContaining(['access_control.level_change_requested', 'access_control.bulk_held_back']));
    // A demotion of the same held feature stays allowed.
    const demoteCalls = state({
      extra: [[/FOR UPDATE OF f/, {
        rows: [{ key: 'templates', access_level: 'pro', requires_license: false, legal_hold: true }],
      }]],
    });
    const demoted = await sectors.applyFeatureBulk({ keys: ['templates'], level: 'off', reason: 'pause it', adminId: A1 });
    expect(demoted.items[0]).toMatchObject({ action: 'apply' });
    expect(demoteCalls.some((c) => /UPDATE platform_features SET access_level/.test(c.sql))).toBe(true);
  });

  test('sector bulk: opening a sector that would open a non-licensed feature waits for a second admin', async () => {
    const calls = state({
      sectorLevels: { investor: 'invite_only' },
      levels: { lender: 'public' },
      licenses: { lender: LICENSE },
      extra: [
        [/FROM platform_sectors WHERE key = ANY/, { rows: [{ key: 'investor', access_level: 'invite_only' }] }],
        [/INSERT INTO platform_sector_level_changes/, { rows: [{ id: 'c1' }] }],
      ],
    });
    const out = await sectors.applySectorBulk({ keys: ['investor'], level: 'public', reason: 'open investing', adminId: A1 });
    // Slice 0 (D-1276): the licensed lender opens with a valid license, and
    // the non-licensed investor feature opens too, so the whole sector
    // change waits instead of applying at once.
    expect(out.items[0]).toMatchObject({ action: 'pending_second_approval', changeId: 'c1' });
    expect(out.items[0].impacts.map((i) => i.key)).toContain('investor');
    expect(out.summary).toMatchObject({ apply: 0, pending_second_approval: 1 });
    expect(calls.some((c) => /UPDATE platform_sectors SET access_level/.test(c.sql))).toBe(false);
    expect(audits(calls)).toEqual(['access_control.sector_change_requested']);
  });

  test('bulk needs a reason', async () => {
    state();
    await expect(sectors.applySectorBulk({ keys: ['food'], level: 'off', reason: '', adminId: A1 })).rejects.toMatchObject({ code: 'reason_required' });
    await expect(sectors.applyFeatureBulk({ keys: ['templates'], level: 'off', reason: ' ', adminId: A1 })).rejects.toMatchObject({ code: 'reason_required' });
  });

  test('staff sectors are skipped by bulk changes', async () => {
    state({ extra: [[/FROM platform_sectors WHERE key = ANY/, { rows: [{ key: 'admin_ops', access_level: 'off' }] }]] });
    const out = await sectors.applySectorBulk({ keys: ['admin_ops'], level: 'public', reason: 'try staff', adminId: A1 });
    expect(out.items[0]).toMatchObject({ action: 'skipped', skip: 'staff_only' });
  });

  test('closing many sectors applies at once with one batch id and one audit entry each', async () => {
    const calls = state({
      extra: [[/FROM platform_sectors WHERE key = ANY/, { rows: [{ key: 'food', access_level: 'public' }, { key: 'media', access_level: 'public' }] }]],
    });
    const out = await sectors.applySectorBulk({ keys: ['food', 'media'], level: 'off', reason: 'simplify launch', adminId: A1 });
    expect(out.summary.apply).toBe(2);
    expect(audits(calls)).toEqual(['access_control.sector_level_changed', 'access_control.sector_level_changed']);
    const inserts = calls.filter((c) => /INSERT INTO platform_sector_level_changes/.test(c.sql));
    expect(new Set(inserts.map((c) => c.params[4]))).toEqual(new Set([out.batchId]));
  });
});

describe('maker-checker', () => {
  const pendingSector = { id: 'c1', sector_key: 'investor', from_level: 'invite_only', to_level: 'public', reason: 'open', status: 'pending_second_approval', requested_by: A1, expires_at: '2099-01-01', batch_id: null };

  test('the same admin cannot approve a sector change', async () => {
    const calls = state({ extra: [[/FROM platform_sector_level_changes WHERE id = \$1 FOR UPDATE/, { rows: [pendingSector] }]] });
    await expect(sectors.approveSectorChange({ changeId: 'c1', adminId: A1 })).rejects.toMatchObject({ code: 'access_control_self_approval_forbidden', statusCode: 403 });
    expect(calls.some((c) => /UPDATE platform_sectors SET access_level/.test(c.sql))).toBe(false);
  });

  test('a distinct admin applies it', async () => {
    const calls = state({
      extra: [
        [/FROM platform_sector_level_changes WHERE id = \$1 FOR UPDATE/, { rows: [pendingSector] }],
        [/FROM platform_sectors WHERE key = \$1 FOR UPDATE/, { rows: [{ key: 'investor', access_level: 'invite_only' }] }],
      ],
    });
    await expect(sectors.approveSectorChange({ changeId: 'c1', adminId: A2 })).resolves.toMatchObject({ status: 'applied' });
    expect(calls.some((c) => /UPDATE platform_sectors SET access_level/.test(c.sql))).toBe(true);
  });

  test('the same admin cannot approve a batch', async () => {
    const batch = '44444444-4444-4444-4444-444444444444';
    const calls = state({
      extra: [[/FROM platform_feature_level_changes WHERE batch_id/, { rows: [{ id: 'p1', feature_key: 'invest', from_level: 'invite_only', to_level: 'public', requested_by: A1 }] }]],
    });
    await expect(sectors.approveBatch({ batchId: batch, adminId: A1 })).rejects.toMatchObject({ code: 'access_control_self_approval_forbidden' });
    expect(calls.some((c) => /UPDATE platform_features SET access_level/.test(c.sql))).toBe(false);
  });

  test('a distinct admin approves a batch and the bulk-created opening applies', async () => {
    const batch = '55555555-5555-5555-5555-555555555555';
    const calls = state({
      extra: [
        [/FROM platform_feature_level_changes WHERE batch_id/, { rows: [{ id: 'p1', feature_key: 'invest', from_level: 'invite_only', to_level: 'public', requested_by: A1 }] }],
        [/FOR UPDATE OF f/, { rows: [{ key: 'invest', access_level: 'invite_only', requires_license: true, legal_hold: false, ...LICENSE }] }],
      ],
    });
    await expect(sectors.approveBatch({ batchId: batch, adminId: A2 })).resolves.toMatchObject({ status: 'applied', batchId: batch });
    expect(calls.some((c) => /UPDATE platform_features SET access_level/.test(c.sql))).toBe(true);
    expect(calls.some((c) => /UPDATE platform_feature_level_changes[\s\S]*second_approved_by/.test(c.sql))).toBe(true);
  });

  test('a batch approval still refuses while a legal hold stands on the opening feature', async () => {
    const batch = '66666666-6666-6666-6666-666666666666';
    const calls = state({
      extra: [
        [/FROM platform_feature_level_changes WHERE batch_id/, { rows: [{ id: 'p1', feature_key: 'templates', from_level: 'invite_only', to_level: 'public', requested_by: A1 }] }],
        [/FOR UPDATE OF f/, { rows: [{ key: 'templates', access_level: 'invite_only', requires_license: false, legal_hold: true }] }],
      ],
    });
    await expect(sectors.approveBatch({ batchId: batch, adminId: A2 }))
      .rejects.toMatchObject({ code: 'legal_hold_blocks_graduation', statusCode: 409 });
    expect(calls.some((c) => /UPDATE platform_features SET access_level/.test(c.sql))).toBe(false);
  });

  test('a sector approval refuses while a held feature inside it would open', async () => {
    const calls = state({
      extra: [
        [/FROM platform_sector_level_changes WHERE id = \$1 FOR UPDATE/, { rows: [pendingSector] }],
        [/FROM platform_sectors WHERE key = \$1 FOR UPDATE/, { rows: [{ key: 'investor', access_level: 'invite_only' }] }],
        // Slice 0 (D-1277): the approval re-check reads fresh feature rows.
        [/f\.legal_hold,\s+l\.license_type/, { rows: [{ key: 'investor', access_level: 'public', requires_license: false, legal_hold: true }] }],
      ],
    });
    await expect(sectors.approveSectorChange({ changeId: 'c1', adminId: A2 }))
      .rejects.toMatchObject({ code: 'legal_hold_blocks_graduation', statusCode: 409 });
    expect(calls.some((c) => /UPDATE platform_sectors SET access_level/.test(c.sql))).toBe(false);
  });
});

describe('gate', () => {
  function run(path, user = null) {
    return new Promise((resolve) => {
      const req = { method: 'GET', path, user, get: () => undefined };
      const res = {
        statusCode: 200,
        status(c) { this.statusCode = c; return this; },
        json(b) { resolve({ status: this.statusCode, body: b }); return this; },
      };
      featureAccessGate()(req, res, () => resolve({ status: 'next' }));
    });
  }

  test('sector Off returns 404 on its own API prefix', async () => {
    state({ sectorLevels: { food: 'off' } });
    expect(await run('/api/food/restaurants')).toEqual({ status: 404, body: { error: 'Not found' } });
  });

  test('sector invite_only returns 403 with the early-access code; open sectors pass', async () => {
    state({ sectorLevels: { food: 'invite_only' } });
    expect(await run('/api/food/x', USER)).toMatchObject({ status: 403, body: { code: 'feature_invite_only', sector: 'food' } });
    registry._resetForTests();
    state();
    expect(await run('/api/food/x', USER)).toEqual({ status: 'next' });
  });

  test('provider callbacks are never sector-gated', () => {
    expect(matchSector('/api/food/webhooks/stripe')).toBeNull();
    expect(matchSector('/api/jobs/callback')).toBeNull();
    expect(matchSector('/api/jobs/123')).toEqual({ key: 'customer_jobs' });
  });

  test('resolution errors fail closed with 503', async () => {
    const spy = jest.spyOn(registry, 'resolveSectorAccess').mockRejectedValueOnce(new Error('boom'));
    state();
    expect(await run('/api/food/x', USER)).toMatchObject({ status: 503 });
    spy.mockRestore();
  });
});

describe('sector invites', () => {
  test('rejected for Off and staff sectors', async () => {
    state({ sectorLevels: { food: 'off' } });
    await expect(sectors.createSectorInvites({ sectorKeys: ['food'], emails: ['a@b.co'], adminId: A1 })).rejects.toMatchObject({ code: 'sector_invite_off' });
    await expect(sectors.createSectorInvites({ sectorKeys: ['admin_ops'], emails: ['a@b.co'], adminId: A1 })).rejects.toMatchObject({ code: 'sector_invite_staff' });
  });

  test('multi-sector invite stores one hashed code for all sectors', async () => {
    const calls = state({ extra: [[/INSERT INTO platform_sector_invites/, (sql, p) => ({ rows: [{ id: 'i1', email: p[1], user_id: null, expires_at: p[5] }] })]] });
    const out = await sectors.createSectorInvites({ sectorKeys: ['food', 'investor'], emails: ['a@b.co'], adminId: A1 });
    expect(out.invites[0].code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const insert = calls.find((c) => /INSERT INTO platform_sector_invites/.test(c.sql));
    expect(insert.params[0]).toEqual(['food', 'investor']);
    expect(insert.params[3]).toBe(sectors.hashSectorCode(out.invites[0].code));
    expect(JSON.stringify(insert.params)).not.toContain(out.invites[0].code);
    expect(audits(calls)).toEqual(['access_control.sector_invites_created']);
  });

  test('redeem grants the sectors plus every open feature, never Off or a licensed feature without a license', async () => {
    const code = 'ABCD-EFGH-JKLM';
    const calls = state({
      levels: { creatorMarketplace: 'off' },
      extra: [[/FROM platform_sector_invites\s+WHERE status = 'sent'/, { rows: [{ id: 'i1', code_hash: sectors.hashSectorCode(code), sector_keys: ['media', 'investor'] }] }]],
    });
    await expect(sectors.redeemSectorInvite({ code, user: USER })).resolves.toMatchObject({ redeemed: true, sectors: ['media', 'investor'] });
    const sectorGrants = calls.filter((c) => /INSERT INTO platform_sector_grants/.test(c.sql)).map((c) => c.params[0]);
    expect(sectorGrants).toEqual(['media', 'investor']);
    const featureGrants = calls.filter((c) => /INSERT INTO platform_feature_grants/.test(c.sql)).map((c) => c.params[0]);
    expect(featureGrants).toContain('oxsteedMedia');
    expect(featureGrants).not.toContain('creatorMarketplace'); // Off
    expect(featureGrants).not.toContain('lender'); // licensed, no license
    for (const g of calls.filter((c) => /INSERT INTO platform_feature_grants/.test(c.sql))) {
      expect(g.params.slice(2, 4)).toEqual(['sector_invite', 'i1']);
    }
  });

  test('a wrong code counts an attempt and grants nothing', async () => {
    const calls = state({ extra: [[/FROM platform_sector_invites\s+WHERE status = 'sent'/, { rows: [{ id: 'i1', code_hash: sectors.hashSectorCode('AAAA-AAAA-AAAA'), sector_keys: ['media'] }] }]] });
    await expect(sectors.redeemSectorInvite({ code: 'BBBB-BBBB-BBBB', user: USER })).rejects.toMatchObject({ code: 'invite_invalid' });
    expect(calls.some((c) => /SET attempts = attempts \+ 1/.test(c.sql))).toBe(true);
    expect(calls.some((c) => /INSERT INTO platform_sector_grants/.test(c.sql))).toBe(false);
  });

  test('revoking a redeemed sector invite removes only the access it created', async () => {
    const calls = state({ extra: [[/FROM platform_sector_invites WHERE id = \$1 FOR UPDATE/, { rows: [{ id: 'i1', status: 'redeemed', redeemed_by: U, sector_keys: ['media'] }] }]] });
    await sectors.revokeSectorInvite({ inviteId: 'i1', adminId: A1, reason: 'mistake made' });
    expect(calls.some((c) => /UPDATE platform_feature_grants[\s\S]*source = 'sector_invite' AND source_id = \$1/.test(c.sql))).toBe(true);
    expect(calls.some((c) => /UPDATE platform_sector_grants[\s\S]*source = 'invite' AND source_id = \$1/.test(c.sql))).toBe(true);
  });
});

describe('starter set', () => {
  const starter = { enabled: true, sector_keys: ['food', 'discover'], new_user_days: 30 };

  test('new accounts and guests see only starter sectors (plus invited ones); established accounts see all', async () => {
    state({ starter, user: { created_at: new Date().toISOString() }, sectorGrants: ['media'] });
    const fresh = await registry.resolveSectors(USER);
    expect(fresh.starter.active).toBe(true);
    expect(fresh.sectors.food.visible).toBe(true);
    expect(fresh.sectors.media.visible).toBe(true);
    expect(fresh.sectors.careers.visible).toBe(false);
    expect(fresh.sectors.careers.allowed).toBe(true); // search and direct links still work
    registry._resetForTests();
    state({ starter });
    const guest = await registry.resolveSectors(null);
    expect(guest.starter.active).toBe(true);
    registry._resetForTests();
    state({ starter, user: { created_at: '2020-01-01' } });
    const old = await registry.resolveSectors(USER);
    expect(old.starter.active).toBe(false);
    expect(old.sectors.careers.visible).toBe(true);
  });

  test('only Public, non-staff sectors can be saved', async () => {
    state({ sectorLevels: { media: 'invite_only' } });
    await expect(sectors.saveStarter({ sectorKeys: ['media'], newUserDays: 30, reason: 'launch set', adminId: A1 })).rejects.toMatchObject({ code: 'starter_sector_not_public' });
    await expect(sectors.saveStarter({ sectorKeys: ['admin_ops'], newUserDays: 30, reason: 'launch set', adminId: A1 })).rejects.toMatchObject({ code: 'starter_staff_sector' });
    await expect(sectors.saveStarter({ sectorKeys: ['food'], newUserDays: 0, reason: 'launch set', adminId: A1 })).rejects.toMatchObject({ code: 'starter_days_invalid' });
  });

  test('saving is audited', async () => {
    const calls = state();
    await sectors.saveStarter({ sectorKeys: ['food', 'discover'], newUserDays: 14, reason: 'launch set', adminId: A1 });
    expect(audits(calls)).toEqual(['access_control.starter_set_saved']);
  });
});
