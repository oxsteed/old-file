'use strict';
// Group 7 slice 1 (2026-12-12 audit): F-A1/F-A2/F-A3/F-A5/F-A7/F-A10,
// B-1 workService leg, B-10 close-WO leg. Mock-pool unit tests.
const { mockQuery, resetMocks } = require('./setup');
const { routeQueries } = require('./helpers/sqlRouter');

jest.mock('../utils/businessOwnership', () => ({
  canAccessBusinessTeam: jest.fn().mockResolvedValue({ id: 7 }),
  canReadBusinessFinance: jest.fn().mockResolvedValue({ id: 7 }),
}));
jest.mock('../services/permissionsService', () => ({
  getEffectivePermissions: jest.fn().mockResolvedValue({ permissions: new Set(['jobs.change_status', 'business.view']) }),
}));
jest.mock('../middleware/scopeGates', () => ({ businessScopeSatisfies: jest.fn().mockReturnValue(false) }));
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn().mockResolvedValue({ success: true }) }));

const work = require('../services/propertyManager/workService');
const ctrl = require('../controllers/maintenanceRequestController');
const { canReadBusinessFinance } = require('../utils/businessOwnership');
const { sendNotification } = require('../services/notificationService');

const BIZ = 7;
const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const STAFF = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROP = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const PROP2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const UNIT = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const UNIT2 = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const REQ = '11111111-1111-4111-8111-111111111111';
const REQ2 = '22222222-2222-4222-8222-222222222222';
const VENDOR = '33333333-3333-4333-8333-333333333333';
const QUOTE = '44444444-4444-4444-8444-444444444444';
const WO = '55555555-5555-4555-8555-555555555555';

beforeEach(() => {
  resetMocks(); jest.clearAllMocks();
  canReadBusinessFinance.mockResolvedValue({ id: BIZ });
  sendNotification.mockResolvedValue({ success: true });
});

const reqRow = (over = {}) => ({
  id: REQ, business_id: BIZ, property_id: PROP, unit_id: UNIT, status: 'reported',
  title: 'Leaky sink repair', urgency: 'normal', issue_category: 'plumbing', duplicate_of_id: null,
  approval_status: null, approval_amount_cents: null, estimated_cost: 100,
  property_label: 'Maple', unit_label: '1A', ...over,
});
const propRow = (over = {}) => ({ id: PROP, business_id: BIZ, label: 'Maple', owner_user_id: null, approval_threshold_cents: 0, status: 'active', ...over });
// requestAccess for admin role: single SELECT on requests.
const adminReq = (over) => [/SELECT \* FROM property_maintenance_requests WHERE id::text/, { rows: [reqRow(over)] }];

describe('F-A1 issueWorkOrder approval gate', () => {
  test('no-property request refuses issue instead of skipping the gate', async () => {
    routeQueries(mockQuery, [adminReq({ property_id: null }),
      [/FROM property_vendors/, { rows: [{ id: VENDOR, status: 'approved', name: 'Pipe' }] }]]);
    await expect(work.issueWorkOrder(BIZ, REQ, OWNER, 'owner', { vendor_id: VENDOR, not_to_exceed_cents: 5000 }))
      .rejects.toMatchObject({ status: 409, code: 'request_needs_property' });
  });
  test('owner issue cannot overwrite a declined approval', async () => {
    routeQueries(mockQuery, [adminReq({ approval_status: 'declined' }),
      [/FROM property_vendors/, { rows: [{ id: VENDOR, status: 'approved', name: 'Pipe' }] }],
      [/SELECT \* FROM properties WHERE/, { rows: [propRow()] }],
      [/SELECT id, user_id FROM businesses/, { rows: [{ id: BIZ, user_id: OWNER }] }]]);
    await expect(work.issueWorkOrder(BIZ, REQ, OWNER, 'owner', { vendor_id: VENDOR, not_to_exceed_cents: 5000 }))
      .rejects.toMatchObject({ status: 409, code: 'owner_approval_declined' });
  });
  test('F-A7 duplicate-linked request refuses work order issue', async () => {
    routeQueries(mockQuery, [adminReq({ duplicate_of_id: REQ2 }),
      [/FROM property_vendors/, { rows: [{ id: VENDOR, status: 'approved', name: 'Pipe' }] }],
      [/SELECT \* FROM properties WHERE/, { rows: [propRow()] }]]);
    await expect(work.issueWorkOrder(BIZ, REQ, OWNER, 'owner', { vendor_id: VENDOR, not_to_exceed_cents: 5000 }))
      .rejects.toMatchObject({ status: 409, code: 'duplicate_request' });
  });
});

