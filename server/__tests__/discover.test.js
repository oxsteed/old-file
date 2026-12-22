'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../middleware/rateLimiter', () => ({
  discoverLimiter: (_req, _res, next) => next(),
  discoverAuthLimiter: (_req, _res, next) => next(),
}));

jest.mock('../middleware/auth', () => ({
  authenticate: (req, _res, next) => {
    req.user = { id: 'user-1' };
    next();
  },
}));

const discoverRoutes = require('../routes/discover');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/discover', discoverRoutes);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  return app;
}

beforeEach(() => resetMocks());

describe('discover search routes', () => {
  test('business discovery filters before pagination and reports the filtered total', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 1, first_name: 'Local', last_name: 'Helper', freshness_ts: new Date().toISOString() }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 2, title: 'Local business', subtitle: 'Local services', service_city: 'Springfield', service_state: 'OH' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });
    const result = await request(buildApp()).get('/api/discover').query({ q: 'Local', type: 'business', city: 'Springfield', state: 'OH', limit: 5 });
    expect(result.status).toBe(200);
    expect(result.body.results).toHaveLength(1);
    expect(result.body.results[0].type).toBe('business');
    expect(result.body.total).toBe(1);
    expect(result.body.hasMore).toBe(false);
  });

  test('popular business discovery never includes helper cards', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 1, first_name: 'Local', last_name: 'Helper' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 2, title: 'Local business', service_city: 'Springfield', service_state: 'OH' }] });
    const result = await request(buildApp()).get('/api/discover/popular?type=business&city=Springfield&state=OH');
    expect(result.status).toBe(200);
    expect(result.body.results.map(item => item.type)).toEqual(['business']);
    const businessCall = mockQuery.mock.calls.find(([sql]) => sql.includes('SELECT b.id, b.business_name AS title'));
    expect(businessCall[0]).toContain("LOWER(TRIM(COALESCE(NULLIF(b.service_city, ''), NULLIF(b.address_city, ''), hp.service_city))) = $1");
    expect(businessCall[1]).toEqual(['springfield', 'oh']);
  });
  test('GET /api/discover returns typed results and pagination metadata', async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [{
          id: 12,
          first_name: 'Sam',
          last_name: 'Rivera',
          display_name_preference: 'first_name',
          primary_business_name: null,
          subtitle: 'Licensed plumber for urgent repairs',
          image_url: null,
          service_city: 'Austin',
          service_state: 'TX',
          lat: null,
          lng: null,
          avg_rating: '4.8',
          total_reviews: '17',
          is_identity_verified: true,
          is_background_checked: true,
          is_available_now: true,
          freshness_ts: new Date().toISOString(),
          matched_name: true,
          matched_skill: true,
          matched_profile: false,
        }],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const res = await request(buildApp())
      .get('/api/discover')
      .query({ q: 'plumber', limit: 10 });

    expect(res.status).toBe(200);
    expect(res.body.query).toBe('plumber');
    expect(res.body.total).toBe(1);
    expect(res.body.hasMore).toBe(false);
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0]).toMatchObject({
      type: 'helper',
      id: '12',
      title: 'Sam',
      url: '/helpers/12',
      meta: 'Austin, TX',
      primaryAction: 'view',
      verified: true,
      backgroundChecked: true,
      availableToday: true,
    });
    expect(res.body.results[0].rating).toBe(4.8);
    expect(res.body.results[0].reviewCount).toBe(17);
    expect(res.body.results[0].matchReasons).toContain('skill');
  });

  test('Group 1, item 2: search results carry the coordinates the map pins need', async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [{
          id: 12,
          first_name: 'Sam',
          last_name: 'Rivera',
          display_name_preference: 'first_name',
          primary_business_name: null,
          subtitle: 'Licensed plumber for urgent repairs',
          image_url: null,
          service_city: 'Austin',
          service_state: 'TX',
          lat: 30.2672,
          lng: -97.7431,
          avg_rating: '4.8',
          total_reviews: '17',
          is_identity_verified: true,
          is_background_checked: true,
          is_available_now: true,
          freshness_ts: new Date().toISOString(),
          matched_name: true,
          matched_skill: true,
          matched_profile: false,
        }],
      })
      .mockResolvedValueOnce({
        rows: [{
          id: 7,
          title: 'Fix leaky tap',
          category: 'Plumbing',
          location_city: 'Austin',
          location_state: 'TX',
          lat: 30.27,
          lng: -97.74,
          freshness_ts: new Date().toISOString(),
          created_at: new Date().toISOString(),
        }],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [], rowCount: 2 });

    const res = await request(buildApp())
      .get('/api/discover')
      .query({ q: 'plumber', limit: 10 });

    expect(res.status).toBe(200);
    expect(res.body.results).toHaveLength(2);
    const helper = res.body.results.find((r) => r.type === 'helper');
    const job = res.body.results.find((r) => r.type === 'job');
    expect(helper.lat).toBe(30.2672);
    expect(helper.lng).toBe(-97.7431);
    expect(job.lat).toBe(30.27);
    expect(job.lng).toBe(-97.74);
  });

  test('Group 1, item 2: popular listings carry coordinates too, nulls stay null', async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [{
          id: 12,
          first_name: 'Sam',
          last_name: 'Rivera',
          display_name_preference: 'first_name',
          primary_business_name: null,
          subtitle: 'Licensed plumber',
          lat: 30.2672,
          lng: -97.7431,
          avg_rating: '4.8',
          total_reviews: '17',
          is_identity_verified: true,
          is_background_checked: true,
        }],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const res = await request(buildApp()).get('/api/discover/popular');
    expect(res.status).toBe(200);
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0].lat).toBe(30.2672);
    expect(res.body.results[0].lng).toBe(-97.7431);
  });

  test('public discovery applies the same owner and listing gates to businesses and tools', async () => {
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });

    const search = await request(buildApp()).get('/api/discover').query({ q: 'drill' });
    expect(search.status).toBe(200);
    const businessSql = mockQuery.mock.calls.find(([sql]) => sql.includes('FROM businesses b') && sql.includes('LIMIT $'))[0];
    const toolSql = mockQuery.mock.calls.find(([sql]) => sql.includes('FROM tool_rentals t') && sql.includes('LIMIT 10'))[0];
    expect(businessSql).toMatch(/b\.deleted_at IS NULL/);
    expect(businessSql).toMatch(/b\.is_listed = TRUE/);
    expect(businessSql).toMatch(/COALESCE\(b\.setup_status, 'active'\) = 'active'/);
    expect(businessSql).toMatch(/b\.business_kind = 'service'/);
    expect(toolSql).toMatch(/NOT t\.moderation_hold/);
    expect(toolSql).toMatch(/u\.deleted_at IS NULL/);
    expect(toolSql).toMatch(/u\.email_verified = TRUE/);
    expect(toolSql).toMatch(/u\.onboarding_completed = TRUE/);

    resetMocks();
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
    const popular = await request(buildApp()).get('/api/discover/popular');
    expect(popular.status).toBe(200);
    const popularBusinessSql = mockQuery.mock.calls.find(([sql]) => sql.includes('FROM businesses b'))[0];
    const popularToolSql = mockQuery.mock.calls.find(([sql]) => sql.includes('FROM tool_rentals t'))[0];
    expect(popularBusinessSql).toMatch(/b\.deleted_at IS NULL/);
    expect(popularBusinessSql).toMatch(/b\.is_listed = TRUE/);
    expect(popularBusinessSql).toMatch(/COALESCE\(b\.setup_status, 'active'\) = 'active'/);
    expect(popularBusinessSql).toMatch(/b\.business_kind = 'service'/);
    expect(popularToolSql).toMatch(/NOT t\.moderation_hold/);
    expect(popularToolSql).toMatch(/u\.deleted_at IS NULL/);
    expect(popularToolSql).toMatch(/u\.email_verified = TRUE/);
    expect(popularToolSql).toMatch(/u\.onboarding_completed = TRUE/);
  });
});

