'use strict';

const { AppError } = require('../middleware/errorHandler');
const pool = require('../db');
const { syncMappedMenuAvailability } = require('./restaurantInventoryAvailabilityService');
const { logInventoryAudit } = require('./restaurantInventoryAuditService');
const {
  lotTotalsSubquery, usableFromParts, consumeUsableLots, createLot, round3, payloadHash,
} = require('./restaurantInventoryStockService');

function asPositiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function uniquePositiveIds(values) {
  return [...new Set(values.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0))];
}

function unavailableError(row, requestedQuantity, availableQuantity) {
  return new AppError(
    'One or more menu items are temporarily unavailable',
    409,
    'inventory_unavailable',
    {
      menuItemId: row.menu_item_id ? Number(row.menu_item_id) : null,
      modifierId: row.modifier_id ? Number(row.modifier_id) : null,
      inventoryItemId: row.inventory_item_id ? Number(row.inventory_item_id) : null,
      inventoryItemName: row.inventory_item_name || null,
      requestedQuantity,
      availableQuantity: Math.max(0, availableQuantity),
    }
  );
}

async function lockMappedInventory(client, restaurantId, menuItemIds, locationId = null) {
  const params = [restaurantId, menuItemIds];
  const locationFilter = locationId ? ` AND rii.location_id = $${params.push(locationId)}` : '';
  await client.query(
    `SELECT rii.id
       FROM restaurant_inventory_items rii
       JOIN restaurant_inventory_item_mappings rim
         ON rim.inventory_item_id = rii.id
        AND rim.restaurant_id = rii.restaurant_id
      WHERE rii.restaurant_id = $1
        AND rii.is_active = TRUE AND rii.deleted_at IS NULL
        AND rim.auto_manage = TRUE
        AND rim.menu_item_id = ANY($2::bigint[])${locationFilter}
      ORDER BY rii.id
      FOR UPDATE OF rii`,
    params
  );
}

// Phase 6 (gap 14): modifier depletion. Modifier options map to inventory
// items through restaurant_inventory_modifier_mappings, keyed on the
// modifier option (food_modifiers.id), not the dish. Lock those rows the
// same way as dish mappings so two concurrent orders cannot oversell the
// same modifier ingredient.
async function lockModifierMappedInventory(client, restaurantId, modifierIds, locationId = null) {
  if (!modifierIds.length) return;
  const params = [restaurantId, modifierIds];
  const locationFilter = locationId ? ` AND rii.location_id = $${params.push(locationId)}` : '';
  await client.query(
    `SELECT rii.id
       FROM restaurant_inventory_items rii
       JOIN restaurant_inventory_modifier_mappings mm
         ON mm.inventory_item_id = rii.id
        AND mm.restaurant_id = rii.restaurant_id
      WHERE rii.restaurant_id = $1
        AND rii.is_active = TRUE AND rii.deleted_at IS NULL
        AND mm.auto_manage = TRUE
        AND mm.modifier_id = ANY($2::bigint[])${locationFilter}
      ORDER BY rii.id
      FOR UPDATE OF rii`,
    params
  );
}

async function loadModifierMappings(client, restaurantId, modifierIds, locationId = null) {
  const params = [restaurantId, modifierIds];
  const locationFilter = locationId ? ` AND rii.location_id = $${params.push(locationId)}` : '';
  const reservationLocation = locationId ? ` AND location_id = $${params.length}` : '';
  const mappingLocation = locationId
    ? ` AND EXISTS (
             SELECT 1 FROM restaurant_inventory_items mapped_item
              WHERE mapped_item.id = mm.inventory_item_id
                AND mapped_item.restaurant_id = mm.restaurant_id
                AND mapped_item.location_id = $${params.length}
           )`
    : '';
  const { rows } = await client.query(
    `SELECT mm.modifier_id,
            mm.inventory_item_id,
            (mm.required_quantity * mm.conversion_factor * 100.0
              / NULLIF(mm.yield_percent, 0)) AS required_quantity,
            rii.id AS active_inventory_item_id,
            rii.name AS inventory_item_name,
            rii.quantity AS on_hand_quantity,
            COALESCE(lots.lot_quantity, 0) AS lot_quantity,
            COALESCE(lots.usable_lot_quantity, 0) AS usable_lot_quantity,
            COALESCE(reserved.quantity, 0) AS reserved_quantity
       FROM restaurant_inventory_modifier_mappings mm
       LEFT JOIN restaurant_inventory_items rii
         ON rii.id = mm.inventory_item_id
        AND rii.restaurant_id = mm.restaurant_id
        AND rii.is_active = TRUE AND rii.deleted_at IS NULL${locationFilter}
       LEFT JOIN (
         SELECT inventory_item_id, SUM(quantity) AS quantity
           FROM restaurant_inventory_order_reservations
          WHERE restaurant_id = $1
            AND status = 'reserved'
            AND (expires_at IS NULL OR expires_at > NOW())${reservationLocation}
          GROUP BY inventory_item_id
       ) reserved ON reserved.inventory_item_id = mm.inventory_item_id
       LEFT JOIN ${lotTotalsSubquery('$1')} lots ON lots.inventory_item_id = mm.inventory_item_id
      WHERE mm.restaurant_id = $1
        AND mm.auto_manage = TRUE
        AND mm.modifier_id = ANY($2::bigint[])${mappingLocation}
      ORDER BY mm.inventory_item_id, mm.modifier_id`,
    params
  );
  return rows;
}

