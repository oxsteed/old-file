'use strict';

// Urgent inventory ledger/receiving regressions (2026-12-17) against real
// PostgreSQL with connection-local temp tables mirroring the migrated
// schema, including migration 20261217170000 columns. No persistent tables
// are touched. Covers: expired stock is not usable/reservable, lot-aware
// adjustments with no silent clamp, purchase transition machine, partial
// and over receipt, auto-reorder repeat after terminal, soft delete guards,
// and idempotency payload conflicts.

jest.unmock('pg');
jest.mock('../db', () => ({ query: (...args) => require('./setup').mockQuery(...args) }));
const { Client } = require('pg');
const fs=require('node:fs');
const path=require('node:path');
// Use the actual migrated constraints, not simplified shadow tables. The
// fixture's other referenced relations are all temporary, so this remains
// isolated even when CI starts from an empty disposable database.
const recallMigration=fs.readFileSync(path.join(__dirname,'../migrations/20261218170000_inventory_depth.sql'),'utf8');
function recallTempTable(table){
  const statement=recallMigration.match(new RegExp('CREATE TABLE IF NOT EXISTS '+table+' \\([\\s\\S]*?\\n\\);'));
  if(!statement)throw Error('Required recall migration table missing: '+table);
  return statement[0].replace('CREATE TABLE IF NOT EXISTS','CREATE TEMP TABLE');
}
const { mockQuery } = require('./setup');

const OWNER_ID = '00000000-0000-4000-8000-000000000001';
const OTHER_ID = '00000000-0000-4000-8000-000000000002';

