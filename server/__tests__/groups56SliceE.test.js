'use strict';

// Groups 5+6 slice E regression tests (non-DB; mocked pool).
// Items covered: G6-R4, G6-R5, G6-R6, G6-R47, G6-R48, G6-R50, G6-R51,
// G6-R52, G6-R54, G6-R56, G6-R57, G6-R58, G6-R35, G6-8, BO-B1, S-C2.
// G6-R22 is skipped here (owned by slice C). P1-1 and BO-B2 were verified
// closed at this tip and are covered by their existing suites
// (jobGetAuthorization.test.js, ownershipTransferCredentials.test.js).

const { mockQuery, resetMocks } = require('./setup');
const { routeQueries } = require('./helpers/sqlRouter');

jest.mock('../utils/businessOwnership', () => ({
  canAccessBusinessTeam: jest.fn().mockResolvedValue(true),
  canReadBusinessFinance: jest.fn().mockResolvedValue(true),
}));
jest.mock('../services/permissionsService', () => ({
  getEffectivePermissions: jest.fn().mockResolvedValue({ permissions: new Set(['jobs.change_status']) }),
}));
jest.mock('../middleware/scopeGates', () => ({
  businessScopeSatisfies: jest.fn().mockReturnValue(false),
}));

const work = require('../services/propertyManager/workService');
const upkeep = require('../services/propertyManager/upkeepService');
const portfolio = require('../services/propertyManager/portfolioService');
const policy = require('../services/businessOwner/policyService');
const { tNotif } = require('../utils/i18n');
const { groups56SliceENotifications } = require('../utils/groups56SliceENotificationTemplates');
const maintCtrl = require('../controllers/maintenanceRequestController');
const quotesCtrl = require('../controllers/businessQuotesController');

const BIZ = 7;
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROP = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const UNIT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const VENDOR = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const WOID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const REQ_OTHER = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const pool = require('../db');

beforeEach(() => { resetMocks(); jest.clearAllMocks(); });

function mockRes() {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
  return res;
}
function findCall(calls, pattern) {
  return calls.find((c) => pattern.test(c.sql));
}

describe('G6-R5 vendors default to pending', () => {
  test('createVendor inserts status pending when the caller omits it', async () => {
    const calls = routeQueries(mockQuery, [
      [/INSERT INTO property_vendors/, { rows: [{ id: 'v1', status: 'pending' }] }],
    ]);
    await work.createVendor(BIZ, USER, { name: 'Pipe Co', trade: 'plumbing' });
    const insert = findCall(calls, /INSERT INTO property_vendors/);
    expect(insert).toBeDefined();
    expect(insert.sql).toContain('status');
    expect(insert.params).toContain('pending');
  });

  test('transferProperty carries the source vendor status instead of forcing approved', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT id, user_id FROM businesses/, { rows: [{ id: BIZ, user_id: USER }] }],
      [/SELECT \* FROM properties WHERE id/, { rows: [{ id: PROP, status: 'active', label: 'Maple House' }] }],
      [/SELECT 1 FROM properties WHERE business_id/, { rows: [] }],
      [/SELECT COUNT\(\*\)::int n FROM property_maintenance_requests WHERE property_id/, { rows: [{ n: 0 }] }],
      [/SELECT COUNT\(\*\)::int n FROM jobs WHERE property_id/, { rows: [{ n: 0 }] }],
      [/SELECT DISTINCT v\.name/, { rows: [{
        business_id: BIZ, name: 'Pipe Co', trade: 'plumbing', contact_name: null, phone: null,
        email: 'p@x.com', license_number: null, status: 'pending',
      }] }],
      [/SELECT 1 FROM property_vendors WHERE business_id/, { rows: [] }],
      [/INSERT INTO property_vendors/, { rows: [] }],
    ]);
    const out = await portfolio.transferProperty(BIZ, PROP, USER, { to_business_id: 8 });
    expect(out.vendors_carried).toBe(1);
    const insert = findCall(calls, /INSERT INTO property_vendors/);
    expect(insert).toBeDefined();
    expect(insert.params).toContain('pending');
    expect(insert.params).not.toContain('approved');
  });
});

