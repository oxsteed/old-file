'use strict';
// Access control center: the global gate (path matching, 404/403 shapes,
// fail closed, kill switch), launchGate integration and admin permissions.

const express = require('express');
const request = require('supertest');

const mockQuery = jest.fn();
jest.mock('../db', () => ({ query: (...a) => mockQuery(...a), connect: jest.fn() }));
jest.mock('../middleware/auth', () => ({
  authenticate: (req, res, next) => {
    const h = req.headers['x-test-user'];
    if (!h) return res.status(401).json({ error: 'Authentication required' });
    req.user = JSON.parse(h);
    return next();
  },
}));
jest.mock('../middleware/adminAuth', () => ({
  requireAdmin: (req, res, next) => (['admin', 'super_admin'].includes(req.user?.role) ? next() : res.status(403).json({ error: 'admin' })),
  requirePermission: (perm) => (req, res, next) => ((req.user?.perms || []).includes(perm) ? next() : res.status(403).json({ error: 'perm', perm })),
}));
jest.mock('../middleware/rejectImpersonated', () => ({ rejectImpersonated: (req, res, next) => next() }));
jest.mock('../middleware/rateLimiter', () => ({ strictLimiter: (req, res, next) => next() }));

const registry = require('../services/access/featureRegistry');
const { FEATURES } = require('../services/access/featureCatalog');
const { featureAccessGate, matchFeature } = require('../middleware/featureAccessGate');

function dbState({ levels = {}, grants = [], user = {}, fail = false } = {}) {
  mockQuery.mockImplementation(async (sql) => {
    if (fail) throw new Error('db down');
    if (/FROM platform_features f/.test(sql)) {
      return { rows: FEATURES.map((f) => ({ key: f.key, access_level: levels[f.key] || f.defaultLevel, requires_license: f.requiresLicense })) };
    }
    if (/FROM platform_feature_grants WHERE user_id/.test(sql)) return { rows: grants.map((k) => ({ feature_key: k })) };
    if (/FROM users WHERE id/.test(sql)) return { rows: [{ role: 'customer', ...user }] };
    return { rows: [] };
  });
}

function gatedApp(user) {
  const app = express();
  app.use((req, res, next) => { if (user) req.user = user; next(); });
  app.use(featureAccessGate());
  app.all('*', (req, res) => res.json({ reached: true }));
  return app;
}

const USER = { id: '33333333-3333-3333-3333-333333333333', role: 'customer' };

beforeEach(() => { registry._resetForTests(); mockQuery.mockReset(); delete process.env.FRANCHISE_ENABLED; });

describe('path matching', () => {
  test('most specific feature wins and allow lists pass through', () => {
    expect(matchFeature('/api/oxsteed-credit/withdrawals')).toMatchObject({ key: 'creditCashout' });
    expect(matchFeature('/api/oxsteed-credit/cards')).toMatchObject({ key: 'creditWallet' });
    expect(matchFeature('/api/oxsteed-credit/status')).toBeNull();
    expect(matchFeature('/api/restaurants/12/pay-runs/4')).toMatchObject({ key: 'restaurantPayroll', params: { id: '12' } });
    expect(matchFeature('/api/restaurants/12/menu')).toBeNull();
    expect(matchFeature('/api/franchise/invitations/tok')).toBeNull();
    expect(matchFeature('/api/lender-invitations/accept')).toBeNull();
    expect(matchFeature('/API/Lender/raises')).toMatchObject({ key: 'lender' });
    expect(matchFeature('/api/subscription/identity/status')).toBeNull();
    expect(matchFeature('/api/verification/background-check/status')).toMatchObject({ key: 'helperBackgroundChecks' });
  });
});

