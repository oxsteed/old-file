'use strict';

// Substitute only the authenticated session, upstream lookups and database.
// Keep the real scope, product permission, Logistics and country middleware.
jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../middleware/auth', () => ({
  requireAuth: (req, res, next) => req.user ? next() : res.sendStatus(401),
}));
jest.mock('../services/scopeModel', () => ({ resolveBusinessAccess: jest.fn() }));
jest.mock('../services/permissionsService', () => ({ getEffectivePermissions: jest.fn() }));

const express = require('express');
const request = require('supertest');
const countryDb = require('../db');
const { resolveBusinessAccess } = require('../services/scopeModel');
const { getEffectivePermissions } = require('../services/permissionsService');
const router = require('../staging/wms/merchantStockRouter');

const owner = '00000000-0000-4000-8000-000000000001';
const custody = '00000000-0000-4000-8000-000000000002';
const product = '00000000-0000-4000-8000-000000000003';
const variant = '00000000-0000-4000-8000-000000000004';
const path = `/2/products/${product}/variants/${variant}/warehouse/${custody}`;
const reader = { query: jest.fn() };
const app = express();
let viewer;
app.use(express.json());
app.use((req, res, next) => {
  req.user = viewer;
  req.isImpersonated = viewer?.impersonated;
  next();
});
app.use(router(reader));
app.use((err, req, res, next) => res.status(err.status || 500).json({ code: err.code }));

beforeEach(() => {
  jest.resetAllMocks();
  viewer = { id: owner, role: 'customer', logistics_role: 'business_buyer' };
  resolveBusinessAccess.mockResolvedValue({ id: 2, effective_role: 'owner', owner_id: owner });
  getEffectivePermissions.mockResolvedValue({ permissions: new Set(['products.view']) });
  countryDb.query.mockResolvedValue({ rows: [{ country: 'ht' }] });
  reader.query.mockResolvedValue({ rows: [] });
});

test('only a signed-in owner with product access can reach the comparison', async () => {
  viewer.impersonated = true;
  await request(app).get(path).expect(403);
  viewer.impersonated = false;
  resolveBusinessAccess.mockResolvedValueOnce({ id: 2, effective_role: 'manager' });
  await request(app).get(path).expect(403);
  getEffectivePermissions.mockResolvedValueOnce({ permissions: new Set() });
  await request(app).get(path).expect(403);
  viewer = null;
  await request(app).get(path).expect(401);
  expect(reader.query).not.toHaveBeenCalled();
});

test('ignore a spoofed country header and reject supplied scope or quantities', async () => {
  countryDb.query.mockResolvedValueOnce({ rows: [] });
  await request(app).get(path).set('x-buyer-country', 'HT').expect(428);
  await request(app).get(path + '?country=HT').expect(400);
  await request(app).get(path).send({ reserved: 1 }).expect(400);
  await request(app).get(path.replace('/2/', '/3/')).expect(404);
  await request(app).get(path.replace(variant, 'invalid')).expect(400);
  await request(app).post(path).send({}).expect(404);
  expect(reader.query).not.toHaveBeenCalled();
});

test('scope is restricted to the verified owner, business and country on file', async () => {
  const response = await request(app).get(path).set('x-buyer-country', 'US').expect(404);
  expect(response.body).toEqual({ code: 'wms_scope' });
  expect(response.headers['cache-control']).toMatch(/no-store/);
  expect(reader.query).toHaveBeenCalledWith(expect.any(String), [custody, owner, 'HT', 2, product, variant]);
});

test.each(['42P01', '42501', '42703', '42883'])('staging dependency %s cannot look like empty stock', async code => {
  reader.query.mockRejectedValueOnce({ code, detail: 'synthetic private detail' });
  const response = await request(app).get(path).expect(503);
  expect(response.body).toEqual({ code: 'wms_pending' });
});

test('large balances stay exact and invalid physical totals are refused', async () => {
  const row = { warehouse_id: 1, country: 'HT', base_uom: 'EA', version: 1, on_hand: '9007199254740993',
    reserved: '1', picked: '1', eligible: '9007199254740992', catalog_units: '0', catalog_reserved: '0' };
  reader.query.mockResolvedValueOnce({ rows: [row] });
  const response = await request(app).get(path).expect(200);
  expect(response.body.data.warehouse.eligible).toBe('9007199254740992');
  expect(response.headers['cache-control']).toMatch(/no-store/);
  for (const patch of [{ picked: '2' }, { eligible: '9007199254740993' }, { reserved: '-1' }]) {
    reader.query.mockResolvedValueOnce({ rows: [{ ...row, ...patch }] });
    await request(app).get(path).expect(409);
  }
});
