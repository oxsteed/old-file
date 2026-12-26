'use strict';

// Inventory remainder next gate (2026-12-22, D-2700..D-2707): POS partial
// refund restock, in-transit store transfers with receiving confirmation,
// and recipe theoretical-vs-actual depth, against real PostgreSQL temp
// tables mirroring the migrated schema including 20261222233000. Money
// never infers stock, staged in-transit lots are usable nowhere, and a
// replay or later full restore can never restore the same unit twice.

jest.unmock('pg');
jest.mock('../db', () => ({ query: (...args) => require('./setup').mockQuery(...args) }));
const { Client } = require('pg');
const { mockQuery } = require('./setup');

const OWNER_ID = '00000000-0000-4000-8000-000000000001';
global.__remainderRole = 'owner';
global.__remainderScope = { mode: 'all', location_ids: [] };
global.__remainderPermissions = new Set(['inventory.view', 'inventory.update', 'inventory.manage']);

jest.mock('../services/scopeModel', () => ({
  resolveRestaurantAccess: jest.fn(async () => ({
    id: 3, business_id: 42, effective_role: global.__remainderRole,
    effective_membership_id: 9, membership_id: 9,
    display_name: 'Remainder Diner', timezone: 'America/New_York', currency_code: 'USD',
    settings: {},
  })),
}));
jest.mock('../services/permissionsService', () => ({
  getEffectivePermissions: jest.fn(async () => ({ permissions: global.__remainderPermissions })),
  hasAny: (grants, codes) => codes.some((code) => grants.has(code)),
}));
jest.mock('../services/restaurantLocationAccessService', () => ({
  getLocationScope: jest.fn(async () => global.__remainderScope),
  assertLocationAccess: jest.fn(async () => {}),
}));
jest.mock('../services/restaurantInventoryAuditService', () => ({
  logInventoryAudit: jest.fn(async () => null),
}));
jest.mock('../services/restaurantInventoryAvailabilityService', () => ({
  syncMappedMenuAvailability: jest.fn(async () => ({ changes: [], applied: true })),
}));

const operations = require('../controllers/restaurantInventoryOperationsController');
const {
  restoreInventoryForOrder, restoreInventoryForRefundLines, normalizeRestockItems,
} = require('../services/restaurantInventoryOrderService');

const rawUrl = process.env.INVENTORY_REMAINDER_TEST_DATABASE_URL;
if (rawUrl) {
  const url = new URL(rawUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.pathname !== '/inventory_remainder_test') {
    throw new Error('Inventory remainder tests require a loopback inventory_remainder_test database');
  }
}

