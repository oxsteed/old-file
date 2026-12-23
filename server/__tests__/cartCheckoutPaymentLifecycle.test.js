'use strict';

require('./setup');

const { mockQuery, resetMocks } = require('./setup');
const stripeMock = require('stripe').__mockInstance;
const controller = require('../controllers/cartCheckoutController');

function res() {
  const response = { statusCode: 200 };
  response.status = jest.fn((code) => { response.statusCode = code; return response; });
  response.json = jest.fn((body) => { response.body = body; return response; });
  return response;
}

beforeEach(() => {
  resetMocks();
  stripeMock.paymentIntents.create.mockReset();
});

test('cancels an orphaned marketplace intent and order when transaction recording fails', async () => {
  const cancel = jest.fn().mockResolvedValue({ id: 'pi-market-1', status: 'canceled' });
  const previousCancel = stripeMock.paymentIntents.cancel;
  stripeMock.paymentIntents.cancel = cancel;
  try {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'cart-1' }] }) // cart
      .mockResolvedValueOnce({ rows: [{
        product_id: 'product-1', price_cents: 2500, quantity: 1, quantity_available: 3,
        is_active: true, is_available: true,
        affiliate_url: null, business_product_id: null, source_business_id: 7, pickup_business_name: 'All Car', pickup_street: '1525 E Home Rd', pickup_city: 'Springfield', pickup_state: 'OH', pickup_zip: '45503', pickup_country: 'US', pickup_phone: null, pickup_hours: [],
      }] }) // items
      .mockResolvedValueOnce({ rows: [] }) // bonus config (slice D quote)
      .mockResolvedValueOnce({ rows: [{ vested: 0, pending: 0 }] }) // bonus balance lots
      .mockResolvedValueOnce({ rows: [] }) // bonus account
      .mockResolvedValueOnce({ rows: [] }) // main Credit balance (D-3166)
      .mockResolvedValueOnce({ rows: [{ related: true }] }) // cashback related-party check
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [] }) // reusable pending order
      .mockResolvedValueOnce({ rows: [{ id: 77, cart_id: 'cart-1', status: 'pending' }] }) // order
      .mockResolvedValueOnce({ rows: [] }) // signup attribution lookup (AFF-01)
      .mockResolvedValueOnce({ rows: [] }) // order item
      .mockResolvedValueOnce({ rows: [{ order_id: 1 }] }) // stock reservation row first (LOW 6)
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // stock reserve update (MK-02)
      .mockRejectedValueOnce(new Error('transaction insert unavailable'))
      .mockResolvedValueOnce({ rows: [] }); // cancel local order
    stripeMock.paymentIntents.create.mockResolvedValueOnce({ id: 'pi-market-1', client_secret: 'secret', status: 'requires_payment_method' });

    const response = res();
    await controller.createPaymentIntent({
      user: { id: 'customer-1' },
      body: { cartId: 'cart-1', email: 'customer@example.com', fulfillmentMethod: 'pickup' },
    }, response);

    expect(response.statusCode).toBe(500);
    expect(cancel).toHaveBeenCalledWith('pi-market-1');
    const orderCancel = mockQuery.mock.calls.find(([sql]) => /SET status = 'cancelled'/.test(sql));
    expect(orderCancel).toBeTruthy();
    expect(orderCancel[1]).toEqual([77]);
  } finally {
    if (previousCancel) stripeMock.paymentIntents.cancel = previousCancel;
    else delete stripeMock.paymentIntents.cancel;
  }
});

