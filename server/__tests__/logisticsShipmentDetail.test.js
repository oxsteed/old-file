'use strict';

jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../services/logisticsAuditService', () => ({ logLogisticsAction: jest.fn() }));

const pool = require('../db');
const { getShipment } = require('../services/shipmentService');

const shipment = {
  id: 7, reference: 'synthetic-shipment', lane_id: 1, lane_name: 'Synthetic lane',
  status: 'planned', assigned_coordinator: 'shipment-coordinator',
  purchase_order_id: 12, pooled_order_id: 13,
};
const children = {
  milestones: [
    { id: 21, shipment_id: 7, occurred_at: '2026-01-02T00:00:00Z', milestone: 'booked' },
    { id: 22, shipment_id: 7, occurred_at: '2026-01-01T00:00:00Z', milestone: 'planned' },
    { id: 23, shipment_id: 7, occurred_at: '2026-01-02T00:00:00Z', milestone: 'departed_origin' },
    { id: 24, shipment_id: 7, occurred_at: null, milestone: 'arrived_destination' },
    { id: 25, shipment_id: 8, occurred_at: '2026-01-01T00:00:00Z', milestone: 'planned' },
  ],
  documents: [
    { id: 34, shipment_id: 7, file_url: 'logistics/shipment-docs/7/test-B' },
    { id: 33, shipment_id: 7, file_url: 'logistics/shipment-docs/7/test-A' },
    { id: 32, shipment_id: 8, file_url: 'logistics/shipment-docs/8/foreign' },
  ],
};

beforeEach(() => { jest.resetAllMocks(); });

function mockQuery() {
  pool.query.mockImplementation(async (sql, params) => {
    // Require both independently correlated child aggregations with stable
    // ordering, and reject the cross product/invalid DISTINCT aggregation.
    // This is a SQL-shape and response-contract mock, not a PostgreSQL parser.
    expect(sql).toMatch(/SELECT json_agg\(sm ORDER BY sm\.occurred_at, sm\.id\)\s+FROM shipment_milestones sm\s+WHERE sm\.shipment_id = sr\.id/);
    expect(sql).toMatch(/SELECT json_agg\(sd ORDER BY sd\.id\)\s+FROM shipment_documents sd\s+WHERE sd\.shipment_id = sr\.id/);
    expect(sql).not.toMatch(/JOIN shipment_(milestones|documents)|json_agg\(DISTINCT/);
    expect(sql).toMatch(/'\[\]'::json\) AS milestones/);
    expect(sql).toMatch(/'\[\]'::json\) AS documents/);
    expect(sql).toContain('WHERE sr.id = $1');
    if (params.length === 2) {
      expect(sql).toContain('sr.assigned_coordinator = $2');
      expect(sql).toContain('po.id = sr.purchase_order_id');
      expect(sql).toContain('(po.buyer_user_id = $2 OR po.assigned_coordinator = $2)');
      expect(sql).toContain('po.id = sr.pooled_order_id');
      expect(sql).toContain('(po.organizer_user_id = $2 OR pp.user_id = $2)');
    } else {
      expect(sql).not.toContain('sr.assigned_coordinator = $2');
    }
    const [id, actor] = params;
    if (![7, 9].includes(id)) return { rows: [] };
    if (actor && !['shipment-coordinator', 'purchase-buyer', 'purchase-coordinator', 'pooled-organizer', 'pooled-participant'].includes(actor)) {
      return { rows: [] };
    }
    const milestones = children.milestones.filter(m => m.shipment_id === id)
      .sort((a, b) => (a.occurred_at || '9999').localeCompare(b.occurred_at || '9999') || a.id - b.id);
    const documents = children.documents.filter(d => d.shipment_id === id).sort((a, b) => a.id - b.id);
    return { rows: [{ ...shipment, id, milestones, documents }] };
  });
}

describe('shipment detail independent child aggregates', () => {
  test.each(['shipment-coordinator', 'purchase-buyer', 'purchase-coordinator', 'pooled-organizer', 'pooled-participant'])(
    'authorized %s sees ordered unique milestones and only shipment documents', async userId => {
      mockQuery();
      const data = await getShipment(7, { userId });
      expect(data).toMatchObject(shipment);
      expect(data.milestones.map(m => m.id)).toEqual([22, 21, 23, 24]);
      expect(data.documents.map(d => d.id)).toEqual([33, 34]);
      expect(pool.query).toHaveBeenCalledTimes(1);
      expect(pool.query.mock.calls[0][1]).toEqual([7, userId]);
    }
  );

  test('admin retains scope and exact child response shape', async () => {
    mockQuery();
    const data = await getShipment(7, { isAdmin: true });
    expect(data.milestones).toEqual([children.milestones[1], children.milestones[0], children.milestones[2], children.milestones[3]]);
    expect(data.documents).toEqual([children.documents[1], children.documents[0]]);
    expect(pool.query.mock.calls[0][1]).toEqual([7]);
  });

  test('unrelated and nonexistent shipments return no row', async () => {
    mockQuery();
    expect(await getShipment(7, { userId: 'unrelated' })).toBeNull();
    expect(await getShipment(100, { isAdmin: true })).toBeNull();
  });

  test('non-admin caller without user id makes no query', async () => {
    expect(await getShipment(7)).toBeNull();
    expect(await getShipment(7, { userId: null, isAdmin: false })).toBeNull();
    expect(pool.query).not.toHaveBeenCalled();
  });

  test('existing shipment without child rows has empty arrays, not null', async () => {
    mockQuery();
    const data = await getShipment(9, { isAdmin: true });
    expect(data.milestones).toEqual([]);
    expect(data.documents).toEqual([]);
  });
});
