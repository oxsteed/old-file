'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const { errorHandler } = require('../middleware/errorHandler');
// Use real transaction wrapper (DB remains mocked) to verify rollback.
jest.unmock('../utils/transaction');
const products = require('../controllers/marketplaceProductsController');
const carts = require('../controllers/shoppingCartsController');

const productRows = [
  { id: 'usd', price_cents: 1234, currency: 'USD', is_available: true },
  { id: 'jpy', price_cents: 1234, currency: 'JPY', is_available: true },
  { id: 'kwd', price_cents: 1234, currency: 'KWD', is_available: true },
  { id: 'unknown', price_cents: null, currency: null, is_available: true },
];
const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = { id: 'owner' }; next(); });
app.get('/api/marketplace/products/browse', products.browseProducts);
app.get('/api/marketplace/products/search', products.searchProducts);
app.get('/api/marketplace/products/recommended', products.getRecommendedProducts);
app.get('/api/marketplace/products/by-skill/:skillId', products.getBySkill);
app.get('/api/marketplace/products/:productId/related', products.getRelatedProducts);
app.get('/api/marketplace/products/:productId/frequently-bought', products.getFrequentlyBoughtWith);
app.get('/api/marketplace/products/:productId', products.getProductDetail);
app.post('/api/carts', carts.createCart);
app.post('/api/carts/:cartId/items', carts.addItem);
app.use(errorHandler);

const uri = '/api/marketplace/products/';
beforeEach(() => { resetMocks(); jest.clearAllMocks(); });

function mockProducts() {
  mockQuery.mockImplementation(async (sql, params = []) => {
    if (sql.includes('SELECT DISTINCT sl.id')) return { rows: [{ id: 1 }] };
    const currency = sql.match(/UPPER\(mp.currency\) = \$(\d+)/);
    const min = sql.match(/mp.price_cents >= \$(\d+)/);
    const max = sql.match(/mp.price_cents <= \$(\d+)/);
    let rows = productRows.filter((p) => (!currency || p.currency === params[Number(currency[1]) - 1])
      && (!min || p.price_cents !== null && p.price_cents >= params[Number(min[1]) - 1])
      && (!max || p.price_cents !== null && p.price_cents <= params[Number(max[1]) - 1]));
    if (sql.includes('COUNT(DISTINCT mp.id) as total')) return { rows: [{ total: String(rows.length) }] };
    // Project exact money fields only when selected by the real query.
    if (!/mp\.currency\b/.test(sql)) rows = rows.map(({ currency: _omitted, ...row }) => row);
    return { rows };
  });
}

test.each(['browse', 'search?q=drill', 'recommended', 'by-skill/12', 'usd/related', 'usd/frequently-bought'])(
  'product DTO %s returns stored currency including unknown and existing availability',
  async (path) => {
    mockProducts();
    const response = await request(app).get(uri + path).expect(200);
    expect(response.body.data.map((p) => p.currency)).toEqual(['USD', 'JPY', 'KWD', null]);
    expect(response.body.data.map((p) => p.price_cents)).toEqual([1234, 1234, 1234, null]);
    expect(response.body.data.every((p) => p.is_available === true)).toBe(true);
  }
);

test.each([
  ['browse', 'USD', 1234], ['browse', 'JPY', 1234], ['search', 'KWD', 1234],
])('explicit %s %s scope uses exact minor units on both list and total', async (endpoint, currency, minor) => {
  mockProducts();
  const query = { currency, minPriceMinor: String(minor), maxPriceMinor: String(minor), sortBy: 'price_asc', skillIds: '1,2', category: 'tools' };
  if (endpoint === 'search') query.q = 'drill';
  const response = await request(app).get(uri + endpoint).query(query).expect(200);
  expect(response.body.data.map((p) => p.currency)).toEqual([currency]);
  expect(response.body.pagination.total).toBe(1);
  const prefix = endpoint === 'search' ? ['drill'] : [];
  expect(mockQuery.mock.calls[0][1]).toEqual([...prefix, currency, minor, minor, [1, 2], '%tools%']);
  expect(mockQuery.mock.calls[1][1]).toEqual([...prefix, currency, minor, minor, [1, 2], '%tools%', 20, 0]);
  expect(mockQuery.mock.calls[1][0]).toMatch(/ORDER BY mp.price_cents ASC[^]*, mp.id ASC/);
  expect(mockQuery.mock.calls[1][0]).not.toMatch(/SELECT DISTINCT\s+mp.id/);
});

test.each(['browse', 'search'])('legacy %s keeps two-decimal price bounds and count/filter parity', async (endpoint) => {
  mockProducts();
  const query = { minPrice: '12.341', maxPrice: '12.349', sortBy: 'rating' };
  if (endpoint === 'search') query.q = 'drill';
  await request(app).get(uri + endpoint).query(query).expect(200);
  const prefix = endpoint === 'search' ? ['drill'] : [];
  expect(mockQuery.mock.calls[0][1]).toEqual([...prefix, 1235, 1234]);
  expect(mockQuery.mock.calls[1][1]).toEqual([...prefix, 1235, 1234, 20, 0]);
  expect(mockQuery.mock.calls[1][0]).not.toContain('UPPER(mp.currency)');
});

test('scoped minimum and maximum zero are real bounds; capped offset is stable with id tie', async () => {
  mockProducts();
  const response = await request(app).get(uri + 'browse').query({ currency: 'JPY', minPriceMinor: 0, maxPriceMinor: 0, limit: 200, page: 2 }).expect(200);
  expect(response.body.pagination).toMatchObject({ page: 2, limit: 100, total: 0 });
  expect(mockQuery.mock.calls[0][1]).toEqual(['JPY', 0, 0]);
  expect(mockQuery.mock.calls[1][1]).toEqual(['JPY', 0, 0, 100, 100]);
  expect(mockQuery.mock.calls[1][0]).toContain('ORDER BY mp.updated_at DESC, mp.id ASC');
});

