'use strict';

// Page visibility (D-1756..D-1764): hide public routes (exact) or whole
// sections (/x/*) from the public, with a required reason and an audit log.
// Mirrors profileVisibility.test.js: mocked DB, controller doubles, and
// supertest over the real middleware where the behavior lives in the
// middleware itself (SPA fallback, prerender shell).

const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const pageVisibility = require('../services/pageVisibility');
const pageVisibilityCtrl = require('../controllers/pageVisibilityController');

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';

function reqDouble(overrides = {}) {
  return {
    body: {},
    query: {},
    user: { id: ADMIN_ID },
    ...overrides,
  };
}

function resDouble() {
  const res = {
    statusCode: null,
    payload: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
  };
  return res;
}

beforeEach(() => {
  resetMocks();
  pageVisibility.invalidateCache();
});

describe('isPageHidden matching (D-1761)', () => {
  test('exact rules match segment-by-segment, :param matches any one segment', () => {
    expect(pageVisibility.ruleMatches({ pattern: '/careers/salaries', scope: 'exact' }, '/careers/salaries')).toBe(true);
    expect(pageVisibility.ruleMatches({ pattern: '/careers/salaries', scope: 'exact' }, '/careers/salaries/')).toBe(true);
    expect(pageVisibility.ruleMatches({ pattern: '/careers/salaries', scope: 'exact' }, '/careers/salaries?x=1')).toBe(true);
    expect(pageVisibility.ruleMatches({ pattern: '/careers/salaries', scope: 'exact' }, '/careers/interview-tips')).toBe(false);
    expect(pageVisibility.ruleMatches({ pattern: '/helpers/:id', scope: 'exact' }, '/helpers/abc-123')).toBe(true);
    expect(pageVisibility.ruleMatches({ pattern: '/helpers/:id', scope: 'exact' }, '/helpers/abc-123/extra')).toBe(false);
    expect(pageVisibility.ruleMatches({ pattern: '/jobs/public/:jobId', scope: 'exact' }, '/jobs/public/42')).toBe(true);
    expect(pageVisibility.ruleMatches({ pattern: '/jobs/public/:jobId', scope: 'exact' }, '/jobs/42')).toBe(false);
  });

  test('section rules match strictly under the section, never the section itself', () => {
    expect(pageVisibility.ruleMatches({ pattern: '/careers/*', scope: 'section' }, '/careers/salaries')).toBe(true);
    expect(pageVisibility.ruleMatches({ pattern: '/careers/*', scope: 'section' }, '/careers/123/confirm')).toBe(true);
    expect(pageVisibility.ruleMatches({ pattern: '/careers/*', scope: 'section' }, '/careers')).toBe(false);
    expect(pageVisibility.ruleMatches({ pattern: '/careers/*', scope: 'section' }, '/careers/')).toBe(false);
    expect(pageVisibility.ruleMatches({ pattern: '/careers/*', scope: 'section' }, '/careers2/salaries')).toBe(false);
    expect(pageVisibility.ruleMatches({ pattern: '/jobs/*', scope: 'section' }, '/jobs/public/42')).toBe(true);
    expect(pageVisibility.ruleMatches({ pattern: '/jobs/*', scope: 'section' }, '/jobs')).toBe(false);
  });

  test('root normalizes, and isPageHidden loads hidden rules once', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { pattern: '/careers/salaries', scope: 'exact' },
      { pattern: '/media/*', scope: 'section' },
    ] });
    expect(await pageVisibility.isPageHidden('/careers/salaries')).toBe(true);
    expect(await pageVisibility.isPageHidden('/media/post/9')).toBe(true);
    expect(await pageVisibility.isPageHidden('/media')).toBe(false);
    expect(await pageVisibility.isPageHidden('/jobs')).toBe(false);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  test('a database failure fails open (all pages visible) instead of 404ing the site', async () => {
    mockQuery.mockRejectedValueOnce(new Error('db down'));
    expect(await pageVisibility.isPageHidden('/careers/salaries')).toBe(false);
  });
});

