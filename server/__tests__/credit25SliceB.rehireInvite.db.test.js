'use strict';

// Slice B item 11 (BT-10): rehire must reuse the invite-and-accept flow
// with the old role/pay pre-filled, require the person's acceptance, and
// require owner approval when the owner removed them (a manager must not
// undo the owner's removal). The email oracle is gone: user_id only.
//
// Repro: against the pre-fix code the manager rehire returns an ACTIVE
// membership immediately (no invite, no acceptance, no owner gate), and
// an email-only rehire finds the user.

const raw = process.env.ACCESS_TEST_DATABASE_URL;
if (raw) {
  const url = new URL(raw);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/credit_statement_test') {
    throw new Error('Rehire DB tests require the loopback credit_statement_test database');
  }
  process.env.DATABASE_URL = raw;
}
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const db = require('../db');

jest.mock('../middleware/auth', () => {
  const real = jest.requireActual('../middleware/auth');
  const identify = (req, _res, next) => {
    const id = req.get('x-test-user');
    if (id) {
      req.user = {
        id,
        role: 'customer',
        email: req.get('x-test-user-email') || `user-${id}@example.invalid`,
        email_verified: true,
      };
    }
    next();
  };
  return { ...real, authenticate: identify, optionalAuth: identify, requireAuth: identify };
});

const mockResolveAccess = jest.fn();
jest.mock('../services/scopeModel', () => ({
  ...jest.requireActual('../services/scopeModel'),
  resolveBusinessAccess: (...args) => mockResolveAccess(...args),
}));

const mockPerms = jest.fn();
jest.mock('../services/permissionsService', () => ({
  ...jest.requireActual('../services/permissionsService'),
  getEffectivePermissions: (...args) => mockPerms(...args),
}));

jest.mock('../services/restaurantWorkforceScope', () => ({
  context: jest.fn().mockResolvedValue(null),
  staffClause: jest.fn().mockReturnValue(''),
}));

const router = require('../routes/businesses');
const describeDb = raw ? describe : describe.skip;

