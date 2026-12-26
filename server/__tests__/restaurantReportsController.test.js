'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const { errorHandler } = require('../middleware/errorHandler');

const reports = require('../controllers/restaurantReportsController');
const permissionsService = require('../services/permissionsService');

const USER_ID = '00000000-0000-4000-8000-000000000123';
const RESTAURANT_ID = 9;

function access(role = 'owner') {
  return { id: RESTAURANT_ID, business_id: 42, effective_role: role };
}

function app() {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => {
    req.user = { id: USER_ID, email: 'owner@example.com' };
    next();
  });
  server.get('/api/restaurants/:restaurantId/reports/sales', reports.salesSummary);
  server.get('/api/restaurants/:restaurantId/reports/sales/export.csv', reports.salesExportCsv);
  server.get('/api/restaurants/:restaurantId/reports/sales/journal.csv', reports.salesJournalExportCsv);
  server.get('/api/restaurants/:restaurantId/reports/sales/accounting/:provider.csv', reports.salesAccountingExportCsv);
  server.get('/api/restaurants/:restaurantId/reports/sales/bi.ndjson', reports.salesBiExportNdjson);
  server.get('/api/restaurants/:restaurantId/reports/sales/locations', reports.salesLocationComparison);
  server.get('/api/restaurants/:restaurantId/reports/sales/locations.csv', reports.salesLocationComparisonCsv);
  server.get('/api/restaurants/:restaurantId/reports/sales/locations.xlsx', reports.salesLocationComparisonXlsx);
  server.get('/api/restaurants/:restaurantId/reports/sales/close', reports.salesClose);
  server.get('/api/restaurants/:restaurantId/reports/sales/close.csv', reports.salesCloseCsv);
  server.get('/api/restaurants/:restaurantId/reports/inventory', reports.inventorySummary);
  server.get('/api/restaurants/:restaurantId/reports/operations', reports.operationsSummary);
  server.use(errorHandler);
  return server;
}

// S-08: report gates resolve through permissionsService; clear its cache
// per test so each scripted chain includes the resolver's catalog rows.
beforeEach(() => { resetMocks(); permissionsService.invalidateCache(); });

