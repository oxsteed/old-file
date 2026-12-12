'use strict';

/**
 * Group 6 audit fix slice S2 (2026-12-12): rejectImpersonated gaps.
 *
 * Finding 1 (HIGH): businessStaff.js and businessOperations.js had zero
 *   impersonation guards; an impersonated session could run the schedule
 *   and appointment status. Every write route in both files is guarded;
 *   reads stay open (the businessOwnerConsole write()/biz() convention).
 * Finding 3 / A4 (MED): invite accept/decline, member invite/revoke/
 *   resend/expire, workspace-context set, business message send/claim
 *   (covered by the operations sweep), job-chat send.
 * Finding 4 (slice C): businessFinance quote/expense mutations lacked the
 *   guard their quote-standards/templates neighbours carry; the refund
 *   request and recurring-billing mutations in the same router are the
 *   same class and are guarded too. The public quote-token respond route
 *   has no session at all, so it cannot carry the guard.
 *
 * Pinned twice: router-stack inspection (guard mounted on the exact
 * method+path) and behaviour (impersonated session gets 403
 * impersonation_blocked and the handler never runs; a normal session
 * still reaches the handler; reads still work while impersonated).
 * Controllers and access middleware are stubbed: this suite pins the
 * guard wiring, not controller behaviour.
 */

const express = require('express');
const request = require('supertest');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');

// ── Auth/access stubs: impersonation arrives via the x-impersonated header ──
jest.mock('../middleware/auth', () => {
  const auth = (req, _res, next) => {
    req.user = { id: 'user-1' };
    req.isImpersonated = req.headers['x-impersonated'] === '1';
    next();
  };
  return { authenticate: auth, requireAuth: auth, optionalAuth: (_req, _res, next) => next() };
});
jest.mock('../middleware/requireBusinessAccess', () => () => (req, _res, next) => {
  req.business = { id: req.params.businessId || req.params.id, owner_id: 'owner-1', business_name: 'Biz' };
  next();
});
jest.mock('../middleware/requirePermission', () => () => (_req, _res, next) => next());
jest.mock('../middleware/requireBusinessCalendarAccess', () => ({
  requireBusinessCalendarAccess: () => (_req, _res, next) => next(),
}));
jest.mock('../middleware/requireBusinessMessageAccess', () => ({
  requireBusinessMessageAccess: () => (_req, _res, next) => next(),
}));
jest.mock('../middleware/requireBusinessFinance', () => ({
  requireFinanceRead: () => (_req, _res, next) => next(),
  requireFinanceWrite: () => (_req, _res, next) => next(),
}));
jest.mock('../middleware/scopeGates', () => ({ scopeExempt: () => (_req, _res, next) => next() }));
jest.mock('../middleware/enforceBookingRules', () => (_req, _res, next) => next());
jest.mock('../middleware/validateFileUpload', () => (_req, _res, next) => next());
jest.mock('../middleware/requireEmailVerified', () => (_req, _res, next) => next());
jest.mock('../middleware/checkRestrictions', () => () => (_req, _res, next) => next());
jest.mock('../middleware/featureFlags', () => ({
  requireFeatureEnabled: () => (_req, _res, next) => next(),
}));
jest.mock('../middleware/upload', () => ({
  single: () => (_req, _res, next) => next(),
  fields: () => (_req, _res, next) => next(),
}));
jest.mock('../middleware/rateLimiter', () => new Proxy({}, {
  get: () => (_req, _res, next) => next(),
}));
jest.mock('../utils/businessOwnership', () => ({ FINANCE_READ_CODES: ['invoices.view'] }));
jest.mock('../controllers/msgTrustController', () => ({
  rejectPausedConversation: (_req, _res, next) => next(),
  rejectConversationLeaver: (_req, _res, next) => next(),
}));
jest.mock('../services/auditService', () => ({ logUserAction: jest.fn() }));
jest.mock('../utils/idempotency', () => ({ getClientRequestId: () => null }));
jest.mock('../services/businessQuoteStandards', () => ({
  read: async () => ({}),
  save: async () => ({}),
  saveTemplate: async () => ({}),
  remove: async () => {},
}));

