'use strict';

/**
 * SWEEP-1 (2026-12-10 audit auto-fix loop): Discover keeps hidden pages
 * out of results for the public and signed-in non-admins, but a signed-in
 * admin sees every page as normal (Page Visibility model line, D-1756).
 *
 * The page-visibility service is mocked (the /b/local-biz detail URL is
 * hidden); the DB is the shared pg mock from ./setup.
 */

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../middleware/rateLimiter', () => ({
  discoverLimiter: (_req, _res, next) => next(),
  discoverAuthLimiter: (_req, _res, next) => next(),
}));

jest.mock('../services/pageVisibility', () => ({
  isPageHidden: jest.fn(async (path) => path === '/b/local-biz'),
}));

const discoverRoutes = require('../routes/discover');

const businessRow = {
  id: 2,
  title: 'Local business',
  subtitle: 'Local services',
  profile_slug: 'local-biz',
  image_url: null,
  service_city: 'Springfield',
  service_state: 'OH',
  lat: null,
  lng: null,
  freshness_ts: new Date().toISOString(),
  matched_title: true,
  matched_description: false,
};

function buildApp(asAdmin = false) {
  const app = express();
  app.use(express.json());
  if (asAdmin) {
    // The discover routes carry no authenticate middleware in production;
    // the requester's identity comes from the global parseAuthIdentity
    // middleware. Mirror it here for the admin case.
    app.use((req, _res, next) => {
      req.user = { id: 'admin-1', role: 'super_admin' };
      req.isAdmin = true;
      next();
    });
  }
  app.use('/api/discover', discoverRoutes);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  return app;
}

beforeEach(() => {
  resetMocks();
  mockQuery.mockImplementation(async (sql) => {
    if (typeof sql === 'string' && sql.includes('FROM businesses b')) return { rows: [businessRow] };
    return { rows: [] };
  });
});

describe('SWEEP-1: Discover hides hidden pages from the public, not from admins', () => {
  test('search drops a hidden business result for a guest', async () => {
    const result = await request(buildApp()).get('/api/discover')
      .query({ q: 'Local', type: 'business', city: 'Springfield', state: 'OH', limit: 5 });
    expect(result.status).toBe(200);
    expect(result.body.results).toHaveLength(0);
    expect(result.body.total).toBe(0);
  });

  test('search keeps a hidden business result for a signed-in admin', async () => {
    const result = await request(buildApp(true)).get('/api/discover')
      .query({ q: 'Local', type: 'business', city: 'Springfield', state: 'OH', limit: 5 });
    expect(result.status).toBe(200);
    expect(result.body.results).toHaveLength(1);
    expect(result.body.results[0].url).toBe('/b/local-biz');
    expect(result.body.total).toBe(1);
  });

  test('popular drops a hidden business result for a guest', async () => {
    const result = await request(buildApp()).get('/api/discover/popular?type=business&city=Springfield&state=OH');
    expect(result.status).toBe(200);
    expect(result.body.results).toHaveLength(0);
  });

  test('popular keeps a hidden business result for a signed-in admin', async () => {
    const result = await request(buildApp(true)).get('/api/discover/popular?type=business&city=Springfield&state=OH');
    expect(result.status).toBe(200);
    expect(result.body.results).toHaveLength(1);
    expect(result.body.results[0].url).toBe('/b/local-biz');
  });
});