describe('F-A5 selectQuote state guards', () => {
  const quoteRow = (over = {}) => ({ id: QUOTE, business_id: BIZ, request_id: REQ, vendor_id: VENDOR, amount_cents: 5000, status: 'pending', ...over });
  test('rejected quote cannot be re-selected', async () => {
    routeQueries(mockQuery, [
      [/FROM property_work_quotes WHERE id::text/, { rows: [quoteRow({ status: 'rejected' })] }],
      [/FROM property_maintenance_requests WHERE id=\$1/, { rows: [reqRow()] }],
    ]);
    await expect(work.selectQuote(BIZ, QUOTE, OWNER)).rejects.toMatchObject({ status: 409, code: 'quote_rejected' });
  });
  test('quote on a closed request cannot be selected', async () => {
    routeQueries(mockQuery, [
      [/FROM property_work_quotes WHERE id::text/, { rows: [quoteRow()] }],
      [/FROM property_maintenance_requests WHERE id=\$1/, { rows: [reqRow({ status: 'completed' })] }],
    ]);
    await expect(work.selectQuote(BIZ, QUOTE, OWNER)).rejects.toMatchObject({ status: 409, code: 'request_closed' });
  });
  test('quote on a duplicate-linked request cannot be selected', async () => {
    routeQueries(mockQuery, [
      [/FROM property_work_quotes WHERE id::text/, { rows: [quoteRow()] }],
      [/FROM property_maintenance_requests WHERE id=\$1/, { rows: [reqRow({ duplicate_of_id: REQ2 })] }],
    ]);
    await expect(work.selectQuote(BIZ, QUOTE, OWNER)).rejects.toMatchObject({ status: 409, code: 'duplicate_request' });
  });
  test('selecting after a work order was issued refuses', async () => {
    routeQueries(mockQuery, [
      [/FROM property_work_quotes WHERE id::text/, { rows: [quoteRow()] }],
      [/FROM property_maintenance_requests WHERE id=\$1/, { rows: [reqRow()] }],
      [/FROM property_work_orders WHERE request_id/, { rows: [{ id: WO, status: 'issued' }] }],
    ]);
    await expect(work.selectQuote(BIZ, QUOTE, OWNER)).rejects.toMatchObject({ status: 409, code: 'work_order_open' });
  });
});

