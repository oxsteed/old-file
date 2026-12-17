'use strict';

// Phase 6 (gap 14): auto-reorder drafts from par levels. When an active
// inventory item falls below its reorder_point, a purchase request is
// drafted (status 'pending', source 'auto_reorder') for the shortfall
// against par_level. Drafts only: nothing is ever auto-ordered or
// auto-approved, and an item with an already-open request is skipped so a
// repeated run cannot stack duplicate drafts. The draft quantity tops the
// item back up to par_level (or covers the reorder shortfall when no par
// level is set), measured against available stock (on hand minus reserved).
// This is a manual trigger (POST .../inventory/auto-reorder) rather than a
// scheduled sweep: there is no per-restaurant auto-reorder opt-in, so an
// unsolicited global job would draft into restaurants that never asked.

const { AppError } = require('../middleware/errorHandler');
const { withTransaction } = require('../utils/transaction');
const { logInventoryAudit } = require('./restaurantInventoryAuditService');
const { lotTotalsSubquery, usableQuantitySql, getStockBreakdown } = require('./restaurantInventoryStockService');
const { minorUnitsPerMajor, isValidCurrencyCode } = require('../utils/currencyPrecision');

const OPEN_REQUEST_STATUSES = ['pending', 'approved', 'ordered', 'partially_received'];

// Runs in one transaction when handed a pool, so the per-item row lock
// below serializes against a concurrent soft delete: either the draft
// lands first and the delete sees the open request, or the delete lands
// first and the draft run sees the item gone. A bare client is assumed to
// already be inside the caller's transaction.
async function draftAutoReorderRequests(db, options) {
  if (db && typeof db.connect === 'function') {
    return withTransaction(db, (client) => draftAutoReorderRequestsInTx(client, options),
      'inventory_auto_reorder');
  }
  return draftAutoReorderRequestsInTx(db, options);
}

