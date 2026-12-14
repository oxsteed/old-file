'use strict';

/**
 * BT-1 (open build list audit): every business-scoped route in
 * routes/businesses.js carries a requirePermission gate behind
 * requireBusinessAccess, so a member's effective permissions (role defaults
 * plus overrides) decide access at the route layer instead of the role floor
 * alone. Public, optionalAuth and user-scoped routes are listed explicitly.
 *
 * BT-2 (same audit): GET /:id/members keeps the roster readable for every
 * member but redacts email and pay rate unless the caller holds team.view /
 * payroll.view (owners hold both; a member always sees their own row).
 */

const express = require('express');
const request = require('supertest');

jest.mock('../middleware/auth', () => {
  const real = jest.requireActual('../middleware/auth');
  const identify = (req, _res, next) => {
    const id = req.get('x-test-user');
    if (id) req.user = { id, role: 'customer', email_verified: true };
    next();
  };
  return { ...real, authenticate: identify, optionalAuth: identify };
});

const mockResolveAccess = jest.fn();
jest.mock('../services/scopeModel', () => ({
  ...jest.requireActual('../services/scopeModel'),
  resolveBusinessAccess: (...args) => mockResolveAccess(...args),
}));

const mockPerms = jest.fn();
jest.mock('../services/permissionsService', () => ({
  ...jest.requireActual('../services/permissionsService'),
  getEffectivePermissions: (...args) => mockPerms(...args),
}));

const mockTeamAccess = jest.fn();
jest.mock('../utils/businessOwnership', () => ({
  ...jest.requireActual('../utils/businessOwnership'),
  canAccessBusinessTeam: (...args) => mockTeamAccess(...args),
}));

jest.mock('../services/restaurantWorkforceScope', () => ({
  context: jest.fn().mockResolvedValue({}),
  staffClause: jest.fn().mockReturnValue(''),
}));

const router = require('../routes/businesses');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');

const NO_BUSINESS_PERMISSION = new Set([
  // No business id in the path: public, token-based, or scoped to the caller.
  'get /invoices/public/:token',
  'post /vortex/redeem',
  'get /categories',
  'get /invitations',
  'post /invitations/:id/accept',
  'post /invitations/:id/decline',
  'get /managed',
  'get /media/:assetId',
  'get /attention',
  'get /',
  'post /',
  // Public storefront reads (optionalAuth / unauthenticated by design).
  'get /:id/public',
  'get /:id/status',
  'get /:id/reputation',
  'get /:id/profile',
  'get /:businessId/services',
  'get /:businessId/gallery',
  'get /:businessId/policies',
  'get /:businessId/faqs',
  'get /:businessId/hours',
  'get /:businessId/skills/search',
  'get /:businessId/skills',
]);

function routeEntries() {
  const entries = [];
  for (const layer of router.stack) {
    if (!layer.route) continue;
    for (const method of Object.keys(layer.route.methods)) {
      entries.push({ key: `${method} ${layer.route.path}`, handles: layer.route.stack.map((s) => s.handle) });
    }
  }
  return entries;
}

describe('BT-1: businesses.js route permission coverage', () => {
  const entries = routeEntries();

  test('the route table is non-trivial', () => {
    expect(entries.length).toBeGreaterThan(90);
  });

  test('every allowlisted public/user-scoped route still exists', () => {
    const keys = new Set(entries.map((e) => e.key));
    for (const allowed of NO_BUSINESS_PERMISSION) expect(keys.has(allowed)).toBe(true);
  });

  test('every other route runs requireBusinessAccess and then requirePermission', () => {
    const ungated = [];
    for (const { key, handles } of entries) {
      if (NO_BUSINESS_PERMISSION.has(key)) continue;
      const accessIdx = handles.findIndex((h) => h.scopeGate?.kind === 'business');
      const permIdx = handles.findIndex((h) => h.requiredPermissions);
      if (accessIdx === -1 || permIdx === -1 || permIdx < accessIdx) ungated.push(key);
    }
    expect(ungated).toEqual([]);
  });

  test('no route uses requirePermission with an empty permission list', () => {
    for (const { handles } of entries) {
      for (const h of handles) {
        if (h.requiredPermissions) expect(h.requiredPermissions.codes.length).toBeGreaterThan(0);
      }
    }
  });

  test('requireBusinessAccess still resolves permissions on gated routes', () => {
    // requirePermission fails closed (500) without req.permissions, so no
    // gated route may skip permission resolution.
    expect(typeof requireBusinessAccess).toBe('function');
    const source = require('fs').readFileSync(require.resolve('../routes/businesses'), 'utf8');
    expect(source).not.toMatch(/resolvePermissions:\s*false/);
  });
});

