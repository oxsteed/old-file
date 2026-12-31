'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Uploads audit AD-P1-8 (partial) / email-audit B5 (D-1012): the investigation-revoke endpoint carries
// the manage_users middleware grant its E13 siblings carry. The service
// still enforces approver/requester/super as the second check.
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

jest.setTimeout(60000);

test('investigation revoke grant DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('investigation revoke middleware grant', () => {
  let pool;
  let app;
  let super1;
  let withGrant;
  let noGrant;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role) {
    const id = crypto.randomUUID();
    const email = `b5revoke-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id, email)],
    );
    return { id, email };
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/admin', require('../routes/admin'));
    app.use(require('../middleware/errorHandler').errorHandler);
    super1 = await makeUser('SuperOne', 'super_admin');
    withGrant = await makeUser('WithGrant', 'admin');
    noGrant = await makeUser('NoGrant', 'admin');
    await pool.query(
      `INSERT INTO admin_permission_grants (grantor_id, grantee_id, permissions, expires_at)
       VALUES ($1, $2, '["manage_users"]'::jsonb, NOW() + INTERVAL '30 days')`,
      [super1.id, withGrant.id],
    );
  });

  afterAll(async () => { if (pool) await pool.end(); });

  test('an admin without manage_users is refused at the middleware (403)', async () => {
    const res = await auth(
      request(app).post('/api/admin/investigations/access/999999/revoke'),
      noGrant,
    ).send({ reason: 'B5 probe' });
    expect(res.status).toBe(403);
  });

  test('an admin with manage_users passes the middleware (unknown grant 404s in the service)', async () => {
    const res = await auth(
      request(app).post('/api/admin/investigations/access/999999/revoke'),
      withGrant,
    ).send({ reason: 'B5 probe' });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('grant_not_found');
  });
});
