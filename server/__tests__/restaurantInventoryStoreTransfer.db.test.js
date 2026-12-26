'use strict';

// Inventory remainder gate (2026-12-19): inter-store lot transfers and
// multi-store rollup truth against real PostgreSQL temp tables mirroring
// the migrated schema including 20261219190000. A store transfer must move
// FEFO lots preserving lot number/expiry, ledger both legs, refuse
// expired/quarantined/reserved stock, and never invent a destination twin
// or an FX rate.

jest.unmock('pg');
jest.mock('../db', () => ({ query: (...args) => require('./setup').mockQuery(...args) }));
const { Client } = require('pg');
const { mockQuery } = require('./setup');

const OWNER_ID = '00000000-0000-4000-8000-000000000001';
global.__transferRole = 'owner';

jest.mock('../services/scopeModel', () => ({
  resolveRestaurantAccess: jest.fn(async () => ({
    id: 3, business_id: 42, effective_role: global.__transferRole,
    effective_membership_id: 9, membership_id: 9,
    display_name: 'Transfer Diner', timezone: 'America/New_York', currency_code: 'USD',
    settings: {},
  })),
}));
jest.mock('../services/permissionsService', () => ({
  getEffectivePermissions: jest.fn(async () => ({
    permissions: new Set(['inventory.view', 'inventory.update', 'inventory.manage']),
  })),
  hasAny: (grants, codes) => codes.some((code) => grants.has(code)),
}));
jest.mock('../services/restaurantLocationAccessService', () => ({
  getLocationScope: jest.fn(async () => global.__transferScope || { mode: 'all', location_ids: [] }),
  assertLocationAccess: jest.fn(async () => {}),
}));
jest.mock('../services/restaurantInventoryAuditService', () => ({
  logInventoryAudit: jest.fn(async () => null),
}));
jest.mock('../services/restaurantInventoryAvailabilityService', () => ({
  syncMappedMenuAvailability: jest.fn(async () => ({ changes: [], applied: true })),
}));

const operations = require('../controllers/restaurantInventoryOperationsController');

const rawUrl = process.env.INVENTORY_TRANSFER_TEST_DATABASE_URL;
if (rawUrl) {
  const url = new URL(rawUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.pathname !== '/inventory_transfer_test') {
    throw new Error('Inventory transfer tests require a loopback inventory_transfer_test database');
  }
}

