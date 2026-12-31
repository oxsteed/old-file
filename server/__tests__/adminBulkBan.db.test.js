'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Email-audit batch C10 (D-1025, P2-11): server bulk ban/unban. One call
// with an explicit desired state replaces the client loop (which passed
// is_active backwards, so Suspend unbanned and Reactivate banned).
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

test('bulk ban DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('bulk ban endpoint', () => {
  let pool;
  let app;
  let super1;
  let withGrant;
  let noGrant;
  let targetA;
  let targetB;
  let adminTarget;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role) {
    const id = crypto.randomUUID();
    const email = `c10ban-${id}@example.invalid`;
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
    withGrant = await makeUser('WithGrant', 'admin');
    noGrant = await makeUser('NoGrant', 'admin');
    targetA = await makeUser('TargetA', 'customer');
    targetB = await makeUser('TargetB', 'customer');
    adminTarget = await makeUser('AdminTarget', 'admin');
    await pool.query(
      `INSERT INTO admin_permission_grants (grantor_id, grantee_id, permissions, expires_at)
       VALUES ($1, $2, '["manage_users"]'::jsonb, NOW() + INTERVAL '30 days')`,
      [super1.id, withGrant.id],
    );
  });

  test('admin without manage_users is refused at the middleware (403)', async () => {
    const res = await auth(request(app).post('/api/admin/users/bulk-ban'), noGrant)
      .send({ userIds: [targetA.id], is_active: false });
    expect(res.status).toBe(403);
  });

  test('missing is_active is rejected (explicit desired state required)', async () => {
    const res = await auth(request(app).post('/api/admin/users/bulk-ban'), withGrant)
      .send({ userIds: [targetA.id] });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('bulk_ban_state_required');
  });

  test('more than 50 ids is rejected', async () => {
    const ids = Array.from({ length: 51 }, () => crypto.randomUUID());
    const res = await auth(request(app).post('/api/admin/users/bulk-ban'), withGrant)
      .send({ userIds: ids, is_active: false });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('bulk_ban_too_many');
  });

  test('suspend suspends both targets and audits user_banned', async () => {
    const res = await auth(request(app).post('/api/admin/users/bulk-ban'), withGrant)
      .send({ userIds: [targetA.id, targetB.id], is_active: false, reason: 'c10 bulk test' });
    expect(res.status).toBe(200);
    expect(res.body.succeeded).toEqual(expect.arrayContaining([targetA.id, targetB.id]));
    expect(res.body.failed).toEqual([]);
    const { rows } = await pool.query(
      'SELECT id, is_active FROM users WHERE id = ANY($1::uuid[])',
      [[targetA.id, targetB.id]],
    );
    expect(rows.every((r) => r.is_active === false)).toBe(true);
    const audit = await pool.query(
      `SELECT COUNT(*)::int AS count FROM admin_audit_log
       WHERE admin_id = $1 AND action = 'user_banned' AND target_id = ANY($2::text[])`,
      [withGrant.id, [targetA.id, targetB.id]],
    );
    expect(audit.rows[0].count).toBe(2);
  });

  test('reactivate restores one target; admin and unknown ids fail per-user', async () => {
    const res = await auth(request(app).post('/api/admin/users/bulk-ban'), withGrant)
      .send({ userIds: [targetA.id, adminTarget.id, crypto.randomUUID()], is_active: true });
    expect(res.status).toBe(200);
    expect(res.body.succeeded).toEqual([targetA.id]);
    expect(res.body.failed.map((f) => f.userId)).toEqual(expect.arrayContaining([adminTarget.id]));
    expect(res.body.failed.length).toBe(2);
    const { rows } = await pool.query('SELECT is_active FROM users WHERE id = $1', [targetA.id]);
    expect(rows[0].is_active).toBe(true);
  });
});