// ── Controller stubs: every handler answers 200 { ok: true } ────────────────
const mockStubController = () => new Proxy({}, {
  get: (_target, prop) => {
    if (prop === '__esModule') return false;
    return (_req, res) => res.json({ ok: true });
  },
});
jest.mock('../controllers/businessStaffScheduleController', () => mockStubController());
jest.mock('../controllers/businessMessagingController', () => mockStubController());
jest.mock('../controllers/businessServicesController', () => mockStubController());
jest.mock('../controllers/businessAppointmentsController', () => mockStubController());
jest.mock('../controllers/dynamicPricingController', () => mockStubController());
jest.mock('../controllers/businessConversationAssignmentController', () => mockStubController());
jest.mock('../controllers/businessCalendarController', () => mockStubController());
jest.mock('../controllers/loyaltyTiersController', () => mockStubController());
jest.mock('../controllers/businessRefundRequestController', () => mockStubController());
jest.mock('../controllers/oxsteedCreditTopupController', () => mockStubController());
jest.mock('../controllers/businessExpensesController', () => mockStubController());
jest.mock('../controllers/businessQuotesController', () => mockStubController());
jest.mock('../controllers/businessRecurringBillingController', () => mockStubController());
jest.mock('../controllers/businessTeamController', () => mockStubController());
jest.mock('../controllers/businessPublicSignalsController', () => mockStubController());
jest.mock('../controllers/businessController', () => mockStubController());
jest.mock('../controllers/businessInvoiceController', () => mockStubController());
jest.mock('../controllers/businessMembersController', () => mockStubController());
jest.mock('../controllers/vortexController', () => mockStubController());
jest.mock('../controllers/businessContentController', () => mockStubController());
jest.mock('../controllers/businessSkillsController', () => mockStubController());
jest.mock('../controllers/businessClientsController', () => mockStubController());
jest.mock('../controllers/attentionInboxController', () => mockStubController());
jest.mock('../controllers/profileSlugController', () => mockStubController());
jest.mock('../controllers/businessOperationsSummaryController', () => mockStubController());
jest.mock('../controllers/oxsteedCreditController', () => mockStubController());
jest.mock('../controllers/messageController', () => mockStubController());
jest.mock('../controllers/messageComposerController', () => mockStubController());
jest.mock('../controllers/messageDisplayPrefsController', () => mockStubController());
jest.mock('../controllers/messageListController', () => mockStubController());
jest.mock('../controllers/msgMoneyController', () => mockStubController());
jest.mock('../controllers/messageSearchController', () => mockStubController());

const staffRouter = require('../routes/businessStaff');
const operationsRouter = require('../routes/businessOperations');
const financeRouter = require('../routes/businessFinance');
const businessesRouter = require('../routes/businesses');
const meWorkspaceRouter = require('../routes/meWorkspace');
const messagesRouter = require('../routes/messages');

function routesOf(router) {
  const out = [];
  for (const layer of router.stack || []) {
    if (!layer.route) continue;
    const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
    for (const path of paths) {
      for (const method of Object.keys(layer.route.methods)) {
        if (layer.route.methods[method]) {
          out.push({ method, path, handlers: layer.route.stack.map((l) => l.handle) });
        }
      }
    }
  }
  return out;
}

function expectGuarded(router, method, path) {
  const route = routesOf(router).find((r) => r.method === method && r.path === path);
  expect(route).toBeDefined();
  expect(route.handlers).toContain(rejectImpersonated);
}

function expectUnguarded(router, method, path) {
  const route = routesOf(router).find((r) => r.method === method && r.path === path);
  expect(route).toBeDefined();
  expect(route.handlers).not.toContain(rejectImpersonated);
}

function buildApp(mountPath, router) {
  const app = express();
  app.use(express.json());
  app.use(mountPath, router);
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ code: err.code }));
  return app;
}

async function expectBlocked(app, method, url) {
  const res = await request(app)[method](url).set('x-impersonated', '1').send({});
  expect(res.status).toBe(403);
  expect(res.body.code).toBe('impersonation_blocked');
}

async function expectAllowed(app, method, url, impersonated = false) {
  let call = request(app)[method](url);
  if (impersonated) call = call.set('x-impersonated', '1');
  const res = await call.send({});
  expect(res.status).toBe(200);
  expect(res.body.ok).toBe(true);
}

// ── Finding 1: every write in businessStaff + businessOperations ────────────

describe('finding 1: businessStaff writes reject impersonated sessions', () => {
  test('every non-GET route carries the guard and no GET does', () => {
    const routes = routesOf(staffRouter);
    expect(routes.length).toBeGreaterThan(20);
    for (const route of routes) {
      if (route.method === 'get') expect(route.handlers).not.toContain(rejectImpersonated);
      else expect(route.handlers).toContain(rejectImpersonated);
    }
  });

  test('behaviour: impersonated shift create is 403, normal create and impersonated read work', async () => {
    const app = buildApp('/api/businesses', staffRouter);
    await expectBlocked(app, 'post', '/api/businesses/b1/staff/shifts');
    await expectBlocked(app, 'post', '/api/businesses/b1/staff/clock-in');
    await expectAllowed(app, 'post', '/api/businesses/b1/staff/shifts');
    await expectAllowed(app, 'get', '/api/businesses/b1/staff/shifts', true);
  });
});

