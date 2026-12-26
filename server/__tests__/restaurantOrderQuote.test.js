'use strict';

// Persisted restaurant order quotes + merchant channel readiness:
// the gate that prevents regression to client-amount card intents,
// ephemeral quotes, and false accepting states.

const quotes = require('../services/restaurantOrderQuoteService');
const merchantHome = require('../services/restaurantMerchantHomeService');

const CUSTOMER = '00000000-0000-4000-8000-000000000123';

function quoteRow(overrides = {}) {
  return {
    id: '00000000-0000-4000-8000-0000000000aa',
    restaurant_id: 3,
    customer_id: CUSTOMER,
    payment_mode: 'card',
    total_cents: 2500,
    currency_code: 'USD',
    request_fingerprint: 'a'.repeat(64),
    status: 'active',
    payment_intent_id: null,
    expires_at: new Date(Date.now() + 900000),
    ...overrides,
  };
}

describe('persisted order quote binding', () => {
  test('fingerprint is stable for the priced request and changes with the cart', () => {
    const base = {
      restaurantId: 3, locationId: 7, fulfillmentType: 'pickup',
      orderSource: 'web', items: [{ menuItemId: 10, quantity: 2, modifierIds: [5, 4] }],
      tipCents: 300, discountCode: 'save10', loyaltyPoints: 0,
    };
    const a = quotes.quoteRequestFingerprint(base);
    const b = quotes.quoteRequestFingerprint({
      ...base, items: [{ menu_item_id: 10, quantity: 2, modifier_ids: [4, 5] }],
      discountCode: 'SAVE10',
    });
    expect(a).toBe(b);
    expect(quotes.quoteRequestFingerprint({ ...base, tipCents: 301 })).not.toBe(a);
    expect(quotes.quoteRequestFingerprint({
      ...base, items: [{ menuItemId: 10, quantity: 3, modifierIds: [4, 5] }],
    })).not.toBe(a);
  });

  test('expired unpaid quote fails closed; payment-started quote stays consumable', () => {
    const expired = quoteRow({ expires_at: new Date(Date.now() - 1000) });
    expect(quotes.quoteBindingError(expired, { restaurantId: 3, customerId: CUSTOMER }))
      .toBe('food_quote_expired');
    const paid = quoteRow({
      status: 'payment_started', payment_intent_id: 'pi_1',
      expires_at: new Date(Date.now() - 1000),
    });
    expect(quotes.quoteBindingError(paid, {
      restaurantId: 3, customerId: CUSTOMER, allowExpired: true,
    })).toBeNull();
  });

  test('wrong restaurant, customer, total, currency, cart, or consumed quote all fail closed', () => {
    const row = quoteRow();
    expect(quotes.quoteBindingError(row, { restaurantId: 4 })).toBe('food_quote_restaurant_mismatch');
    expect(quotes.quoteBindingError(row, { restaurantId: 3, customerId: 'other' }))
      .toBe('food_quote_customer_mismatch');
    expect(quotes.quoteBindingError(row, { restaurantId: 3, totalCents: 9999 }))
      .toBe('food_quote_total_mismatch');
    expect(quotes.quoteBindingError(row, { restaurantId: 3, currencyCode: 'EUR' }))
      .toBe('food_quote_currency_mismatch');
    expect(quotes.quoteBindingError(row, { restaurantId: 3, requestFingerprint: 'b'.repeat(64) }))
      .toBe('food_quote_request_mismatch');
    expect(quotes.quoteBindingError(quoteRow({ status: 'consumed' }), { restaurantId: 3 }))
      .toBe('food_quote_consumed');
    expect(quotes.quoteBindingError(null, { restaurantId: 3 })).toBe('food_quote_not_found');
  });

  test('persistQuote stores an expiring snapshot and fails closed on write error', async () => {
    const db = { query: jest.fn(async () => ({ rows: [] })) };
    const persisted = await quotes.persistQuote(db, {
      restaurantId: 3, locationId: 7, customerId: CUSTOMER,
      paymentMode: 'card', fulfillmentType: 'pickup', orderSource: 'web',
      totalCents: 2500, currencyCode: 'USD',
      requestFingerprint: 'a'.repeat(64), snapshot: { totalCents: 2500 },
      now: new Date('2026-12-22T15:00:00Z'),
    });
    expect(quotes.isQuoteId(persisted.id)).toBe(true);
    expect(persisted.expiresAt).toBe('2026-12-22T15:15:00.000Z');
    expect(db.query.mock.calls[0][0]).toMatch(/INSERT INTO food_order_quotes/);

    const broken = { query: jest.fn(async () => { const e = new Error('no table'); e.code = '42P01'; throw e; }) };
    await expect(quotes.persistQuote(broken, {
      restaurantId: 3, paymentMode: 'card', fulfillmentType: 'pickup',
      orderSource: 'web', totalCents: 2500, currencyCode: 'USD',
      requestFingerprint: 'a'.repeat(64), snapshot: {},
    })).rejects.toMatchObject({ code: 'food_quote_unavailable', status: 503 });
  });
});

