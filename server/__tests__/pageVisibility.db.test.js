'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Page visibility (D-1756..D-1764) against a real migrated disposable
// PostgreSQL: the real admin router with real auth tokens, the real public
// router, the real sitemap, the real Discover search, and the real SPA
// fallback behind the real global identity parser.
//
// Explicit opt-in to the shared disposable synthetic database; never load
// .env. Synthetic users are tagged and never deleted (shared-DB user
// deletion is broken by the migration 514 no-delete RULE).

jest.unmock('pg');
const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');

const database = disposableDatabaseOptIn('PAGE_VISIBILITY_TEST_DATABASE_URL');
if (database) process.env.DATABASE_URL = database;

const describeDatabase = database ? describe : describe.skip;

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const request = require('supertest');
const pageVisibility = require('../services/pageVisibility');
// Route total derives from the checked-in registry so adding a page
// (for example /parcels) does not break this suite on a stale count.
const TOTAL_ROUTES = require('../pageVisibilityRoutes.json').length;

jest.setTimeout(60000);

test('page visibility DB tests require an explicit disposable database opt-in', () => {
  expect(database === '' || database.includes('/credit_statement_test')).toBe(true);
});

describeDatabase('page visibility (real DB)', () => {
  let pool;
  let app;
  let clientDist;
  let superAdmin;
  let withGrant;
  let noGrant;
  let customer;
  let helperUser;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);
  const cookieAuth = (call, user) => call.set('Cookie', `oxsteed_access=${tokenFor(user)}`);

  async function makeUser(firstName, role, extra = {}) {
    const id = crypto.randomUUID();
    const email = `pv-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, onboarding_completed, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id,email)],
    );
    return { id, email, ...extra };
  }

  async function hide(pattern, scope, user, reason = 'admin_decision') {
    return auth(request(app).post('/api/admin/page-visibility/hide'), user || superAdmin)
      .send({ pattern, scope, reason });
  }

  async function restore(pattern, scope, user) {
    return auth(request(app).post('/api/admin/page-visibility/restore'), user || superAdmin)
      .send({ pattern, scope });
  }

  async function cleanupRules() {
    await pool.query('DELETE FROM page_visibility_audit');
    await pool.query('DELETE FROM page_visibility_rules');
    pageVisibility.invalidateCache();
  }

  beforeAll(async () => {
    pool = require('../db');
    clientDist = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-spa-db-'));
    fs.writeFileSync(path.join(clientDist, 'index.html'), '<html><body>SPA</body></html>');
    fs.writeFileSync(path.join(clientDist, 'admin.html'), '<html><body>ADMIN</body></html>');

    const { parseAuthIdentity } = require('../middleware/auth');
    const { createSpaFallback } = require('../middleware/spaFallback');
    const discoverCtrl = require('../controllers/discoverController');
    app = express();
    app.use(express.json());
    app.use(parseAuthIdentity);
    app.use('/api/admin', require('../routes/admin'));
    app.use('/api/page-visibility', require('../routes/pageVisibility'));
    app.use('/sitemap.xml', require('../routes/sitemap'));
    app.get('/api/discover', discoverCtrl.discoverSearch);
    app.use(createSpaFallback(clientDist));
    app.use(require('../middleware/errorHandler').errorHandler);

    superAdmin = await makeUser('PvSuper', 'super_admin');
    withGrant = await makeUser('PvWithGrant', 'admin');
    noGrant = await makeUser('PvNoGrant', 'admin');
    customer = await makeUser('PvCustomer', 'customer');
    await pool.query(
      `INSERT INTO admin_permission_grants (grantor_id, grantee_id, permissions, expires_at)
       VALUES ($1, $2, '["manage_page_visibility"]'::jsonb, NOW() + INTERVAL '30 days')`,
      [superAdmin.id, withGrant.id],
    );

    helperUser = await makeUser('Zed', 'helper');
    await pool.query(
      `INSERT INTO helper_profiles (user_id, is_listed, bio_short, profile_headline)
       VALUES ($1, TRUE, 'zebraplumb fixture', 'zebraplumb')`,
      [helperUser.id],
    );
    await cleanupRules();
  });

  beforeEach(async () => {
    await cleanupRules();
  });

  test('grant gating: super-admins pass via bypass, granted admins pass, others 403, guests 401', async () => {
    const guest = await request(app).get('/api/admin/page-visibility/search');
    expect(guest.status).toBe(401);

    const denied = await auth(request(app).get('/api/admin/page-visibility/search'), noGrant);
    expect(denied.status).toBe(403);

    const granted = await auth(request(app).get('/api/admin/page-visibility/search'), withGrant);
    expect(granted.status).toBe(200);
    expect(granted.body.total).toBe(TOTAL_ROUTES);

    const asSuper = await auth(request(app).get('/api/admin/page-visibility/search'), superAdmin);
    expect(asSuper.status).toBe(200);
    expect(asSuper.body.total).toBe(TOTAL_ROUTES);
  });

  test('hide and restore round-trip through the real admin API, with audit entries', async () => {
    const hidden = await hide('/careers/salaries', 'exact', withGrant, 'incomplete_content');
    expect(hidden.status).toBe(200);
    expect(hidden.body.rule).toMatchObject({ pattern: '/careers/salaries', scope: 'exact', is_hidden: true });

    const search = await auth(request(app).get('/api/admin/page-visibility/search'), withGrant)
      .query({ q: 'salaries' });
    expect(search.body.results).toHaveLength(1);
    expect(search.body.results[0]).toMatchObject({
      pattern: '/careers/salaries', is_hidden: true, hidden_reason: 'incomplete_content',
    });

    const pub = await request(app).get('/api/page-visibility/hidden');
    expect(pub.status).toBe(200);
    expect(pub.body.hidden).toEqual([{ pattern: '/careers/salaries', scope: 'exact' }]);
    expect(JSON.stringify(pub.body)).not.toMatch(/reason|note|actor|hidden_by/i);

    const counts = await auth(request(app).get('/api/admin/page-visibility/counts'), withGrant);
    expect(counts.body).toMatchObject({ total_routes: TOTAL_ROUTES, hidden_now: 1, sections_hidden: 0 });
    expect(counts.body.actions_this_month).toBeGreaterThanOrEqual(1);

    const audit = await auth(request(app).get('/api/admin/page-visibility/audit'), withGrant);
    expect(audit.body.entries[0]).toMatchObject({
      action: 'hide', pattern: '/careers/salaries', scope: 'exact', reason: 'incomplete_content',
    });
    expect(audit.body.entries[0].actor_name).toBeTruthy();

    const restored = await restore('/careers/salaries', 'exact', withGrant);
    expect(restored.status).toBe(200);
    expect(restored.body.rule.is_hidden).toBe(false);

    const pubAfter = await request(app).get('/api/page-visibility/hidden');
    expect(pubAfter.body.hidden).toEqual([]);

    const auditAfter = await auth(request(app).get('/api/admin/page-visibility/audit'), withGrant);
    expect(auditAfter.body.entries.map((entry) => entry.action)).toEqual(['restore', 'hide']);
  });

  test('hide validation: bad reason, unknown route, and admin/auth/system patterns are 400', async () => {
    for (const body of [
      { pattern: '/careers/salaries', scope: 'exact', reason: 'bogus' },
      { pattern: '/careers/salaries', scope: 'exact' },
      { pattern: '/not-a-route', scope: 'exact', reason: 'admin_decision' },
      { pattern: '/admin/users', scope: 'exact', reason: 'admin_decision' },
      { pattern: '/login', scope: 'exact', reason: 'admin_decision' },
      { pattern: '/status', scope: 'exact', reason: 'admin_decision' },
    ]) {
      // Send the body verbatim (no helper default): the missing-reason
      // case must arrive without a reason field.
      const res = await auth(request(app).post('/api/admin/page-visibility/hide'), superAdmin)
        .send(body);
      expect(res.status).toBe(400);
    }
    const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM page_visibility_rules');
    expect(rows[0].count).toBe(0);
  });

  test('a section hide covers its pages in search and the fallback, but not the section page', async () => {
    const res = await hide('/careers/*', 'section', superAdmin);
    expect(res.status).toBe(200);
    expect(res.body.rule.pattern).toBe('/careers/*');

    const search = await auth(request(app).get('/api/admin/page-visibility/search'), superAdmin)
      .query({ q: 'salaries', visibility: 'hidden' });
    expect(search.body.results[0]).toMatchObject({ pattern: '/careers/salaries', is_hidden: true, scope: 'section' });

    const guestHidden = await request(app).get('/careers/salaries').set('Accept', 'text/html');
    expect(guestHidden.status).toBe(404);
    const guestSection = await request(app).get('/careers').set('Accept', 'text/html');
    expect(guestSection.status).toBe(200);
  });

  test('SPA fallback: hidden page 404s for guests and signed-in non-admins, loads for admins', async () => {
    await hide('/careers/salaries', 'exact', superAdmin);

    const guest = await request(app).get('/careers/salaries').set('Accept', 'text/html');
    expect(guest.status).toBe(404);
    expect(guest.text).toBe('Not found');

    const asCustomer = await cookieAuth(request(app).get('/careers/salaries').set('Accept', 'text/html'), customer);
    expect(asCustomer.status).toBe(404);

    const asAdmin = await cookieAuth(request(app).get('/careers/salaries').set('Accept', 'text/html'), superAdmin);
    expect(asAdmin.status).toBe(200);
    expect(asAdmin.text).toContain('SPA');

    await restore('/careers/salaries', 'exact', superAdmin);
    const afterRestore = await request(app).get('/careers/salaries').set('Accept', 'text/html');
    expect(afterRestore.status).toBe(200);
  });

  test('sitemap drops a hidden static page and keeps its siblings', async () => {
    await hide('/careers', 'exact', superAdmin);
    const res = await request(app).get('/sitemap.xml');
    expect(res.status).toBe(200);
    expect(res.text).not.toContain('<loc>https://oxsteed.com/careers</loc>');
    expect(res.text).toContain('<loc>https://oxsteed.com/jobs</loc>');

    await restore('/careers', 'exact', superAdmin);
    const after = await request(app).get('/sitemap.xml');
    expect(after.text).toContain('<loc>https://oxsteed.com/careers</loc>');
  });

  test('Discover drops a helper result when /helpers/* is hidden, and keeps it otherwise', async () => {
    const visible = await request(app).get('/api/discover').query({ q: 'zebraplumb' });
    expect(visible.status).toBe(200);
    expect(visible.body.results.map((item) => item.url)).toContain(`/helpers/${helperUser.id}`);

    await hide('/helpers/*', 'section', superAdmin);
    const hidden = await request(app).get('/api/discover').query({ q: 'zebraplumb' });
    expect(hidden.status).toBe(200);
    expect(hidden.body.results.map((item) => item.url)).not.toContain(`/helpers/${helperUser.id}`);
    expect(hidden.body.total).toBe(0);
  });
});
