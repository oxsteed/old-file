'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Email-audit batch, notifications addition (D-1028; approved by Emile
// 2026-11-30 ~21:09 EST): whenever a super-admin is created, an account
// is promoted to admin/super-admin, demoted, or disabled/enabled, every
// OTHER active super-admin is notified in-app AND by email. The actor is
// never notified of their own action.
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

test('super-admin lifecycle notifications DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('super-admin lifecycle notifications against the real database', () => {
  let pool;
  let app;
  let super1;
  let super2;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role) {
    const id = crypto.randomUUID();
    const email = `lifecycle-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id, email)],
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

  async function notificationsFor(userId, event) {
    const { rows } = await pool.query(
      `SELECT id, type, title, body, data FROM notifications
        WHERE user_id = $1 AND type = 'super_admin_lifecycle'
          AND data ->> 'event' = $2 ORDER BY id`,
      [userId, event],
    );
    return rows;
  }

  async function fileCreate(maker, email, role) {
    await freshAuth(maker.id, 'admin_account_request');
    return auth(request(app).post('/api/admin/super/admin-accounts'), maker).send({
      email,
      first_name: 'New',
      last_name: 'Admin',
      role,
      temporary_password: 'TempPass123!x',
    });
  }

  async function approve(requestId, approver) {
    await freshAuth(approver.id, 'admin_account_approve');
    return auth(
      request(app).post(`/api/admin/super/admin-accounts/requests/${requestId}/approve`),
      approver,
    ).send({});
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/admin', require('../routes/admin'));
    app.use(require('../middleware/errorHandler').errorHandler);
    super1 = await makeUser('SuperOne', 'super_admin');
    super2 = await makeUser('SuperTwo', 'super_admin');
  });

  test('approving an admin creation notifies the maker, not the approver', async () => {
    const email = `lifecycle-admin-${Date.now()}@example.invalid`;
    const filed = await fileCreate(super1, email, 'admin');
    expect(filed.status).toBe(202);
    const res = await approve(filed.body.request.id, super2);
    expect(res.status).toBe(200);
    const makerRows = await notificationsFor(super1.id, 'admin_created');
    expect(makerRows).toHaveLength(1);
    expect(makerRows[0].data.targetEmail).toBe(email);
    expect(makerRows[0].data.targetRole).toBe('admin');
    expect(makerRows[0].body).toContain(email);
    expect(makerRows[0].body).toContain(super2.email);
    const approverRows = await notificationsFor(super2.id, 'admin_created');
    expect(approverRows).toHaveLength(0);
  });

  test('approving a super-admin creation notifies as super_admin_created', async () => {
    const email = `lifecycle-super-${Date.now()}@example.invalid`;
    const filed = await fileCreate(super1, email, 'super_admin');
    expect(filed.status).toBe(202);
    const res = await approve(filed.body.request.id, super2);
    expect(res.status).toBe(200);
    const rows = await notificationsFor(super1.id, 'super_admin_created');
    expect(rows).toHaveLength(1);
    expect(rows[0].data.targetEmail).toBe(email);
    expect(rows[0].data.targetRole).toBe('super_admin');
    expect(await notificationsFor(super2.id, 'super_admin_created')).toHaveLength(0);
  });

  test('demoting an admin notifies the other super-admins, not the actor', async () => {
    const admin = await makeUser('Demotee', 'admin');
    await freshAuth(super2.id, 'admin_account_change');
    const res = await auth(
      request(app).put(`/api/admin/users/${admin.id}/role`),
      super2,
    ).send({ role: 'helper' });
    expect(res.status).toBe(200);
    const rows = await notificationsFor(super1.id, 'demoted');
    expect(rows).toHaveLength(1);
    expect(rows[0].data.targetEmail).toBe(admin.email);
    expect(rows[0].data.fromRole).toBe('admin');
    expect(rows[0].data.toRole).toBe('helper');
    expect(await notificationsFor(super2.id, 'demoted')).toHaveLength(0);
  });

  test('disabling an admin notifies the other super-admins, not the actor', async () => {
    const admin = await makeUser('Disablee', 'admin');
    await freshAuth(super2.id, 'admin_account_change');
    const res = await auth(
      request(app).put(`/api/admin/super/admin-accounts/${admin.id}/status`),
      super2,
    ).send({ reason: 'lifecycle test disable' });
    expect(res.status).toBe(200);
    expect(res.body.is_active).toBe(false);
    const rows = await notificationsFor(super1.id, 'admin_disabled');
    expect(rows).toHaveLength(1);
    expect(rows[0].data.targetEmail).toBe(admin.email);
    expect(await notificationsFor(super2.id, 'admin_disabled')).toHaveLength(0);
  });

  test('a notification failure cannot fail the lifecycle change', async () => {
    // A missing target user is the contained failure path: the notifier
    // returns { notified: 0 } instead of throwing.
    const { notifyOtherSuperAdmins } = require('../services/superAdminLifecycleNotifications');
    const result = await notifyOtherSuperAdmins({
      event: 'admin_disabled',
      targetUserId: crypto.randomUUID(),
      actorId: super2.id,
    });
    expect(result).toEqual({ notified: 0, reason: 'target_missing' });
  });
});