describe('F-A7 duplicate linking scope', () => {
  const target = (over = {}) => ({ id: REQ2, business_id: BIZ, property_id: PROP, unit_id: UNIT, status: 'reported', duplicate_of_id: null, ...over });
  test('closed primary refuses', async () => {
    routeQueries(mockQuery, [adminReq({}), [/WHERE id=\$1 AND business_id=\$2/, { rows: [target({ status: 'completed' })] }]]);
    await expect(work.linkDuplicate(BIZ, REQ, OWNER, 'owner', { duplicate_of_id: REQ2 }))
      .rejects.toMatchObject({ status: 409, code: 'duplicate_target_closed' });
  });
  test('other-property primary refuses', async () => {
    routeQueries(mockQuery, [adminReq({}), [/WHERE id=\$1 AND business_id=\$2/, { rows: [target({ property_id: PROP2 })] }]]);
    await expect(work.linkDuplicate(BIZ, REQ, OWNER, 'owner', { duplicate_of_id: REQ2 }))
      .rejects.toMatchObject({ status: 409, code: 'duplicate_target_mismatch' });
  });
  test('other-unit primary refuses', async () => {
    routeQueries(mockQuery, [adminReq({}), [/WHERE id=\$1 AND business_id=\$2/, { rows: [target({ unit_id: UNIT2 })] }]]);
    await expect(work.linkDuplicate(BIZ, REQ, OWNER, 'owner', { duplicate_of_id: REQ2 }))
      .rejects.toMatchObject({ status: 409, code: 'duplicate_target_mismatch' });
  });
  test('closed source refuses linking', async () => {
    routeQueries(mockQuery, [adminReq({ status: 'cancelled' }), [/WHERE id=\$1 AND business_id=\$2/, { rows: [target()] }]]);
    await expect(work.linkDuplicate(BIZ, REQ, OWNER, 'owner', { duplicate_of_id: REQ2 }))
      .rejects.toMatchObject({ status: 409, code: 'request_closed' });
  });
  test('candidates for a unit contact are unit-scoped in SQL', async () => {
    // requestAccess non-admin: request, property, assignments (unit_contact)
    const calls = routeQueries(mockQuery, [
      [/SELECT \* FROM property_maintenance_requests WHERE id::text/, { rows: [reqRow()] }],
      [/SELECT \* FROM properties WHERE/, { rows: [propRow()] }],
      [/FROM property_staff_assignments a JOIN business_members/, { rows: [{ role: 'unit_contact', unit_id: UNIT }] }],
      [/FROM property_maintenance_requests\s+WHERE business_id/, { rows: [] }],
    ]);
    await work.duplicates(BIZ, REQ, STAFF, 'employee');
    const q = calls.find(c => /duplicate_of_id IS NULL/.test(c.sql));
    expect(q.sql).toMatch(/unit_id\s*=\s*ANY/);
  });
});

describe('F-A10 staff-recorded entry consent', () => {
  const entryRoutes = (roles) => [
    [/SELECT \* FROM property_maintenance_requests WHERE id::text/, { rows: [reqRow()] }],
    [/SELECT \* FROM properties WHERE/, { rows: [propRow()] }],
    [/FROM property_staff_assignments a JOIN business_members/, { rows: roles }],
    [/SELECT selected_end, instructions_expire_at FROM property_entry_records/, { rows: [] }],
    [/INSERT INTO property_entry_records/, { rows: [{ id: 'e1', consent: 'granted', offered_windows: [] }] }],
    [/SELECT consent, selected_end FROM property_entry_records/, { rows: [{ consent: 'granted', selected_end: null }] }],
  ];
  test('building staff cannot record occupant consent', async () => {
    routeQueries(mockQuery, entryRoutes([{ role: 'building_staff', unit_id: null }]));
    await expect(work.saveEntry(BIZ, REQ, STAFF, 'employee', { consent: 'granted', consent_method: 'phone', consent_given_by: 'Tenant' }))
      .rejects.toMatchObject({ status: 403, code: 'consent_manager_only' });
  });
  test('unit contact cannot record occupant consent', async () => {
    routeQueries(mockQuery, entryRoutes([{ role: 'unit_contact', unit_id: UNIT }]));
    await expect(work.saveEntry(BIZ, REQ, STAFF, 'employee', { consent: 'granted', consent_method: 'phone' }))
      .rejects.toMatchObject({ status: 403, code: 'consent_manager_only' });
  });
  test('assigned manager can record consent; staff can still save windows without consent', async () => {
    routeQueries(mockQuery, entryRoutes([{ role: 'manager', unit_id: null }]));
    const out = await work.saveEntry(BIZ, REQ, STAFF, 'employee', { consent: 'granted', consent_method: 'phone' });
    expect(out.consent).toBe('granted');
    routeQueries(mockQuery, entryRoutes([{ role: 'building_staff', unit_id: null }]));
    await expect(work.saveEntry(BIZ, REQ, STAFF, 'employee', { offered_windows: [] })).resolves.toBeDefined();
  });
});

