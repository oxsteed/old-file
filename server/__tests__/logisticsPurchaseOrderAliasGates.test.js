'use strict';

// Exercise the actual two route stacks with a synthetic authenticated actor,
// real grant/TOTP/fresh-auth middleware, mock DB and mock purchase-order sink.
// No database, payment provider or production request is made.
const { mockQuery, resetMocks } = require('./setup');
jest.mock('../middleware/auth', () => ({
  ...jest.requireActual('../middleware/auth'),
  requireAuth: (req, res, next) => req.user ? next() : res.status(401).json({ error: 'unauthenticated' }),
}));
jest.mock('../services/purchaseOrderService', () => ({
  ...jest.requireActual('../services/purchaseOrderService'),
  transitionStatus: jest.fn(async (id, status) => ({ id, status })),
}));

const express = require('express');
const request = require('supertest');
const publicRouter = require('../routes/logistics');
const adminRouter = require('../routes/logisticsAdmin');
const poService = require('../services/purchaseOrderService');

const PURCHASING = '/api/logistics/orders/11/status';
const ADMIN = '/api/admin/logistics/purchase-orders/11/status';
const ACTORS = {
  admin: { id: 'fixture-admin', role: 'admin' },
  operator: { id: 'fixture-operator', role: 'employee', logistics_role: 'logistics_coordinator' },
  buyer: { id: 'fixture-buyer', role: 'customer', logistics_role: 'individual_buyer' },
  super: { id: 'fixture-super', role: 'super_admin' },
};
function app(actor) {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => { req.user = actor; next(); });
  server.use('/api/logistics', publicRouter);
  server.use('/api/admin/logistics', adminRouter);
  server.use((err, _req, res, _next) => {
    res.status(err.statusCode || err.status || 500).json({ error: err.message, code: err.code });
  });
  return server;
}
function mockPolicy({ grant = false, totp = true, evidence = null } = {}) {
  let unspent = evidence;
  mockQuery.mockImplementation(async (sql, args = []) => {
    if (sql.includes('COALESCE(totp_enabled')) return { rows: [{ totp_enabled: totp }] };
    if (args[1] === 'logistics.procurement') {
      return { rows: grant === true ? [{ region_id: null }] : grant === 'regional' ? [{ region_id: 7 }] : [] };
    }
    if (sql.includes('WITH candidate AS') && sql.includes('logistics_fresh_auth_events')) {
      if (unspent && unspent.user === args[0] && unspent.purpose === args[1]) {
        unspent = null;
        return { rows: [{ completed_at: new Date(), auth_hash: 'synthetic-proof', method: 'totp' }] };
      }
      return { rows: [] };
    }
    return { rows: [] };
  });
}
const proof = (actor = ACTORS.admin, purpose = 'logistics_po_approve') => ({ user: actor.id, purpose });
beforeEach(() => { resetMocks(); jest.clearAllMocks(); });

describe('PO money transition policy on both route aliases', () => {
  test.each([PURCHASING, ADMIN])('ordinary admin without global grant denied before sink: %s', async route => {
    mockPolicy({ evidence: proof() });
    const res = await request(app(ACTORS.admin)).patch(route).send({ status: 'approved' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('logistics_procurement_forbidden');
    expect(poService.transitionStatus).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes('WITH candidate AS'))).toBe(false);
  });
  test.each(['approved', 'placed_with_supplier'])('internal operator without platform-admin role cannot release: %s', async status => {
    mockPolicy({ grant: true, evidence: proof(ACTORS.operator) });
    const res = await request(app(ACTORS.operator)).patch(PURCHASING).send({ status });
    expect(res.status).toBe(403);
    expect(poService.transitionStatus).not.toHaveBeenCalled();
  });
  test.each([PURCHASING, ADMIN])('regional grant is not global: %s', async route => {
    mockPolicy({ grant: 'regional', evidence: proof() });
    const res = await request(app(ACTORS.admin)).patch(route).send({ status: 'placed_with_supplier' });
    expect(res.status).toBe(403);
    expect(poService.transitionStatus).not.toHaveBeenCalled();
  });
  test.each([PURCHASING, ADMIN])('TOTP disabled fails even with grant: %s', async route => {
    mockPolicy({ grant: true, totp: false, evidence: proof() });
    const res = await request(app(ACTORS.admin)).patch(route).send({ status: 'approved' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('admin_2fa_required');
    expect(poService.transitionStatus).not.toHaveBeenCalled();
  });
  test.each([PURCHASING, ADMIN])('different purpose does not authorize PO action: %s', async route => {
    mockPolicy({ grant: true, evidence: proof(ACTORS.admin, 'logistics_refund_approve') });
    const res = await request(app(ACTORS.admin)).patch(route).send({ status: 'approved' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('fresh_auth_required');
    expect(poService.transitionStatus).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls.some(([, args]) => args?.[1] === 'logistics_po_approve')).toBe(true);
  });
  test.each(['approved', 'placed_with_supplier'])('same-purpose proof is single-use across aliases: %s', async status => {
    mockPolicy({ grant: true, evidence: proof() });
    const server = app(ACTORS.admin);
    const result = await request(server).patch(PURCHASING).send({ status, notes: 'synthetic approval' });
    expect(result.status).toBe(200);
    expect(poService.transitionStatus).toHaveBeenCalledWith('11', status, ACTORS.admin.id, { notes: 'synthetic approval', approvedBy: ACTORS.admin.id });
    const replay = await request(server).patch(ADMIN).send({ status });
    expect(replay.status).toBe(401);
    expect(poService.transitionStatus).toHaveBeenCalledTimes(1);
  });
  test('super-admin bypasses only grant; still needs fresh proof', async () => {
    mockPolicy({ evidence: null });
    expect((await request(app(ACTORS.super)).patch(PURCHASING).send({ status: 'approved' })).status).toBe(401);
    expect(poService.transitionStatus).not.toHaveBeenCalled();
    mockPolicy({ evidence: proof(ACTORS.super) });
    expect((await request(app(ACTORS.super)).patch(PURCHASING).send({ status: 'approved' })).status).toBe(200);
    expect(poService.transitionStatus).toHaveBeenCalledTimes(1);
  });
  test('same capability remains required for non-money target; authorized logistics coordinator retains access', async () => {
    mockPolicy();
    expect((await request(app(ACTORS.buyer)).patch(PURCHASING).send({ status: 'quoted' })).status).toBe(403);
    expect((await request(app(ACTORS.operator)).patch(PURCHASING).send({ status: 'quoted' })).status).toBe(200);
    expect(poService.transitionStatus).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls.some(([, args]) => args?.[1] === 'logistics.procurement' || args?.[1] === 'logistics_po_approve')).toBe(false);
  });
  test.each(['APPROVED', ['approved']])('money-like target %p cannot bypass the gate', async status => {
    mockPolicy({ grant: true });
    const res = await request(app(ACTORS.admin)).patch(PURCHASING).send({ status });
    expect(res.status).toBe(401);
    expect(poService.transitionStatus).not.toHaveBeenCalled();
  });
});
