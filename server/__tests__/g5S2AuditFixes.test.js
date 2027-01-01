'use strict';
// G5 audit-fix slice S2 (2026-12-14): G5R-A2/B3/A4/B4/B5/B6, BO-A7/A11/A12/B8/B9.
// Decisions D-2158..D-2165. Mocked pool; no DB.
const { mockQuery, resetMocks } = require('./setup');
const { routeQueries } = require('./helpers/sqlRouter');
jest.unmock('../utils/transaction');

const mockSendNotification = jest.fn(async () => ({ success: true }));
jest.mock('../services/notificationService', () => ({ sendNotification: (...a) => mockSendNotification(...a) }));
jest.mock('../utils/businessOwnership', () => ({
  canAccessBusinessTeam: jest.fn(async () => true),
  canManageBusinessFinance: jest.fn(async () => true),
}));
let mockReadinessShared = null;
jest.mock('../services/businessSetupReadiness', () => ({
  loadBusinessReadiness: jest.fn(async () => mockReadinessShared),
}));

const launch = require('../services/businessOwner/launchService');
const performance = require('../services/businessOwner/performanceService');
const oversight = require('../services/businessOwner/oversightService');
const finance = require('../services/businessOwner/financeService');
const policy = require('../services/businessOwner/policyService');
const continuity = require('../services/businessOwner/continuityService');
const servicesCtrl = require('../controllers/businessServicesController');
const clientsCtrl = require('../controllers/businessClientsController');
const expensesCtrl = require('../controllers/businessExpensesController');

const BIZ = 7;
const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const CUST = '33333333-3333-4333-8333-333333333333';
beforeEach(() => { resetMocks(); jest.clearAllMocks(); mockSendNotification.mockResolvedValue({ success: true }); });
const mockRes = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() });
const has = (calls, re) => calls.some(c => re.test(c.sql));

describe('G5R-A2 launch status (D-2158)', () => {
  const checks = ['name','category','description','contact_phone','address','service_area','hours','payouts','logo','cover_photo','tax_id','verified_badge','location']
    .map(id => ({ id, complete: true }));
  function setup(serviceRows) {
    mockReadinessShared = { kind: 'service', checks, row: { id: BIZ, is_listed: true, published_at: '2026-01-01', is_hidden_by_admin: false, setup_status: 'published' } };
    routeQueries(mockQuery, [[/FROM business_services s/, { rows: serviceRows }]]);
  }
  const svc = (over) => ({ id: 1, name: 'Cut', description: 'x'.repeat(30), base_price_cents: 100, price: null, duration_minutes: 30, duration: null, is_active: true, allow_online_booking: true, paused_at: null, paused_until: null, pause_reason: null, region_mode: 'everywhere', staff_count: 1, ...over });
  test('listed+published with only service paused is live_with_blockers, not live', async () => {
    setup([svc({ paused_at: new Date().toISOString() })]);
    const r = await launch.readiness(BIZ);
    expect(r.blockers).toContain('services.none_ready');
    expect(r.status).toBe('live_with_blockers');
  });
  test('listed+published with a ready service and no blockers is live', async () => {
    setup([svc({})]);
    const r = await launch.readiness(BIZ);
    expect(r.blockers).toEqual([]);
    expect(r.status).toBe('live');
  });
});

describe('G5R-B3 cost revenue (D-2159) + G5R-B4 quote report (D-2165)', () => {
  test('computeCosts excludes draft/void/cancelled invoices and dedups quote-linked appointments', async () => {
    const calls = routeQueries(mockQuery, [[/revenue_cents/, { rows: [{ revenue_cents: 0, expense_cents: 0, labor_cents: 0, labor_hours: 0 }] }]]);
    await performance.computeCosts({ query: mockQuery }, BIZ, '2026-11-01');
    const sql = calls[0].sql;
    expect(sql).toMatch(/FROM business_invoices, bounds WHERE business_id=\$1 AND status NOT IN \('draft','void','cancelled'\)/);
    expect(sql).toMatch(/business_quotes q JOIN business_invoices i ON i\.id=q\.invoice_id/);
    expect(sql).toMatch(/q\.appointment_id=a\.id/);
  });
  test('quoteAcceptance excludes internally declined quotes everywhere', async () => {
    const calls = routeQueries(mockQuery, [
      [/AS sent,/, { rows: [{ sent: 0, accepted: 0, declined: 0, expired: 0, waiting: 0, accepted_cents: 0, sent_cents: 0, internal_declined: 2 }] }],
      [/GROUP BY 1,2/, { rows: [] }], [/GROUP BY 1 ORDER/, { rows: [] }],
      [/decline_reason/, { rows: [] }], [/GROUP BY currency_code ORDER BY currency_code/, {rows:[]}], [/GROUP BY created_by,currency_code/, {rows:[]}],
    ]);
    const r = await performance.quoteAcceptance(BIZ, {});
    expect(r.totals.internal_declined).toBe(2);
    for (const c of calls.filter(c => /business_quotes/.test(c.sql))) {
      expect(c.sql).toMatch(/declined_internally/);
    }
  });
  test('internal declineQuote stamps declined_internally', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT q.id,q.title,q.total_cents,q.currency_code/, { rows: [{ id: 5, title: 'Q', total_cents: 100, review_snapshot:'fixture' }] }],
      [/UPDATE business_quotes SET status='declined'/, { rows: [{ id: 5, status: 'declined', decline_reason: 'no', total_cents: 100 }] }],
      [/INSERT INTO business_audit_log/, { rows: [] }],
    ]);
    await policy.declineQuote(BIZ, U1, 5, { reason: 'too big',reviewToken:require('crypto').createHash('sha256').update('fixture').digest('hex') });
    expect(has(calls, /declined_internally=TRUE/)).toBe(true);
  });
});

