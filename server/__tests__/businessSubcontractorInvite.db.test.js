'use strict';

/**
 * 268 (D-928): the subcontractor invite flow on the scope leg (D-466).
 * The invite entry carries member_type + company_name, the invite expires
 * after 14 days, and the Hub team list returns the subcontractor fields.
 *
 * Opt-in disposable database:
 *   STATEMENT_TEST_DATABASE_URL=postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test
 *     npx jest __tests__/businessSubcontractorInvite.db.test.js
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

const db = require('../db');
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
const OWNER = uid('55555555');
const SUB = uid('66666666');
const STAFF = uid('77777777');

let bizId;

async function insertUser(id, email) {
  await db.query(
    `INSERT INTO users (id, email, password_hash, first_name, last_name, is_active)
     VALUES ($1, $2, 'x', 'Test', 'User', TRUE)
     ON CONFLICT (id) DO NOTHING`,
    [id, email],
  );
}

const asOwner = (body = {}) => ({
  user: { id: OWNER, email: `sub-owner-${stamp}@example.com`, first_name: 'Olive' },
  business: { id: bizId, business_name: `Sub Invite Biz ${stamp}`, owner_id: OWNER },
  params: { id: String(bizId) },
  body,
});

// The deny set applySubcontractorScope writes (workJobsService.js).
const SUBCONTRACTOR_DENY = ['jobs.view_all', 'calendar.view_all', 'calendar.manage_all', 'customers.view_all', 'customers.export', 'messages.view_all', 'team.view',
  'invoices.view', 'payments.view', 'payouts.view', 'analytics.view_summary', 'analytics.view_ops', 'analytics.view_financial', 'statements.view', 'documents.view'];

suite('268 subcontractor invite flow (DB)', () => {
  beforeAll(async () => {
    await insertUser(OWNER, `sub-owner-${stamp}@example.com`);
    await insertUser(SUB, `sub-contractor-${stamp}@example.com`);
    await insertUser(STAFF, `sub-staff-${stamp}@example.com`);
    const { rows: [biz] } = await db.query(
      `INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id`,
      [OWNER, `Sub Invite Biz ${stamp}`],
    );
    bizId = biz.id;
  });

  test('268: a subcontractor invite stores member_type + company, expires in 14 days, and scopes the membership', async () => {
    const { res, error } = await call(membersCtrl.inviteMember, asOwner({
      email: `sub-contractor-${stamp}@example.com`,
      role: 'employee',
      member_type: 'subcontractor',
      company_name: 'Acme Builds LLC',
    }));
    expect(error).toBeNull();
    expect(res.statusCode).toBe(201);
    expect(res.body.member.member_type).toBe('subcontractor');
    expect(res.body.member.company_name).toBe('Acme Builds LLC');
    expect(res.body.member.status).toBe('pending');
    const expiresInDays = (new Date(res.body.member.expires_at) - Date.now()) / 86400000;
    expect(expiresInDays).toBeGreaterThan(13);
    expect(expiresInDays).toBeLessThan(15);

    const { rows: [row] } = await db.query(
      'SELECT member_type, company_name, status, expires_at FROM business_members WHERE id = $1',
      [res.body.member.id],
    );
    expect(row.member_type).toBe('subcontractor');
    expect(row.company_name).toBe('Acme Builds LLC');
    expect(row.status).toBe('pending');

    const { rows: denies } = await db.query(
      `SELECT p.code FROM membership_permission_overrides o
         JOIN team_permissions p ON p.id = o.permission_id
        WHERE o.membership_id = $1 AND o.effect = 'deny' AND o.reason = 'subcontractor_scope'`,
      [res.body.member.id],
    );
    expect(denies.map((d) => d.code).sort()).toEqual([...SUBCONTRACTOR_DENY].sort());

    const listed = await call(membersCtrl.listMembers, asOwner());
    expect(listed.error).toBeNull();
    const found = listed.res.body.members.find((m) => m.id === res.body.member.id);
    expect(found.member_type).toBe('subcontractor');
    expect(found.company_name).toBe('Acme Builds LLC');
    expect(found.expires_at).toBeTruthy();
  });

  test('268: a staff invite stays staff with no subcontractor deny overrides', async () => {
    const { res, error } = await call(membersCtrl.inviteMember, asOwner({
      email: `sub-staff-${stamp}@example.com`,
      role: 'employee',
      member_type: 'staff',
    }));
    expect(error).toBeNull();
    expect(res.statusCode).toBe(201);
    expect(res.body.member.member_type).toBe('staff');
    const { rows: denies } = await db.query(
      `SELECT 1 FROM membership_permission_overrides WHERE membership_id = $1 AND reason = 'subcontractor_scope'`,
      [res.body.member.id],
    );
    expect(denies).toHaveLength(0);
  });

  test('268: an unknown member_type is rejected, not silently treated as staff', async () => {
    const { res, error } = await call(membersCtrl.inviteMember, asOwner({
      email: `sub-bad-${stamp}@example.com`,
      role: 'employee',
      member_type: 'owner',
    }));
    expect(error).toBeNull();
    expect(res.statusCode).toBe(400);
  });
});
