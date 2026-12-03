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
 *   - requireTemplateAccess (templateAccessGate marker, D-1193): the
 *     message-templates list/use routes pass on the template code OR the
 *     scoped message access OR a manager/owner role.
 *   - service-level scopeFor gate (D-1194): the two customer360 reads carry
 *     no route-stack gate; the service denies an actor holding neither
 *     customers.view_all nor customers.view_assigned with 403
 *     business_customer360_forbidden. Pinned by exact router + route in
 *     SERVICE_GATED_ROUTES below — never by blanket-whitelisting a router.
 *   - requirePermission('business.view') on the self-scoped exception
 *     escalate route (D-1195): already a requiredPermissions marker, so the
 *     detector sees it; only the representative-row expectation changed.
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

// D-1194: service-gated routes. The gate lives in the service (scopeFor),
// not the route stack, so the detector cannot see it on the handles. Pinned
// by exact router + route: a route joins this set only with a named decision
// and a service deny test. Adding a router here wholesale would hide a
// genuinely ungated route, so this set stays at exactly these two routes.
const SERVICE_GATED_ROUTES = new Set([
  'businessCustomer360 get /:businessId/customer360/customers',
  'businessCustomer360 get /:businessId/customer360/customers/:customerKey',
]);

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
      if (!isGated(handles) && !SERVICE_GATED_ROUTES.has(`${router} ${key}`)) ungated.push(`${router} ${key}`);
    }
    expect(ungated).toEqual([]);
  });

  test('the detector recognizes the new gate forms and still flags a bare route', () => {
    // requireTemplateAccess (D-1193) marks its gate with templateAccessGate.
    expect(isGated([{ templateAccessGate: { codes: ['templates.view'], mode: 'any' } }])).toBe(true);
    // A plain handler with no marker is not a gate, even behind business
    // access: business access alone (scopeGate) never counts as a gate.
    expect(isGated([() => {}])).toBe(false);
    expect(isGated([{ scopeGate: { kind: 'business' } }])).toBe(false);
    // requirePermission and the finance/scoped markers still count.
    expect(isGated([{ requiredPermissions: { codes: ['business.view'] } }])).toBe(true);
    expect(isGated([{ messagePermissionGate: {} }])).toBe(true);
    expect(isGated([{ calendarPermissionGate: {} }])).toBe(true);
    expect(isGated([function requireFinanceRead() {}])).toBe(true);
  });

  test('the service-gated pin stays at exactly the two customer360 reads', () => {
    expect([...SERVICE_GATED_ROUTES].sort()).toEqual([
      'businessCustomer360 get /:businessId/customer360/customers',
      'businessCustomer360 get /:businessId/customer360/customers/:customerKey',
    ]);
    const keys = new Set(entries.map((e) => `${e.router} ${e.key}`));
    for (const pinned of SERVICE_GATED_ROUTES) expect(keys.has(pinned)).toBe(true);
    // A neighbouring route on the same router is NOT covered by the pin.
    expect(SERVICE_GATED_ROUTES.has('businessCustomer360 get /:businessId/customer360/other')).toBe(false);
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
  const { errorHandler } = require('../middleware/errorHandler');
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
    // The production error handler (server/index.js) renders a service
    // AppError as JSON with its code. Without it, a service-level deny
    // (e.g. business_customer360_forbidden) surfaces as Express-default
    // HTML with no code, and the deny-code assertion below cannot read it.
    app.use(errorHandler);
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

  // Per-row overrides for routes whose gate changed under the gate fix:
  // - customer360 (D-1194): no route-stack gate; the service denies with
  //   business_customer360_forbidden, not permission_denied.
  // - escalate (D-1195): the gate code IS business.view, so the denied
  //   actor must lack business.view (team.view alone proves the role floor
  //   is not enough); a business.view holder passes the gate and the
  //   handler 404s on the unknown exception instead.
  const ROW_OVERRIDES = {
    'businessCustomer360|get|/customer360/customers': {
      permissions: ['business.view'], code: 'business_customer360_forbidden',
    },
    'businessOwnerConsole|post|/work/exceptions/1/escalate': {
      permissions: ['team.view'], code: 'permission_denied',
    },
  };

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
  ])('%s: %s %s is 403 for a member without the code', async (_router, method, path) => {
    const override = ROW_OVERRIDES[`${_router}|${method}|${path}`] || {};
    actAs('manager', override.permissions || ['business.view']);
    const res = await call(method, path);
    expect(res.status).toBe(403);
    expect(res.body.code || res.body.error?.code).toBe(override.code || 'permission_denied');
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
