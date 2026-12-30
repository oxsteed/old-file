'use strict';

// Group 5 slice B server HIGHs (2026-12-12 audit): BO-A1/BOR-A1 service
// staff + availability cross-business writes, BOR-B1 payout destinations
// surviving ownership transfer, BO-B1 residual quote approval bypass.
// Decisions D-2028 (transfer payout clearing), D-2029 (quote approval
// model), D-2030 (service staff scoping). Mocked pool; no DB.
const fs = require('fs');
const path = require('path');
const { mockQuery, resetMocks } = require('./setup');
const { routeQueries } = require('./helpers/sqlRouter');

// Real withTransaction so BEGIN/COMMIT boundaries are observable; the
// mocked pool's connect() hands back the same mockQuery as the client.
jest.unmock('../utils/transaction');

const servicesCtrl = require('../controllers/businessServicesController');
const quotesCtrl = require('../controllers/businessQuotesController');
const policy = require('../services/businessOwner/policyService');
const { adminDecide } = require('../services/businessOwner/continuityService');
const pool = require('../db');

const BIZ = 7;
const OTHER_BIZ = 8;
const SERVICE = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const CREATOR = '33333333-3333-4333-8333-333333333333';
const APPROVER = '44444444-4444-4444-8444-444444444444';

beforeEach(() => { resetMocks(); jest.clearAllMocks(); });

function mockRes() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), set: jest.fn() };
}
const findCall = (calls, pattern) => calls.find((c) => pattern.test(c.sql));
const hasCall = (calls, pattern) => calls.some((c) => pattern.test(c.sql));

// Service belongs to BIZ only when the businessId param matches; staff is a
// member only when member=true. Mirrors the scoped queries the fix must run.
function serviceRoutes({ member = true } = {}) {
  return [
    [/FROM business_services WHERE id=\$1 AND business_id=\$2/,
      (sql, params) => ({ rows: String(params[1]) === String(BIZ) ? [{ id: SERVICE }] : [] })],
    [/business_members m\s+WHERE m\.business_id/,
      { rows: member ? [{ ok: 1 }] : [] }],
    [/INSERT INTO business_service_staff/, { rows: [{ service_id: SERVICE, staff_id: STAFF }] }],
    [/DELETE FROM business_service_availability/, { rows: [], rowCount: 1 }],
    [/INSERT INTO business_service_availability/, { rows: [], rowCount: 1 }],
  ];
}

describe('BO-A1/BOR-A1 assignStaffToService scoping (D-2030)', () => {
  test('a manager of another business cannot assign staff to this service', async () => {
    const calls = routeQueries(mockQuery, serviceRoutes());
    const res = mockRes(); const next = jest.fn();
    await servicesCtrl.assignStaffToService(
      { params: { businessId: String(OTHER_BIZ), serviceId: SERVICE }, body: { staff_id: STAFF } },
      res, next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
    expect(hasCall(calls, /INSERT INTO business_service_staff/)).toBe(false);
  });

  test('staff who is not an active member (or the owner) cannot be assigned', async () => {
    const calls = routeQueries(mockQuery, serviceRoutes({ member: false }));
    const res = mockRes(); const next = jest.fn();
    await servicesCtrl.assignStaffToService(
      { params: { businessId: String(BIZ), serviceId: SERVICE }, body: { staff_id: STAFF } },
      res, next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'staff_not_business_member' }));
    expect(hasCall(calls, /INSERT INTO business_service_staff/)).toBe(false);
  });

  test('a member staff assignment on the own service still works', async () => {
    const calls = routeQueries(mockQuery, serviceRoutes());
    const res = mockRes(); const next = jest.fn();
    await servicesCtrl.assignStaffToService(
      { params: { businessId: String(BIZ), serviceId: SERVICE }, body: { staff_id: STAFF } },
      res, next,
    );
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
    expect(hasCall(calls, /INSERT INTO business_service_staff/)).toBe(true);
  });
});