describe('validateHideable', () => {
  test('accepts registry routes and registry sections', () => {
    expect(pageVisibility.validateHideable('/careers/salaries', 'exact')).toBeNull();
    expect(pageVisibility.validateHideable('/careers/*', 'section')).toBeNull();
    expect(pageVisibility.validateHideable('/careers/salaries', 'section')).toBeNull();
    expect(pageVisibility.validateHideable('/helpers/:id', 'exact')).toBeNull();
  });

  test('rejects unknown routes, unknown sections, and bad scopes', () => {
    expect(pageVisibility.validateHideable('/not-a-route', 'exact')).toMatch(/registry/);
    expect(pageVisibility.validateHideable('/nope/*', 'section')).toMatch(/registry/);
    expect(pageVisibility.validateHideable('/careers/salaries', 'weird')).toMatch(/scope/);
    expect(pageVisibility.validateHideable('', 'exact')).toMatch(/required/);
  });

  test('admin, sign-in, and system patterns can never be hidden', () => {
    for (const pattern of ['/admin', '/admin/users', '/login', '/impersonate', '/status', '/access', '/early-access/sectors', '/forgot-password', '/reset-password/abc', '/verify-identity', '/settings/2fa', '/bookings/status/:token', '/quote/:token']) {
      expect(pageVisibility.validateHideable(pattern, 'exact')).toMatch(/never be hidden/);
    }
    expect(pageVisibility.validateHideable('/admin/*', 'section')).toMatch(/never be hidden/);
    expect(pageVisibility.validateHideable('/login/*', 'section')).toMatch(/never be hidden/);
  });
});

