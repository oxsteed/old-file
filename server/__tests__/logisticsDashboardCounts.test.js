'use strict';

// Phase 2 (logistics refactor): dashboard count endpoints.
//  - GET /logistics/dashboard/counts?scope=... returns authoritative
//    workspace metrics instead of `limit: N` list derivations.
//  - GET /logistics/dashboard/warehouse-counts serves the admin/ops
//    warehouse dashboard.
// The database is mocked; assertions verify both the response shape and
// that non-admin callers are scoped to their own records.

jest.mock('../db', () => ({ query: jest.fn() }));

const express = require('express');
const request = require('supertest');
const db = require('../db');
const countsCtrl = require('../controllers/logisticsDashboardCountsController');
const warehouseCtrl = require('../controllers/logisticsWarehouseController');
const { requireLogisticsCapability } = require('../middleware/requireLogisticsAccess');
const stateMachine = require('../services/logisticsStateMachine');
const sourcingCtrl = require('../controllers/logisticsSourcingController');
const permissionsService = require('../services/permissionsService');

function buildApp({ userId = 'u1', isAdmin = false, logisticsRole = 'individual_buyer' } = {}) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    if (!userId) return res.status(401).json({ error: 'unauthenticated' });
    req.user = { id: userId, role: isAdmin ? 'admin' : 'user', logistics_role: logisticsRole };
    req.isAdmin = isAdmin;
    next();
  });
  app.get('/dashboard/counts', countsCtrl.getDashboardCounts);
  app.get('/requests', sourcingCtrl.listRequests);
  app.get('/allocations', requireLogisticsCapability('warehouse.view'), warehouseCtrl.listAllocations);
  app.get('/deliveries', requireLogisticsCapability('warehouse.view'), warehouseCtrl.listDeliveryOrders);
  app.get('/dashboard/warehouse-counts', countsCtrl.getWarehouseDashboardCounts);
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    res.status(err.statusCode || err.status || 500).json({ error: err.message, code: err.code });
  });
  return app;
}

// Route query text to canned aggregate rows. node-pg returns COUNT(*) as
// text, so the fixtures use strings like the real driver.
function mockCounts() {
  db.query.mockImplementation(async (sql) => {
    if (sql.includes('FROM businesses b')) return { rows: [] };
    if (sql.includes('FROM shipment_records')) return { rows: [{ count: '9' }] };
    if (sql.includes('FROM sourcing_requests')) return { rows: [{ total: '5', active: '3' }] };
    if (sql.includes('FROM purchase_orders')) return { rows: [{ total: '4', warehoused: '1' }] };
    if (sql.includes('FROM inventory_allocations')) {
      return { rows: [{ total: '6', released: '2', pending: '4' }] };
    }
    if (sql.includes('FROM delivery_orders')) {
      if (sql.includes('failed')) return { rows: [{ total: '7', scheduled: '1', in_transit: '2', failed: '1' }] };
      return { rows: [{ count: '7' }] };
    }
    if (sql.includes('FROM logistics_claims')) return { rows: [{ count: '2' }] };
    if (sql.includes('FROM logistics_refund_cases')) return { rows: [{ count: '1' }] };
    if (sql.includes('FROM pooled_orders')) {
      return { rows: [{ total: '3', active: '2', needing_momentum: '1', committed_units: '100' }] };
    }
    if (sql.includes('FROM pooled_order_participants')) return { rows: [{ count: '2' }] };
    if (sql.includes('FROM warehouses')) return { rows: [{ count: '3' }] };
    if (sql.includes('FROM inventory_receipts')) return { rows: [{ total: '8', open: '5' }] };
    throw new Error(`unexpected query: ${sql.slice(0, 80)}`);
  });
}

function callsFor(table) {
  return db.query.mock.calls.filter(([sql]) => sql.includes(`FROM ${table}`));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCounts();
});