describe('finding 1 + A4: businessOperations writes reject impersonated sessions', () => {
  test('every non-GET route carries the guard and no GET does', () => {
    const routes = routesOf(operationsRouter);
    expect(routes.length).toBeGreaterThan(20);
    for (const route of routes) {
      if (route.method === 'get') expect(route.handlers).not.toContain(rejectImpersonated);
      else expect(route.handlers).toContain(rejectImpersonated);
    }
  });

  test('behaviour: appointment status, staff reassign, note, message send/claim blocked', async () => {
    const app = buildApp('/api/businesses', operationsRouter);
    await expectBlocked(app, 'put', '/api/businesses/b1/appointments/a1/status');
    await expectBlocked(app, 'put', '/api/businesses/b1/appointments/a1/staff');
    await expectBlocked(app, 'post', '/api/businesses/b1/appointments/a1/notes');
    await expectBlocked(app, 'post', '/api/businesses/b1/messages/c1');
    await expectBlocked(app, 'post', '/api/businesses/b1/messages/c1/claim');
    await expectAllowed(app, 'put', '/api/businesses/b1/appointments/a1/status');
    await expectAllowed(app, 'get', '/api/businesses/b1/appointments', true);
  });
});

// ── Finding 4: businessFinance mutations ────────────────────────────────────

describe('finding 4: businessFinance mutations reject impersonated sessions', () => {
  test('every non-GET route carries the guard except the public quote-token respond', () => {
    const routes = routesOf(financeRouter);
    expect(routes.length).toBeGreaterThan(15);
    for (const route of routes) {
      if (route.method === 'get') {
        expect(route.handlers).not.toContain(rejectImpersonated);
      } else if (route.path === '/quotes/view/:token/respond') {
        // No session exists on this route; the token holder is the customer.
        expect(route.handlers).not.toContain(rejectImpersonated);
      } else {
        expect(route.handlers).toContain(rejectImpersonated);
      }
    }
  });

  test('behaviour: quote create/send/convert, expense delete, recurring, refund request blocked', async () => {
    const app = buildApp('/api/businesses', financeRouter);
    await expectBlocked(app, 'post', '/api/businesses/b1/quotes');
    await expectBlocked(app, 'post', '/api/businesses/b1/quotes/q1/send');
    await expectBlocked(app, 'post', '/api/businesses/b1/quotes/q1/convert');
    await expectBlocked(app, 'delete', '/api/businesses/b1/expenses/e1');
    await expectBlocked(app, 'post', '/api/businesses/b1/recurring');
    await expectBlocked(app, 'post', '/api/businesses/b1/jobs/j1/refund-request');
    await expectAllowed(app, 'post', '/api/businesses/b1/quotes');
    await expectAllowed(app, 'get', '/api/businesses/b1/quotes', true);
  });
});

// ── Finding 3 / A4: businesses invite + member lifecycle ────────────────────

describe('A4: invite and member lifecycle routes reject impersonated sessions', () => {
  test.each([
    ['post', '/invitations/:id/accept'],
    ['post', '/invitations/:id/decline'],
    ['post', '/:id/members'],
    ['delete', '/:id/members/:memberId'],
    ['post', '/:id/members/:memberId/resend'],
    ['post', '/:id/members/:memberId/expire'],
  ])('%s %s is guarded', (method, path) => {
    expectGuarded(businessesRouter, method, path);
  });

  test('invitation list read stays open', () => {
    expectUnguarded(businessesRouter, 'get', '/invitations');
  });

  test('behaviour: impersonated accept and legacy member delete are 403, normal works', async () => {
    const app = buildApp('/api/businesses', businessesRouter);
    await expectBlocked(app, 'post', '/api/businesses/invitations/i1/accept');
    await expectBlocked(app, 'delete', '/api/businesses/b1/members/m1');
    await expectAllowed(app, 'post', '/api/businesses/invitations/i1/accept');
    await expectAllowed(app, 'delete', '/api/businesses/b1/members/m1');
  });
});

describe('A4: workspace-context set rejects impersonated sessions', () => {
  test('POST guarded, GET open', () => {
    expectGuarded(meWorkspaceRouter, 'post', '/workspace-context');
    expectUnguarded(meWorkspaceRouter, 'get', '/businesses');
  });

  test('behaviour', async () => {
    const app = buildApp('/api/me', meWorkspaceRouter);
    await expectBlocked(app, 'post', '/api/me/workspace-context');
    await expectAllowed(app, 'post', '/api/me/workspace-context');
    await expectAllowed(app, 'get', '/api/me/businesses', true);
  });
});

describe('A4: job-chat send rejects impersonated sessions', () => {
  test.each([
    ['post', '/conversations'],
    ['post', '/jobs/:jobId/conversation'],
    ['post', '/conversations/:conversationId'],
  ])('%s %s is guarded', (method, path) => {
    expectGuarded(messagesRouter, method, path);
  });

  test('conversation list read stays open', () => {
    expectUnguarded(messagesRouter, 'get', '/conversations');
  });

  test('behaviour: impersonated send is 403, normal send and impersonated read work', async () => {
    const app = buildApp('/api/messages', messagesRouter);
    await expectBlocked(app, 'post', '/api/messages/conversations/c1');
    await expectBlocked(app, 'post', '/api/messages/jobs/j1/conversation');
    await expectAllowed(app, 'post', '/api/messages/conversations/c1');
    await expectAllowed(app, 'get', '/api/messages/conversations', true);
  });
});
