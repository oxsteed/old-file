'use strict';

// Real buyer router/controller with a stub authenticated user, mocked pricing
// engine and no database. Invalid cases must never call pricing or refund SQL.
jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../middleware/auth', () => ({
  ...jest.requireActual('../middleware/auth'),
  requireAuth: (req, res, next) => {
    if (req.get('x-fixture-actor') !== 'buyer') return res.status(401).json({ error: 'unauthenticated' });
    req.user = { id: 'buyer', role: 'user' };
    req.isAdmin = false;
    return next();
  },
}));
jest.mock('../services/logisticsPricingService', () => ({
  ...jest.requireActual('../services/logisticsPricingService'),
  calculateLandedCost: jest.fn(),
}));

const express = require('express');
const request = require('supertest');
const pool = require('../db');
const { calculateLandedCost } = require('../services/logisticsPricingService');
const logisticsRouter = require('../routes/logistics');

const previewPath = '/api/logistics/pricing/preview';
const refundPath = '/api/logistics/refund-cases';
const preview = { unit_product_cost_usd: '12.3456', qty: '2', lane_id: '3', freight_est_usd: '1.25' };
const refund = { purchase_order_id: 17, refund_reason: 'Synthetic reason', requested_amount_usd: '12.34', notes: 'fixture only' };
const fixtureQuote = { qty: 2, unitCost: { product: 12.35, landed: 13.6 }, totals: { product: 24.7, landed: 27.2 } };

function post(path, body, authenticated = true) {
  const app = express();
  app.use(express.json());
  app.use('/api/logistics', logisticsRouter);
  app.use((err, _req, res, _next) => res.status(err.statusCode || err.status || 500).json({ message: err.message, code: err.code }));
  const req = request(app).post(path).send(body);
  return authenticated ? req.set('x-fixture-actor', 'buyer') : req;
}

beforeEach(() => {
  jest.resetAllMocks();
  calculateLandedCost.mockResolvedValue(fixtureQuote);
  pool.query.mockImplementation(async (sql) => {
    if (sql.includes('SELECT 1 FROM purchase_orders')) return { rows: [{ '?column?': 1 }] };
    if (sql.includes('INSERT INTO logistics_refund_cases')) return { rows: [{ id: 22, status: 'pending' }] };
    throw new Error('unexpected mock query');
  });
});

describe('pricing preview exact input validation', () => {
  test.each([
    ['unit_product_cost_usd', undefined], ['unit_product_cost_usd', null],
    ['unit_product_cost_usd', ''], ['unit_product_cost_usd', '  '],
    ['unit_product_cost_usd', '12abc'], ['unit_product_cost_usd', '12\n'],
    ['unit_product_cost_usd', '-1'], ['unit_product_cost_usd', -1],
    ['unit_product_cost_usd', true], ['unit_product_cost_usd', []],
    ['unit_product_cost_usd', 'Infinity'], ['unit_product_cost_usd', 'NaN'],
    ['unit_product_cost_usd', '0x10'], ['unit_product_cost_usd', '1e309'], ['unit_product_cost_usd', '1e-999'],
    ['unit_product_cost_usd', 1e100], ['unit_product_cost_usd', 1e14],
    ['qty', undefined], ['qty', 0], ['qty', '0'], ['qty', -1],
    ['qty', 1.5], ['qty', '1.5'], ['qty', '2abc'], ['qty', '2e2'],
    ['qty', true], ['qty', '2\n'], ['qty', 2147483648],
    ['lane_id', undefined], ['lane_id', 0], ['lane_id', -1], ['lane_id', '1.5'],
    ['lane_id', '3abc'], ['lane_id', ' 3'], ['lane_id', false], ['lane_id', 2147483648],
    ['freight_est_usd', '   '], ['freight_est_usd', 'x'], ['freight_est_usd', '2.5junk'],
    ['freight_est_usd', '1\n'], ['freight_est_usd', -1], ['freight_est_usd', '-2'],
    ['freight_est_usd', true], ['freight_est_usd', []], ['freight_est_usd', '1e999'],
  ])('rejects invalid %s = %j before pricing', async (field, value) => {
    const response = await post(previewPath, { ...preview, [field]: value });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('validation_failed');
    expect(calculateLandedCost).not.toHaveBeenCalled();
    expect(pool.query).not.toHaveBeenCalled();
  });

  test.each([
    ['12.3456', '2', '3', '1.25', 12.3456, 2, 3, 1.25],
    [12.3456, 2, 3, 1.25, 12.3456, 2, 3, 1.25],
    ['0', '1', '1', '0', 0, 1, 1, 0],
    [0, 1, 1, 0, 0, 1, 1, 0],
    ['1e2', 2, 3, '5e-1', 100, 2, 3, 0.5],
    ['.5', 2, 3, '', 0.5, 2, 3, 0],
    ['1.', 2, 3, null, 1, 2, 3, 0],
    [1, 2, 3, undefined, 1, 2, 3, 0],
    [0, 2147483647, 2147483647, 0, 0, 2147483647, 2147483647, 0],
  ])('passes valid numeric/string preview input unchanged to engine (%j)', async (cost, qty, lane, freight, expectedCost, expectedQty, expectedLane, expectedFreight) => {
    const response = await post(previewPath, { unit_product_cost_usd: cost, qty, lane_id: lane, freight_est_usd: freight, is_pooled: 'true' });
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(fixtureQuote);
    expect(calculateLandedCost).toHaveBeenCalledWith({
      unitProductCostUSD: expectedCost, qty: expectedQty, laneId: expectedLane,
      freightEstUSD: expectedFreight, isPooled: true,
    });
  });

  test('rejects individually safe cents whose combined quantity total would overflow', async () => {
    const response = await post(previewPath, {
      unit_product_cost_usd: 3e13, freight_est_usd: 3e13, qty: 2, lane_id: 1,
    });
    expect(response.status).toBe(400);
    expect(calculateLandedCost).not.toHaveBeenCalled();
  });

  test('does not publish an unrepresentable total after actual pricing rules', async () => {
    calculateLandedCost.mockResolvedValue({ qty: 2, unitCost: { landed: 3e13 }, totals: { landed: 1e14 } });
    const response = await post(previewPath, preview);
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('validation_failed');
    expect(calculateLandedCost).toHaveBeenCalledTimes(1);
    expect(response.body.data).toBeUndefined();
  });

  test('retains false pooled flag and pricing fallback response', async () => {
    calculateLandedCost.mockResolvedValue({ qty: 2, fallback: true });
    const response = await post(previewPath, { ...preview, is_pooled: false });
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ qty: 2, fallback: true });
    expect(calculateLandedCost).toHaveBeenCalledWith(expect.objectContaining({ isPooled: false }));
  });
});