async function loadMappings(client, restaurantId, menuItemIds, locationId = null) {
  const params = [restaurantId, menuItemIds];
  const locationFilter = locationId ? ` AND rii.location_id = $${params.push(locationId)}` : '';
  const reservationLocation = locationId ? ` AND location_id = $${params.length}` : '';
  const mappingLocation = locationId
    ? ` AND EXISTS (
             SELECT 1 FROM restaurant_inventory_items mapped_item
              WHERE mapped_item.id = rim.inventory_item_id
                AND mapped_item.restaurant_id = rim.restaurant_id
                AND mapped_item.location_id = $${params.length}
           )`
    : '';
  const { rows } = await client.query(
    `SELECT rim.inventory_item_id,
            rim.menu_item_id,
            (rim.required_quantity * rim.conversion_factor * 100.0
              / NULLIF(rim.yield_percent, 0)) AS required_quantity,
            rii.id AS active_inventory_item_id,
            rii.name AS inventory_item_name,
            rii.quantity AS on_hand_quantity,
            COALESCE(lots.lot_quantity, 0) AS lot_quantity,
            COALESCE(lots.usable_lot_quantity, 0) AS usable_lot_quantity,
            COALESCE(reserved.quantity, 0) AS reserved_quantity
       FROM restaurant_inventory_item_mappings rim
       LEFT JOIN restaurant_inventory_items rii
         ON rii.id = rim.inventory_item_id
        AND rii.restaurant_id = rim.restaurant_id
        AND rii.is_active = TRUE AND rii.deleted_at IS NULL${locationFilter}
       LEFT JOIN (
         SELECT inventory_item_id, SUM(quantity) AS quantity
           FROM restaurant_inventory_order_reservations
          WHERE restaurant_id = $1
            AND status = 'reserved'
            AND (expires_at IS NULL OR expires_at > NOW())${reservationLocation}
          GROUP BY inventory_item_id
       ) reserved ON reserved.inventory_item_id = rim.inventory_item_id
       LEFT JOIN ${lotTotalsSubquery('$1')} lots ON lots.inventory_item_id = rim.inventory_item_id
      WHERE rim.restaurant_id = $1
        AND rim.auto_manage = TRUE
        AND rim.menu_item_id = ANY($2::bigint[])${mappingLocation}
      ORDER BY rim.inventory_item_id, rim.menu_item_id`,
    params
  );
  return rows;
}

async function refreshMenuAvailability(client, restaurantId, inventoryItemIds, locationId = null) {
  await Promise.all(
    uniquePositiveIds(inventoryItemIds).map((inventoryItemId) => syncMappedMenuAvailability(client, restaurantId, {
      inventoryItemId,
      locationId,
      apply: true,
    }))
  );
}

async function reserveInventoryForOrder(client, {
  restaurantId,
  orderId,
  orderItems,
  locationId = null,
  reservationExpiresAt = null,
}) {
  const items = (Array.isArray(orderItems) ? orderItems : [])
    .map((item) => ({
      id: Number(item.id),
      menuItemId: Number(item.menuItemId || item.menu_item_id),
      quantity: asPositiveNumber(item.quantity),
      // Phase 6 (gap 14): the modifier options selected on this line. Each
      // selected option depletes its mapped inventory once per dish unit.
      modifierIds: uniquePositiveIds(
        Array.isArray(item.modifiers)
          ? item.modifiers.map((modifier) => (typeof modifier === 'object' && modifier !== null
            ? (modifier.modifierId ?? modifier.modifier_id ?? modifier.id)
            : modifier))
          : (item.modifierIds || item.modifier_ids || [])
      ),
    }))
    .filter((item) => Number.isInteger(item.id) && item.id > 0
      && Number.isInteger(item.menuItemId) && item.menuItemId > 0
      && item.quantity > 0);
  if (!items.length) return { reservations: [] };

  const menuItemIds = uniquePositiveIds(items.map((item) => item.menuItemId));
  const modifierIds = uniquePositiveIds(items.flatMap((item) => item.modifierIds));
  await lockMappedInventory(client, restaurantId, menuItemIds, locationId);
  await lockModifierMappedInventory(client, restaurantId, modifierIds, locationId);
  const mappings = await loadMappings(client, restaurantId, menuItemIds, locationId);
  const modifierMappings = modifierIds.length
    ? await loadModifierMappings(client, restaurantId, modifierIds, locationId)
    : [];
  if (!mappings.length && !modifierMappings.length) return { reservations: [] };

  const mappingsByMenuItem = new Map();
  for (const mapping of mappings) {
    const list = mappingsByMenuItem.get(Number(mapping.menu_item_id)) || [];
    list.push(mapping);
    mappingsByMenuItem.set(Number(mapping.menu_item_id), list);
  }
  const modifierMappingsByModifier = new Map();
  for (const mapping of modifierMappings) {
    const list = modifierMappingsByModifier.get(Number(mapping.modifier_id)) || [];
    list.push(mapping);
    modifierMappingsByModifier.set(Number(mapping.modifier_id), list);
  }

  const demandByInventoryItem = new Map();
  // One reservation row per (order line, inventory item): base-dish demand
  // and modifier demand for the same ingredient merge, because the
  // reservations table is unique on (food_order_item_id, inventory_item_id).
  const reservationDemand = new Map();
  const collectDemand = (item, mapping) => {
    const requiredQuantity = asPositiveNumber(mapping.required_quantity);
    if (!requiredQuantity) return;
    const demand = item.quantity * requiredQuantity;
    const inventoryItemId = Number(mapping.inventory_item_id);
    demandByInventoryItem.set(
      inventoryItemId,
      (demandByInventoryItem.get(inventoryItemId) || 0) + demand
    );
    const key = `${item.id}:${inventoryItemId}`;
    const existing = reservationDemand.get(key) || {
      orderItemId: item.id,
      menuItemId: item.menuItemId,
      inventoryItemId,
      quantity: 0,
    };
    existing.quantity += demand;
    reservationDemand.set(key, existing);
  };
  for (const item of items) {
    for (const mapping of mappingsByMenuItem.get(item.menuItemId) || []) {
      collectDemand(item, mapping);
    }
    for (const modifierId of item.modifierIds) {
      for (const mapping of modifierMappingsByModifier.get(modifierId) || []) {
        collectDemand(item, mapping);
      }
    }
  }

  for (const mapping of [...mappings, ...modifierMappings]) {
    const inventoryItemId = Number(mapping.inventory_item_id);
    const requiredDemand = demandByInventoryItem.get(inventoryItemId) || 0;
    if (!requiredDemand) continue;
    if (!mapping.active_inventory_item_id) {
      throw unavailableError(mapping, requiredDemand, 0);
    }
    const usable = usableFromParts({
      quantity: mapping.on_hand_quantity,
      lotQuantity: mapping.lot_quantity,
      usableLotQuantity: mapping.usable_lot_quantity,
    });
    const available = usable - Number(mapping.reserved_quantity || 0);
    if (available < requiredDemand) {
      throw unavailableError(mapping, requiredDemand, available);
    }
  }

  const createdReservations = [];
  for (const demand of reservationDemand.values()) {
    const reservationColumns = locationId
      ? 'restaurant_id, location_id, food_order_id, food_order_item_id, inventory_item_id, menu_item_id, quantity, expires_at'
      : 'restaurant_id, food_order_id, food_order_item_id, inventory_item_id, menu_item_id, quantity, expires_at';
    const reservationValues = locationId
      ? '$1,$2,$3,$4,$5,$6,$7,$8'
      : '$1,$2,$3,$4,$5,$6,$7';
    const reservationParams = locationId
      ? [restaurantId, locationId, orderId, demand.orderItemId, demand.inventoryItemId, demand.menuItemId, demand.quantity, reservationExpiresAt]
      : [restaurantId, orderId, demand.orderItemId, demand.inventoryItemId, demand.menuItemId, demand.quantity, reservationExpiresAt];
    const { rows: [reservation] } = await client.query(
      `INSERT INTO restaurant_inventory_order_reservations
         (${reservationColumns})
       VALUES (${reservationValues})
       RETURNING *`,
      reservationParams
    );
    createdReservations.push(reservation);
  }
  await refreshMenuAvailability(
    client,
    restaurantId,
    [...mappings, ...modifierMappings].map((mapping) => mapping.inventory_item_id),
    locationId
  );
  return { reservations: createdReservations };
}