test('max DB integer is representable exactly; currency-only sort retains native denomination', async () => {
  mockProducts();
  await request(app).get(uri + 'browse').query({ currency: 'KWD', maxPriceMinor: 2147483647 }).expect(200);
  expect(mockQuery.mock.calls[0][1]).toEqual(['KWD', 2147483647]);
  mockQuery.mockClear();
  const response = await request(app).get(uri + 'search').query({ q: 'drill', currency: 'JPY', sortBy: 'price_desc' }).expect(200);
  expect(response.body.data.map((p) => p.currency)).toEqual(['JPY']);
  expect(mockQuery.mock.calls[0][1]).toEqual(['drill', 'JPY']);
  expect(mockQuery.mock.calls[1][0]).toContain('ORDER BY mp.price_cents DESC NULLS LAST, relevance DESC, mp.name ASC, mp.id ASC');
});

test.each([
  { minPriceMinor: '1' },
  { currency: 'ZZZ', minPriceMinor: '1' },
  { currency: '', minPriceMinor: '1' },
  { currency: 'JPY', minPrice: '1' },
  { currency: 'KWD', minPriceMinor: '-1' },
  { currency: 'USD', minPriceMinor: '1.5' },
  { currency: 'USD', maxPriceMinor: '1e3' },
  { currency: 'USD', maxPriceMinor: '2147483648' },
  { currency: 'USD', minPriceMinor: '5', maxPriceMinor: '4' },
  { currency: 'USD', minPriceMinor: '' },
])('invalid currency/price scope %p fails before query', async (query) => {
  mockProducts();
  for (const endpoint of ['browse', 'search']) {
    await request(app).get(uri + endpoint).query({ q: 'drill', ...query }).expect(400);
  }
  expect(mockQuery).not.toHaveBeenCalled();
});

test('create returns actual stored default cart currency', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 'cart', currency: 'USD', status: 'draft' }] });
  const response = await request(app).post('/api/carts').send({ name: 'Cart' }).expect(201);
  expect(response.body.currency).toBe('USD');
  expect(mockQuery.mock.calls[0][0]).toMatch(/RETURNING[^]+currency/);
});

function mockCart(cart, product) {
  mockQuery.mockImplementation(async (sql, params = []) => {
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql.trim())) return { rows: [] };
    if (sql.includes('FROM shopping_carts')) return { rows: cart ? [cart] : [] };
    if (sql.includes('FROM marketplace_products')) return { rows: product ? [product] : [] };
    if (sql.includes('INSERT INTO shopping_cart_items')) return { rows: [{ id: 'line', product_id: params[1], quantity: params[2], unit_price_cents: params[3], notes: params[4] }] };
    throw new Error('Unexpected SQL');
  });
}
const add = () => request(app).post('/api/carts/cart/items').send({ productId: 'product', quantity: 2, notes: ' note ' });
const writes = () => mockQuery.mock.calls.filter(([sql]) => sql.includes('INSERT INTO shopping_cart_items'));

test.each([['USD', 0], ['JPY', 1234], ['KWD', 1234], ['USD', 2147483647]])(
  'same known %s cart/product price %p snapshots exact integer and retains existing status policy',
  async (currency, price) => {
    mockCart({ id: 'cart', currency, status: 'shared' }, { id: 'product', currency, price_cents: price });
    const response = await add().expect(201);
    expect(response.body).toMatchObject({ unit_price_cents: price, quantity: 2, notes: 'note' });
    expect(mockQuery.mock.calls.find(([sql]) => sql.includes('FROM shopping_carts'))[1]).toEqual(['cart', 'owner']);
    expect(mockQuery.mock.calls.find(([sql]) => sql.includes('FROM marketplace_products'))[0]).toMatch(/is_active = TRUE AND is_available = TRUE FOR SHARE/);
    expect(writes()[0][1]).toEqual(['cart', 'product', 2, price, 'note']);
  }
);

test.each([
  ['USD', 'JPY', 1234, 'cart_currency_mismatch'],
  [null, 'USD', 1234, 'cart_currency_unavailable'],
  ['USD', null, 1234, 'cart_currency_unavailable'],
  ['ZZZ', 'ZZZ', 1234, 'cart_currency_unavailable'],
  ['USD', 'USD', null, 'product_price_unavailable'],
  ['USD', 'USD', -1, 'product_price_unavailable'],
  ['USD', 'USD', 1.5, 'product_price_unavailable'],
  ['USD', 'USD', 'bad', 'product_price_unavailable'],
  ['USD', 'USD', 2147483648, 'product_price_unavailable'],
])('invalid cart/product currency or price (%p/%p/%p) never writes', async (cartCurrency, productCurrency, price, code) => {
  mockCart({ id: 'cart', currency: cartCurrency }, { id: 'product', currency: productCurrency, price_cents: price });
  const response = await add().expect(409);
  expect(response.body.code).toBe(code);
  expect(writes()).toHaveLength(0);
  expect(mockQuery.mock.calls.some(([sql]) => sql === 'ROLLBACK')).toBe(true);
});

test('foreign cart and unavailable product fail before snapshot write', async () => {
  mockCart(null, { id: 'product', currency: 'USD', price_cents: 1 });
  await add().expect(404);
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('FROM marketplace_products'))).toBe(false);
  expect(writes()).toHaveLength(0);
  resetMocks();
  mockCart({ id: 'cart', currency: 'USD' }, null);
  await add().expect(404);
  expect(writes()).toHaveLength(0);
});