describe('refund case exact positive USD', () => {
  test.each([
    undefined, null, '', ' ', ' 1', '1 ', '1\n', '1.001', 0.001, '1.230', '0.00',
    0, '0', -1, '-1', true, false, [], [1], {}, 'NaN', 'Infinity', '0x10', '1e2',
    '10junk', '1,000', '10000000000', 10_000_000_000, '9999999999.991',
  ])('rejects invalid amount %j before ownership or insert SQL', async amount => {
    const response = await post(refundPath, { ...refund, requested_amount_usd: amount });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('validation_failed');
    expect(pool.query).not.toHaveBeenCalled();
  });

  test.each([
    ['12.34', 12.34], [12.34, 12.34], ['12', 12], [12, 12], ['12.30', 12.3],
    ['.01', 0.01], [0.01, 0.01], ['9999999999.99', 9999999999.99], [9999999999.99, 9999999999.99],
  ])('accepts exact valid amount %j and preserves existing payload/status', async (amount, expected) => {
    const response = await post(refundPath, { ...refund, requested_amount_usd: amount });
    expect(response.status).toBe(201);
    expect(response.body.data).toEqual({ id: 22, status: 'pending' });
    expect(pool.query).toHaveBeenCalledTimes(2);
    expect(pool.query.mock.calls[0][1]).toEqual([17, 'buyer']);
    const [insert, params] = pool.query.mock.calls[1];
    expect(insert).toContain('INSERT INTO logistics_refund_cases');
    expect(params).toEqual([expect.stringMatching(/^RFC-/), undefined, 17, undefined, undefined, 'buyer', refund.refund_reason, expected, refund.notes]);
  });

  test('valid amount does not bypass foreign purchase-order ownership', async () => {
    pool.query.mockResolvedValue({ rows: [] });
    const response = await post(refundPath, refund);
    expect(response.status).toBe(404);
    expect(response.body.code).toBe('not_found');
    expect(pool.query).toHaveBeenCalledTimes(1);
    expect(pool.query.mock.calls[0][1]).toEqual([17, 'buyer']);
  });

  test.each(['claim_id', 'pooled_order_id', 'participant_id'])('valid amount does not bypass foreign %s', async field => {
    pool.query.mockResolvedValue({ rows: [] });
    const response = await post(refundPath, { ...refund, purchase_order_id: undefined, [field]: 17 });
    expect(response.status).toBe(404);
    expect(response.body.code).toBe('not_found');
    expect(pool.query).toHaveBeenCalledTimes(1);
    expect(pool.query.mock.calls[0][1]).toEqual([17, 'buyer']);
  });
});

test.each([[previewPath, preview], [refundPath, refund]])('unauthenticated %s still requires auth', async (path, body) => {
  const response = await post(path, body, false);
  expect(response.status).toBe(401);
  expect(pool.query).not.toHaveBeenCalled();
  expect(calculateLandedCost).not.toHaveBeenCalled();
});