describe('searchRoutes', () => {
  function rulesRows() {
    return { rows: [
      { pattern: '/careers/salaries', scope: 'exact', is_hidden: true, hidden_reason: 'incomplete_content', hidden_note: null, hidden_by: ADMIN_ID, hidden_at: '2026-12-08T00:00:00.000Z', hidden_by_name: 'Admin One' },
      { pattern: '/media/*', scope: 'section', is_hidden: true, hidden_reason: 'admin_decision', hidden_note: 'spam', hidden_by: ADMIN_ID, hidden_at: '2026-12-08T00:00:00.000Z', hidden_by_name: 'Admin One' },
      { pattern: '/jobs', scope: 'exact', is_hidden: false, hidden_reason: null, hidden_note: null, hidden_by: null, hidden_at: null, hidden_by_name: null },
    ] };
  }

  test('browses the registry left-joined to rules, with computed visibility', async () => {
    mockQuery.mockResolvedValueOnce(rulesRows());
    const salariesRes = resDouble();
    await pageVisibilityCtrl.searchRoutes(reqDouble({ query: { q: 'salaries' } }), salariesRes);
    expect(salariesRes.payload.total).toBe(1);
    expect(salariesRes.payload.results[0]).toMatchObject({ pattern: '/careers/salaries', is_hidden: true, scope: 'exact', hidden_reason: 'incomplete_content', hidden_by_name: 'Admin One' });

    mockQuery.mockResolvedValueOnce(rulesRows());
    const mediaRes = resDouble();
    await pageVisibilityCtrl.searchRoutes(reqDouble({ query: { q: 'media/post' } }), mediaRes);
    const mediaPost = mediaRes.payload.results.find((row) => row.pattern === '/media/post/:id');
    expect(mediaPost).toMatchObject({ is_hidden: true, scope: 'section', hidden_reason: 'admin_decision' });

    mockQuery.mockResolvedValueOnce(rulesRows());
    const jobsRes = resDouble();
    await pageVisibilityCtrl.searchRoutes(reqDouble({ query: { q: 'jobs', section: 'jobs' } }), jobsRes);
    const jobs = jobsRes.payload.results.find((row) => row.pattern === '/jobs');
    expect(jobs).toMatchObject({ is_hidden: false, hidden_reason: null });

    mockQuery.mockResolvedValueOnce(rulesRows());
    const browseRes = resDouble();
    await pageVisibilityCtrl.searchRoutes(reqDouble({ query: {} }), browseRes);
    expect(browseRes.payload.total).toBeGreaterThan(100);
    expect(browseRes.payload.page).toBe(1);
    expect(browseRes.payload.limit).toBe(25);
    expect(browseRes.payload.hasMore).toBe(true);
  });

  test('filters by q, section, and visibility, with pagination', async () => {
    mockQuery.mockResolvedValueOnce(rulesRows());
    const res = resDouble();
    await pageVisibilityCtrl.searchRoutes(reqDouble({ query: { q: 'salar', section: 'careers', visibility: 'hidden' } }), res);
    expect(res.payload.results).toHaveLength(1);
    expect(res.payload.results[0].pattern).toBe('/careers/salaries');
    expect(res.payload.total).toBe(1);
    expect(res.payload.hasMore).toBe(false);
  });

  test('rejects unknown section and visibility filters', async () => {
    for (const query of [{ section: 'nope' }, { visibility: 'weird' }]) {
      const res = resDouble();
      await pageVisibilityCtrl.searchRoutes(reqDouble({ query }), res);
      expect(res.statusCode).toBe(400);
    }
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe('getCounts', () => {
  test('counts registry routes, effectively hidden routes, hidden sections, and monthly actions', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [
        { pattern: '/careers/salaries', scope: 'exact', is_hidden: true },
        { pattern: '/media/*', scope: 'section', is_hidden: true },
      ] })
      .mockResolvedValueOnce({ rows: [{ count: 3 }] });
    const res = resDouble();
    await pageVisibilityCtrl.getCounts(reqDouble(), res);
    expect(res.payload.total_routes).toBeGreaterThan(100);
    // /media/* hides every /media/* registry route except the /media index
    // itself (a section rule never hides its own section page), plus the
    // one exact rule.
    const mediaCount = pageVisibility.listRoutes().filter((route) => route.section === 'media').length;
    expect(res.payload.hidden_now).toBe(1 + (mediaCount - 1));
    expect(res.payload.sections_hidden).toBe(1);
    expect(res.payload.actions_this_month).toBe(3);
  });
});

describe('hideRoute', () => {
  test('validates reason against the D-1764 set before touching the database', async () => {
    for (const body of [
      { pattern: '/careers/salaries', scope: 'exact' },
      { pattern: '/careers/salaries', scope: 'exact', reason: 'bogus' },
    ]) {
      const res = resDouble();
      await pageVisibilityCtrl.hideRoute(reqDouble({ body }), res);
      expect(res.statusCode).toBe(400);
    }
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('rejects unknown and admin/auth/system patterns with 400', async () => {
    for (const pattern of ['/not-a-route', '/admin/users', '/login', '/status', '/practice/enter', '/practice/home', '/practice/inbox']) {
      const res = resDouble();
      await pageVisibilityCtrl.hideRoute(reqDouble({ body: { pattern, scope: 'exact', reason: 'admin_decision' } }), res);
      expect(res.statusCode).toBe(400);
    }
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('upserts the rule, writes an audit row, and returns it', async () => {
    const rule = { id: 'r1', pattern: '/careers/salaries', scope: 'exact', is_hidden: true, hidden_reason: 'incomplete_content', hidden_note: null, hidden_by: ADMIN_ID, hidden_at: '2026-12-08T00:00:00.000Z' };
    mockQuery
      .mockResolvedValueOnce({ rows: [rule] })
      .mockResolvedValueOnce({ rows: [] });
    const res = resDouble();
    await pageVisibilityCtrl.hideRoute(reqDouble({ body: { pattern: '/careers/salaries', scope: 'exact', reason: 'incomplete_content' } }), res);
    expect(res.payload.rule).toMatchObject({ pattern: '/careers/salaries', scope: 'exact', is_hidden: true });
    expect(mockQuery.mock.calls[0][0]).toMatch(/INSERT INTO page_visibility_rules/);
    expect(mockQuery.mock.calls[0][0]).toMatch(/ON CONFLICT \(pattern, scope\)/);
    expect(mockQuery.mock.calls[1][0]).toMatch(/INSERT INTO page_visibility_audit/);
    expect(mockQuery.mock.calls[1][1]).toEqual(expect.arrayContaining(['hide']));
    // The hide invalidates the cache, so the next check re-reads the DB.
    mockQuery.mockResolvedValueOnce({ rows: [{ pattern: '/careers/salaries', scope: 'exact' }] });
    expect(await pageVisibility.isPageHidden('/careers/salaries')).toBe(true);
  });

  test('accepts a section hide derived from a registry path', async () => {
    const rule = { id: 'r2', pattern: '/careers/*', scope: 'section', is_hidden: true, hidden_reason: 'admin_decision', hidden_note: null, hidden_by: ADMIN_ID, hidden_at: '2026-12-08T00:00:00.000Z' };
    mockQuery
      .mockResolvedValueOnce({ rows: [rule] })
      .mockResolvedValueOnce({ rows: [] });
    const res = resDouble();
    await pageVisibilityCtrl.hideRoute(reqDouble({ body: { pattern: '/careers/salaries', scope: 'section', reason: 'admin_decision' } }), res);
    expect(res.payload.rule.pattern).toBe('/careers/*');
    expect(mockQuery.mock.calls[0][1][0]).toBe('/careers/*');
  });
});

describe('restoreRoute', () => {
  test('restores a hidden rule and returns it', async () => {
    const rule = { id: 'r1', pattern: '/careers/salaries', scope: 'exact', is_hidden: false, hidden_reason: null, hidden_note: null, hidden_by: null, hidden_at: null };
    mockQuery
      .mockResolvedValueOnce({ rows: [rule] })
      .mockResolvedValueOnce({ rows: [] });
    const res = resDouble();
    await pageVisibilityCtrl.restoreRoute(reqDouble({ body: { pattern: '/careers/salaries', scope: 'exact' } }), res);
    expect(res.payload.rule).toMatchObject({ pattern: '/careers/salaries', is_hidden: false });
    expect(mockQuery.mock.calls[0][0]).toMatch(/UPDATE page_visibility_rules/);
    expect(mockQuery.mock.calls[1][1]).toEqual(expect.arrayContaining(['restore']));
  });

  test('a section restore naming a registry path resolves to the section rule', async () => {
    const rule = { id: 'r2', pattern: '/careers/*', scope: 'section', is_hidden: false, hidden_reason: null, hidden_note: null, hidden_by: null, hidden_at: null };
    mockQuery
      .mockResolvedValueOnce({ rows: [rule] })
      .mockResolvedValueOnce({ rows: [] });
    const res = resDouble();
    await pageVisibilityCtrl.restoreRoute(reqDouble({ body: { pattern: '/careers/salaries', scope: 'section' } }), res);
    expect(res.payload.rule.pattern).toBe('/careers/*');
    expect(mockQuery.mock.calls[0][1][0]).toBe('/careers/*');
  });

  test('restoring a visible page is a 404, and bad input is a 400', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = resDouble();
    await pageVisibilityCtrl.restoreRoute(reqDouble({ body: { pattern: '/careers/salaries', scope: 'exact' } }), res);
    expect(res.statusCode).toBe(404);
    const bad = resDouble();
    await pageVisibilityCtrl.restoreRoute(reqDouble({ body: { pattern: '/careers/salaries', scope: 'weird' } }), bad);
    expect(bad.statusCode).toBe(400);
  });
});

describe('listAudit', () => {
  test('returns newest-first entries with the limit capped at 100', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { id: 'a1', action: 'hide', pattern: '/careers/salaries', scope: 'exact', reason: 'incomplete_content', note: null, actor_name: 'Admin One', created_at: '2026-12-08T00:00:00.000Z' },
    ] });
    const res = resDouble();
    await pageVisibilityCtrl.listAudit(reqDouble({ query: { limit: '500' } }), res);
    expect(res.payload.entries).toHaveLength(1);
    expect(res.payload.entries[0]).toMatchObject({ action: 'hide', pattern: '/careers/salaries' });
    expect(mockQuery.mock.calls[0][1]).toEqual([100]);
  });
});

