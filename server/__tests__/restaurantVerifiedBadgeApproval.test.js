'use strict';

jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../services/oxsteedCreditPendingActionService', () => ({
  requestPendingAction: jest.fn(),
}));
jest.mock('../services/businessAuditLog', () => ({
  logBusinessAction: jest.fn().mockResolvedValue(undefined),
  listBusinessAudit: jest.fn(),
}));
jest.mock('../services/restaurantTombstoneService', () => ({ suspendRestaurantsForBusiness: jest.fn() }));

const { mockQuery, resetMocks } = require('./setup');
const { requestPendingAction } = require('../services/oxsteedCreditPendingActionService');
const audit = require('../services/auditService');
const { executeBadgeGrant } = require('../services/restaurantVerifiedBadgeService');
const controller = require('../controllers/adminRestaurantController');

function makeRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}

describe('R-7: verified-restaurant badge needs two distinct admins', () => {
  beforeEach(() => {
    resetMocks();
    jest.clearAllMocks();
  });

  test('granting the badge queues a pending action instead of flipping the flag', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 5, is_verified: false, updated_at: '2026-12-01T00:00:00Z' }] });
    requestPendingAction.mockResolvedValueOnce({ executed: false, pendingAction: { id: 'pa-1' }, replayed: false });
    const res = makeRes();
    const next = jest.fn();
    await controller.verifyRestaurant({ params: { id: '5' }, body: { verified: true }, user: { id: 'admin-1' }, get: () => undefined }, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(202);
    expect(res.body.pendingAction).toEqual({ id: 'pa-1' });
    expect(requestPendingAction).toHaveBeenCalledWith(expect.objectContaining({
      actionType: 'restaurant_verified_badge_grant',
      requestedBy: 'admin-1',
      payload: { restaurantId: 5, requesterUserId: 'admin-1' },
    }));
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE food_restaurants SET is_verified/.test(sql))).toBe(false);
  });

  test('removing the badge stays a direct audited action', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 5, is_verified: true }] })
      .mockResolvedValueOnce({ rows: [{ id: 5, is_verified: false }] });
    const res = makeRes();
    await controller.verifyRestaurant({ params: { id: '5' }, body: { verified: false }, user: { id: 'admin-1' }, get: () => undefined }, res, jest.fn());
    expect(res.statusCode).toBe(200);
    expect(requestPendingAction).not.toHaveBeenCalled();
    expect(res.body.restaurant.is_verified).toBe(false);
  });

  test('executor flips the flag only for a different admin and audits in the checker transaction', async () => {
    const client = { query: jest.fn() };
    client.query
      .mockResolvedValueOnce({ rows: [{ id: 5, display_name: 'Casa', status: 'active', is_verified: false }] })
      .mockResolvedValueOnce({});
    const result = await executeBadgeGrant({
      client, payload: { restaurantId: 5, requesterUserId: 'admin-1' }, actorUserId: 'admin-2', requestIp: '127.0.0.1',
    });
    expect(result).toEqual({ restaurantId: 5, verified: true, alreadyVerified: false });
    expect(client.query.mock.calls[1][0]).toMatch(/UPDATE food_restaurants SET is_verified = TRUE/);
    expect(audit.logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      adminId: 'admin-2', action: 'restaurant_verified', client, throwOnError: true,
    }));
  });

  test('executor refuses the requester as checker and suspended restaurants', async () => {
    const client = { query: jest.fn() };
    await expect(executeBadgeGrant({
      client, payload: { restaurantId: 5, requesterUserId: 'admin-1' }, actorUserId: 'admin-1',
    })).rejects.toMatchObject({ statusCode: 403, code: 'restaurant_badge_self_approval' });
    expect(client.query).not.toHaveBeenCalled();
    client.query.mockResolvedValueOnce({ rows: [{ id: 5, display_name: 'Casa', status: 'suspended', is_verified: false }] });
    await expect(executeBadgeGrant({
      client, payload: { restaurantId: 5, requesterUserId: 'admin-1' }, actorUserId: 'admin-2',
    })).rejects.toMatchObject({ statusCode: 409, code: 'restaurant_badge_suspended' });
  });

  test('the executor is registered as an oversight action', () => {
    const registered = [];
    require('../services/restaurantVerifiedBadgeService').registerOversightActions((type) => registered.push(type));
    expect(registered).toEqual(['restaurant_verified_badge_grant']);
    const { MODULES } = require('../services/creditCompliance/oversightActions');
    expect(MODULES).toContain('../../services/restaurantVerifiedBadgeService');
  });
});