describe('G6-R6 accessReview includes invited rows', () => {
  test('accessReview returns invited rows flagged as invited', async () => {
    const calls = routeQueries(mockQuery, [
      [/FROM property_staff_assignments a JOIN properties/, { rows: [{
        id: 'a1', status: 'invited', invited: true, role: 'handyman',
        member_inactive: false, member_access_expired: false, member_expired: false,
        assignment_ended: false, assignment_outdated: false,
        expires_at: null, access_valid_until: null, ends_at: null, starts_at: null,
      }] }],
    ]);
    const out = await portfolio.accessReview(BIZ, PROP, USER, 'owner');
    expect(out.assignments).toHaveLength(1);
    expect(out.assignments[0].invited).toBe(true);
    const q = findCall(calls, /FROM property_staff_assignments a JOIN properties/);
    expect(q.sql).toContain("IN ('active','invited')");
  });

  test('reviewAssignment keep stamps invited rows instead of rejecting them', async () => {
    const calls = routeQueries(mockQuery, [
      [/UPDATE property_staff_assignments SET reviewed_at/, { rows: [{ id: 'a1', status: 'invited' }] }],
    ]);
    const out = await portfolio.reviewAssignment(BIZ, 'a1', USER, { decision: 'keep' });
    expect(out.id).toBe('a1');
    const q = findCall(calls, /UPDATE property_staff_assignments SET reviewed_at/);
    expect(q.sql).toContain("IN ('active','invited')");
  });
});

describe('G6-R47 inactive schedules refuse work', () => {
  const inactive = [{ id: 's1', business_id: BIZ, property_id: PROP, active: false,
    interval_days: 30, months: null, title: 'HVAC check' }];
  test('completeSchedule refuses an inactive schedule', async () => {
    routeQueries(mockQuery, [
      [/FROM property_maintenance_schedules/, { rows: inactive }],
      [/SELECT \* FROM properties WHERE/, { rows: [{ id: PROP, business_id: BIZ }] }],
    ]);
    await expect(upkeep.completeSchedule(BIZ, 's1', USER, 'owner'))
      .rejects.toMatchObject({ status: 409, code: 'schedule_inactive' });
  });

  test('bookOccurrence refuses an inactive schedule', async () => {
    routeQueries(mockQuery, [
      [/FROM property_maintenance_schedules/, { rows: inactive }],
      [/SELECT \* FROM properties WHERE/, { rows: [{ id: PROP, business_id: BIZ }] }],
    ]);
    await expect(upkeep.bookOccurrence(BIZ, 's1', USER, 'owner', '2026-12-20'))
      .rejects.toMatchObject({ status: 409, code: 'schedule_inactive' });
  });
});

describe('G6-R48 endAssignment expires the pending invite', () => {
  test('expires the pending invite when no other assignment depends on it', async () => {
    const calls = routeQueries(mockQuery, [
      [/UPDATE property_staff_assignments SET status='ended'/,
        { rows: [{ id: 'a1', invite_email: 'inv@x.com', user_id: null, business_id: BIZ }] }],
      [/SELECT 1 FROM property_staff_assignments WHERE business_id/, { rows: [] }],
      [/UPDATE business_members SET status='expired'/, { rows: [{ id: 'm1' }] }],
    ]);
    const out = await portfolio.endAssignment(BIZ, PROP, 'a1', USER, 'owner', 'ended');
    expect(out.invites_expired).toBe(1);
    const expire = findCall(calls, /UPDATE business_members SET status='expired'/);
    expect(expire).toBeDefined();
    expect(expire.params[1]).toBe('inv@x.com');
  });

  test('keeps the invite when another assignment still depends on it', async () => {
    const calls = routeQueries(mockQuery, [
      [/UPDATE property_staff_assignments SET status='ended'/,
        { rows: [{ id: 'a1', invite_email: 'inv@x.com', user_id: null, business_id: BIZ }] }],
      [/SELECT 1 FROM property_staff_assignments WHERE business_id/, { rows: [{ '?column?': 1 }] }],
    ]);
    const out = await portfolio.endAssignment(BIZ, PROP, 'a1', USER, 'owner', 'ended');
    expect(out.invites_expired).toBe(0);
    expect(findCall(calls, /UPDATE business_members SET status='expired'/)).toBeUndefined();
  });
});

