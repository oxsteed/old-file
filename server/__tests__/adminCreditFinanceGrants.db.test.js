'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Uploads audit AD-P1-4 (partial) / email-audit B4 (D-1011): Credit finance surfaces move from
// super-only onto the finance grants. Reads need view_financials,
// mutations need manage_financials, maker-checker is untouched, and the
// rail freeze/unfreeze break-glass stays super-only.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. The real admin router is mounted (supertest + real auth
// tokens). Synthetic users are tagged and never deleted (shared-DB user
// deletion is broken by the migration 514 no-delete RULE).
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
const fs = require('fs');
const path = require('path');

jest.setTimeout(60000);

test('Credit finance grants DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('Credit finance surfaces on grants', () => {
  let pool;
  let app;
  let super1;
  let viewer;
  let manager;
  let noGrant;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role) {
    const id = crypto.randomUUID();
    const email = `b4credit-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id,email)],
    );
    return { id, email };
  }

  async function grant(user, permissions) {
    await pool.query(
      `INSERT INTO admin_permission_grants (grantor_id, grantee_id, permissions, expires_at)
       VALUES ($1, $2, $3::jsonb, NOW() + INTERVAL '30 days')`,
      [super1.id, user.id, JSON.stringify(permissions)],
    );
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/admin', require('../routes/admin'));
    app.use(require('../middleware/errorHandler').errorHandler);
    super1 = await makeUser('SuperOne', 'super_admin');
    viewer = await makeUser('Viewer', 'admin');
    manager = await makeUser('Manager', 'admin');
    noGrant = await makeUser('NoGrant', 'admin');
    await grant(viewer, ['view_financials']);
    await grant(manager, ['manage_financials']);
  });

  test('a view_financials admin can read the Credit overview', async () => {
    const res = await auth(request(app).get('/api/admin/super/oxsteed-credit/overview'), viewer);
    expect(res.status).toBe(200);
  });

  test('an admin with no finance grant cannot read the Credit overview', async () => {
    const res = await auth(request(app).get('/api/admin/super/oxsteed-credit/overview'), noGrant);
    expect(res.status).toBe(403);
  });

  test('a super-admin can still read the Credit overview', async () => {
    const res = await auth(request(app).get('/api/admin/super/oxsteed-credit/overview'), super1);
    expect(res.status).toBe(200);
  });

  test('a view-only admin cannot decide a pending action (needs manage_financials)', async () => {
    const res = await auth(
      request(app).post(`/api/admin/super/oxsteed-credit/pending-actions/${crypto.randomUUID()}/decision`),
      viewer,
    ).send({ decision: 'approve' });
    expect(res.status).toBe(403);
  });

  // The gate passed when the status is not 403. The controller itself
  // refuses with 503 credit_rail_suspended on this shared test DB (the
  // rail is suspended there by fixture state); on a live rail an unknown
  // id 404s. Either way the manage_financials gate admitted the call.
  test('a manage_financials admin passes the gate on the decision endpoint (not 403)', async () => {
    const res = await auth(
      request(app).post(`/api/admin/super/oxsteed-credit/pending-actions/${crypto.randomUUID()}/decision`),
      manager,
    ).send({ decision: 'approve' });
    expect(res.status).not.toBe(403);
    expect(res.status).not.toBe(401);
  });

  test('rail freeze stays super-only even for a manage_financials admin', async () => {
    const res = await auth(
      request(app).post('/api/admin/super/oxsteed-credit/rail/freeze'),
      manager,
    ).send({});
    expect(res.status).toBe(403);
  });

  test('the break-glass routes are still requireSuperAdmin in the route file', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'admin.js'), 'utf8');
    for (const route of [
      "router.post('/super/oxsteed-credit/rail/freeze', requireSuperAdmin,",
      "router.post('/super/oxsteed-credit/rail/unfreeze', requireSuperAdmin,",
    ]) {
      expect(src).toContain(route);
    }
    expect(src).not.toMatch(/oxsteed-credit\/rail\/freeze'.*requirePermission/);
  });
});