describe('getBannerRule (ADMIN-A6/A7, D-1973)', () => {
  const HIDDEN_AT = '2026-12-08T00:00:00.000Z';
  // Rows as findCoveringRule selects them (plus fields the endpoint must
  // never pass through, to prove the payload stays narrow).
  function bannerRows(rows) {
    return { rows: rows.map((row) => ({
      hidden_at: HIDDEN_AT,
      hidden_by_name: 'Admin One',
      hidden_reason: 'admin_decision',
      hidden_note: 'internal note',
      hidden_by: ADMIN_ID,
      ...row,
    })) };
  }
  const superReq = (path) => reqDouble({ query: { path }, user: { id: ADMIN_ID, role: 'super_admin' }, isSuper: true });
  const adminReq = (path) => reqDouble({ query: { path }, user: { id: ADMIN_ID, role: 'admin' }, isSuper: false });

  test('a dynamic concrete path resolves to its :param rule, who/when included, reason/note/id excluded', async () => {
    mockQuery.mockResolvedValueOnce(bannerRows([{ pattern: '/helpers/:id', scope: 'exact' }]));
    const res = resDouble();
    await pageVisibilityCtrl.getBannerRule(superReq('/helpers/abc123'), res);
    expect(res.payload).toEqual({
      hidden: true,
      pattern: '/helpers/:id',
      scope: 'exact',
      hidden_by_name: 'Admin One',
      hidden_at: HIDDEN_AT,
      can_restore: true,
    });
    expect(JSON.stringify(res.payload)).not.toMatch(/reason|note|hidden_by\"/);
    // Super-admins skip the grant lookup entirely.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  test('a section rule covers paths under it, and a non-grant admin cannot restore', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // no manage_page_visibility grant
      .mockResolvedValueOnce(bannerRows([{ pattern: '/careers/*', scope: 'section' }]));
    const res = resDouble();
    await pageVisibilityCtrl.getBannerRule(adminReq('/careers/salaries'), res);
    expect(res.payload).toMatchObject({
      hidden: true, pattern: '/careers/*', scope: 'section',
      hidden_by_name: 'Admin One', hidden_at: HIDDEN_AT, can_restore: false,
    });
    expect(mockQuery.mock.calls[0][1]).toEqual([ADMIN_ID, 'manage_page_visibility']);
  });

  test('exact beats section, literal exact beats :param exact, global grant can restore', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'g1', region_id: null, grant_source: 'direct' }] })
      .mockResolvedValueOnce(bannerRows([
        { pattern: '/careers/*', scope: 'section' },
        { pattern: '/careers/:id', scope: 'exact' },
        { pattern: '/careers/salaries', scope: 'exact' },
      ]));
    const res = resDouble();
    await pageVisibilityCtrl.getBannerRule(adminReq('/careers/salaries'), res);
    expect(res.payload).toMatchObject({ hidden: true, pattern: '/careers/salaries', scope: 'exact', can_restore: true });
  });

  test('a region-scoped grant alone cannot restore (mirrors the restore route)', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'g1', region_id: 'region-1', grant_source: 'direct' }] })
      .mockResolvedValueOnce(bannerRows([{ pattern: '/jobs', scope: 'exact' }]));
    const res = resDouble();
    await pageVisibilityCtrl.getBannerRule(adminReq('/jobs'), res);
    expect(res.payload).toMatchObject({ hidden: true, pattern: '/jobs', can_restore: false });
  });

  test('a visible path and a section index itself report not hidden', async () => {
    mockQuery.mockResolvedValueOnce(bannerRows([{ pattern: '/careers/*', scope: 'section' }]));
    const sectionIndex = resDouble();
    await pageVisibilityCtrl.getBannerRule(superReq('/careers'), sectionIndex);
    expect(sectionIndex.payload).toEqual({
      hidden: false, pattern: null, scope: null,
      hidden_by_name: null, hidden_at: null, can_restore: true,
    });

    mockQuery.mockResolvedValueOnce(bannerRows([]));
    const visible = resDouble();
    await pageVisibilityCtrl.getBannerRule(superReq('/jobs'), visible);
    expect(visible.payload.hidden).toBe(false);
  });

  test('a missing or non-absolute path is a 400 before any query', async () => {
    for (const query of [{}, { path: '' }, { path: 'careers/salaries' }, { path: 42 }]) {
      const res = resDouble();
      await pageVisibilityCtrl.getBannerRule(reqDouble({ query, isSuper: true }), res);
      expect(res.statusCode).toBe(400);
    }
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe('getHiddenPatterns (public, D-1762)', () => {
  test('returns hidden patterns only, never reasons, notes, or actor names', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { pattern: '/careers/salaries', scope: 'exact' },
      { pattern: '/media/*', scope: 'section' },
    ] });
    const res = resDouble();
    await pageVisibilityCtrl.getHiddenPatterns(reqDouble(), res);
    expect(res.payload).toEqual({
      hidden: [
        { pattern: '/careers/salaries', scope: 'exact' },
        { pattern: '/media/*', scope: 'section' },
      ],
    });
    expect(JSON.stringify(res.payload)).not.toMatch(/reason|note|actor|hidden_by/i);
  });
});

