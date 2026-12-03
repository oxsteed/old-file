'use strict';

/**
 * BT-1 (Slice A, 25-item credit/business batch): every business-scoped route
 * mounted at /api/businesses carries a route-layer permission gate behind
 * requireBusinessAccess, so a member's effective permissions (role defaults
 * plus overrides) decide access instead of the role floor alone.
 *
 * Gates that count (all read req.permissions and fail closed):
 *   - requirePermission (requiredPermissions marker)
 *   - requireFinanceRead / requireFinanceWrite (finance-code gates)
 *   - requireBusinessMessageAccess / requireBusinessCalendarAccess
 *     (scoped gates: messagePermissionGate / calendarPermissionGate markers)
 *     — the 21 message/appointment routes in businessOperations are gated
 *     this way; a plain requirePermission would loosen their assign/payment
 *     rules, so no redundant gate is added there.
 *
 * The allowlist is the public / token / self-scoped / scope-exempt surface
 * only (storefront reads, Stripe callback, public quote/invoice links, the
 * customer self-service issue endpoints, the public waitlist join). It was
 * counted firsthand from the route table (523 routes; 36 allowlisted).
 * Owner-only routes carry a permission code too (owners hold every code),
 * so the rule is uniform: business access implies a permission gate.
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
  return { ...real, authenticate: identify, optionalAuth: identify, requireAuth: identify };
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

const ROUTERS = [
  ['businesses', '../routes/businesses'],
  ['businessOperations', '../routes/businessOperations'],
  ['businessProducts', '../routes/businessProducts'],
  ['businessProductPricing', '../routes/businessProductPricing'],
  ['businessFinance', '../routes/businessFinance'],
  ['businessRecurringBilling', '../routes/businessRecurringBilling'],
  ['businessStaff', '../routes/businessStaff'],
  ['businessReviewMgmt', '../routes/businessReviewMgmt'],
  ['businessMarketing', '../routes/businessMarketing'],
  ['businessWaitlist', '../routes/businessWaitlist'],
  ['businessPackages', '../routes/businessPackages'],
  ['businessHealthAlerts', '../routes/businessHealthAlerts'],
  ['businessLeads', '../routes/businessLeads'],
  ['businessCustomer360', '../routes/businessCustomer360'],
  ['businessLeadPipeline', '../routes/businessLeadPipeline'],
  ['businessMsgTemplates', '../routes/businessMsgTemplates'],
  ['businessIntegrations', '../routes/businessIntegrations'],
  ['businessTeam', '../routes/businessTeam'],
  ['businessOwnerConsole', '../routes/businessOwnerConsole', 'router'],
  ['propertyManager', '../routes/propertyManager', 'router'],
  ['pricingRulesAdmin', '../routes/pricingRulesAdmin'],
];

// Public / token / self-scoped / scope-exempt routes only. Anything added
// here must be public by design (no business membership is resolved).
const NO_BUSINESS_PERMISSION = new Set([
  // businesses.js public + caller-scoped surface.
  'get /', 'post /', 'get /managed', 'get /attention', 'get /categories',
  'get /media/:assetId', 'get /invitations', 'post /invitations/:id/accept',
  'post /invitations/:id/decline', 'post /vortex/redeem',
  'get /invoices/public/:token', 'get /:id/public', 'get /:id/status',
  'get /:id/reputation', 'get /:id/profile', 'get /:businessId/services',
  'get /:businessId/gallery', 'get /:businessId/policies', 'get /:businessId/faqs',
  'get /:businessId/hours', 'get /:businessId/skills', 'get /:businessId/skills/search',
  // Public quote / invoice links (token-based, no auth).
  'get /quotes/view/:token', 'post /quotes/view/:token/respond',
  // Stripe redirect target (verified state resolves the business).
  'get /:businessId/integrations/stripe/callback', 'get /integrations/stripe/callback',
  // Public storefront reads and the public booking door.
  'get /:businessId/services/:serviceId/slots',
  'get /:businessId/services/:serviceId/calculate-price',
  'post /:businessId/appointments',
  // Customer self-service issue reporting (reporter-scoped).
  'get /:businessId/appointments/:appointmentId/service-issues/mine',
  'post /:businessId/appointments/:appointmentId/service-issues',
  // Public storefront package list.
  'get /public/:businessId/packages',
  // Public pricing reads (storefront).
  'get /:businessId/products/:productId/bulk-pricing',
  'post /:businessId/product-pricing/calculate',
  // Public waitlist join.
  'post /:businessId/waitlist',
]);

// D-1194: these two reads are gated in the service (scopeFor), not by a
// route-level requirePermission. customers.view_all sees the full list,
// customers.view_assigned sees the assigned-only list, and anyone with
// neither gets 403 business_customer360_forbidden. A route-level
// customers.view_all gate would 403 assigned-only staff first.
const CONTROLLER_SCOPED = new Set([
  'get /:businessId/customer360/customers',
  'get /:businessId/customer360/customers/:customerKey',
]);

function routeEntries() {
  const entries = [];
  for (const [name, mod, exportKey] of ROUTERS) {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const loaded = require(mod);
    const router = exportKey ? loaded[exportKey] : loaded;
    for (const layer of router.stack || []) {
      if (!layer.route) continue;
      for (const method of Object.keys(layer.route.methods)) {
        entries.push({
          router: name,
          key: `${method} ${layer.route.path}`,
          handles: layer.route.stack.map((s) => s.handle),
        });
      }
    }
  }
  return entries;
}

function isGated(handles) {
  return handles.some((h) => h.requiredPermissions
    || h.messagePermissionGate !== undefined
    || h.calendarPermissionGate !== undefined
    || h.templateAccessGate !== undefined
    || /requireFinanceRead|requireFinanceWrite/.test(h.name || ''));
}

function hasBusinessAccess(handles) {
  return handles.some((h) => h.scopeGate?.kind === 'business'
    || /requireBusinessAccess|bizIdAccess|businessIdAccess/.test(h.name || ''));
}

describe('BT-1: /api/businesses route permission coverage (Slice A)', () => {
  const entries = routeEntries();

  test('the route table is non-trivial', () => {
    expect(entries.length).toBeGreaterThan(500);
  });

  test('every allowlisted public/user-scoped route still exists', () => {
    const keys = new Set(entries.map((e) => e.key));
    for (const allowed of NO_BUSINESS_PERMISSION) expect(keys.has(allowed)).toBe(true);
  });

  test('every business-access route carries a permission, finance, or scoped gate', () => {
    const ungated = [];
    for (const { router, key, handles } of entries) {
      if (NO_BUSINESS_PERMISSION.has(key) || CONTROLLER_SCOPED.has(key)) continue;
      if (!hasBusinessAccess(handles)) continue;
      if (!isGated(handles)) ungated.push(`${router} ${key}`);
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
});

describe('BT-1: a denied member gets 403 on a representative route per router', () => {
  const { resetMocks } = require('./setup');
  const USER = '33333333-3333-4333-8333-333333333333';
  let app;

  beforeAll(() => {
    app = express();
    app.use(express.json());
    for (const [, mod, exportKey] of ROUTERS) {
      // eslint-disable-next-line global-require, import/no-dynamic-require
      const loaded = require(mod);
      app.use('/api/businesses', exportKey ? loaded[exportKey] : loaded);
    }
  });

  beforeEach(() => { resetMocks(); });

  function actAs(role, permissions) {
    mockResolveAccess.mockResolvedValue({
      id: 7, business_name: 'Biz', is_primary: true, tax_rate: 0, owner_id: 'owner-id',
      effective_role: role, membership_id: 11, is_active: true, deleted_at: null,
    });
    mockPerms.mockResolvedValue({ permissions: new Set(permissions), raw: {} });
  }

  const call = (method, path) => request(app)[method](`/api/businesses/7${path}`).set('x-test-user', USER).send({});

  // One write per gated router: a manager holding only business.view must
  // be denied with permission_denied. The manager passes every role floor,
  // so the denial can only come from the permission gate.
  test.each([
    ['businessIntegrations', 'post', '/webhooks'],
    ['businessFinance', 'post', '/credit-topups'],
    ['businessMsgTemplates', 'post', '/message-templates'],
    ['businessPackages', 'post', '/packages'],
    ['businessReviewMgmt', 'post', '/reviews-manage/1/reply'],
    ['businessProducts', 'post', '/products'],
    ['businessProductPricing', 'post', '/product-pricing/rules'],
    ['businessRecurringBilling', 'post', '/recurring-billing'],
    ['pricingRulesAdmin', 'post', '/pricing/service/1/rules'],
    ['businessTeam', 'post', '/team/role-templates'],
    ['businessMarketing', 'post', '/broadcasts'],
    ['businessOperations', 'post', '/services/1/staff'],
    ['businessStaff', 'post', '/staff/shifts'],
    ['businessOwnerConsole', 'post', '/owner/quotes/1/approve'],
    ['propertyManager', 'post', '/properties'],
  ])('%s: %s %s is 403 permission_denied for a member without the code', async (_router, method, path) => {
    actAs('manager', ['business.view']);
    const res = await call(method, path);
    expect(res.status).toBe(403);
    expect(res.body.code || res.body.error?.code).toBe('permission_denied');
  });

  test('holding the gating code passes the route layer (no 403)', async () => {
    actAs('manager', ['business.view', 'products.manage']);
    const res = await call('post', '/packages');
    expect(res.status).not.toBe(403);
    expect(res.body.code || res.body.error?.code).not.toBe('permission_denied');
  });

  test('a manager role floor alone is not enough without the permission', async () => {
    actAs('manager', ['team.view']);
    const res = await call('post', '/staff/shifts');
    expect(res.status).toBe(403);
    expect(res.body.code || res.body.error?.code).toBe('permission_denied');
  });
});