describe('gate responses', () => {
  test('invite_only denies with plain early-access wording', async () => {
    dbState();
    const res = await request(gatedApp(USER)).get('/api/franchise/my-applications');
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: 'feature_invite_only', feature: 'franchise' });
    expect(JSON.stringify(res.body)).not.toMatch(/licen|regulat/i);
  });

  test('invited users pass', async () => {
    // Control-state slice 2: the grant passes the gate only with a fresh verified Didit.
    dbState({
      grants: ['franchise'],
      user: { didit_status: 'verified', didit_verified_at: new Date().toISOString() },
    });
    const res = await request(gatedApp(USER)).get('/api/franchise/my-applications');
    expect(res.body).toEqual({ reached: true });
  });

  test('invited users without Didit get identity_verification_required', async () => {
    dbState({ grants: ['franchise'] });
    const res = await request(gatedApp(USER)).get('/api/franchise/my-applications');
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: 'identity_verification_required', feature: 'franchise' });
  });

  test('invited users with stale Didit get identity_verification_stale', async () => {
    dbState({
      grants: ['franchise'],
      user: { didit_status: 'verified', didit_verified_at: '2020-01-01T00:00:00.000Z' },
    });
    const res = await request(gatedApp(USER)).get('/api/franchise/my-applications');
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: 'identity_verification_stale', feature: 'franchise' });
  });

  test('pro on a licensed feature without a license still answers invite-only', async () => {
    dbState({ levels: { lender: 'invite_only', franchise: 'pro' } });
    process.env.FRANCHISE_ENABLED = 'true';
    const res = await request(gatedApp(USER)).get('/api/franchise/x');
    // franchise is licensed and has no license: pro resolves to invite_only
    expect(res.body.code).toBe('feature_invite_only');
  });

  test('off returns the launch-gate 404 shape', async () => {
    dbState({ levels: { franchise: 'off' } });
    const res = await request(gatedApp({ ...USER, role: 'admin' })).get('/api/franchise/x');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });

  test('env kill switch wins over the database for invited users', async () => {
    process.env.FRANCHISE_ENABLED = 'false';
    dbState({ grants: ['franchise'] });
    const res = await request(gatedApp(USER)).get('/api/franchise/x');
    expect(res.status).toBe(404);
  });

  test('fails closed when the database is down', async () => {
    dbState({ fail: true });
    const res = await request(gatedApp(USER)).get('/api/franchise/x');
    expect(res.status).toBe(403);
  });

  test('unmatched paths and allow-listed paths are untouched', async () => {
    dbState();
    expect((await request(gatedApp(null)).get('/api/jobs')).body).toEqual({ reached: true });
    expect((await request(gatedApp(null)).get('/api/oxsteed-credit/status')).body).toEqual({ reached: true });
  });

  test('admin preview header shows the guest view to admins only', async () => {
    dbState();
    const admin = { ...USER, role: 'admin' };
    expect((await request(gatedApp(admin)).get('/api/franchise/x')).status).toBe(200);
    expect((await request(gatedApp(admin)).get('/api/franchise/x').set('X-OxSteed-Preview-As', 'guest')).status).toBe(403);
    expect((await request(gatedApp(USER)).get('/api/franchise/x').set('X-OxSteed-Preview-As', 'invited')).status).toBe(403);
  });
});

describe('launchGate honors the registry', () => {
  test('a launched key switched off in the registry 404s; public passes synchronously', async () => {
    const { launchGate } = require('../middleware/launchGate');
    const app = express();
    app.use('/api/templates', launchGate(), (req, res) => res.json({ reached: true }));
    dbState();
    await registry.getRegistry();
    expect((await request(app).get('/api/templates')).body).toEqual({ reached: true });
    dbState({ levels: { templates: 'off' } });
    registry.invalidate();
    await registry.getRegistry();
    expect((await request(app).get('/api/templates')).status).toBe(404);
  });

  test('launch visibility hides keys the person cannot use', async () => {
    const { resolveLaunchVisibilityFor } = require('../services/access/launchVisibility');
    dbState({ levels: { templates: 'pro' } });
    const out = await resolveLaunchVisibilityFor({ templates: true, franchise: true, consulting: true, creatorMarketplace: false }, USER, null);
    expect(out).toEqual({ templates: false, franchise: false, consulting: true, creatorMarketplace: false });
  });
});

describe('routes and permissions', () => {
  function app() {
    const a = express();
    a.use(express.json());
    a.use('/api/admin/access-control', require('../routes/adminAccessControl'));
    a.use('/api/feature-access', require('../routes/featureAccess'));
    return a;
  }
  const as = (u) => JSON.stringify(u);
  const admin = (perms) => as({ id: '11111111-1111-1111-1111-111111111111', role: 'admin', perms });

  test('admin API needs an admin with manage_settings', async () => {
    dbState();
    expect((await request(app()).get('/api/admin/access-control/features')).status).toBe(401);
    expect((await request(app()).get('/api/admin/access-control/features').set('x-test-user', as(USER))).status).toBe(403);
    const noPerm = await request(app()).get('/api/admin/access-control/features').set('x-test-user', admin([]));
    expect(noPerm.body).toMatchObject({ perm: 'manage_settings' });
    const ok = await request(app()).get('/api/admin/access-control/features').set('x-test-user', admin(['manage_settings']));
    expect(ok.status).toBe(200);
    expect(ok.body.summary.total).toBe(FEATURES.length);
  });

  test('second-admin approval needs approve_settings', async () => {
    dbState();
    const res = await request(app()).post('/api/admin/access-control/changes/abc/approve').set('x-test-user', admin(['manage_settings']));
    expect(res.body).toMatchObject({ perm: 'approve_settings' });
  });

  test('person API never exposes license data', async () => {
    dbState();
    const all = await request(app()).get('/api/feature-access');
    expect(all.status).toBe(200);
    // Invite-only is unseen unless invited: the person projection presents
    // it exactly as off, with no teaser for nav, search or direct routes.
    expect(all.body.features.lender).toEqual({ level: 'off', allowed: false, reason: 'off', visible: false });
    const one = await request(app()).get('/api/feature-access/lender');
    expect(one.body).toMatchObject({ key: 'lender', allowed: false, signedIn: false });
    for (const body of [all.body, one.body]) expect(JSON.stringify(body)).not.toMatch(/licen|regulat|requiresLicense/i);
  });

  test('switched-off features look like they do not exist', async () => {
    dbState({ levels: { lender: 'off' } });
    expect((await request(app()).get('/api/feature-access/lender')).status).toBe(404);
  });

  test('redeem and request need sign-in', async () => {
    dbState();
    expect((await request(app()).post('/api/feature-access/lender/redeem').send({ code: 'x' })).status).toBe(401);
    expect((await request(app()).post('/api/feature-access/lender/request').send({})).status).toBe(401);
  });
});