describe('BOR-A1 setServiceAvailability scoping, Sunday, transaction (D-2030)', () => {
  const sunday = [{ day_of_week: 0, start_time: '09:00', end_time: '17:00' }];

  test('a manager of another business cannot wipe this service availability', async () => {
    const calls = routeQueries(mockQuery, serviceRoutes());
    const res = mockRes(); const next = jest.fn();
    await servicesCtrl.setServiceAvailability(
      { params: { businessId: String(OTHER_BIZ), serviceId: SERVICE }, body: { staff_id: STAFF, availability: sunday } },
      res, next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
    expect(hasCall(calls, /DELETE FROM business_service_availability/)).toBe(false);
  });

  test('availability for a non-member staff id is refused before any delete', async () => {
    const calls = routeQueries(mockQuery, serviceRoutes({ member: false }));
    const res = mockRes(); const next = jest.fn();
    await servicesCtrl.setServiceAvailability(
      { params: { businessId: String(BIZ), serviceId: SERVICE }, body: { staff_id: STAFF, availability: sunday } },
      res, next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'staff_not_business_member' }));
    expect(hasCall(calls, /DELETE FROM business_service_availability/)).toBe(false);
  });

  test('Sunday (day_of_week 0) is accepted and the replace runs in a transaction', async () => {
    const calls = routeQueries(mockQuery, serviceRoutes());
    const res = mockRes(); const next = jest.fn();
    await servicesCtrl.setServiceAvailability(
      { params: { businessId: String(BIZ), serviceId: SERVICE }, body: { staff_id: STAFF, availability: sunday } },
      res, next,
    );
    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: expect.any(String) }));
    const insert = findCall(calls, /INSERT INTO business_service_availability/);
    expect(insert.params).toContain(0);
    const sqls = calls.map((c) => c.sql.trim());
    expect(sqls.indexOf('BEGIN')).toBeGreaterThanOrEqual(0);
    expect(sqls.indexOf('BEGIN')).toBeLessThan(sqls.findIndex((s) => /DELETE FROM business_service_availability/.test(s)));
    expect(sqls.indexOf('COMMIT')).toBeGreaterThan(sqls.findIndex((s) => /INSERT INTO business_service_availability/.test(s)));
  });

  test('an invalid slot is refused before the existing availability is deleted', async () => {
    const calls = routeQueries(mockQuery, serviceRoutes());
    const res = mockRes(); const next = jest.fn();
    await servicesCtrl.setServiceAvailability(
      { params: { businessId: String(BIZ), serviceId: SERVICE },
        body: { staff_id: STAFF, availability: [{ day_of_week: 9, start_time: '09:00', end_time: '17:00' }] } },
      res, next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
    expect(hasCall(calls, /DELETE FROM business_service_availability/)).toBe(false);
  });
});

describe('BOR-B1 ownership transfer clears payout destinations (D-2028)', () => {
  const FROM_ID = CREATOR;
  const TO_ID = APPROVER;
  const ADMIN_ID = '55555555-5555-4555-8555-555555555555';
  const transfer = {
    id: 9, business_id: BIZ, from_user_id: FROM_ID, to_user_id: TO_ID,
    status: 'awaiting_admin', expires_at: new Date(Date.now() + 86400000).toISOString(),
  };

  test('admin-approved completion clears stripe account, payment methods, and restaurant connect rows in the transfer transaction', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT \* FROM business_ownership_transfers WHERE id=\$1 FOR UPDATE/, { rows: [transfer] }],
      [/SELECT id, user_id FROM businesses WHERE id/, { rows: [{ id: BIZ, user_id: FROM_ID }] }],
      [/FROM business_members\s+WHERE business_id/, { rows: [{ id: 7, role: 'manager', access_valid: true, membership_valid: true }] }],
      [/SELECT email FROM users WHERE id/, { rows: [{ email: 'former@example.com' }] }],
      [/DELETE FROM business_payment_methods/, { rows: [{ id: 'pm1' }, { id: 'pm2' }] }],
      [/DELETE FROM restaurant_connect_accounts/, { rows: [{ restaurant_id: 3 }] }],
      // Ownership graph rows the transfer also moves: minted IDs exist,
      // the former owner's owns link closes, the successor's inserts.
      [/SELECT public_id FROM entity_ids/, (sql, params) => ({ rows: [{ public_id: `OX-X-${params[0]}-${params[1]}` }] })],
      [/UPDATE entity_links SET valid_to/, { rows: [{ id: 41 }] }],
      [/INSERT INTO entity_links/, (sql, params) => ({ rows: [{ id: 42, subject_id: params[0], object_id: params[1], relation: params[2] }] })],
      [/UPDATE business_ownership_transfers SET status='completed'/, { rows: [{ ...transfer, status: 'completed' }] }],
    ]);
    const result = await adminDecide(ADMIN_ID, 9, { decision: 'approve' });
    expect(result.status).toBe('completed');
    const bizUpdate = findCall(calls, /UPDATE businesses SET user_id/);
    expect(bizUpdate.sql).toMatch(/stripe_account_id\s*=\s*NULL/);
    expect(bizUpdate.sql).toMatch(/stripe_charges_enabled\s*=\s*FALSE/);
    expect(bizUpdate.sql).toMatch(/stripe_payouts_enabled\s*=\s*FALSE/);
    expect(hasCall(calls, /DELETE FROM business_payment_methods WHERE business_id/)).toBe(true);
    expect(hasCall(calls, /DELETE FROM restaurant_connect_accounts/)).toBe(true);
    expect(result.payout_destinations_cleared).toEqual(expect.objectContaining({
      payment_methods: 2, restaurant_connect_accounts: 1,
    }));
    const sqls = calls.map((c) => c.sql.trim());
    expect(sqls.indexOf('BEGIN')).toBeLessThan(sqls.findIndex((s) => /DELETE FROM business_payment_methods/.test(s)));
    expect(sqls.indexOf('COMMIT')).toBeGreaterThan(sqls.findIndex((s) => /DELETE FROM restaurant_connect_accounts/.test(s)));
  });
});

