'use strict';

jest.mock('../db', () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock('../services/logisticsAuditService', () => ({ logLogisticsAction: jest.fn() }));
jest.mock('../services/logisticsTransitionGuards', () => ({ registerLogisticsGuards: jest.fn() }));
jest.mock('../services/logisticsAccessService', () => ({ evaluateAccess: jest.fn().mockResolvedValue({ allowed: true }) }));
jest.mock('../services/logisticsPricingService', () => ({ calculateLandedCost: jest.fn() }));
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn() }));

const pool = require('../db');
const service = require('../services/pooledOrderService');

beforeEach(() => { pool.query.mockReset(); pool.connect.mockReset(); });

test('owner receives only their saved editable costs, including zero and null', async () => {
  pool.query.mockResolvedValueOnce({ rows: [{ id: 17, organizer_user_id: 'owner' }] })
    .mockResolvedValueOnce({ rows: [{ unit_product_cost_usd: '0.0000', unit_freight_est_usd: null }] })
    .mockResolvedValueOnce({ rows: [{ id: 9, committed_qty: 3 }] })
    .mockResolvedValueOnce({ rows: [] });
  const result = await service.getPooledOrder(17, { viewerUserId: 'owner' });
  expect(result).toMatchObject({ unit_product_cost_usd: '0.0000', unit_freight_est_usd: null, participants: [{ id: 9, committed_qty: 3 }] });
  expect(pool.query.mock.calls[1]).toEqual([expect.stringContaining('WHERE id = $1 AND organizer_user_id = $2'), [17, 'owner']]);
  expect(pool.query.mock.calls[2][0]).not.toContain('SELECT *');
});

test.each([null, 'other-user'])('public/foreign viewer %p does not receive private pricing', async (viewerUserId) => {
  pool.query.mockResolvedValueOnce({ rows: [{ id: 17, organizer_user_id: 'owner' }] })
    .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });
  const result = await service.getPooledOrder(17, { viewerUserId });
  expect(result).not.toHaveProperty('unit_product_cost_usd');
  expect(result).not.toHaveProperty('unit_freight_est_usd');
  expect(pool.query.mock.calls.some(([sql]) => sql.includes('SELECT unit_product_cost_usd'))).toBe(false);
  expect(pool.query.mock.calls[0][0]).not.toContain('po.*');
});

test.each([[0, 0], [null, 0.30], [undefined, 0.30], [0.55, 0.55]])('create preserves explicit deposit %p or defaults only missing value', async (input, expected) => {
  pool.query.mockResolvedValueOnce({ rows: [{ id: 3, requires_business_verification: false }] })
    .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ id: 17 }] });
  await service.createPooledOrder({ title: 'Test', lane_id: 3, target_moq: 5, deposit_pct: input }, 'owner', { userCountry: 'US', userRole: 'organizer' });
  const insert = pool.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO pooled_orders'));
  expect(insert[1][19]).toBe(expected);
});

function joinFixture(order) {
  const client = { release: jest.fn(), query: jest.fn(async (sql) => {
    if (sql.includes('SELECT * FROM pooled_orders')) return { rows: [order] };
    if (sql.includes('INSERT INTO pooled_order_participants')) return { rows: [{ id: 29 }] };
    return { rows: [] };
  }) };
  pool.connect.mockResolvedValue(client);
  return client;
}

test.each(['draft', 'pending_review', 'revisions_requested', 'rejected'])('does not pledge to an unpublished %s record even if status is open', async (approval_state) => {
  const client = joinFixture({ id: 17, approval_state, status: 'open' });
  await expect(service.joinPooledOrder(17, 'buyer', { committedQty: 2 })).rejects.toThrow('pooled_order_not_found');
  expect(client.query.mock.calls.map(([sql]) => sql)).toContain('ROLLBACK');
  expect(client.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO pooled_order_participants'))).toBe(false);
});

test('existing approved open campaign still accepts a pledge, preserving a zero deposit', async () => {
  const client = joinFixture({ id: 17, approval_state: 'approved', status: 'open', unit_landed_cost_usd: '20', deposit_pct: '0' });
  await expect(service.joinPooledOrder(17, 'buyer', { committedQty: 2 })).resolves.toEqual({ id: 29 });
  const insert = client.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO pooled_order_participants'));
  expect(insert[1][5]).toBe(40);
  expect(insert[1][6]).toBe(0);
  expect(client.query.mock.calls.map(([sql]) => sql)).toContain('COMMIT');
});