describe('G6-R50 non-admin scopes enforce starts_at and membership validity', () => {
  test('calendar SQL joins business_members and checks starts_at', async () => {
    const calls = routeQueries(mockQuery, [[/FROM property_maintenance_schedules/, { rows: [] }]]);
    await upkeep.calendar(BIZ, USER, 'building_staff', {});
    const q = calls.find((c) => /property_maintenance_schedules/.test(c.sql));
    expect(q.sql).toContain('JOIN business_members m');
    expect(q.sql).toContain('a.starts_at <= NOW()');
    expect(q.sql).toContain('access_valid_until');
  });

  test('emergencies SQL joins business_members and checks starts_at', async () => {
    const calls = routeQueries(mockQuery, [[/FROM property_maintenance_requests/, { rows: [] }]]);
    await upkeep.emergencies(BIZ, USER, 'building_staff');
    const q = calls.find((c) => /property_maintenance_requests/.test(c.sql));
    expect(q.sql).toContain('JOIN business_members m');
    expect(q.sql).toContain('a.starts_at <= NOW()');
  });
});

describe('G6-R51 re-alert requires a first alert', () => {
  const row = (alerted) => ({
    id: 'r1', title: 'Leak', property_id: PROP, status: 'reported',
    sla_target_at: new Date(Date.now() - 3600e3), sla_alerted_at: alerted, sla_realert_count: 0,
  });
  test('409s sla_not_alerted before the first alert', async () => {
    routeQueries(mockQuery, [
      [/FROM property_maintenance_requests WHERE id=/, { rows: [row(null)] }],
    ]);
    await expect(upkeep.realertSlaBreach(BIZ, 'r1', USER, 'owner'))
      .rejects.toMatchObject({ status: 409, code: 'sla_not_alerted' });
  });

  test('re-alerts once a first alert exists', async () => {
    const calls = routeQueries(mockQuery, [
      [/FROM property_maintenance_requests WHERE id=/, { rows: [row(new Date())] }],
      [/FROM businesses WHERE id=/, { rows: [{ user_id: USER }] }],
      [/SELECT DISTINCT a\.user_id/, { rows: [] }],
      [/SET sla_realerted_at/, { rows: [] }],
    ]);
    const out = await upkeep.realertSlaBreach(BIZ, 'r1', USER, 'owner');
    expect(out.realert_count).toBe(1);
    expect(findCall(calls, /SET sla_realerted_at/)).toBeDefined();
  });
});