describe('BO-B1 residual quote approval model (D-2029)', () => {
  const quoteRow = (status = 'draft', total = 60000) => ({
    id: 1, business_id: BIZ, status, total_cents: total,
    line_items: [{ description: 'Repair', quantity: 1, unit_price: 600 }],
    tax_rate: 0, standard_terms: '', created_by: CREATOR,
  });

  test.each(['approved', 'converted', 'declined', 'expired'])(
    'PUT status=%s is refused; only dedicated endpoints move quote status',
    async (status) => {
      const calls = routeQueries(mockQuery, [
        [/SELECT \* FROM business_quotes/, { rows: [quoteRow()] }],
      ]);
      const res = mockRes(); const next = jest.fn();
      await quotesCtrl.updateQuote(
        { params: { businessId: String(BIZ), quoteId: '1' }, body: { status },
          businessRole: 'manager', permissions: new Set(['quotes.approve_discounts']) },
        res, next,
      );
      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'quote_status_via_dedicated_endpoint' }));
      expect(hasCall(calls, /UPDATE business_quotes/)).toBe(false);
    },
  );

  test('PUT echoing the current status is a no-op and still edits', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT \* FROM business_quotes/, { rows: [quoteRow()] }],
      [/UPDATE business_quotes/, { rows: [quoteRow()] }],
    ]);
    const res = mockRes(); const next = jest.fn();
    await quotesCtrl.updateQuote(
      { params: { businessId: String(BIZ), quoteId: '1' }, body: { status: 'draft', title: 'New' },
        businessRole: 'manager', permissions: new Set() },
      res, next,
    );
    expect(next).not.toHaveBeenCalled();
    expect(hasCall(calls, /UPDATE business_quotes/)).toBe(true);
  });

  test('createQuote records the creator so approval can be creator-distinct', async () => {
    const calls = routeQueries(mockQuery, [
      [/INSERT INTO business_quotes/, { rows: [quoteRow()] }],
    ]);
    const res = mockRes(); const next = jest.fn();
    await quotesCtrl.createQuote(
      { params: { businessId: String(BIZ) }, user: { id: CREATOR },
        body: { client_name: 'Client', title: 'Job', line_items: [{ description: 'Repair', quantity: 1, unit_price: 600 }] } },
      res, next,
    );
    expect(next).not.toHaveBeenCalled();
    const insert = findCall(calls, /INSERT INTO business_quotes/);
    expect(insert.sql).toMatch(/created_by/);
    expect(insert.params).toContain(CREATOR);
  });

  function policyRoutes(quote) {
    return routeQueries(mockQuery, [
      [/FROM business_operating_policies/, { rows: [{ quote_approval_cents: 50000 }] }],
      [/FROM business_quotes WHERE id=\$1 AND business_id=\$2/, { rows: [quote] }],
    ]);
  }
  const bigQuote = (over = {}) => ({
    total_cents: 60000, approved_total_cents: null, approved_by: null, created_by: CREATOR,currency_code:'USD', ...over,
  });

  test('a manager holding quotes.approve_discounts is still bound by the threshold without a recorded approval', async () => {
    policyRoutes(bigQuote());
    await expect(policy.assertQuoteSendAllowed(pool, BIZ, 1, 'manager', new Set(['quotes.approve_discounts'])))
      .rejects.toMatchObject({ code: 'quote_approval_required' });
  });

  test('a recorded approval by the creator does not satisfy the threshold', async () => {
    policyRoutes(bigQuote({ approved_total_cents: 60000, approved_by: CREATOR }));
    await expect(policy.assertQuoteSendAllowed(pool, BIZ, 1, 'manager', new Set(['quotes.approve_discounts'])))
      .rejects.toMatchObject({ code: 'quote_approval_required' });
  });

  test('a recorded approval of the exact total by someone other than the creator satisfies the threshold', async () => {
    policyRoutes(bigQuote({ approved_total_cents: 60000, approved_by: APPROVER }));
    await expect(policy.assertQuoteSendAllowed(pool, BIZ, 1, 'representative', new Set(['quotes.send'])))
      .resolves.toBeUndefined();
  });

  test('the owner who set the threshold remains exempt (sole-owner flow)', async () => {
    policyRoutes(bigQuote());
    await expect(policy.assertQuoteSendAllowed(pool, BIZ, 1, 'owner', new Set()))
      .resolves.toBeUndefined();
  });

  test('the send route gates on quotes.send, not invoices.create', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'businessFinance.js'), 'utf8');
    const sendLine = src.split('\n').find((l) => l.includes('/quotes/:quoteId/send'));
    expect(sendLine).toBeDefined();
    expect(sendLine).toMatch(/quotes\.send/);
    expect(sendLine).not.toMatch(/financeWrite/);
  });
});