describeDb('Slice B item 11: rehire is an invite, not a restore', () => {
  let app;
  const owner = crypto.randomUUID();
  const manager = crypto.randomUUID();
  const member = crypto.randomUUID();
  const memberEmail = `rehire-member-${member}@example.invalid`;
  let businessId;
  let priorMembershipId;
  let offboardingId;

  function actAs(userId, effectiveRole) {
    mockResolveAccess.mockResolvedValue({
      id: businessId,
      business_name: 'Rehire Fixture Biz',
      is_primary: true,
      tax_rate: 0,
      owner_id: owner,
      effective_role: effectiveRole,
      membership_id: 11,
      is_active: true,
      deleted_at: null,
    });
    mockPerms.mockResolvedValue({ permissions: new Set(['team.invite', 'team.view', 'team.remove_member']), raw: {} });
    return userId;
  }

  const call = (userId, method, path, body) => {
    const req = request(app)[method](path);
    if (userId) req.set('x-test-user', userId);
    if (body) req.send(body);
    return req;
  };

  beforeAll(async () => {
    app = express();
    app.use(express.json());
    app.use('/api/businesses', router);
    app.use(require('../middleware/errorHandler').errorHandler);

    for (const [id, email] of [
      [owner, `rehire-owner-${owner}@example.invalid`],
      [manager, `rehire-manager-${manager}@example.invalid`],
      [member, memberEmail],
    ]) {
      await db.query(
        `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
         VALUES ($1, $2, 'x', 'Rehire', 'Fixture', 'customer', TRUE, TRUE)`,
        [id, email],
      );
    }
    ({ rows: [{ id: businessId }] } = await db.query(
      `INSERT INTO businesses (user_id, business_name, is_primary, is_active)
       VALUES ($1, 'Rehire Fixture Biz', FALSE, TRUE) RETURNING id`,
      [owner],
    ));
    await db.query(
      `INSERT INTO business_members (business_id, owner_id, member_id, invite_email, role, status)
       VALUES ($1, $2, $3, $4, 'manager', 'active')`,
      [businessId, owner, manager, `rehire-manager-${manager}@example.invalid`],
    );
    ({ rows: [{ id: priorMembershipId }] } = await db.query(
      `INSERT INTO business_members (business_id, owner_id, member_id, invite_email, role, status,
            job_role, pay_rate_cents, pay_rate_period, hourly_wage_cents)
       VALUES ($1, $2, $3, $4, 'employee', 'revoked', 'cook', 3100, 'hour', 2500) RETURNING id`,
      [businessId, owner, member, memberEmail],
    ));
    // The owner removed this member: a manager rehire needs owner approval.
    ({ rows: [{ id: offboardingId }] } = await db.query(
      `INSERT INTO staff_offboarding_records (business_id, membership_id, user_id, removed_by, reason, retain_until)
       VALUES ($1, $2, $3, $4, 'Fixture removal by the owner', CURRENT_DATE + INTERVAL '90 days') RETURNING id`,
      [businessId, priorMembershipId, member, owner],
    ));
  });

  afterAll(async () => {
    // Fixture users are left behind (the expiry-suite pattern): deleting
    // them trips user-FK triggers. Only business-scoped rows are removed,
    // audit rows first so the business delete clears its FK.
    await db.query('DELETE FROM notifications WHERE user_id = ANY($1::uuid[])', [[owner, manager, member]]);
    await db.query('DELETE FROM business_audit_log WHERE business_id = $1', [businessId]);
    await db.query('DELETE FROM staff_offboarding_records WHERE business_id = $1', [businessId]);
    await db.query('DELETE FROM business_members WHERE business_id = $1', [businessId]);
    await db.query('DELETE FROM businesses WHERE id = $1', [businessId]);
    await db.end();
  });

  test('BT-10: manager rehire sends a pending invite, not an active membership', async () => {
    actAs(manager, 'manager');
    const res = await call(manager, 'post', `/api/businesses/${businessId}/members/rehire`, { user_id: member });
    expect(res.status).toBe(201);
    expect(res.body.member.status).toBe('pending');
    expect(res.body.member.role).toBe('employee');
    expect(res.body.member.job_role).toBe('cook');
    // BT-2: the manager caller has no payroll.view, so the response
    // redacts the restored pay rate; the row itself carries it.
    expect(res.body.member.pay_rate_cents).toBeNull();
    expect(res.body.member.rehire_owner_approval_required).toBe(true);
    expect(res.body.requiresOwnerApproval).toBe(true);

    const { rows: [row] } = await db.query('SELECT status, accepted_at, expires_at, pay_rate_cents, pay_rate_period, hourly_wage_cents FROM business_members WHERE id = $1', [res.body.member.id]);
    expect(row.status).toBe('pending');
    expect(row.accepted_at).toBeNull();
    expect(row.pay_rate_cents).toBe(3100);
    expect(row.pay_rate_period).toBe('hour');
    expect(row.hourly_wage_cents).toBe(2500);
    expect(new Date(row.expires_at).getTime()).toBeGreaterThan(Date.now());

    const { rows: [off] } = await db.query(
      'SELECT rehired_membership_id, rehired_at FROM staff_offboarding_records WHERE id = $1', [offboardingId],
    );
    expect(String(off.rehired_membership_id)).toBe(String(res.body.member.id));
    expect(off.rehired_at).toBeNull();

    const { rows: audits } = await db.query(
      `SELECT action FROM business_audit_log WHERE business_id = $1 AND action = 'business.member.rehire_invited'`,
      [businessId],
    );
    expect(audits).toHaveLength(1);
  });

  test('BT-10: the person cannot accept before the owner approves', async () => {
    const { rows: [invite] } = await db.query(
      `SELECT id FROM business_members WHERE business_id = $1 AND member_id = $2 AND status = 'pending'`,
      [businessId, member],
    );
    const res = await request(app)
      .post(`/api/businesses/invitations/${invite.id}/accept`)
      .set('x-test-user', member)
      .set('x-test-user-email', memberEmail);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('rehire_owner_approval_required');
    const { rows: [row] } = await db.query('SELECT status FROM business_members WHERE id = $1', [invite.id]);
    expect(row.status).toBe('pending');
  });

  test('BT-10: owner approval unlocks the accept and closes the offboarding record', async () => {
    const { rows: [invite] } = await db.query(
      `SELECT id FROM business_members WHERE business_id = $1 AND member_id = $2 AND status = 'pending'`,
      [businessId, member],
    );
    actAs(owner, 'owner');
    const approved = await call(owner, 'post', `/api/businesses/${businessId}/members/${invite.id}/approve-rehire`, {});
    expect(approved.status).toBe(200);
    expect(approved.body.member.rehire_owner_approved_at).toBeTruthy();

    const res = await request(app)
      .post(`/api/businesses/invitations/${invite.id}/accept`)
      .set('x-test-user', member)
      .set('x-test-user-email', memberEmail);
    expect(res.status).toBe(200);
    expect(res.body.member.status).toBe('active');
    expect(res.body.member.accepted_at).toBeTruthy();

    const { rows: [off] } = await db.query(
      'SELECT rehired_at, rehired_membership_id FROM staff_offboarding_records WHERE id = $1', [offboardingId],
    );
    expect(off.rehired_at).toBeTruthy();
    expect(String(off.rehired_membership_id)).toBe(String(invite.id));
  });

  test('G5-R1: accepting an invite clears the invite TTL so the member stays in ACTIVE_MEMBER', async () => {
    const fresh = crypto.randomUUID();
    const freshEmail = `g5r1-${fresh}@example.invalid`;
    await db.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
       VALUES ($1, $2, 'x', 'G5R1', 'Fixture', 'customer', TRUE, TRUE)`,
      [fresh, freshEmail],
    );
    const { rows: [{ id: inviteId }] } = await db.query(
      `INSERT INTO business_members (business_id, owner_id, member_id, invite_email, role, status, expires_at)
       VALUES ($1, $2, $3, $4, 'employee', 'pending', NOW() + INTERVAL '13 days') RETURNING id`,
      [businessId, owner, fresh, freshEmail],
    );
    try {
      const res = await request(app)
        .post(`/api/businesses/invitations/${inviteId}/accept`)
        .set('x-test-user', fresh)
        .set('x-test-user-email', freshEmail);
      expect(res.status).toBe(200);
      expect(res.body.member.status).toBe('active');
      const { rows: [row] } = await db.query('SELECT status, expires_at FROM business_members WHERE id = $1', [inviteId]);
      expect(row.status).toBe('active');
      // Pre-fix the accept left expires_at set, so the member silently fell
      // out of the Groups 5-6 ACTIVE_MEMBER predicate 14 days after the
      // invite was issued (requestPermission 409s, dispatch pickers drop
      // them). The accept must clear it.
      expect(row.expires_at).toBeNull();
      const { rows: [live] } = await db.query(
        `SELECT 1 FROM business_members WHERE id = $1 AND status='active' AND member_id IS NOT NULL
          AND (access_valid_until IS NULL OR access_valid_until > NOW())
          AND (expires_at IS NULL OR expires_at > NOW())`,
        [inviteId],
      );
      expect(live).toBeDefined();
    } finally {
      await db.query('DELETE FROM notifications WHERE user_id = $1', [fresh]);
      await db.query('DELETE FROM business_members WHERE id = $1', [inviteId]);
    }
  });

  test('BT-10: rehire by email alone is rejected (no email oracle)', async () => {
    actAs(manager, 'manager');
    const res = await call(manager, 'post', `/api/businesses/${businessId}/members/rehire`, { email: memberEmail });
    expect(res.status).toBe(400);
  });

  test('BT-10: a non-owner cannot approve a rehire', async () => {
    // Fresh revoked member removed by the owner, rehired by the manager.
    const second = crypto.randomUUID();
    const secondEmail = `rehire-second-${second}@example.invalid`;
    await db.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
       VALUES ($1, $2, 'x', 'Second', 'Fixture', 'customer', TRUE, TRUE)`,
      [second, secondEmail],
    );
    const { rows: [prior] } = await db.query(
      `INSERT INTO business_members (business_id, owner_id, member_id, invite_email, role, status)
       VALUES ($1, $2, $3, $4, 'employee', 'revoked') RETURNING id`,
      [businessId, owner, second, secondEmail],
    );
    await db.query(
      `INSERT INTO staff_offboarding_records (business_id, membership_id, user_id, removed_by, reason, retain_until)
       VALUES ($1, $2, $3, $4, 'Fixture removal by the owner', CURRENT_DATE + INTERVAL '90 days')`,
      [businessId, prior.id, second, owner],
    );
    try {
      actAs(manager, 'manager');
      const rehired = await call(manager, 'post', `/api/businesses/${businessId}/members/rehire`, { user_id: second });
      expect(rehired.status).toBe(201);
      actAs(manager, 'manager');
      const res = await call(manager, 'post', `/api/businesses/${businessId}/members/${rehired.body.member.id}/approve-rehire`, {});
      expect(res.status).toBe(403);
    } finally {
      await db.query('DELETE FROM notifications WHERE user_id = $1', [second]);
      await db.query('DELETE FROM staff_offboarding_records WHERE business_id = $1 AND user_id = $2', [businessId, second]);
      await db.query('DELETE FROM business_members WHERE business_id = $1 AND member_id = $2', [businessId, second]);
    }
  });
});
