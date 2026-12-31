'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Item 28 (Emile, 2026-12-13): country allowlist block, DB-backed suite.
// Requires migration 20261213151000_country_access_allowlist.sql applied to
// the disposable test database. Uses AQ (Antarctica) as the probe country
// and restores it closed afterwards; US/HT seed rows are read, never changed.
jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

jest.setTimeout(60000);

test('country access DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('country access allowlist', () => {
  let pool;
  let app;
  let superAdmin;
  let opsAdmin;
  let plainAdmin;
  const probeReason = `country-access db test ${crypto.randomUUID()}`;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role) {
    const id = crypto.randomUUID();
    const email = `country-access-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id,email)],
    );
    return { id, email, role };
  }

  beforeAll(async () => {
    pool = require('../db');
    superAdmin = await makeUser('CountrySuper', 'super_admin');
    opsAdmin = await makeUser('CountryOps', 'admin');
    plainAdmin = await makeUser('CountryPlain', 'admin');
    await pool.query(
      `INSERT INTO admin_permission_grants (grantor_id, grantee_id, permissions, expires_at)
       VALUES ($1, $2, '["manage_operations"]'::jsonb, NOW() + INTERVAL '30 days')`,
      [superAdmin.id, opsAdmin.id],
    );

    app = express();
    app.use(require('../middleware/countryAccessGate').countryAccessGate);
    app.use(express.json());
    app.get('/health', (req, res) => res.json({ status: 'ok' }));
    app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
    app.get('/api/probe', (req, res) => res.json({ ok: true }));
    app.use('/api/admin/country-access', require('../routes/adminCountryAccess'));
    app.use(require('../middleware/errorHandler').errorHandler);
    require('../services/countryAccessService')._resetCacheForTests();
  });

  afterAll(async () => {
    // Restore the probe country closed whatever happened above.
    const service = require('../services/countryAccessService');
    await service.setCountryAccess({
      code: 'AQ', isOpen: false, reason: `${probeReason} cleanup`, actorId: superAdmin.id,
    }).catch(() => {});
  });

  test('migration seeded US and HT open', async () => {
    const { rows } = await pool.query(
      `SELECT country_code, is_open FROM country_access
        WHERE country_code IN ('US', 'HT') ORDER BY country_code`,
    );
    expect(rows).toEqual([
      { country_code: 'HT', is_open: true },
      { country_code: 'US', is_open: true },
    ]);
  });

  test('blocked country gets 403 HTML on pages and 403 JSON on API', async () => {
    const page = await request(app).get('/').set('CF-IPCountry', 'AQ').set('Accept', 'text/html');
    expect(page.status).toBe(403);
    expect(page.text).toContain('not available in your country');

    const api = await request(app).get('/api/probe').set('CF-IPCountry', 'AQ');
    expect(api.status).toBe(403);
    expect(api.body).toMatchObject({ code: 'country_unavailable', country: 'AQ' });
  });

  test('admins are blocked too, health stays reachable, absent header passes', async () => {
    const admin = await auth(request(app).get('/api/admin/country-access'), superAdmin)
      .set('CF-IPCountry', 'AQ');
    expect(admin.status).toBe(403);
    expect(admin.body.code).toBe('country_unavailable');

    for (const path of ['/health', '/api/health']) {
      const health = await request(app).get(path).set('CF-IPCountry', 'AQ');
      expect(health.status).toBe(200);
    }

    const noHeader = await request(app).get('/api/probe');
    expect(noHeader.status).toBe(200);
    const unknown = await request(app).get('/api/probe').set('CF-IPCountry', 'XX');
    expect(unknown.status).toBe(200);
  });

  test('grant gate: plain admin refused, manage_operations and super pass', async () => {
    const refused = await auth(request(app).get('/api/admin/country-access'), plainAdmin);
    expect(refused.status).toBe(403);

    const ops = await auth(request(app).get('/api/admin/country-access'), opsAdmin);
    expect(ops.status).toBe(200);
    expect(ops.body.countries).toHaveLength(249);
    expect(ops.body.countries.find((c) => c.code === 'US').isOpen).toBe(true);

    const sup = await auth(request(app).get('/api/admin/country-access'), superAdmin);
    expect(sup.status).toBe(200);
  });

  test('open then close writes audit rows with actor and reason', async () => {
    const noReason = await auth(request(app).put('/api/admin/country-access/AQ'), opsAdmin)
      .send({ isOpen: true });
    expect(noReason.status).toBe(400);
    expect(noReason.body.code).toBe('reason_required');

    const opened = await auth(request(app).put('/api/admin/country-access/AQ'), opsAdmin)
      .send({ isOpen: true, reason: probeReason });
    expect(opened.status).toBe(200);
    expect(opened.body.country).toMatchObject({ code: 'AQ', isOpen: true });

    const passes = await request(app).get('/api/probe').set('CF-IPCountry', 'AQ');
    expect(passes.status).toBe(200);

    const closed = await auth(request(app).put('/api/admin/country-access/AQ'), opsAdmin)
      .send({ isOpen: false, reason: probeReason });
    expect(closed.status).toBe(200);

    const blocked = await request(app).get('/api/probe').set('CF-IPCountry', 'AQ');
    expect(blocked.status).toBe(403);

    const { rows } = await pool.query(
      `SELECT action, previous_is_open, reason, actor_id FROM country_access_audit
        WHERE country_code = 'AQ' AND reason = $1 ORDER BY id`,
      [probeReason],
    );
    expect(rows).toEqual([
      { action: 'open', previous_is_open: false, reason: probeReason, actor_id: opsAdmin.id },
      { action: 'close', previous_is_open: true, reason: probeReason, actor_id: opsAdmin.id },
    ]);
  });
});