async function releaseInventoryForOrder(client, { restaurantId, orderId, locationId = null }) {
  const params = [restaurantId, orderId];
  const locationFilter = locationId ? ` AND location_id = $${params.push(locationId)}` : '';
  const { rows } = await client.query(
    `UPDATE restaurant_inventory_order_reservations
        SET status = 'released', released_at = COALESCE(released_at, NOW())
      WHERE restaurant_id = $1 AND food_order_id = $2 AND status = 'reserved'${locationFilter}
      RETURNING inventory_item_id`,
    params
  );
  await refreshMenuAvailability(client, restaurantId, rows.map((row) => row.inventory_item_id), locationId);
  return { released: rows.length };
}

async function consumeInventoryForOrder(client, { restaurantId, orderId, locationId = null, actorUserId = null }) {
  const params = [restaurantId, orderId];
  const locationFilter = locationId ? ` AND r.location_id = $${params.push(locationId)}` : '';
  const { rows: reservations } = await client.query(
    `SELECT r.id, r.inventory_item_id, r.quantity, r.expires_at, r.location_id,
            rii.name AS inventory_item_name, rii.location_id AS item_location_id,
            rii.quantity AS on_hand_quantity,
            COALESCE(lots.lot_quantity, 0) AS lot_quantity,
            COALESCE(lots.usable_lot_quantity, 0) AS usable_lot_quantity
       FROM restaurant_inventory_order_reservations r
       JOIN restaurant_inventory_items rii
         ON rii.id = r.inventory_item_id AND rii.restaurant_id = r.restaurant_id
       LEFT JOIN ${lotTotalsSubquery('$1')} lots ON lots.inventory_item_id = r.inventory_item_id
      WHERE r.restaurant_id = $1 AND r.food_order_id = $2 AND r.status = 'reserved'${locationFilter}
      ORDER BY r.inventory_item_id, r.id
      FOR UPDATE OF r, rii`,
    params
  );
  if (!reservations.length) return { consumed: 0 };

  const expiredReservation = reservations.find((reservation) => reservation.expires_at
    && new Date(reservation.expires_at).getTime() <= Date.now());
  if (expiredReservation) {
    throw new AppError(
      'This order inventory hold expired. Please refresh the order before completing it.',
      409,
      'inventory_reservation_expired',
      { orderId: Number(orderId), inventoryItemId: Number(expiredReservation.inventory_item_id) }
    );
  }

  // One ingredient can have multiple reservations for different menu lines.
  // The locked SELECT snapshots its stock once; validate cumulative demand
  // before any writes and keep a running balance for each following line.
  const requiredByItem = new Map();
  const remainingByItem = new Map();
  const remainingUsableLotByItem = new Map();
  for (const reservation of reservations) {
    const id = Number(reservation.inventory_item_id);
    requiredByItem.set(id, (requiredByItem.get(id) || 0) + Math.round(Number(reservation.quantity) * 1000));
    remainingByItem.set(id, usableFromParts({
      quantity: reservation.on_hand_quantity,
      lotQuantity: reservation.lot_quantity,
      usableLotQuantity: reservation.usable_lot_quantity,
    }));
    remainingUsableLotByItem.set(id, Number(reservation.usable_lot_quantity) || 0);
  }
  for (const reservation of reservations) {
    const id = Number(reservation.inventory_item_id);
    if (Math.round(remainingByItem.get(id) * 1000) < requiredByItem.get(id)) {
      throw new AppError('Inventory changed before this order could be completed', 409,
        'inventory_consistency_conflict', { inventoryItemId: id, inventoryItemName: reservation.inventory_item_name });
    }
  }
  const consumedInventoryItemIds = [];
  for (const reservation of reservations) {
    const quantity = Number(reservation.quantity);
    const inventoryItemId = Number(reservation.inventory_item_id);
    const onHand = remainingByItem.get(inventoryItemId);
    if (onHand < quantity) {
      throw new AppError(
        'Inventory changed before this order could be completed',
        409,
        'inventory_consistency_conflict',
        { inventoryItemId: Number(reservation.inventory_item_id), inventoryItemName: reservation.inventory_item_name }
      );
    }
    const { rows: [updatedItem] } = await client.query(
      `UPDATE restaurant_inventory_items
          SET quantity = quantity - $1, updated_at = NOW()
        WHERE id = $2 AND restaurant_id = $3 AND quantity >= $1
        RETURNING quantity`,
      [quantity, reservation.inventory_item_id, restaurantId]
    );
    if (!updatedItem) throw new AppError('Inventory changed before this order could be completed', 409, 'inventory_consistency_conflict');
    remainingByItem.set(inventoryItemId, round3(onHand - quantity));
    await client.query(
      `INSERT INTO restaurant_inventory_adjustments
         (restaurant_id, location_id, item_id, item_name, adjustment_type, quantity_delta, quantity_after,
          note, adjusted_by, source_type, source_id)
       VALUES ($1,$9,$2,$3,'usage',$4,$5,$6,$7,'food_order',$8)`,
      [
        restaurantId,
        reservation.inventory_item_id,
        reservation.inventory_item_name,
        -quantity,
        updatedItem.quantity,
        `Consumed for food order #${orderId}`,
        actorUserId,
        orderId,
        reservation.item_location_id ?? reservation.location_id ?? locationId,
      ]
    );
    await client.query(
      `UPDATE restaurant_inventory_order_reservations
          SET status = 'consumed', consumed_at = COALESCE(consumed_at, NOW())
        WHERE id = $1 AND status = 'reserved'`,
      [reservation.id]
    );
    // Draw the consumed quantity out of the earliest-expiring usable lots
    // first; the remainder comes from the untracked bucket. Cumulative
    // usable validation above guarantees lots plus untracked cover this,
    // so expired stock can never be what an order consumes. The lot-backed
    // share is stated so a lot pinned to another store fails the whole
    // consumption instead of drifting lot totals away from on-hand.
    const expectedLotQuantity = Math.min(
      quantity, remainingUsableLotByItem.get(inventoryItemId) || 0
    );
    const { allocated } = await consumeUsableLots(client, {
      restaurantId,
      inventoryItemId,
      quantity,
      locationId,
      foodOrderId: orderId,
      expectedLotQuantity,
    });
    remainingUsableLotByItem.set(
      inventoryItemId,
      round3((remainingUsableLotByItem.get(inventoryItemId) || 0) - allocated)
    );
    consumedInventoryItemIds.push(reservation.inventory_item_id);
  }
  await refreshMenuAvailability(client, restaurantId, consumedInventoryItemIds, locationId);
  return { consumed: reservations.length };
}

