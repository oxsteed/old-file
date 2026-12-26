'use strict';

// Use the real lane controller/service against a mocked pool. This verifies
// the exact value bound into NUMERIC(6,4) without writing to any database.
jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../services/logisticsAuditService', () => ({ logLogisticsAction: jest.fn() }));

const express = require('express');
const request = require('supertest');
const pool = require('../db');
const laneService = require('../services/logisticsLaneService');
const laneCtrl = require('../controllers/logisticsLanesController');

const fields = {
  code: 'synthetic-lane', name: 'Synthetic lane', origin_country: 'US', destination_country: 'HT',
  description: 'fixture', freight_options: ['air'], customs_complexity: 2,
  risk_tier: 'managed', fulfillment_model: 'direct', default_sourcing_fee_cents: 40,
  default_freight_est_cents: 105, default_customs_fee_cents: 50, default_warehouse_fee_cents: 20,
  default_last_mile_cents: 30, requires_business_verification: true, requires_manual_approval: true,
  requires_reseller_approval: true, notes: 'fixture only',
};

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: 'fixture-admin' }; next(); });
  app.post('/lanes', laneCtrl.createLane);
  app.use((err, _req, res, _next) => res.status(err.statusCode || err.status || 500).json({ message: err.message, code: err.code }));
  return app;
}

beforeEach(() => {
  pool.query.mockReset();
  pool.query.mockImplementation(async (sql, params) => {
    if (sql.includes('INSERT INTO logistics_lanes')) return { rows: [{ id: 1, default_markup_pct: params[13] }] };
    if (sql.includes('UPDATE logistics_lanes')) return { rows: [{ id: 1, default_markup_pct: params[0] }] };
    throw new Error('unexpected query');
  });
});

test.each([
  [0, 0], ['0', '0'], ['0.0000', '0.0000'],
  [0.15, 0.15], ['0.1234', '0.1234'], [0.25, 0.25],
  [undefined, 0.15], [null, 0.15], ['', 0.15],
])('create preserves valid markup %j as %j', async (supplied, expected) => {
  const response = await request(buildApp()).post('/lanes').send({ ...fields, default_markup_pct: supplied });
  expect(response.status).toBe(201);
  expect(response.body.data.default_markup_pct).toBe(expected);
  expect(pool.query).toHaveBeenCalledTimes(1);
  const [sql, params] = pool.query.mock.calls[0];
  expect(sql).toContain('default_markup_pct,default_sourcing_fee_cents');
  expect(params).toEqual([
    fields.code, fields.name, fields.description, 'US', 'HT',
    [], [], [], '[]', ['air'], 2, 'managed', 'direct',
    expected, 40, 105, 50, 20, 30, true, true, true, fields.notes, 'fixture-admin',
  ]);
});

test.each([false, true])('boolean %j is not a rate or an omitted value', async value => {
  const response = await request(buildApp()).post('/lanes').send({ ...fields, default_markup_pct: value });
  expect(response.status).toBe(400);
  expect(response.body.code).toBe('validation_failed');
  expect(pool.query).not.toHaveBeenCalled();
});

test.each([NaN, Infinity, -Infinity])('invalid internal numeric %j is not a default or valid rate', async value => {
  await expect(laneService.createLane({ ...fields, default_markup_pct: value }, 'fixture-admin')).rejects.toMatchObject({ status: 400, code: 'validation_failed' });
  expect(pool.query).not.toHaveBeenCalled();
});

test('existing update accepts explicit numeric zero without changes', async () => {
  const result = await laneService.updateLane(1, { default_markup_pct: 0 }, 'fixture-admin');
  expect(result.default_markup_pct).toBe(0);
  expect(pool.query).toHaveBeenCalledWith(expect.stringContaining('default_markup_pct = $1'), [0, 1]);
});
