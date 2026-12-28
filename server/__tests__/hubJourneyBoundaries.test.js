'use strict';

// Characterize the exact seams that still block a Haiti storefront order.
// Replace a boundary assertion when a reviewed production handoff exists.
const { mockQuery, resetMocks } = require('./setup');
const { parseFulfillment } = require('../services/checkoutFulfillment');
const { buildPickupLocations } = require('../services/checkoutPickupLocations');
const { assertUsdCheckoutItems } = require('../services/marketplaceCheckoutCurrency');
const parcels = require('../services/oxsteedLogisticsService');

beforeEach(resetMocks);

test('buyer can omit an address for seller pickup, but cannot select an OxSteed Station', () => {
  const item = { source_business_id: 2, pickup_business_name: 'Fixture', pickup_city: 'Jacmel', pickup_country: 'HT' };
  expect(parseFulfillment({ fulfillmentMethod: 'pickup' })).toMatchObject({ method: 'pickup', shippingAddress: null });
  expect(buildPickupLocations([item]).pickupAvailable).toBe(false);
  expect(buildPickupLocations([{ ...item, pickup_street: 'Synthetic street' }]).pickupAvailable).toBe(true);
  expect(parseFulfillment({ fulfillmentMethod: 'station', stationId: 'fixture' })).toHaveProperty('error.fulfillmentMethod');
  expect(parseFulfillment({ fulfillmentMethod: 'shipping' })).toHaveProperty('error.shippingAddress');
});

test('a parcel rate denominated in gourdes cannot authorize retail checkout in gourdes', () => {
  const quote = parcels.computeQuote(parcels.DEFAULTS, {
    currency: 'HTG', weightGrams: 1000, distanceKm: 0, fxRateMicros: 130000000,
  });
  expect(quote.currency).toBe('HTG');
  expect(() => assertUsdCheckoutItems([{ product_currency: quote.currency }]))
    .toThrow(expect.objectContaining({ code: 'checkout_currency_unsupported' }));
});

test('a name or paper reference alone never enrolls a recipient or hands over custody', async () => {
  await expect(parcels.createShipment({
    senderUserId: '00000000-0000-4000-8000-000000000001',
    idempotencyKey: 'synthetic-recipient', recipientName: 'Fixture', trackingCode: 'OXL-ABCDEF1234',
  })).rejects.toMatchObject({ code: 'parcel_recipient_account_required' });
  expect(mockQuery).not.toHaveBeenCalled();
  for (const state of ['created', 'dropped_off', 'in_transit', 'exception']) {
    expect(parcels.TRANSITIONS[state]).not.toContain('delivered');
  }
  expect(parcels.TRANSITIONS.at_dest_station).toContain('delivered');
  expect(parcels.TRANSITIONS.delivered).toEqual([]);
});

test('tracking returns a public timeline without account, payment or recipient information', async () => {
  const tracking_code = 'OXL-ABCDEF1234';
  const custody = [{ event_type: 'dest_receipt', created_at: '2026-01-02' }];
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 'synthetic', tracking_code, status: 'at_dest_station' }] })
    .mockResolvedValueOnce({ rows: custody });
  await expect(parcels.trackPublic({ trackingCode: ' oxl-abcdef1234 ' })).resolves.toEqual({
    shipment: { tracking_code, status: 'at_dest_station' }, custody,
  });
  expect(mockQuery.mock.calls[0][1]).toEqual([tracking_code]);
  for (const [sql] of mockQuery.mock.calls) {
    expect(sql).not.toMatch(/SELECT\s+\*|recipient|phone|_minor|actor_user_id|pickup_code|\bnote\b/i);
  }
});
