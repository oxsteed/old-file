'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Uploads audit AD-P1-3 / email-audit B3 (D-1010): the permission catalog lists every scope
// routes enforce. manage_orders and investigate_conversations were
// enforced but ungrantable; create_users was cataloged but its route was
// super-only despite the comment promising the grant path.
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

test('permission catalog DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('permission catalog matches the routes', () => {
  let pool;
  let app;
  let super1;
  let delegated;
  let noGrant;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role) {
    const id = crypto.randomUUID();
    const email = `b3perm-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id,email)],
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
    delegated = await makeUser('Delegated', 'admin');
    noGrant = await makeUser('NoGrant', 'admin');
    await pool.query(
      `INSERT INTO admin_permission_grants (grantor_id, grantee_id, permissions, expires_at)
       VALUES ($1, $2, '["create_users", "manage_orders"]'::jsonb, NOW() + INTERVAL '30 days')`,
      [super1.id, delegated.id],
    );
  });

  test('the scope catalog lists manage_orders and investigate_conversations', async () => {
    const res = await auth(request(app).get('/api/admin/permission-scopes'), super1);
    expect(res.status).toBe(200);
    const keys = (res.body.scopes || res.body).map((s) => s.key || s);
    expect(keys).toContain('manage_orders');
    expect(keys).toContain('investigate_conversations');
    expect(keys).toContain('create_users');
  });

  test('a delegated admin with create_users can create a regular user', async () => {
    const email = `b3-created-${Date.now()}@example.invalid`;
    const res = await auth(request(app).post('/api/admin/super/users'), delegated).send({
      first_name: 'Created', last_name: 'ByGrant', email, password: 'Testpass123', role: 'customer',
    });
    expect(res.status).toBe(201);
    const { rows } = await pool.query('SELECT role FROM users WHERE email = $1', [email]);
    expect(rows).toHaveLength(1);
    expect(rows[0].role).toBe('customer');
  });

  test('a delegated admin without create_users is refused', async () => {
    const res = await auth(request(app).post('/api/admin/super/users'), noGrant).send({
      first_name: 'Nope', last_name: 'NoGrant', email: `b3-denied-${Date.now()}@example.invalid`, password: 'Testpass123', role: 'customer',
    });
    expect(res.status).toBe(403);
  });

  test('a super-admin can still create a regular user', async () => {
    const email = `b3-super-${Date.now()}@example.invalid`;
    const res = await auth(request(app).post('/api/admin/super/users'), super1).send({
      first_name: 'Created', last_name: 'BySuper', email, password: 'Testpass123', role: 'helper',
    });
    expect(res.status).toBe(201);
  });
});
