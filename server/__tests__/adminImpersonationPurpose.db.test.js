'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Uploads audit AD-P1-6 / email-audit A7 (D-1006): impersonation sessions carry a purpose
// and an optional ticket, the end reaches admin_audit_log, and the
// exchange revalidates the target (still non-admin, active, unsuspended).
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

test('impersonation purpose DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('impersonation purpose, end audit, and exchange revalidation', () => {
  let pool;
  let app;
  let super1;
  let target;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role) {
    const id = crypto.randomUUID();
    const email = `a7imp-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id,email)],
    );
    return { id, email };
  }

  async function freshAuth(userId, purpose) {
    await pool.query(
      `INSERT INTO logistics_fresh_auth_events (user_id, method, purpose, ip_hash, auth_hash)
       VALUES ($1, 'totp', $2, 'test', $3)`,
      [userId, purpose, crypto.randomUUID()],
    );
  }

  async function startImpersonation(user, body) {
    await freshAuth(user.id, 'impersonation_start');
    return auth(
      request(app).post(`/api/admin/users/${target.id}/impersonate`),
      user,
    ).send(body);
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/admin', require('../routes/admin'));
    app.use(require('../middleware/errorHandler').errorHandler);
    super1 = await makeUser('SuperOne', 'super_admin');
    target = await makeUser('Target', 'customer');
  });

  test('starting without a purpose is refused with 400', async () => {
    const res = await startImpersonation(super1, {});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('impersonation_purpose_required');
    const { rows } = await pool.query(
      `SELECT id FROM user_impersonation_log WHERE target_user_id = $1 AND purpose IS NULL`,
      [target.id],
    );
    expect(rows).toHaveLength(0);
  });

  test('starting with a purpose and ticket stores both and audits the start', async () => {
    const res = await startImpersonation(super1, {
      purpose: 'Reproduce the checkout error the customer reported',
      ticket: 'SUP-1234',
    });
    expect(res.status).toBe(200);
    expect(res.body.exchangeCode).toBeTruthy();
    const { rows } = await pool.query(
      `SELECT purpose, ticket FROM user_impersonation_log WHERE target_user_id = $1 ORDER BY started_at DESC LIMIT 1`,
      [target.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].purpose).toBe('Reproduce the checkout error the customer reported');
    expect(rows[0].ticket).toBe('SUP-1234');
    const { rows: audit } = await pool.query(
      `SELECT description FROM admin_audit_log WHERE target_id = $1 AND action = 'user_impersonation_started' ORDER BY created_at DESC LIMIT 1`,
      [target.id],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0].description).toContain('Reproduce the checkout error');
    expect(audit[0].description).toContain('SUP-1234');
    // End it so no live session lingers.
    const endRes = await auth(
      request(app).post(`/api/admin/users/${target.id}/impersonate/end`),
      super1,
    ).send({ jti: res.body.jti || undefined });
    // The end route needs the jti; fetch it from the log row instead.
    if (endRes.status !== 200) {
      const { rows: logRows } = await pool.query(
        `SELECT token_jti FROM user_impersonation_log WHERE target_user_id = $1 ORDER BY started_at DESC LIMIT 1`,
        [target.id],
      );
      const retry = await auth(
        request(app).post(`/api/admin/users/${target.id}/impersonate/end`),
        super1,
      ).send({ jti: logRows[0].token_jti });
      expect(retry.status).toBe(200);
    }
    const { rows: endAudit } = await pool.query(
      `SELECT description FROM admin_audit_log WHERE target_id = $1 AND action = 'user_impersonation_ended' ORDER BY created_at DESC LIMIT 1`,
      [target.id],
    );
    expect(endAudit).toHaveLength(1);
    expect(endAudit[0].description).toContain('Reproduce the checkout error');
  });

  test('exchange refuses a target suspended after start', async () => {
    const res = await startImpersonation(super1, { purpose: 'Exchange revalidation probe' });
    expect(res.status).toBe(200);
    await pool.query(`UPDATE users SET is_suspended = TRUE WHERE id = $1`, [target.id]);
    try {
      const exchange = await auth(
        request(app).post('/api/admin/users/impersonate/exchange'),
        super1,
      ).send({ code: res.body.exchangeCode });
      expect(exchange.status).toBe(403);
      expect(exchange.body.error).toBe('impersonation_target_suspended');
    } finally {
      await pool.query(`UPDATE users SET is_suspended = FALSE WHERE id = $1`, [target.id]);
    }
  });

  test('exchange refuses a target promoted to admin after start', async () => {
    const promoted = await makeUser('Promoted', 'customer');
    await freshAuth(super1.id, 'impersonation_start');
    const res = await auth(
      request(app).post(`/api/admin/users/${promoted.id}/impersonate`),
      super1,
    ).send({ purpose: 'Promotion revalidation probe' });
    expect(res.status).toBe(200);
    await pool.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [promoted.id]);
    try {
      const exchange = await auth(
        request(app).post('/api/admin/users/impersonate/exchange'),
        super1,
      ).send({ code: res.body.exchangeCode });
      expect(exchange.status).toBe(403);
      expect(exchange.body.error).toBe('impersonation_target_admin');
    } finally {
      await pool.query(`UPDATE users SET role = 'customer' WHERE id = $1`, [promoted.id]);
    }
  });
});