describe('G6-R52 work-order numbers come from MAX+1 under a lock', () => {
  const request = { id: 'r1', business_id: BIZ, status: 'reported', property_id: PROP,
    approval_status: 'approved', approval_amount_cents: 100000, title: 'Leak', urgency: 'normal' };
  const vendor = { id: 'v1', status: 'approved', insurance_expires_on: null,
    name: 'Pipe Co', contact_name: null, phone: null, email: null };
  function baseRoutes(insertResult) {
    return [
      [/FROM property_maintenance_requests WHERE id/, { rows: [request] }],
      [/FROM property_vendors WHERE id/, { rows: [vendor] }],
      [/SELECT \* FROM properties WHERE id/, { rows: [{ id: PROP, approval_threshold_cents: null, owner_user_id: null }] }],
      [/pg_advisory_xact_lock/, { rows: [] }],
      [/MAX\(CAST\(SUBSTRING\(number FROM 4\) AS int\)\)/, { rows: [{ n: 7 }] }],
      [/INSERT INTO property_work_orders/, insertResult],
      [/UPDATE property_maintenance_requests SET vendor_name/, { rows: [] }],
    ];
  }
  test('issues WO-00008 after WO-00007 via MAX, not COUNT', async () => {
    const calls = routeQueries(mockQuery, baseRoutes(
      { rows: [{ id: 'wo1', number: 'WO-00008', status: 'issued', request_id: 'r1' }] },
    ));
    const out = await work.issueWorkOrder(BIZ, 'r1', USER, 'owner', { vendor_id: 'v1', not_to_exceed_cents: 50000 });
    expect(out.number).toBe('WO-00008');
    expect(findCall(calls, /MAX\(CAST\(SUBSTRING\(number FROM 4\) AS int\)\)/)).toBeDefined();
    expect(findCall(calls, /COUNT\(\*\) \+ 1/)).toBeUndefined();
    expect(findCall(calls, /pg_advisory_xact_lock/)).toBeDefined();
  });

  test('distinguishes an open work order from a number collision', async () => {
    routeQueries(mockQuery, [
      ...baseRoutes({ rows: [] }),
      [/SELECT id FROM property_work_orders WHERE request_id/, { rows: [{ id: 'wo-old' }] }],
    ]);
    await expect(work.issueWorkOrder(BIZ, 'r1', USER, 'owner', { vendor_id: 'v1', not_to_exceed_cents: 50000 }))
      .rejects.toMatchObject({ status: 409, code: 'work_order_open' });

    routeQueries(mockQuery, [
      ...baseRoutes({ rows: [] }),
      [/SELECT id FROM property_work_orders WHERE request_id/, { rows: [] }],
    ]);
    await expect(work.issueWorkOrder(BIZ, 'r1', USER, 'owner', { vendor_id: 'v1', not_to_exceed_cents: 50000 }))
      .rejects.toMatchObject({ status: 409, code: 'work_order_number_conflict' });
  });
});

describe('G6-R54 archive/restore surface counts and reinstate', () => {
  test('archive-with-force returns the stranded open-request count', async () => {
    routeQueries(mockQuery, [
      [/SELECT \* FROM properties WHERE id/, { rows: [{ id: PROP, status: 'active' }] }],
      [/SELECT COUNT\(\*\)::int n FROM property_maintenance_requests/, { rows: [{ n: 3 }] }],
      [/UPDATE property_staff_assignments SET status='ended'/, { rows: [] }],
      [/UPDATE properties SET status/, { rows: [{ id: PROP, status: 'archived' }] }],
    ]);
    const out = await portfolio.archive(BIZ, PROP, USER, { force: true });
    expect(out.status).toBe('archived');
    expect(out.open_requests).toBe(3);
  });

  test('restore returns the count of assignments ended by the archive', async () => {
    routeQueries(mockQuery, [
      [/SELECT \* FROM properties WHERE id/, { rows: [{ id: PROP, status: 'archived' }] }],
      [/UPDATE properties SET status/, { rows: [{ id: PROP, status: 'active' }] }],
      [/SELECT COUNT\(\*\)::int n FROM property_staff_assignments/, { rows: [{ n: 2 }] }],
    ]);
    const out = await portfolio.restore(BIZ, PROP, USER, 'owner');
    expect(out.status).toBe('active');
    expect(out.ended_assignments).toBe(2);
  });

  test('reinstateAssignments reactivates only archive-ended rows', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT \* FROM properties WHERE id/, { rows: [{ id: PROP, status: 'active' }] }],
      [/UPDATE property_staff_assignments SET status='active'.*end_reason='archived'/s,
        { rows: [{ id: 'a1' }, { id: 'a2' }] }],
    ]);
    const out = await portfolio.reinstateAssignments(BIZ, PROP, USER, 'owner');
    expect(out.reinstated).toBe(2);
    expect(findCall(calls, /UPDATE property_staff_assignments SET status='active'/)).toBeDefined();
  });
});

