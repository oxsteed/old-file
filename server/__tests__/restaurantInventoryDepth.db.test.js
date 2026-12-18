'use strict';

// Inventory depth gate (2026-12-18): count program, expiry/recall, and
// replenishment intelligence against real PostgreSQL temp tables mirroring
// the migrated schema including 20261218170000. Posting must preserve
// intervening movements, variance beyond tolerance must wait for a manager,
// recalls must quarantine + trace + gate closing, expired write-off must
// ledger per lot, and replenishment must draft explainably without stacking.

jest.unmock('pg');
jest.mock('../db', () => ({ query: (...args) => require('./setup').mockQuery(...args) }));
const { Client } = require('pg');
const { mockQuery } = require('./setup');
const { varianceForLine, replenishmentBasis } = require('../services/restaurantInventoryDepthService');

const OWNER_ID = '00000000-0000-4000-8000-000000000001';
global.__depthRole = 'owner';

jest.mock('../services/scopeModel', () => ({
  resolveRestaurantAccess: jest.fn(async () => ({
    id: 3, business_id: 42, effective_role: global.__depthRole, membership_id: 9,
    display_name: 'Depth Diner', timezone: 'America/New_York', currency_code: 'USD',
    settings: {},
  })),
}));
jest.mock('../services/permissionsService', () => ({
  getEffectivePermissions: jest.fn(async () => ({
    permissions: new Set(global.__depthPerms || ['inventory.view', 'inventory.update']),
  })),
  hasAny: (grants, codes) => codes.some((code) => grants.has(code)),
}));
jest.mock('../services/restaurantLocationAccessService', () => ({
  getLocationScope: jest.fn(async () => ({ mode: 'all', location_ids: [] })),
  assertLocationAccess: jest.fn(async () => {}),
}));
jest.mock('../services/restaurantInventoryAuditService', () => ({
  logInventoryAudit: jest.fn(async () => null),
}));

const depth = require('../controllers/restaurantInventoryDepthController');

describe('inventory depth math', () => {
  test('variance tolerance, including zero expected', () => {
    expect(varianceForLine(100, 97, 5)).toMatchObject({ varianceQuantity: -3, variancePct: 3, beyondTolerance: false });
    expect(varianceForLine(100, 90, 5).beyondTolerance).toBe(true);
    expect(varianceForLine(0, 0, 5)).toMatchObject({ variancePct: 0, beyondTolerance: false });
    expect(varianceForLine(0, 2, 5).beyondTolerance).toBe(true);
    expect(varianceForLine(10, null, 5).varianceQuantity).toBeNull();
  });
  test('replenishment basis is explainable and draft quantities cover lead+safety+review', () => {
    const basis = replenishmentBasis({
      availableQuantity: 6, onOrderQuantity: 0, usageQuantity: 280,
      usageActiveDays: 20, windowDays: 28, leadTimeDays: 3,
    });
    expect(basis.dailyUsage).toBe(10);
    expect(basis.daysOfCover).toBe(0.6);
    expect(basis.suggestedReorderPoint).toBe(50);
    expect(basis.suggestedParLevel).toBe(120);
    expect(basis.needsOrder).toBe(true);
    expect(basis.suggestedQuantity).toBe(114);
    expect(basis.confidence).toBe('high');
    const calm = replenishmentBasis({ availableQuantity: 500, usageQuantity: 280, usageActiveDays: 20 });
    expect(calm.needsOrder).toBe(false);
    expect(calm.suggestedQuantity).toBe(0);
    const noUsage = replenishmentBasis({ availableQuantity: 1, usageQuantity: 0, reorderPoint: 5, parLevel: 20 });
    expect(noUsage).toMatchObject({ needsOrder: true, suggestedQuantity: 19, confidence: 'none' });
  });
});

const rawUrl = process.env.INVENTORY_DEPTH_TEST_DATABASE_URL;
if (rawUrl) {
  const url = new URL(rawUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.pathname !== '/inventory_depth_test') {
    throw new Error('Inventory depth tests require a loopback inventory_depth_test database');
  }
}