// Design-review item 54 + D-2700: restore stock consumed by a completed
// order when that order is later cancelled or refunded, in full or in
// dish-unit slices for a POS partial refund. Only 'consumed' reservations
// are selected. restored_quantity on the reservation and on each lot
// consumption is the cumulative guard: a replay, a second partial refund,
// or a later full cancel-restore restores only the remainder. The
// reservation flips to 'released' only when fully restored; the stock
// movement is a 'correction' adjustment either way. A restored row keeps
// both consumed_at and released_at set, which distinguishes it from a
// never-consumed release (released_at set, consumed_at null).

function normalizeRestockItems(raw) {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw) || !raw.length || raw.length > 100) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      restockItems: 'Must be a non-empty list of order lines to restock',
    });
  }
  const byItem = new Map();
  for (const entry of raw) {
    const orderItemId = Number(entry?.orderItemId ?? entry?.order_item_id ?? entry?.id);
    const quantity = Number(entry?.quantity);
    if (!Number.isInteger(orderItemId) || orderItemId <= 0
      || !Number.isInteger(quantity) || quantity <= 0 || quantity > 10000) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        restockItems: 'Each restock line needs a valid order item and a positive whole quantity',
      });
    }
    byItem.set(orderItemId, (byItem.get(orderItemId) || 0) + quantity);
  }
  return [...byItem.entries()]
    .map(([orderItemId, quantity]) => ({ orderItemId, quantity }))
    .sort((a, b) => a.orderItemId - b.orderItemId);
}

function restockPayloadHash(lines) {
  return payloadHash({ restockItems: lines });
}