describe('G6-R56 direct-path duplicate check includes invited rows', () => {
  test('assign refuses when an invited row already exists', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT \* FROM properties WHERE id/, { rows: [{ id: PROP, business_id: BIZ, status: 'active' }] }],
      [/FROM business_members WHERE business_id/, { rows: [{ '?column?': 1 }] }],
      [/FROM property_staff_assignments a WHERE a\.property_id/, { rows: [{ id: 'a0' }] }],
    ]);
    await expect(portfolio.assign(BIZ, PROP, USER, { user_id: USER, role: 'building_staff' }))
      .rejects.toMatchObject({ status: 409, code: 'already_assigned' });
    const q = findCall(calls, /FROM property_staff_assignments a WHERE a\.property_id/);
    expect(q.sql).toContain("IN ('active','invited')");
  });
});

describe('G6-R57 turnover remembers prior occupancy and scopes request ids', () => {
  const steps = [
    { key: 'move_out_inspection', status: 'pending' },
    { key: 'keys_returned', status: 'pending' },
    { key: 'repairs', status: 'pending' },
    { key: 'cleaning', status: 'pending' },
    { key: 'final_walkthrough', status: 'pending' },
  ];
  test('startTurnover stores the pre-turnover occupancy on the inspection step', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT \* FROM properties WHERE id/, { rows: [{ id: PROP, business_id: BIZ }] }],
      [/SELECT id FROM property_portfolio_units WHERE id=/, { rows: [{ id: UNIT }] }],
      [/SELECT occupancy_status FROM property_portfolio_units .* FOR UPDATE/s,
        { rows: [{ occupancy_status: 'owner_hold' }] }],
      [/INSERT INTO property_turnovers/, { rows: [{ id: 'tv1', status: 'open' }] }],
      [/UPDATE property_portfolio_units SET occupancy_status='turnover'/, { rows: [] }],
    ]);
    await upkeep.startTurnover(BIZ, PROP, USER, { unit_id: UNIT });
    const insert = findCall(calls, /INSERT INTO property_turnovers/);
    const stepsJson = JSON.parse(insert.params[5]);
    expect(stepsJson.find((s) => s.key === 'move_out_inspection').prior_occupancy).toBe('owner_hold');
  });

  test('cancel restores the remembered occupancy, not vacant', async () => {
    const withPrior = steps.map((s) => (s.key === 'move_out_inspection'
      ? { ...s, prior_occupancy: 'owner_hold' } : s));
    const calls = routeQueries(mockQuery, [
      [/SELECT \* FROM property_turnovers WHERE id/, { rows: [{
        id: 'tv1', business_id: BIZ, property_id: PROP, unit_id: 'u1', status: 'open', steps: withPrior,
      }] }],
      [/SELECT \* FROM properties WHERE id/, { rows: [{ id: PROP, business_id: BIZ }] }],
      [/UPDATE property_portfolio_units SET occupancy_status=/, { rows: [] }],
      [/UPDATE property_turnovers SET status/, { rows: [{ id: 'tv1', status: 'cancelled' }] }],
    ]);
    await upkeep.closeTurnover(BIZ, 'tv1', USER, 'owner', { status: 'cancelled' });
    const unitUpdate = findCall(calls, /UPDATE property_portfolio_units SET occupancy_status=/);
    expect(unitUpdate.params[1]).toBe('owner_hold');
  });

  test('cancel falls back to vacant for legacy rows without prior occupancy', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT \* FROM property_turnovers WHERE id/, { rows: [{
        id: 'tv1', business_id: BIZ, property_id: PROP, unit_id: 'u1', status: 'open', steps,
      }] }],
      [/SELECT \* FROM properties WHERE id/, { rows: [{ id: PROP, business_id: BIZ }] }],
      [/UPDATE property_portfolio_units SET occupancy_status=/, { rows: [] }],
      [/UPDATE property_turnovers SET status/, { rows: [{ id: 'tv1', status: 'cancelled' }] }],
    ]);
    await upkeep.closeTurnover(BIZ, 'tv1', USER, 'owner', { status: 'cancelled' });
    const unitUpdate = findCall(calls, /UPDATE property_portfolio_units SET occupancy_status=/);
    expect(unitUpdate.params[1]).toBe('vacant');
  });

  test('updateStep refuses request ids from another property', async () => {
    routeQueries(mockQuery, [
      [/SELECT \* FROM property_turnovers WHERE id/, { rows: [{
        id: 'tv1', business_id: BIZ, property_id: PROP, status: 'open', steps,
      }] }],
      [/SELECT \* FROM properties WHERE id/, { rows: [{ id: PROP, business_id: BIZ }] }],
      [/WHERE id = ANY\(\$1::uuid\[\]\) AND business_id=\$2 AND property_id=\$3/, { rows: [] }],
      [/WHERE id = ANY\(\$1::uuid\[\]\) AND business_id=\$2/, { rows: [{ id: REQ_OTHER }] }],
    ]);
    await expect(upkeep.updateStep(BIZ, 'tv1', 'repairs', USER, 'owner',
      { status: 'pending', request_ids: [REQ_OTHER] }))
      .rejects.toMatchObject({ status: 409, code: 'turnover_request_wrong_property' });
  });
});

