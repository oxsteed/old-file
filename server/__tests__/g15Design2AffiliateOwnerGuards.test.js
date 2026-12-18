'use strict';

/**
 * G15-N2/B14 (2026-12-13 design2 slice A): owner (non-admin) mutation
 * routes in routes/affiliatePayouts.js carried no rejectImpersonated,
 * so an impersonated session could claim/close/accept terms and run
 * every supplier mutation as the owner. Every non-GET owner route must
 * carry the guard (add-to-cart included: a buyer write that creates a
 * draft cart is money-adjacent); owner reads stay open.
 * Controllers/access middleware are stubbed: this pins guard wiring.
 */

const express = require('express');
const request = require('supertest');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');

jest.mock('../middleware/auth', () => ({
  requireAuth: (req, _res, next) => {
    req.user = { id: 'owner-1' };
    req.isImpersonated = req.headers['x-impersonated'] === '1';
    next();
  },
}));
jest.mock('../middleware/adminAuth', () => ({
  requireAdmin: (req, _res, next) => { req.user = { id: 'admin-1' }; next(); },
  requirePermission: () => (_req, _res, next) => next(),
  requireSuperAdminOrPermission: () => (_req, _res, next) => next(),
}));
jest.mock('../middleware/rateLimiter', () => new Proxy({}, {
  get: () => (_req, _res, next) => next(),
}));
jest.mock('../middleware/featureFlags', () => ({
  requireFeatureEnabled: () => (_req, _res, next) => next(),
}));
jest.mock('../middleware/requireAccess', () => ({
  requireHelperCapability: (_req, _res, next) => next(),
}));
jest.mock('../services/stepupChallengeService', () => ({
  verifyStepupChallenge: jest.fn().mockResolvedValue({ verified: true }),
}));
jest.mock('../db', () => ({ query: jest.fn().mockResolvedValue({ rows: [] }) }));

const handler = (req, res) => res.json({ success: true, reached: true });
jest.mock('../controllers/affiliatePayoutsController', () => new Proxy({}, {
  get: (_target, prop) => (prop === 'rejectClosedProgramWrites'
    ? (_req, _res, next) => next()
    : handler),
}));
jest.mock('../controllers/AffiliateAnalyticsController', () => new Proxy({}, {
  get: () => handler,
}));

const router = require('../routes/affiliatePayouts');

function routeLayers() {
  return router.stack
    .filter((layer) => layer.route)
    .map((layer) => ({
      method: Object.keys(layer.route.methods)[0],
      path: layer.route.path,
      handlers: layer.route.stack.map((entry) => entry.handle),
    }));
}

const ADMIN_PATHS = [
  '/payouts', '/correction-requests', '/correction-requests/:requestId/decide',
  '/statement-disputes', '/statement-disputes/:disputeId/decide',
  '/supplier-order-escalations', '/supplier-order-escalations/:escalationId/resolve',
  '/rate-configs', '/rate-configs/:programType', '/programs/:programId/rate',
  '/disputed-commissions', '/disputed-commissions/:commissionId/decide',
  '/:payoutId/process', '/:payoutId/stepup-challenges',
];

test('every owner mutation route mounts rejectImpersonated', () => {
  const ownerMutations = routeLayers().filter(
    (route) => route.method !== 'get' && !ADMIN_PATHS.includes(route.path),
  );
  expect(ownerMutations.length).toBeGreaterThan(40);
  const unguarded = ownerMutations
    .filter((route) => !route.handlers.includes(rejectImpersonated))
    .map((route) => `${route.method.toUpperCase()} ${route.path}`);
  expect(unguarded).toEqual([]);
});

test('owner reads stay open while impersonated (no guard on GETs except earnings export)', () => {
  const ownerReads = routeLayers().filter(
    (route) => route.method === 'get' && !ADMIN_PATHS.includes(route.path),
  );
  const guarded = ownerReads
    .filter((route) => route.handlers.includes(rejectImpersonated))
    .map((route) => `GET ${route.path}`);
  // PART-A4: the earnings CSV export is a data exfiltration surface,
  // so it is the one owner GET that refuses impersonation.
  expect(guarded).toEqual(['GET /:programId/earnings-export.csv']);
});

function app() {
  const instance = express();
  instance.use(express.json());
  instance.use('/affiliate', router);
  return instance;
}

test.each([
  ['post', '/affiliate/calculate'],
  ['post', '/affiliate/9/close'],
  ['post', '/affiliate/9/terms'],
  ['post', '/affiliate/kits/4/add-to-cart'],
])('impersonated session is refused on %s %s', async (method, path) => {
  const response = await request(app())[method](path).set('x-impersonated', '1').send({});
  expect(response.status).toBe(403);
  expect(response.body.code).toBe('impersonation_blocked');
});

test('a normal session still reaches calculate/close/terms', async () => {
  for (const path of ['/affiliate/calculate', '/affiliate/9/close', '/affiliate/9/terms']) {
    const response = await request(app()).post(path).send({});
    expect(response.status).toBe(200);
    expect(response.body.reached).toBe(true);
  }
});