describe('registry generator contract', () => {
  test('the checked-in registry matches App.jsx (generator --check)', () => {
    const { execFileSync } = require('child_process');
    const out = execFileSync(
      'node',
      ['scripts/generatePageVisibilityRoutes.mjs', '--check'],
      { encoding: 'utf8', cwd: path.join(__dirname, '..', '..') },
    );
    expect(out).toMatch(/up to date/);
  });

  test('the registry has the spec shape and excludes admin/auth/system routes', () => {
    const entries = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'pageVisibilityRoutes.json'), 'utf8'));
    expect(entries.length).toBeGreaterThan(100);
    for (const entry of entries) {
      expect(Object.keys(entry).sort()).toEqual(['path', 'section', 'title']);
      expect(entry.path.startsWith('/')).toBe(true);
      expect(pageVisibility.isNeverHideable(entry.path)).toBe(false);
    }
    expect(entries.some((entry) => entry.path === '/careers/salaries')).toBe(true);
    expect(entries.some((entry) => entry.path === '/login')).toBe(false);
    expect(entries.some((entry) => entry.path.startsWith('/admin'))).toBe(false);
    expect(entries.some((entry) => entry.path.startsWith('/practice/'))).toBe(false);
    expect(entries.some((entry) => entry.path === '/settings/practice')).toBe(true);
    for (const route of ['/practice', '/practice/enter', '/practice/home', '/practice/inbox', '/practice/*']) {
      expect(pageVisibility.isNeverHideable(route)).toBe(true);
    }
  });
});