describe('G6-R58 invoices need an issued work order', () => {
  const vendorRow = [{ id: VENDOR, status: 'approved' }];
  test('refuses an invoice against a completed work order', async () => {
    routeQueries(mockQuery, [
      [/FROM property_vendors WHERE/, { rows: vendorRow }],
      [/FROM property_work_orders o JOIN property_maintenance_requests/, { rows: [{
        id: WOID, vendor_id: VENDOR, status: 'completed', property_id: PROP, unit_id: null,
        not_to_exceed_cents: 10000, billed: 0,
      }] }],
    ]);
    await expect(upkeep.addInvoice(BIZ, USER,
      { vendor_id: VENDOR, work_order_id: WOID, amount_cents: 5000, invoice_number: 'INV-1' }))
      .rejects.toMatchObject({ status: 409, code: 'work_order_not_issued' });
  });

  test('accepts an invoice against an issued work order', async () => {
    routeQueries(mockQuery, [
      [/FROM property_vendors WHERE/, { rows: vendorRow }],
      [/FROM property_work_orders o JOIN property_maintenance_requests/, { rows: [{
        id: WOID, vendor_id: VENDOR, status: 'issued', property_id: PROP, unit_id: null,
        not_to_exceed_cents: 10000, billed: 0,
      }] }],
      [/SUM\(i\.amount_cents\)/, { rows: [{ billed: 0 }] }],
      [/INSERT INTO property_vendor_invoices/, { rows: [{ id: 'inv1', match_status: 'matched' }] }],
    ]);
    const out = await upkeep.addInvoice(BIZ, USER,
      { vendor_id: VENDOR, work_order_id: WOID, amount_cents: 5000, invoice_number: 'INV-1' });
    expect(out.id).toBe('inv1');
  });
});

describe('G6-R35 work-order close captures actual cost only when null', () => {
  test('writes the cost with an IS NULL guard', async () => {
    const calls = routeQueries(mockQuery, [
      [/UPDATE property_work_orders SET status/, { rows: [{ id: 'wo1', request_id: 'r1', number: 'WO-00001' }] }],
      [/SET actual_cost/, { rows: [] }],
    ]);
    await work.closeWorkOrder(BIZ, 'wo1', USER, { status: 'completed', actual_cost_cents: 12345 });
    const q = findCall(calls, /SET actual_cost/);
    expect(q).toBeDefined();
    expect(q.sql).toContain('actual_cost IS NULL');
    expect(q.params).toEqual(['r1', 12345]);
  });

  test('skips the cost write when no cost is supplied', async () => {
    const calls = routeQueries(mockQuery, [
      [/UPDATE property_work_orders SET status/, { rows: [{ id: 'wo1', request_id: 'r1', number: 'WO-00001' }] }],
    ]);
    await work.closeWorkOrder(BIZ, 'wo1', USER, { status: 'completed' });
    expect(findCall(calls, /SET actual_cost/)).toBeUndefined();
  });
});