async function draftAutoReorderRequestsInTx(db, { restaurantId, locationIds = null, actorUserId = null }) {
  const { rows: [restaurant] } = await db.query(
    'SELECT id, business_id FROM food_restaurants WHERE id = $1',
    [restaurantId]
  );
  if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  const params = [restaurantId];
  let locationFilter = '';
  if (locationIds) {
    params.push(locationIds);
    locationFilter = ' AND i.location_id = ANY($2::bigint[])';
  }
  const usable = usableQuantitySql('i', 'lots');
  const { rows: items } = await db.query(
    `SELECT i.id, i.name, i.unit, i.supplier_name, i.supplier_id, i.location_id,
            i.quantity, i.reorder_point, i.par_level, i.unit_cost,
            i.unit_cost_currency_code,
            GREATEST(0, ${usable} - COALESCE(reserved.quantity, 0)) AS available_quantity,
            catalog.supplier_id AS catalog_supplier_id,
            catalog.supplier_name AS catalog_supplier_name,
            catalog.unit_cost AS catalog_unit_cost,
            catalog.currency_code AS catalog_currency_code,
            item_supplier.id AS active_item_supplier_id,
            item_supplier.name AS active_item_supplier_name
       FROM restaurant_inventory_items i
       LEFT JOIN restaurant_inventory_suppliers item_supplier
         ON item_supplier.id = i.supplier_id
        AND item_supplier.restaurant_id = i.restaurant_id
        AND item_supplier.is_active = TRUE
        AND item_supplier.status = 'active'
       LEFT JOIN ${lotTotalsSubquery('$1')} lots ON lots.inventory_item_id = i.id
       LEFT JOIN (
         SELECT inventory_item_id, SUM(quantity) AS quantity
           FROM restaurant_inventory_order_reservations
          WHERE restaurant_id = $1 AND status = 'reserved'
            AND (expires_at IS NULL OR expires_at > NOW())
          GROUP BY inventory_item_id
       ) reserved ON reserved.inventory_item_id = i.id
       LEFT JOIN LATERAL (
         SELECT c.supplier_id, sup.name AS supplier_name, c.unit_cost, c.currency_code
           FROM restaurant_inventory_supplier_catalog c
           JOIN restaurant_inventory_suppliers sup
             ON sup.id = c.supplier_id AND sup.restaurant_id = c.restaurant_id
            AND sup.is_active = TRUE AND sup.status = 'active'
          WHERE c.restaurant_id = $1 AND c.inventory_item_id = i.id AND c.is_active = TRUE
          ORDER BY c.is_preferred DESC, c.updated_at DESC, c.id DESC
          LIMIT 1
       ) catalog ON TRUE
      WHERE i.restaurant_id = $1 AND i.is_active = TRUE AND i.deleted_at IS NULL
        AND i.reorder_point > 0
        AND GREATEST(0, ${usable} - COALESCE(reserved.quantity, 0)) <= i.reorder_point${locationFilter}
      ORDER BY i.name ASC`,
    params
  );
  const created = [];
  const skipped = [];
  for (const item of items) {
    const available = Number(item.available_quantity) || 0;
    const parLevel = Number(item.par_level) || 0;
    const reorderPoint = Number(item.reorder_point) || 0;
    const needed = parLevel > available
      ? parLevel - available
      : Math.max(reorderPoint - available, 0);
    let requestedQuantity = needed > 0 ? Math.round(needed * 1000) / 1000 : reorderPoint;
    let autoReorderKey = `auto:${restaurantId}:${item.id}:${item.location_id == null ? 'all' : item.location_id}`;
    // Lock the item row before drafting so a concurrent soft delete either
    // waits and then sees this open request, or has already landed and
    // this run skips the item instead of drafting for deleted stock.
    const { rows: [lockedItem] } = await db.query(
      `SELECT id, name, unit, supplier_name, supplier_id, location_id,
              quantity, reorder_point, par_level, unit_cost, unit_cost_currency_code
         FROM restaurant_inventory_items
        WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND deleted_at IS NULL
        FOR UPDATE`,
      [item.id, restaurantId]
    );
    if (!lockedItem) {
      skipped.push({
        inventory_item_id: Number(item.id),
        name: item.name,
        reason: 'item_deleted',
      });
      continue;
    }
    // Lock-then-snapshot: the candidate list is a stale snapshot, so every
    // drafted fact (name, unit, store, par, reorder point, cost tuple,
    // available stock) is re-read under the item lock. An item restocked
    // or edited since the snapshot is skipped or drafted on current facts,
    // never on the snapshot.
    const breakdown = await getStockBreakdown(db, restaurantId, item.id);
    const currentAvailable = breakdown ? breakdown.availableQuantity : available;
    if (!(Number(lockedItem.reorder_point) > 0)
      || currentAvailable > Number(lockedItem.reorder_point)) {
      skipped.push({
        inventory_item_id: Number(item.id),
        name: lockedItem.name,
        reason: 'no_longer_low',
      });
      continue;
    }
    const { rows: [currentSupplier] } = lockedItem.supplier_id
      ? await db.query(
        `SELECT id, name FROM restaurant_inventory_suppliers
          WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND status = 'active'`,
        [lockedItem.supplier_id, restaurantId]
      ) : { rows: [null] };
    const { rows: [currentCatalog] } = await db.query(
      `SELECT c.supplier_id, sup.name AS supplier_name, c.unit_cost, c.currency_code
         FROM restaurant_inventory_supplier_catalog c
         JOIN restaurant_inventory_suppliers sup
           ON sup.id = c.supplier_id AND sup.restaurant_id = c.restaurant_id
          AND sup.is_active = TRUE AND sup.status = 'active'
        WHERE c.restaurant_id = $1 AND c.inventory_item_id = $2 AND c.is_active = TRUE
        ORDER BY c.is_preferred DESC, c.updated_at DESC, c.id DESC
        LIMIT 1`,
      [restaurantId, item.id]
    );
    item.name = lockedItem.name;
    item.unit = lockedItem.unit;
    item.location_id = lockedItem.location_id;
    item.par_level = lockedItem.par_level;
    item.reorder_point = lockedItem.reorder_point;
    item.unit_cost = lockedItem.unit_cost;
    item.unit_cost_currency_code = lockedItem.unit_cost_currency_code;
    item.active_item_supplier_id = currentSupplier?.id ?? null;
    item.active_item_supplier_name = currentSupplier?.name ?? null;
    item.catalog_supplier_id = currentCatalog?.supplier_id ?? null;
    item.catalog_supplier_name = currentCatalog?.supplier_name ?? null;
    item.catalog_unit_cost = currentCatalog?.unit_cost ?? null;
    item.catalog_currency_code = currentCatalog?.currency_code ?? null;
    const currentPar = Number(item.par_level) || 0;
    const currentReorder = Number(item.reorder_point) || 0;
    const currentNeeded = currentPar > currentAvailable
      ? currentPar - currentAvailable
      : Math.max(currentReorder - currentAvailable, 0);
    requestedQuantity = currentNeeded > 0
      ? Math.round(currentNeeded * 1000) / 1000 : currentReorder;
    autoReorderKey = `auto:${restaurantId}:${item.id}:${item.location_id == null ? 'all' : item.location_id}`;
    // An open request blocks a draft whether it links the item or only
    // names it at the same store; a name-only manual request is still an
    // order already in flight for this stock.
    const { rows: [existing] } = await db.query(
      `SELECT id, status, source FROM restaurant_inventory_purchase_requests
        WHERE restaurant_id = $1
          AND status = ANY($3::varchar[])
          AND (inventory_item_id = $2
               OR (inventory_item_id IS NULL
                   AND LOWER(TRIM(item_name)) = LOWER(TRIM($4))
                   AND location_id IS NOT DISTINCT FROM $5))
        ORDER BY created_at DESC LIMIT 1`,
      [restaurantId, item.id, OPEN_REQUEST_STATUSES, item.name, item.location_id]
    );
    if (existing) {
      skipped.push({
        inventory_item_id: Number(item.id),
        name: item.name,
        reason: 'open_request_exists',
        open_request_id: Number(existing.id),
        open_request_status: existing.status,
      });
      continue;
    }
    // Supplier, price, and currency move as one atomic tuple from a single
    // source: the preferred active supplier catalog first, then the item's
    // own recorded unit cost with its own currency and its supplier only
    // while that supplier is still active. A catalog supplier never lends
    // its name or currency to an item-cost price, and an inactive supplier
    // is never drafted against. No price anywhere stays honestly null.
    const catalogCost = item.catalog_unit_cost == null ? null : Number(item.catalog_unit_cost);
    const itemCost = Number(item.unit_cost) || 0;
    let draftSupplierId = null;
    let draftSupplierName = null;
    let estimatedUnitCostCents = null;
    let estimatedCurrencyCode = null;
    // A cost with no (or an invalid) currency is not an estimate: it is
    // never converted at an assumed x100 or relabeled as the restaurant
    // currency. The supplier tuple still drafts; the price stays null
    // until someone records a real currency. Over-precision costs for
    // the currency (100.5 JPY) likewise stay null instead of rounding.
    const estimateMinor = (cost, code) => {
      if (!isValidCurrencyCode(code)) return null;
      const minor = cost * minorUnitsPerMajor(code);
      return Math.abs(minor - Math.round(minor)) < 1e-9 ? Math.round(minor) : null;
    };
    if (catalogCost != null && catalogCost > 0) {
      draftSupplierId = item.catalog_supplier_id || null;
      draftSupplierName = item.catalog_supplier_name || null;
      estimatedUnitCostCents = estimateMinor(catalogCost, item.catalog_currency_code);
      estimatedCurrencyCode = estimatedUnitCostCents == null ? null : item.catalog_currency_code;
    } else if (itemCost > 0) {
      draftSupplierId = item.active_item_supplier_id || null;
      draftSupplierName = item.active_item_supplier_name || null;
      estimatedUnitCostCents = estimateMinor(itemCost, item.unit_cost_currency_code);
      estimatedCurrencyCode = estimatedUnitCostCents == null ? null : item.unit_cost_currency_code;
    } else if (item.catalog_supplier_id) {
      draftSupplierId = item.catalog_supplier_id;
      draftSupplierName = item.catalog_supplier_name || null;
    } else if (item.active_item_supplier_id) {
      draftSupplierId = item.active_item_supplier_id;
      draftSupplierName = item.active_item_supplier_name || null;
    }
    const { rows: [request] } = await db.query(
      `INSERT INTO restaurant_inventory_purchase_requests
         (restaurant_id, location_id, item_name, requested_quantity, unit,
          supplier_name, supplier_id, status, requested_by, source, inventory_item_id,
          auto_reorder_key, estimated_unit_cost_cents, estimated_currency_code)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8,'auto_reorder',$9,$10,$11,$12)
       ON CONFLICT (restaurant_id, auto_reorder_key)
         WHERE auto_reorder_key IS NOT NULL
           AND status IN ('pending', 'approved', 'ordered', 'partially_received')
         DO NOTHING
       RETURNING *`,
      [
        restaurantId,
        item.location_id,
        item.name,
        requestedQuantity,
        item.unit || 'units',
        draftSupplierName,
        draftSupplierId,
        actorUserId,
        item.id,
        autoReorderKey,
        estimatedUnitCostCents,
        estimatedCurrencyCode,
      ]
    );
    if (!request) {
      // Lost a race with another draft run for the same item.
      skipped.push({
        inventory_item_id: Number(item.id),
        name: item.name,
        reason: 'draft_already_exists',
      });
      continue;
    }
    await logInventoryAudit(db, {
      restaurantId: Number(restaurantId),
      businessId: restaurant.business_id,
      eventType: 'purchase_request_auto_drafted',
      entityType: 'purchase_request',
      entityId: request.id,
      actorUserId,
      locationId: item.location_id,
      metadata: {
        itemName: request.item_name,
        inventoryItemId: Number(item.id),
        requestedQuantity: Number(request.requested_quantity),
        unit: request.unit,
        availableQuantity: currentAvailable,
        reorderPoint: currentReorder,
        parLevel: currentPar,
      },
    });
    created.push(request);
  }
  return { created, skipped };
}

module.exports = { draftAutoReorderRequests };