// Shared slice core. `slices` maps reservation id -> ingredient quantity to
// restore now (already validated against the reservation remainder).
async function restoreReservationSlices(client, {
  restaurantId, orderId, locationId = null, actorUserId = null, businessId = null,
  reservations, slices, noteFor,
}) {
  const restoredInventoryItemIds = [];
  const signals = [];
  // Lot consumptions are keyed by (food_order_id, inventory_item_id), not
  // by reservation, and one order can hold several reservations for the
  // same item (one per order line). Lot restore is therefore budgeted per
  // item: the lot-backed share of the cumulative restored fraction, so
  // slices across lines can never replay the same consumption row twice.
  const itemGroups = new Map();
  for (const reservation of reservations) {
    const itemId = Number(reservation.inventory_item_id);
    const group = itemGroups.get(itemId) || {
      totalQuantity: 0, alreadyRestored: 0, sliceQuantity: 0, lotBudget: null,
    };
    group.totalQuantity = round3(group.totalQuantity + Number(reservation.quantity));
    group.alreadyRestored = round3(group.alreadyRestored + (Number(reservation.restored_quantity) || 0));
    group.sliceQuantity = round3(group.sliceQuantity + (slices.get(Number(reservation.id)) || 0));
    itemGroups.set(itemId, group);
  }
  const restoredLotConsumptionIds = new Set();
  let restoredCount = 0;
  for (const reservation of reservations) {
    const quantity = round3(slices.get(Number(reservation.id)) || 0);
    if (quantity <= 0) continue;
    restoredCount += 1;
    const { rows: [updatedItem] } = await client.query(
      `UPDATE restaurant_inventory_items
          SET quantity = quantity + $1, updated_at = NOW()
        WHERE id = $2 AND restaurant_id = $3
        RETURNING quantity`,
      [quantity, reservation.inventory_item_id, restaurantId]
    );
    if (!updatedItem) {
      throw new AppError('Inventory changed before this order could be restored', 409,
        'inventory_consistency_conflict', { inventoryItemId: Number(reservation.inventory_item_id), inventoryItemName: reservation.inventory_item_name });
    }
    await client.query(
      `INSERT INTO restaurant_inventory_adjustments
         (restaurant_id, location_id, item_id, item_name, adjustment_type, quantity_delta, quantity_after,
          note, adjusted_by, source_type, source_id)
       VALUES ($1,$9,$2,$3,'correction',$4,$5,$6,$7,'food_order',$8)`,
      [
        restaurantId,
        reservation.inventory_item_id,
        reservation.inventory_item_name,
        quantity,
        updatedItem.quantity,
        noteFor(reservation),
        actorUserId,
        orderId,
        reservation.item_location_id ?? reservation.location_id ?? locationId,
      ]
    );
    const { rows: lotConsumptions } = await client.query(
      `SELECT c.id, c.lot_id, c.quantity, c.restored_quantity,
              l.status AS lot_status, l.lot_number, l.expires_at,
              l.location_id AS lot_location_id, l.receipt_id
         FROM restaurant_inventory_lot_consumptions c
         LEFT JOIN restaurant_inventory_lots l ON l.id = c.lot_id
        WHERE c.food_order_id = $1 AND c.inventory_item_id = $2
        ORDER BY c.id ASC`,
      [orderId, reservation.inventory_item_id]
    );
    if (reservation.item_deleted_at || reservation.item_is_active === false) {
      signals.push({
        inventoryItemId: Number(reservation.inventory_item_id),
        inventoryItemName: reservation.inventory_item_name,
        reason: 'item_deleted_or_inactive',
        quantity,
        needsManagerReview: true,
      });
    }
    const group = itemGroups.get(Number(reservation.inventory_item_id));
    if (group.lotBudget == null) {
      const lotTotal = round3(lotConsumptions.reduce((sum, c) => sum + Number(c.quantity), 0));
      const lotAlready = round3(lotConsumptions.reduce(
        (sum, c) => sum + (Number(c.restored_quantity) || 0), 0));
      const fraction = group.totalQuantity > 0
        ? Math.min(1, (group.alreadyRestored + group.sliceQuantity) / group.totalQuantity)
        : 0;
      group.lotBudget = Math.max(0, round3(round3(lotTotal * fraction) - lotAlready));
    }
    for (const consumption of lotConsumptions) {
      if (group.lotBudget <= 0) break;
      if (restoredLotConsumptionIds.has(Number(consumption.id))) continue;
      const remaining = round3(Number(consumption.quantity) - (Number(consumption.restored_quantity) || 0));
      const take = round3(Math.min(remaining, group.lotBudget));
      if (take <= 0) continue;
      restoredLotConsumptionIds.add(Number(consumption.id));
      group.lotBudget = round3(group.lotBudget - take);
      if (consumption.expires_at && new Date(consumption.expires_at).getTime() <= Date.now()) {
        signals.push({
          inventoryItemId: Number(reservation.inventory_item_id),
          inventoryItemName: reservation.inventory_item_name,
          reason: 'restored_lot_expired',
          lotId: consumption.lot_id ? Number(consumption.lot_id) : null,
          expiresAt: consumption.expires_at,
          quantity: take,
          needsManagerReview: true,
        });
      } else if (consumption.lot_status && consumption.lot_status !== 'active') {
        signals.push({
          inventoryItemId: Number(reservation.inventory_item_id),
          inventoryItemName: reservation.inventory_item_name,
          reason: 'original_lot_held_or_written_off',
          lotId: consumption.lot_id ? Number(consumption.lot_id) : null,
          quantity: take,
          needsManagerReview: true,
        });
      }
      if (consumption.lot_status === 'active') {
        await client.query(
          `WITH consumption AS (
             UPDATE restaurant_inventory_lot_consumptions
                SET restored_quantity = restored_quantity + $3
              WHERE id = $4
              RETURNING id
           )
           UPDATE restaurant_inventory_lots SET quantity = quantity + $1, updated_at = NOW() WHERE id = $2`,
          [take, consumption.lot_id, take, consumption.id]
        );
      } else {
        // The original lot has since been quarantined or written off.
        // Restored stock never re-enters a terminal or held lot, where it
        // would be invisible to usable stock while on-hand rose; it lands
        // in a fresh active lot carrying the original lot number, expiry,
        // and store, so the trace survives without resurrecting the hold.
        await client.query(
          `UPDATE restaurant_inventory_lot_consumptions
              SET restored_quantity = restored_quantity + $1
            WHERE id = $2`,
          [take, consumption.id]
        );
        await createLot(client, {
          restaurantId,
          inventoryItemId: reservation.inventory_item_id,
          locationId: consumption.lot_location_id ?? locationId,
          lotNumber: consumption.lot_number,
          quantity: take,
          expiresAt: consumption.expires_at,
          receiptId: consumption.receipt_id,
          receivedBy: actorUserId,
        });
      }
    }
    const restoredAfter = round3((Number(reservation.restored_quantity) || 0) + quantity);
    const fullyRestored = restoredAfter >= round3(Number(reservation.quantity));
    if (fullyRestored) {
      await client.query(
        `UPDATE restaurant_inventory_order_reservations
            SET status = 'released', released_at = COALESCE(released_at, NOW()),
                restored_quantity = $2
          WHERE id = $1 AND status = 'consumed'`,
        [reservation.id, restoredAfter]
      );
    } else {
      await client.query(
        `UPDATE restaurant_inventory_order_reservations
            SET restored_quantity = $2
          WHERE id = $1 AND status = 'consumed'`,
        [reservation.id, restoredAfter]
      );
    }
    restoredInventoryItemIds.push(reservation.inventory_item_id);
  }
  // Restore signals are manager-review facts (expired lot, held lot,
  // deleted item), not return-value trivia: each one lands in the
  // inventory audit trail in this same transaction so it survives even
  // when the caller only surfaces a count, and the caller also returns
  // them in its response.
  if (signals.length) {
    let auditBusinessId = businessId;
    if (auditBusinessId == null) {
      const { rows: [restaurant] } = await client.query(
        'SELECT business_id FROM food_restaurants WHERE id = $1', [restaurantId]
      );
      auditBusinessId = restaurant?.business_id ?? null;
    }
    for (const signal of signals) {
      await logInventoryAudit(client, {
        restaurantId: Number(restaurantId),
        businessId: auditBusinessId,
        eventType: 'inventory_restore_signal',
        entityType: 'item',
        entityId: signal.inventoryItemId,
        actorUserId,
        locationId,
        metadata: { orderId: Number(orderId), ...signal },
      });
    }
  }
  await refreshMenuAvailability(client, restaurantId, restoredInventoryItemIds, locationId);
  return { restored: restoredCount, signals };
}