(rawUrl ? describe : describe.skip)('inventory store transfers (PostgreSQL)', () => {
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
    global.__transferRole = 'owner';
    global.__transferScope = { mode: 'all', location_ids: [] };
    await db.query('DISCARD TEMP');
    await db.query(`
      CREATE TEMP TABLE users (id UUID PRIMARY KEY, first_name TEXT, last_name TEXT);
      INSERT INTO users VALUES ('${OWNER_ID}', 'Emile', 'Owner');
      CREATE TEMP TABLE restaurant_locations (id BIGINT PRIMARY KEY, restaurant_id BIGINT, name TEXT);
      INSERT INTO restaurant_locations VALUES (101, 3, 'North Store'), (202, 3, 'South Store');
      CREATE TEMP TABLE restaurant_inventory_items (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, name TEXT, unit TEXT DEFAULT 'ea',
        quantity NUMERIC(12,3) DEFAULT 0, reorder_point NUMERIC(12,3) DEFAULT 0,
        unit_cost NUMERIC(12,3) DEFAULT 0, unit_cost_currency_code TEXT,
        is_active BOOLEAN DEFAULT TRUE, deleted_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_lots (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, inventory_item_id BIGINT, location_id BIGINT,
        lot_number VARCHAR(120), quantity NUMERIC(12,3) DEFAULT 0,
        received_quantity NUMERIC(12,3) DEFAULT 0, expires_at TIMESTAMPTZ,
        status VARCHAR(20) DEFAULT 'active', receipt_id BIGINT, received_by UUID, transfer_id BIGINT,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_adjustments (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, item_id BIGINT, item_name TEXT,
        adjustment_type TEXT, quantity_delta NUMERIC(12,3), quantity_after NUMERIC(12,3),
        note TEXT, reason TEXT, adjusted_by UUID, source_type TEXT, source_id BIGINT,
        created_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_order_reservations (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, inventory_item_id BIGINT,
        quantity NUMERIC(12,3), status TEXT DEFAULT 'reserved', expires_at TIMESTAMPTZ);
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
        received_quantity NUMERIC(12,3) DEFAULT 0, received_lot_quantity NUMERIC(12,3) DEFAULT 0,
        discrepancy_quantity NUMERIC(12,3) DEFAULT 0, dispatched_at TIMESTAMPTZ,
        received_at TIMESTAMPTZ, received_by UUID,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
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
         (restaurant_id, location_id, name, unit, quantity, reorder_point, unit_cost, unit_cost_currency_code)
       VALUES (3,$1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [locationId, name, extra.unit || 'ea', quantity, extra.reorderPoint ?? 0,
        extra.unitCost ?? 0, extra.currency ?? null]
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

  test('store transfer moves FEFO lots, preserves expiry, ledgers both legs', async () => {
    const source = await seedItem('Milk', 30, 101);
    const dest = await seedItem('Milk', 5, 202);
    await seedLot(source.id, 10, { lotNumber: 'LATE', expires: new Date(Date.now() + 10 * 86400e3) });
    await seedLot(source.id, 10, { lotNumber: 'EARLY', expires: new Date(Date.now() + 2 * 86400e3) });
    // 10 untracked on top of 20 lot-backed.

    const opId = '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e09';
    const result = await call(operations.createTransfer, {
      body: { itemId: source.id, destinationItemId: dest.id, quantity: 25, clientOperationId: opId },
    });
    expect(result.error).toBeNull();
    expect(result.status).toBe(201);
    expect(result.payload.transfer).toMatchObject({ kind: 'store', status: 'completed' });
    expect(Number(result.payload.transfer.lot_quantity)).toBe(20);
    expect(result.payload.untrackedQuantity).toBe(5);
    expect(result.payload.movedLots.map((l) => l.lotNumber)).toEqual(['EARLY', 'LATE']);
    expect(await qtyOf(source.id)).toBe(5);
    expect(await qtyOf(dest.id)).toBe(30);

    const destLots = (await db.query(
      'SELECT lot_number, quantity, location_id FROM restaurant_inventory_lots WHERE inventory_item_id=$1 ORDER BY lot_number',
      [dest.id]
    )).rows;
    expect(destLots.map((l) => [l.lot_number, Number(l.quantity), Number(l.location_id)]))
      .toEqual([['EARLY', 10, 202], ['LATE', 10, 202]]);

    const adjustments = (await db.query(
      'SELECT adjustment_type, quantity_delta, quantity_after FROM restaurant_inventory_adjustments ORDER BY id'
    )).rows;
    expect(adjustments.map((a) => [a.adjustment_type, Number(a.quantity_delta), Number(a.quantity_after)]))
      .toEqual([['transfer_out', -25, 5], ['transfer_in', 25, 30]]);

    // Replay with the same operation id never moves stock twice.
    const replay = await call(operations.createTransfer, {
      body: { itemId: source.id, destinationItemId: dest.id, quantity: 25, clientOperationId: opId },
    });
    expect(replay.payload.replayed).toBe(true);
    expect(await qtyOf(dest.id)).toBe(30);
  });

  test('expired, quarantined, and reserved stock never transfers', async () => {
    const source = await seedItem('Chicken', 30, 101);
    const dest = await seedItem('Chicken', 0, 202);
    await seedLot(source.id, 10, { lotNumber: 'OLD', expires: new Date(Date.now() - 86400e3) });
    await seedLot(source.id, 10, { lotNumber: 'HELD', status: 'quarantined' });
    await seedLot(source.id, 10, { lotNumber: 'GOOD', expires: new Date(Date.now() + 86400e3) });
    await db.query(
      `INSERT INTO restaurant_inventory_order_reservations
         (restaurant_id, location_id, inventory_item_id, quantity) VALUES (3,101,$1,4)`,
      [source.id]
    );
    // Available = usable 10 - reserved 4 = 6.
    const tooMuch = await call(operations.createTransfer, {
      body: { itemId: source.id, destinationItemId: dest.id, quantity: 7 },
    });
    expect(tooMuch.error).toMatchObject({ statusCode: 409, code: 'inventory_insufficient_available' });
    expect(await qtyOf(source.id)).toBe(30);
    expect(await qtyOf(dest.id)).toBe(0);

    const ok = await call(operations.createTransfer, {
      body: { itemId: source.id, destinationItemId: dest.id, quantity: 6 },
    });
    expect(ok.error).toBeNull();
    const destLots = (await db.query(
      'SELECT lot_number FROM restaurant_inventory_lots WHERE inventory_item_id=$1', [dest.id]
    )).rows;
    expect(destLots.map((l) => l.lot_number)).toEqual(['GOOD']);
  });

  test('same-store, unit mismatch, and assigned-scope destinations fail closed', async () => {
    const source = await seedItem('Rice', 10, 101, { unit: 'bag' });
    const sameStore = await seedItem('Rice', 0, 101, { unit: 'bag' });
    const wrongUnit = await seedItem('Rice', 0, 202, { unit: 'kg' });
    const dest = await seedItem('Rice', 0, 202, { unit: 'bag' });

    const same = await call(operations.createTransfer, {
      body: { itemId: source.id, destinationItemId: sameStore.id, quantity: 1 },
    });
    expect(same.error).toMatchObject({ statusCode: 400 });
    const unit = await call(operations.createTransfer, {
      body: { itemId: source.id, destinationItemId: wrongUnit.id, quantity: 1 },
    });
    expect(unit.error).toMatchObject({ statusCode: 400 });

    global.__transferRole = 'manager';
    global.__transferScope = { mode: 'assigned', location_ids: [101] };
    const scoped = await call(operations.createTransfer, {
      body: { itemId: source.id, destinationItemId: dest.id, quantity: 1 },
    });
    expect(scoped.error).toBeTruthy();
    expect(await qtyOf(source.id)).toBe(10);
  });

  test('rollup is per-store scoped and never invents FX', async () => {
    const north = await seedItem('Milk', 10, 101, { unitCost: 2, currency: 'USD', reorderPoint: 20 });
    await seedLot(north.id, 10);
    const southUsd = await seedItem('Milk', 4, 202, { unitCost: 2, currency: 'USD' });
    await seedLot(southUsd.id, 4, { locationId: 202 });
    const southHtg = await seedItem('Beans', 3, 202, { unitCost: 100, currency: 'HTG' });
    await seedLot(southHtg.id, 3, { locationId: 202 });

    const all = await call(operations.getStoreRollup);
    expect(all.error).toBeNull();
    const byName = Object.fromEntries(all.payload.stores.map((s) => [s.locationName, s]));
    expect(byName['North Store']).toMatchObject({
      itemCount: 1, usableQuantity: 10, lowCount: 1,
      stockValue: 20, stockValueCurrency: 'USD',
    });
    expect(byName['South Store'].stockValue).toBeNull();
    expect(byName['South Store'].costCurrencies.sort()).toEqual(['HTG', 'USD']);

    global.__transferRole = 'manager';
    global.__transferScope = { mode: 'assigned', location_ids: [101] };
    const scoped = await call(operations.getStoreRollup);
    expect(scoped.payload.stores.map((s) => s.locationName)).toEqual(['North Store']);
  });

  test('area transfer quantity is bounded and terminal rows are immutable', async () => {
    const item = await seedItem('Rice', 3, 101);
    await db.query(
      `INSERT INTO restaurant_inventory_storage_areas (id, restaurant_id, name)
       VALUES (1,3,'Dry Storage'),(2,3,'Prep')`
    );
    const tooMuch = await call(operations.createTransfer, {
      body: { itemId: item.id, quantity: 9, fromAreaId: 1, toAreaId: 2 },
    });
    expect(tooMuch.error).toMatchObject({ statusCode: 409, code: 'inventory_insufficient_available' });

    const created = await call(operations.createTransfer, {
      body: { itemId: item.id, quantity: 2, fromAreaId: 1, toAreaId: 2, status: 'pending' },
    });
    expect(created.error).toBeNull();
    const transferId = created.payload.transfer.id;
    const completed = await call(operations.updateTransfer, {
      params: { transferId }, body: { status: 'completed' },
    });
    expect(completed.error).toBeNull();
    expect(completed.payload.transfer.completed_at).toBeTruthy();
    const flip = await call(operations.updateTransfer, {
      params: { transferId }, body: { status: 'cancelled' },
    });
    expect(flip.error).toMatchObject({ statusCode: 409, code: 'inventory_transfer_transition_invalid' });
  });
});
