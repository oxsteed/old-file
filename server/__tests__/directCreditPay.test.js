'use strict';
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const directController = require('../controllers/directController');

beforeEach(() => resetMocks());

test('Direct credit pay refuses hold mode (P1-181)', async () => {
  mockQuery.mockResolvedValue({ rows: [{ id: 1, user_id: 'u1', status: 'accepted', payment_status: 'unpaid', quote_amount_cents: 1000, assigned_to: 'h1' }] });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: 'u1', role: 'customer' }; next(); });
  app.post('/r/:id', directController.payQuoteWithCredit);
  const res = await request(app).post('/r/1').send({ mode: 'hold' });
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('credit_hold_unsupported');
});

jest.mock('../services/creditSpendAdapter', () => ({ spendWithCredit: jest.fn() }));
const { spendWithCredit } = require('../services/creditSpendAdapter');

function directApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: 'u1', role: 'customer' }; next(); });
  app.post('/r/:id', directController.payQuoteWithCredit);
  return app;
}

beforeEach(() => spendWithCredit.mockReset());

test.each(['USD','CAD','EUR'])('Direct debits exactly the persisted %s quote currency and amount', async currency => {
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 1, user_id: 'u1', status: 'accepted', payment_status: 'unpaid', quote_amount_cents: 12345, quote_currency_code: currency, quote_currency: 'GBP', assigned_to: 'h1' }] })
    .mockResolvedValueOnce({ rows: [{ id: 'fixture-participant' }] });
  // Stop at the adapter boundary: no transaction or settlement is executed.
  spendWithCredit.mockRejectedValue(Object.assign(new Error('Synthetic stop'), { statusCode: 409, code: 'synthetic_stop' }));
  const res = await request(directApp()).post('/r/1').send({ mode: 'debit', currency: 'JPY', amountCents: 1 });
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('synthetic_stop');
  expect(spendWithCredit).toHaveBeenCalledTimes(1);
  expect(spendWithCredit).toHaveBeenCalledWith(expect.objectContaining({
    participantRef: { type: 'business', subjectId: 'fixture-participant' },
    customerId: 'u1', amountCents: 12345, currency, surface: 'direct', mode: 'debit',
    referenceType: 'direct_quote', referenceId: '1',
  }));
});

test.each([null, undefined, '', 'usd', 'US', 'US1', 'ZZZ', 'JPY', 'KWD'])('Direct refuses absent or invalid persisted quote currency (%s)', async currency => {
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 1, user_id: 'u1', status: 'accepted', payment_status: 'unpaid', quote_amount_cents: 12345, quote_currency_code: currency, assigned_to: 'h1' }] })
    .mockResolvedValueOnce({ rows: [{ id: 'fixture-participant' }] });
  const res = await request(directApp()).post('/r/1').send({ mode: 'debit', currency: 'USD' });
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('direct_quote_currency_unavailable');
  expect(spendWithCredit).not.toHaveBeenCalled();
});