async function loadConsumedReservations(client, { restaurantId, orderId, locationId = null }) {
  const params = [restaurantId, orderId];
  const locationFilter = locationId ? ` AND r.location_id = $${params.push(locationId)}` : '';
  const { rows } = await client.query(
    `SELECT r.id, r.food_order_item_id, r.inventory_item_id, r.quantity,
            r.restored_quantity, r.location_id, r.status,
            rii.name AS inventory_item_name, rii.location_id AS item_location_id,
            rii.is_active AS item_is_active, rii.deleted_at AS item_deleted_at
       FROM restaurant_inventory_order_reservations r
       JOIN restaurant_inventory_items rii
         ON rii.id = r.inventory_item_id AND rii.restaurant_id = r.restaurant_id
      WHERE r.restaurant_id = $1 AND r.food_order_id = $2
        AND (r.status = 'consumed' OR (r.status = 'released' AND r.restored_quantity > 0))${locationFilter}
      ORDER BY r.inventory_item_id, r.id
      FOR UPDATE OF r, rii`,
    params
  );
  return rows;
}

async function restoreInventoryForOrder(client, { restaurantId, orderId, locationId = null, actorUserId = null, businessId = null }) {
  const reservations = await loadConsumedReservations(client, { restaurantId, orderId, locationId });
  if (!reservations.length) return { restored: 0, signals: [] };
  const slices = new Map(reservations.map((reservation) => [
    Number(reservation.id),
    round3(Number(reservation.quantity) - (Number(reservation.restored_quantity) || 0)),
  ]));
  return restoreReservationSlices(client, {
    restaurantId, orderId, locationId, actorUserId, businessId, reservations, slices,
    noteFor: (reservation) => `Restored after cancellation/refund of food order #${orderId}${
      reservation.item_deleted_at || reservation.item_is_active === false
        ? ' (item is deleted/inactive; manager review needed)' : ''}`,
  });
}