test('fails closed and cancels the order when Stripe omits the client secret', async () => {
  const cancel = jest.fn().mockResolvedValue({ id: 'pi-market-missing-secret', status: 'canceled' });
  const previousCancel = stripeMock.paymentIntents.cancel;
  stripeMock.paymentIntents.cancel = cancel;
  try {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'cart-1' }] }) // cart
      .mockResolvedValueOnce({ rows: [{
        product_id: 'product-1', price_cents: 2500, quantity: 1, quantity_available: 3,
        is_active: true, is_available: true,
        affiliate_url: null, business_product_id: null, source_business_id: 7, pickup_business_name: 'All Car', pickup_street: '1525 E Home Rd', pickup_city: 'Springfield', pickup_state: 'OH', pickup_zip: '45503', pickup_country: 'US', pickup_phone: null, pickup_hours: [],
      }] }) // items
      .mockResolvedValueOnce({ rows: [] }) // bonus config (slice D quote)
      .mockResolvedValueOnce({ rows: [{ vested: 0, pending: 0 }] }) // bonus balance lots
      .mockResolvedValueOnce({ rows: [] }) // bonus account
      .mockResolvedValueOnce({ rows: [] }) // main Credit balance (D-3166)
      .mockResolvedValueOnce({ rows: [{ related: true }] }) // cashback related-party check
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [] }) // reusable pending order
      .mockResolvedValueOnce({ rows: [{ id: 78, cart_id: 'cart-1', status: 'pending' }] }) // order
      .mockResolvedValueOnce({ rows: [] }) // signup attribution lookup (AFF-01)
      .mockResolvedValueOnce({ rows: [] }) // order item
      .mockResolvedValueOnce({ rows: [{ order_id: 1 }] }) // stock reservation row first (LOW 6)
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // stock reserve update (MK-02)
      .mockResolvedValueOnce({ rows: [] }); // cancel local order
    stripeMock.paymentIntents.create.mockResolvedValueOnce({ id: 'pi-market-missing-secret', client_secret: null });

    const response = res();
    await controller.createPaymentIntent({
      user: { id: 'customer-1' },
      body: { cartId: 'cart-1', email: 'customer@example.com', fulfillmentMethod: 'pickup' },
    }, response);

    expect(response.statusCode).toBe(503);
    expect(response.body).toEqual(expect.objectContaining({ code: 'payment_intent_unavailable' }));
    expect(cancel).toHaveBeenCalledWith('pi-market-missing-secret');
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO marketplace_transactions/.test(sql))).toBe(false);
    const orderCancel = mockQuery.mock.calls.find(([sql]) => /SET status = 'cancelled'/.test(sql));
    expect(orderCancel?.[1]).toEqual([78]);
  } finally {
    if (previousCancel) stripeMock.paymentIntents.cancel = previousCancel;
    else delete stripeMock.paymentIntents.cancel;
  }
});

test('rejects a reusable marketplace payment row without a client secret', async () => {
  const cancel = jest.fn().mockResolvedValue({ id: 'pi-replay', status: 'canceled' });
  const previousCancel = stripeMock.paymentIntents.cancel;
  stripeMock.paymentIntents.cancel = cancel;
  try {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'cart-1' }] }) // cart
      .mockResolvedValueOnce({ rows: [{
        product_id: 'product-1', price_cents: 2500, quantity: 1, quantity_available: 3,
        is_active: true, is_available: true,
        affiliate_url: null, business_product_id: null, source_business_id: 7, pickup_business_name: 'All Car', pickup_street: '1525 E Home Rd', pickup_city: 'Springfield', pickup_state: 'OH', pickup_zip: '45503', pickup_country: 'US', pickup_phone: null, pickup_hours: [],
      }] }) // items
      .mockResolvedValueOnce({ rows: [] }) // bonus config (slice D quote)
      .mockResolvedValueOnce({ rows: [{ vested: 0, pending: 0 }] }) // bonus balance lots
      .mockResolvedValueOnce({ rows: [] }) // bonus account
      .mockResolvedValueOnce({ rows: [] }) // main Credit balance (D-3166)
      .mockResolvedValueOnce({ rows: [{ related: true }] }) // cashback related-party check
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [{ id: 79, payment_intent_id: 'pi-replay', client_secret: null }] }) // reusable order
      .mockResolvedValueOnce({ rows: [] }) // retire transaction
      .mockResolvedValueOnce({ rows: [] }); // cancel local order

    const response = res();
    await controller.createPaymentIntent({
      user: { id: 'customer-1' },
      body: { cartId: 'cart-1', email: 'customer@example.com', fulfillmentMethod: 'pickup' },
    }, response);

    expect(response.statusCode).toBe(503);
    expect(response.body).toEqual(expect.objectContaining({ code: 'payment_intent_unavailable' }));
    expect(cancel).toHaveBeenCalledWith('pi-replay');
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE marketplace_transactions/.test(sql))).toBe(true);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE marketplace_orders/.test(sql))).toBe(true);
    expect(stripeMock.paymentIntents.create).not.toHaveBeenCalled();
  } finally {
    if (previousCancel) stripeMock.paymentIntents.cancel = previousCancel;
    else delete stripeMock.paymentIntents.cancel;
  }
});

