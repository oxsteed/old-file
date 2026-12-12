'use strict';
// Group 7 slice 3: B-6 / F-A6 route finance legs. Middleware is stubbed to
// the real contracts: requireBusinessAccess attaches business/role/permissions,
// requireFinanceRead 403s without a finance read code (owner always passes).
jest.mock('../middleware/auth', () => ({
  authenticate: (req, res, next) => { req.user = { id: req.get('x-user') || 'u1' }; next(); },
}));
jest.mock('../middleware/rejectImpersonated', () => ({
  rejectImpersonated: (req, res, next) => next(),
}));
jest.mock('../middleware/requireBusinessAccess', () => ({ minRole }) => (req, res, next) => {
  const role = req.get('x-role') || 'manager';
  const rank = { employee: 1, manager: 2, owner: 3 };
  if (rank[role] < (rank[minRole] || 1)) return res.status(403).json({ code: 'business_role_required' });
  req.business = { id: req.params.businessId };
  req.businessRole = role;
  req.permissions = new Set((req.get('x-perms') || '').split(',').filter(Boolean));
  return next();
});
jest.mock('../middleware/requirePermission', () => () => (req, res, next) => next());
jest.mock('../middleware/requireBusinessFinance', () => ({
  FINANCE_READ_CODES: ['invoices.view', 'payments.view', 'payouts.view'],
  requireFinanceRead: () => (req, res, next) => {
    const codes = ['invoices.view', 'payments.view', 'payouts.view'];
    if (req.businessRole === 'owner' || codes.some(c => req.permissions?.has(c))) return next();
    return res.status(403).json({ code: 'business_finance_read_required' });
  },
}));
jest.mock('../services/permissionsService', () => ({
  hasAny: (set, codes) => codes.some(c => set.has(c)),
}));
jest.mock('../services/propertyManager/portfolioService', () => ({
  portfolio: jest.fn(async () => ({ properties: [] })),
  profile: jest.fn(async () => ({})),
  portfolioExport: jest.fn(async () => ({ body: { ok: true } })),
  handoverExport: jest.fn(async () => ({ ok: true })),
}));
jest.mock('../services/propertyManager/workService', () => ({
  quotes: jest.fn(async () => ({ quotes: [] })),
  vendors: jest.fn(async () => ({ vendors: [] })),
  workOrders: jest.fn(async () => ({ work_orders: [] })),
}));
jest.mock('../services/propertyManager/upkeepService', () => ({
  reserveMovements: jest.fn(async () => ({ movements: [] })),
  addReserveMovement: jest.fn(async () => ({ id: 'm1' })),
}));

const express = require('express');
const request = require('supertest');
const portfolio = require('../services/propertyManager/portfolioService');
const { router } = require('../routes/propertyManager');

const app = express();
app.use(express.json());
app.use('/api/businesses', router);
const B = '/api/businesses/7/properties';
const mgr = { 'x-role': 'manager' };
const mgrFin = { 'x-role': 'manager', 'x-perms': 'invoices.view' };
const emp = { 'x-role': 'employee', 'x-perms': 'invoices.view' };

beforeEach(() => jest.clearAllMocks());

describe('B-6 finance-gated routes', () => {
  const gated = [
    ['get', `${B}/p/p1/reserve`],
    ['post', `${B}/p/p1/reserve`],
    ['get', `${B}/export`],
    ['get', `${B}/p/p1/handover`],
    ['get', `${B}/requests/r1/quotes`],
    ['get', `${B}/work-orders`],
  ];
  test.each(gated)('%s %s refuses a finance-denied manager, allows finance read', async (method, url) => {
    const denied = await request(app)[method](url).set(mgr).send({});
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('business_finance_read_required');
    const allowed = await request(app)[method](url).set(mgrFin).send({});
    expect(allowed.status).toBeLessThan(300);
  });

  test('vendor directory is admin-only, not any employee, and needs no finance code', async () => {
    expect((await request(app).get(`${B}/vendors`).set(emp)).status).toBe(403);
    expect((await request(app).get(`${B}/vendors`).set(mgr)).status).toBe(200);
  });
});

describe('portfolio finance flag wiring for the service strip', () => {
  test('portfolio and profile receive hasFinanceRead from permissions, not the query string', async () => {
    await request(app).get(`${B}?hasFinanceRead=true`).set(mgr).expect(200);
    expect(portfolio.portfolio.mock.calls[0][3]).toMatchObject({ hasFinanceRead: false });
    await request(app).get(B).set(mgrFin).expect(200);
    expect(portfolio.portfolio.mock.calls[1][3]).toMatchObject({ hasFinanceRead: true });
    await request(app).get(`${B}/p/p1?hasFinanceRead=true`).set(mgr).expect(200);
    expect(portfolio.profile.mock.calls[0][4]).toMatchObject({ hasFinanceRead: false });
    await request(app).get(`${B}/p/p1`).set({ 'x-role': 'owner' }).expect(200);
    expect(portfolio.profile.mock.calls[1][4]).toMatchObject({ hasFinanceRead: true });
  });

  test('export and handover receive canReadFinance and userId', async () => {
    await request(app).get(`${B}/export`).set(mgrFin).expect(200);
    expect(portfolio.portfolioExport.mock.calls[0][1]).toMatchObject({ canReadFinance: true, userId: 'u1' });
    await request(app).get(`${B}/p/p1/handover`).set(mgrFin).expect(200);
    expect(portfolio.handoverExport.mock.calls[0][2]).toMatchObject({ canReadFinance: true, userId: 'u1' });
  });
});