describe('B-1 emergency routing', () => {
  const routeRoutes = () => routeQueries(mockQuery, [
    [/SELECT id, user_id FROM businesses/, { rows: [{ id: BIZ, user_id: OWNER }] }],
    [/SELECT DISTINCT a\.user_id FROM property_staff_assignments/, { rows: [{ user_id: STAFF }] }],
    [/FROM property_operation_settings/, { rows: [] }],
    [/FROM property_staff_assignments a JOIN users/, { rows: [] }],
  ]);
  test('auto-route pages the owner as well as assigned staff', async () => {
    routeRoutes();
    const out = await work.autoRouteEmergency(BIZ, reqRow({ urgency: 'emergency' }));
    expect(out.notified).toBe(2);
    const recipients = sendNotification.mock.calls.map(c => String(c[0].userId));
    expect(recipients).toContain(OWNER);
    expect(recipients).toContain(STAFF);
  });
  test('manual re-route uses a distinct idempotency key from the auto-route', async () => {
    routeQueries(mockQuery, [
      [/SELECT \* FROM property_maintenance_requests WHERE id::text/, { rows: [reqRow({ urgency: 'emergency' })] }],
      [/SELECT id, user_id FROM businesses/, { rows: [{ id: BIZ, user_id: OWNER }] }],
      [/SELECT DISTINCT a\.user_id FROM property_staff_assignments/, { rows: [{ user_id: STAFF }] }],
      [/FROM property_operation_settings/, { rows: [] }],
      [/FROM property_staff_assignments a JOIN users/, { rows: [] }],
    ]);
    await work.routeEmergency(BIZ, REQ, STAFF, 'owner');
    const keys = sendNotification.mock.calls.map(c => c[0].idempotencyKey);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.every(k => k.includes(':manual:'))).toBe(true);
  });
});

describe('B-10 closeWorkOrder actual cost', () => {
  test('actual cost on a cancelled close refuses', async () => {
    routeQueries(mockQuery, [
      [/FROM property_work_orders WHERE id::text/, { rows: [{ id: WO, business_id: BIZ, request_id: REQ, status: 'issued', number: 'WO-00001' }] }],
      [/UPDATE property_work_orders SET/, { rows: [{ id: WO, request_id: REQ, status: 'cancelled', number: 'WO-00001' }] }],
    ]);
    await expect(work.closeWorkOrder(BIZ, WO, OWNER, { status: 'cancelled', actual_cost_cents: 5000 }))
      .rejects.toMatchObject({ status: 409, code: 'actual_cost_completed_only' });
  });
  test('actual cost requires finance read', async () => {
    canReadBusinessFinance.mockResolvedValue(null);
    routeQueries(mockQuery, [
      [/FROM property_work_orders WHERE id::text/, { rows: [{ id: WO, business_id: BIZ, request_id: REQ, status: 'issued', number: 'WO-00001' }] }],
    ]);
    await expect(work.closeWorkOrder(BIZ, WO, STAFF, { status: 'completed', actual_cost_cents: 5000 }))
      .rejects.toMatchObject({ status: 403, code: 'business_finance_read_required' });
  });
  test('completed close writes WO, actual cost and event in one transaction', async () => {
    const calls = routeQueries(mockQuery, [
      [/FROM property_work_orders WHERE id::text/, { rows: [{ id: WO, business_id: BIZ, request_id: REQ, status: 'issued', number: 'WO-00001' }] }],
      [/UPDATE property_work_orders SET/, { rows: [{ id: WO, request_id: REQ, status: 'completed', number: 'WO-00001' }] }],
    ]);
    const out = await work.closeWorkOrder(BIZ, WO, OWNER, { status: 'completed', actual_cost_cents: 5000 });
    expect(out.status).toBe('completed');
    // All three writes ride the withTransaction client (BEGIN/COMMIT are
    // issued on the checked-out client, not recorded by routeQueries).
    expect(calls.some(c => /FOR UPDATE/.test(c.sql))).toBe(true);
    expect(calls.some(c => /UPDATE property_work_orders SET/.test(c.sql))).toBe(true);
    expect(calls.some(c => /UPDATE property_maintenance_requests SET actual_cost/.test(c.sql))).toBe(true);
    expect(calls.some(c => /INSERT INTO property_maintenance_request_events/.test(c.sql))).toBe(true);
  });
});