describe('merchant channel readiness truth', () => {
  const restaurant = {
    id: 3, status: 'active', timezone: 'America/New_York',
    accepts_online_orders: true, accepts_in_store_orders: true,
    is_accepting_orders_now: true, temporarily_closed_until: null,
    operating_hours: {},
  };
  const store = { id: 7, status: 'active', timezone: 'America/New_York', operating_hours: {} };

  test('marketplace with no enabled integration never reads accepting', () => {
    const state = merchantHome.channelStateAtStore(
      restaurant, [], 'marketplace', store, new Date(),
      { publishedMenuItems: 5, paymentsConnected: true, marketplaceEnabled: false }
    );
    expect(state).toMatchObject({
      accepting: false, fullyReady: false, source: 'marketplace_not_connected',
      blockers: ['marketplace_not_connected'],
    });
  });

  test('online with payments missing accepts pay-at-restaurant but is not fully ready', () => {
    const state = merchantHome.channelStateAtStore(
      restaurant, [], 'online', store, new Date(),
      { publishedMenuItems: 5, paymentsConnected: false, marketplaceEnabled: false }
    );
    expect(state).toMatchObject({
      accepting: true, fullyReady: false, blockers: ['payments_not_connected'],
    });
  });

  test('no published menu blocks online and marketplace, names the blocker in store', () => {
    const readiness = { publishedMenuItems: 0, paymentsConnected: true, marketplaceEnabled: true };
    expect(merchantHome.channelStateAtStore(restaurant, [], 'online', store, new Date(), readiness))
      .toMatchObject({ accepting: false, source: 'menu_not_published' });
    expect(merchantHome.channelStateAtStore(restaurant, [], 'marketplace', store, new Date(), readiness))
      .toMatchObject({ accepting: false, source: 'menu_not_published' });
    expect(merchantHome.channelStateAtStore(restaurant, [], 'in_store', store, new Date(), readiness))
      .toMatchObject({ accepting: true, fullyReady: false, blockers: ['menu_not_published'] });
  });

  test('fully set up channels read fully ready; enforcement gate without readiness is unchanged', () => {
    const readiness = { publishedMenuItems: 5, paymentsConnected: true, marketplaceEnabled: true };
    for (const channel of ['online', 'in_store', 'marketplace']) {
      expect(merchantHome.channelStateAtStore(restaurant, [], channel, store, new Date(), readiness))
        .toMatchObject({ accepting: true, fullyReady: true, blockers: [] });
      expect(merchantHome.channelStateAtStore(restaurant, [], channel, store, new Date()))
        .toMatchObject({ accepting: true, fullyReady: null });
    }
  });

  test('readinessForStore scopes marketplace integrations to their store', () => {
    const readiness = {
      publishedMenuItems: 1, paymentsConnected: true,
      marketplaceLocationIds: new Set([8]),
    };
    expect(merchantHome.readinessForStore(readiness, { id: 7 }).marketplaceEnabled).toBe(false);
    expect(merchantHome.readinessForStore(readiness, { id: 8 }).marketplaceEnabled).toBe(true);
    const legacy = { ...readiness, marketplaceLocationIds: new Set([null]) };
    expect(merchantHome.readinessForStore(legacy, { id: 7 }).marketplaceEnabled).toBe(true);
  });
});