describe('SPA fallback 404 (D-1756)', () => {
  let clientDist;

  beforeAll(() => {
    clientDist = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-spa-'));
    fs.writeFileSync(path.join(clientDist, 'index.html'), '<html><body>SPA</body></html>');
    fs.writeFileSync(path.join(clientDist, 'admin.html'), '<html><body>ADMIN</body></html>');
  });

  function buildApp(identity) {
    const { createSpaFallback } = require('../middleware/spaFallback');
    const app = express();
    app.use((req, _res, next) => {
      if (identity) {
        req.user = { id: 'u1', role: identity.role };
        req.isAdmin = identity.role === 'admin' || identity.role === 'super_admin';
      }
      next();
    });
    app.use(createSpaFallback(clientDist));
    return app;
  }

  test('a hidden page 404s for guests and signed-in non-admins', async () => {
    mockQuery.mockResolvedValue({ rows: [{ pattern: '/careers/salaries', scope: 'exact' }] });
    const guest = await request(buildApp(null)).get('/careers/salaries').set('Accept', 'text/html');
    expect(guest.status).toBe(404);
    const customer = await request(buildApp({ role: 'customer' })).get('/careers/salaries').set('Accept', 'text/html');
    expect(customer.status).toBe(404);
  });

  test('a hidden page loads for a signed-in admin, and visible pages load for everyone', async () => {
    mockQuery.mockResolvedValue({ rows: [{ pattern: '/careers/salaries', scope: 'exact' }] });
    const admin = await request(buildApp({ role: 'super_admin' })).get('/careers/salaries').set('Accept', 'text/html');
    expect(admin.status).toBe(200);
    expect(admin.text).toContain('SPA');
    const guest = await request(buildApp(null)).get('/jobs').set('Accept', 'text/html');
    expect(guest.status).toBe(200);
  });

  test('a hidden section 404s its pages but not the section page itself', async () => {
    mockQuery.mockResolvedValue({ rows: [{ pattern: '/careers/*', scope: 'section' }] });
    const app = buildApp(null);
    expect((await request(app).get('/careers/salaries').set('Accept', 'text/html')).status).toBe(404);
    expect((await request(app).get('/careers').set('Accept', 'text/html')).status).toBe(200);
  });

  test('API, asset, and non-document paths are untouched', async () => {
    mockQuery.mockResolvedValue({ rows: [{ pattern: '/careers/*', scope: 'section' }] });
    const app = buildApp(null);
    expect((await request(app).get('/api/page-visibility/hidden')).status).toBe(404);
    expect((await request(app).get('/assets/app.js')).status).toBe(404);
  });
});

