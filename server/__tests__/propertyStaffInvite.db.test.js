'use strict';

/**
 * 306 (D-931) + 309 (D-932): property invites on
 * property_staff_assignments. Inviting by email mints a business-member
 * invite (role employee, D-961) plus a pending `invited` assignment;
 * accepting the member invite activates the assignment, declining it
 * ends it. An existing member is assigned directly, no invite minted.
 *
 * Opt-in disposable database:
 *   STATEMENT_TEST_DATABASE_URL=postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test
 *     npx jest __tests__/propertyStaffInvite.db.test.js
 */
function staffDbOptIn() {
  const value = process.env.STATEMENT_TEST_DATABASE_URL || '';
  if (!value) {
    if (process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
      throw new Error('STATEMENT_TEST_DATABASE_URL is required when STATEMENT_REQUIRE_DB_TESTS=true');
    }
    return '';
  }
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname);
  if (!loopback) {
    throw new Error('STATEMENT_TEST_DATABASE_URL must be a loopback database');
  }
  return value;
}

const url = staffDbOptIn();
if (url) process.env.DATABASE_URL = url;
jest.unmock('pg');
jest.unmock('../db');
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
  sendBulkNotification: jest.fn().mockResolvedValue(undefined),
  deriveIdempotencyKey: jest.requireActual('../services/notificationService').deriveIdempotencyKey,
}));
jest.mock('../utils/email', () => {
  const actual = jest.requireActual('../utils/email');
  return { ...actual, sendBusinessInviteEmail: jest.fn().mockResolvedValue({}) };
});

const db = require('../db');
const portfolio = require('../services/propertyManager/portfolioService');
const { propertyAccess } = require('../services/propertyManager/access');
const membersCtrl = require('../controllers/businessMembersController');

const suite = url ? describe : describe.skip;

