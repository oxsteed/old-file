'use strict';

const { serializeJob } = require('../services/jobSerializer');

describe('open build list batch 1 (C-4)', () => {
  test('strips client_name and location_zip from public job payloads', () => {
    const row = {
      id: 1,
      title: 'Test',
      client_name: 'Jane Doe',
      location_zip: '78701',
      location_city: 'Austin',
      location_address: '123 Secret St',
    };
    const out = serializeJob(row, { role: 'public' });
    expect(out.client_name).toBeUndefined();
    expect(out.location_zip).toBeUndefined();
    expect(out.location_city).toBe('Austin');
    expect(out.location_address).toBeUndefined();
  });
});

describe('open build list batch 1 (F-2 review token)', () => {
  const crypto = require('crypto');

  function hashTrackingToken(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex');
  }

  test('findCustomerFoodOrder accepts raw token against stored hash', async () => {
    const raw = 'guest-review-token-abc';
    const hash = hashTrackingToken(raw);
    const mockPool = {
      query: jest.fn(async () => ({
        rows: [{
          id: 99,
          customer_id: null,
          status: 'completed',
          metadata: { trackingToken: hash },
        }],
      })),
    };
    const food = require('../controllers/foodController');
    const order = await food._findCustomerFoodOrder(mockPool, 99, null, raw);
    expect(order.id).toBe(99);
  });
});
describe('open build list F-6 hashed guest tracking token', () => {
  const crypto = require('crypto');
  const sha = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
  const food = require('../controllers/foodController');
  const poolFor = (metadata) => ({
    query: jest.fn(async () => ({ rows: [{ id: 7, customer_id: null, metadata }] })),
  });

  test('the stored hash is not accepted as a bearer token for a hashed row', async () => {
    const raw = 'guest-token-xyz';
    const hash = sha(raw);
    const hashedRow = { trackingToken: hash, tracking_token: hash };
    await expect(food._findCustomerFoodOrder(poolFor(hashedRow), 7, null, hash))
      .rejects.toMatchObject({ statusCode: 404 });
    const order = await food._findCustomerFoodOrder(poolFor(hashedRow), 7, null, raw);
    expect(order.id).toBe(7);
  });

  test('a legacy row that stored the raw capability still matches it', async () => {
    const order = await food._findCustomerFoodOrder(poolFor({ trackingToken: 'legacy-raw' }), 7, null, 'legacy-raw');
    expect(order.id).toBe(7);
  });

  test('a wrong token of any length is rejected', async () => {
    await expect(food._findCustomerFoodOrder(poolFor({ trackingToken: sha('a'), tracking_token: sha('a') }), 7, null, 'b'))
      .rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('open build list F-7 guest tracking limiter', () => {
  const fs = require('fs');
  const path = require('path');
  test('the public tracker route carries its own limiter', () => {
    const routes = fs.readFileSync(path.join(__dirname, '../routes/food.js'), 'utf8');
    expect(routes).toMatch(/router\.get\('\/orders\/track\/:trackingToken', foodGuestTrackingLimiter,/);
    const limiter = require('../middleware/rateLimiter');
    expect(typeof limiter.foodGuestTrackingLimiter).toBe('function');
  });
});
