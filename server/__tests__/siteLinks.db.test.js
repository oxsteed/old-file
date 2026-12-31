'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Footer site links (D-1797..D-1802) against a real migrated disposable
// PostgreSQL: the real public router and the real admin router with real
// auth tokens and the real manage_site_links grant.
//
// Explicit opt-in to the shared disposable synthetic database; never load
// .env. Synthetic users are tagged and never deleted (shared-DB user
// deletion is broken by the migration 514 no-delete RULE). Site-link rows
// are keyed by the six fixed keys and cleaned up after the suite.

jest.unmock('pg');
const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');

const database = disposableDatabaseOptIn('SITE_LINKS_TEST_DATABASE_URL');
if (database) process.env.DATABASE_URL = database;

const describeDatabase = database ? describe : describe.skip;

const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

jest.setTimeout(60000);

test('site links DB tests require an explicit disposable database opt-in', () => {
  expect(database === '' || database.includes('/credit_statement_test')).toBe(true);
});

describeDatabase('site links (real DB)', () => {
  let pool;
  let app;
  let superAdmin;
  let withGrant;
  let noGrant;
  let customer;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role) {
    const id = crypto.randomUUID();
    const email = `sl-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, onboarding_completed, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id, email)],
    );
    return { id, email };
  }

  async function cleanupLinks() {
    await pool.query('DELETE FROM site_links');
    // Restore the migration seed so the store matches a fresh install.
    await pool.query(
      `INSERT INTO site_links (key, url) VALUES
         ('appStore', 'https://apps.apple.com/us/app/oxsteed-marketplace/id6784977367')
       ON CONFLICT DO NOTHING`,
    );
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use(require('../middleware/auth').parseAuthIdentity);
    app.use('/api/admin', require('../routes/admin'));
    app.use('/api/site-links', require('../routes/siteLinks'));
    app.use(require('../middleware/errorHandler').errorHandler);

    superAdmin = await makeUser('SlSuper', 'super_admin');
    withGrant = await makeUser('SlWithGrant', 'admin');
    noGrant = await makeUser('SlNoGrant', 'admin');
    customer = await makeUser('SlCustomer', 'customer');
    await pool.query(
      `INSERT INTO admin_permission_grants (grantor_id, grantee_id, permissions, expires_at)
       VALUES ($1, $2, '["manage_site_links"]'::jsonb, NOW() + INTERVAL '30 days')`,
      [superAdmin.id, withGrant.id],
    );
    await cleanupLinks();
  });

  afterAll(async () => {
    await cleanupLinks();
    await pool.end();
  });

  beforeEach(async () => {
    await cleanupLinks();
  });

  test('public read returns only set URLs; the seeded App Store link is present', async () => {
    const res = await request(app).get('/api/site-links');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      links: { appStore: 'https://apps.apple.com/us/app/oxsteed-marketplace/id6784977367' },
    });
  });

  test('public read serves the default App Store link when the store is empty', async () => {
    await pool.query('DELETE FROM site_links');
    const res = await request(app).get('/api/site-links');
    expect(res.status).toBe(200);
    // DEFAULT_SITE_LINKS in siteLinksController: the real App Store listing
    // is served by default; no social or Google Play URL is ever invented.
    expect(res.body).toEqual({
      links: { appStore: 'https://apps.apple.com/us/app/oxsteed-marketplace/id6784977367' },
    });
  });

  test('public read never returns a placeholder URL', async () => {
    await pool.query(
      "INSERT INTO site_links (key, url) VALUES ('facebook', 'https://www.facebook.com/oxsteed')",
    );
    const res = await request(app).get('/api/site-links');
    expect(res.status).toBe(200);
    expect(Object.values(res.body.links).every((url) => /^https?:\/\//.test(url))).toBe(true);
    expect(res.body.links.facebook).toBe('https://www.facebook.com/oxsteed');
  });

  test('admin read returns all six keys with null for unset', async () => {
    const res = await auth(request(app).get('/api/admin/site-links'), withGrant);
    expect(res.status).toBe(200);
    expect(res.body.links).toEqual({
      facebook: null,
      instagram: null,
      linkedin: null,
      x: null,
      googlePlay: null,
      appStore: 'https://apps.apple.com/us/app/oxsteed-marketplace/id6784977367',
    });
  });

  test('admin write requires auth and the manage_site_links grant', async () => {
    const guest = await request(app)
      .put('/api/admin/site-links')
      .send({ links: { facebook: 'https://www.facebook.com/oxsteed' } });
    expect(guest.status).toBe(401);

    const denied = await auth(
      request(app).put('/api/admin/site-links'), noGrant,
    ).send({ links: { facebook: 'https://www.facebook.com/oxsteed' } });
    expect(denied.status).toBe(403);

    const deniedCustomer = await auth(
      request(app).put('/api/admin/site-links'), customer,
    ).send({ links: { facebook: 'https://www.facebook.com/oxsteed' } });
    expect(deniedCustomer.status).toBe(403);

    const granted = await auth(
      request(app).put('/api/admin/site-links'), withGrant,
    ).send({ links: { facebook: 'https://www.facebook.com/oxsteed' } });
    expect(granted.status).toBe(200);
    expect(granted.body.links.facebook).toBe('https://www.facebook.com/oxsteed');

    const asSuper = await auth(
      request(app).put('/api/admin/site-links'), superAdmin,
    ).send({ links: { instagram: 'https://www.instagram.com/oxsteed' } });
    expect(asSuper.status).toBe(200);
  });

  test('admin write rejects invalid URLs and unknown keys, storing nothing', async () => {
    const badUrl = await auth(
      request(app).put('/api/admin/site-links'), withGrant,
    ).send({ links: { facebook: 'not-a-url' } });
    expect(badUrl.status).toBe(400);

    const badScheme = await auth(
      request(app).put('/api/admin/site-links'), withGrant,
    ).send({ links: { facebook: 'ftp://example.com/oxsteed' } });
    expect(badScheme.status).toBe(400);

    const badKey = await auth(
      request(app).put('/api/admin/site-links'), withGrant,
    ).send({ links: { tiktok: 'https://www.tiktok.com/@oxsteed' } });
    expect(badKey.status).toBe(400);

    const pub = await request(app).get('/api/site-links');
    expect(pub.body.links.facebook).toBeUndefined();
  });

  test('admin set + clear round-trip: set appears publicly, clear hides it', async () => {
    const set = await auth(
      request(app).put('/api/admin/site-links'), withGrant,
    ).send({ links: { x: 'https://x.com/oxsteed', googlePlay: 'https://play.google.com/store/apps/details?id=com.oxsteed' } });
    expect(set.status).toBe(200);
    expect(set.body.links.x).toBe('https://x.com/oxsteed');

    const pubSet = await request(app).get('/api/site-links');
    expect(pubSet.body.links.x).toBe('https://x.com/oxsteed');
    expect(pubSet.body.links.googlePlay).toBe('https://play.google.com/store/apps/details?id=com.oxsteed');

    const cleared = await auth(
      request(app).put('/api/admin/site-links'), withGrant,
    ).send({ links: { x: '' } });
    expect(cleared.status).toBe(200);
    expect(cleared.body.links.x).toBeNull();
    // Clearing one key leaves the other untouched.
    expect(cleared.body.links.googlePlay).toBe('https://play.google.com/store/apps/details?id=com.oxsteed');

    const pubCleared = await request(app).get('/api/site-links');
    expect(pubCleared.body.links.x).toBeUndefined();
    expect(pubCleared.body.links.googlePlay).toBe('https://play.google.com/store/apps/details?id=com.oxsteed');
  });
});