describe('F-A4 external owner notification links', () => {
  test('approval request notifies the owner at /my-properties', async () => {
    routeQueries(mockQuery, [
      adminReq({}),
      [/SELECT \* FROM properties WHERE/, { rows: [propRow({ owner_user_id: OWNER, approval_threshold_cents: 100 })] }],
    ]);
    const out = await work.requestApproval(BIZ, REQ, STAFF, 'manager', { amount_cents: 5000 });
    expect(out.approval_status).toBe('pending');
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({ userId: OWNER, action_url: '/my-properties' }));
  });
  test('incident share notifies the owner at /my-properties', async () => {
    routeQueries(mockQuery, [
      [/FROM property_incidents WHERE id::text/, { rows: [{ id: WO, business_id: BIZ, property_id: PROP, title: 'Flood', owner_summary: 'Summary' }] }],
      [/SELECT \* FROM properties WHERE/, { rows: [propRow({ owner_user_id: OWNER })] }],
      [/UPDATE property_incidents SET owner_shared_at/, { rows: [{ id: WO, owner_shared_at: new Date() }] }],
    ]);
    await work.shareWithOwner(BIZ, WO, STAFF, 'manager');
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({ userId: OWNER, action_url: '/my-properties' }));
  });
});

// ---- legacy controller (F-A1 convert leg, F-A2, F-A3) ----
function mockRes() { return { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() }; }
async function callCtrl(fn, req) {
  const res = mockRes(); const next = jest.fn();
  await fn({ query: {}, body: {}, params: {}, ...req }, res, next);
  return { res, err: next.mock.calls[0]?.[0] || null };
}
// legacyScope queries: business owner, member role, assignments.
const scopeRoutes = ({ owner = OWNER, role = 'employee', assignments = [] } = {}) => [
  [/SELECT user_id FROM businesses WHERE id=\$1/, { rows: [{ user_id: owner }] }],
  [/SELECT id, role FROM business_members/, { rows: [{ id: 1, role }] }],
  [/SELECT role FROM business_members/, { rows: [{ role }] }],
  [/FROM property_staff_assignments a JOIN business_members/, { rows: assignments }],
];
const fullReq = (over = {}) => ({
  ...reqRow(), business_owner_id: OWNER, business_name: 'Biz', requester_id: '99999999-9999-4999-8999-999999999999',
  assigned_helper_id: null, description: 'The sink leaks badly under the cabinet and floods the floor.',
  access_notes: 'Gate code 1234, key under mat', permission_to_enter: true, preferred_times: 'mornings',
  photo_urls: [], job_id: null, address_city: 'Columbus', address_country: 'US', scheduled_start_at: null, ...over,
});