describe('BT-1: permission gate behavior through the real router', () => {
  const USER = '33333333-3333-4333-8333-333333333333';
  let app;

  beforeAll(() => {
    app = express();
    app.use(express.json());
    app.use('/api/businesses', router);
  });

  function actAs(role, permissions) {
    mockResolveAccess.mockResolvedValue({
      id: 7, business_name: 'Biz', is_primary: true, tax_rate: 0, owner_id: 'owner-id',
      effective_role: role, membership_id: 11, is_active: true, deleted_at: null,
    });
    mockPerms.mockResolvedValue({ permissions: new Set(permissions), raw: {} });
  }

  const call = (method, path) => request(app)[method](`/api/businesses/7${path}`).set('x-test-user', USER).send({});

  test.each([
    ['post', '/invoices', ['business.view']],
    ['delete', '/invoices/1', ['invoices.view']],
    ['get', '/invoices', ['business.view']],
    ['get', '/credit-revenue', ['business.view']],
    ['get', '/tax', ['invoices.view']],
    ['put', '/', ['business.view']],
    ['put', '/hours', ['business.edit_profile']],
    ['post', '/gallery', ['jobs.view_assigned']],
    ['post', '/clients', ['customers.view_all']],
    ['get', '/clients', ['business.view']],
    ['get', '/operations-summary', ['jobs.view_assigned']],
    ['get', '/analytics', ['analytics.view_summary']],
    ['get', '/goals', ['business.view']],
    ['post', '/calendar/events', ['calendar.view_all']],
  ])('%s %s is 403 permission_denied without the gating permission (%j)', async (method, path, held) => {
    actAs('employee', held);
    const res = await call(method, path === '/' ? '' : path);
    expect(res.status).toBe(403);
    expect(res.body.code || res.body.error?.code).toBe('permission_denied');
  });

  test('D-2169 (BO-A2): service writes deny below manager before the permission check', async () => {
    actAs('representative', ['business.edit_profile']);
    const res = await call('post', '/services');
    expect(res.status).toBe(403);
    expect(res.body.code || res.body.error?.code).toBe('business_role_required');
    actAs('manager', ['business.view']);
    const denied = await call('post', '/services');
    expect(denied.status).toBe(403);
    expect(denied.body.code || denied.body.error?.code).toBe('permission_denied');
  });

  test('a manager role floor alone is not enough: removing the permission denies the route', async () => {
    actAs('manager', ['team.view']);
    for (const [method, path] of [['post', '/members'], ['delete', '/members/5'], ['post', '/vortex-tokens']]) {
      const res = await call(method, path);
      expect([403]).toContain(res.status);
      expect(res.body.code || res.body.error?.code).toBe('permission_denied');
    }
  });

  test('GET /members stays open to a plain member holding business.view (employee portal roster)', async () => {
    actAs('employee', ['business.view']);
    const res = await call('get', '/members');
    expect(res.body.code || res.body.error?.code).not.toBe('permission_denied');
    expect(res.status).not.toBe(403);
  });

  test('delete client needs both customers.view_all and customers.edit_notes', async () => {
    actAs('representative', ['customers.edit_notes']);
    const denied = await call('delete', '/clients/9');
    expect(denied.status).toBe(403);
    actAs('manager', ['customers.edit_notes', 'customers.view_all']);
    const allowed = await call('delete', '/clients/9');
    expect(allowed.body.code || allowed.body.error?.code).not.toBe('permission_denied');
  });

  test('an unresolved business is still 404 before the permission check runs', async () => {
    mockResolveAccess.mockResolvedValue(null);
    const res = await call('post', '/invoices');
    expect(res.status).toBe(404);
  });
});

