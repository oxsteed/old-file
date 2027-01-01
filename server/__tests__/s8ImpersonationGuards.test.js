'use strict';

/**
 * S8-C1 / S8-C2 / S8-C3 (Dec 6 Group 10 audit, item 27): rejectImpersonated
 * coverage on every mutation route in admin.js, franchise.js and
 * consultantNetwork.js.
 *
 * Firsthand counts at backup 8813dd4a5: admin.js 212 mutations (112 guarded,
 * 100 lacking), franchise.js 111/111 lacking, consultantNetwork.js 35/35
 * lacking. After the fix, every mutation carries the guard except the three
 * impersonation-mechanism routes in admin.js (start / exchange / end), which
 * must stay unguarded: the impersonated session itself calls POST
 * /users/:userId/impersonate/end from ImpersonationBanner to close the
 * session server-side, so guarding it would leave the jti unrevoked.
 *
 * These tests walk the Express router stacks and assert the guard middleware
 * is mounted on the exact routes, so a future route edit cannot silently
 * drop it (same pattern as adminRouteImpersonationGuards.test.js).
 */

const jwt = require('jsonwebtoken');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { requireAdmin } = require('../middleware/adminAuth');
const adminRouter = require('../routes/admin');
const franchiseRouter = require('../routes/franchise');
const consultantNetworkRouter = require('../routes/consultantNetwork');

const MUTATION_METHODS = ['post', 'put', 'patch', 'delete'];

// The three impersonation-mechanism routes in admin.js. Deliberately
// unguarded (see header): the impersonated session itself calls /end.
const ADMIN_MECHANISM_PATHS = new Set([
  '/users/:userId/impersonate',
  '/users/impersonate/exchange',
  '/users/:userId/impersonate/end',
]);

function mutationRoutes(router) {
  const routes = [];
  for (const layer of router.stack || []) {
    if (!layer.route) continue;
    const methods = Object.keys(layer.route.methods || {}).filter((m) =>
      MUTATION_METHODS.includes(m),
    );
    if (!methods.length) continue;
    const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
    for (const path of paths) {
      for (const method of methods) {
        routes.push({
          method,
          path,
          handlers: layer.route.stack.map((l) => l.handle),
        });
      }
    }
  }
  return routes;
}

function expectGuarded(router, path, method) {
  const found = mutationRoutes(router).filter(
    (r) => r.path === path && (!method || r.method === method),
  );
  expect(found.length).toBeGreaterThan(0);
  for (const route of found) {
    expect(route.handlers).toContain(rejectImpersonated);
  }
}

describe('S8-C1: admin.js mutations reject impersonated sessions', () => {
  test('every admin mutation carries the guard except the impersonation mechanism routes', () => {
    const routes = mutationRoutes(adminRouter);
    // 212 at backup 8813dd4a5 + 2 Credit 25 rail freeze/unfreeze routes
    // (D-1575..D-1578), both carrying rejectImpersonated, + 2 Page Visibility
    // hide/restore routes (D-1756..D-1764), both carrying rejectImpersonated,
    // + 1 Site Links update route (D-1798..D-1802), carrying rejectImpersonated,
    // - 5 admin ticket mutations (claim/unclaim/status/priority/reply)
    // deleted in Support One Case Phase 4 with the ticket endpoints,
    // + 1 Customer360 support reply adapter (also guarded below). The
    // self-settings PUT moved ahead of the generic settings key, not added.
    // + 2 Credit fee schedule preview/draft routes; both explicitly guarded.
    expect(routes.length).toBe(215);
    expectGuarded(adminRouter, '/super/oxsteed-credit/fee-schedule/draft-preview', 'post');
    expectGuarded(adminRouter, '/super/oxsteed-credit/fee-schedule/drafts', 'post');
    const unguarded = routes.filter((r) => !r.handlers.includes(rejectImpersonated));
    expect(unguarded.map((r) => `${r.method.toUpperCase()} ${r.path}`).sort()).toEqual([
      'POST /users/:userId/impersonate',
      'POST /users/:userId/impersonate/end',
      'POST /users/impersonate/exchange',
    ]);
  });

  test('Customer360 support replies carry the guard after admin authentication', () => {
    const path = '/users/:userId/workspace/inbox/support/:ticketId/reply';
    expectGuarded(adminRouter, path, 'post');
    const [route] = mutationRoutes(adminRouter).filter((r) => r.path === path && r.method === 'post');
    const adminIdx = route.handlers.indexOf(requireAdmin);
    const guardIdx = route.handlers.indexOf(rejectImpersonated);
    expect(adminIdx).toBeGreaterThanOrEqual(0);
    expect(guardIdx).toBeGreaterThan(adminIdx);
    expect(guardIdx).toBeLessThan(route.handlers.length - 1);
  });

  test('the Dec 2 sweep routes now carry the guard', () => {
    expectGuarded(adminRouter, '/super/admin-accounts', 'post');
    expectGuarded(adminRouter, '/super/admin-accounts/:id/enable', 'post');
    expectGuarded(adminRouter, '/super/admin-accounts/:id/disable', 'post');
    expectGuarded(adminRouter, '/super/admin-accounts/:id/status', 'put');
    expectGuarded(adminRouter, '/super/admin-accounts/requests/:id/reject', 'post');
    expectGuarded(adminRouter, '/super/admin-accounts/requests/:id/cancel', 'post');
  });

  test('the guard runs after the admin gate and before the handler', () => {
    const routes = mutationRoutes(adminRouter).filter(
      (r) => r.path === '/super/admin-accounts' && r.method === 'post',
    );
    expect(routes.length).toBe(1);
    const handlers = routes[0].handlers;
    const guardIdx = handlers.indexOf(rejectImpersonated);
    expect(guardIdx).toBeGreaterThanOrEqual(0);
    const adminIdx = handlers.findIndex((h) => h && h.name === 'requireAdmin');
    if (adminIdx >= 0) expect(guardIdx).toBeGreaterThan(adminIdx);
  });
});

