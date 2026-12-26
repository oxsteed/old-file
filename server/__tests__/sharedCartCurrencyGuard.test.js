'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
jest.unmock('../utils/transaction');
const controller = require('../controllers/sharedCartsController');

function app(userId) {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => { if (userId) req.user = { id: userId }; next(); });
  a.post('/api/shared-carts/:shareToken/items', controller.addItemToSharedCart);
  a.post('/api/shared-carts/by-id/:sharedCartId/items', controller.addItemToSharedCart);
  return a;
}
const named = { id: 'share', cart_id: 'cart', can_modify: true, customer_id: 'customer', shared_by: 'sharer', expires_at: null };
const open = { ...named, customer_id: null };
const pathToken = '/api/shared-carts/test-token/items';
const pathId = '/api/shared-carts/by-id/share/items';

function fixture({ share = named, cart = { id: 'cart', currency: 'USD' }, product = { id: 'product', price_cents: 1234, currency: 'USD' }, failAudit = false } = {}) {
  mockQuery.mockImplementation(async (sql, params = []) => {
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql.trim())) return { rows: [] };
    if (sql.includes('FROM shared_carts sc')) return { rows: share ? [share] : [] };
    if (sql.includes('FROM shopping_carts')) return { rows: cart ? [cart] : [] };
    if (sql.includes('FROM marketplace_products')) return { rows: product ? [product] : [] };
    if (sql.includes('INSERT INTO shopping_cart_items')) return { rows: [{ id: 'line', product_id: params[1], quantity: params[2], unit_price_cents: params[3] }] };
    if (sql.includes('INSERT INTO shared_cart_views')) {
      if (failAudit) throw new Error('test event failure');
      return { rows: [] };
    }
    throw new Error('Unexpected query: ' + sql);
  });
}
const add = (user, uri = pathToken, quantity = 2) => request(app(user)).post(uri).send({ productId: 'product', quantity });
const inserts = () => mockQuery.mock.calls.filter(([sql]) => sql.includes('INSERT INTO shopping_cart_items'));
const events = () => mockQuery.mock.calls.filter(([sql]) => sql.includes('INSERT INTO shared_cart_views'));
beforeEach(() => { resetMocks(); jest.clearAllMocks(); });

test.each([
  ['USD', 'JPY', 1234, 'cart_currency_mismatch'],
  [null, 'USD', 1234, 'cart_currency_unavailable'],
  ['USD', null, 1234, 'cart_currency_unavailable'],
  ['ZZZ', 'ZZZ', 1234, 'cart_currency_unavailable'],
  ['USD', 'USD', null, 'product_price_unavailable'],
  ['USD', 'USD', -1, 'product_price_unavailable'],
  ['USD', 'USD', 1.5, 'product_price_unavailable'],
  ['USD', 'USD', 2147483648, 'product_price_unavailable'],
])('invalid cart/product denomination or price %p/%p/%p fails before item/event insertion', async (cartCurrency, productCurrency, price, code) => {
  fixture({ cart: { id: 'cart', currency: cartCurrency }, product: { id: 'product', currency: productCurrency, price_cents: price } });
  const res = await add('customer').expect(409);
  expect(res.body.code).toBe(code);
  expect(inserts()).toHaveLength(0);
  expect(events()).toHaveLength(0);
  expect(mockQuery.mock.calls.some(([sql]) => sql === 'ROLLBACK')).toBe(true);
});

test.each([
  ['named token customer', named, 'customer', pathToken, 'USD', 1234],
  ['named token sharer', named, 'sharer', pathToken, 'USD', 0],
  ['named by-id customer', named, 'customer', pathId, 'JPY', 1234],
  ['named by-id sharer', named, 'sharer', pathId, 'KWD', 1234],
  ['open token anonymous', open, null, pathToken, 'USD', 1234],
])('%s retains existing access and exact same-currency snapshot', async (_name, share, userId, uri, currency, price) => {
  fixture({ share, cart: { id: 'cart', currency, status: 'shared' }, product: { id: 'product', currency, price_cents: price } });
  const res = await add(userId, uri).expect(201);
  expect(res.body).toMatchObject({ id: 'line', quantity: 2, unit_price_cents: price });
  expect(inserts()[0][1]).toEqual(['cart', 'product', 2, price]);
  expect(events()[0][1]).toEqual(['share', userId]);
  const shareRead = mockQuery.mock.calls.find(([sql]) => sql.includes('FROM shared_carts sc'));
  expect(shareRead[0]).toMatch(/expires_at IS NULL OR sc.expires_at > NOW\(\)/);
  expect(shareRead[0]).toContain('FOR SHARE OF sc');
  const cartRead = mockQuery.mock.calls.find(([sql]) => sql.includes('FROM shopping_carts'));
  expect(cartRead[1]).toEqual(['cart']);
  expect(cartRead[0]).toContain('FOR UPDATE');
  expect(mockQuery.mock.calls.find(([sql]) => sql.includes('FROM marketplace_products'))[0]).toMatch(/is_active = TRUE AND mp.is_available = TRUE FOR SHARE/);
  expect(mockQuery.mock.calls.some(([sql]) => sql === 'COMMIT')).toBe(true);
});

test.each([
  ['unrelated named token', named, 'intruder', pathToken, 403],
  ['anonymous named token', named, null, pathToken, 403],
  ['readonly token', { ...named, can_modify: false }, 'customer', pathToken, 403],
  ['unrelated named id', named, 'intruder', pathId, 404],
  ['open link by id', open, 'sharer', pathId, 404],
  ['unauthenticated id', named, null, pathId, 401],
  ['expired or unknown token', null, 'customer', pathToken, 404],
])('%s denied before catalog/currency lookup or writes', async (_name, share, userId, uri, status) => {
  fixture({ share });
  await add(userId, uri).expect(status);
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('FROM shopping_carts') || sql.includes('FROM marketplace_products'))).toBe(false);
  expect(inserts()).toHaveLength(0);
  expect(events()).toHaveLength(0);
});

test('unknown cart or unavailable product remains 404 before writing', async () => {
  fixture({ cart: null });
  await add('customer').expect(404);
  expect(inserts()).toHaveLength(0);
  resetMocks();
  fixture({ product: null });
  await add('customer').expect(404);
  expect(inserts()).toHaveLength(0);
});

test('failed shared-cart event rolls back the item snapshot, not false failure after commit', async () => {
  fixture({ failAudit: true });
  await add('customer').expect(500);
  expect(inserts()).toHaveLength(1);
  expect(events()).toHaveLength(1);
  expect(mockQuery.mock.calls.some(([sql]) => sql === 'ROLLBACK')).toBe(true);
  expect(mockQuery.mock.calls.some(([sql]) => sql === 'COMMIT')).toBe(false);
});