describe('G6-8 pagination on all four list paths', () => {
  test('profile history honors limit/offset and reports the total', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT \* FROM properties WHERE id/, { rows: [{ id: PROP, business_id: BIZ }] }],
      [/FROM property_portfolio_units WHERE property_id/, { rows: [] }],
      [/FROM property_common_areas WHERE property_id/, { rows: [] }],
      [/FROM property_staff_assignments a LEFT JOIN users/, { rows: [] }],
      [/SELECT COUNT\(\*\)::int n FROM property_maintenance_requests WHERE property_id/, { rows: [{ n: 42 }] }],
      [/FROM property_maintenance_requests WHERE property_id/, { rows: [{ id: 'r1' }, { id: 'r2' }] }],
    ]);
    const out = await portfolio.profile(BIZ, PROP, USER, 'owner', { history_limit: 2, history_offset: 5 });
    expect(out.history_total).toBe(42);
    expect(out.history_limit).toBe(2);
    expect(out.history_offset).toBe(5);
    const hist = findCall(calls, /FROM property_maintenance_requests WHERE property_id/);
    expect(hist.params).toEqual([PROP, 2, 5]);
  });

  test('listBusinessRequests pages with limit/offset', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT r\.\*, u\.first_name/, { rows: [
        { id: 'r1', photo_urls: [] }, { id: 'r2', photo_urls: [] },
      ] }],
      [/SELECT COUNT\(\*\)::int AS total/, { rows: [{
        total: 7, open_count: 2, completed_count: 0, follow_up_count: 0, overdue_sla_count: 0, actual_cost_total: 0,
      }] }],
    ]);
    const res = mockRes();
    const next = jest.fn();
    await maintCtrl.listBusinessRequests(
      { params: { businessId: String(BIZ) }, query: { limit: '2', offset: '5' }, user: { id: USER } },
      res, next,
    );
    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ limit: 2, offset: 5 }));
    const list = findCall(calls, /SELECT r\.\*, u\.first_name/);
    expect(list.params.slice(-2)).toEqual([2, 5]);
  });

  test('listMyRequests pages with limit/offset and a business filter', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT r\.\*, b\.business_name/, { rows: [{ id: 'r1', photo_urls: [] }] }],
      [/SELECT COUNT\(\*\)::int AS total/, { rows: [{ total: 3 }] }],
    ]);
    const res = mockRes();
    const next = jest.fn();
    await maintCtrl.listMyRequests(
      { query: { limit: '2', offset: '5', business_id: String(BIZ) }, user: { id: USER } },
      res, next,
    );
    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ total: 3, limit: 2, offset: 5 }));
    const list = findCall(calls, /SELECT r\.\*, b\.business_name/);
    expect(list.params).toEqual([USER, 2, 5, BIZ]);
  });

  test('listAssignedRequests pages with limit/offset', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT r\.\*, b\.business_name/, { rows: [{ id: 'r1', photo_urls: [] }] }],
      [/SELECT COUNT\(\*\)::int AS total/, { rows: [{ total: 9 }] }],
    ]);
    const res = mockRes();
    const next = jest.fn();
    await maintCtrl.listAssignedRequests(
      { query: { limit: '2', offset: '5' }, user: { id: USER } },
      res, next,
    );
    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ total: 9, limit: 2, offset: 5 }));
    const list = findCall(calls, /SELECT r\.\*, b\.business_name/);
    expect(list.params.slice(-2)).toEqual([2, 5]);
  });
});

describe('G6-R4 convertToJob refuses duplicates', () => {
  test('409 duplicate_request when duplicate_of_id is set', async () => {
    routeQueries(mockQuery, [
      [/FROM property_maintenance_requests r/, { rows: [{
        id: 'r1', business_id: BIZ, duplicate_of_id: 'd1', job_id: null,
        title: 'Leak', description: 'Water', category: 'plumbing', urgency: 'normal',
      }] }],
      // G6-R46 (slice A, D-1827): requireTeamPermission runs before the
      // duplicate check; the caller is a team member holding
      // jobs.change_status, not the business owner.
      [/SELECT user_id FROM businesses/, { rows: [{ user_id: 'other-owner' }] }],
      [/FROM business_members/, { rows: [{ id: 'm1', role: 'manager' }] }],
    ]);
    const next = jest.fn();
    await maintCtrl.convertToJob(
      { params: { id: 'r1' }, user: { id: USER }, body: {} },
      mockRes(), next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 409, code: 'duplicate_request' }));
  });
});