test('snapshots the cart-helper referrer program onto the order line at checkout', async () => {
  // AFF-01 / G15-N1: a Home Depot product in a cart built by a helper
  // for the buyer resolves to the HELPER's active home_depot program
  // (the referrer), never the buyer's own program.
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: 'cart-1', helper_id: 'helper-1' }] }) // cart
    .mockResolvedValueOnce({ rows: [{
      product_id: 'product-1', price_cents: 2500, quantity: 1, quantity_available: 3,
      is_active: true, is_available: true, source: 'homedepot',
      affiliate_url: 'https://homedepot.example/widget', business_product_id: null, source_business_id: 7, pickup_business_name: 'All Car', pickup_street: '1525 E Home Rd', pickup_city: 'Springfield', pickup_state: 'OH', pickup_zip: '45503', pickup_country: 'US', pickup_phone: null, pickup_hours: [],
    }] }) // items
    .mockResolvedValueOnce({ rows: [] }) // bonus config (slice D quote)
    .mockResolvedValueOnce({ rows: [{ vested: 0, pending: 0 }] }) // bonus balance lots
    .mockResolvedValueOnce({ rows: [] }) // bonus account
      .mockResolvedValueOnce({ rows: [] }) // main Credit balance (D-3166)
      .mockResolvedValueOnce({ rows: [{ related: true }] }) // cashback related-party check
    .mockResolvedValueOnce({ rows: [] }) // advisory lock
    .mockResolvedValueOnce({ rows: [] }) // reusable pending order
    .mockResolvedValueOnce({ rows: [{ id: 80, cart_id: 'cart-1', status: 'pending' }] }) // order
    .mockResolvedValueOnce({ rows: [{ program_id: 55, referrer_id: 'helper-1', program_type: 'home_depot' }] }) // cart-helper programs
    .mockResolvedValueOnce({ rows: [] }) // signup attribution lookup
    .mockResolvedValueOnce({ rows: [] }) // order item
    .mockResolvedValueOnce({ rows: [{ order_id: 1 }] }) // stock reservation row first (LOW 6)
    .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // stock reserve update (MK-02)
    .mockResolvedValueOnce({ rows: [] }); // transaction record
  stripeMock.paymentIntents.create.mockResolvedValueOnce({ id: 'pi-snap-1', client_secret: 'secret', status: 'requires_payment_method' });

  const response = res();
  await controller.createPaymentIntent({
    user: { id: 'customer-1' },
    body: { cartId: 'cart-1', email: 'customer@example.com', fulfillmentMethod: 'pickup' },
  }, response);

  expect(response.statusCode).toBe(200);
  const itemInsert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO marketplace_order_items/.test(sql));
  expect(itemInsert).toBeTruthy();
  expect(itemInsert[1]).toEqual([80, 'product-1', 1, 2500, 2500, 'helper-1', 55, 'referrer', null]);
});

test('snapshots NULL when no referrer attribution exists', async () => {
  // AFF-01: same Home Depot line in the buyer's own cart with no
  // referral attribution — the line snapshots NULL instead of
  // attributing the purchase to the buyer's own program.
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: 'cart-1' }] }) // cart
    .mockResolvedValueOnce({ rows: [{
      product_id: 'product-1', price_cents: 2500, quantity: 1, quantity_available: 3,
      is_active: true, is_available: true, source: 'homedepot',
      affiliate_url: 'https://homedepot.example/widget', business_product_id: null, source_business_id: 7, pickup_business_name: 'All Car', pickup_street: '1525 E Home Rd', pickup_city: 'Springfield', pickup_state: 'OH', pickup_zip: '45503', pickup_country: 'US', pickup_phone: null, pickup_hours: [],
    }] }) // items
    .mockResolvedValueOnce({ rows: [] }) // bonus config (slice D quote)
    .mockResolvedValueOnce({ rows: [{ vested: 0, pending: 0 }] }) // bonus balance lots
    .mockResolvedValueOnce({ rows: [] }) // bonus account
      .mockResolvedValueOnce({ rows: [] }) // main Credit balance (D-3166)
      .mockResolvedValueOnce({ rows: [{ related: true }] }) // cashback related-party check
    .mockResolvedValueOnce({ rows: [] }) // advisory lock
    .mockResolvedValueOnce({ rows: [] }) // reusable pending order
    .mockResolvedValueOnce({ rows: [{ id: 81, cart_id: 'cart-1', status: 'pending' }] }) // order
    .mockResolvedValueOnce({ rows: [] }) // signup attribution: none
    .mockResolvedValueOnce({ rows: [] }) // order item
    .mockResolvedValueOnce({ rows: [{ order_id: 1 }] }) // stock reservation row first (LOW 6)
    .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // stock reserve update (MK-02)
    .mockResolvedValueOnce({ rows: [] }); // transaction record
  stripeMock.paymentIntents.create.mockResolvedValueOnce({ id: 'pi-snap-2', client_secret: 'secret', status: 'requires_payment_method' });

  const response = res();
  await controller.createPaymentIntent({
    user: { id: 'customer-1' },
    body: { cartId: 'cart-1', email: 'customer@example.com', fulfillmentMethod: 'pickup' },
  }, response);

  expect(response.statusCode).toBe(200);
  const itemInsert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO marketplace_order_items/.test(sql));
  expect(itemInsert).toBeTruthy();
  expect(itemInsert[1]).toEqual([81, 'product-1', 1, 2500, 2500, null, null, null, null]);
});
