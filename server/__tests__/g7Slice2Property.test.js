'use strict';
// Group 7 slice 2 (2026-12-12 audit): F-A1, F-A6, F-A8, B-2, B-3, B-5,
// B-6 export leg, B-8. Mock-pool unit tests, following groups56SliceE.
const { mockQuery, resetMocks } = require('./setup');
const { routeQueries } = require('./helpers/sqlRouter');

jest.mock('../utils/businessOwnership', () => ({
  canAccessBusinessTeam: jest.fn().mockResolvedValue(true),
  canReadBusinessFinance: jest.fn().mockResolvedValue(null),
}));

const portfolio = require('../services/propertyManager/portfolioService');
const access = require('../services/propertyManager/access');
const { canReadBusinessFinance } = require('../utils/businessOwnership');

const BIZ = 7;
const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MANAGER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROP = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const UNIT = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const OLD_VENDOR = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const NEW_VENDOR = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

beforeEach(() => { resetMocks(); jest.clearAllMocks(); canReadBusinessFinance.mockResolvedValue(null); });
const findCall = (calls, pattern) => calls.find((c) => pattern.test(c.sql));
const propRow = (over = {}) => ({ id: PROP, business_id: BIZ, label: 'Elm Court', status: 'active',
  owner_user_id: null, approval_threshold_cents: 50000, monthly_budget_cents: 100000,
  reserve_target_cents: 200000, reserve_balance_cents: 30000, ...over });

describe('F-A1 owner_user_id is owner-only, threshold cannot be nulled', () => {
  test('manager cannot set owner_user_id to themselves (or anyone)', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT \* FROM properties WHERE id/, { rows: [propRow()] }],
      [/SELECT user_id FROM businesses/, { rows: [{ user_id: OWNER }] }],
      [/SELECT 1 FROM users/, { rows: [{ '?column?': 1 }] }],
    ]);
    await expect(portfolio.updateProperty(BIZ, PROP, { owner_user_id: MANAGER }, MANAGER, 'manager'))
      .rejects.toMatchObject({ status: 403, code: 'owner_user_id_owner_only' });
    expect(findCall(calls, /UPDATE properties SET/)).toBeUndefined();
  });
  test('no actor supplied fails closed on owner_user_id change', async () => {
    routeQueries(mockQuery, [
      [/SELECT \* FROM properties WHERE id/, { rows: [propRow()] }],
      [/SELECT 1 FROM users/, { rows: [{ '?column?': 1 }] }],
    ]);
    await expect(portfolio.updateProperty(BIZ, PROP, { owner_user_id: MANAGER }))
      .rejects.toMatchObject({ status: 403, code: 'owner_user_id_owner_only' });
  });
  test('business owner can set owner_user_id; same-value resend is a no-op for managers', async () => {
    routeQueries(mockQuery, [
      [/SELECT \* FROM properties WHERE id/, { rows: [propRow()] }],
      [/SELECT user_id FROM businesses/, { rows: [{ user_id: OWNER }] }],
      [/SELECT 1 FROM users/, { rows: [{ '?column?': 1 }] }],
      [/UPDATE properties SET/, { rows: [propRow({ owner_user_id: MANAGER })] }],
    ]);
    const out = await portfolio.updateProperty(BIZ, PROP, { owner_user_id: MANAGER }, OWNER, 'owner');
    expect(out.owner_user_id).toBe(MANAGER);
    routeQueries(mockQuery, [
      [/SELECT \* FROM properties WHERE id/, { rows: [propRow({ owner_user_id: MANAGER })] }],
      [/SELECT 1 FROM users/, { rows: [{ '?column?': 1 }] }],
      [/UPDATE properties SET/, { rows: [propRow({ owner_user_id: MANAGER, label: 'New' })] }],
    ]);
    await expect(portfolio.updateProperty(BIZ, PROP, { owner_user_id: MANAGER, label: 'New' }, MANAGER, 'manager'))
      .resolves.toMatchObject({ label: 'New' });
  });
  test('null approval_threshold_cents is rejected on update and create', async () => {
    routeQueries(mockQuery, [[/SELECT \* FROM properties WHERE id/, { rows: [propRow()] }]]);
    await expect(portfolio.updateProperty(BIZ, PROP, { approval_threshold_cents: null }, OWNER, 'owner'))
      .rejects.toMatchObject({ status: 400 });
    await expect(portfolio.createProperty(BIZ, OWNER, { label: 'X', approval_threshold_cents: null }, 'owner'))
      .rejects.toMatchObject({ status: 400 });
  });
  test('manager cannot create a property naming an owner; owner can', async () => {
    routeQueries(mockQuery, [
      [/SELECT user_id FROM businesses/, { rows: [{ user_id: OWNER }] }],
      [/SELECT 1 FROM properties WHERE business_id/, { rows: [] }],
    ]);
    await expect(portfolio.createProperty(BIZ, MANAGER, { label: 'X', owner_user_id: MANAGER }, 'manager'))
      .rejects.toMatchObject({ status: 403, code: 'owner_user_id_owner_only' });
    routeQueries(mockQuery, [
      [/SELECT user_id FROM businesses/, { rows: [{ user_id: OWNER }] }],
      [/SELECT 1 FROM properties WHERE business_id/, { rows: [] }],
      [/INSERT INTO properties/, { rows: [propRow({ owner_user_id: MANAGER })] }],
    ]);
    await expect(portfolio.createProperty(BIZ, OWNER, { label: 'X', owner_user_id: MANAGER }, 'owner'))
      .resolves.toMatchObject({ owner_user_id: MANAGER });
  });
});