describe('GET /dashboard/counts', () => {
  test('rejects a missing scope with 400', async () => {
    const res = await request(buildApp()).get('/dashboard/counts');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('validation_failed');
  });

  test('rejects an unknown scope with 400', async () => {
    const res = await request(buildApp()).get('/dashboard/counts?scope=bogus');
    expect(res.status).toBe(400);
  });

  test('buyer scope returns authoritative counts scoped to the caller', async () => {
    const res = await request(buildApp({ userId: 'buyer-1' })).get('/dashboard/counts?scope=buyer');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      scope: 'buyer',
      counts: {
        totalRequests: 5,
        activeRequests: 3,
        totalOrders: 4,
        warehousedOrders: 1,
        totalAllocations: 6,
        releasedAllocations: 2,
        pendingAllocations: 4,
        totalDeliveries: 7,
        scheduledDeliveries: 1,
        inTransitDeliveries: 2,
        failedDeliveries: 1,
        totalShipments: 9,
        atRiskShipments: 9,
        activeClaims: 2,
        refundCases: 1,
      },
    });
    // Ownership scoping: the caller's id is bound into each owned-entity query.
    for (const table of ['sourcing_requests', 'purchase_orders', 'inventory_allocations', 'delivery_orders']) {
      const calls = callsFor(table);
      expect(calls.length).toBeGreaterThan(0);
      for (const [, params] of calls) {
        expect(params).toContain('buyer-1');
      }
    }
    // Shipment visibility embeds the caller id in the OR-exists clause.
    const shipCalls = callsFor('shipment_records');
    expect(shipCalls.length).toBeGreaterThan(0);
    for (const [, params] of shipCalls) {
      expect(params).toEqual(['buyer-1']);
    }
  });

  test('distributor scope omits buyer-only claim counts', async () => {
    const res = await request(buildApp()).get('/dashboard/counts?scope=distributor');
    expect(res.status).toBe(200);
    expect(res.body.counts.pendingAllocations).toBe(4);
    expect(res.body.counts.failedDeliveries).toBe(1);
    expect(res.body.counts.activeClaims).toBeUndefined();
    expect(res.body.counts.refundCases).toBeUndefined();
    expect(callsFor('logistics_claims')).toHaveLength(0);
  });

  test('organizer scope returns campaign, commitment and handoff counts', async () => {
    const res = await request(buildApp({ userId: 'org-1' })).get('/dashboard/counts?scope=organizer');
    expect(res.status).toBe(200);
    expect(res.body.counts).toMatchObject({
      totalCampaigns: 3,
      activeCampaigns: 2,
      needingMomentum: 1,
      committedUnits: 100,
      openCommitments: 2,
      totalShipments: 9,
    });
    expect(res.body.counts.handoffDeliveries).toBe(7);
    const campaignCalls = callsFor('pooled_orders');
    expect(campaignCalls.length).toBeGreaterThan(0);
    for (const [, params] of campaignCalls) {
      expect(params).toContain('org-1');
    }
  });

  test('compliance scope returns only the review queue count', async () => {
    const res = await request(buildApp()).get('/dashboard/counts?scope=compliance');
    expect(res.status).toBe(200);
    expect(res.body.counts).toEqual({ reviewQueue: 9 });
  });

  test('admin callers see the global picture unless they pass a user filter', async () => {
    const app = buildApp({ userId: 'admin-1', isAdmin: true });
    const res = await request(app).get('/dashboard/counts?scope=buyer');
    expect(res.status).toBe(200);
    // No ownership predicate: admins mirror the unfiltered list endpoints.
    for (const table of ['sourcing_requests', 'purchase_orders', 'inventory_allocations', 'delivery_orders']) {
      for (const [, params] of callsFor(table)) {
        expect(params).toHaveLength(0);
      }
    }
    // Shipment visibility is wide open for admins (mirrors listShipments).
    for (const [sql, params] of callsFor('shipment_records')) {
      expect(sql).toContain('1=1');
      expect(params).toHaveLength(0);
    }
  });

  test('admin user_id filter scopes the request counts', async () => {
    const app = buildApp({ userId: 'admin-1', isAdmin: true });
    const res = await request(app).get('/dashboard/counts?scope=buyer&user_id=buyer-9');
    expect(res.status).toBe(200);
    const reqCalls = callsFor('sourcing_requests');
    expect(reqCalls.length).toBeGreaterThan(0);
    for (const [, params] of reqCalls) {
      expect(params).toEqual(['buyer-9', []]);
    }
  });
});

describe('GET /dashboard/warehouse-counts', () => {
  test('returns global warehouse aggregates', async () => {
    const res = await request(buildApp({ isAdmin: true })).get('/dashboard/warehouse-counts');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      counts: {
        totalWarehouses: 3,
        totalReceipts: 8,
        openReceipts: 5,
        totalAllocations: 6,
        pendingAllocations: 4,
        totalDeliveries: 7,
      },
    });
  });
});

