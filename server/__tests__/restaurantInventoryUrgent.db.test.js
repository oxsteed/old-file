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
const { mockQuery } = require('./setup');

const OWNER_ID = '00000000-0000-4000-8000-000000000001';
const OTHER_ID = '00000000-0000-4000-8000-000000000002';

jest.mock('../services/scopeModel', () => ({
  resolveRestaurantAccess: jest.fn(async () => ({
    id: 3, business_id: 42, effective_role: 'owner', membership_id: null,
    display_name: 'Urgent Diner', timezone: 'America/New_York', currency_code: 'USD',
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
const { reserveInventoryForOrder, consumeInventoryForOrder } = require('../services/restaurantInventoryOrderService');
const { draftAutoReorderRequests } = require('../services/restaurantInventoryReorderService');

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
      INSERT INTO food_restaurants VALUES (3,42,'Urgent Diner','Urgent Diner','America/New_York','USD',NULL,NULL,'{}');
      CREATE TEMP TABLE restaurant_locations (id BIGINT PRIMARY KEY, restaurant_id BIGINT,
        name TEXT, address_city TEXT, address_state TEXT, status TEXT DEFAULT 'active',
        is_primary BOOLEAN DEFAULT TRUE);
      INSERT INTO restaurant_locations (id,restaurant_id,name) VALUES (101,3,'Main');
      CREATE TEMP TABLE users (id UUID PRIMARY KEY, first_name TEXT, last_name TEXT, email TEXT);
      INSERT INTO users VALUES ('${OWNER_ID}','Owner','One',NULL), ('${OTHER_ID}','Other','Two',NULL);
      CREATE TEMP TABLE restaurant_inventory_storage_areas (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, name TEXT, area_type TEXT, is_active BOOLEAN DEFAULT TRUE,
        created_by UUID, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_suppliers (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, name TEXT, is_active BOOLEAN DEFAULT TRUE,
        last_delivery_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_items (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, name TEXT, category TEXT DEFAULT 'general',
        unit TEXT DEFAULT 'ea', quantity NUMERIC(12,3) DEFAULT 0,
        low_stock_threshold NUMERIC(12,3) DEFAULT 0, reorder_point NUMERIC(12,3) DEFAULT 0,
        critical_level NUMERIC(12,3) DEFAULT 0, par_level NUMERIC(12,3) DEFAULT 0,
        sku TEXT, supplier_name TEXT, supplier_id BIGINT, storage_area_id BIGINT,
        unit_cost NUMERIC(12,2) DEFAULT 0, unit_cost_currency_code VARCHAR(3),
        is_active BOOLEAN DEFAULT TRUE, deleted_at TIMESTAMPTZ, deleted_by UUID,
        last_counted_at TIMESTAMPTZ, created_by UUID,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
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
        received_quantity NUMERIC(12,3) DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE UNIQUE INDEX uq_urgent_auto_reorder_open
        ON restaurant_inventory_purchase_requests(restaurant_id, auto_reorder_key)
        WHERE auto_reorder_key IS NOT NULL
          AND status IN ('pending','approved','ordered','partially_received');
      CREATE TEMP TABLE restaurant_inventory_supplier_issues (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, supplier_name TEXT, issue TEXT,
        status TEXT DEFAULT 'open', related_purchase_request_id BIGINT, reported_by UUID,
        issue_type TEXT, delivery_reference TEXT, affected_item_names JSONB DEFAULT '[]'::jsonb,
        client_operation_id UUID, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_receipts (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, supplier_id BIGINT, supplier_name TEXT,
        invoice_number TEXT, status TEXT DEFAULT 'received', general_note TEXT,
        purchase_request_id BIGINT, invoice_match_status TEXT DEFAULT 'unmatched',
        invoice_total_cents INTEGER, invoice_currency_code VARCHAR(3),
        matched_at TIMESTAMPTZ, matched_by UUID, received_by UUID, received_at TIMESTAMPTZ,
        client_operation_id UUID, payload_hash VARCHAR(64),
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_receipt_lines (id BIGSERIAL PRIMARY KEY,
        receipt_id BIGINT, restaurant_id BIGINT, item_id BIGINT, item_name TEXT,
        expected_quantity NUMERIC(12,3) DEFAULT 0, received_quantity NUMERIC(12,3) DEFAULT 0,
        accepted_quantity NUMERIC(12,3) DEFAULT 0, unit TEXT, unit_cost_cents INTEGER,
        issue_type TEXT, issue_note TEXT, lot_number VARCHAR(120), expires_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_vendor_price_history (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, supplier_id BIGINT, inventory_item_id BIGINT, unit TEXT,
        unit_cost_cents INTEGER, currency_code VARCHAR(3), source_type TEXT,
        source_id BIGINT, recorded_by UUID, created_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_supplier_catalog (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, supplier_id BIGINT, inventory_item_id BIGINT,
        supplier_sku TEXT, pack_quantity NUMERIC DEFAULT 1, pack_unit TEXT,
        unit_cost NUMERIC(12,2) DEFAULT 0, currency_code VARCHAR(3) DEFAULT 'USD',
        lead_time_days INTEGER, is_preferred BOOLEAN DEFAULT FALSE,
        is_active BOOLEAN DEFAULT TRUE, created_by UUID,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE restaurant_inventory_order_reservations (id BIGSERIAL PRIMARY KEY,
        restaurant_id BIGINT, location_id BIGINT, inventory_item_id BIGINT,
        food_order_id BIGINT, food_order_item_id BIGINT, menu_item_id BIGINT,
        quantity NUMERIC(12,3), status TEXT DEFAULT 'reserved', expires_at TIMESTAMPTZ,
        released_at TIMESTAMPTZ, consumed_at TIMESTAMPTZ,
        UNIQUE (food_order_item_id, inventory_item_id));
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
        menu_item_id BIGINT, is_available BOOLEAN, available_again_at TIMESTAMPTZ,
        inventory_available BOOLEAN, inventory_availability_state TEXT,
        updated_by UUID, updated_at TIMESTAMPTZ,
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
});