describe('F-A6 finance fields stripped without finance read', () => {
  test('portfolio rows null budget/reserve for finance-denied callers, keep for finance readers', async () => {
    const row = { id: PROP, label: 'Elm', monthly_budget_cents: 100, reserve_target_cents: 200, reserve_balance_cents: 300,
      units: 1, vacant: 0, open_requests: 0, urgent_requests: 0, pending_approvals: 0, overdue_maintenance: 0, open_incidents: 0 };
    routeQueries(mockQuery, [[/FROM properties p WHERE/, { rows: [{ ...row }] }]]);
    let out = await portfolio.portfolio(BIZ, MANAGER, 'manager');
    expect(out.properties[0]).toMatchObject({ monthly_budget_cents: null, reserve_target_cents: null, reserve_balance_cents: null });
    canReadBusinessFinance.mockResolvedValue({ id: BIZ });
    routeQueries(mockQuery, [[/FROM properties p WHERE/, { rows: [{ ...row }] }]]);
    out = await portfolio.portfolio(BIZ, MANAGER, 'manager');
    expect(out.properties[0].monthly_budget_cents).toBe(100);
  });
  test('profile strips threshold/budget/reserve and owner_user_id for staff', async () => {
    routeQueries(mockQuery, [
      [/SELECT \* FROM properties WHERE id/, { rows: [propRow({ owner_user_id: OWNER })] }],
      [/FROM property_staff_assignments a JOIN business_members/, { rows: [{ role: 'building_staff', unit_id: null }] }],
      [/FROM property_portfolio_units/, { rows: [] }],
      [/FROM property_common_areas/, { rows: [] }],
      [/FROM property_staff_assignments a LEFT JOIN/, { rows: [] }],
      [/SELECT COUNT/, { rows: [{ n: 0 }] }],
      [/FROM property_maintenance_requests/, { rows: [] }],
    ]);
    const out = await portfolio.profile(BIZ, PROP, MANAGER, 'employee');
    expect(out.property).toMatchObject({ approval_threshold_cents: null, monthly_budget_cents: null,
      reserve_target_cents: null, reserve_balance_cents: null, owner_user_id: null });
  });
});

describe('F-A8 unit-contact history scoped in SQL before paging', () => {
  test('history and count queries carry the unit scope', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT \* FROM properties WHERE id/, { rows: [propRow()] }],
      [/FROM property_staff_assignments a JOIN business_members/, { rows: [{ role: 'unit_contact', unit_id: UNIT }] }],
      [/FROM property_portfolio_units/, { rows: [{ id: UNIT, unit_label: '2A' }] }],
      [/FROM property_common_areas/, { rows: [] }],
      [/FROM property_staff_assignments a LEFT JOIN/, { rows: [] }],
      [/SELECT COUNT/, { rows: [{ n: 3 }] }],
      [/FROM property_maintenance_requests/, { rows: [{ id: 'r1', unit_id: UNIT, actual_cost: 5 }] }],
    ]);
    const out = await portfolio.profile(BIZ, PROP, MANAGER, 'employee', { history_limit: 2, history_offset: 0 });
    expect(out.history_total).toBe(3);
    const hist = findCall(calls, /FROM property_maintenance_requests WHERE property_id/);
    expect(hist.sql).toContain('unit_id = ANY');
    expect(hist.sql.indexOf('unit_id = ANY')).toBeLessThan(hist.sql.indexOf('LIMIT'));
    expect(hist.params).toContainEqual([UNIT]);
    const count = findCall(calls, /SELECT COUNT\(\*\)::int n FROM property_maintenance_requests/);
    expect(count.sql).toContain('unit_id = ANY');
    expect(count.params).toContainEqual([UNIT]);
  });
});