describe('warehouse aggregate visibility matches the customer list gate and predicates', () => {
  // Include unrelated records plus one delivery both received and assigned by
  // the same user: OR must not count that row twice.
  const allocations = [
    { buyer_user_id: 'u1', status: 'released' },
    { buyer_user_id: 'someone-else', status: 'allocated' },
  ];
  const deliveries = [
    { recipient_user_id: 'u1', assigned_to: 'u1', status: 'assigned' },
    { recipient_user_id: 'u1', assigned_to: 'other', status: 'failed' },
    { recipient_user_id: 'someone-else', assigned_to: 'u1', status: 'in_transit' },
    { recipient_user_id: 'someone-else', assigned_to: 'other', status: 'pending' },
  ];

  function mockWarehouseRows() {
    const base = db.query.getMockImplementation();
    db.query.mockImplementation(async (sql, params = []) => {
      const allocation = sql.includes('FROM inventory_allocations');
      const delivery = sql.includes('FROM delivery_orders');
      if (!allocation && !delivery) return base(sql, params);
      const ownership = allocation ? /buyer_user_id = \$1/ : /recipient_user_id = \$1/;
      let rows = allocation ? allocations : deliveries;
      if (ownership.test(sql)) {
        rows = rows.filter(row => (allocation ? row.buyer_user_id : row.recipient_user_id) === params[0]
          || (!allocation && /OR d\.assigned_to = \$2/.test(sql) && row.assigned_to === params[1]));
      }
      if (!sql.includes('COUNT(*)')) return { rows };
      const count = (statuses) => String(rows.filter(row => statuses.includes(row.status)).length);
      return { rows: [{
        count: String(rows.length), total: String(rows.length),
        released: count(['released']), pending: count(['allocated']),
        scheduled: count(['assigned']), in_transit: count(['in_transit']), failed: count(['failed', 'cancelled']),
      }] };
    });
  }

  test.each([
    ['individual_buyer', false, '', 1, 2, 0],
    ['business_buyer', false, '&buyer_user_id=someone-else&recipient_user_id=someone-else', 1, 2, 0],
    ['reseller', false, '&buyer_user_id=someone-else&recipient_user_id=someone-else', 1, 3, 1],
    ['franchise_buyer', false, '', 1, 3, 1],
    ['warehouse_operator', false, '', 2, 4, 1],
    ['logistics_coordinator', false, '&buyer_user_id=someone-else&recipient_user_id=someone-else', 1, 2, 1],
    ['sourcing_operator', false, '', 1, 2, 0],
    ['individual_buyer', true, '', 2, 4, 1],
    ['individual_buyer', true, '&buyer_user_id=someone-else&recipient_user_id=someone-else', 1, 2, 1],
  ])('%s (admin=%s, filters=%s) matches list totals', async (logisticsRole, isAdmin, filters, alTotal, dlTotal, transit) => {
    mockWarehouseRows();
    const app = buildApp({ logisticsRole, isAdmin });
    const allocationList = await request(app).get('/allocations?' + filters.slice(1));
    const deliveryList = await request(app).get('/deliveries?' + filters.slice(1));
    expect(allocationList.status).toBe(200);
    expect(deliveryList.status).toBe(200);
    const aggregate = await request(app)
      .get('/dashboard/counts?scope=distributor' + filters + '&logistics_role=warehouse_operator')
      .set('x-logistics-role', 'warehouse_operator');
    expect(aggregate.status).toBe(200);
    expect(allocationList.body.total).toBe(alTotal);
    expect(deliveryList.body.total).toBe(dlTotal);
    expect(aggregate.body.counts).toMatchObject({
      totalAllocations: alTotal, totalDeliveries: dlTotal, inTransitDeliveries: transit,
    });
    const countCall = callsFor('delivery_orders').find(([sql]) => sql.includes('AS in_transit'));
    const listCountCall = callsFor('delivery_orders').find(([sql]) => sql.includes('SELECT COUNT(*) FROM'));
    expect(countCall[1]).toEqual(listCountCall[1]);
    const purchaseCall = callsFor('purchase_orders')[0];
    if (!isAdmin) {
      // Warehouse privileges do not widen unrelated counts.
      expect(purchaseCall[1]).toEqual(['u1']);
    }
  });

  test('unauthenticated caller cannot reach aggregate SQL', async () => {
    const response = await request(buildApp({ userId: null })).get('/dashboard/counts?scope=buyer');
    expect(response.status).toBe(401);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('missing warehouse.view fails closed even with warehouse.manage', async () => {
    const spy = jest.spyOn(stateMachine, 'resolveCapabilities').mockReturnValue({ warehouse: { view: false, manage: true } });
    try {
      const app = buildApp({ logisticsRole: 'warehouse_operator' });
      for (const path of ['/allocations', '/deliveries', '/dashboard/counts?scope=buyer', '/dashboard/counts?scope=distributor']) {
        const response = await request(app).get(path);
        expect(response.status).toBe(403);
        expect(response.body.error).toBe('logistics_capability_required');
        expect(response.body.required).toEqual(['warehouse.view']);
      }
      expect(callsFor('inventory_allocations')).toHaveLength(0);
      expect(callsFor('delivery_orders')).toHaveLength(0);
    } finally { spy.mockRestore(); }
  });

  test('capability resolver failure returns no counts', async () => {
    const spy = jest.spyOn(stateMachine, 'resolveCapabilities').mockImplementation(() => { throw new Error('synthetic unavailable'); });
    try {
      const response = await request(buildApp({ logisticsRole: 'reseller' })).get('/dashboard/counts?scope=distributor');
      expect(response.status).toBe(500);
      expect(response.body.error).toBe('logistics_capability_check_failed');
      expect(response.body.counts).toBeUndefined();
      expect(callsFor('delivery_orders')).toHaveLength(0);
    } finally { spy.mockRestore(); }
  });
});

describe('sourcing request aggregates mirror authorized business access', () => {
  test.each(['buyer', 'distributor'])('%s includes own and accessible business rows only', async scope => {
    const original = db.query.getMockImplementation();
    const records = [
      { user_id: 'u1', business_id: null, status: 'open' },
      { user_id: 'owner', business_id: 10, status: 'open' },
      { user_id: 'owner', business_id: 20, status: 'closed' },
      { user_id: 'owner', business_id: 30, status: 'open' },
      { user_id: 'foreign', business_id: 40, status: 'open' },
    ];
    const permissionSpy = jest.spyOn(permissionsService, 'getEffectivePermissions')
      .mockImplementation(async ({ businessId }) => ({ permissions: businessId === 20 ? ['products.manage'] : [] }));
    db.query.mockImplementation(async (sql, params = []) => {
      if (sql.includes('FROM businesses b')) {
        expect(params).toEqual(['u1', null]);
        // Owner, active permitted member, active unpermitted member. Foreign
        // business is excluded by the canonical access query itself.
        expect(sql).toContain("bm.status = 'active'");
        expect(sql).toContain('b.deleted_at IS NULL');
        expect(sql).toContain('b.is_active = TRUE');
        expect(sql).toContain('(b.user_id = $1 OR bm.member_id = $1)');
        return { rows: [
          { id: 10, user_id: 'u1' },
          { id: 20, user_id: 'owner', role: 'staff', membership_id: 'm20' },
          { id: 30, user_id: 'owner', role: 'staff', membership_id: 'm30' },
        ] };
      }
      if (sql.includes('FROM sourcing_requests sr')) {
        expect(sql).toMatch(/sr\.user_id = \$1[\s\S]*OR \(sr\.business_id IS NOT NULL AND sr\.business_id = ANY\(\$2::int\[\]\)\)/);
        expect(params.slice(0, 2)).toEqual(['u1', [10, 20]]);
        const rows = records.filter(r => r.user_id === params[0] || (r.business_id !== null && params[1].includes(r.business_id)));
        if (!/^\s*SELECT COUNT\(\*\)/.test(sql)) return { rows };
        return { rows: [{ count: String(rows.length), total: String(rows.length), active: String(rows.filter(r => !['closed', 'cancelled'].includes(r.status)).length) }] };
      }
      return original(sql, params);
    });
    try {
      const app = buildApp();
      const list = await request(app).get('/requests?user_id=foreign');
      const counts = await request(app).get('/dashboard/counts?scope=' + scope + '&user_id=foreign&business_id=40');
      expect(list.status).toBe(200);
      expect(counts.status).toBe(200);
      expect(list.body.total).toBe(3);
      expect(counts.body.counts).toMatchObject({ totalRequests: 3, activeRequests: 2 });
      expect(list.body.requests.map(r => r.business_id)).toEqual([null, 10, 20]);
    } finally { permissionSpy.mockRestore(); }
  });

  test('procurement access lookup failure returns no counts', async () => {
    const original = db.query.getMockImplementation();
    db.query.mockImplementation(async (sql, params) => {
      if (sql.includes('FROM businesses b')) throw new Error('synthetic access lookup failure');
      return original(sql, params);
    });
    const response = await request(buildApp()).get('/dashboard/counts?scope=buyer');
    expect(response.status).toBe(500);
    expect(response.body.counts).toBeUndefined();
    expect(callsFor('sourcing_requests')).toHaveLength(0);
  });
});