function mockRes() {
  return {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}
async function call(handler, req) {
  const res = mockRes();
  const next = (err) => { if (err) next.error = err; };
  next.error = null;
  await handler({ headers: {}, ...req }, res, next);
  return { res, error: next.error };
}

const stamp = `${Date.now()}`;
const rid = require('crypto').randomBytes(2).toString('hex');
const uid = (tail) => `d0000000-0000-4000-8000-${rid}${tail}`;
const OWNER = uid('11111111');
const INVITEE = uid('22222222');
const MEMBER = uid('33333333');
const DECLINER = uid('44444444');

let bizId;
let propertyId;
let unitId;

async function insertUser(id, email, first, last) {
  await db.query(
    `INSERT INTO users (id, email, password_hash, first_name, last_name, is_active, email_verified, email_verified_at)
     VALUES ($1, $2, 'x', $3, $4, TRUE, TRUE, NOW())
     ON CONFLICT (id) DO NOTHING`,
    [id, email, first, last],
  );
}

suite('306 + 309 property invites (DB)', () => {
  beforeAll(async () => {
    await insertUser(OWNER, `prop-owner-${stamp}@example.com`, 'Olive', 'Owner');
    await insertUser(INVITEE, `prop-invitee-${stamp}@example.com`, 'Ivy', 'Invitee');
    await insertUser(MEMBER, `prop-member-${stamp}@example.com`, 'Max', 'Member');
    await insertUser(DECLINER, `prop-decliner-${stamp}@example.com`, 'Dee', 'Decliner');
    const { rows: [biz] } = await db.query(
      `INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id`,
      [OWNER, `Prop Invite Biz ${stamp}`],
    );
    bizId = biz.id;
    const { rows: [p] } = await db.query(
      `INSERT INTO properties (business_id, label, status) VALUES ($1, $2, 'active') RETURNING id`,
      [bizId, `Invite House ${stamp}`],
    );
    propertyId = p.id;
    const { rows: [u] } = await db.query(
      `INSERT INTO property_portfolio_units (business_id, property_id, property_label, unit_label) VALUES ($1, $2, $3, '1A') RETURNING id`,
      [bizId, propertyId, `Invite House ${stamp}`],
    );
    unitId = u.id;
    await db.query(
      `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status, accepted_at)
       VALUES ($1, $2, $3, 'employee', $4, 'active', NOW())`,
      [bizId, OWNER, MEMBER, `prop-member-${stamp}@example.com`],
    );
  });

  test('306: inviting a non-member mints a member invite + a pending manager assignment', async () => {
    const row = await portfolio.assign(bizId, propertyId, OWNER, {
      role: 'manager', invite_email: `prop-invitee-${stamp}@example.com`, contact_name: 'Ivy Invitee',
    });
    expect(row.status).toBe('invited');
    expect(row.invite_email).toBe(`prop-invitee-${stamp}@example.com`);
    expect(row.user_id).toBe(INVITEE);
    expect(row.role).toBe('manager');

    const { rows: [inv] } = await db.query(
      `SELECT role, status FROM business_members WHERE business_id=$1 AND invite_email=$2 AND status='pending'`,
      [bizId, `prop-invitee-${stamp}@example.com`],
    );
    expect(inv.role).toBe('employee');
    expect(inv.status).toBe('pending');

    // A pending assignment grants no property access yet (propertyAccess
    // 404s without an active grant, by design).
    await expect(propertyAccess(db, bizId, propertyId, INVITEE, 'employee'))
      .rejects.toMatchObject({ status: 404 });

    await expect(portfolio.assign(bizId, propertyId, OWNER, {
      role: 'manager', invite_email: `prop-invitee-${stamp}@example.com`,
    })).rejects.toMatchObject({ status: 409 });
  });

  test('306: accepting the member invite activates the pending assignment', async () => {
    const { rows: [inv] } = await db.query(
      `SELECT id FROM business_members WHERE business_id=$1 AND invite_email=$2 AND status='pending'`,
      [bizId, `prop-invitee-${stamp}@example.com`],
    );
    // Production route requires verified email; a previously authenticated
    // request must also lose authority if verification changed before the
    // transactional controller lock. Pending membership/assignment remains.
    await db.query('UPDATE users SET email_verified=FALSE,email_verified_at=NULL WHERE id=$1',[INVITEE]);
    const denied = await call(membersCtrl.acceptInvitation, {
      user: { id: INVITEE, email: `prop-invitee-${stamp}@example.com`, email_verified:true },
      params: { id: String(inv.id) },
    });
    expect(denied.res.statusCode).toBe(403);
    expect(denied.res.body.error).toBe('email_not_verified');
    const pending=await db.query("SELECT bm.status AS membership,a.status AS assignment FROM business_members bm JOIN property_staff_assignments a ON a.business_id=bm.business_id AND a.invite_email=bm.invite_email WHERE bm.id=$1",[inv.id]);
    expect(pending.rows).toEqual([{membership:'pending',assignment:'invited'}]);
    await expect(propertyAccess(db, bizId, propertyId, INVITEE, 'employee')).rejects.toMatchObject({ status:404 });
    await db.query('UPDATE users SET email_verified=TRUE,email_verified_at=NOW() WHERE id=$1',[INVITEE]);
    const { res, error } = await call(membersCtrl.acceptInvitation, {
      user: { id: INVITEE, email: `prop-invitee-${stamp}@example.com`, email_verified:true },
      params: { id: String(inv.id) },
    });
    expect(error).toBeNull();
    expect(res.statusCode).toBe(200);

    const { rows: [a] } = await db.query(
      `SELECT status, user_id FROM property_staff_assignments WHERE business_id=$1 AND invite_email=$2`,
      [bizId, `prop-invitee-${stamp}@example.com`],
    );
    expect(a.status).toBe('active');
    expect(a.user_id).toBe(INVITEE);

    const access = await propertyAccess(db, bizId, propertyId, INVITEE, 'employee');
    expect(access.roles).toContain('manager');
  });

  test('309: inviting an email with no account creates a unit_contact account invite', async () => {
    const row = await portfolio.assign(bizId, propertyId, OWNER, {
      role: 'unit_contact', unit_id: unitId,
      invite_email: `prop-nobody-${stamp}@example.com`, contact_name: 'Nia Nobody',
    });
    expect(row.status).toBe('invited');
    expect(row.role).toBe('unit_contact');
    expect(row.unit_id).toBe(unitId);
    expect(row.user_id).toBeNull();
    expect(row.contact_name).toBe('Nia Nobody');
    const { rows: [inv] } = await db.query(
      `SELECT status FROM business_members WHERE business_id=$1 AND invite_email=$2 AND status='pending'`,
      [bizId, `prop-nobody-${stamp}@example.com`],
    );
    expect(inv.status).toBe('pending');
  });

  test('306: inviting an existing member assigns directly with no invite minted', async () => {
    const row = await portfolio.assign(bizId, propertyId, OWNER, {
      role: 'building_staff', invite_email: `prop-member-${stamp}@example.com`,
    });
    expect(row.status).toBe('active');
    expect(row.user_id).toBe(MEMBER);
    const { rows } = await db.query(
      `SELECT 1 FROM business_members WHERE business_id=$1 AND invite_email=$2 AND status='pending'`,
      [bizId, `prop-member-${stamp}@example.com`],
    );
    expect(rows).toHaveLength(0);
  });

  test('306: declining the member invite ends the pending assignment', async () => {
    await portfolio.assign(bizId, propertyId, OWNER, {
      role: 'coverage', invite_email: `prop-decliner-${stamp}@example.com`, contact_name: 'Dee Decliner',
      ends_at: new Date(Date.now() + 7 * 86400000).toISOString(),
    });
    const { rows: [inv] } = await db.query(
      `SELECT id FROM business_members WHERE business_id=$1 AND invite_email=$2 AND status='pending'`,
      [bizId, `prop-decliner-${stamp}@example.com`],
    );
    await db.query('UPDATE users SET email_verified=FALSE,email_verified_at=NULL WHERE id=$1',[DECLINER]);
    const denied = await call(membersCtrl.declineInvitation, {
      user: { id: DECLINER, email: `prop-decliner-${stamp}@example.com`, email_verified:true },
      params: { id: String(inv.id) },
    });
    expect(denied.res.statusCode).toBe(403);
    expect(denied.res.body.error).toBe('email_not_verified');
    const pending=await db.query("SELECT bm.status AS membership,a.status AS assignment FROM business_members bm JOIN property_staff_assignments a ON a.business_id=bm.business_id AND a.invite_email=bm.invite_email WHERE bm.id=$1",[inv.id]);
    expect(pending.rows).toEqual([{membership:'pending',assignment:'invited'}]);
    await db.query('UPDATE users SET email_verified=TRUE,email_verified_at=NOW() WHERE id=$1',[DECLINER]);
    const { res, error } = await call(membersCtrl.declineInvitation, {
      user: { id: DECLINER, email: `prop-decliner-${stamp}@example.com`, email_verified:true },
      params: { id: String(inv.id) },
    });
    expect(error).toBeNull();
    expect(res.statusCode).toBe(200);
    const { rows: [a] } = await db.query(
      `SELECT status, end_reason FROM property_staff_assignments WHERE business_id=$1 AND invite_email=$2`,
      [bizId, `prop-decliner-${stamp}@example.com`],
    );
    expect(a.status).toBe('ended');
    expect(a.end_reason).toBe('invite_declined');
  });
});