describe('page visibility filtering (D-1756)', () => {
  const pageVisibility = require('../services/pageVisibility');
  const helperRows = [{
    id: 12,
    first_name: 'Sam',
    last_name: 'Rivera',
    display_name_preference: 'first_name',
    primary_business_name: null,
    subtitle: 'Licensed plumber for urgent repairs',
    image_url: null,
    service_city: 'Austin',
    service_state: 'TX',
    lat: null,
    lng: null,
    avg_rating: '4.8',
    total_reviews: '17',
    is_identity_verified: true,
    is_background_checked: true,
    is_available_now: true,
    freshness_ts: new Date().toISOString(),
    matched_name: true,
    matched_skill: true,
    matched_profile: false,
  }];

  function queueSearch(rulesRows) {
    mockQuery
      .mockResolvedValueOnce({ rows: helperRows }) // helpers
      .mockResolvedValueOnce({ rows: [] }) // jobs
      .mockResolvedValueOnce({ rows: [] }) // businesses
      .mockResolvedValueOnce({ rows: [] }) // tools
      .mockResolvedValueOnce({ rows: [] }) // products
      .mockResolvedValueOnce({ rows: rulesRows }) // hidden rules
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // discover log
  }

  test('drops results whose detail URL is hidden, and keeps them otherwise', async () => {
    pageVisibility.invalidateCache();
    queueSearch([]);
    const visible = await request(buildApp()).get('/api/discover').query({ q: 'plumber', limit: 10 });
    expect(visible.status).toBe(200);
    expect(visible.body.results.map((r) => r.url)).toContain('/helpers/12');
    expect(visible.body.total).toBe(1);

    pageVisibility.invalidateCache();
    queueSearch([{ pattern: '/helpers/*', scope: 'section' }]);
    const hidden = await request(buildApp()).get('/api/discover').query({ q: 'plumber', limit: 10 });
    expect(hidden.status).toBe(200);
    expect(hidden.body.results).toHaveLength(0);
    expect(hidden.body.total).toBe(0);
  });
});
