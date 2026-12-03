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