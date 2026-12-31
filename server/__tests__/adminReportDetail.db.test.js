'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Email-audit batch C10 (D-1025, P2-10): GET /admin/reports/:reportId backs
// the standalone report detail route.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. The real admin router is mounted (supertest + real auth
// tokens). Synthetic users are tagged and never deleted (shared-DB user
// deletion is broken by the migration 514 no-delete RULE). The fixture
// report row is deleted in afterAll (content_reports has no append-only
// guard).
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

test('report detail DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('report detail endpoint', () => {
  let pool;
  let app;
  let super1;
  let reporter;
  let reportId;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role) {
    const id = crypto.randomUUID();
    const email = `c10rep-${id}@example.invalid`;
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
    reporter = await makeUser('Reporter', 'customer');
    const targetId = crypto.randomUUID();
    const { rows } = await pool.query(
      `INSERT INTO content_reports (reporter_id, target_type, target_id, reason, description, status, content_type)
       VALUES ($1, 'user', $2, 'spam', 'c10 report fixture', 'pending', 'user')
       RETURNING id`,
      [reporter.id, targetId],
    );
    reportId = rows[0].id;
  });

  afterAll(async () => {
    if (reportId) {
      await pool.query('DELETE FROM content_reports WHERE id = $1', [reportId]);
    }
  });

  test('returns the report with reporter name for a permitted admin', async () => {
    const res = await auth(request(app).get(`/api/admin/reports/${reportId}`), super1);
    expect(res.status).toBe(200);
    expect(res.body.report.id).toBe(reportId);
    expect(res.body.report.reason).toBe('spam');
    expect(res.body.report.description).toBe('c10 report fixture');
    expect(res.body.report.reporter_name).toContain('Reporter');
  });

  test('unknown id 404s', async () => {
    const res = await auth(request(app).get(`/api/admin/reports/${crypto.randomUUID()}`), super1);
    expect(res.status).toBe(404);
  });
});