describe('BT-2: GET /:id/members redacts email and pay rate', () => {
  const { mockQuery, resetMocks } = require('./setup');
  const OWNER = 'owner-id';
  const VIEWER = '44444444-4444-4444-8444-444444444444';
  const OTHER = '55555555-5555-4555-8555-555555555555';
  const controller = require('../controllers/businessMembersController');

  const ROWS = [
    { id: 1, role: 'employee', status: 'active', invite_email: null, job_role: 'cook', pay_rate_cents: 2200, pay_rate_period: 'hour', user_id: VIEWER, first_name: 'Vi', last_name: 'Ewer', member_email: 'viewer@example.invalid' },
    { id: 2, role: 'employee', status: 'active', invite_email: null, job_role: 'cook', pay_rate_cents: 3100, pay_rate_period: 'hour', user_id: OTHER, first_name: 'Ot', last_name: 'Her', member_email: 'other@example.invalid' },
    { id: 3, role: 'employee', status: 'invited', invite_email: 'pending@example.invalid', job_role: null, pay_rate_cents: 1900, pay_rate_period: 'hour', user_id: null, first_name: null, last_name: null, member_email: null },
  ];

  beforeEach(() => {
    resetMocks();
    mockQuery.mockResolvedValue({ rows: ROWS.map((r) => ({ ...r })) });
    mockTeamAccess.mockResolvedValue({ id: 7, owner_id: OWNER });
  });

  async function list(userId, permissions) {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await controller.listMembers({ user: { id: userId }, params: { id: '7' }, permissions: permissions && new Set(permissions) }, res);
    return res;
  }

  test('a plain member sees names but no one else email or pay, and their own row in full', async () => {
    const res = await list(VIEWER, ['business.view']);
    expect(res.statusCode).toBe(200);
    const [own, other, pending] = res.body.members;
    expect(own).toMatchObject({ member_email: 'viewer@example.invalid', pay_rate_cents: 2200, restricted: { email: false, pay_rate: false } });
    expect(other).toMatchObject({ first_name: 'Ot', member_email: null, invite_email: null, pay_rate_cents: null, pay_rate_period: null, restricted: { email: true, pay_rate: true } });
    expect(pending).toMatchObject({ invite_email: null, pay_rate_cents: null });
    expect(JSON.stringify(res.body)).not.toMatch(/other@example|pending@example|3100|1900/);
    expect(mockTeamAccess).toHaveBeenCalled();
  });

  test('team.view reveals emails but not pay; payroll.view reveals pay but not emails', async () => {
    const team = await list(VIEWER, ['business.view', 'team.view']);
    expect(team.body.members[1]).toMatchObject({ member_email: 'other@example.invalid', pay_rate_cents: null });
    expect(team.body.members[2].invite_email).toBe('pending@example.invalid');
    const pay = await list(VIEWER, ['business.view', 'payroll.view']);
    expect(pay.body.members[1]).toMatchObject({ member_email: null, pay_rate_cents: 3100, pay_rate_period: 'hour' });
  });

  test('the owner sees everything', async () => {
    const res = await list(OWNER, ['business.view', 'team.view', 'payroll.view']);
    expect(res.body.members.every((m) => m.restricted.email === false && m.restricted.pay_rate === false)).toBe(true);
    expect(res.body.members[2]).toMatchObject({ invite_email: 'pending@example.invalid', pay_rate_cents: 1900 });
  });

  test('owner access without a resolved permission set still sees everything; a member without one sees nothing extra', async () => {
    const owner = await list(OWNER, undefined);
    expect(owner.body.members[1].member_email).toBe('other@example.invalid');
    const member = await list(VIEWER, undefined);
    expect(member.body.members[1].member_email).toBeNull();
    expect(member.body.members[0].member_email).toBe('viewer@example.invalid');
  });
});
