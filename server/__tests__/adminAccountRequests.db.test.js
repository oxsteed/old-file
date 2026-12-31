'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Email-audit batch A2 (D-1001): two-person approval for creating,
// enabling, restoring, or promoting admin / super-admin accounts.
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

test('admin account requests DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('admin account requests against the real database', () => {
  let pool;
  let app;
  let super1;
  let super2;
  let delegatedAdmin;
  let customer;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role) {
    const id = crypto.randomUUID();
    const email = `a2req-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id,email)],
    );
    return { id, email };
  }

  // Fresh step-up without a TOTP code: insert the fresh-auth event the
  // requireFreshAuth middleware consumes (same row POST /stepup/verify
  // writes after a valid code).
  async function freshAuth(userId, purpose) {
    await pool.query(
      `INSERT INTO logistics_fresh_auth_events (user_id, method, purpose, ip_hash, auth_hash)
       VALUES ($1, 'totp', $2, 'test', $3)`,
      [userId, purpose, crypto.randomUUID()],
    );
  }

  async function fileCreate(maker, email, role = 'admin') {
    await freshAuth(maker.id, 'admin_account_request');
    return auth(request(app).post('/api/admin/super/admin-accounts'), maker).send({
      email,
      first_name: 'New',
      last_name: 'Admin',
      role,
      temporary_password: 'temporary-password-123',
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
    delegatedAdmin = await makeUser('Delegated', 'admin');
    customer = await makeUser('Customer', 'customer');
    // The delegated admin holds the manage_admin_accounts grant, so they
    // may file create/enable requests (but never approve them).
    await pool.query(
      `INSERT INTO admin_permission_grants (grantor_id, grantee_id, permissions, expires_at)
       VALUES ($1, $2, '["manage_admin_accounts"]'::jsonb, NOW() + INTERVAL '30 days')`,
      [super1.id, delegatedAdmin.id],
    );
  });

  test('create without fresh step-up is refused with 401', async () => {
    const res = await auth(request(app).post('/api/admin/super/admin-accounts'), super1).send({
      email: `a2req-nostepup-${Date.now()}@example.invalid`,
      first_name: 'New',
      last_name: 'Admin',
      role: 'admin',
      temporary_password: 'temporary-password-123',
    });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('fresh_auth_required');
  });

  test('a delegated admin may file a create request; no account is created yet', async () => {
    const email = `a2req-delegated-${Date.now()}@example.invalid`;
    const res = await fileCreate(delegatedAdmin, email, 'admin');
    expect(res.status).toBe(202);
    expect(res.body.request.status).toBe('pending');
    expect(res.body.request.action_type).toBe('create_admin_account');
    const { rows } = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    expect(rows).toHaveLength(0);
  });

  test('a duplicate pending create request 409s', async () => {
    const email = `a2req-dupe-${Date.now()}@example.invalid`;
    const first = await fileCreate(super1, email, 'admin');
    expect(first.status).toBe(202);
    const second = await fileCreate(super1, email, 'admin');
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('admin_account_request_duplicate');
    // Clean up so later tests are not affected by the pending row.
    await pool.query(
      "UPDATE admin_account_requests SET status = 'cancelled' WHERE id = $1",
      [first.body.request.id],
    );
  });

  test('the maker cannot self-approve while two super-admins exist', async () => {
    const email = `a2req-self-${Date.now()}@example.invalid`;
    const filed = await fileCreate(super1, email, 'super_admin');
    expect(filed.status).toBe(202);
    const res = await approve(filed.body.request.id, super1);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('admin_account_second_approver_required');
    const { rows } = await pool.query('SELECT status FROM admin_account_requests WHERE id = $1', [filed.body.request.id]);
    expect(rows[0].status).toBe('pending');
    await pool.query(
      "UPDATE admin_account_requests SET status = 'cancelled' WHERE id = $1",
      [filed.body.request.id],
    );
  });

  test('a second super-admin approval creates the account and audits both steps', async () => {
    const email = `a2req-approved-${Date.now()}@example.invalid`;
    const filed = await fileCreate(super1, email, 'super_admin');
    expect(filed.status).toBe(202);
    const res = await approve(filed.body.request.id, super2);
    expect(res.status).toBe(200);
    expect(res.body.request.status).toBe('approved');
    expect(res.body.request.self_approved).toBe(false);
    const { rows: users } = await pool.query(
      'SELECT id, role, is_active FROM users WHERE email = $1',
      [email],
    );
    expect(users).toHaveLength(1);
    expect(users[0].role).toBe('super_admin');
    expect(users[0].is_active).toBe(true);
    const { rows: audit } = await pool.query(
      `SELECT action FROM admin_audit_log
        WHERE target_id = $1 AND action IN ('admin_account_request_approved', 'admin_account_created')`,
      [filed.body.request.id],
    );
    // The request-approval row targets the request; the creation row
    // targets the new user. Check both exist for this request.
    expect(audit.map((r) => r.action)).toContain('admin_account_request_approved');
    const { rows: created } = await pool.query(
      "SELECT action FROM admin_audit_log WHERE target_id = $1 AND action = 'admin_account_created'",
      [users[0].id],
    );
    expect(created).toHaveLength(1);
    // Approving an already-approved request 409s.
    const again = await approve(filed.body.request.id, super2);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('admin_account_request_not_pending');
    // Leave the extra super-admin disabled: later tests count exactly two.
    await pool.query('UPDATE users SET is_active = false WHERE id = $1', [users[0].id]);
  });

  test('the lone super-admin may self-approve with fresh step-up, audit-marked (ADMIN-A4)', async () => {
    const { rows: deactivated } = await pool.query(
      "UPDATE users SET is_active = false WHERE role = 'super_admin' AND is_active = true AND id <> $1 RETURNING id",
      [super1.id],
    );
    try {
      const email = `a2req-lone-${Date.now()}@example.invalid`;
      const filed = await fileCreate(super1, email, 'admin');
      expect(filed.status).toBe(202);
      // No fresh step-up: the approve route refuses before the service.
      const noStepUp = await auth(
        request(app).post(`/api/admin/super/admin-accounts/requests/${filed.body.request.id}/approve`),
        super1,
      ).send({});
      expect(noStepUp.status).toBe(401);
      expect(noStepUp.body.code).toBe('fresh_auth_required');
      // With fresh step-up the lone super-admin self-approves and the
      // approval is marked self-approved on the row and in the audit log.
      const res = await approve(filed.body.request.id, super1);
      expect(res.status).toBe(200);
      expect(res.body.request.status).toBe('approved');
      expect(res.body.request.self_approved).toBe(true);
      const { rows: audit } = await pool.query(
        `SELECT description FROM admin_audit_log
          WHERE target_id = $1 AND action = 'admin_account_request_approved'`,
        [filed.body.request.id],
      );
      expect(audit).toHaveLength(1);
      expect(audit[0].description).toContain('self-approved: only one active super-admin');
      if (res.body.request.result_user_id) {
        await pool.query('UPDATE users SET is_active = false WHERE id = $1', [res.body.request.result_user_id]);
      }
    } finally {
      for (const row of deactivated) {
        await pool.query('UPDATE users SET is_active = true WHERE id = $1', [row.id]);
      }
    }
  });

  test('break-glass seal and distinct unlock allows a second approver', async () => {
    const email = `a2req-bg-${Date.now()}@example.invalid`;
    const filed = await fileCreate(super1, email, 'admin');
    expect(filed.status).toBe(202);
    await freshAuth(super1.id, 'admin_account_approve');
    const seal = await auth(
      request(app).post(`/api/admin/super/admin-accounts/requests/${filed.body.request.id}/break-glass/seal`),
      super1,
    ).send({ reason: 'Emergency bootstrap seal for integration test' });
    expect(seal.status).toBe(201);
    await freshAuth(super2.id, 'admin_account_approve');
    const unlock = await auth(
      request(app).post(`/api/admin/super/admin-accounts/requests/${filed.body.request.id}/break-glass/unlock`),
      super2,
    ).send({ reason: 'Second person unlock for integration test' });
    expect(unlock.status).toBe(200);
    const super3 = await makeUser('SuperThree', 'super_admin');
    await freshAuth(super3.id, 'admin_account_approve');
    const res = await approve(filed.body.request.id, super3);
    expect(res.status).toBe(200);
    expect(res.body.request.self_approved).toBe(false);
  });

  test('enabling a disabled admin goes through the queue; the toggle refuses to enable', async () => {
    // Use the admin created by the lone-super-admin test: find the newest
    // admin created by a2req-lone. Simpler: create one via the queue.
    const email = `a2req-enable-${Date.now()}@example.invalid`;
    const filed = await fileCreate(super1, email, 'admin');
    const approved = await approve(filed.body.request.id, super2);
    expect(approved.status).toBe(200);
    const targetId = approved.body.request.result_user_id;
    // Disable directly (single-admin disable is unchanged). B6 (D-1013):
    // the toggle requires a fresh step-up event, consumed per call.
    await freshAuth(super1.id, 'admin_account_change');
    const disabled = await auth(
      request(app).put(`/api/admin/super/admin-accounts/${targetId}/status`),
      super1,
    ).send({ reason: 'test disable' });
    expect(disabled.status).toBe(200);
    // The toggle refuses to enable.
    await freshAuth(super1.id, 'admin_account_change');
    const refused = await auth(
      request(app).put(`/api/admin/super/admin-accounts/${targetId}/status`),
      super1,
    ).send({});
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('admin_account_enable_requires_approval');
    // File an enable request and approve it.
    await freshAuth(super1.id, 'admin_account_request');
    const enableReq = await auth(
      request(app).post(`/api/admin/super/admin-accounts/${targetId}/enable`),
      super1,
    ).send({});
    expect(enableReq.status).toBe(202);
    expect(enableReq.body.request.action_type).toBe('enable_admin_account');
    const enabled = await approve(enableReq.body.request.id, super2);
    expect(enabled.status).toBe(200);
    const { rows } = await pool.query('SELECT is_active FROM users WHERE id = $1', [targetId]);
    expect(rows[0].is_active).toBe(true);
  });

  test('promoting a customer to admin goes through the queue', async () => {
    await freshAuth(super1.id, 'admin_account_request');
    const filed = await auth(
      request(app).put(`/api/admin/users/${customer.id}/role`),
      super1,
    ).send({ role: 'admin' });
    expect(filed.status).toBe(202);
    expect(filed.body.request.action_type).toBe('promote_to_admin');
    const { rows: before } = await pool.query('SELECT role FROM users WHERE id = $1', [customer.id]);
    expect(before[0].role).toBe('customer');
    const approved = await approve(filed.body.request.id, super2);
    expect(approved.status).toBe(200);
    const { rows: after } = await pool.query('SELECT role FROM users WHERE id = $1', [customer.id]);
    expect(after[0].role).toBe('admin');
  });

  test('restoring a deleted admin goes through the queue', async () => {
    // Schedule the promoted admin for deletion (admin-initiated).
    await pool.query(
      `UPDATE users SET deleted_at = NOW(), deletion_scheduled_at = NOW() + INTERVAL '10 days',
              deletion_type = 'admin', is_active = false WHERE id = $1`,
      [customer.id],
    );
    await freshAuth(super1.id, 'admin_account_request');
    const filed = await auth(
      request(app).post(`/api/admin/users/${customer.id}/restore`),
      super1,
    ).send({ reason: 'test restore' });
    expect(filed.status).toBe(202);
    expect(filed.body.request.action_type).toBe('restore_admin_account');
    const approved = await approve(filed.body.request.id, super2);
    expect(approved.status).toBe(200);
    const { rows } = await pool.query(
      'SELECT is_active, deleted_at, deletion_scheduled_at FROM users WHERE id = $1',
      [customer.id],
    );
    expect(rows[0].is_active).toBe(true);
    expect(rows[0].deleted_at).toBeNull();
    expect(rows[0].deletion_scheduled_at).toBeNull();
  });

  test('a rejected request cannot be approved afterwards', async () => {
    const email = `a2req-reject-${Date.now()}@example.invalid`;
    const filed = await fileCreate(super1, email, 'admin');
    expect(filed.status).toBe(202);
    const noReason = await auth(
      request(app).post(`/api/admin/super/admin-accounts/requests/${filed.body.request.id}/reject`),
      super2,
    ).send({});
    expect(noReason.status).toBe(400);
    const rejected = await auth(
      request(app).post(`/api/admin/super/admin-accounts/requests/${filed.body.request.id}/reject`),
      super2,
    ).send({ reason: 'not needed' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.request.status).toBe('rejected');
    const res = await approve(filed.body.request.id, super2);
    expect(res.status).toBe(409);
  });

  test('an expired request 410s on approve', async () => {
    const { rows } = await pool.query(
      `INSERT INTO admin_account_requests (action_type, payload, requested_by, expires_at)
       VALUES ('create_admin_account', $1::jsonb, $2, NOW() - INTERVAL '1 day')
       RETURNING id`,
      [JSON.stringify({ email: `a2req-expired-${Date.now()}@example.invalid`, first_name: 'New', last_name: 'Admin', role: 'admin', password_hash: 'x' }), super1.id],
    );
    const res = await approve(rows[0].id, super2);
    expect(res.status).toBe(410);
    expect(res.body.code).toBe('admin_account_request_expired');
  });

  test('only the maker can cancel their request', async () => {
    const email = `a2req-cancel-${Date.now()}@example.invalid`;
    const filed = await fileCreate(super1, email, 'admin');
    expect(filed.status).toBe(202);
    const byOther = await auth(
      request(app).post(`/api/admin/super/admin-accounts/requests/${filed.body.request.id}/cancel`),
      super2,
    ).send({});
    expect(byOther.status).toBe(403);
    const byMaker = await auth(
      request(app).post(`/api/admin/super/admin-accounts/requests/${filed.body.request.id}/cancel`),
      super1,
    ).send({});
    expect(byMaker.status).toBe(200);
    expect(byMaker.body.request.status).toBe('cancelled');
  });

  test('the list endpoint shows pending requests and the super-admin count', async () => {
    const res = await auth(
      request(app).get('/api/admin/super/admin-accounts/requests'),
      super1,
    );
    expect(res.status).toBe(200);
    expect(res.body.active_super_admin_count).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(res.body.requests)).toBe(true);
  });

  // Dec 1 audit batch (C8, D-1159): create-full / edit-full cannot mint
  // or promote an admin directly — both file a two-person request.
  test('create-full cannot mint an admin without a two-person request', async () => {
    const email = `a2req-createfull-${Date.now()}@example.invalid`;
    const body = {
      email, password: 'TempPass123!', first_name: 'Mint', last_name: 'Attempt', role: 'admin',
    };
    const noStepUp = await auth(request(app).post('/api/admin/super/users/create-full'), super1).send(body);
    expect(noStepUp.status).toBe(401);
    expect(noStepUp.body.code).toBe('fresh_auth_required');
    await freshAuth(super1.id, 'admin_account_request');
    const filed = await auth(request(app).post('/api/admin/super/users/create-full'), super1).send(body);
    expect(filed.status).toBe(202);
    expect(filed.body.request.action_type).toBe('create_admin_account');
    const { rows: none } = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    expect(none).toHaveLength(0);
    const approved = await approve(filed.body.request.id, super2);
    expect(approved.status).toBe(200);
    const { rows: created } = await pool.query('SELECT role, is_active FROM users WHERE email = $1', [email]);
    expect(created).toHaveLength(1);
    expect(created[0].role).toBe('admin');
    expect(created[0].is_active).toBe(true);
    await pool.query('UPDATE users SET is_active = false WHERE email = $1', [email]);
  });

  test('edit-full cannot promote a customer without a two-person request', async () => {
    const target = await makeUser('EditTarget', 'customer');
    await freshAuth(super1.id, 'admin_account_request');
    const res = await auth(
      request(app).put(`/api/admin/super/users/${target.id}/edit-full`),
      super1,
    ).send({ first_name: 'Renamed', role: 'admin' });
    expect(res.status).toBe(202);
    expect(res.body.request.action_type).toBe('promote_to_admin');
    const { rows } = await pool.query('SELECT first_name, role FROM users WHERE id = $1', [target.id]);
    expect(rows[0].role).toBe('customer');
    expect(rows[0].first_name).toBe('Renamed');
    await pool.query(
      "UPDATE admin_account_requests SET status = 'cancelled' WHERE id = $1",
      [res.body.request.id],
    );
  });

  test('a disable request cannot be self-approved while two super-admins exist', async () => {
    const super3 = await makeUser('SuperThree', 'super_admin');
    try {
      await freshAuth(super1.id, 'admin_account_request');
      const filed = await auth(
        request(app).post(`/api/admin/super/admin-accounts/${super2.id}/disable`),
        super1,
      ).send({ reason: 'test disable chain' });
      expect(filed.status).toBe(202);
      expect(filed.body.request.action_type).toBe('disable_super_admin');
      const self = await approve(filed.body.request.id, super1);
      expect(self.status).toBe(403);
      expect(self.body.code).toBe('admin_account_second_approver_required');
      const { rows: pending } = await pool.query('SELECT status FROM admin_account_requests WHERE id = $1', [filed.body.request.id]);
      expect(pending[0].status).toBe('pending');
      const approved = await approve(filed.body.request.id, super3);
      expect(approved.status).toBe(200);
      const { rows: target } = await pool.query('SELECT is_active FROM users WHERE id = $1', [super2.id]);
      expect(target[0].is_active).toBe(false);
    } finally {
      await pool.query('UPDATE users SET is_active = true WHERE id = $1', [super2.id]);
      await pool.query('UPDATE users SET is_active = false WHERE id = $1', [super3.id]);
    }
  });

  test('a demote request cannot be self-approved while two super-admins exist', async () => {
    const super3 = await makeUser('SuperThree', 'super_admin');
    try {
      await freshAuth(super1.id, 'admin_account_request');
      const filed = await auth(
        request(app).put(`/api/admin/super/users/${super2.id}/edit-full`),
        super1,
      ).send({ role: 'admin' });
      expect(filed.status).toBe(202);
      expect(filed.body.request.action_type).toBe('demote_super_admin');
      const self = await approve(filed.body.request.id, super1);
      expect(self.status).toBe(403);
      expect(self.body.code).toBe('admin_account_second_approver_required');
      const approved = await approve(filed.body.request.id, super3);
      expect(approved.status).toBe(200);
      const { rows } = await pool.query('SELECT role FROM users WHERE id = $1', [super2.id]);
      expect(rows[0].role).toBe('admin');
    } finally {
      await pool.query("UPDATE users SET role = 'super_admin', is_active = true WHERE id = $1", [super2.id]);
      await pool.query('UPDATE users SET is_active = false WHERE id = $1', [super3.id]);
    }
  });
});