// D-2700/D-2701: POS partial-refund restock. Money never infers stock: the
// operator names the dish units that physically came back, and only those
// units' ingredient share is restored, in the same transaction as the
// refund money leg. Cumulative dish units per line can never exceed the
// line quantity; a line whose stock was never consumed (still reserved or
// already released) fails closed before any money moves, because restocking
// it would invent ingredients. Lines with no recipe mapping restore
// nothing and are recorded as such. Replay is keyed by the refund
// idempotency key: the same key with the same lines returns the recorded
// restore, the same key with different lines is a conflict.
async function restoreInventoryForRefundLines(client, {
  restaurantId, orderId, locationId = null, actorUserId = null, businessId = null,
  restockItems, idempotencyKey,
}) {
  const lines = normalizeRestockItems(restockItems);
  if (!lines) return null;
  if (!idempotencyKey) {
    throw new AppError('Idempotency-Key is required to restock a refund', 400, 'idempotency_key_required');
  }
  const hash = restockPayloadHash(lines);
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
    [`inventory-restock:${restaurantId}:${idempotencyKey}`]);
  const { rows: existing } = await client.query(
    `SELECT food_order_id, food_order_item_id, dish_quantity, payload_hash
       FROM restaurant_inventory_refund_restores
      WHERE restaurant_id = $1 AND idempotency_key = $2
      ORDER BY food_order_item_id ASC`,
    [restaurantId, idempotencyKey]
  );
  if (existing.length) {
    if (existing.some((row) => Number(row.food_order_id) !== Number(orderId) || row.payload_hash !== hash)) {
      throw new AppError(
        'Idempotency-Key was already used for a different restock request',
        409, 'idempotency_key_conflict'
      );
    }
    return {
      replayed: true,
      lines: existing.map((row) => ({
        orderItemId: Number(row.food_order_item_id), quantity: Number(row.dish_quantity),
      })),
      restored: 0,
      signals: [],
    };
  }

  const { rows: orderItems } = await client.query(
    `SELECT id, quantity FROM food_order_items WHERE order_id = $1 AND id = ANY($2::bigint[]) FOR UPDATE`,
    [orderId, lines.map((line) => line.orderItemId)]
  );
  if (orderItems.length !== lines.length) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      restockItems: 'Some restock lines do not belong to this order',
    });
  }
  const { rows: prior } = await client.query(
    `SELECT food_order_item_id, COALESCE(SUM(dish_quantity), 0)::int AS dish_quantity
       FROM restaurant_inventory_refund_restores
      WHERE restaurant_id = $1 AND food_order_id = $2
      GROUP BY food_order_item_id`,
    [restaurantId, orderId]
  );
  const priorByItem = new Map(prior.map((row) => [Number(row.food_order_item_id), Number(row.dish_quantity)]));
  // Dish units promised by a pending processor card refund are already
  // spoken for: a generic leg restocking them now would strand the card
  // leg's restock at settlement. A promise under this same key is this
  // restock itself (shared-key legs), not a second claim.
  const { rows: pendingPromises } = await client.query(
    `SELECT idempotency_key, metadata FROM restaurant_pos_payments
      WHERE restaurant_id = $1 AND food_order_id = $2
        AND payment_type = 'refund' AND status = 'pending'
        AND metadata ? 'inventoryRestock'`,
    [restaurantId, orderId]
  );
  for (const payment of pendingPromises) {
    if (payment.idempotency_key === idempotencyKey) continue;
    for (const entry of payment.metadata?.inventoryRestock?.lines || []) {
      const itemId = Number(entry.orderItemId);
      priorByItem.set(itemId, (priorByItem.get(itemId) || 0) + Number(entry.quantity || 0));
    }
  }
  for (const line of lines) {
    const orderItem = orderItems.find((item) => Number(item.id) === line.orderItemId);
    const already = priorByItem.get(line.orderItemId) || 0;
    if (already + line.quantity > Number(orderItem.quantity)) {
      throw new AppError(
        'Restock quantity exceeds the units sold on this line',
        409, 'inventory_restock_exceeds_line',
        { orderItemId: line.orderItemId, lineQuantity: Number(orderItem.quantity), alreadyRestocked: already }
      );
    }
    line.cumulativeQuantity = already + line.quantity;
    line.lineQuantity = Number(orderItem.quantity);
  }

  const reservations = await loadConsumedReservations(client, { restaurantId, orderId, locationId });
  const reservationsByOrderItem = new Map();
  for (const reservation of reservations) {
    const list = reservationsByOrderItem.get(Number(reservation.food_order_item_id)) || [];
    list.push(reservation);
    reservationsByOrderItem.set(Number(reservation.food_order_item_id), list);
  }
  // A restocked line with reservations in any other state was never
  // consumed (or was already fully restored by a cancel): refuse rather
  // than invent stock. Lines with no reservations at all have no recipe
  // mapping and restore nothing.
  const { rows: otherStates } = await client.query(
    `SELECT DISTINCT food_order_item_id FROM restaurant_inventory_order_reservations
      WHERE restaurant_id = $1 AND food_order_id = $2 AND status <> 'consumed'
        AND food_order_item_id = ANY($3::bigint[])`,
    [restaurantId, orderId, lines.map((line) => line.orderItemId)]
  );
  const otherStateItems = new Set(otherStates.map((row) => Number(row.food_order_item_id)));
  const slices = new Map();
  for (const line of lines) {
    const lineReservations = reservationsByOrderItem.get(line.orderItemId) || [];
    if (lineReservations.some((r) => r.status === 'released')
      || (!lineReservations.length && otherStateItems.has(line.orderItemId))) {
      throw new AppError(
        'This line was never consumed from inventory, so it cannot be restocked',
        409, 'inventory_restock_not_consumed', { orderItemId: line.orderItemId }
      );
    }
    for (const reservation of lineReservations.filter((r) => r.status === 'consumed')) {
      // Cumulative rounding: the ingredient target for the cumulative dish
      // units minus what earlier slices already restored, so the final
      // unit restores the exact remainder with no drift.
      const target = line.cumulativeQuantity >= line.lineQuantity
        ? Number(reservation.quantity)
        : round3(Number(reservation.quantity) * line.cumulativeQuantity / line.lineQuantity);
      const slice = round3(target - (Number(reservation.restored_quantity) || 0));
      if (slice < 0) {
        throw new AppError('Inventory changed before this refund could restock', 409,
          'inventory_consistency_conflict', { orderItemId: line.orderItemId });
      }
      slices.set(Number(reservation.id), slice);
    }
  }

  for (const line of lines) {
    await client.query(
      `INSERT INTO restaurant_inventory_refund_restores
         (restaurant_id, location_id, food_order_id, food_order_item_id,
          dish_quantity, idempotency_key, payload_hash, actor_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [restaurantId, locationId, orderId, line.orderItemId, line.quantity, idempotencyKey, hash, actorUserId]
    );
  }
  const result = await restoreReservationSlices(client, {
    restaurantId, orderId, locationId, actorUserId, businessId, reservations, slices,
    noteFor: () => `Restocked after partial refund of food order #${orderId}`,
  });
  return {
    replayed: false,
    lines: lines.map((line) => ({ orderItemId: line.orderItemId, quantity: line.quantity })),
    restored: result.restored,
    signals: result.signals,
  };
}