describe('B-2 assignment business must match property business', () => {
  test('propertyAccess SQL checks a.business_id', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT \* FROM properties WHERE id/, { rows: [propRow()] }],
      [/FROM property_staff_assignments a JOIN business_members/, { rows: [{ role: 'building_staff', unit_id: null }] }],
    ]);
    await access.propertyAccess(require('../db'), BIZ, PROP, MANAGER, 'employee');
    const q = findCall(calls, /FROM property_staff_assignments a JOIN/);
    expect(q.sql).toContain('a.business_id=');
    expect(q.params).toContain(BIZ);
  });
  test('readScope joins properties on matching business; assignmentExistsSql checks business', async () => {
    const calls = routeQueries(mockQuery, [
      [/FROM property_staff_assignments a JOIN business_members/, { rows: [] }],
    ]);
    await access.readScope(require('../db'), BIZ, MANAGER, 'employee');
    expect(calls[0].sql).toContain('p.business_id=a.business_id');
    expect(access.assignmentExistsSql('p.id', '$5')).toContain('pp.business_id=a.business_id');
  });
});

describe('B-2/B-3/B-5 transfer, reassign, archive, revoke end invited rows and expire invites', () => {
  test('transfer ends invited assignments, expires invites, remaps vendor FKs, copies insurance', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT id, user_id FROM businesses/, { rows: [{ id: BIZ, user_id: OWNER }] }],
      [/SELECT \* FROM properties WHERE id/, { rows: [propRow()] }],
      [/SELECT 1 FROM properties WHERE business_id/, { rows: [] }],
      [/SELECT id, title FROM jobs/, { rows: [] }],
      [/SELECT DISTINCT v\.name/, { rows: [{ id: OLD_VENDOR, business_id: BIZ, name: 'Pipe Co', trade: 'plumbing', contact_name: null,
        phone: null, email: 'p@x.com', license_number: null, status: 'approved', insurance_expires_on: '2030-01-01', notes: null }] }],
      [/SELECT id FROM property_vendors WHERE business_id/, { rows: [] }],
      [/INSERT INTO property_vendors/, { rows: [{ id: NEW_VENDOR }] }],
      [/UPDATE property_staff_assignments SET status='ended'/, { rows: [{ invite_email: 'inv@x.com', user_id: null }] }],
      [/SELECT 1 FROM property_staff_assignments WHERE business_id/, { rows: [] }],
      [/UPDATE business_members SET status='expired'/, { rows: [{ id: 'm1' }] }],
    ]);
    const out = await portfolio.transferProperty(BIZ, PROP, OWNER, { to_business_id: 8 });
    const end = findCall(calls, /UPDATE property_staff_assignments SET status='ended'/);
    expect(end.sql).toContain("IN ('active','invited')");
    expect(findCall(calls, /UPDATE business_members SET status='expired'/)).toBeDefined();
    const insert = findCall(calls, /INSERT INTO property_vendors/);
    expect(insert.sql).toContain('insurance_expires_on');
    expect(insert.params).toContain('2030-01-01');
    for (const table of ['property_maintenance_schedules', 'property_work_orders', 'property_work_quotes', 'property_vendor_invoices']) {
      const remap = calls.find((c) => new RegExp(`UPDATE ${table} SET vendor_id=`).test(c.sql));
      expect(remap).toBeDefined();
      expect(remap.params).toContain(NEW_VENDOR);
      expect(remap.params).toContain(OLD_VENDOR);
    }
    expect(out.vendors_remapped).toBe(1);
  });
  test('archive ends invited rows under a distinct reason and expires their invites', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT \* FROM properties WHERE id/, { rows: [propRow()] }],
      [/SELECT COUNT\(\*\)::int n FROM property_maintenance_requests/, { rows: [{ n: 0 }] }],
      [/UPDATE property_staff_assignments SET status='ended'/, { rows: [{ invite_email: 'inv@x.com', user_id: null }] }],
      [/SELECT 1 FROM property_staff_assignments WHERE business_id/, { rows: [] }],
      [/UPDATE business_members SET status='expired'/, { rows: [{ id: 'm1' }] }],
      [/UPDATE properties SET status='archived'/, { rows: [propRow({ status: 'archived' })] }],
    ]);
    const out = await portfolio.archive(BIZ, PROP, OWNER, {});
    const end = findCall(calls, /UPDATE property_staff_assignments SET status='ended'/);
    expect(end.sql).toContain("IN ('active','invited')");
    expect(end.sql).toContain('archived_invited');
    expect(out.invites_expired).toBe(1);
  });
  test('reassign ends invited managers too', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT \* FROM properties WHERE id/, { rows: [propRow()] }],
      [/SELECT a\.id, a\.user_id, a\.status FROM property_staff_assignments/, { rows: [{ id: 'a9', user_id: null, status: 'invited' }] }],
      [/FROM business_members WHERE business_id/, { rows: [{ '?column?': 1 }] }],
      [/FROM property_staff_assignments a WHERE a\.property_id/, { rows: [] }],
      [/INSERT INTO property_staff_assignments/, { rows: [{ id: 'a10' }] }],
      [/UPDATE property_staff_assignments SET status='ended'/, { rows: [{ id: 'a9', invite_email: 'inv@x.com', user_id: null }] }],
      [/SELECT 1 FROM property_staff_assignments WHERE business_id/, { rows: [] }],
      [/UPDATE business_members SET status='expired'/, { rows: [{ id: 'm1' }] }],
    ]);
    const out = await portfolio.reassign(BIZ, PROP, OWNER, { to_user_id: MANAGER });
    expect(out.ended).toBe(1);
    const prev = findCall(calls, /SELECT a\.id, a\.user_id, a\.status/);
    expect(prev.sql).toContain("IN ('active','invited')");
    expect(findCall(calls, /UPDATE business_members SET status='expired'/)).toBeDefined();
  });
  test('revoke expires the pending invite and matches name-only key holders', async () => {
    const calls = routeQueries(mockQuery, [
      [/SELECT \* FROM properties WHERE id/, { rows: [propRow()] }],
      [/UPDATE property_staff_assignments SET status='ended'/, { rows: [{ id: 'a1', invite_email: 'inv@x.com', user_id: MANAGER, contact_name: 'Sam Super' }] }],
      [/SELECT 1 FROM property_staff_assignments WHERE business_id/, { rows: [] }],
      [/UPDATE business_members SET status='expired'/, { rows: [{ id: 'm1' }] }],
      [/FROM users WHERE id/, { rows: [{ first_name: 'Sam', last_name: 'Super' }] }],
      [/FROM property_keys/, { rows: [{ id: 'k1', label: 'Master', holder_name: 'Sam Super' }] }],
    ]);
    const out = await portfolio.revokeAccess(BIZ, PROP, OWNER, { user_id: MANAGER });
    expect(out.invites_expired).toBe(1);
    expect(out.keys_to_recover).toHaveLength(1);
    const keys = findCall(calls, /FROM property_keys/);
    expect(keys.sql).toContain('holder_name');
    expect(JSON.stringify(keys.params)).toContain('sam super');
  });
});