describe('BO-A7 handoff timeline branches (D-2160)', () => {
  test('unions ownership transfer, deputy and shift handover', async () => {
    const calls = routeQueries(mockQuery, [[/UNION ALL/, { rows: [] }]]);
    await oversight.handoffTimeline(BIZ, {});
    const sql = calls[0].sql;
    expect(sql).toMatch(/business_ownership_transfers/);
    expect(sql).toMatch(/business_deputies/);
    expect(sql).toMatch(/business_shift_handovers/);
    expect(sql).toMatch(/ownership_transferred/);
    expect(sql).toMatch(/deputy_designated/);
    expect(sql).toMatch(/deputy_ended/);
  });
});

describe('BO-A11/A12 + G5R-A4 (D-2161/D-2162)', () => {
  test('dead getAvailableSlots handler is gone', () => {
    expect(servicesCtrl.getAvailableSlots).toBeUndefined();
  });
  test('price override is refused, never stored', async () => {
    const calls = routeQueries(mockQuery, [[/./, { rows: [{ ok: 1, id: 1 }] }]]);
    const res = mockRes(); const next = jest.fn();
    await servicesCtrl.assignStaffToService({ params: { businessId: BIZ, serviceId: 1 }, body: { staff_id: U1, service_price_override_cents: -5 } }, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400, code: 'price_override_unsupported' }));
    expect(has(calls, /INSERT INTO business_service_staff/)).toBe(false);
  });
  test('assign without override still works and writes no override column', async () => {
    const calls = routeQueries(mockQuery, [
      [/FROM business_services WHERE id=\$1 AND business_id=\$2/, { rows: [{ id: 1 }] }],
      [/business_members m/, { rows: [{ ok: 1 }] }],
      [/INSERT INTO business_service_staff/, { rows: [{ service_id: 1, staff_id: U1 }] }],
    ]);
    const res = mockRes(); const next = jest.fn();
    await servicesCtrl.assignStaffToService({ params: { businessId: BIZ, serviceId: 1 }, body: { staff_id: U1 } }, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
    const ins = calls.find(c => /INSERT INTO business_service_staff/.test(c.sql));
    expect(ins.sql).not.toMatch(/service_price_override_cents/);
  });
  test('create client with non-UUID customer_id is 400, no insert', async () => {
    const calls = routeQueries(mockQuery, [[/./, { rows: [] }]]);
    const res = mockRes();
    await clientsCtrl.createBusinessClient({ params: { id: BIZ }, user: { id: U1 }, body: { display_name: 'A', customer_id: 'not-a-uuid' } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(has(calls, /INSERT INTO business_clients/)).toBe(false);
  });
  test('create client with unknown customer_id is 400, no insert', async () => {
    const calls = routeQueries(mockQuery, [[/FROM users WHERE id=\$1/, { rows: [] }], [/INSERT INTO business_clients/, { rows: [{ id: 1 }] }]]);
    const res = mockRes();
    await clientsCtrl.createBusinessClient({ params: { id: BIZ }, user: { id: U1 }, body: { display_name: 'A', customer_id: CUST } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(has(calls, /INSERT INTO business_clients/)).toBe(false);
  });
  test('update client with unknown customer_id is 400, no update', async () => {
    const calls = routeQueries(mockQuery, [[/FROM users WHERE id=\$1/, { rows: [] }], [/UPDATE business_clients/, { rows: [{ id: 1 }] }]]);
    const res = mockRes();
    await clientsCtrl.updateBusinessClient({ params: { id: BIZ, clientId: 3 }, user: { id: U1 }, body: { customer_id: CUST } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(has(calls, /UPDATE business_clients SET/)).toBe(false);
  });
});

describe('BO-B8 former access revoke/shorten (D-2163)', () => {
  test('owner can shorten below the 3-year floor, audited', async () => {
    const calls = routeQueries(mockQuery, [
      [/FROM staff_offboarding_records o WHERE o\.id=\$1/, { rows: [{ id: 9, access_until: '2029-01-01' }] }],
      [/UPDATE staff_offboarding_records/, (sql, params) => ({ rows: [{ id: 9, former_access_until: params[2] }] })],
      [/INSERT INTO business_audit_log/, { rows: [] }],
    ]);
    const r = await continuity.setFormerAccess(BIZ, U1, 9, { former_access_until: '2027-01-01T00:00:00.000Z' });
    expect(String(r.former_access_until)).toContain('2027-01-01');
    const upd = calls.find(c => /UPDATE staff_offboarding_records/.test(c.sql));
    expect(upd.sql).not.toMatch(/GREATEST/);
    expect(has(calls, /INSERT INTO business_audit_log/)).toBe(true);
  });
  test('revoke sets access until now', async () => {
    const before = Date.now();
    const calls = routeQueries(mockQuery, [
      [/FROM staff_offboarding_records o WHERE o\.id=\$1/, { rows: [{ id: 9, access_until: '2029-01-01' }] }],
      [/UPDATE staff_offboarding_records/, (sql, params) => ({ rows: [{ id: 9, former_access_until: params[2] }] })],
      [/INSERT INTO business_audit_log/, { rows: [] }],
    ]);
    const r = await continuity.setFormerAccess(BIZ, U1, 9, { revoke: true });
    const t = new Date(r.former_access_until).getTime();
    expect(t).toBeGreaterThanOrEqual(before - 1000);
    expect(t).toBeLessThanOrEqual(Date.now() + 1000);
    expect(calls.length).toBeGreaterThan(0);
  });
});

describe('BO-B9 open work transition (D-2164)', () => {
  test('includes in-progress visits and notifies the customer', async () => {
    const appt = { id: CUST, start_time: new Date(), end_time: new Date(Date.now() + 36e5), status: 'in_progress', customer_name: 'Cust', customer_id: CUST, service_id: 1, service_name: 'Cut' };
    const calls = routeQueries(mockQuery, [
      [/FROM businesses WHERE id=\$1 AND deleted_at IS NULL/, { rows: [{ id: BIZ, user_id: U2 }] }],
      [/FROM business_members WHERE business_id=\$1 AND member_id=\$2/, { rows: [{ id: 2, role: 'employee' }] }],
      [/FROM business_appointments a LEFT JOIN/, { rows: [appt] }],
      [/business_service_staff WHERE service_id/, { rows: [{ ok: true }] }],
      [/status IN \('pending','confirmed','in_progress'\) AND start_time </, { rows: [] }],
      [/UPDATE business_appointments SET staff_id/, { rows: [], rowCount: 1 }],
      [/INSERT INTO business_appointment_assignment_events/, { rows: [] }],
      [/UPDATE business_team_tasks/, { rows: [], rowCount: 0 }],
      [/INSERT INTO business_audit_log/, { rows: [] }],
    ]);
    const r = await continuity.transitionWork(BIZ, U1, { from_user_id: U1, to_user_id: U2 });
    expect(r.moved).toEqual([CUST]);
    const sel = calls.find(c => /FROM business_appointments a LEFT JOIN/.test(c.sql));
    expect(sel.sql).toMatch(/in_progress/);
    const custNotice = mockSendNotification.mock.calls.find(c => c[0].userId === CUST);
    expect(custNotice).toBeTruthy();
    expect(custNotice[0].type).toBe('business_appointment_reassigned');
  });
});

describe('G5R-B5/B6 finance honesty (D-2159)', () => {
  test('refundTracker counts come from a server-side aggregate with total', async () => {
    const calls = routeQueries(mockQuery, [
      [/GROUP BY a\.status|GROUP BY status/, { rows: [{ status: 'pending', n: 250 }, { status: 'approved', n: 3 }] }],
      [/FROM money_movement_approvals a/, { rows: [{ id: 1, status: 'pending' }] }],
    ]);
    const r = await finance.refundTracker(BIZ);
    expect(r.counts).toEqual({ pending: 250, approved: 3 });
    expect(r.total).toBe(253);
    expect(calls.some(c => /GROUP BY/.test(c.sql) && !/LIMIT 200/.test(c.sql))).toBe(true);
  });
  test('expense summary is approved-only like category rollup', async () => {
    const calls = routeQueries(mockQuery, [[/./, { rows: [{ count: '0', category: 'materials', total_cents: 0 }] }]]);
    const res = mockRes();
    await expensesCtrl.listExpenses({ params: { businessId: BIZ }, query: {} }, res, jest.fn());
    const summary = calls.find(c => /GROUP BY statement_currency_code,\s*category/.test(c.sql));
    expect(summary).toBeDefined();
    expect(summary.sql).toMatch(/approval_status/);
    expect(summary.sql).toMatch(/'approved'/);
  });
});