// Read-only feasibility check for refund legs whose money moves outside the
// transaction first (processor card refunds): validates the same bounds
// without mutating, counting restocks already promised by pending card
// refunds so two pending refunds cannot promise the same dish unit twice.
async function assertRestockFeasible(client, { restaurantId, orderId, restockItems, excludePaymentId = null }) {
  const lines = normalizeRestockItems(restockItems);
  if (!lines) return null;
  const { rows: orderItems } = await client.query(
    `SELECT id, quantity FROM food_order_items WHERE order_id = $1 AND id = ANY($2::bigint[])`,
    [orderId, lines.map((line) => line.orderItemId)]
  );
  if (orderItems.length !== lines.length) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      restockItems: 'Some restock lines do not belong to this order',
    });
  }
  const { rows: prior } = await client.query(
    `SELECT food_order_item_id, COALESCE(SUM(dish_quantity), 0)::int AS dish_quantity
       FROM restaurant_inventory_refund_restores
      WHERE restaurant_id = $1 AND food_order_id = $2
      GROUP BY food_order_item_id`,
    [restaurantId, orderId]
  );
  const promised = new Map(prior.map((row) => [Number(row.food_order_item_id), Number(row.dish_quantity)]));
  const { rows: pending } = await client.query(
    `SELECT id, metadata FROM restaurant_pos_payments
      WHERE restaurant_id = $1 AND food_order_id = $2
        AND payment_type = 'refund' AND status = 'pending'
        AND metadata ? 'inventoryRestock'`,
    [restaurantId, orderId]
  );
  for (const payment of pending) {
    if (excludePaymentId && Number(payment.id) === Number(excludePaymentId)) continue;
    const promisedLines = payment.metadata?.inventoryRestock?.lines || [];
    for (const entry of promisedLines) {
      const itemId = Number(entry.orderItemId);
      promised.set(itemId, (promised.get(itemId) || 0) + Number(entry.quantity || 0));
    }
  }
  for (const line of lines) {
    const orderItem = orderItems.find((item) => Number(item.id) === line.orderItemId);
    if ((promised.get(line.orderItemId) || 0) + line.quantity > Number(orderItem.quantity)) {
      throw new AppError(
        'Restock quantity exceeds the units sold on this line',
        409, 'inventory_restock_exceeds_line',
        { orderItemId: line.orderItemId, lineQuantity: Number(orderItem.quantity) }
      );
    }
  }
  const { rows: states } = await client.query(
    `SELECT food_order_item_id, status, COUNT(*)::int AS n
       FROM restaurant_inventory_order_reservations
      WHERE restaurant_id = $1 AND food_order_id = $2
        AND food_order_item_id = ANY($3::bigint[])
      GROUP BY food_order_item_id, status`,
    [restaurantId, orderId, lines.map((line) => line.orderItemId)]
  );
  for (const line of lines) {
    const lineStates = states.filter((row) => Number(row.food_order_item_id) === line.orderItemId);
    if (lineStates.length && !lineStates.some((row) => row.status === 'consumed')) {
      throw new AppError(
        'This line was never consumed from inventory, so it cannot be restocked',
        409, 'inventory_restock_not_consumed', { orderItemId: line.orderItemId }
      );
    }
  }
  return lines;
}

async function releaseExpiredInventoryReservations() {
  const { rows } = await pool.query(
    `UPDATE restaurant_inventory_order_reservations
        SET status = 'released', released_at = COALESCE(released_at, NOW())
      WHERE status = 'reserved'
        AND expires_at IS NOT NULL
        AND expires_at <= NOW()
      RETURNING restaurant_id, location_id, inventory_item_id`,
  );
  const inventoryByRestaurant = new Map();
  for (const row of rows) {
    const key = `${Number(row.restaurant_id)}:${Number(row.location_id)}`;
    const ids = inventoryByRestaurant.get(key) || [];
    ids.push(row.inventory_item_id);
    inventoryByRestaurant.set(key, ids);
  }
  for (const [key, inventoryItemIds] of inventoryByRestaurant) {
    const [restaurantId, locationId] = key.split(':').map(Number);
    await Promise.all(uniquePositiveIds(inventoryItemIds).map((inventoryItemId) => syncMappedMenuAvailability(pool, restaurantId, {
      inventoryItemId,
      locationId,
      apply: true,
    })));
  }
  return { released: rows.length };
}

module.exports = {
  reserveInventoryForOrder,
  releaseInventoryForOrder,
  consumeInventoryForOrder,
  restoreInventoryForOrder,
  restoreInventoryForRefundLines,
  assertRestockFeasible,
  normalizeRestockItems,
  releaseExpiredInventoryReservations,
};