describe('F-A2 legacy assignment scoping', () => {
  test('listBusinessRequests scopes rows and stats to assignments for non-admins', async () => {
    const calls = routeQueries(mockQuery, [
      ...scopeRoutes({ assignments: [{ property_id: PROP, role: 'building_staff', unit_id: null }] }),
      [/FROM property_maintenance_requests r/, { rows: [] }],
      [/COUNT\(\*\)::int AS total/, { rows: [{ total: 0, actual_cost_total: 0 }] }],
      [/SELECT id, approval_threshold_cents/, { rows: [] }],
      [/SELECT user_id FROM businesses/, { rows: [{ user_id: OWNER }] }],
    ]);
    const { err } = await callCtrl(ctrl.listBusinessRequests, { user: { id: STAFF }, params: { businessId: String(BIZ) } });
    expect(err).toBeNull();
    const list = calls.find(c => /FROM property_maintenance_requests r/.test(c.sql));
    const stats = calls.find(c => /COUNT\(\*\)::int AS total/.test(c.sql));
    expect(list.sql).toMatch(/property_staff_assignments/);
    expect(stats.sql).toMatch(/property_staff_assignments/);
  });
  test('listProperties scopes to assigned properties for non-admins', async () => {
    const calls = routeQueries(mockQuery, [
      ...scopeRoutes({ assignments: [{ property_id: PROP, role: 'building_staff', unit_id: null }] }),
      [/FROM properties WHERE business_id/, { rows: [] }],
    ]);
    const { err } = await callCtrl(ctrl.listProperties, { user: { id: STAFF }, params: { businessId: String(BIZ) } });
    expect(err).toBeNull();
    const q = calls.find(c => /FROM properties WHERE business_id/.test(c.sql));
    expect(q.sql).toMatch(/property_staff_assignments/);
  });
  test('getRequest 404s for an unassigned employee', async () => {
    routeQueries(mockQuery, [
      [/FROM property_maintenance_requests r\s+JOIN businesses/, { rows: [fullReq()] }],
      ...scopeRoutes({}),
    ]);
    const { err } = await callCtrl(ctrl.getRequest, { user: { id: STAFF }, params: { id: REQ } });
    expect(err).toMatchObject({ statusCode: 404, code: 'not_found' });
  });
  test('updateRequest 404s for an unassigned employee', async () => {
    routeQueries(mockQuery, [
      [/FROM property_maintenance_requests r\s+JOIN businesses b ON b\.id = r\.business_id\s+WHERE r\.id = \$1\s+FOR UPDATE/, { rows: [fullReq()] }],
      ...scopeRoutes({}),
    ]);
    const { err } = await callCtrl(ctrl.updateRequest, { user: { id: STAFF }, params: { id: REQ }, body: { status: 'accepted' } });
    expect(err).toMatchObject({ statusCode: 404, code: 'not_found' });
  });
  test('convertToJob 404s for an unassigned employee', async () => {
    routeQueries(mockQuery, [
      [/FROM property_maintenance_requests r\s+JOIN businesses b ON b\.id = r\.business_id\s+WHERE r\.id = \$1\s+FOR UPDATE/, { rows: [fullReq()] }],
      ...scopeRoutes({}),
    ]);
    const { err } = await callCtrl(ctrl.convertToJob, { user: { id: STAFF }, params: { id: REQ } });
    expect(err).toMatchObject({ statusCode: 404, code: 'not_found' });
  });
});

describe('F-A1/F-A3 convertToJob guards', () => {
  const convertRoutes = (over) => routeQueries(mockQuery, [
    [/FROM property_maintenance_requests r\s+JOIN businesses b ON b\.id = r\.business_id\s+WHERE r\.id = \$1\s+FOR UPDATE/, { rows: [fullReq(over)] }],
    ...scopeRoutes({}),
    [/SELECT \* FROM properties WHERE id = \$1/, { rows: [propRow({ address_city: 'Columbus', address_country: 'US' })] }],
    [/INSERT INTO jobs/, { rows: [{ id: 'job1', client_id: OWNER, title: 'Leak' }] }],
    [/UPDATE property_maintenance_requests\s+SET job_id/, { rows: [fullReq({ job_id: 'job1', status: 'scheduled' })] }],
  ]);
  test('no-property request refuses convert', async () => {
    convertRoutes({ property_id: null });
    const { err } = await callCtrl(ctrl.convertToJob, { user: { id: OWNER }, params: { id: REQ } });
    expect(err).toMatchObject({ statusCode: 409, code: 'request_needs_property' });
  });
  test('closed request refuses convert', async () => {
    convertRoutes({ status: 'completed' });
    const { err } = await callCtrl(ctrl.convertToJob, { user: { id: OWNER }, params: { id: REQ } });
    expect(err).toMatchObject({ statusCode: 409, code: 'request_closed' });
  });
  test('missing estimate refuses convert', async () => {
    convertRoutes({ estimated_cost: null });
    const { err } = await callCtrl(ctrl.convertToJob, { user: { id: OWNER }, params: { id: REQ } });
    expect(err).toMatchObject({ statusCode: 409, code: 'estimate_required' });
  });
  test('public job description carries no access notes or entry permission', async () => {
    const calls = convertRoutes({});
    const { err, res } = await callCtrl(ctrl.convertToJob, { user: { id: OWNER }, params: { id: REQ } });
    expect(err).toBeNull();
    expect(res.status).toHaveBeenCalledWith(201);
    const insert = calls.find(c => /INSERT INTO jobs/.test(c.sql));
    const description = insert.params[2];
    expect(description).not.toContain('Gate code');
    expect(description).not.toMatch(/permission to enter/i);
  });
});