(rawUrl ? describe : describe.skip)('inventory remainder next (PostgreSQL)', () => {
  let db;
  async function call(handler, { params = {}, body = {}, query = {} } = {}) {
    let status = 200; let payload = null; let error = null;
    const res = {
      status(code) { status = code; return this; },
      json(value) { payload = value; return this; },
    };
    await handler({ params: { restaurantId: 3, ...params }, body, query, user: { id: OWNER_ID } },
      res, (err) => { error = err; });
    return { status, payload, error };
  }
  beforeAll(async () => { db = new Client({ connectionString: rawUrl }); await db.connect(); });
  afterAll(async () => { if (db) await db.end(); });
  beforeEach(async () => {
    global.__remainderRole = 'owner';
    global.__remainderScope = { mode: 'all', location_ids: [] };
    global.__remainderPermissions = new Set(['inventory.view', 'inventory.update', 'inventory.manage']);
    await db.query('DISCARD TEMP');
    await db.query(`
      CREATE TEMP TABLE users (id UUID PRIMARY KEY, first_name TEXT, last_name TEXT);
      INSERT INTO users VALUES ('${OWNER_ID}', 'Emile', 'Owner');
      CREATE TEMP TABLE restaurant_locations (id BIGINT PRIMARY KEY, restaurant_id BIGINT, name TEXT);
      INSERT INTO restaurant_locations VALUES (101, 3, 'North Store'), (202, 3, 'South Store');
      CREATE TEMP TABLE food_restaurants (id BIGINT PRIMARY KEY, business_id BIGINT, currency_code TEXT);
      INSERT INTO food_restaurants VALUES (3, 42, 'USD');
      CREATE TEMP TABLE restaurant_inventory_items (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, name TEXT, unit TEXT DEFAULT 'ea',
        quantity NUMERIC(12,3) DEFAULT 0, reorder_point NUMERIC(12,3) DEFAULT 0,
        unit_cost NUMERIC(12,3), unit_cost_currency_code TEXT,
        is_active BOOLEAN DEFAULT TRUE, deleted_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_lots (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, inventory_item_id BIGINT, location_id BIGINT,
        lot_number VARCHAR(120), quantity NUMERIC(12,3) DEFAULT 0,
        received_quantity NUMERIC(12,3) DEFAULT 0, expires_at TIMESTAMPTZ,
        status VARCHAR(20) DEFAULT 'active', receipt_id BIGINT, received_by UUID,
        transfer_id BIGINT, written_off_at TIMESTAMPTZ, written_off_by UUID,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_lot_consumptions (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, lot_id BIGINT, inventory_item_id BIGINT,
        food_order_id BIGINT, quantity NUMERIC(12,3),
        restored_quantity NUMERIC(12,3) DEFAULT 0, created_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_adjustments (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, item_id BIGINT, item_name TEXT,
        adjustment_type TEXT, quantity_delta NUMERIC(12,3), quantity_after NUMERIC(12,3),
        note TEXT, reason TEXT, adjusted_by UUID, source_type TEXT, source_id BIGINT,
        created_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_order_reservations (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, food_order_id BIGINT,
        food_order_item_id BIGINT, inventory_item_id BIGINT, menu_item_id BIGINT,
        quantity NUMERIC(12,3), restored_quantity NUMERIC(12,3) DEFAULT 0,
        status TEXT DEFAULT 'reserved', expires_at TIMESTAMPTZ,
        consumed_at TIMESTAMPTZ, released_at TIMESTAMPTZ);
      CREATE TEMP TABLE restaurant_inventory_storage_areas (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, name TEXT, is_active BOOLEAN DEFAULT TRUE);
      CREATE TEMP TABLE restaurant_inventory_transfers (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, item_id BIGINT, item_name TEXT,
        quantity NUMERIC(12,3), unit TEXT DEFAULT 'ea',
        from_area_id BIGINT, to_area_id BIGINT,
        from_area_name TEXT, to_area_name TEXT,
        status VARCHAR(24) DEFAULT 'completed', note TEXT, transferred_by UUID,
        client_operation_id UUID, payload_hash VARCHAR(64),
        kind VARCHAR(16) DEFAULT 'area', destination_item_id BIGINT,
        from_location_id BIGINT, to_location_id BIGINT,
        lot_quantity NUMERIC(12,3), completed_at TIMESTAMPTZ,
        received_quantity NUMERIC(12,3) DEFAULT 0,
        received_lot_quantity NUMERIC(12,3) DEFAULT 0,
        discrepancy_quantity NUMERIC(12,3) DEFAULT 0,
        dispatched_at TIMESTAMPTZ, received_at TIMESTAMPTZ, received_by UUID,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_transfer_receipts (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, transfer_id BIGINT, quantity NUMERIC(12,3) DEFAULT 0,
        discrepancy_quantity NUMERIC(12,3) DEFAULT 0, note TEXT, received_by UUID,
        client_operation_id UUID, payload_hash VARCHAR(64),
        created_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_refund_restores (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, food_order_id BIGINT,
        food_order_item_id BIGINT, dish_quantity INTEGER, idempotency_key TEXT,
        payload_hash TEXT, actor_user_id UUID, created_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (restaurant_id, idempotency_key, food_order_item_id));
      CREATE TEMP TABLE food_orders (id BIGINT PRIMARY KEY, restaurant_id BIGINT,
        location_id BIGINT, total_cents INTEGER, created_at TIMESTAMPTZ DEFAULT NOW(),
        payment_status TEXT DEFAULT 'paid', status TEXT DEFAULT 'completed');
      CREATE TEMP TABLE food_order_items (id BIGINT PRIMARY KEY, order_id BIGINT,
        menu_item_id BIGINT, quantity NUMERIC DEFAULT 1);
      CREATE TEMP TABLE food_order_item_modifiers (id BIGSERIAL PRIMARY KEY,
        order_item_id BIGINT, modifier_id BIGINT);
      CREATE TEMP TABLE restaurant_inventory_item_mappings (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, menu_item_id BIGINT, inventory_item_id BIGINT,
        required_quantity NUMERIC, conversion_factor NUMERIC DEFAULT 1,
        yield_percent NUMERIC DEFAULT 100, auto_manage BOOLEAN DEFAULT TRUE);
      CREATE TEMP TABLE restaurant_inventory_modifier_mappings (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, modifier_id BIGINT, inventory_item_id BIGINT,
        required_quantity NUMERIC, conversion_factor NUMERIC DEFAULT 1,
        yield_percent NUMERIC DEFAULT 100, auto_manage BOOLEAN DEFAULT TRUE);
      CREATE TEMP TABLE restaurant_pos_payments (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, food_order_id BIGINT, payment_type TEXT,
        amount_cents INTEGER, status TEXT, idempotency_key TEXT, metadata JSONB DEFAULT '{}'::jsonb);
    `);
    let pending = Promise.resolve();
    mockQuery.mockImplementation((sql, params) => {
      const result = pending.then(() => db.query(sql, params));
      pending = result.catch(() => {});
      return result;
    });
  });

  async function seedItem(name, quantity, locationId, extra = {}) {
    const { rows: [item] } = await db.query(
      `INSERT INTO restaurant_inventory_items
         (restaurant_id, location_id, name, unit, quantity, unit_cost, unit_cost_currency_code)
       VALUES (3,$1,$2,$3,$4,$5,$6) RETURNING *`,
      [locationId, name, extra.unit || 'ea', quantity,
        extra.unitCost === undefined ? 1 : extra.unitCost,
        extra.currency === undefined ? 'USD' : extra.currency]
    );
    return item;
  }
  async function seedLot(itemId, quantity, { locationId = 101, lotNumber = null, expires = null, status = 'active' } = {}) {
    const { rows: [lot] } = await db.query(
      `INSERT INTO restaurant_inventory_lots
         (restaurant_id, inventory_item_id, location_id, lot_number, quantity, received_quantity, expires_at, status)
       VALUES (3,$1,$2,$3,$4,$4,$5,$6) RETURNING *`,
      [itemId, locationId, lotNumber, quantity, expires, status]
    );
    return lot;
  }
  const qtyOf = async (itemId) => Number(
    (await db.query('SELECT quantity FROM restaurant_inventory_items WHERE id=$1', [itemId])).rows[0].quantity
  );

  test('partial refund restock restores only returned dish units, replay and full restore never double', async () => {
    const buns = await seedItem('Buns', 10, 101);
    const lot = await seedLot(buns.id, 6, { lotNumber: 'B1' });
    await db.query(`INSERT INTO food_orders (id, restaurant_id, location_id, total_cents) VALUES (7,3,101,4000)`);
    await db.query(`INSERT INTO food_order_items (id, order_id, menu_item_id, quantity) VALUES (8,7,41,4)`);
    // 4 burgers consumed 8 buns: 6 lot-backed, 2 untracked. On-hand 18 -> 10.
    await db.query(
      `INSERT INTO restaurant_inventory_order_reservations
         (restaurant_id, location_id, food_order_id, food_order_item_id, inventory_item_id, quantity, status, consumed_at)
       VALUES (3,101,7,8,$1,8,'consumed',NOW())`, [buns.id]);
    await db.query(
      `INSERT INTO restaurant_inventory_lot_consumptions
         (restaurant_id, lot_id, inventory_item_id, food_order_id, quantity)
       VALUES (3,$1,$2,7,6)`, [lot.id, buns.id]);
    await db.query(`UPDATE restaurant_inventory_lots SET quantity=0 WHERE id=$1`, [lot.id]);

    const first = await restoreInventoryForRefundLines(db, {
      restaurantId: 3, orderId: 7, locationId: 101, actorUserId: OWNER_ID,
      restockItems: [{ orderItemId: 8, quantity: 1 }], idempotencyKey: 'refund-1',
    });
    expect(first).toMatchObject({ replayed: false, restored: 1 });
    expect(await qtyOf(buns.id)).toBe(12); // 1 of 4 dishes -> 2 buns
    let lotRow = (await db.query('SELECT quantity FROM restaurant_inventory_lots WHERE id=$1', [lot.id])).rows[0];
    expect(Number(lotRow.quantity)).toBe(1.5); // lot share 6 * 1/4

    const replay = await restoreInventoryForRefundLines(db, {
      restaurantId: 3, orderId: 7, locationId: 101, actorUserId: OWNER_ID,
      restockItems: [{ orderItemId: 8, quantity: 1 }], idempotencyKey: 'refund-1',
    });
    expect(replay.replayed).toBe(true);
    expect(await qtyOf(buns.id)).toBe(12);

    await expect(restoreInventoryForRefundLines(db, {
      restaurantId: 3, orderId: 7, locationId: 101,
      restockItems: [{ orderItemId: 8, quantity: 2 }], idempotencyKey: 'refund-1',
    })).rejects.toMatchObject({ code: 'idempotency_key_conflict' });

    await expect(restoreInventoryForRefundLines(db, {
      restaurantId: 3, orderId: 7, locationId: 101,
      restockItems: [{ orderItemId: 8, quantity: 4 }], idempotencyKey: 'refund-2',
    })).rejects.toMatchObject({ code: 'inventory_restock_exceeds_line' });
    expect(await qtyOf(buns.id)).toBe(12);

    // Later full cancel-restore restores only the remaining 3 dishes.
    const full = await restoreInventoryForOrder(db, {
      restaurantId: 3, orderId: 7, locationId: 101, actorUserId: OWNER_ID,
    });
    expect(full.restored).toBe(1);
    expect(await qtyOf(buns.id)).toBe(18);
    lotRow = (await db.query('SELECT quantity FROM restaurant_inventory_lots WHERE id=$1', [lot.id])).rows[0];
    expect(Number(lotRow.quantity)).toBe(6);
    const again = await restoreInventoryForOrder(db, { restaurantId: 3, orderId: 7, locationId: 101 });
    expect(again.restored).toBe(0);
    expect(await qtyOf(buns.id)).toBe(18);
  });

  test('restock of a never-consumed line fails closed and invalid shapes are refused', async () => {
    const buns = await seedItem('Buns', 10, 101);
    await db.query(`INSERT INTO food_orders (id, restaurant_id, location_id, total_cents) VALUES (7,3,101,1000)`);
    await db.query(`INSERT INTO food_order_items (id, order_id, menu_item_id, quantity) VALUES (8,7,41,1)`);
    await db.query(
      `INSERT INTO restaurant_inventory_order_reservations
         (restaurant_id, location_id, food_order_id, food_order_item_id, inventory_item_id, quantity, status)
       VALUES (3,101,7,8,$1,2,'reserved')`, [buns.id]);
    await expect(restoreInventoryForRefundLines(db, {
      restaurantId: 3, orderId: 7, locationId: 101,
      restockItems: [{ orderItemId: 8, quantity: 1 }], idempotencyKey: 'refund-x',
    })).rejects.toMatchObject({ code: 'inventory_restock_not_consumed' });
    expect(await qtyOf(buns.id)).toBe(10);
    expect(() => normalizeRestockItems([{ orderItemId: 8, quantity: 0.5 }]))
      .toThrow(expect.objectContaining({ code: 'validation_failed' }));
    expect(normalizeRestockItems(null)).toBeNull();
  });

  test('in-transit dispatch stages lots usable nowhere; partial receive and discrepancy close credit only what arrived', async () => {
    const source = await seedItem('Milk', 30, 101);
    const dest = await seedItem('Milk', 5, 202);
    await seedLot(source.id, 20, { lotNumber: 'M1', expires: new Date(Date.now() + 5 * 86400e3) });
    await seedLot(dest.id, 5, { locationId: 202, lotNumber: 'D1' });

    const dispatched = await call(operations.createTransfer, {
      body: {
        itemId: source.id, destinationItemId: dest.id, quantity: 25, status: 'in_transit',
        clientOperationId: '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e10',
      },
    });
    expect(dispatched.error).toBeNull();
    expect(dispatched.payload.transfer).toMatchObject({ kind: 'store', status: 'in_transit' });
    expect(await qtyOf(source.id)).toBe(5);
    expect(await qtyOf(dest.id)).toBe(5); // not credited until receiving
    const staged = (await db.query(
      `SELECT quantity, status FROM restaurant_inventory_lots
        WHERE inventory_item_id=$1 AND status='in_transit'`, [dest.id])).rows;
    expect(staged.map((r) => Number(r.quantity))).toEqual([20]);

    const rollup = await call(operations.getStoreRollup);
    const south = rollup.payload.stores.find((s) => s.locationId === 202);
    expect(south.usableQuantity).toBe(5); // staged lots do not shrink or inflate usable
    expect(south.inTransitQuantity).toBe(25);
    expect(south.inTransitCount).toBe(1);

    // Status flip cannot complete an in-transit transfer.
    const flip = await call(operations.updateTransfer, {
      params: { transferId: dispatched.payload.transfer.id }, body: { status: 'completed' },
    });
    expect(flip.error).toMatchObject({ code: 'inventory_transfer_transition_invalid' });

    // Source-store scope cannot confirm receipt at the destination.
    global.__remainderRole = 'manager';
    global.__remainderScope = { mode: 'assigned', location_ids: [101] };
    const wrongStore = await call(operations.receiveTransfer, {
      params: { transferId: dispatched.payload.transfer.id },
      body: { quantity: 10, clientOperationId: '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e11' },
    });
    expect(wrongStore.error).toMatchObject({ code: 'inventory_transfer_not_found' });
    global.__remainderScope = { mode: 'assigned', location_ids: [202] };

    const partial = await call(operations.receiveTransfer, {
      params: { transferId: dispatched.payload.transfer.id },
      body: { quantity: 10, clientOperationId: '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e12' },
    });
    expect(partial.error).toBeNull();
    expect(partial.payload.transfer.status).toBe('partially_received');
    expect(await qtyOf(dest.id)).toBe(15);
    const activeStaged = (await db.query(
      `SELECT COALESCE(SUM(quantity),0) AS q FROM restaurant_inventory_lots
        WHERE inventory_item_id=$1 AND status='active' AND lot_number='M1'`, [dest.id])).rows[0];
    expect(Number(activeStaged.q)).toBe(8); // lot share 20 * 10/25

    const replay = await call(operations.receiveTransfer, {
      params: { transferId: dispatched.payload.transfer.id },
      body: { quantity: 10, clientOperationId: '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e12' },
    });
    expect(replay.payload.replayed).toBe(true);
    expect(await qtyOf(dest.id)).toBe(15);

    const tooMuch = await call(operations.receiveTransfer, {
      params: { transferId: dispatched.payload.transfer.id },
      body: { quantity: 16, clientOperationId: '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e13' },
    });
    expect(tooMuch.error).toMatchObject({ code: 'inventory_transfer_receive_exceeds' });

    // Close short: 12 arrive, 3 missing with a manager reason.
    const closed = await call(operations.receiveTransfer, {
      params: { transferId: dispatched.payload.transfer.id },
      body: {
        quantity: 12, discrepancyQuantity: 3, note: 'Three cartons crushed in transit',
        clientOperationId: '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e14',
      },
    });
    expect(closed.error).toBeNull();
    expect(closed.payload.transfer.status).toBe('completed');
    expect(Number(closed.payload.transfer.received_quantity)).toBe(22);
    expect(Number(closed.payload.transfer.discrepancy_quantity)).toBe(3);
    expect(await qtyOf(dest.id)).toBe(27);
    const stillStaged = (await db.query(
      `SELECT COUNT(*)::int AS n FROM restaurant_inventory_lots
        WHERE inventory_item_id=$1 AND status='in_transit' AND quantity > 0`, [dest.id])).rows[0];
    expect(stillStaged.n).toBe(0);
    const adjustments = (await db.query(
      `SELECT adjustment_type, quantity_delta FROM restaurant_inventory_adjustments ORDER BY id`)).rows;
    expect(adjustments.map((a) => [a.adjustment_type, Number(a.quantity_delta)]))
      .toEqual([['transfer_out', -25], ['transfer_in', 10], ['transfer_in', 12], ['transfer_discrepancy', 0]]);
  });

  test('recipe variance mirrors consumption: modifiers, restocked units, actual parts, refund net sales', async () => {
    const buns = await seedItem('Buns', 0, 101, { unitCost: 2 });
    const cheese = await seedItem('Cheese', 0, 101, { unitCost: null, currency: null });
    await db.query(`INSERT INTO food_orders (id, restaurant_id, location_id, total_cents, payment_status)
      VALUES (7,3,101,10000,'partially_refunded')`);
    await db.query(`INSERT INTO food_order_items (id, order_id, menu_item_id, quantity) VALUES (8,7,41,4)`);
    await db.query(`INSERT INTO food_order_item_modifiers (order_item_id, modifier_id) VALUES (8, 55)`);
    await db.query(`INSERT INTO restaurant_inventory_item_mappings
      (restaurant_id, menu_item_id, inventory_item_id, required_quantity) VALUES (3,41,$1,2)`, [buns.id]);
    await db.query(`INSERT INTO restaurant_inventory_modifier_mappings
      (restaurant_id, modifier_id, inventory_item_id, required_quantity) VALUES (3,55,$1,1)`, [cheese.id]);
    // One dish restocked by partial refund: retained 3 dishes.
    await db.query(`INSERT INTO restaurant_inventory_refund_restores
      (restaurant_id, location_id, food_order_id, food_order_item_id, dish_quantity, idempotency_key, payload_hash)
      VALUES (3,101,7,8,1,'refund-1','hash')`);
    await db.query(`INSERT INTO restaurant_pos_payments
      (restaurant_id, food_order_id, payment_type, amount_cents, status)
      VALUES (3,7,'refund',2500,'recorded')`);
    await db.query(`INSERT INTO restaurant_inventory_adjustments
      (restaurant_id, location_id, item_id, item_name, adjustment_type, quantity_delta, source_type)
      VALUES (3,101,$1,'Buns','usage',-8,'food_order'),
             (3,101,$1,'Buns','correction',2,'food_order'),
             (3,101,$1,'Buns','waste',-1,NULL),
             (3,101,$1,'Buns','count',-0.5,NULL),
             (3,101,$2,'Cheese','usage',-3,'food_order')`, [buns.id, cheese.id]);

    const summary = await call(operations.foodCostSummary, { query: {} });
    expect(summary.error).toBeNull();
    const bunRow = summary.payload.rows.find((r) => Number(r.inventory_item_id) === Number(buns.id));
    expect(Number(bunRow.theoretical_quantity)).toBe(6); // 3 retained * 2
    expect(Number(bunRow.actual_quantity)).toBe(7.5); // 8 usage - 2 restored + 1 waste + 0.5 shrinkage
    expect(Number(bunRow.variance_quantity)).toBe(1.5);
    expect(bunRow.variance_pct).toBe(25);
    expect(bunRow.variance_flagged).toBe(true);
    const cheeseRow = summary.payload.rows.find((r) => Number(r.inventory_item_id) === Number(cheese.id));
    expect(Number(cheeseRow.theoretical_quantity)).toBe(3); // modifier mapping, retained dishes
    expect(cheeseRow.theoretical_cost).toBeNull(); // unknown cost never zero
    expect(summary.payload.totals.net_sales).toBe(75); // 100 gross - 25 refund
    expect(summary.payload.totals.flagged_items).toBe(1);
    expect(summary.payload.totals.excluded_no_cost_items).toBe(1);
  });
});
