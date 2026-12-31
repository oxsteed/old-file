'use strict';
const {userContactColumns}=require('../security/contactFields');

// Uploads audit AD-P1-5 / email-audit B6 (D-1013): admin session hardening.
// - Admin logins mint a 12h session with an explicit 12h absolute deadline
//   and remember-me never extends it; customers keep 7d/30d.
// - An admin refresh after 30 idle minutes is refused (idle_timeout).
// - An admin refresh token is a 12h JWT, not 7d.
// - An admin with an IP allow-list entry cannot log in from another IP.
// - Disabling an admin account and demoting a staff account need fresh
//   step-up (fresh_auth_required without a step-up event).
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
const bcrypt = require('bcrypt');
const express = require('express');
const request = require('supertest');

jest.setTimeout(60000);

test('admin session hardening DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('admin session hardening', () => {
  let pool;
  let app;
  let admin;
  let customer;
  let super1;

  const PASSWORD = 'B6FixturePass123!';

  async function makeUser(firstName, lastName, role, totp = false) {
    const id = crypto.randomUUID();
    const email = `b6-${id}@example.invalid`;
    const hash = await bcrypt.hash(PASSWORD, 4);
    const c=userContactColumns(id,{email,phone:null});
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, terms_accepted, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, TRUE, $7, TRUE, $8,$9,$10,$11)`,
      [id,c.email,hash,firstName,lastName,role,totp,c.email_encrypted,c.email_blind_index,c.phone_encrypted,c.phone_blind_index],
    );
    return { id, email, first_name: firstName, last_name: lastName, role };
  }

  async function login(email, body = {}) {
    return request(app).post('/api/auth/login').send({ email, password: PASSWORD, ...body });
  }

  async function sessionRow(userId) {
    const { rows } = await pool.query(
      'SELECT refresh_token, expires_at, absolute_expires_at, remember_me, created_at, last_activity_at FROM sessions WHERE user_id = $1 AND is_valid = TRUE ORDER BY created_at DESC LIMIT 1',
      [userId],
    );
    return rows[0];
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/auth', require('../routes/auth'));
    app.use('/api/admin', require('../routes/admin'));
    app.use(require('../middleware/errorHandler').errorHandler);
    // requireAdmin rejects staff without TOTP (admin_2fa_required), so
    // the super-admin caller carries totp_enabled. The admin used for
    // login tests keeps TOTP off so password login mints a session directly.
    super1 = await makeUser('Super', 'One', 'super_admin', true);
    admin = await makeUser('Admin', 'Two', 'admin');
    customer = await makeUser('Customer', 'Fixture', 'customer');
  });

  test('admin login mints a 12h session with a 12h absolute deadline; remember-me does not extend it', async () => {
    const res = await login(admin.email, { rememberMe: true });
    expect(res.status).toBe(200);
    const row = await sessionRow(admin.id);
    expect(row).toBeTruthy();
    expect(row.remember_me).toBe(false);
    const expiresInMs = new Date(row.expires_at).getTime() - Date.now();
    expect(expiresInMs).toBeGreaterThan(11 * 60 * 60 * 1000);
    expect(expiresInMs).toBeLessThanOrEqual(12 * 60 * 60 * 1000 + 60 * 1000);
    expect(row.absolute_expires_at).toBeTruthy();
    const absoluteInMs = new Date(row.absolute_expires_at).getTime() - Date.now();
    expect(absoluteInMs).toBeGreaterThan(11 * 60 * 60 * 1000);
    expect(absoluteInMs).toBeLessThanOrEqual(12 * 60 * 60 * 1000 + 60 * 1000);
  });

  test('customer login keeps the 7d window and no explicit absolute deadline', async () => {
    const res = await login(customer.email, { agreementName: 'Customer Fixture', termsAgreed: true });
    expect(res.status).toBe(200);
    const row = await sessionRow(customer.id);
    expect(row).toBeTruthy();
    expect(row.remember_me).toBe(false);
    const expiresInMs = new Date(row.expires_at).getTime() - Date.now();
    expect(expiresInMs).toBeGreaterThan(6 * 24 * 60 * 60 * 1000);
    expect(expiresInMs).toBeLessThanOrEqual(7 * 24 * 60 * 60 * 1000 + 60 * 1000);
    expect(row.absolute_expires_at).toBeNull();
  });

  test('admin refresh tokens expire in 12h, customer refresh tokens in 7d', async () => {
    const jwt = require('jsonwebtoken');
    const { generateTokens } = require('../middleware/auth');
    const adminTokens = generateTokens({ id: admin.id, email: admin.email, role: 'admin' });
    const adminDecoded = jwt.decode(adminTokens.refreshToken);
    expect(adminDecoded.exp - adminDecoded.iat).toBe(12 * 60 * 60);
    const customerTokens = generateTokens({ id: customer.id, email: customer.email, role: 'customer' });
    const customerDecoded = jwt.decode(customerTokens.refreshToken);
    expect(customerDecoded.exp - customerDecoded.iat).toBe(7 * 24 * 60 * 60);
  });

  test('an admin refresh after 30 idle minutes is refused with idle_timeout', async () => {
    const res = await login(admin.email);
    expect(res.status).toBe(200);
    const refreshToken = res.body.refreshToken;
    expect(refreshToken).toBeTruthy();
    // Backdate the session's activity past the 30-minute idle window.
    await pool.query(
      "UPDATE sessions SET last_activity_at = NOW() - interval '31 minutes', created_at = NOW() - interval '31 minutes' WHERE user_id = $1 AND is_valid = TRUE",
      [admin.id],
    );
    const refresh = await request(app).post('/api/auth/refresh').send({ refreshToken });
    expect(refresh.status).toBe(401);
    expect(refresh.body.code).toBe('idle_timeout');
  });

  test('an admin with an IP allow-list entry cannot log in from another IP', async () => {
    await pool.query(
      "INSERT INTO admin_session_allowlist (user_id, entry_type, value, label, created_by) VALUES ($1, 'ip', '203.0.113.42', 'B6 probe', $1) ON CONFLICT DO NOTHING",
      [admin.id],
    );
    const blocked = await login(admin.email);
    expect(blocked.status).toBe(401);
    expect(blocked.body.code).toBe('session_allowlist_mismatch');
    await pool.query('DELETE FROM admin_session_allowlist WHERE user_id = $1', [admin.id]);
    const allowed = await login(admin.email);
    expect(allowed.status).toBe(200);
  });

  test('disabling an admin account needs fresh step-up', async () => {
    const token = require('../middleware/auth').generateTokens(super1).accessToken;
    const res = await request(app)
      .put(`/api/admin/super/admin-accounts/${admin.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'B6 probe' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('fresh_auth_required');
  });

  test('demoting a staff account needs fresh step-up', async () => {
    const token = require('../middleware/auth').generateTokens(super1).accessToken;
    const res = await request(app)
      .put(`/api/admin/users/${admin.id}/role`)
      .set('Authorization', `Bearer ${token}`)
      .send({ role: 'helper' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('fresh_auth_required');
  });
});