describe('B-6 export finance gating and B-8 CSV formula injection', () => {
  test('handover strips finance fields by default, includes them for finance readers', async () => {
    routeQueries(mockQuery, [[/SELECT \* FROM properties WHERE id/, { rows: [propRow()] }]]);
    let out = await portfolio.handoverExport(BIZ, PROP);
    expect(out.property.monthly_budget_cents).toBeUndefined();
    expect(out.property.approval_threshold_cents).toBeUndefined();
    routeQueries(mockQuery, [[/SELECT \* FROM properties WHERE id/, { rows: [propRow()] }]]);
    out = await portfolio.handoverExport(BIZ, PROP, { canReadFinance: true });
    expect(out.property.monthly_budget_cents).toBe(100000);
    expect(out.property.approval_threshold_cents).toBe(50000);
  });
  test('CSV cells neutralize leading formula characters', async () => {
    routeQueries(mockQuery, [
      [/FROM property_vendors v WHERE v\.business_id/, { rows: [
        { name: '=cmd|calc', trade: '+trade', status: 'approved', contact_name: '@x', phone: '-1', email: null, license_number: '\t=2', insurance_expires_on: null, work_orders: 0 },
      ] }],
    ]);
    const out = await portfolio.portfolioExport(BIZ, { format: 'csv', section: 'vendors' });
    expect(out.body).toContain("'=cmd|calc");
    expect(out.body).toContain("'+trade");
    expect(out.body).toContain("'@x");
    expect(out.body).toContain("'-1");
    expect(out.body).toContain("'\t=2");
  });
  test('properties CSV neutralizes a formula property label', async () => {
    routeQueries(mockQuery, [
      [/SELECT id FROM properties WHERE business_id/, { rows: [{ id: PROP }] }],
      [/SELECT \* FROM properties WHERE id/, { rows: [propRow({ label: '=SUM(A1:A9)' })] }],
    ]);
    const out = await portfolio.portfolioExport(BIZ, { format: 'csv', section: 'properties' });
    expect(out.body).toContain("'=SUM(A1:A9)");
  });
});