describe('BO-B1 quote update cannot bypass the send gate', () => {
  const quoteRow = (status, total) => ({
    id: 1, business_id: BIZ, status, total_cents: total,
    line_items: [{ description: 'Repair', quantity: 1, unit_price: 100 }],
    tax_rate: 0, standard_terms: '',
  });
  test('forbids status sent via update', async () => {
    routeQueries(mockQuery, [
      [/SELECT \* FROM business_quotes/, { rows: [quoteRow('draft', 10000)] }],
    ]);
    const res = mockRes();
    const next = jest.fn();
    await quotesCtrl.updateQuote(
      { params: { businessId: String(BIZ), quoteId: '1' }, body: { status: 'sent' },
        businessRole: 'manager', permissions: new Set() },
      res, next,
    );
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'quote_send_via_send' }));
  });

  test('refuses a total-raising update to a sent quote as locked content (G5R-B1, D-2154)', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT \* FROM business_quotes/, { rows: [quoteRow('sent', 40000)] }],
      [/FROM business_operating_policies/, { rows: [{ quote_approval_cents: 50000 }] }],
      [/SELECT total_cents, approved_total_cents, approved_by, created_by, currency_code FROM business_quotes/, { rows: [{ total_cents: 40000, approved_total_cents: null, approved_by: null, created_by: null }] }],
    ]);
    const res = mockRes();
    const next = jest.fn();
    await quotesCtrl.updateQuote(
      { params: { businessId: String(BIZ), quoteId: '1' },
        body: { line_items: [{ description: 'Repair', quantity: 1, unit_price: 600 }] },
        businessRole: 'manager', permissions: new Set() },
      res, next,
    );
    // D-2154 supersedes the BO-B1 total-raise re-gate: sent content is
    // locked outright, at any total, so no update is written.
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'quote_content_locked' }));
    expect(findCall(calls, /UPDATE business_quotes/)).toBeUndefined();
  });

  test('unqualified threshold cannot infer that a new or lower total is below approval', async () => {
    routeQueries(mockQuery, [
      [/FROM business_operating_policies/, { rows: [{ quote_approval_cents: 50000 }] }],
      [/SELECT total_cents, approved_total_cents, approved_by, created_by FROM business_quotes/, { rows: [{ total_cents: 40000, approved_total_cents: null, approved_by: null, created_by: null }] }],
    ]);
    await expect(policy.assertQuoteSendAllowed(pool, BIZ, 1, 'manager', new Set(), { totalCents: 60000 }))
      .rejects.toMatchObject({ status: 409, code: 'quote_approval_required' });
    await expect(policy.assertQuoteSendAllowed(pool, BIZ, 1, 'manager', new Set()))
      .rejects.toMatchObject({status:409,code:'quote_approval_required'});
    await expect(policy.assertQuoteSendAllowed(pool, BIZ, 1, 'owner', new Set(), { totalCents: 60000 }))
      .resolves.toBeUndefined();
  });
});

describe('S-C2 every catalog type has a real title', () => {
  test('all 63 slice-E template types resolve to a non-empty English title', () => {
    expect(Object.keys(groups56SliceENotifications)).toHaveLength(63); // +support_conversation_sla_breach (D-2747)
    for (const type of Object.keys(groups56SliceENotifications)) {
      const title = tNotif(type, 'en').title;
      expect(typeof title).toBe('string');
      expect(title.trim().length).toBeGreaterThan(0);
    }
    expect(tNotif('payment_received', 'en').title).toBe('You got paid');
    expect(tNotif('payment_received', 'es').title).toBe('Recibiste un pago');
    expect(tNotif('job_completed', 'en').title).toContain('Leave a Review');
  });

  test('dynamic types keep their caller titles and are not templated', () => {
    for (const type of ['new_message', 'invoice', 'delivery_window_warning',
      'restaurant_loyalty_campaign', 'business_broadcast']) {
      expect(groups56SliceENotifications[type]).toBeUndefined();
    }
  });
});
