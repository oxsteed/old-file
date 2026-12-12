'use strict';
// Group 7 slice 3: B-7 sweeper isolation, B-10 invoice money guards.
const { mockQuery, resetMocks } = require('./setup');
const { routeQueries } = require('./helpers/sqlRouter');
const upkeep = require('../services/propertyManager/upkeepService');

const BIZ = 7;
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROP = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const VENDOR = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const WOID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

beforeEach(() => { resetMocks(); jest.clearAllMocks(); });

describe('B-10 addInvoice guards', () => {
  const approved = [/SELECT id, status FROM property_vendors WHERE/, { rows: [{ id: VENDOR, status: 'approved' }] }];

  test('refuses a pending vendor and inserts nothing', async () => {
    const calls = routeQueries(mockQuery, [
      [/FROM property_vendors WHERE/, { rows: [{ id: VENDOR, status: 'pending' }] }],
    ]);
    await expect(upkeep.addInvoice(BIZ, USER,
      { vendor_id: VENDOR, amount_cents: 5000, invoice_number: 'INV-1' }))
      .rejects.toMatchObject({ status: 409, code: 'vendor_not_approved' });
    expect(calls.some(c => /INSERT INTO property_vendor_invoices/.test(c.sql))).toBe(false);
  });

  test('refuses a zero amount', async () => {
    routeQueries(mockQuery, [approved]);
    await expect(upkeep.addInvoice(BIZ, USER,
      { vendor_id: VENDOR, amount_cents: 0, invoice_number: 'INV-1' }))
      .rejects.toMatchObject({ status: 400, code: 'validation_failed' });
  });

  test('refuses a future invoice date', async () => {
    routeQueries(mockQuery, [approved]);
    const future = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    await expect(upkeep.addInvoice(BIZ, USER,
      { vendor_id: VENDOR, amount_cents: 5000, invoice_number: 'INV-1', invoice_date: future }))
      .rejects.toMatchObject({ status: 400, code: 'validation_failed' });
  });

  test('locks the work order row, then reads billed, so concurrent invoices serialize on NTE', async () => {
    const calls = routeQueries(mockQuery, [
      approved,
      [/FROM property_work_orders o JOIN property_maintenance_requests/, { rows: [{
        id: WOID, vendor_id: VENDOR, status: 'issued', property_id: PROP, unit_id: null,
        not_to_exceed_cents: 10000,
      }] }],
      [/SELECT COALESCE\(SUM\(i\.amount_cents\)/, { rows: [{ billed: 8000 }] }],
      [/INSERT INTO property_vendor_invoices/, (sql, params) => ({ rows: [{ id: 'inv1', match_status: params[8], match_note: params[9] }] })],
    ]);
    const out = await upkeep.addInvoice(BIZ, USER,
      { vendor_id: VENDOR, work_order_id: WOID, amount_cents: 3000, invoice_number: 'INV-2' });
    const woCall = calls.find(c => /FROM property_work_orders o/.test(c.sql));
    expect(woCall.sql).toMatch(/FOR UPDATE/);
    const billedIdx = calls.findIndex(c => /SUM\(i\.amount_cents\)/.test(c.sql));
    expect(billedIdx).toBeGreaterThan(calls.indexOf(woCall));
    expect(out).toMatchObject({ match_status: 'over', match_note: 'over_nte:1000' });
  });

  test('duplicate guard preserved', async () => {
    routeQueries(mockQuery, [
      approved,
      [/INSERT INTO property_vendor_invoices/, { rows: [] }],
    ]);
    await expect(upkeep.addInvoice(BIZ, USER,
      { vendor_id: VENDOR, amount_cents: 5000, invoice_number: 'INV-1' }))
      .rejects.toMatchObject({ status: 409, code: 'duplicate_invoice' });
  });
});

describe('B-7 vendor sweep failure isolation', () => {
  test('one failing schedule is logged and skipped, the next still books and advances', async () => {
    const due = [
      { id: 's1', business_id: 7, next_due_on: '2026-12-01', months: null, interval_days: 30 },
      { id: 's2', business_id: 8, next_due_on: '2026-12-01', months: null, interval_days: 30 },
    ];
    routeQueries(mockQuery, [
      [/FROM property_maintenance_schedules s WHERE s\.kind='vendor'/, { rows: due }],
      // s1's business is gone: ownerOf throws inside the sweep loop.
      [/SELECT id, user_id FROM businesses/, (sql, params) => (params[0] === 7
        ? { rows: [] } : { rows: [{ id: 8, user_id: USER }] })],
      [/SELECT \* FROM property_maintenance_schedules WHERE id/, { rows: [{
        id: 's2', business_id: 8, property_id: PROP, vendor_id: null, unit_id: null,
        active: true, kind: 'vendor', title: 'Clean', next_due_on: '2026-12-01',
      }] }],
      [/SELECT \* FROM properties WHERE id/, { rows: [{ id: PROP, business_id: 8, label: 'Elm' }] }],
      [/FROM property_maintenance_requests WHERE business_id/, { rows: [] }],
      [/INSERT INTO property_maintenance_requests/, { rows: [{ id: 'req1' }] }],
      [/UPDATE property_maintenance_schedules SET next_due_on/, { rows: [], rowCount: 1 }],
    ]);
    const out = await upkeep.sweepDueVendorSchedules();
    expect(out).toMatchObject({ due: 2, booked: 1, advanced: 1, failed: 1 });
  });
});
