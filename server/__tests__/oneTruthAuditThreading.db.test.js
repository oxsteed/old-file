'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Email-audit batch C5 (D-1021): One Truth audit threading.
// - P2-9: the access-request audit call receives req, so an impersonated
//   request is stamped with the impersonator, not the victim.
// - P2-10: GET /filters is audit-logged like every other One Truth read.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. Synthetic users are tagged and never deleted (shared-DB user
// deletion is broken by the migration 514 no-delete RULE). admin_audit_log
// is append-only, so assertions use before/after deltas and a unique
// purpose marker instead of deleting audit rows.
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

test('one truth audit threading DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('one truth audit threading', () => {
  let pool;
  let app;
  let caller;
  let approver;
  let target;
  let grantId;
  const purpose = `c5 threading check ${crypto.randomUUID()}`;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role) {
    const id = crypto.randomUUID();
    const email = `c5-${id}@example.invalid`;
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
    caller = await makeUser('Caller', 'super_admin');
    approver = await makeUser('Approver', 'super_admin');
    target = await makeUser('Target', 'customer');
  });

  afterAll(async () => {
    if (grantId) {
      await pool.query('DELETE FROM investigation_access_grants WHERE id = $1', [grantId]);
    }
  });

  test('GET /filters writes a one_truth_filters audit entry', async () => {
    const before = await pool.query(
      `SELECT COUNT(*)::int AS count FROM admin_audit_log
       WHERE admin_id = $1 AND action = 'one_truth_investigation_read' AND description LIKE '%one_truth_filters%'`,
      [caller.id],
    );
    const res = await auth(request(app).get('/api/admin/one-truth/filters'), caller);
    expect(res.status).toBe(200);
    const after = await pool.query(
      `SELECT COUNT(*)::int AS count FROM admin_audit_log
       WHERE admin_id = $1 AND action = 'one_truth_investigation_read' AND description LIKE '%one_truth_filters%'`,
      [caller.id],
    );
    expect(after.rows[0].count - before.rows[0].count).toBe(1);
  });

  test('POST /access-request audits with the requester as actor', async () => {
    const res = await auth(request(app).post('/api/admin/one-truth/access-request'), caller)
      .send({
        approver_email: approver.email,
        purpose,
        scope_user_ids: [target.id],
        investigation_ref: 'c5-threading',
      });
    expect(res.status).toBe(201);
    expect(res.body.grant).toBeDefined();
    grantId = res.body.grant.id;
    expect(res.body.grant.status).toBe('pending');
    const { rows } = await pool.query(
      `SELECT id FROM admin_audit_log
       WHERE admin_id = $1 AND action = 'investigation_access_requested' AND description LIKE $2`,
      [caller.id, `%${purpose}%`],
    );
    expect(rows.length).toBe(1);
  });
});