jest.mock('../services/scopeModel', () => ({
  resolveRestaurantAccess: jest.fn(async () => ({
    id: 3, business_id: 42, effective_role: 'owner', membership_id: null,
    display_name: 'Urgent Diner', timezone: 'America/New_York', currency_code: 'HTG',
    address_city: null, address_state: null, settings: {},
  })),
}));
jest.mock('../services/permissionsService', () => ({
  getEffectivePermissions: jest.fn(async () => ({
    permissions: new Set(['inventory.view', 'inventory.update', 'inventory.manage']),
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

const inventory = require('../controllers/restaurantInventoryController');
const operations = require('../controllers/restaurantInventoryOperationsController');
const { reserveInventoryForOrder, consumeInventoryForOrder, restoreInventoryForOrder } = require('../services/restaurantInventoryOrderService');
const { draftAutoReorderRequests } = require('../services/restaurantInventoryReorderService');
const { assertLocationAccess } = require('../services/restaurantLocationAccessService');
const { logInventoryAudit } = require('../services/restaurantInventoryAuditService');

const rawUrl = process.env.INVENTORY_URGENT_TEST_DATABASE_URL;
if (rawUrl) {
  const url = new URL(rawUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.pathname !== '/inventory_urgent_test') {
    throw new Error('Inventory urgent tests require a loopback inventory_urgent_test database');
  }
}

(rawUrl ? describe : describe.skip)('inventory urgent ledger and receiving (PostgreSQL)', () => {
  let db;

  async function call(handler, { params = {}, body = {}, query = {}, userId = OWNER_ID } = {}) {
    let status = 200;
    let payload = null;
    let error = null;
    const res = {
      status(code) { status = code; return this; },
      json(value) { payload = value; return this; },
    };
    await handler(
      { params: { restaurantId: 3, ...params }, body, query, user: { id: userId } },
      res,
      (err) => { error = err; }
    );
    return { status, payload, error };
  }

  beforeAll(async () => {
    db = new Client({ connectionString: rawUrl });
    await db.connect();
  });
  afterAll(async () => { if (db) await db.end(); });

  beforeEach(async () => {
    await db.query('DISCARD TEMP');
    await db.query(`
      CREATE TEMP TABLE food_restaurants (id BIGINT PRIMARY KEY, business_id BIGINT,
        display_name TEXT, name TEXT, timezone TEXT, currency_code TEXT,
        address_city TEXT, address_state TEXT, settings JSONB DEFAULT '{}'::jsonb);
      INSERT INTO food_restaurants VALUES (3,42,'Urgent Diner','Urgent Diner','America/New_York','HTG',NULL,NULL,'{}');
      CREATE TEMP TABLE restaurant_locations (id BIGINT PRIMARY KEY, restaurant_id BIGINT,
        name TEXT, address_city TEXT, address_state TEXT, status TEXT DEFAULT 'active',
        is_primary BOOLEAN DEFAULT TRUE);
      INSERT INTO restaurant_locations (id,restaurant_id,name) VALUES (101,3,'Main');
      CREATE TEMP TABLE users (id UUID PRIMARY KEY, first_name TEXT, last_name TEXT, email TEXT);
      INSERT INTO users VALUES ('${OWNER_ID}','Owner','One',NULL), ('${OTHER_ID}','Other','Two',NULL);
      CREATE TEMP TABLE restaurant_inventory_storage_areas (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, name TEXT, area_type TEXT, is_active BOOLEAN DEFAULT TRUE,
        temperature_range TEXT, responsible_user_id UUID,
        client_operation_id UUID, payload_hash VARCHAR(64),
        created_by UUID, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (restaurant_id, name));
      CREATE TEMP TABLE restaurant_inventory_suppliers (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, name TEXT, is_active BOOLEAN DEFAULT TRUE,
        status TEXT DEFAULT 'active', category TEXT, contact_name TEXT, phone TEXT,
        email TEXT, lead_time_days INTEGER DEFAULT 0, rating NUMERIC,
        client_operation_id UUID, payload_hash VARCHAR(64), created_by UUID,
        last_delivery_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (restaurant_id, name));
      CREATE TEMP TABLE restaurant_inventory_items (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, name TEXT, category TEXT DEFAULT 'general',
        unit TEXT DEFAULT 'ea', quantity NUMERIC(12,3) DEFAULT 0,
        low_stock_threshold NUMERIC(12,3) DEFAULT 0, reorder_point NUMERIC(12,3) DEFAULT 0,
        critical_level NUMERIC(12,3) DEFAULT 0, par_level NUMERIC(12,3) DEFAULT 0,
        sku TEXT, supplier_name TEXT, supplier_id BIGINT, storage_area_id BIGINT,
        unit_cost NUMERIC(14,3) DEFAULT 0, unit_cost_currency_code VARCHAR(3),
        is_active BOOLEAN DEFAULT TRUE, deleted_at TIMESTAMPTZ, deleted_by UUID,
        client_operation_id UUID, payload_hash VARCHAR(64),
        last_counted_at TIMESTAMPTZ, created_by UUID,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_lots (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, inventory_item_id BIGINT, location_id BIGINT,
        lot_number VARCHAR(120), quantity NUMERIC(12,3) DEFAULT 0,
        received_quantity NUMERIC(12,3) DEFAULT 0, expires_at TIMESTAMPTZ,
        status VARCHAR(20) DEFAULT 'active', quarantine_reason TEXT,
        lot_operation_id UUID, lot_operation_hash VARCHAR(64),
        quarantined_at TIMESTAMPTZ, quarantined_by UUID,
        written_off_at TIMESTAMPTZ, written_off_by UUID,
        receipt_id BIGINT, received_by UUID, transfer_id BIGINT,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_lot_consumptions (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, lot_id BIGINT, inventory_item_id BIGINT,
        food_order_id BIGINT, quantity NUMERIC(12,3),
        restored_quantity NUMERIC(12,3) DEFAULT 0, created_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_adjustments (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, item_id BIGINT, item_name TEXT,
        adjustment_type TEXT, quantity_delta NUMERIC(12,3), quantity_after NUMERIC(12,3),
        note TEXT, reason TEXT, adjusted_by UUID, client_operation_id UUID,
        payload_hash VARCHAR(64), source_type TEXT, source_id BIGINT,
        created_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_purchase_requests (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, item_name TEXT,
        requested_quantity NUMERIC(12,3), unit TEXT, supplier_name TEXT, supplier_id BIGINT,
        status TEXT DEFAULT 'pending', eta_window TEXT, note TEXT, requested_by UUID,
        approved_by UUID, approved_at TIMESTAMPTZ, estimated_cost NUMERIC(12,2),
        estimated_unit_cost_cents INTEGER, estimated_currency_code VARCHAR(3),
        urgency TEXT DEFAULT 'medium', client_operation_id UUID,
        source TEXT DEFAULT 'manual', inventory_item_id BIGINT, auto_reorder_key VARCHAR(180),
        received_quantity NUMERIC(12,3) DEFAULT 0, payload_hash VARCHAR(64),
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE UNIQUE INDEX uq_urgent_auto_reorder_open
        ON restaurant_inventory_purchase_requests(restaurant_id, auto_reorder_key)
        WHERE auto_reorder_key IS NOT NULL
          AND status IN ('pending','approved','ordered','partially_received');
      CREATE TEMP TABLE restaurant_inventory_supplier_issues (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, supplier_name TEXT, issue TEXT,
        status TEXT DEFAULT 'open', related_purchase_request_id BIGINT, reported_by UUID,
        issue_type TEXT, delivery_reference TEXT, affected_item_names JSONB DEFAULT '[]'::jsonb,
        client_operation_id UUID, payload_hash VARCHAR(64),
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_transfers (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, item_id BIGINT, item_name TEXT,
        quantity NUMERIC(12,3), unit TEXT, from_area_id BIGINT, to_area_id BIGINT,
        from_area_name TEXT, to_area_name TEXT, status TEXT DEFAULT 'completed',
        note TEXT, transferred_by UUID, client_operation_id UUID, payload_hash VARCHAR(64),
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_receipts (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, supplier_id BIGINT, supplier_name TEXT,
        invoice_number TEXT, status TEXT DEFAULT 'received', general_note TEXT,
        purchase_request_id BIGINT, invoice_match_status TEXT DEFAULT 'unmatched',
        invoice_total_cents INTEGER, invoice_currency_code VARCHAR(3),
        matched_at TIMESTAMPTZ, matched_by UUID, received_by UUID, received_at TIMESTAMPTZ,
        expected_supplier_id BIGINT, expected_supplier_name TEXT,
        supplier_mismatch_reason TEXT, supplier_mismatch_approved_by UUID,
        invoice_expected_total_cents INTEGER, invoice_variance_cents INTEGER,
        invoice_variance_bps INTEGER,
        client_operation_id UUID, payload_hash VARCHAR(64),
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_operation_replays (
        id BIGSERIAL PRIMARY KEY, restaurant_id BIGINT, client_operation_id UUID,
        operation_type VARCHAR(60), payload_hash VARCHAR(64), entity_type VARCHAR(60),
        entity_id BIGINT, location_id BIGINT, actor_user_id UUID, response JSONB,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (restaurant_id, entity_type, client_operation_id));
      CREATE UNIQUE INDEX uq_urgent_supplier_invoice
        ON restaurant_inventory_receipts (
          restaurant_id,
          (COALESCE(supplier_id::text, 'name:' || LOWER(BTRIM(supplier_name)))),
          (LOWER(BTRIM(invoice_number))))
        WHERE invoice_number IS NOT NULL AND BTRIM(invoice_number) <> ''
          AND status NOT IN ('rejected', 'cancelled');
      CREATE TEMP TABLE restaurant_inventory_receipt_lines (id BIGSERIAL PRIMARY KEY,
        receipt_id BIGINT, restaurant_id BIGINT, item_id BIGINT, item_name TEXT,
        expected_quantity NUMERIC(12,3) DEFAULT 0, received_quantity NUMERIC(12,3) DEFAULT 0,
        accepted_quantity NUMERIC(12,3) DEFAULT 0, unit TEXT, unit_cost_cents INTEGER,
        issue_type TEXT, issue_note TEXT, lot_number VARCHAR(120), expires_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_vendor_price_history (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, supplier_id BIGINT, inventory_item_id BIGINT, unit TEXT,
        unit_cost_cents INTEGER, currency_code VARCHAR(3), source_type TEXT,
        source_id BIGINT, recorded_by UUID, recorded_at TIMESTAMPTZ DEFAULT NOW(),
        created_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_supplier_catalog (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, supplier_id BIGINT, inventory_item_id BIGINT,
        supplier_sku TEXT, pack_quantity NUMERIC DEFAULT 1, pack_unit TEXT,
        unit_cost NUMERIC(14,3) DEFAULT 0, currency_code VARCHAR(3) DEFAULT 'USD',
        lead_time_days INTEGER, is_preferred BOOLEAN DEFAULT FALSE,
        is_active BOOLEAN DEFAULT TRUE, created_by UUID,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (restaurant_id, supplier_id, inventory_item_id));
      CREATE TEMP TABLE restaurant_inventory_order_reservations (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, inventory_item_id BIGINT,
        food_order_id BIGINT, food_order_item_id BIGINT, menu_item_id BIGINT,
        quantity NUMERIC(12,3), status TEXT DEFAULT 'reserved', expires_at TIMESTAMPTZ,
        released_at TIMESTAMPTZ, consumed_at TIMESTAMPTZ,
        restored_quantity NUMERIC(12,3) DEFAULT 0,
        UNIQUE (food_order_item_id, inventory_item_id));
      CREATE TEMP TABLE food_menu_items (id BIGINT PRIMARY KEY, restaurant_id BIGINT,
        name TEXT, price_cents INTEGER DEFAULT 0, currency_code VARCHAR(3),
        publication_status TEXT DEFAULT 'published', archived_at TIMESTAMPTZ,
        sort_order INTEGER DEFAULT 0,
        is_available BOOLEAN DEFAULT TRUE, manual_available BOOLEAN DEFAULT TRUE,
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
      CREATE TEMP TABLE food_order_item_modifiers (id BIGSERIAL, order_item_id BIGINT, modifier_id BIGINT);
      CREATE TEMP TABLE restaurant_inventory_refund_restores (
        id BIGSERIAL, restaurant_id BIGINT, location_id BIGINT, food_order_id BIGINT,
        food_order_item_id BIGINT, dish_quantity INTEGER, idempotency_key TEXT,
        payload_hash TEXT, actor_user_id UUID, created_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_pos_payments (
        id BIGSERIAL, restaurant_id BIGINT, food_order_id BIGINT, payment_type TEXT,
        amount_cents INTEGER, status TEXT, metadata JSONB DEFAULT '{}'::jsonb);
      CREATE TEMP TABLE restaurant_store_menu_overrides (restaurant_id BIGINT, location_id BIGINT,
        menu_item_id BIGINT, is_available BOOLEAN, available_again_at TIMESTAMPTZ,
        inventory_available BOOLEAN, inventory_availability_state TEXT,
        updated_by UUID, updated_at TIMESTAMPTZ,
        PRIMARY KEY (restaurant_id, location_id, menu_item_id));
      CREATE TEMP TABLE restaurant_inventory_availability_events (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, inventory_item_id BIGINT, menu_item_id BIGINT,
        previous_available BOOLEAN, next_available BOOLEAN, reason TEXT,
        created_by UUID, created_at TIMESTAMPTZ DEFAULT NOW());
    `);
    for(const table of ['restaurant_inventory_recalls','restaurant_inventory_recall_lots']){
      await db.query(recallTempTable(table));
    }
    let pending = Promise.resolve();
    mockQuery.mockImplementation((sql, params) => {
      const result = pending.then(() => db.query(sql, params));
      pending = result.catch(() => {});
      return result;
    });
  });

  async function seedItem(overrides = {}) {
    const { rows: [item] } = await db.query(
      `INSERT INTO restaurant_inventory_items
         (restaurant_id, location_id, name, unit, quantity, reorder_point, par_level, unit_cost)
       VALUES (3,101,$1,$2,$3,$4,$5,$6) RETURNING *`,
      [overrides.name || 'Milk', overrides.unit || 'ea', overrides.quantity ?? 10,
        overrides.reorderPoint ?? 2, overrides.parLevel ?? 20, overrides.unitCost ?? 0]
    );
    return item;
  }

  async function seedLot(itemId, quantity, { expires = null, status = 'active' } = {}) {
    const { rows: [lot] } = await db.query(
      `INSERT INTO restaurant_inventory_lots
         (restaurant_id, inventory_item_id, location_id, quantity, received_quantity, expires_at, status)
       VALUES (3,$1,101,$2,$2,$3,$4) RETURNING *`,
      [itemId, quantity, expires, status]
    );
    return lot;
  }

  test('expired stock is excluded from usable, reservation, and consumption', async () => {
    const item = await seedItem({ quantity: 10 });
    await seedLot(item.id, 10, { expires: new Date(Date.now() - 86400000) });
    await db.query(`INSERT INTO food_menu_items (id,restaurant_id,name) VALUES (41,3,'Latte')`);
    await db.query(
      `INSERT INTO restaurant_inventory_item_mappings
         (restaurant_id, inventory_item_id, menu_item_id, usage_label, required_quantity)
       VALUES (3,$1,41,'milk',1)`, [item.id]
    );

    const list = await call(inventory.listItems);
    expect(list.error).toBeNull();
    expect(Number(list.payload.items[0].usable_quantity)).toBe(0);
    expect(Number(list.payload.items[0].available_quantity)).toBe(0);
    expect(Number(list.payload.items[0].expired_quantity)).toBe(10);
    expect(list.payload.items[0].is_low).toBe(true);

    await expect(reserveInventoryForOrder(db, {
      restaurantId: 3, orderId: 7, locationId: 101,
      orderItems: [{ id: 8, menuItemId: 41, quantity: 1 }],
    })).rejects.toMatchObject({ code: 'inventory_unavailable' });

    // Even a pre-existing reservation cannot consume purely expired stock.
    await db.query(
      `INSERT INTO restaurant_inventory_order_reservations
         (restaurant_id, location_id, food_order_id, food_order_item_id, inventory_item_id, menu_item_id, quantity)
       VALUES (3,101,7,8,$1,41,1)`, [item.id]
    );
    await expect(consumeInventoryForOrder(db, {
      restaurantId: 3, orderId: 7, locationId: 101,
    })).rejects.toMatchObject({ code: 'inventory_consistency_conflict' });
    const { rows: [after] } = await db.query(
      'SELECT quantity FROM restaurant_inventory_items WHERE id = $1', [item.id]
    );
    expect(Number(after.quantity)).toBe(10);
  });

  test('adjustments move lots FEFO, receive creates a lot, over-waste is refused not clamped', async () => {
    const item = await seedItem({ quantity: 10 });
    const soon = await seedLot(item.id, 4, { expires: new Date(Date.now() + 86400000) });
    const later = await seedLot(item.id, 6, { expires: new Date(Date.now() + 30 * 86400000) });

    const waste = await call(inventory.adjustItem, {
      params: { itemId: item.id }, body: { type: 'waste', delta: 5, reason: 'spoilage' },
    });
    expect(waste.error).toBeNull();
    expect(Number(waste.payload.item.quantity)).toBe(5);
    const lots = (await db.query(
      'SELECT id, quantity FROM restaurant_inventory_lots ORDER BY id'
    )).rows;
    expect(Number(lots.find((l) => Number(l.id) === Number(soon.id)).quantity)).toBe(0);
    expect(Number(lots.find((l) => Number(l.id) === Number(later.id)).quantity)).toBe(5);

    const over = await call(inventory.adjustItem, {
      params: { itemId: item.id }, body: { type: 'waste', delta: 99 },
    });
    expect(over.error).toMatchObject({ status: 409, code: 'insufficient_usable_stock' });
    const negativeCount = await call(inventory.adjustItem, {
      params: { itemId: item.id }, body: { type: 'count', quantity: -1 },
    });
    expect(negativeCount.error).toMatchObject({ status: 400 });

    const receive = await call(inventory.adjustItem, {
      params: { itemId: item.id },
      body: { type: 'receive', delta: 3, lotNumber: 'L-9', expiresAt: '2027-01-01' },
    });
    expect(receive.error).toBeNull();
    const { rows: [lot] } = await db.query(
      `SELECT * FROM restaurant_inventory_lots WHERE lot_number = 'L-9'`
    );
    expect(Number(lot.quantity)).toBe(3);
    expect(lot.expires_at).toBeTruthy();
  });

  test('count protects reserved and quarantined stock; write-off records shrinkage', async () => {
    const item = await seedItem({ quantity: 10 });
    const expired = await seedLot(item.id, 4, { expires: new Date(Date.now() - 86400000) });
    await seedLot(item.id, 6, { expires: new Date(Date.now() + 86400000) });
    await db.query(
      `INSERT INTO restaurant_inventory_order_reservations
         (restaurant_id, location_id, food_order_id, food_order_item_id, inventory_item_id, quantity, expires_at)
       VALUES (3,101,7,8,$1,5,NOW() + INTERVAL '1 hour')`, [item.id]
    );
    const belowReserved = await call(inventory.adjustItem, {
      params: { itemId: item.id }, body: { type: 'count', quantity: 4 },
    });
    expect(belowReserved.error).toMatchObject({ code: 'count_below_reserved' });

    const writeOff = await call(inventory.writeOffLot, {
      params: { itemId: item.id, lotId: expired.id }, body: { reason: 'expired' },
    });
    expect(writeOff.error).toBeNull();
    expect(Number(writeOff.payload.item.quantity)).toBe(6);
    const { rows: [adj] } = await db.query(
      `SELECT adjustment_type, quantity_delta FROM restaurant_inventory_adjustments
        WHERE adjustment_type = 'write_off'`
    );
    expect(Number(adj.quantity_delta)).toBe(-4);
  });

  test('idempotency replay with a different payload conflicts', async () => {
    const item = await seedItem({ quantity: 10 });
    const operationId = '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e09';
    const first = await call(inventory.adjustItem, {
      params: { itemId: item.id },
      body: { type: 'receive', delta: 2, clientOperationId: operationId },
    });
    expect(first.error).toBeNull();
    const replay = await call(inventory.adjustItem, {
      params: { itemId: item.id },
      body: { type: 'receive', delta: 2, clientOperationId: operationId },
    });
    expect(replay.payload.replayed).toBe(true);
    const conflict = await call(inventory.adjustItem, {
      params: { itemId: item.id },
      body: { type: 'receive', delta: 5, clientOperationId: operationId },
    });
    expect(conflict.error).toMatchObject({ status: 409, code: 'idempotency_conflict' });
    const { rows: [after] } = await db.query(
      'SELECT quantity FROM restaurant_inventory_items WHERE id = $1', [item.id]
    );
    expect(Number(after.quantity)).toBe(12);
  });

  test('purchase requests are born pending and follow the transition machine', async () => {
    const bornReceived = await call(inventory.createPurchaseRequest, {
      body: { itemName: 'Milk', requestedQuantity: 5, status: 'received' },
    });
    expect(bornReceived.error).toMatchObject({ status: 409 });

    const created = await call(inventory.createPurchaseRequest, {
      body: { itemName: 'Milk', requestedQuantity: 5, supplierName: 'Dairy Co' },
    });
    expect(created.error).toBeNull();
    const requestId = created.payload.request.id;
    expect(created.payload.request.status).toBe('pending');

    const skipApproval = await call(inventory.updatePurchaseRequest, {
      params: { requestId }, body: { status: 'ordered' }, userId: OTHER_ID,
    });
    expect(skipApproval.error).toMatchObject({ code: 'purchase_request_invalid_transition' });

    const selfApprove = await call(inventory.updatePurchaseRequest, {
      params: { requestId }, body: { status: 'approved' },
    });
    expect(selfApprove.error).toMatchObject({ code: 'purchase_approval_self_approval' });

    const approved = await call(inventory.updatePurchaseRequest, {
      params: { requestId }, body: { status: 'approved' }, userId: OTHER_ID,
    });
    expect(approved.error).toBeNull();
    expect(approved.payload.request.approved_by).toBe(OTHER_ID);

    // Material edit after approval resets to pending and clears approver.
    const edited = await call(inventory.updatePurchaseRequest, {
      params: { requestId }, body: { requestedQuantity: 50 }, userId: OTHER_ID,
    });
    expect(edited.error).toBeNull();
    expect(edited.payload.request.status).toBe('pending');
    expect(edited.payload.request.approved_by).toBeNull();

    const rejected = await call(inventory.updatePurchaseRequest, {
      params: { requestId }, body: { status: 'rejected' }, userId: OTHER_ID,
    });
    expect(rejected.payload.request.status).toBe('rejected');
    const resurrect = await call(inventory.updatePurchaseRequest, {
      params: { requestId }, body: { status: 'approved' }, userId: OTHER_ID,
    });
    expect(resurrect.error).toMatchObject({ code: 'purchase_request_invalid_transition' });
  });

  async function approvedRequest(item, quantity = 10) {
    const created = await call(inventory.createPurchaseRequest, {
      body: {
        itemName: item.name, requestedQuantity: quantity, unit: item.unit,
        supplierName: 'Dairy Co', inventoryItemId: item.id,
        estimatedUnitCostCents: 1250, estimatedCurrencyCode: 'HTG',
      },
    });
    const requestId = created.payload.request.id;
    await call(inventory.updatePurchaseRequest, {
      params: { requestId }, body: { status: 'approved' }, userId: OTHER_ID,
    });
    await call(inventory.updatePurchaseRequest, {
      params: { requestId }, body: { status: 'ordered' }, userId: OTHER_ID,
    });
    return requestId;
  }

  test('receipts: pending refused, partial stays open and unmatched, over and wrong item refused', async () => {
    const item = await seedItem({ quantity: 0 });
    const other = await seedItem({ name: 'Eggs', quantity: 0 });
    const pending = await call(inventory.createPurchaseRequest, {
      body: { itemName: 'Milk', requestedQuantity: 10, inventoryItemId: item.id },
    });
    const againstPending = await call(operations.createReceipt, {
      body: {
        supplierName: 'Dairy Co', purchaseRequestId: pending.payload.request.id,
        lines: [{ itemId: item.id, receivedQuantity: 10, acceptedQuantity: 10 }],
      },
    });
    expect(againstPending.error).toMatchObject({ code: 'purchase_request_not_receivable' });

    const requestId = await approvedRequest(item, 10);
    const wrongItem = await call(operations.createReceipt, {
      body: {
        supplierName: 'Dairy Co', purchaseRequestId: requestId,
        lines: [{ itemId: other.id, receivedQuantity: 1, acceptedQuantity: 1 }],
      },
    });
    expect(wrongItem.error).toMatchObject({ code: 'receipt_item_mismatch' });

    const over = await call(operations.createReceipt, {
      body: {
        supplierName: 'Dairy Co', purchaseRequestId: requestId,
        lines: [{ itemId: item.id, receivedQuantity: 11, acceptedQuantity: 11 }],
      },
    });
    expect(over.error).toMatchObject({ code: 'receipt_over_quantity' });

    const partial = await call(operations.createReceipt, {
      body: {
        supplierName: 'Dairy Co', purchaseRequestId: requestId, invoiceNumber: 'INV-1',
        invoiceTotalCents: 5000,
        lines: [{
          itemId: item.id, receivedQuantity: 4, acceptedQuantity: 4,
          lotNumber: 'L-1', expiresAt: '2027-02-01',
        }],
      },
    });
    expect(partial.error).toBeNull();
    expect(partial.payload.receipt.status).toBe('partial');
    expect(partial.payload.receipt.invoice_match_status).toBe('exception');
    let request = (await db.query(
      'SELECT status, received_quantity FROM restaurant_inventory_purchase_requests WHERE id = $1',
      [requestId]
    )).rows[0];
    expect(request.status).toBe('partially_received');
    expect(Number(request.received_quantity)).toBe(4);

    const rest = await call(operations.createReceipt, {
      body: {
        supplierName: 'Dairy Co', purchaseRequestId: requestId, invoiceNumber: 'INV-2',
        invoiceTotalCents: 7500,
        lines: [{ itemId: item.id, receivedQuantity: 6, acceptedQuantity: 6, lotNumber: 'L-2' }],
      },
    });
    expect(rest.error).toBeNull();
    expect(rest.payload.receipt.status).toBe('received');
    expect(rest.payload.receipt.invoice_match_status).toBe('matched');
    request = (await db.query(
      'SELECT status, received_quantity FROM restaurant_inventory_purchase_requests WHERE id = $1',
      [requestId]
    )).rows[0];
    expect(request.status).toBe('received');
    expect(Number(request.received_quantity)).toBe(10);
    const { rows: [stock] } = await db.query(
      'SELECT quantity FROM restaurant_inventory_items WHERE id = $1', [item.id]
    );
    expect(Number(stock.quantity)).toBe(10);
  });

  test('auto-reorder uses usable stock, aligns at reorder point, and repeats after terminal', async () => {
    const item = await seedItem({ quantity: 10, reorderPoint: 5, parLevel: 20, unitCost: 2.5 });
    await db.query(`UPDATE restaurant_inventory_items SET unit_cost_currency_code='HTG' WHERE id=$1`, [item.id]);
    // All on-hand is expired, so usable is 0 and a draft is due.
    await seedLot(item.id, 10, { expires: new Date(Date.now() - 86400000) });
    const first = await draftAutoReorderRequests(db, { restaurantId: 3, actorUserId: OWNER_ID });
    expect(first.created).toHaveLength(1);
    expect(Number(first.created[0].estimated_unit_cost_cents)).toBe(250);

    const again = await draftAutoReorderRequests(db, { restaurantId: 3, actorUserId: OWNER_ID });
    expect(again.created).toHaveLength(0);
    expect(again.skipped[0].reason).toBe('open_request_exists');

    await db.query(
      `UPDATE restaurant_inventory_purchase_requests SET status = 'cancelled' WHERE id = $1`,
      [first.created[0].id]
    );
    const repeat = await draftAutoReorderRequests(db, { restaurantId: 3, actorUserId: OWNER_ID });
    expect(repeat.created).toHaveLength(1);
  });

  test('delete is soft and blocked by reservations or open requests', async () => {
    const item = await seedItem({ quantity: 5 });
    await db.query(
      `INSERT INTO restaurant_inventory_order_reservations
         (restaurant_id, location_id, food_order_id, food_order_item_id, inventory_item_id, quantity, expires_at)
       VALUES (3,101,7,8,$1,1,NOW() + INTERVAL '1 hour')`, [item.id]
    );
    const blocked = await call(inventory.deleteItem, { params: { itemId: item.id } });
    expect(blocked.error).toMatchObject({ code: 'inventory_item_in_use' });

    await db.query(`UPDATE restaurant_inventory_order_reservations SET status = 'released'`);
    const deleted = await call(inventory.deleteItem, { params: { itemId: item.id } });
    expect(deleted.error).toBeNull();
    const { rows: [row] } = await db.query(
      'SELECT is_active, deleted_at FROM restaurant_inventory_items WHERE id = $1', [item.id]
    );
    expect(row.is_active).toBe(false);
    expect(row.deleted_at).toBeTruthy();
    const list = await call(inventory.listItems);
    expect(list.payload.items).toHaveLength(0);
  });

  // ── Review fixes (HIGH1-4, MED5-10) ──────────────────────────────────

  test('restore into a written-off or quarantined lot lands in a new active lot', async () => {
    const item = await seedItem({ quantity: 6 });
    const held = await seedLot(item.id, 6, { status: 'quarantined' });
    await db.query(
      `INSERT INTO restaurant_inventory_order_reservations
         (restaurant_id, location_id, food_order_id, food_order_item_id, inventory_item_id, quantity, status, consumed_at)
       VALUES (3,101,7,8,$1,4,'consumed',NOW())`, [item.id]
    );
    await db.query(
      `INSERT INTO restaurant_inventory_lot_consumptions
         (restaurant_id, lot_id, inventory_item_id, food_order_id, quantity)
       VALUES (3,$1,$2,7,4)`, [held.id, item.id]
    );
    const restored = await restoreInventoryForOrder(db, {
      restaurantId: 3, orderId: 7, locationId: 101, actorUserId: OWNER_ID,
    });
    expect(restored.restored).toBe(1);
    const lots = (await db.query(
      'SELECT status, quantity FROM restaurant_inventory_lots ORDER BY id'
    )).rows;
    expect(lots).toHaveLength(2);
    expect(lots[0].status).toBe('quarantined');
    expect(Number(lots[0].quantity)).toBe(6);
    expect(lots[1].status).toBe('active');
    expect(Number(lots[1].quantity)).toBe(4);
    const { rows: [after] } = await db.query(
      'SELECT quantity FROM restaurant_inventory_items WHERE id = $1', [item.id]
    );
    expect(Number(after.quantity)).toBe(10);
  });

  test('invoice-match relink is locked, validated, and counts receiving atomically', async () => {
    const item = await seedItem({ quantity: 0 });
    const requestId = await approvedRequest(item, 10);
    // Unlinked receipt first (counts for nothing yet).
    const unlinked = await call(operations.createReceipt, {
      body: {
        supplierName: 'Dairy Co',
        lines: [{ itemId: item.id, receivedQuantity: 4, acceptedQuantity: 4 }],
      },
    });
    expect(unlinked.error).toBeNull();
    expect(unlinked.payload.receipt.invoice_currency_code).toBe('HTG');
    const receiptId = unlinked.payload.receipt.id;

    const linked = await call(operations.updateReceiptInvoiceMatch, {
      params: { receiptId },
      body: { invoiceMatchStatus: 'exception', purchaseRequestId: requestId },
    });
    expect(linked.error).toBeNull();
    expect(linked.payload.receipt.status).toBe('partial');
    let request = (await db.query(
      'SELECT status, received_quantity FROM restaurant_inventory_purchase_requests WHERE id = $1',
      [requestId]
    )).rows[0];
    expect(request.status).toBe('partially_received');
    expect(Number(request.received_quantity)).toBe(4);

    // Relinking to a different request is refused.
    const otherRequestId = await approvedRequest(item, 10);
    const relink = await call(operations.updateReceiptInvoiceMatch, {
      params: { receiptId },
      body: { invoiceMatchStatus: 'exception', purchaseRequestId: otherRequestId },
    });
    expect(relink.error).toMatchObject({ status: 409, code: 'receipt_purchase_request_locked' });

    // A receipt for the wrong supplier cannot link at all.
    const wrongSupplier = await call(operations.createReceipt, {
      body: {
        supplierName: 'Other Co',
        lines: [{ itemId: item.id, receivedQuantity: 1, acceptedQuantity: 1 }],
      },
    });
    const badLink = await call(operations.updateReceiptInvoiceMatch, {
      params: { receiptId: wrongSupplier.payload.receipt.id },
      body: { invoiceMatchStatus: 'exception', purchaseRequestId: otherRequestId },
    });
    expect(badLink.error).toMatchObject({ code: 'receipt_supplier_mismatch' });

    // Over-quantity link is refused before anything counts.
    const overReceipt = await call(operations.createReceipt, {
      body: {
        supplierName: 'Dairy Co',
        lines: [{ itemId: item.id, receivedQuantity: 99, acceptedQuantity: 99 }],
      },
    });
    const overLink = await call(operations.updateReceiptInvoiceMatch, {
      params: { receiptId: overReceipt.payload.receipt.id },
      body: { invoiceMatchStatus: 'exception', purchaseRequestId: otherRequestId },
    });
    expect(overLink.error).toMatchObject({ code: 'receipt_over_quantity' });
    request = (await db.query(
      'SELECT status, received_quantity FROM restaurant_inventory_purchase_requests WHERE id = $1',
      [otherRequestId]
    )).rows[0];
    expect(request.status).toBe('ordered');
    expect(Number(request.received_quantity)).toBe(0);
  });

  test('request unit is tied to the item unit on create, update, and receiving', async () => {
    const item = await seedItem({ quantity: 0, unit: 'kg' });
    const wrongUnit = await call(inventory.createPurchaseRequest, {
      body: { itemName: 'Milk', requestedQuantity: 5, unit: 'cases', inventoryItemId: item.id },
    });
    expect(wrongUnit.error).toMatchObject({ status: 400 });
    const created = await call(inventory.createPurchaseRequest, {
      body: { itemName: 'Milk', requestedQuantity: 5, inventoryItemId: item.id, supplierName: 'Dairy Co' },
    });
    expect(created.error).toBeNull();
    expect(created.payload.request.unit).toBe('kg');
    const requestId = created.payload.request.id;
    const badEdit = await call(inventory.updatePurchaseRequest, {
      params: { requestId }, body: { unit: 'cases' }, userId: OTHER_ID,
    });
    expect(badEdit.error).toMatchObject({ status: 400 });

    // Legacy name-only request in a different unit cannot receive this item.
    const legacy = await call(inventory.createPurchaseRequest, {
      body: { itemName: 'Milk', requestedQuantity: 5, unit: 'cases', supplierName: 'Dairy Co' },
    });
    const legacyId = legacy.payload.request.id;
    await call(inventory.updatePurchaseRequest, {
      params: { requestId: legacyId }, body: { status: 'approved' }, userId: OTHER_ID,
    });
    const receive = await call(operations.createReceipt, {
      body: {
        supplierName: 'Dairy Co', purchaseRequestId: legacyId,
        lines: [{ itemId: item.id, receivedQuantity: 1, acceptedQuantity: 1 }],
      },
    });
    expect(receive.error).toMatchObject({ code: 'receipt_unit_mismatch' });
  });

  test('zero-accepted receipt is rejected and leaves the request receivable', async () => {
    const item = await seedItem({ quantity: 0 });
    const requestId = await approvedRequest(item, 10);
    const rejected = await call(operations.createReceipt, {
      body: {
        supplierName: 'Dairy Co', purchaseRequestId: requestId,
        lines: [{ itemId: item.id, receivedQuantity: 10, acceptedQuantity: 0, issueType: 'poor_quality' }],
      },
    });
    expect(rejected.error).toBeNull();
    expect(rejected.payload.receipt.status).toBe('rejected');
    expect(rejected.payload.receipt.invoice_match_status).toBe('exception');
    const request = (await db.query(
      'SELECT status, received_quantity FROM restaurant_inventory_purchase_requests WHERE id = $1',
      [requestId]
    )).rows[0];
    expect(request.status).toBe('ordered');
    expect(Number(request.received_quantity)).toBe(0);
    // Still cancellable, and a legacy zero-received partial can cancel too.
    await db.query(
      `UPDATE restaurant_inventory_purchase_requests SET status = 'partially_received' WHERE id = $1`,
      [requestId]
    );
    const closeShort = await call(inventory.updatePurchaseRequest, {
      params: { requestId }, body: { status: 'received' }, userId: OTHER_ID,
    });
    expect(closeShort.error).toMatchObject({ code: 'purchase_request_nothing_received' });
    const cancelled = await call(inventory.updatePurchaseRequest, {
      params: { requestId }, body: { status: 'cancelled' }, userId: OTHER_ID,
    });
    expect(cancelled.error).toBeNull();
    expect(cancelled.payload.request.status).toBe('cancelled');
  });

  test('reorder skips name-only open requests and inactive supplier tuples', async () => {
    const item = await seedItem({ quantity: 1, reorderPoint: 5, parLevel: 20, unitCost: 3 });
    await db.query(
      `UPDATE restaurant_inventory_items SET unit_cost_currency_code = 'HTG' WHERE id = $1`, [item.id]
    );
    const { rows: [supplier] } = await db.query(
      `INSERT INTO restaurant_inventory_suppliers (restaurant_id, name, status)
       VALUES (3,'Dead Co','inactive') RETURNING *`
    );
    await db.query(
      `UPDATE restaurant_inventory_items SET supplier_id = $1, supplier_name = 'Dead Co' WHERE id = $2`,
      [supplier.id, item.id]
    );
    // Name-only open request at the same store blocks the draft.
    await db.query(
      `INSERT INTO restaurant_inventory_purchase_requests
         (restaurant_id, location_id, item_name, requested_quantity, unit, status)
       VALUES (3,101,'Milk',5,'ea','approved')`
    );
    const blocked = await draftAutoReorderRequests(db, { restaurantId: 3, actorUserId: OWNER_ID });
    expect(blocked.created).toHaveLength(0);
    expect(blocked.skipped[0].reason).toBe('open_request_exists');

    await db.query(`UPDATE restaurant_inventory_purchase_requests SET status = 'cancelled'`);
    const drafted = await draftAutoReorderRequests(db, { restaurantId: 3, actorUserId: OWNER_ID });
    expect(drafted.created).toHaveLength(1);
    // Inactive supplier is never drafted against; price and currency stay
    // the item tuple.
    expect(drafted.created[0].supplier_id).toBeNull();
    expect(drafted.created[0].supplier_name).toBeNull();
    expect(Number(drafted.created[0].estimated_unit_cost_cents)).toBe(300);
    expect(drafted.created[0].estimated_currency_code).toBe('HTG');
  });

  test('null-location lots consume at the item store; foreign-store lots fail closed', async () => {
    const item = await seedItem({ quantity: 10 });
    const bucket = await seedLot(item.id, 10);
    await db.query('UPDATE restaurant_inventory_lots SET location_id = NULL WHERE id = $1', [bucket.id]);
    const waste = await call(inventory.adjustItem, {
      params: { itemId: item.id }, body: { type: 'waste', delta: 4 },
    });
    expect(waste.error).toBeNull();
    let lot = (await db.query('SELECT quantity FROM restaurant_inventory_lots WHERE id = $1', [bucket.id])).rows[0];
    expect(Number(lot.quantity)).toBe(6);

    const foreign = await seedItem({ name: 'Eggs', quantity: 10 });
    const foreignLot = await seedLot(foreign.id, 10);
    await db.query('UPDATE restaurant_inventory_lots SET location_id = 999 WHERE id = $1', [foreignLot.id]);
    const blocked = await call(inventory.adjustItem, {
      params: { itemId: foreign.id }, body: { type: 'waste', delta: 1 },
    });
    expect(blocked.error).toMatchObject({ code: 'inventory_consistency_conflict' });
    const after = (await db.query(
      'SELECT quantity FROM restaurant_inventory_items WHERE id = $1', [foreign.id]
    )).rows[0];
    expect(Number(after.quantity)).toBe(10);
    lot = (await db.query('SELECT quantity FROM restaurant_inventory_lots WHERE id = $1', [foreignLot.id])).rows[0];
    expect(Number(lot.quantity)).toBe(10);
  });

  test('write-off reconciles lot drift at the actual on-hand delta and replays safely', async () => {
    const item = await seedItem({ quantity: 3 });
    const lot = await seedLot(item.id, 10, { expires: new Date(Date.now() - 86400000) });
    const operationId = '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e10';
    const writeOff = await call(inventory.writeOffLot, {
      params: { itemId: item.id, lotId: lot.id },
      body: { reason: 'expired', clientOperationId: operationId },
    });
    expect(writeOff.error).toBeNull();
    expect(Number(writeOff.payload.item.quantity)).toBe(0);
    const { rows: [adj] } = await db.query(
      `SELECT quantity_delta, note FROM restaurant_inventory_adjustments WHERE adjustment_type = 'write_off'`
    );
    expect(Number(adj.quantity_delta)).toBe(-3);
    expect(adj.note).toContain('discrepancy 7');

    const replay = await call(inventory.writeOffLot, {
      params: { itemId: item.id, lotId: lot.id },
      body: { reason: 'expired', clientOperationId: operationId },
    });
    expect(replay.error).toBeNull();
    expect(replay.payload.replayed).toBe(true);
    const conflict = await call(inventory.writeOffLot, {
      params: { itemId: item.id, lotId: lot.id },
      body: { reason: 'damaged', clientOperationId: operationId },
    });
    expect(conflict.error).toMatchObject({ code: 'idempotency_conflict' });
    const count = (await db.query(
      `SELECT COUNT(*)::int AS n FROM restaurant_inventory_adjustments WHERE adjustment_type = 'write_off'`
    )).rows[0];
    expect(count.n).toBe(1);
  });

  test('quarantine release is audited, refuses expired, and flags reserved', async () => {
    const item = await seedItem({ quantity: 10 });
    const lot = await seedLot(item.id, 6, {
      status: 'quarantined', expires: new Date(Date.now() + 86400000),
    });
    await seedLot(item.id, 4);
    await db.query(
      `INSERT INTO restaurant_inventory_order_reservations
         (restaurant_id, location_id, food_order_id, food_order_item_id, inventory_item_id, quantity, expires_at)
       VALUES (3,101,7,8,$1,2,NOW() + INTERVAL '1 hour')`, [item.id]
    );
    const released = await call(inventory.releaseQuarantineLot, {
      params: { itemId: item.id, lotId: lot.id }, body: { reason: 'cleared' },
    });
    expect(released.error).toBeNull();
    expect(released.payload.lot.status).toBe('active');
    expect(Number(released.payload.reserved_quantity)).toBe(2);

    const expiredLot = await seedLot(item.id, 1, {
      status: 'quarantined', expires: new Date(Date.now() - 86400000),
    });
    const refused = await call(inventory.releaseQuarantineLot, {
      params: { itemId: item.id, lotId: expiredLot.id }, body: {},
    });
    expect(refused.error).toMatchObject({ code: 'inventory_lot_expired' });
  });

  test('manual release refuses an active recall hold using the migrated schema',async()=>{
    const item=await seedItem({quantity:10});
    const lot=await seedLot(item.id,10,{status:'quarantined'});
    const {rows:[recall]}=await db.query("INSERT INTO restaurant_inventory_recalls(restaurant_id,title,status) VALUES(3,'Synthetic recall','contained') RETURNING id");
    await db.query("INSERT INTO restaurant_inventory_recall_lots(restaurant_id,recall_id,lot_id,inventory_item_id,item_name,quantity_at_hold) VALUES(3,$1,$2,$3,$4,10)",[recall.id,lot.id,item.id,item.name]);
    const blocked=await call(inventory.releaseQuarantineLot,{params:{itemId:item.id,lotId:lot.id},body:{reason:'clear'}});
    expect(blocked.error).toMatchObject({code:'recall_lot_held'});
    const {rows:[stored]}=await db.query('SELECT status FROM restaurant_inventory_lots WHERE id=$1',[lot.id]);
    expect(stored.status).toBe('quarantined');
    await db.query("UPDATE restaurant_inventory_recall_lots SET disposition='released' WHERE recall_id=$1",[recall.id]);
    const cleared=await call(inventory.releaseQuarantineLot,{params:{itemId:item.id,lotId:lot.id},body:{reason:'clear'}});
    expect(cleared.error).toBeNull();
    expect(cleared.payload.lot.status).toBe('active');
  });

  test('canonical idempotency: same payload replays, changed fields conflict', async () => {
    const item = await seedItem({ quantity: 0 });
    const operationId = '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e11';
    const body = {
      supplierName: 'Dairy Co', clientOperationId: operationId, generalNote: 'dock 2',
      lines: [{ itemId: item.id, receivedQuantity: '5', acceptedQuantity: 5, issueNote: 'ok' }],
    };
    const first = await call(operations.createReceipt, { body });
    expect(first.error).toBeNull();
    const replay = await call(operations.createReceipt, {
      body: {
        ...body,
        lines: [{ itemId: item.id, receivedQuantity: 5, acceptedQuantity: '5.000', issueNote: 'ok' }],
      },
    });
    expect(replay.error).toBeNull();
    expect(replay.payload.replayed).toBe(true);
    const conflict = await call(operations.createReceipt, {
      body: { ...body, generalNote: 'dock 3' },
    });
    expect(conflict.error).toMatchObject({ code: 'idempotency_conflict' });

    const requestOp = '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e12';
    const created = await call(inventory.createPurchaseRequest, {
      body: {
        itemName: 'Milk', requestedQuantity: 5, inventoryItemId: item.id,
        clientOperationId: requestOp,
      },
    });
    expect(created.error).toBeNull();
    const requestConflict = await call(inventory.createPurchaseRequest, {
      body: {
        itemName: 'Milk', requestedQuantity: 6, inventoryItemId: item.id,
        clientOperationId: requestOp,
      },
    });
    expect(requestConflict.error).toMatchObject({ code: 'idempotency_conflict' });
  });

  test('date-only expiry is end of day in the restaurant timezone', async () => {
    const item = await seedItem({ quantity: 0 });
    const receive = await call(inventory.adjustItem, {
      params: { itemId: item.id },
      body: { type: 'receive', delta: 2, lotNumber: 'TZ-1', expiresAt: '2027-01-01' },
    });
    expect(receive.error).toBeNull();
    const { rows: [lot] } = await db.query(
      `SELECT expires_at FROM restaurant_inventory_lots WHERE lot_number = 'TZ-1'`
    );
    // America/New_York is UTC-5 in January: end of Jan 1 local.
    expect(new Date(lot.expires_at).toISOString()).toBe('2027-01-02T04:59:59.999Z');
  });

  // ── Re-review fixes ────────────────────────────────────────────────────

  test('matched requires linked PO and compared invoice total/currency; close-short partial can match', async () => {
    const item = await seedItem({ quantity: 0 });
    const unlinked = await call(operations.createReceipt, {
      body: {
        supplierName: 'Dairy Co', invoiceNumber: 'INV-X', invoiceTotalCents: 12500,
        invoiceCurrencyCode: 'HTG',
        lines: [{ itemId: item.id, receivedQuantity: 10, acceptedQuantity: 10 }],
      },
    });
    expect(unlinked.error).toBeNull();
    expect(unlinked.payload.receipt.invoice_match_status).toBe('unmatched');
    const metadataOnly = await call(operations.updateReceiptInvoiceMatch, {
      params: { receiptId: unlinked.payload.receipt.id },
      body: { invoiceMatchStatus: 'matched', invoiceTotalCents: 12500, invoiceCurrencyCode: 'HTG' },
    });
    expect(metadataOnly.error).toMatchObject({ code: 'receipt_invoice_match_requires_purchase_request' });

    const requestId = await approvedRequest(item, 10);
    const partial = await call(operations.createReceipt, {
      body: {
        supplierName: 'Dairy Co', purchaseRequestId: requestId,
        invoiceNumber: 'INV-P', invoiceTotalCents: 5000, invoiceCurrencyCode: 'HTG',
        lines: [{ itemId: item.id, receivedQuantity: 4, acceptedQuantity: 4 }],
      },
    });
    expect(partial.payload.receipt.invoice_match_status).toBe('exception');
    const partialMatch = await call(operations.updateReceiptInvoiceMatch, {
      params: { receiptId: partial.payload.receipt.id },
      body: { invoiceMatchStatus: 'matched', invoiceTotalCents: 5000, invoiceCurrencyCode: 'HTG' },
    });
    expect(partialMatch.error).toMatchObject({ code: 'receipt_partial_not_matchable' });

    const closed = await call(inventory.updatePurchaseRequest, {
      params: { requestId }, body: { status: 'received' }, userId: OTHER_ID,
    });
    expect(closed.error).toBeNull();
    const wrongTotal = await call(operations.updateReceiptInvoiceMatch, {
      params: { receiptId: partial.payload.receipt.id },
      body: { invoiceMatchStatus: 'matched', invoiceTotalCents: 9000, invoiceCurrencyCode: 'HTG' },
    });
    expect(wrongTotal.error).toMatchObject({ code: 'receipt_invoice_match_variance' });
    const wrongCurrency = await call(operations.updateReceiptInvoiceMatch, {
      params: { receiptId: partial.payload.receipt.id },
      body: { invoiceMatchStatus: 'matched', invoiceTotalCents: 5000, invoiceCurrencyCode: 'USD' },
    });
    expect(wrongCurrency.error).toMatchObject({ code: 'receipt_invoice_match_variance' });
    const matched = await call(operations.updateReceiptInvoiceMatch, {
      params: { receiptId: partial.payload.receipt.id },
      body: { invoiceMatchStatus: 'matched', invoiceTotalCents: 5000, invoiceCurrencyCode: 'HTG' },
    });
    expect(matched.error).toBeNull();
    expect(matched.payload.receipt.invoice_match_status).toBe('matched');
    expect(Number(matched.payload.receipt.invoice_expected_total_cents)).toBe(5000);
    expect(Number(matched.payload.receipt.invoice_variance_cents)).toBe(0);
  });

  test('substitute supplier needs manager approval, reason, and recorded variance', async () => {
    const item = await seedItem({ quantity: 0 });
    const { rows: [expected] } = await db.query(
      `INSERT INTO restaurant_inventory_suppliers (restaurant_id, name) VALUES (3,'Dairy Co') RETURNING *`
    );
    const { rows: [substitute] } = await db.query(
      `INSERT INTO restaurant_inventory_suppliers (restaurant_id, name) VALUES (3,'Other Co') RETURNING *`
    );
    const created = await call(inventory.createPurchaseRequest, {
      body: {
        itemName: 'Milk', requestedQuantity: 10, inventoryItemId: item.id,
        supplierId: expected.id, estimatedUnitCostCents: 1250, estimatedCurrencyCode: 'HTG',
      },
    });
    const requestId = created.payload.request.id;
    await call(inventory.updatePurchaseRequest, {
      params: { requestId }, body: { status: 'approved' }, userId: OTHER_ID,
    });

    const omitted = await call(operations.createReceipt, {
      body: {
        supplierName: 'Dairy Co', purchaseRequestId: requestId,
        lines: [{ itemId: item.id, receivedQuantity: 10, acceptedQuantity: 10 }],
      },
    });
    expect(omitted.error).toMatchObject({ code: 'receipt_supplier_mismatch' });

    const noReason = await call(operations.createReceipt, {
      body: {
        supplierName: 'Other Co', supplierId: substitute.id, purchaseRequestId: requestId,
        substituteSupplierApproved: true,
        lines: [{ itemId: item.id, receivedQuantity: 10, acceptedQuantity: 10 }],
      },
    });
    expect(noReason.error).toMatchObject({ code: 'receipt_supplier_mismatch' });

    const approved = await call(operations.createReceipt, {
      body: {
        supplierName: 'Other Co', supplierId: substitute.id, purchaseRequestId: requestId,
        substituteSupplierApproved: true,
        supplierMismatchReason: 'Dairy Co truck broke down',
        invoiceTotalCents: 12500, invoiceCurrencyCode: 'HTG',
        lines: [{ itemId: item.id, receivedQuantity: 10, acceptedQuantity: 10 }],
      },
    });
    expect(approved.error).toBeNull();
    expect(approved.payload.receipt.invoice_match_status).toBe('matched');
    expect(Number(approved.payload.receipt.expected_supplier_id)).toBe(Number(expected.id));
    expect(approved.payload.receipt.supplier_mismatch_reason).toBe('Dairy Co truck broke down');
    expect(approved.payload.receipt.supplier_mismatch_approved_by).toBe(OWNER_ID);
    expect(approved.payload.supplierVariance.reason).toBe('Dairy Co truck broke down');
  });

  test('AddItem stable operation ids replay supplier, item, and opening stock', async () => {
    const supplierOp = '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e21';
    const itemOp = '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e22';
    const openingOp = '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e23';
    const supplierBody = { name: 'New Dairy', clientOperationId: supplierOp };
    const supplier1 = await call(operations.createSupplier, { body: supplierBody });
    const supplier2 = await call(operations.createSupplier, { body: supplierBody });
    expect(supplier2.payload.replayed).toBe(true);
    expect(Number(supplier2.payload.supplier.id)).toBe(Number(supplier1.payload.supplier.id));

    const body = {
      name: 'Cream', unit: 'ea', quantity: 7, reorderPoint: 2, parLevel: 20,
      supplierId: supplier1.payload.supplier.id, supplierName: 'New Dairy',
      locationId: 101, clientOperationId: itemOp,
      supplierClientOperationId: supplierOp, openingStockClientOperationId: openingOp,
    };
    const first = await call(inventory.createItem, { body });
    expect(first.error).toBeNull();
    const replay = await call(inventory.createItem, { body });
    expect(replay.payload.replayed).toBe(true);
    expect(Number(replay.payload.item.id)).toBe(Number(first.payload.item.id));
    const conflict = await call(inventory.createItem, { body: { ...body, quantity: 9 } });
    expect(conflict.error).toMatchObject({ code: 'idempotency_conflict' });

    const counts = (await db.query(
      `SELECT (SELECT COUNT(*)::int FROM restaurant_inventory_suppliers WHERE name='New Dairy') AS suppliers,
              (SELECT COUNT(*)::int FROM restaurant_inventory_items WHERE name='Cream') AS items,
              (SELECT COUNT(*)::int FROM restaurant_inventory_lots) AS lots,
              (SELECT COUNT(*)::int FROM restaurant_inventory_adjustments WHERE source_type='opening_stock') AS opening`
    )).rows[0];
    expect(counts).toMatchObject({ suppliers: 1, items: 1, lots: 1, opening: 1 });
    const { rows: [adj] } = await db.query(
      `SELECT location_id, client_operation_id FROM restaurant_inventory_adjustments WHERE source_type='opening_stock'`
    );
    expect(Number(adj.location_id)).toBe(101);
    expect(adj.client_operation_id).toBe(openingOp);
  });

  test('currency exponent: JPY and KWD reorder, catalog, and food cost', async () => {
    const jpy = await seedItem({ name: 'Rice', quantity: 1, reorderPoint: 5, parLevel: 20, unitCost: 500 });
    await db.query(`UPDATE restaurant_inventory_items SET unit_cost_currency_code='JPY' WHERE id=$1`, [jpy.id]);
    const kwd = await seedItem({ name: 'Saffron', quantity: 1, reorderPoint: 5, parLevel: 20, unitCost: 1.234 });
    await db.query(`UPDATE restaurant_inventory_items SET unit_cost_currency_code='KWD' WHERE id=$1`, [kwd.id]);
    const drafted = await draftAutoReorderRequests(db, { restaurantId: 3, actorUserId: OWNER_ID });
    const byName = Object.fromEntries(drafted.created.map((r) => [r.item_name, r]));
    expect(Number(byName.Rice.estimated_unit_cost_cents)).toBe(500);
    expect(Number(byName.Saffron.estimated_unit_cost_cents)).toBe(1234);

    const { rows: [supplier] } = await db.query(
      `INSERT INTO restaurant_inventory_suppliers (restaurant_id, name) VALUES (3,'Catalog Co') RETURNING *`
    );
    const catalog = await call(operations.upsertSupplierCatalog, {
      body: {
        supplierId: supplier.id, inventoryItemId: kwd.id, packQuantity: 1,
        packUnit: 'ea', unitCost: 1.2345, currencyCode: 'KWD',
      },
    });
    expect(catalog.error).toMatchObject({ status: 400, code: 'validation_failed' });
    const catalogOk = await call(operations.upsertSupplierCatalog, {
      body: {
        supplierId: supplier.id, inventoryItemId: kwd.id, packQuantity: 1,
        packUnit: 'ea', unitCost: 1.234, currencyCode: 'KWD',
      },
    });
    expect(catalogOk.error).toBeNull();
    expect(Number(catalogOk.payload.catalog.unit_cost)).toBeCloseTo(1.234, 3);

    // Food-cost summary: restaurant currency is HTG (mocked access), and
    // JPY/KWD-costed items are excluded from totals instead of summed as HTG.
    const local = await seedItem({ name: 'Beans', quantity: 5, unitCost: 10 });
    await db.query(`UPDATE restaurant_inventory_items SET unit_cost_currency_code='HTG' WHERE id=$1`, [local.id]);
    await db.query(
      `CREATE TEMP TABLE food_orders (id BIGINT PRIMARY KEY, restaurant_id BIGINT,
         location_id BIGINT, total_cents INTEGER, created_at TIMESTAMPTZ DEFAULT NOW(),
         payment_status TEXT DEFAULT 'paid', status TEXT DEFAULT 'completed');
       CREATE TEMP TABLE food_order_items (id BIGINT PRIMARY KEY, order_id BIGINT,
         menu_item_id BIGINT, quantity NUMERIC DEFAULT 1);
       INSERT INTO food_orders (id,restaurant_id,location_id,total_cents) VALUES (1,3,101,10000);`
    );
    await db.query(
      `INSERT INTO restaurant_inventory_adjustments
         (restaurant_id, location_id, item_id, item_name, adjustment_type, quantity_delta, quantity_after)
       VALUES (3,101,$1,'Rice','usage',-2,0),(3,101,$2,'Saffron','usage',-3,0),
              (3,101,$3,'Beans','usage',-2,3)`,
      [jpy.id, kwd.id, local.id]
    );
    const summary = await call(operations.foodCostSummary, { query: {} });
    expect(summary.error).toBeNull();
    expect(summary.payload.totals.currency_code).toBe('HTG');
    expect(Number(summary.payload.totals.net_sales)).toBe(100);
    expect(Number(summary.payload.totals.actual_cost)).toBe(20);
    expect(summary.payload.totals.excluded_mixed_currency_items).toBe(2);
  });

  test('quarantine and write-off respect reservations and replay', async () => {
    const item = await seedItem({ quantity: 10 });
    const lot = await seedLot(item.id, 10);
    await db.query(
      `INSERT INTO restaurant_inventory_order_reservations
         (restaurant_id, location_id, food_order_id, food_order_item_id, inventory_item_id, quantity, expires_at)
       VALUES (3,101,7,8,$1,6,NOW() + INTERVAL '1 hour')`, [item.id]
    );
    const quarantine = await call(inventory.quarantineLot, {
      params: { itemId: item.id, lotId: lot.id }, body: {},
    });
    expect(quarantine.error).toMatchObject({ code: 'stock_reserved' });
    const writeOff = await call(inventory.writeOffLot, {
      params: { itemId: item.id, lotId: lot.id }, body: {},
    });
    expect(writeOff.error).toMatchObject({ code: 'stock_reserved' });

    await db.query(`UPDATE restaurant_inventory_order_reservations SET status='released'`);
    const op = '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e24';
    const held = await call(inventory.quarantineLot, {
      params: { itemId: item.id, lotId: lot.id },
      body: { reason: 'suspect', clientOperationId: op },
    });
    expect(held.error).toBeNull();
    const replay = await call(inventory.quarantineLot, {
      params: { itemId: item.id, lotId: lot.id },
      body: { reason: 'suspect', clientOperationId: op },
    });
    expect(replay.payload.replayed).toBe(true);
    const conflict = await call(inventory.quarantineLot, {
      params: { itemId: item.id, lotId: lot.id },
      body: { reason: 'other', clientOperationId: op },
    });
    expect(conflict.error).toMatchObject({ code: 'idempotency_conflict' });
  });

  test('soft delete: PATCH cannot resurrect, mappings refuse deleted, name-only PO blocks', async () => {
    const item = await seedItem({ quantity: 5 });
    await db.query(
      `INSERT INTO restaurant_inventory_purchase_requests
         (restaurant_id, location_id, item_name, requested_quantity, unit, status)
       VALUES (3,101,'Milk',5,'ea','approved')`
    );
    const blocked = await call(inventory.deleteItem, { params: { itemId: item.id } });
    expect(blocked.error).toMatchObject({ code: 'inventory_item_in_use' });
    await db.query(`UPDATE restaurant_inventory_purchase_requests SET status='cancelled'`);
    const deleted = await call(inventory.deleteItem, { params: { itemId: item.id } });
    expect(deleted.error).toBeNull();

    const resurrect = await call(inventory.updateItem, {
      params: { itemId: item.id }, body: { isActive: true, parLevel: 30 },
    });
    expect(resurrect.error).toMatchObject({ status: 404 });
    const edit = await call(inventory.updateItem, {
      params: { itemId: item.id }, body: { parLevel: 30 },
    });
    expect(edit.error).toMatchObject({ status: 404 });

    await db.query(`INSERT INTO food_menu_items (id,restaurant_id,name) VALUES (41,3,'Latte')`);
    const mapping = await call(inventory.upsertMapping, {
      body: { inventoryItemId: item.id, menuItemId: 41, usageLabel: 'milk', requiredQuantity: 1 },
    });
    expect(mapping.error).toMatchObject({ status: 404 });
    const lots = await call(inventory.listItemLots, { params: { itemId: item.id } });
    expect(lots.error).toMatchObject({ status: 404 });
  });

  test('supplier and area name-only upsert never wipes or reactivates', async () => {
    const { rows: [supplier] } = await db.query(
      `INSERT INTO restaurant_inventory_suppliers
         (restaurant_id, name, category, phone, status, is_active)
       VALUES (3,'Dead Co','dairy','555-1','inactive',FALSE) RETURNING *`
    );
    const upserted = await call(operations.createSupplier, { body: { name: 'Dead Co' } });
    expect(upserted.error).toBeNull();
    expect(upserted.payload.supplier.category).toBe('dairy');
    expect(upserted.payload.supplier.phone).toBe('555-1');
    expect(upserted.payload.supplier.status).toBe('inactive');
    expect(upserted.payload.supplier.is_active).toBe(false);
    expect(Number(upserted.payload.supplier.id)).toBe(Number(supplier.id));

    await db.query(
      `INSERT INTO restaurant_inventory_storage_areas
         (restaurant_id, name, area_type, temperature_range, is_active)
       VALUES (3,'Old Cooler','walk_in_cooler','2C',FALSE)`
    );
    const area = await call(operations.createArea, { body: { name: 'Old Cooler' } });
    expect(area.error).toBeNull();
    expect(area.payload.area.area_type).toBe('walk_in_cooler');
    expect(area.payload.area.temperature_range).toBe('2C');
    expect(area.payload.area.is_active).toBe(false);

    const areaOp = '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e25';
    const created = await call(operations.createArea, {
      body: { name: 'Dry Store', areaType: 'dry_storage', clientOperationId: areaOp },
    });
    const replay = await call(operations.createArea, {
      body: { name: 'Dry Store', areaType: 'dry_storage', clientOperationId: areaOp },
    });
    expect(replay.payload.replayed).toBe(true);
    expect(Number(replay.payload.area.id)).toBe(Number(created.payload.area.id));
  });

  test('canonical low summaries exclude deleted and count reservations', async () => {
    const item = await seedItem({ quantity: 10, reorderPoint: 5 });
    await seedLot(item.id, 10);
    await db.query(
      `INSERT INTO restaurant_inventory_order_reservations
         (restaurant_id, location_id, food_order_id, food_order_item_id, inventory_item_id, quantity, expires_at)
       VALUES (3,101,7,8,$1,6,NOW() + INTERVAL '1 hour')`, [item.id]
    );
    const deleted = await seedItem({ name: 'Gone', quantity: 0, reorderPoint: 5 });
    await db.query(
      `UPDATE restaurant_inventory_items SET is_active=FALSE, deleted_at=NOW() WHERE id=$1`,
      [deleted.id]
    );
    const dashboard = await call(operations.getDashboard);
    expect(dashboard.error).toBeNull();
    expect(dashboard.payload.risk.total_items).toBe(1);
    expect(dashboard.payload.risk.low_stock).toBe(1);
    expect(dashboard.payload.scope.mode).toBe('all');
    expect(dashboard.payload.scope.role).toBe('owner');

    const { rows: [area] } = await db.query(
      `INSERT INTO restaurant_inventory_storage_areas (restaurant_id, name) VALUES (3,'Main Area') RETURNING *`
    );
    await db.query(`UPDATE restaurant_inventory_items SET storage_area_id=$1`, [area.id]);
    const areas = await call(operations.listAreas);
    expect(areas.payload.areas[0].item_count).toBe(1);
    expect(areas.payload.areas[0].critical_count).toBe(1);
  });

  test('legacy null payload hash fails closed on replay', async () => {
    const item = await seedItem({ quantity: 10 });
    const op = '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e26';
    await db.query(
      `INSERT INTO restaurant_inventory_adjustments
         (restaurant_id, location_id, item_id, item_name, adjustment_type,
          quantity_delta, quantity_after, client_operation_id, payload_hash)
       VALUES (3,101,$1,'Milk','receive',2,12,$2,NULL)`,
      [item.id, op]
    );
    const replay = await call(inventory.adjustItem, {
      params: { itemId: item.id },
      body: { type: 'receive', delta: 2, clientOperationId: op },
    });
    expect(replay.error).toMatchObject({ code: 'idempotency_conflict' });
  });

  test('restore signals expired lot and deleted item', async () => {
    const item = await seedItem({ quantity: 6 });
    const lot = await seedLot(item.id, 6, { expires: new Date(Date.now() - 86400000) });
    await db.query(
      `INSERT INTO restaurant_inventory_order_reservations
         (restaurant_id, location_id, food_order_id, food_order_item_id, inventory_item_id, quantity, status, consumed_at)
       VALUES (3,101,7,8,$1,4,'consumed',NOW())`, [item.id]
    );
    await db.query(
      `INSERT INTO restaurant_inventory_lot_consumptions
         (restaurant_id, lot_id, inventory_item_id, food_order_id, quantity)
       VALUES (3,$1,$2,7,4)`, [lot.id, item.id]
    );
    await db.query(
      `UPDATE restaurant_inventory_items SET is_active=FALSE, deleted_at=NOW() WHERE id=$1`,
      [item.id]
    );
    const restored = await restoreInventoryForOrder(db, {
      restaurantId: 3, orderId: 7, locationId: 101, actorUserId: OWNER_ID,
    });
    expect(restored.restored).toBe(1);
    expect(restored.signals.map((signal) => signal.reason)).toEqual(
      expect.arrayContaining(['item_deleted_or_inactive', 'restored_lot_expired'])
    );
    const { rows: [adj] } = await db.query(
      `SELECT location_id, note FROM restaurant_inventory_adjustments WHERE adjustment_type='correction'`
    );
    expect(Number(adj.location_id)).toBe(101);
    expect(adj.note).toContain('manager review needed');
    const signalAudits = logInventoryAudit.mock.calls
      .map(([client, entry]) => entry)
      .filter((entry) => entry.eventType === 'inventory_restore_signal');
    expect(signalAudits.map((entry) => entry.metadata.reason)).toEqual(
      expect.arrayContaining(['item_deleted_or_inactive', 'restored_lot_expired'])
    );
  });

  test('MED1/2 durable replay: retry original after later action, location asserted', async () => {
    const item = await seedItem({ quantity: 10 });
    const lot = await seedLot(item.id, 10);
    const quarantineOp = '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e31';
    const releaseOp = '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e32';
    const quarantined = await call(inventory.quarantineLot, {
      params: { itemId: item.id, lotId: lot.id },
      body: { reason: 'suspect', clientOperationId: quarantineOp },
    });
    expect(quarantined.error).toBeNull();
    expect(quarantined.payload.lot.status).toBe('quarantined');
    const released = await call(inventory.releaseQuarantineLot, {
      params: { itemId: item.id, lotId: lot.id },
      body: { clientOperationId: releaseOp },
    });
    expect(released.error).toBeNull();
    expect(released.payload.lot.status).toBe('active');
    // Retry of the original quarantine replays its recorded response and
    // does not re-quarantine the released lot.
    const retry = await call(inventory.quarantineLot, {
      params: { itemId: item.id, lotId: lot.id },
      body: { reason: 'suspect', clientOperationId: quarantineOp },
    });
    expect(retry.error).toBeNull();
    expect(retry.payload.replayed).toBe(true);
    expect(retry.payload.lot.status).toBe('quarantined');
    const { rows: [currentLot] } = await db.query(
      'SELECT status FROM restaurant_inventory_lots WHERE id = $1', [lot.id]
    );
    expect(currentLot.status).toBe('active');
    const { rows: replays } = await db.query(
      'SELECT operation_type FROM restaurant_inventory_operation_replays ORDER BY id'
    );
    expect(replays.map((r) => r.operation_type)).toEqual(['lot_quarantine', 'lot_release_quarantine']);
    // A replay never bypasses store scope.
    assertLocationAccess.mockRejectedValueOnce(
      Object.assign(new Error('forbidden'), { status: 403, code: 'forbidden' })
    );
    const scopedRetry = await call(inventory.quarantineLot, {
      params: { itemId: item.id, lotId: lot.id },
      body: { reason: 'suspect', clientOperationId: quarantineOp },
    });
    expect(scopedRetry.error).toMatchObject({ status: 403 });

    // Supplier/area: later upsert overwrites the entity row, original
    // retry still replays the original recorded response.
    const supplierOp = '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e33';
    const created = await call(operations.createSupplier, {
      body: { name: 'Replay Dairy', phone: '111', clientOperationId: supplierOp },
    });
    expect(created.error).toBeNull();
    await call(operations.createSupplier, { body: { name: 'Replay Dairy', phone: '222' } });
    const supplierRetry = await call(operations.createSupplier, {
      body: { name: 'Replay Dairy', phone: '111', clientOperationId: supplierOp },
    });
    expect(supplierRetry.payload.replayed).toBe(true);
    expect(supplierRetry.payload.supplier.phone).toBe('111');
    const { rows: [supplierNow] } = await db.query(
      `SELECT phone FROM restaurant_inventory_suppliers WHERE name = 'Replay Dairy'`
    );
    expect(supplierNow.phone).toBe('222');

    const areaOp = '9a1ef8e4-832f-4c34-8aa1-b5f7f65b7e34';
    await call(operations.createArea, {
      body: { name: 'Replay Cooler', areaType: 'walk_in_cooler', clientOperationId: areaOp },
    });
    await call(operations.createArea, { body: { name: 'Replay Cooler', areaType: 'freezer' } });
    const areaRetry = await call(operations.createArea, {
      body: { name: 'Replay Cooler', areaType: 'walk_in_cooler', clientOperationId: areaOp },
    });
    expect(areaRetry.payload.replayed).toBe(true);
    expect(areaRetry.payload.area.area_type).toBe('walk_in_cooler');
  });

  test('MED4/10 null currency never assumed, money precision exact', async () => {
    const noCurrency = await seedItem({ name: 'Mystery', quantity: 1, reorderPoint: 5, parLevel: 20, unitCost: 500 });
    const drafted = await draftAutoReorderRequests(db, { restaurantId: 3, actorUserId: OWNER_ID });
    const draft = drafted.created.find((r) => r.item_name === 'Mystery');
    expect(draft).toBeTruthy();
    expect(draft.estimated_unit_cost_cents).toBeNull();
    expect(draft.estimated_currency_code).toBeNull();

    const missingCurrency = await call(inventory.createItem, {
      body: { name: 'NoCur', unitCost: '5.00', locationId: 101 },
    });
    expect(missingCurrency.error).toMatchObject({ status: 400, code: 'validation_failed' });
    const overPrecision = await call(inventory.createItem, {
      body: { name: 'OverPrecise', unitCost: '10.005', unitCostCurrencyCode: 'USD', locationId: 101 },
    });
    expect(overPrecision.error).toMatchObject({ status: 400, code: 'validation_failed' });
    const jpyFraction = await call(inventory.createItem, {
      body: { name: 'YenFraction', unitCost: '100.5', unitCostCurrencyCode: 'JPY', locationId: 101 },
    });
    expect(jpyFraction.error).toMatchObject({ status: 400, code: 'validation_failed' });
    const fakeCurrency = await call(inventory.createItem, {
      body: { name: 'FakeCur', unitCost: '5.00', unitCostCurrencyCode: 'ZZZ', locationId: 101 },
    });
    expect(fakeCurrency.error).toMatchObject({ status: 400, code: 'validation_failed' });
    const negative = await call(inventory.createItem, {
      body: { name: 'Negative', unitCost: '-5', unitCostCurrencyCode: 'USD', locationId: 101 },
    });
    expect(negative.error).toMatchObject({ status: 400, code: 'validation_failed' });
    const exact = await call(inventory.createItem, {
      body: { name: 'ExactKwd', unitCost: '1.234', unitCostCurrencyCode: 'KWD', locationId: 101 },
    });
    expect(exact.error).toBeNull();
    expect(Number(exact.payload.item.unit_cost)).toBeCloseTo(1.234, 3);

    const estimateNoCurrency = await call(inventory.createPurchaseRequest, {
      body: { itemName: 'Mystery', requestedQuantity: 5, estimatedUnitCostCents: 500 },
    });
    expect(estimateNoCurrency.error).toMatchObject({ status: 400, code: 'validation_failed' });
  });

  test('MED5/6 legacy linked receipt revalidated before matched, duplicate invoice blocked', async () => {
    const item = await seedItem({ quantity: 0 });
    const other = await seedItem({ name: 'Eggs', quantity: 0 });
    const requestId = await approvedRequest(item, 10);
    // Legacy already-linked receipt with the wrong item, inserted directly.
    const { rows: [legacy] } = await db.query(
      `INSERT INTO restaurant_inventory_receipts
         (restaurant_id, location_id, supplier_name, invoice_number, status,
          purchase_request_id, invoice_match_status, invoice_total_cents, invoice_currency_code)
       VALUES (3,101,'Dairy Co','LEG-1','received',$1,'exception',12500,'HTG') RETURNING *`,
      [requestId]
    );
    await db.query(
      `INSERT INTO restaurant_inventory_receipt_lines
         (receipt_id, restaurant_id, item_id, item_name, received_quantity, accepted_quantity, unit)
       VALUES ($1,3,$2,'Eggs',10,10,'ea')`,
      [legacy.id, other.id]
    );
    const wrongItemMatch = await call(operations.updateReceiptInvoiceMatch, {
      params: { receiptId: legacy.id },
      body: { invoiceMatchStatus: 'matched', invoiceTotalCents: 12500, invoiceCurrencyCode: 'HTG' },
    });
    expect(wrongItemMatch.error).toMatchObject({ code: 'receipt_item_mismatch' });

    // Correct item, wrong unit.
    await db.query(
      `UPDATE restaurant_inventory_receipt_lines SET item_id=$1, item_name='Milk', unit='kg' WHERE receipt_id=$2`,
      [item.id, legacy.id]
    );
    const wrongUnitMatch = await call(operations.updateReceiptInvoiceMatch, {
      params: { receiptId: legacy.id },
      body: { invoiceMatchStatus: 'matched', invoiceTotalCents: 12500, invoiceCurrencyCode: 'HTG' },
    });
    expect(wrongUnitMatch.error).toMatchObject({ code: 'receipt_unit_mismatch' });

    // Correct item/unit, cumulative over the approved quantity.
    await db.query(
      `UPDATE restaurant_inventory_receipt_lines SET unit='ea', accepted_quantity=11, received_quantity=11 WHERE receipt_id=$1`,
      [legacy.id]
    );
    const overMatch = await call(operations.updateReceiptInvoiceMatch, {
      params: { receiptId: legacy.id },
      body: { invoiceMatchStatus: 'matched', invoiceTotalCents: 13750, invoiceCurrencyCode: 'HTG' },
    });
    expect(overMatch.error).toMatchObject({ code: 'receipt_over_quantity' });
    const { rows: [legacyAfter] } = await db.query(
      'SELECT invoice_match_status FROM restaurant_inventory_receipts WHERE id = $1', [legacy.id]
    );
    expect(legacyAfter.invoice_match_status).toBe('exception');

    // Duplicate supplier invoice number, fresh operation id.
    const first = await call(operations.createReceipt, {
      body: {
        supplierName: 'Dairy Co', invoiceNumber: 'DUP-1',
        lines: [{ itemId: item.id, receivedQuantity: 1, acceptedQuantity: 1 }],
      },
    });
    expect(first.error).toBeNull();
    const duplicate = await call(operations.createReceipt, {
      body: {
        supplierName: 'dairy co', invoiceNumber: ' dup-1 ',
        lines: [{ itemId: item.id, receivedQuantity: 1, acceptedQuantity: 1 }],
      },
    });
    expect(duplicate.error).toMatchObject({ status: 409, code: 'duplicate_supplier_invoice' });
    // Same supplier by id after a name-only receipt is still a duplicate.
    const { rows: [dairy] } = await db.query(
      `INSERT INTO restaurant_inventory_suppliers (restaurant_id, name) VALUES (3,'Dairy Co') RETURNING *`
    );
    const byId = await call(operations.createReceipt, {
      body: {
        supplierName: 'Dairy Co', supplierId: dairy.id, invoiceNumber: 'DUP-1',
        lines: [{ itemId: item.id, receivedQuantity: 1, acceptedQuantity: 1 }],
      },
    });
    expect(byId.error).toMatchObject({ status: 409, code: 'duplicate_supplier_invoice' });
  });

  test('draft/rejected receipts cannot link; rejected invoice can redeliver; renamed supplier duplicate blocked', async () => {
    const item = await seedItem({ quantity: 0 });
    const requestId = await approvedRequest(item, 10);
    for (const status of ['draft', 'rejected']) {
      const { rows: [receipt] } = await db.query(
        `INSERT INTO restaurant_inventory_receipts
           (restaurant_id, location_id, supplier_name, invoice_number, status)
         VALUES (3,101,'Dairy Co',$1,$2) RETURNING *`,
        [`LINK-${status}`, status]
      );
      await db.query(
        `INSERT INTO restaurant_inventory_receipt_lines
           (receipt_id, restaurant_id, item_id, item_name, received_quantity, accepted_quantity, unit)
         VALUES ($1,3,$2,'Milk',1,1,'ea')`, [receipt.id, item.id]
      );
      const linked = await call(operations.updateReceiptInvoiceMatch, {
        params: { receiptId: receipt.id },
        body: { purchaseRequestId: requestId, invoiceMatchStatus: 'unmatched' },
      });
      expect(linked.error).toMatchObject({ status: 409, code: 'receipt_not_linkable' });
    }
    const redelivered = await call(operations.createReceipt, {
      body: { supplierName: 'Dairy Co', invoiceNumber: 'LINK-rejected',
        lines: [{ itemId: item.id, receivedQuantity: 1, acceptedQuantity: 1 }] },
    });
    expect(redelivered.error).toBeNull();
    await db.query(
      `INSERT INTO restaurant_inventory_receipts
         (restaurant_id, location_id, supplier_name, invoice_number, status)
       VALUES (3,101,'Dairy Co','LINK-cancelled','cancelled')`
    );
    const cancelledRedelivery = await call(operations.createReceipt, {
      body: { supplierName: 'Dairy Co', invoiceNumber: 'LINK-cancelled',
        lines: [{ itemId: item.id, receivedQuantity: 1, acceptedQuantity: 1 }] },
    });
    expect(cancelledRedelivery.error).toBeNull();
    const { rows: [renamed] } = await db.query(
      `INSERT INTO restaurant_inventory_suppliers (restaurant_id, name) VALUES (3,'New Dairy') RETURNING *`
    );
    await db.query(
      `INSERT INTO restaurant_inventory_receipts
         (restaurant_id, location_id, supplier_id, supplier_name, invoice_number, status)
       VALUES (3,101,$1,'Old Dairy','REN-1','received')`, [renamed.id]
    );
    const renamedDuplicate = await call(operations.createReceipt, {
      body: { supplierName: 'New Dairy', invoiceNumber: 'REN-1',
        lines: [{ itemId: item.id, receivedQuantity: 1, acceptedQuantity: 1 }] },
    });
    expect(renamedDuplicate.error).toMatchObject({ status: 409, code: 'duplicate_supplier_invoice' });
  });

  test('MED8 explicit reactivate of inactive supplier and area', async () => {
    await db.query(
      `INSERT INTO restaurant_inventory_suppliers
         (restaurant_id, name, category, phone, status, is_active)
       VALUES (3,'Back Co','dairy','555-9','inactive',FALSE)`
    );
    const unconfirmed = await call(operations.createSupplier, {
      body: { name: 'Back Co', status: 'active', isActive: true },
    });
    expect(unconfirmed.error).toMatchObject({ status: 409, code: 'supplier_reactivation_required' });
    const supplier = await call(operations.createSupplier, {
      body: { name: 'Back Co', status: 'active', isActive: true, reactivate: true },
    });
    expect(supplier.error).toBeNull();
    expect(supplier.payload.reactivated).toBe(true);
    expect(supplier.payload.supplier.is_active).toBe(true);
    expect(supplier.payload.supplier.status).toBe('active');
    expect(supplier.payload.supplier.phone).toBe('555-9');

    await db.query(
      `INSERT INTO restaurant_inventory_storage_areas
         (restaurant_id, name, area_type, temperature_range, is_active)
       VALUES (3,'Back Cooler','walk_in_cooler','2C',FALSE)`
    );
    const unconfirmedArea = await call(operations.createArea, {
      body: { name: 'Back Cooler', areaType: 'walk_in_cooler', isActive: true },
    });
    expect(unconfirmedArea.error).toMatchObject({ status: 409, code: 'area_reactivation_required' });
    const area = await call(operations.createArea, {
      body: { name: 'Back Cooler', areaType: 'walk_in_cooler', isActive: true, reactivate: true },
    });
    expect(area.error).toBeNull();
    expect(area.payload.reactivated).toBe(true);
    expect(area.payload.area.is_active).toBe(true);
    expect(area.payload.area.temperature_range).toBe('2C');
  });


  test('issue_reported supplier surfaces only with includeInactive and needs explicit reactivation', async () => {
    await db.query(
      `INSERT INTO restaurant_inventory_suppliers (restaurant_id, name, status, is_active)
       VALUES (3,'Flagged Co','issue_reported',TRUE)`
    );
    const plain = await call(operations.listSuppliers);
    expect(plain.payload.suppliers.some((sup) => sup.name === 'Flagged Co')).toBe(false);
    const withInactive = await call(operations.listSuppliers, { query: { includeInactive: '1' } });
    expect(withInactive.payload.suppliers.find((sup) => sup.name === 'Flagged Co')?.status)
      .toBe('issue_reported');
    const unconfirmed = await call(operations.createSupplier, {
      body: { name: 'Flagged Co', status: 'active', isActive: true },
    });
    expect(unconfirmed.error).toMatchObject({ code: 'supplier_reactivation_required' });
  });

  test('inactive item reactivation is explicit; empty-money invalid currency saves', async () => {
    const item = await seedItem({ name: 'Old Milk', quantity: 0 });
    await db.query('UPDATE restaurant_inventory_items SET is_active=FALSE WHERE id=$1', [item.id]);
    const unconfirmed = await call(inventory.createItem, {
      body: { name: 'Old Milk', unit: 'ea', quantity: 0, locationId: 101 },
    });
    expect(unconfirmed.error).toMatchObject({ status: 409, code: 'item_reactivation_required' });
    const revived = await call(inventory.createItem, {
      body: { name: 'Old Milk', unit: 'ea', quantity: 0, locationId: 101, reactivate: true, unitCost: '', unitCostCurrencyCode: 'XX' },
    });
    expect(revived.error).toBeNull();
    expect(revived.payload.reactivated).toBe(true);
    expect(Number(revived.payload.item.id)).toBe(Number(item.id));
    expect(revived.payload.item.unit_cost_currency_code).toBeNull();

    const edited = await call(inventory.updateItem, {
      params: { itemId: item.id },
      body: { parLevel: 5, unitCost: '', unitCostCurrencyCode: 'XX' },
    });
    expect(edited.error).toBeNull();
    expect(edited.payload.item.unit_cost_currency_code).toBeNull();

    const created = await call(inventory.createItem, {
      body: { name: 'No Cost Item', unit: 'ea', quantity: 0, locationId: 101, unitCost: 0, unitCostCurrencyCode: 'XX' },
    });
    expect(created.error).toBeNull();
    expect(created.payload.item.unit_cost_currency_code).toBeNull();
  });

  test('request and issue lists filter server-side with filtered totals', async () => {
    await db.query(
      `INSERT INTO restaurant_inventory_purchase_requests
         (restaurant_id, location_id, item_name, requested_quantity, unit, status)
       VALUES (3,101,'Pending One',1,'ea','pending'),(3,101,'Approved One',1,'ea','approved')`
    );
    const pending = await call(inventory.listPurchaseRequests, { query: { status: 'pending', limit: 50, offset: 0 } });
    expect(pending.error).toBeNull();
    expect(pending.payload.total).toBe(1);
    expect(pending.payload.requests[0].item_name).toBe('Pending One');
    await db.query(
      `INSERT INTO restaurant_inventory_supplier_issues
         (restaurant_id, location_id, supplier_name, issue, status)
       VALUES (3,101,'Dairy Co','late','open'),(3,101,'Dairy Co','done','resolved')`
    );
    const open = await call(inventory.listSupplierIssues, { query: { status: 'open', limit: 50, offset: 0 } });
    expect(open.error).toBeNull();
    expect(open.payload.total).toBe(1);
    expect(open.payload.issues[0].issue).toBe('late');
  });

  test('deleted item is never resurrected; case-variant supplier hits reactivation guard', async () => {
    const item = await seedItem({ name: 'Gone Milk', quantity: 3 });
    await db.query('UPDATE restaurant_inventory_items SET is_active=FALSE, deleted_at=NOW() WHERE id=$1', [item.id]);
    const unconfirmed = await call(inventory.createItem, {
      body: { name: 'Gone Milk', unit: 'ea', quantity: 0, locationId: 101 },
    });
    expect(unconfirmed.error).toMatchObject({ status: 409, code: 'item_deleted_name_exists' });
    const created = await call(inventory.createItem, {
      body: { name: 'Gone Milk', unit: 'ea', quantity: 0, locationId: 101, reactivate: true },
    });
    expect(created.error).toBeNull();
    expect(created.payload.createdAfterDeleted).toBe(true);
    expect(Number(created.payload.item.id)).not.toBe(Number(item.id));
    const { rows: [old] } = await db.query(
      'SELECT deleted_at FROM restaurant_inventory_items WHERE id=$1', [item.id]
    );
    expect(old.deleted_at).not.toBeNull();

    await db.query(
      `INSERT INTO restaurant_inventory_suppliers (restaurant_id, name, status, is_active)
       VALUES (3,'Case Co','inactive',FALSE)`
    );
    const caseVariant = await call(operations.createSupplier, {
      body: { name: 'case co', status: 'active', isActive: true },
    });
    expect(caseVariant.error).toMatchObject({ code: 'supplier_reactivation_required' });
  });

  test('item reactivation preserves recorded fields, syncs menu availability, explicit fields overwrite', async () => {
    const { rows: [supplier] } = await db.query(
      `INSERT INTO restaurant_inventory_suppliers (restaurant_id, name, status, is_active)
       VALUES (3,'Preserve Dairy','active',TRUE) RETURNING *`
    );
    const { rows: [otherSupplier] } = await db.query(
      `INSERT INTO restaurant_inventory_suppliers (restaurant_id, name, status, is_active)
       VALUES (3,'Replacement Dairy','active',TRUE) RETURNING *`
    );
    const { rows: [area] } = await db.query(
      `INSERT INTO restaurant_inventory_storage_areas (restaurant_id, name, area_type, is_active)
       VALUES (3,'Preserve Cooler','walk_in_cooler',TRUE) RETURNING *`
    );
    const { rows: [otherArea] } = await db.query(
      `INSERT INTO restaurant_inventory_storage_areas (restaurant_id, name, area_type, is_active)
       VALUES (3,'Replacement Cooler','walk_in_cooler',TRUE) RETURNING *`
    );
    const item = await seedItem({ name: 'Preserved Milk', quantity: 10 });
    await db.query(
      `UPDATE restaurant_inventory_items
          SET category='dairy', low_stock_threshold=3, reorder_point=4,
              critical_level=1, par_level=30, sku='SKU-OLD',
              supplier_id=$1, supplier_name='Preserve Dairy',
              storage_area_id=$2, unit_cost=2.5, unit_cost_currency_code='HTG',
              is_active=FALSE
        WHERE id=$3`,
      [supplier.id, area.id, item.id]
    );
    await db.query(
      `INSERT INTO food_menu_items
         (id,restaurant_id,name,is_available,inventory_available,inventory_availability_state)
       VALUES (41,3,'Latte',FALSE,FALSE,'unavailable')`
    );
    await db.query(
      `INSERT INTO restaurant_inventory_item_mappings
         (restaurant_id, inventory_item_id, menu_item_id, usage_label, required_quantity)
       VALUES (3,$1,41,'milk',1)`, [item.id]
    );

    const revived = await call(inventory.createItem, {
      body: { name: 'Preserved Milk', unit: 'ea', quantity: 0, locationId: 101, reactivate: true },
    });
    expect(revived.error).toBeNull();
    expect(revived.payload.reactivated).toBe(true);
    expect(Number(revived.payload.item.id)).toBe(Number(item.id));
    expect(revived.payload.item.category).toBe('dairy');
    expect(Number(revived.payload.item.low_stock_threshold)).toBe(3);
    expect(Number(revived.payload.item.reorder_point)).toBe(4);
    expect(Number(revived.payload.item.critical_level)).toBe(1);
    expect(Number(revived.payload.item.par_level)).toBe(30);
    expect(revived.payload.item.sku).toBe('SKU-OLD');
    expect(Number(revived.payload.item.supplier_id)).toBe(Number(supplier.id));
    expect(revived.payload.item.supplier_name).toBe('Preserve Dairy');
    expect(Number(revived.payload.item.storage_area_id)).toBe(Number(area.id));
    expect(Number(revived.payload.item.unit_cost)).toBe(2.5);
    expect(revived.payload.item.unit_cost_currency_code).toBe('HTG');
    // Restored stock rejoins mapped-menu availability in the same write.
    expect(revived.payload.availability.applied).toBe(true);
    expect(revived.payload.availability.changes).toHaveLength(1);
    const { rows: [override] } = await db.query(
      `SELECT inventory_available, inventory_availability_state
         FROM restaurant_store_menu_overrides
        WHERE restaurant_id=3 AND location_id=101 AND menu_item_id=41`
    );
    expect(override.inventory_available).toBe(true);
    expect(override.inventory_availability_state).toBe('available');

    await db.query('UPDATE restaurant_inventory_items SET is_active=FALSE WHERE id=$1', [item.id]);
    const overwritten = await call(inventory.createItem, {
      body: {
        name: 'Preserved Milk', unit: 'ea', quantity: 0, locationId: 101, reactivate: true,
        category: 'produce', reorderPoint: 9, criticalLevel: 2, parLevel: 40,
        sku: 'SKU-NEW', supplierId: Number(otherSupplier.id),
        storageAreaId: Number(otherArea.id), unitCost: 4, unitCostCurrencyCode: 'USD',
      },
    });
    expect(overwritten.error).toBeNull();
    expect(overwritten.payload.item.category).toBe('produce');
    expect(Number(overwritten.payload.item.low_stock_threshold)).toBe(9);
    expect(Number(overwritten.payload.item.reorder_point)).toBe(9);
    expect(Number(overwritten.payload.item.critical_level)).toBe(2);
    expect(Number(overwritten.payload.item.par_level)).toBe(40);
    expect(overwritten.payload.item.sku).toBe('SKU-NEW');
    expect(Number(overwritten.payload.item.supplier_id)).toBe(Number(otherSupplier.id));
    expect(overwritten.payload.item.supplier_name).toBe('Replacement Dairy');
    expect(Number(overwritten.payload.item.storage_area_id)).toBe(Number(otherArea.id));
    expect(Number(overwritten.payload.item.unit_cost)).toBe(4);
    expect(overwritten.payload.item.unit_cost_currency_code).toBe('USD');
  });

  test('empty-string fields preserve on reactivation, reorderPoint empty falls through, explicit null clears', async () => {
    const { rows: [supplier] } = await db.query(
      `INSERT INTO restaurant_inventory_suppliers (restaurant_id, name, status, is_active)
       VALUES (3,'Empty Dairy','active',TRUE) RETURNING *`
    );
    const { rows: [area] } = await db.query(
      `INSERT INTO restaurant_inventory_storage_areas (restaurant_id, name, area_type, is_active)
       VALUES (3,'Empty Cooler','walk_in_cooler',TRUE) RETURNING *`
    );
    const item = await seedItem({ name: 'Empty Milk', quantity: 4 });
    await db.query(
      `UPDATE restaurant_inventory_items
          SET low_stock_threshold=3, reorder_point=4, sku='SKU-KEEP',
              supplier_id=$1, supplier_name='Empty Dairy',
              storage_area_id=$2, is_active=FALSE
        WHERE id=$3`,
      [supplier.id, area.id, item.id]
    );

    // Empty strings are empty inputs, not clears: sku, supplier, and
    // area survive. reorderPoint '' falls through to the supplied
    // lowStockThreshold instead of shadowing it with zero.
    const revived = await call(inventory.createItem, {
      body: {
        name: 'Empty Milk', unit: 'ea', quantity: 0, locationId: 101, reactivate: true,
        sku: '', supplierId: '', supplierName: '', storageAreaId: '',
        reorderPoint: '', lowStockThreshold: 7,
      },
    });
    expect(revived.error).toBeNull();
    expect(revived.payload.reactivated).toBe(true);
    expect(revived.payload.item.sku).toBe('SKU-KEEP');
    expect(Number(revived.payload.item.supplier_id)).toBe(Number(supplier.id));
    expect(revived.payload.item.supplier_name).toBe('Empty Dairy');
    expect(Number(revived.payload.item.storage_area_id)).toBe(Number(area.id));
    expect(Number(revived.payload.item.reorder_point)).toBe(7);
    expect(Number(revived.payload.item.low_stock_threshold)).toBe(7);

    // Explicit null is the clear instruction (client touched-then-
    // emptied supplier/area): all three recorded fields clear.
    await db.query('UPDATE restaurant_inventory_items SET is_active=FALSE WHERE id=$1', [item.id]);
    const cleared = await call(inventory.createItem, {
      body: {
        name: 'Empty Milk', unit: 'ea', quantity: 0, locationId: 101, reactivate: true,
        sku: null, supplierId: null, supplierName: null, storageAreaId: null,
      },
    });
    expect(cleared.error).toBeNull();
    expect(cleared.payload.item.sku).toBeNull();
    expect(cleared.payload.item.supplier_id).toBeNull();
    expect(cleared.payload.item.supplier_name).toBeNull();
    expect(cleared.payload.item.storage_area_id).toBeNull();
    // Untouched thresholds still preserve through the clear.
    expect(Number(cleared.payload.item.reorder_point)).toBe(7);
  });

  test('active twin makes deleted/inactive twin irrelevant to Add', async () => {
    const active = await seedItem({ name: 'Twin Milk', quantity: 5 });
    const inactiveTwin = await seedItem({ name: 'Twin Milk', quantity: 7 });
    await db.query('UPDATE restaurant_inventory_items SET is_active=FALSE WHERE id=$1', [inactiveTwin.id]);
    const added = await call(inventory.createItem, {
      body: { name: 'Twin Milk', unit: 'ea', quantity: 2, locationId: 101 },
    });
    expect(added.error).toBeNull();
    expect(added.payload.reactivated).toBe(false);
    expect(added.payload.createdAfterDeleted).toBe(false);
    expect(Number(added.payload.item.id)).not.toBe(Number(active.id));
    expect(Number(added.payload.item.id)).not.toBe(Number(inactiveTwin.id));
    const { rows: [twinAfter] } = await db.query(
      'SELECT is_active FROM restaurant_inventory_items WHERE id=$1', [inactiveTwin.id]
    );
    expect(twinAfter.is_active).toBe(false);

    const activeEggs = await seedItem({ name: 'Twin Eggs', quantity: 5 });
    const deletedTwin = await seedItem({ name: 'Twin Eggs', quantity: 7 });
    await db.query(
      'UPDATE restaurant_inventory_items SET is_active=FALSE, deleted_at=NOW() WHERE id=$1',
      [deletedTwin.id]
    );
    const addedEggs = await call(inventory.createItem, {
      body: { name: 'Twin Eggs', unit: 'ea', quantity: 0, locationId: 101 },
    });
    expect(addedEggs.error).toBeNull();
    expect(addedEggs.payload.reactivated).toBe(false);
    expect(addedEggs.payload.createdAfterDeleted).toBe(false);
    expect(Number(addedEggs.payload.item.id)).not.toBe(Number(activeEggs.id));
    expect(Number(addedEggs.payload.item.id)).not.toBe(Number(deletedTwin.id));
    const { rows: [deletedAfter] } = await db.query(
      'SELECT deleted_at FROM restaurant_inventory_items WHERE id=$1', [deletedTwin.id]
    );
    expect(deletedAfter.deleted_at).not.toBeNull();
  });

  test('supplier partial reactivation signal reactivates both fields truthfully', async () => {
    await db.query(
      `INSERT INTO restaurant_inventory_suppliers (restaurant_id, name, status, is_active)
       VALUES (3,'Status Only Co','inactive',FALSE),
              (3,'Flag Only Co','issue_reported',FALSE),
              (3,'Guarded Co','inactive',FALSE)`
    );
    const unconfirmed = await call(operations.createSupplier, {
      body: { name: 'Guarded Co', status: 'active' },
    });
    expect(unconfirmed.error).toMatchObject({ status: 409, code: 'supplier_reactivation_required' });

    const byStatus = await call(operations.createSupplier, {
      body: { name: 'Status Only Co', status: 'active', reactivate: true },
    });
    expect(byStatus.error).toBeNull();
    expect(byStatus.payload.reactivated).toBe(true);
    expect(byStatus.payload.supplier.status).toBe('active');
    expect(byStatus.payload.supplier.is_active).toBe(true);

    const byFlag = await call(operations.createSupplier, {
      body: { name: 'Flag Only Co', isActive: true, reactivate: true },
    });
    expect(byFlag.error).toBeNull();
    expect(byFlag.payload.reactivated).toBe(true);
    expect(byFlag.payload.supplier.status).toBe('active');
    expect(byFlag.payload.supplier.is_active).toBe(true);
  });

  test('supplied invalid invoice currency is rejected, never substituted', async () => {
    const item = await seedItem({ quantity: 0 });
    const bad = await call(operations.createReceipt, {
      body: { supplierName: 'Dairy Co', invoiceCurrencyCode: 'ZZZ',
        lines: [{ itemId: item.id, receivedQuantity: 1, acceptedQuantity: 1 }] },
    });
    expect(bad.error).toMatchObject({ status: 400, code: 'validation_failed' });
    const noTotal = await call(operations.createReceipt, {
      body: { supplierName: 'Dairy Co',
        lines: [{ itemId: item.id, receivedQuantity: 1, acceptedQuantity: 1 }] },
    });
    expect(noTotal.error).toBeNull();
    expect(noTotal.payload.receipt.invoice_currency_code).toBe('HTG');
  });
});
