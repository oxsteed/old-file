'use strict';

const express = require('express');
const request = require('supertest');
const stripe = require('stripe');
const { mockQuery, resetMocks } = require('./setup');
const { errorHandler } = require('../middleware/errorHandler');
const controller = require('../controllers/subscriptionController');
const plan = { id: 7, slug: 'premium', stripe_price_id: 'price_premium', amount_cents: 2900, currency: 'USD', interval: 'month' };
const quoteVersion = controller._subscriptionQuote(plan, null).version;
const provider = { id: 'price_premium', active:true, unit_amount:2900,currency:'usd',type:'recurring',recurring:{interval:'month',interval_count:1} };

function app() {
  const instance = express();
  instance.use(express.json());
  instance.use((req, _res, next) => { req.user = { id: 'user-sub-1' }; next(); });
  instance.post('/checkout', controller.createCheckout);
  instance.use(errorHandler);
  return instance;
}

beforeEach(() => {
  resetMocks();
  stripe.__mockInstance.prices.retrieve.mockReset().mockResolvedValue(provider);
  stripe.__mockInstance.customers.create.mockReset();
  stripe.__mockInstance.checkout.sessions.create.mockReset();
});

function setupCheckout() {
  mockQuery.mockImplementation(async (sql) => {
    const query = String(sql);
    if (query.includes('information_schema.columns')) return { rows: [{ column_name: 'active' }] };
    if (query.includes('SELECT * FROM plans')) return { rows: [plan] };
    if (query.includes('SELECT id FROM subscriptions')) return { rows: [] };
    if (query.includes('SELECT email, first_name')) return { rows: [{ email: 'user@example.com', first_name: 'Test', last_name: 'User', country: null }] };
    if (query.includes('SELECT country FROM users')) return { rows: [{ country: null }] };
    if (query.includes('SELECT stripe_customer_id')) return { rows: [] };
    return { rows: [] };
  });
}

test('subscription checkout fails closed when Stripe returns no hosted URL', async () => {
  setupCheckout();
  stripe.__mockInstance.customers.create.mockResolvedValueOnce({ id: 'cus_test_1' });
  stripe.__mockInstance.checkout.sessions.create.mockResolvedValueOnce({ id: 'cs_test_1', url: null });

  const response = await request(app()).post('/checkout').send({ planSlug: 'premium', quoteVersion });

  expect(response.status).toBe(503);
  expect(response.body.code).toBe('stripe_checkout_unavailable');
  expect(stripe.__mockInstance.checkout.sessions.create).toHaveBeenCalledTimes(1);
});

test('hosted Stripe URL validator accepts only HTTPS URLs', () => {
  expect(controller._requireHostedStripeUrl({ url: 'https://checkout.stripe.com/cs_1' })).toBe('https://checkout.stripe.com/cs_1');
  expect(() => controller._requireHostedStripeUrl({ url: 'http://checkout.stripe.com/cs_1' })).toThrow(/handoff/i);
});


test('a provider amount mismatch refuses checkout before creating a customer or session', async () => {
  setupCheckout();
  stripe.__mockInstance.prices.retrieve.mockResolvedValue({...provider,unit_amount:100});
  const result=await request(app()).post('/checkout').send({planSlug:'premium',quoteVersion});
  expect(result.status).toBe(503);
  expect(result.body.code).toBe('subscription_price_unavailable');
  expect(stripe.__mockInstance.customers.create).not.toHaveBeenCalled();
  expect(stripe.__mockInstance.checkout.sessions.create).not.toHaveBeenCalled();
});
test('a stale or missing reviewed quote refuses any provider request', async () => {
  setupCheckout();
  const result=await request(app()).post('/checkout').send({planSlug:'premium',quoteVersion:'old'});
  expect(result.status).toBe(409);
  expect(stripe.__mockInstance.prices.retrieve).not.toHaveBeenCalled();
});

test('an unsynchronized exact regional quote never falls back to the plan provider price', async () => {
  const regional={country_code:'HT',price_cents:1200,currency_code:'HTG',stripe_price_id:null,updated_at:new Date('2026-12-01T00:00:00Z')};
  mockQuery.mockImplementation(async sql => {
    if(sql.includes('information_schema.columns')) return {rows:[{column_name:'active'}]};
    if(sql.includes('SELECT * FROM plans')) return {rows:[plan]};
    if(sql.includes('SELECT email, first_name')) return {rows:[{email:'user@example.test',country:'HT'}]};
    if(sql.includes('FROM pricing_overrides')) return {rows:[regional]};
    return {rows:[]};
  });
  const result=await request(app()).post('/checkout').send({planSlug:'premium',quoteVersion:controller._subscriptionQuote(plan,regional).version});
  expect(result.body.code).toBe('subscription_price_unavailable');
  expect(stripe.__mockInstance.prices.retrieve).not.toHaveBeenCalled();
  expect(stripe.__mockInstance.checkout.sessions.create).not.toHaveBeenCalled();
});