(rawUrl ? describe : describe.skip)('inventory depth (PostgreSQL)', () => {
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
    global.__depthRole = 'owner';
    global.__depthPerms = ['inventory.view', 'inventory.update'];
    await db.query('DISCARD TEMP');
    await db.query(`
      CREATE TEMP TABLE food_restaurants (id BIGINT PRIMARY KEY, business_id BIGINT);
      INSERT INTO food_restaurants VALUES (3,42);
      CREATE TEMP TABLE users (id UUID PRIMARY KEY);
      INSERT INTO users VALUES ('${OWNER_ID}');
      CREATE TEMP TABLE restaurant_inventory_storage_areas (id BIGSERIAL PRIMARY KEY, restaurant_id BIGINT, name TEXT);
      CREATE TEMP TABLE restaurant_inventory_suppliers (id BIGSERIAL PRIMARY KEY, restaurant_id BIGINT, name TEXT, is_active BOOLEAN DEFAULT TRUE, status TEXT DEFAULT 'active');
      CREATE TEMP TABLE restaurant_inventory_items (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, name TEXT, category TEXT DEFAULT 'general',
        unit TEXT DEFAULT 'ea', quantity NUMERIC(12,3) DEFAULT 0,
        reorder_point NUMERIC(12,3) DEFAULT 0, par_level NUMERIC(12,3) DEFAULT 0,
        low_stock_threshold NUMERIC(12,3) DEFAULT 0,
        supplier_name TEXT, supplier_id BIGINT, storage_area_id BIGINT,
        lead_time_days INTEGER, count_interval_days INTEGER,
        is_active BOOLEAN DEFAULT TRUE, deleted_at TIMESTAMPTZ,
        last_counted_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_lots (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, inventory_item_id BIGINT, location_id BIGINT,
        lot_number VARCHAR(120), quantity NUMERIC(12,3) DEFAULT 0,
        received_quantity NUMERIC(12,3) DEFAULT 0, expires_at TIMESTAMPTZ,
        status VARCHAR(20) DEFAULT 'active', quarantine_reason TEXT,
        quarantined_at TIMESTAMPTZ, quarantined_by UUID,
        written_off_at TIMESTAMPTZ, written_off_by UUID,
        receipt_id BIGINT, received_by UUID,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_lot_consumptions (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, lot_id BIGINT, inventory_item_id BIGINT,
        food_order_id BIGINT, quantity NUMERIC(12,3), created_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE food_orders (id BIGINT PRIMARY KEY, restaurant_id BIGINT,
        status TEXT DEFAULT 'completed', fulfillment_type TEXT DEFAULT 'pickup',
        created_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_adjustments (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, item_id BIGINT, item_name TEXT,
        adjustment_type TEXT, quantity_delta NUMERIC(12,3), quantity_after NUMERIC(12,3),
        note TEXT, reason TEXT, adjusted_by UUID, client_operation_id UUID,
        payload_hash VARCHAR(64), source_type TEXT, source_id BIGINT,
        created_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_purchase_requests (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, item_name TEXT,
        requested_quantity NUMERIC(12,3), unit TEXT, supplier_name TEXT, supplier_id BIGINT,
        status TEXT DEFAULT 'pending', requested_by UUID, source TEXT DEFAULT 'manual',
        inventory_item_id BIGINT, received_quantity NUMERIC(12,3) DEFAULT 0,
        replenishment_basis JSONB, created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_order_reservations (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, inventory_item_id BIGINT, quantity NUMERIC(12,3),
        status TEXT DEFAULT 'reserved', expires_at TIMESTAMPTZ);
      CREATE TEMP TABLE restaurant_inventory_count_sessions (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, storage_area_id BIGINT, name TEXT,
        scope_category TEXT, status TEXT DEFAULT 'in_progress', blind BOOLEAN DEFAULT TRUE,
        tolerance_pct NUMERIC(6,2) DEFAULT 5, requires_approval BOOLEAN DEFAULT FALSE,
        due_at TIMESTAMPTZ, created_by UUID, submitted_by UUID, submitted_at TIMESTAMPTZ,
        approved_by UUID, approved_at TIMESTAMPTZ, posted_by UUID, posted_at TIMESTAMPTZ,
        cancelled_by UUID, cancelled_at TIMESTAMPTZ, client_operation_id UUID,
        payload_hash VARCHAR(64), created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_count_lines (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, session_id BIGINT, inventory_item_id BIGINT,
        item_name TEXT, unit TEXT DEFAULT 'ea', location_id BIGINT,
        expected_quantity NUMERIC(12,3), counted_quantity NUMERIC(12,3),
        status TEXT DEFAULT 'pending', counted_by UUID, counted_at TIMESTAMPTZ,
        recount_requested_by UUID, recount_requested_at TIMESTAMPTZ,
        adjustment_id BIGINT, client_operation_id UUID, payload_hash VARCHAR(64),
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (session_id, inventory_item_id));
      CREATE TEMP TABLE restaurant_inventory_recalls (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, title TEXT, reason TEXT, source TEXT DEFAULT 'internal',
        supplier_id BIGINT, inventory_item_id BIGINT, lot_number VARCHAR(120),
        status TEXT DEFAULT 'open', created_by UUID, closed_by UUID, closed_at TIMESTAMPTZ,
        client_operation_id UUID, payload_hash VARCHAR(64),
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_recall_lots (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, recall_id BIGINT, lot_id BIGINT, inventory_item_id BIGINT,
        item_name TEXT, lot_number VARCHAR(120), quantity_at_hold NUMERIC(12,3) DEFAULT 0,
        was_quarantined BOOLEAN DEFAULT FALSE, disposition TEXT DEFAULT 'held',
        disposition_by UUID, disposition_at TIMESTAMPTZ, disposition_note TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(), UNIQUE (recall_id, lot_id));
      CREATE TEMP TABLE food_menu_items (id BIGINT PRIMARY KEY, restaurant_id BIGINT,
        name TEXT, is_available BOOLEAN DEFAULT TRUE, manual_available BOOLEAN DEFAULT TRUE,
        inventory_available BOOLEAN DEFAULT TRUE, inventory_availability_state TEXT DEFAULT 'available',
        updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_item_mappings (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, inventory_item_id BIGINT, menu_item_id BIGINT,
        usage_label TEXT, required_quantity NUMERIC, required_unit TEXT,
        conversion_factor NUMERIC DEFAULT 1, yield_percent NUMERIC DEFAULT 100,
        auto_manage BOOLEAN DEFAULT TRUE, created_by UUID,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_modifier_mappings (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, modifier_id BIGINT, inventory_item_id BIGINT,
        usage_label TEXT, required_quantity NUMERIC, required_unit TEXT,
        conversion_factor NUMERIC DEFAULT 1, yield_percent NUMERIC DEFAULT 100,
        auto_manage BOOLEAN DEFAULT TRUE, created_by UUID,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_store_menu_overrides (restaurant_id BIGINT, location_id BIGINT,
        menu_item_id BIGINT, is_available BOOLEAN, available_again_at TIMESTAMPTZ, inventory_available BOOLEAN,
        inventory_availability_state TEXT, updated_by UUID, updated_at TIMESTAMPTZ,
        PRIMARY KEY (restaurant_id, location_id, menu_item_id));
      CREATE TEMP TABLE restaurant_inventory_availability_events (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, inventory_item_id BIGINT, menu_item_id BIGINT,
        previous_available BOOLEAN, next_available BOOLEAN, reason TEXT,
        created_by UUID, created_at TIMESTAMPTZ DEFAULT NOW());
    `);
    let pending = Promise.resolve();
    mockQuery.mockImplementation((sql, params) => {
      const result = pending.then(() => db.query(sql, params));
      pending = result.catch(() => {});
      return result;
    });
  });

  async function seedItem(name, quantity, extra = {}) {
    const { rows: [item] } = await db.query(
      `INSERT INTO restaurant_inventory_items
         (restaurant_id, location_id, name, unit, quantity, reorder_point, par_level, lead_time_days)
       VALUES (3,101,$1,'ea',$2,$3,$4,$5) RETURNING *`,
      [name, quantity, extra.reorderPoint ?? 0, extra.parLevel ?? 0, extra.leadTimeDays ?? null]
    );
    return item;
  }
  async function seedLot(itemId, quantity, { lotNumber = null, expires = null } = {}) {
    const { rows: [lot] } = await db.query(
      `INSERT INTO restaurant_inventory_lots
         (restaurant_id, inventory_item_id, location_id, lot_number, quantity, received_quantity, expires_at)
       VALUES (3,$1,101,$2,$3,$3,$4) RETURNING *`,
      [itemId, lotNumber, quantity, expires]
    );
    return lot;
  }

  test('blind count: variance beyond tolerance waits for manager, posting preserves intervening receipt', async () => {
    const milk = await seedItem('Milk', 100);
    await seedLot(milk.id, 100);
    const created = await call(depth.createCountSession, { body: { name: 'Weekly', tolerancePct: 5 } });
    expect(created.error).toBeNull();
    const sessionId = created.payload.session.id;

    // Counter without manage never sees expected in a blind session.
    global.__depthRole = 'staff';
    const blindView = await call(depth.getCountSession, { params: { sessionId } });
    expect(blindView.payload.lines[0].expected_quantity).toBeNull();
    const lineId = blindView.payload.lines[0].id;
    const counted = await call(depth.countLine, {
      params: { sessionId, lineId }, body: { countedQuantity: 90 },
    });
    expect(counted.error).toBeNull();

    // Stock arrives during the count; posting the -10 variance must keep it.
    await db.query('UPDATE restaurant_inventory_items SET quantity = 120 WHERE id = $1', [milk.id]);
    await seedLot(milk.id, 20);

    const submitted = await call(depth.submitCountSession, { params: { sessionId } });
    expect(submitted.error).toBeNull();
    expect(submitted.payload.requiresApproval).toBe(true);
    expect(submitted.payload.session.status).toBe('submitted');
    let qty = (await db.query('SELECT quantity FROM restaurant_inventory_items WHERE id=$1', [milk.id])).rows[0];
    expect(Number(qty.quantity)).toBe(120);

    // Staff cannot approve; manager posts variance delta: 120 - 10 = 110.
    const denied = await call(depth.approveCountSession, { params: { sessionId } });
    expect(denied.error).toMatchObject({ statusCode: 403 });
    global.__depthRole = 'owner';
    const approved = await call(depth.approveCountSession, { params: { sessionId } });
    expect(approved.error).toBeNull();
    expect(approved.payload.session.status).toBe('posted');
    qty = (await db.query('SELECT quantity, last_counted_at FROM restaurant_inventory_items WHERE id=$1', [milk.id])).rows[0];
    expect(Number(qty.quantity)).toBe(110);
    expect(qty.last_counted_at).not.toBeNull();
    const ledger = (await db.query(
      `SELECT * FROM restaurant_inventory_adjustments WHERE source_type='count_session'`
    )).rows;
    expect(ledger).toHaveLength(1);
    expect(Number(ledger[0].quantity_delta)).toBe(-10);
  });

  test('within-tolerance count posts on submit; incomplete count refuses', async () => {
    const eggs = await seedItem('Eggs', 50);
    await seedLot(eggs.id, 50);
    const created = await call(depth.createCountSession, { body: { name: 'Daily' } });
    const sessionId = created.payload.session.id;
    const incomplete = await call(depth.submitCountSession, { params: { sessionId } });
    expect(incomplete.error).toMatchObject({ code: 'count_incomplete' });
    const view = await call(depth.getCountSession, { params: { sessionId } });
    await call(depth.countLine, {
      params: { sessionId, lineId: view.payload.lines[0].id }, body: { countedQuantity: 49 },
    });
    const submitted = await call(depth.submitCountSession, { params: { sessionId } });
    expect(submitted.payload.session.status).toBe('posted');
    const qty = (await db.query('SELECT quantity FROM restaurant_inventory_items WHERE id=$1', [eggs.id])).rows[0];
    expect(Number(qty.quantity)).toBe(49);
  });

  test('recall quarantines matching lots, traces orders, gates close on disposition', async () => {
    const beef = await seedItem('Beef', 30);
    const bad = await seedLot(beef.id, 12, { lotNumber: 'LOT-9' });
    await seedLot(beef.id, 18, { lotNumber: 'LOT-10' });
    await db.query(`INSERT INTO food_orders (id, restaurant_id) VALUES (77,3)`);
    await db.query(
      `INSERT INTO restaurant_inventory_lot_consumptions
         (restaurant_id, lot_id, inventory_item_id, food_order_id, quantity)
       VALUES (3,$1,$2,77,3)`, [bad.id, beef.id]
    );
    const noMatch = await call(depth.createRecall, { body: { title: 'Typo', lotNumber: 'NOPE' } });
    expect(noMatch.error).toMatchObject({ code: 'recall_no_matching_lots' });

    const created = await call(depth.createRecall, {
      body: { title: 'Supplier notice', lotNumber: 'lot-9', source: 'supplier_notice' },
    });
    expect(created.error).toBeNull();
    expect(created.payload.recall.status).toBe('contained');
    expect(created.payload.heldQuantity).toBe(12);
    const lot = (await db.query('SELECT status FROM restaurant_inventory_lots WHERE id=$1', [bad.id])).rows[0];
    expect(lot.status).toBe('quarantined');

    const detail = await call(depth.getRecall, { params: { recallId: created.payload.recall.id } });
    expect(detail.payload.trace).toHaveLength(1);
    expect(Number(detail.payload.trace[0].food_order_id)).toBe(77);

    const earlyClose = await call(depth.closeRecall, { params: { recallId: created.payload.recall.id } });
    expect(earlyClose.error).toMatchObject({ code: 'recall_lots_held' });

    const disposed = await call(depth.dispositionRecallLot, {
      params: { recallId: created.payload.recall.id, lotId: bad.id },
      body: { action: 'write_off' },
    });
    expect(disposed.error).toBeNull();
    const qty = (await db.query('SELECT quantity FROM restaurant_inventory_items WHERE id=$1', [beef.id])).rows[0];
    expect(Number(qty.quantity)).toBe(18);
    const closed = await call(depth.closeRecall, { params: { recallId: created.payload.recall.id } });
    expect(closed.payload.recall.status).toBe('closed');
  });

  test('expiry watchlist and bulk expired write-off ledger per lot', async () => {
    const cream = await seedItem('Cream', 15);
    await seedLot(cream.id, 5, { expires: new Date(Date.now() - 86400000) });
    await seedLot(cream.id, 10, { expires: new Date(Date.now() + 2 * 86400000) });
    const watch = await call(depth.expiryWatchlist, { query: { horizonDays: 7 } });
    expect(watch.payload.summary).toMatchObject({ expiredLots: 1, expiredQuantity: 5, expiringLots: 1 });
    const off = await call(depth.writeOffExpired, { body: {} });
    expect(off.error).toBeNull();
    expect(off.payload.writtenOff).toHaveLength(1);
    const qty = (await db.query('SELECT quantity FROM restaurant_inventory_items WHERE id=$1', [cream.id])).rows[0];
    expect(Number(qty.quantity)).toBe(10);
    const ledger = (await db.query(
      `SELECT * FROM restaurant_inventory_adjustments WHERE source_type='expired_lot'`
    )).rows;
    expect(Number(ledger[0].quantity_delta)).toBe(-5);
  });

  test('replenishment drafts explainably once and never stacks on an open request', async () => {
    const rice = await seedItem('Rice', 6, { leadTimeDays: 3 });
    await seedLot(rice.id, 6);
    for (let day = 0; day < 20; day += 1) {
      await db.query(
        `INSERT INTO restaurant_inventory_adjustments
           (restaurant_id, location_id, item_id, item_name, adjustment_type,
            quantity_delta, quantity_after, created_at)
         VALUES (3,101,$1,'Rice','usage',-14,6, NOW() - ($2 || ' days')::interval)`,
        [rice.id, day]
      );
    }
    const suggestions = await call(depth.replenishmentSuggestions);
    expect(suggestions.error).toBeNull();
    const riceSuggestion = suggestions.payload.suggestions.find((s) => s.inventoryItemId === Number(rice.id));
    expect(riceSuggestion.basis.dailyUsage).toBe(10);
    expect(riceSuggestion.basis.needsOrder).toBe(true);

    const drafted = await call(depth.draftReplenishment, { body: {} });
    expect(drafted.error).toBeNull();
    expect(drafted.payload.created).toHaveLength(1);
    expect(Number(drafted.payload.created[0].requested_quantity)).toBe(114);
    expect(drafted.payload.created[0].replenishment_basis.dailyUsage).toBe(10);
    expect(drafted.payload.created[0].status).toBe('pending');

    const again = await call(depth.draftReplenishment, { body: {} });
    expect(again.payload.created).toHaveLength(0);
    expect(again.payload.skipped[0].reason).toBe('open_request_exists');
  });

  test('count due surfaces never-counted and overdue items', async () => {
    await seedItem('Never', 1);
    const recent = await seedItem('Recent', 1);
    await db.query('UPDATE restaurant_inventory_items SET last_counted_at = NOW() WHERE id=$1', [recent.id]);
    const due = await call(depth.listCountDue);
    expect(due.payload.due.map((d) => d.name)).toEqual(['Never']);
  });
});