describe('prerender shell 404 (D-1756)', () => {
  const prerender = require('../middleware/prerenderHelperProfile');
  const OLD_ENV = process.env.NODE_ENV;

  afterAll(() => { process.env.NODE_ENV = OLD_ENV; });

  function fakeRes() {
    const res = { statusCode: null, headers: {}, body: null, nextCalled: false };
    res.status = (code) => { res.statusCode = code; return res; };
    res.set = () => res;
    res.type = () => res;
    res.send = (body) => { res.body = body; return res; };
    return res;
  }

  test('a hidden prerendered page 404s for the public in production', async () => {
    process.env.NODE_ENV = 'production';
    mockQuery.mockResolvedValueOnce({ rows: [{ pattern: '/careers/:id', scope: 'exact' }] });
    const res = fakeRes();
    let nextCalled = false;
    await prerender({ path: '/careers/123', method: 'GET', hostname: 'localhost' }, res, () => { nextCalled = true; });
    expect(res.statusCode).toBe(404);
    expect(res.body).toBe('Not found');
    expect(nextCalled).toBe(false);
  });

  test('a visible page falls through to the shell, and admins keep the page', async () => {
    process.env.NODE_ENV = 'production';
    mockQuery.mockResolvedValue({ rows: [] });
    const res = fakeRes();
    let nextCalled = false;
    // /settings is not a prerendered SEO path, so the shell falls through
    // whether or not a client/dist template exists.
    await prerender({ path: '/settings', method: 'GET', hostname: 'localhost' }, res, () => { nextCalled = true; });
    expect(nextCalled).toBe(true);

    pageVisibility.invalidateCache();
    mockQuery.mockResolvedValueOnce({ rows: [{ pattern: '/settings', scope: 'exact' }] });
    const adminRes = fakeRes();
    let adminNext = false;
    await prerender(
      { path: '/settings', method: 'GET', hostname: 'localhost', user: { role: 'super_admin' }, isAdmin: true },
      adminRes,
      () => { adminNext = true; },
    );
    expect(adminRes.statusCode).toBeNull();
    expect(adminNext).toBe(true);
  });
});
