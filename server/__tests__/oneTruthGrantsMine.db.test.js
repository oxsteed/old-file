'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Email-audit batch C6 (D-1022, P2-13): GET /admin/one-truth/grants/mine
// reports how many active investigation grants the caller holds; the
// sidebar shows One Truth to super-admins and to analysts with >= 1.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. Synthetic users are tagged and never deleted (shared-DB user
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

test('one truth grants mine DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('one truth grants mine', () => {
  let pool;
  let app;
  let caller;
  let approver;
  let grantId;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role) {
    const id = crypto.randomUUID();
    const email = `c6-${id}@example.invalid`;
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
    app.use('/api/admin/one-truth', require('../routes/oneTruth'));
    app.use(require('../middleware/errorHandler').errorHandler);
    caller = await makeUser('Analyst', 'admin');
    approver = await makeUser('Approver', 'super_admin');
    const { rows } = await pool.query(
      `INSERT INTO investigation_access_grants
         (investigation_ref, requester_admin_id, approver_admin_id, purpose,
          scope_user_ids, status, expires_at, grant_scope)
       VALUES ('c6-nav-signal', $1, $2, 'C6 nav signal fixture', $3::uuid[], 'active', NOW() + interval '1 hour', 'fraud_analyst')
       RETURNING id`,
      [caller.id, approver.id, [crypto.randomUUID()]],
    );
    grantId = rows[0].id;
  });

  afterAll(async () => {
    if (grantId) {
      await pool.query('DELETE FROM investigation_access_grants WHERE id = $1', [grantId]);
    }
  });

  test('analyst with an active grant reports active 1', async () => {
    const res = await auth(request(app).get('/api/admin/one-truth/grants/mine'), caller);
    expect(res.status).toBe(200);
    expect(res.body.active).toBe(1);
  });

  test('admin with no grant reports active 0', async () => {
    const other = await makeUser('Other', 'admin');
    const res = await auth(request(app).get('/api/admin/one-truth/grants/mine'), other);
    expect(res.status).toBe(200);
    expect(res.body.active).toBe(0);
  });
});