describe('franchise reports backend', () => {
  test('non-managers cannot view reports', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [access('employee')] });
    const res = await request(app()).get(`/api/restaurants/${RESTAURANT_ID}/reports/sales`);
    expect(res.status).toBe(403);
  });

  // F-07: salesSummary runs bounds + totals + daily + fulfillment +
  // source + payment-method queries (in that order) over an
  // order-financials CTE; revenue is net collected per currency.
  function mockSalesQueries() {
    const money = {
      orders: '12', paid_orders: '10', revenue_cents: '4800',
      gross_cents: '5000', discount_cents: '200', tax_cents: '300',
      tips_cents: '150', service_fee_cents: '0', delivery_fee_cents: '0',
      collected_cents: '4800', refunds_cents: '0',
    };
    mockQuery
      .mockResolvedValueOnce({ rows: [access('manager')] })
      .mockResolvedValueOnce({ rows: [{ code: 'analytics.view_financial', allow: true }] })
      .mockResolvedValueOnce({ rows: [{ from_instant: '2026-10-01T00:00:00.000Z', to_instant: '2026-10-04T00:00:00.000Z' }] })
      .mockResolvedValueOnce({ rows: [{ currency: 'USD', ...money, cancelled: '1', refunded: '0' }] })
      .mockResolvedValueOnce({ rows: [{ currency: 'USD', day: '2026-10-01', ...money }] })
      .mockResolvedValueOnce({ rows: [{ currency: 'USD', fulfillment_type: 'pickup', orders: '12', paid_orders: '10', revenue_cents: '4800' }] })
      .mockResolvedValueOnce({ rows: [{ currency: 'USD', order_source: 'mobile', orders: '12', paid_orders: '10', revenue_cents: '4800' }] })
      .mockResolvedValueOnce({ rows: [{ currency: 'USD', payment_type: 'cash', payments: '10', amount_cents: '4800' }] });
  }

  test('salesSummary returns daily rows, totals, and breakdowns', async () => {
    mockSalesQueries();
    const res = await request(app()).get(`/api/restaurants/${RESTAURANT_ID}/reports/sales?from=2026-10-01&to=2026-10-03`);
    expect(res.status).toBe(200);
    expect(res.body.totals.orders).toBe(12);
    expect(res.body.totals.revenue_cents).toBe(4800);
    // Avg ticket divides net collected by PAID orders (10), not all orders.
    expect(res.body.totals.avg_ticket_cents).toBe(480);
    expect(res.body.totals.net_sales_cents).toBe(4800); // 5000 gross - 200 discounts
    expect(res.body.totals.tax_cents).toBe(300);
    expect(res.body.daily).toHaveLength(1);
    expect(res.body.by_fulfillment[0].fulfillment_type).toBe('pickup');
    expect(res.body.currency).toBe('USD');
    expect(res.body.currencies).toHaveLength(1);
    expect(res.body.payment_methods[0]).toEqual({ payment_type: 'cash', payments: 10, amount_cents: 4800 });
  });

  test('salesExportCsv streams the same facts as CSV', async () => {
    mockSalesQueries();
    const res = await request(app()).get(`/api/restaurants/${RESTAURANT_ID}/reports/sales/export.csv?from=2026-10-01&to=2026-10-03`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('sales-report-2026-10-01-to-2026-10-03.csv');
    const lines = res.text.trim().split('\n');
    expect(lines[0]).toContain('net_collected_cents');
    expect(lines).toContain('2026-10-01,USD,12,10,5000,200,4800,300,150,0,0,0,4800,480');
    expect(lines).toContain('TOTAL,USD,12,10,5000,200,4800,300,150,0,0,0,4800,480');
  });

  test('salesJournalExportCsv emits order and tender rows without combining currencies', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [access('manager')] })
      .mockResolvedValueOnce({ rows: [{ code: 'analytics.view_financial', allow: true }] })
      .mockResolvedValueOnce({ rows: [{
        business_date: '2026-10-01', order_id: 91, location_id: 7, location_name: 'Main, Store',
        currency: 'USD', order_source: 'counter', fulfillment_type: 'dine_in', order_status: 'completed',
        payment_status: 'paid', subtotal_cents: 1200, discount_cents: 0, tax_cents: 96,
        service_fee_cents: 0, delivery_fee_cents: 0, tip_cents: 100, order_total_cents: 1396,
        payment_id: 301, payment_type: 'cash', payment_status_detail: 'recorded', payment_amount_cents: 1396,
        payment_reference: 'drawer,1', payment_created_at: '2026-10-01T18:00:00.000Z',
      }] });
    const res = await request(app()).get(`/api/restaurants/${RESTAURANT_ID}/reports/sales/journal.csv?from=2026-10-01&to=2026-10-01`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('sales-journal-2026-10-01-to-2026-10-01.csv');
    expect(res.text).toContain('business_date,order_id,location_id');
    expect(res.text).toContain('2026-10-01,91,7,"Main, Store",USD,counter');
    expect(res.text).toContain('"drawer,1"');
  });

  test('salesAccountingExportCsv emits an import-ready QuickBooks journal contract', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [access('manager')] })
      .mockResolvedValueOnce({ rows: [{ code: 'analytics.view_financial', allow: true }] })
      .mockResolvedValueOnce({ rows: [{
        business_date: '2026-10-01', order_id: 91, location_id: 7, location_name: 'Main Store',
        currency: 'USD', subtotal_cents: 1200, discount_cents: 100, tax_cents: 88,
        service_fee_cents: 20, delivery_fee_cents: 0, tip_cents: 100,
        payment_type: 'cash', payment_amount_cents: 1308,
      }] });
    const res = await request(app()).get(`/api/restaurants/${RESTAURANT_ID}/reports/sales/accounting/quickbooks.csv?from=2026-10-01&to=2026-10-01`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('sales-quickbooks-2026-10-01-to-2026-10-01.csv');
    expect(res.text).toContain('Date,Transaction Type,Document Number,Account,Description,Debit,Credit,Currency,Location');
    expect(res.text).toContain('2026-10-01,Journal Entry,OX-91,4000,Restaurant sales 91,0.00,11.00,USD,Main Store');
    expect(res.text).toContain('2026-10-01,Journal Entry,OX-91,1000,Tender cash 91,13.08,0.00,USD,Main Store');
  });

  test('accounting export rejects unsupported providers before querying orders', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [access('manager')] })
      .mockResolvedValueOnce({ rows: [{ code: 'analytics.view_financial', allow: true }] });
    const res = await request(app()).get(`/api/restaurants/${RESTAURANT_ID}/reports/sales/accounting/sage.csv`);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('unsupported_accounting_export');
    expect(mockQuery).toHaveBeenCalledTimes(3);
  });

  test('accounting lines keep one revenue leg when an order has split tenders', () => {
    const { accountingLines } = reports._accountingTest;
    const lines = accountingLines([
      { business_date: '2026-10-01', order_id: 92, location_name: 'Main', currency: 'USD', subtotal_cents: 1000, discount_cents: 0, tax_cents: 80, order_total_cents: 1080, payment_id: 1, payment_type: 'cash', payment_amount_cents: 500 },
      { business_date: '2026-10-01', order_id: 92, location_name: 'Main', currency: 'USD', subtotal_cents: 1000, discount_cents: 0, tax_cents: 80, order_total_cents: 1080, payment_id: 2, payment_type: 'card', payment_amount_cents: 580 },
    ]);
    expect(lines.filter((line) => line.account === '4000')).toHaveLength(1);
    expect(lines.filter((line) => line.account === '1000')).toHaveLength(2);
    expect(lines.filter((line) => line.account === '1000').map((line) => line.debit)).toEqual(['5.00', '5.80']);
  });

  test('salesBiExportNdjson emits a versioned, identity-minimized row contract', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [access('manager')] })
      .mockResolvedValueOnce({ rows: [{ code: 'analytics.view_financial', allow: true }] })
      .mockResolvedValueOnce({ rows: [{
        business_date: '2026-10-01', order_id: '93', location_id: '7', location_name: 'Main Store',
        currency: 'USD', order_source: 'counter', fulfillment_type: 'dine_in', order_status: 'completed',
        payment_status: 'paid', subtotal_cents: '1200', discount_cents: '0', tax_cents: '96',
        service_fee_cents: '0', delivery_fee_cents: '0', tip_cents: '0', order_total_cents: '1296',
        payment_id: '302', payment_type: 'card', payment_status_detail: 'captured', payment_amount_cents: '1296',
        payment_reference: 'opaque-ref', payment_created_at: '2026-10-01T18:00:00.000Z',
      }] });
    const res = await request(app()).get(`/api/restaurants/${RESTAURANT_ID}/reports/sales/bi.ndjson?from=2026-10-01&to=2026-10-01`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/x-ndjson');
    expect(res.headers['content-disposition']).toContain('sales-bi-2026-10-01-to-2026-10-01.ndjson');
    const records = res.text.trim().split('\n').map((line) => JSON.parse(line));
    expect(records[0]).toEqual(expect.objectContaining({ type: 'metadata', schema: 'oxsteed.restaurant.sales.v1', amount_unit: 'minor', customer_identity: 'excluded' }));
    expect(records[1]).toEqual(expect.objectContaining({ type: 'order_tender', order_id: 93, payment_id: 302, location_id: 7, payment_reference: 'opaque-ref' }));
  });

  test('salesClose returns per-store totals and tender mix', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [access('manager')] })
      .mockResolvedValueOnce({ rows: [{ code: 'analytics.view_financial', allow: true }] })
      .mockResolvedValueOnce({ rows: [{
        location_id: 7, location_name: 'Main Store', currency: 'USD',
        orders: '3', paid_orders: '3', revenue_cents: '4200', gross_cents: '4500',
        discount_cents: '300', tax_cents: '350', tips_cents: '100', service_fee_cents: '0',
        delivery_fee_cents: '0', collected_cents: '4200', refunds_cents: '0', cancelled: '0', refunded: '0',
      }] })
      .mockResolvedValueOnce({ rows: [{
        location_id: 7, location_name: 'Main Store', currency: 'USD',
        payment_type: 'cash', payments: '2', amount_cents: '2200',
      }, {
        location_id: 7, location_name: 'Main Store', currency: 'USD',
        payment_type: 'card', payments: '1', amount_cents: '2000',
      }] });

    const res = await request(app()).get(`/api/restaurants/${RESTAURANT_ID}/reports/sales/close?date=2026-10-01`);
    expect(res.status).toBe(200);
    expect(res.body.business_date).toBe('2026-10-01');
    expect(res.body.locations).toHaveLength(1);
    expect(res.body.locations[0].location_id).toBe(7);
    expect(res.body.locations[0].totals.revenue_cents).toBe(4200);
    expect(res.body.locations[0].payment_methods).toEqual([
      { payment_type: 'cash', payments: 2, amount_cents: 2200 },
      { payment_type: 'card', payments: 1, amount_cents: 2000 },
    ]);
    expect(res.body.brand_totals[0].totals.avg_ticket_cents).toBe(1400);
  });

  test('salesCloseCsv emits one row per store and currency', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [access('manager')] })
      .mockResolvedValueOnce({ rows: [{ code: 'analytics.view_financial', allow: true }] })
      .mockResolvedValueOnce({ rows: [{
        location_id: 7, location_name: 'Main, Store', currency: 'USD',
        orders: '1', paid_orders: '1', revenue_cents: '1000', gross_cents: '1000',
        discount_cents: '0', tax_cents: '80', tips_cents: '0', service_fee_cents: '0',
        delivery_fee_cents: '0', collected_cents: '1000', refunds_cents: '0', cancelled: '0', refunded: '0',
      }] })
      .mockResolvedValueOnce({ rows: [] });
    const res = await request(app()).get(`/api/restaurants/${RESTAURANT_ID}/reports/sales/close.csv?date=2026-10-01`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('sales-close-2026-10-01.csv');
    expect(res.text).toContain('business_date,location_id,location_name,currency');
    expect(res.text).toContain('2026-10-01,7,"Main, Store",USD,1,1,1000');
  });

  test('salesLocationComparison keeps store and currency totals separate', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [access('manager')] })
      .mockResolvedValueOnce({ rows: [{ code: 'analytics.view_financial', allow: true }] })
      .mockResolvedValueOnce({ rows: [
        {
          location_id: 7, location_name: 'Main Store', currency: 'USD', orders: '8', paid_orders: '7',
          revenue_cents: '8400', gross_cents: '9000', discount_cents: '600', tax_cents: '700',
          tips_cents: '200', service_fee_cents: '0', delivery_fee_cents: '0', collected_cents: '8400',
          refunds_cents: '0', cancelled: '1', refunded: '0',
        },
        {
          location_id: 8, location_name: 'Airport', currency: 'CAD', orders: '2', paid_orders: '2',
          revenue_cents: '2600', gross_cents: '2600', discount_cents: '0', tax_cents: '300',
          tips_cents: '0', service_fee_cents: '0', delivery_fee_cents: '0', collected_cents: '2600',
          refunds_cents: '0', cancelled: '0', refunded: '0',
        },
      ] });
    const res = await request(app()).get(`/api/restaurants/${RESTAURANT_ID}/reports/sales/locations?from=2026-10-01&to=2026-10-07`);
    expect(res.status).toBe(200);
    expect(res.body.from_date).toBe('2026-10-01');
    expect(res.body.to_date).toBe('2026-10-07');
    expect(res.body.locations).toHaveLength(2);
    expect(res.body.locations[0].totals.avg_ticket_cents).toBe(1200);
    expect(res.body.brand_totals).toEqual([
      { currency: 'USD', totals: expect.objectContaining({ revenue_cents: 8400, paid_orders: 7 }) },
      { currency: 'CAD', totals: expect.objectContaining({ revenue_cents: 2600, paid_orders: 2 }) },
    ]);
  });

  test('salesLocationComparisonCsv emits a range row for each store', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [access('manager')] })
      .mockResolvedValueOnce({ rows: [{ code: 'analytics.view_financial', allow: true }] })
      .mockResolvedValueOnce({ rows: [{
        location_id: 7, location_name: 'Main, Store', currency: 'USD', orders: '1', paid_orders: '1',
        revenue_cents: '1000', gross_cents: '1000', discount_cents: '0', tax_cents: '80', tips_cents: '0',
        service_fee_cents: '0', delivery_fee_cents: '0', collected_cents: '1000', refunds_cents: '0',
        cancelled: '0', refunded: '0',
      }] });
    const res = await request(app()).get(`/api/restaurants/${RESTAURANT_ID}/reports/sales/locations.csv?from=2026-10-01&to=2026-10-07`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('sales-location-comparison-2026-10-01-to-2026-10-07.csv');
    expect(res.text).toContain('from_date,to_date,location_id,location_name,currency');
    expect(res.text).toContain('2026-10-01,2026-10-07,7,"Main, Store",USD,1,1,1000');
  });

  test('assigned staff reports are filtered to their active stores', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ ...access('manager'), effective_membership_id: 77 }] })
      .mockResolvedValueOnce({ rows: [{ code: 'analytics.view_financial', allow: true }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ membership_id: 77, location_id: 7, role_override: null }] })
      .mockResolvedValueOnce({ rows: [{
        location_id: 7, location_name: 'Assigned Store', currency: 'USD', orders: '1', paid_orders: '1',
        revenue_cents: '1000', gross_cents: '1000', discount_cents: '0', tax_cents: '80', tips_cents: '0',
        service_fee_cents: '0', delivery_fee_cents: '0', collected_cents: '1000', refunds_cents: '0',
        cancelled: '0', refunded: '0',
      }] });
    const res = await request(app()).get(`/api/restaurants/${RESTAURANT_ID}/reports/sales/locations?from=2026-10-01&to=2026-10-01`);
    expect(res.status).toBe(200);
    expect(res.body.locations).toHaveLength(1);
    expect(res.body.locations[0].location_id).toBe(7);
    expect(mockQuery.mock.calls[4][0]).toMatch(/location_id = ANY\(\$5::bigint\[\]\)/);
    expect(mockQuery.mock.calls[4][1]).toEqual([RESTAURANT_ID, '2026-10-01', '2026-10-01', 'UTC', [7]]);
  });

  test('salesLocationComparisonXlsx emits a real workbook with store and brand sheets', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [access('manager')] })
      .mockResolvedValueOnce({ rows: [{ code: 'analytics.view_financial', allow: true }] })
      .mockResolvedValueOnce({ rows: [{
        location_id: 7, location_name: 'Main & Store', currency: 'USD', orders: '1', paid_orders: '1',
        revenue_cents: '1000', gross_cents: '1000', discount_cents: '0', tax_cents: '80', tips_cents: '0',
        service_fee_cents: '0', delivery_fee_cents: '0', collected_cents: '1000', refunds_cents: '0',
        cancelled: '0', refunded: '0',
      }] });
    const res = await request(app()).get(`/api/restaurants/${RESTAURANT_ID}/reports/sales/locations.xlsx?from=2026-10-01&to=2026-10-07`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(res.headers['content-disposition']).toContain('sales-location-comparison-2026-10-01-to-2026-10-07.xlsx');
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect(res.body.subarray(0, 2).toString()).toBe('PK');
    expect(res.body.length).toBeGreaterThan(500);
  });

  test('salesSummary rejects invalid ranges', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [access('owner')] })
      .mockResolvedValueOnce({ rows: [{ code: 'analytics.view_financial' }] });
    const res = await request(app()).get(`/api/restaurants/${RESTAURANT_ID}/reports/sales?from=2026-10-05&to=2026-10-01`);
    expect(res.status).toBe(400);
  });

  test('inventorySummary returns adjustment breakdown and waste leaders', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [access('owner')] })
      .mockResolvedValueOnce({ rows: [{ code: 'analytics.view_financial' }] })
      .mockResolvedValueOnce({ rows: [{ adjustment_type: 'waste', events: '4', total_qty: '9.5' }] })
      .mockResolvedValueOnce({ rows: [{ item_name: 'Milk', events: '3', wasted_qty: '6' }] })
      .mockResolvedValueOnce({ rows: [{ low_count: '2', out_count: '1' }] })
      .mockResolvedValueOnce({ rows: [{ in_transit_count: 3, in_transit_quantity: '12.5', overdue_count: 1, discrepancy_quantity: '2' }] })
      .mockResolvedValueOnce({ rows: [{ restock_events: 2, restocked_dish_units: 5 }] });
    const res = await request(app()).get(`/api/restaurants/${RESTAURANT_ID}/reports/inventory`);
    expect(res.status).toBe(200);
    expect(res.body.by_type[0].adjustment_type).toBe('waste');
    expect(res.body.top_waste[0].item_name).toBe('Milk');
    expect(res.body.low_stock_count).toBe(2);
    expect(res.body.out_of_stock_count).toBe(1);
    expect(res.body.in_transit_count).toBe(3);
    expect(res.body.in_transit_quantity).toBe(12.5);
    expect(res.body.in_transit_overdue_count).toBe(1);
    expect(res.body.transfer_discrepancy_quantity).toBe(2);
    expect(res.body.refund_restocked_dish_units).toBe(5);
  });

  test('operationsSummary aggregates checklists, audits, and training', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [access('owner')] })
      .mockResolvedValueOnce({ rows: [{ code: 'analytics.view_financial' }] })
      .mockResolvedValueOnce({ rows: [{ runs: '20', completed: '18', avg_completion: '0.95' }] })
      .mockResolvedValueOnce({ rows: [{ completed: '3', in_progress: '1', avg_score: '0.82', open_actions: '2' }] })
      .mockResolvedValueOnce({ rows: [{ assigned: '10', completed: '8', avg_score: '88', passed: '7' }] });
    const res = await request(app()).get(`/api/restaurants/${RESTAURANT_ID}/reports/operations`);
    expect(res.status).toBe(200);
    expect(res.body.checklists.avg_completion_pct).toBe(95);
    expect(res.body.audits.avg_score_pct).toBe(82);
    expect(res.body.audits.open_corrective_actions).toBe(2);
    expect(res.body.training.passed).toBe(7);
  });
});