describe('S8-C2: franchise.js mutations reject impersonated sessions', () => {
  test('every franchise mutation carries the guard', () => {
    const routes = mutationRoutes(franchiseRouter);
    expect(routes.length).toBe(113); // +1 D-2444 candidate promote
    const unguarded = routes.filter((r) => !r.handlers.includes(rejectImpersonated));
    expect(unguarded).toEqual([]);
  });

  test('applicant and admin decision routes carry the guard', () => {
    expectGuarded(franchiseRouter, '/applications', 'post');
    expectGuarded(franchiseRouter, '/my-applications/:id/documents', 'post');
    expectGuarded(franchiseRouter, '/applications/:id', 'patch');
    expectGuarded(franchiseRouter, '/applications/:id/notes', 'post');
    expectGuarded(franchiseRouter, '/applications/:id/activate-store', 'post');
  });
});

describe('S8-C3: consultantNetwork.js mutations reject impersonated sessions', () => {
  test('every consultant-network mutation carries the guard', () => {
    const routes = mutationRoutes(consultantNetworkRouter);
    // D-1444: 36, not 35 — slice D added POST /sessions/:sessionId/deliverables
    // (consultant-only add-milestone), guarded like the other 35.
    expect(routes.length).toBe(36);
    const unguarded = routes.filter((r) => !r.handlers.includes(rejectImpersonated));
    expect(unguarded).toEqual([]);
  });

  test('consultant and admin decision routes carry the guard', () => {
    expectGuarded(consultantNetworkRouter, '/profile', 'put');
    expectGuarded(consultantNetworkRouter, '/portfolio', 'post');
    expectGuarded(consultantNetworkRouter, '/referrals/:requestId/proposals/:proposalId/send', 'post');
    expectGuarded(consultantNetworkRouter, '/admin/profiles/:userId/decision', 'post');
    expectGuarded(consultantNetworkRouter, '/admin/cut-requests/:requestId/decision', 'post');
  });
});

describe('rejectImpersonated semantics (shared by all three files)', () => {
  function resDouble() {
    const res = { statusCode: null, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    return res;
  }

  test('an impersonated session (req.isImpersonated) is rejected with 403 impersonation_blocked', () => {
    const req = { isImpersonated: true, headers: {} };
    const res = resDouble();
    const next = jest.fn();
    rejectImpersonated(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({
      error: 'Impersonated sessions cannot perform this action.',
      code: 'impersonation_blocked',
    });
  });

  test('a Bearer token carrying impersonation claims is rejected even without req.isImpersonated', () => {
    const token = jwt.sign({ sub: 'u1', impersonation: true }, 'test-secret');
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = resDouble();
    const next = jest.fn();
    rejectImpersonated(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('impersonation_blocked');
  });

  test('a normal session passes through to next()', () => {
    const token = jwt.sign({ sub: 'u1' }, 'test-secret');
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = resDouble();
    const next = jest.fn();
    rejectImpersonated(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBeNull();
  });
});
