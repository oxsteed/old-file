'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Uploads audit AD-P1-7 / email-audit A8 (D-1007): getUserDetail masks PII by default for
// delegated admins and reveals full identifiers only under an active
// investigation grant covering the exact user, with the reveal audited.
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

test('user detail PII masking DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('getUserDetail PII masking', () => {
  let pool;
  let app;
  let super1;
  let delegated;
  let target;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role) {
    const id = crypto.randomUUID();
    const email = `a8detail-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, phone, city, state, zip_code, last_login_ip, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, '+15551234567', 'Columbus', 'OH', '43215', '203.0.113.7', $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id,email,'+15551234567')],
    );
    return { id, email };
  }

  async function grantInvestigationAccess(requesterId, approverId, targetId) {
    const { rows } = await pool.query(
      `INSERT INTO investigation_access_grants
         (investigation_ref, requester_admin_id, approver_admin_id, purpose, scope_user_ids, status, expires_at, decided_at, decided_by)
       VALUES ($1, $2, $3, $4, ARRAY[$5]::uuid[], 'active', NOW() + INTERVAL '1 hour', NOW(), $3)
       RETURNING id`,
      [`A8-${crypto.randomUUID()}`, requesterId, approverId, 'A8 reveal probe: verify masking lift', targetId],
    );
    return rows[0].id;
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/admin', require('../routes/admin'));
    app.use(require('../middleware/errorHandler').errorHandler);
    super1 = await makeUser('SuperOne', 'super_admin');
    delegated = await makeUser('Delegated', 'admin');
    target = await makeUser('Target', 'customer');
    await pool.query(
      `INSERT INTO admin_permission_grants (grantor_id, grantee_id, permissions, expires_at)
       VALUES ($1, $2, '["manage_users"]'::jsonb, NOW() + INTERVAL '30 days')`,
      [super1.id, delegated.id],
    );
  });

  test('a super-admin sees full identifiers, unmasked', async () => {
    const res = await auth(request(app).get(`/api/admin/users/${target.id}`), super1);
    expect(res.status).toBe(200);
    expect(res.body.piiMasked).toBe(false);
    expect(res.body.user.email).toBe(target.email);
    expect(res.body.user.phone).toContain('5551234567');
    expect(res.body.user.last_login_ip).toBe('203.0.113.7');
    expect(res.body.user.zip_code).toBe('43215');
  });

  test('a delegated admin without a grant sees masked identifiers', async () => {
    const res = await auth(request(app).get(`/api/admin/users/${target.id}`), delegated);
    expect(res.status).toBe(200);
    expect(res.body.piiMasked).toBe(true);
    expect(res.body.user.email).toBe('a***@example.invalid');
    expect(res.body.user.email).not.toBe(target.email);
    expect(res.body.user.phone).toBe('***4567');
    expect(res.body.user.last_login_ip).toBe('***.***.***.***');
    expect(res.body.user.zip_code).toBe('432**');
    // Names and coarse location stay visible for support routing.
    expect(res.body.user.first_name).toBe('Target');
    expect(res.body.user.city).toBe('Columbus');
  });

  test('a delegated admin with an active grant sees full identifiers and the reveal is audited', async () => {
    const grantId = await grantInvestigationAccess(delegated.id, super1.id, target.id);
    const res = await auth(request(app).get(`/api/admin/users/${target.id}`), delegated);
    expect(res.status).toBe(200);
    expect(res.body.piiMasked).toBe(false);
    expect(res.body.user.email).toBe(target.email);
    expect(res.body.user.phone).toContain('5551234567');
    const { rows } = await pool.query(
      `SELECT description FROM admin_audit_log WHERE target_id = $1 AND action = 'user_detail_pii_revealed' ORDER BY created_at DESC LIMIT 1`,
      [target.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].description).toContain(String(grantId));
    // Revoke the grant so later tests are not affected.
    await pool.query(`UPDATE investigation_access_grants SET status = 'revoked', revoked_at = NOW() WHERE id = $1`, [grantId]);
  });

  test('a revoked grant no longer reveals', async () => {
    const res = await auth(request(app).get(`/api/admin/users/${target.id}`), delegated);
    expect(res.status).toBe(200);
    expect(res.body.piiMasked).toBe(true);
    expect(res.body.user.email).not.toBe(target.email);
  });
});
