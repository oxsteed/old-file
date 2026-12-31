'use strict';

// OxSteed Restaurants — Inventory controller (Phase 3, App 7 backend).
//
// Additive surface under /api/restaurants. Mirrors restaurantOpsController:
// same requireRestaurantAccess model, every route nested under
// /restaurants/:restaurantId, every child row verified to belong to that
// restaurant (tenant isolation). The food_* ordering tables are untouched.
//
// Capabilities: item CRUD, stock adjustments (count/receive/waste/usage/
// correction) written to an append-only ledger, low-stock listing, and
// adjustment history. Access is governed by inventory.view, inventory.update,
// and inventory.manage team permissions after restaurant membership is proven.

const pool = require('../db');
const { AppError } = require('../middleware/errorHandler');
const { resolveRestaurantAccess } = require('../services/scopeModel');
const { withTransaction } = require('../utils/transaction');
const { syncMappedMenuAvailability } = require('../services/restaurantInventoryAvailabilityService');
const { computeMenuItemFoodCost, listMenuFoodCosts } = require('../services/restaurantFoodCostService');
const { draftAutoReorderRequests } = require('../services/restaurantInventoryReorderService');
const { getEffectivePermissions, hasAny } = require('../services/permissionsService');
const { logInventoryAudit } = require('../services/restaurantInventoryAuditService');
const { replayOperation, recordOperationReplay } = require('../services/restaurantInventoryReplayService');
const restaurantLocationService = require('../services/restaurantLocationService');
const { getLocationScope, assertLocationAccess } = require('../services/restaurantLocationAccessService');
const { assertScopedLocation } = require('../services/restaurantStoreBoundary');
const {
  round3, lotTotalsSubquery, usableQuantitySql, untrackedQuantitySql,
  usableFromParts, consumeUsableLots, createLot, payloadHash, getStockBreakdown,
  parseLotExpiryValue, canonicalQuantity, canonicalText,
} = require('../services/restaurantInventoryStockService');

const { inventoryId: parsePositiveInt } = require('../services/restaurantInventoryValidation');
const { isValidCurrencyCode, minorUnitDecimals } = require('../utils/currencyPrecision');

function normalizeString(value, max = 255) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  if (!s) return null;
  return s.slice(0, max);
}

function parseQty(value, field = 'quantity') {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) {
    throw new AppError('Validation failed', 400, 'validation_failed', { [field]: 'Must be a number' });
  }
  // clamp to NUMERIC(12,3) range and 3 decimals
  return Math.round(Math.max(-1e9, Math.min(1e9, n)) * 1000) / 1000;
}

// F-23: non-negative integer cents for the PO estimated unit cost
// (migration 99918 columns estimated_unit_cost_cents / estimated_currency_code).
function parseEstimatedUnitCostCents(value, field = 'estimatedUnitCostCents') {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) {
    throw new AppError('Validation failed', 400, 'validation_failed', { [field]: 'Must be non-negative cents' });
  }
  return n;
}

function parseCurrencyCode(value, field = 'estimatedCurrencyCode') {
  if (value === undefined || value === null || value === '') return null;
  const code = String(value).trim().toUpperCase();
  if (!isValidCurrencyCode(code)) {
    throw new AppError('Validation failed', 400, 'validation_failed', { [field]: 'Currency must be a valid ISO 4217 code' });
  }
  return code;
}

// Money in major units, exact: a value with more fractional digits than
// its currency carries (10.005 USD, 100.5 JPY) is rejected, never
// silently rounded, and a positive cost with no currency is rejected
// instead of being assumed to be the restaurant currency.
function parseMoneyMajor(value, currencyCode, field = 'unitCost') {
  if (value === undefined || value === null || value === '') return null;
  const raw = String(value).trim();
  if (!/^\d+(\.\d+)?$/.test(raw)) {
    throw new AppError('Validation failed', 400, 'validation_failed', { [field]: 'Must be a non-negative amount' });
  }
  const amount = Number(raw);
  if (!Number.isFinite(amount)) {
    throw new AppError('Validation failed', 400, 'validation_failed', { [field]: 'Must be a non-negative amount' });
  }
  if (amount > 0 && !currencyCode) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      unitCostCurrencyCode: 'Currency is required with a cost',
    });
  }
  if (currencyCode) {
    const fractionDigits = raw.includes('.') ? raw.split('.')[1].replace(/0+$/, '').length : 0;
    if (fractionDigits > minorUnitDecimals(currencyCode)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        [field]: `Amount has more decimal places than ${currencyCode} allows`,
      });
    }
  }
  return amount;
}

const CATEGORIES = ['general', 'produce', 'meat', 'dairy', 'dry_goods', 'frozen', 'beverage', 'packaging', 'cleaning'];
const ADJ_TYPES = ['count', 'receive', 'waste', 'usage', 'correction'];
const PURCHASE_STATUSES = ['pending', 'approved', 'ordered', 'partially_received', 'received', 'delivered', 'rejected', 'cancelled'];
// Server-enforced purchase-request transition machine. Receipts move a
// request to partially_received/received; a manual status edit can never
// forge those states (the one exception is a manager closing a partially
// received request short, recorded in the audit trail).
const PURCHASE_TRANSITIONS = {
  pending: ['approved', 'rejected', 'cancelled'],
  approved: ['ordered', 'rejected', 'cancelled'],
  ordered: ['cancelled'],
  // Closing short (received) needs stock actually received; cancelling a
  // partially received request is only for the legacy zero-received trap.
  // Both guards are enforced against received_quantity at transition time.
  partially_received: ['received', 'cancelled'],
  received: [],
  delivered: [],
  rejected: [],
  cancelled: [],
};
const OPEN_PURCHASE_STATUSES = ['pending', 'approved', 'ordered', 'partially_received'];
const ISSUE_STATUSES = ['open', 'monitoring', 'in_progress', 'resolved'];
const URGENCY_LEVELS = ['low', 'medium', 'high', 'urgent'];
const ISSUE_TYPES = ['short_delivery', 'wrong_item', 'poor_quality', 'late_delivery', 'damaged', 'billing', 'other'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseOperationId(value) {
  if (value === undefined || value === null || value === '') return null;
  const id = String(value).trim();
  if (!UUID_RE.test(id)) {
    throw new AppError('Validation failed', 400, 'validation_failed', { clientOperationId: 'Must be a UUID' });
  }
  return id;
}

// Date-only expiry means end of that day in the restaurant timezone.
function parseLotExpiry(value, field = 'expiresAt', timezone = null) {
  const parsed = parseLotExpiryValue(value, timezone);
  if (parsed === undefined) {
    throw new AppError('Validation failed', 400, 'validation_failed', { [field]: 'Must be a valid date' });
  }
  return parsed;
}

function sameUnit(a, b) {
  return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
}

// Canonical restaurant access gate (analytics scope model, Phase 1 Item 6).
// The fast-fail `!restaurantId` guard is preserved here (not inside the
// shared gate) so invalid ids keep this module's exact 404 behavior.
async function requireRestaurantAccess(userId, restaurantId) {
  if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  const restaurant = await resolveRestaurantAccess(userId, restaurantId);
  return { ...restaurant, locationScope: await getLocationScope(restaurant, userId) };
}

function locationScopeClause(scope, alias, parameterIndex) {
  const locationColumn = alias ? `${alias}.location_id` : 'location_id';
  return scope?.mode === 'assigned'
    ? { sql: ` AND ${locationColumn} = ANY($${parameterIndex}::bigint[])`, values: [scope.location_ids] }
    : { sql: '', values: [] };
}

async function assertExistingItemLocationAccess(restaurant, userId, locationId, db) {
  const scope = restaurant.locationScope || await getLocationScope(restaurant,userId,db);
  assertScopedLocation(scope,locationId);
  if (locationId != null) return assertLocationAccess(restaurant,userId,locationId,db);
}

async function requireInventoryPermission(userId, restaurant, permissions) {
  if (restaurant.effective_role === 'owner') return;
  const result = await getEffectivePermissions({
    businessId: restaurant.business_id,
    userId,
    role: restaurant.effective_role,
    membershipId: restaurant.membership_id || null,
  });
  if (!hasAny(result.permissions, permissions)) {
    throw new AppError('You do not have permission to access restaurant inventory', 403, 'forbidden');
  }
}

const VIEW_INVENTORY = ['inventory.view', 'inventory.update', 'inventory.manage'];
const UPDATE_INVENTORY = ['inventory.update', 'inventory.manage'];
const MANAGE_INVENTORY = ['inventory.manage'];

function auditEntry(restaurant, eventType, entityType, entityId, req, metadata = {}, clientOperationId = null) {
  return {
    restaurantId: Number(restaurant.id),
    businessId: restaurant.business_id,
    eventType,
    entityType,
    entityId,
    actorUserId: req.user.id,
    clientOperationId,
    metadata,
  };
}

// ── Items ───────────────────────────────────────────────────────────────────
exports.listItems = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const lowOnly = req.query.lowStock === '1' || req.query.lowStock === 'true';
    const includeInactive = req.query.includeInactive === '1' || req.query.includeInactive === 'true';
    const scope = locationScopeClause(restaurant.locationScope, 'i', 2);

    const usable = usableQuantitySql('i', 'lots');
    const { rows } = await pool.query(
      `SELECT i.*,
              COALESCE(reserved.quantity, 0) AS reserved_quantity,
              ${usable} AS usable_quantity,
              GREATEST(0, ${usable} - COALESCE(reserved.quantity, 0)) AS available_quantity,
              ${untrackedQuantitySql('i', 'lots')} AS untracked_quantity,
              COALESCE(lots.expired_quantity, 0) AS expired_quantity,
              COALESCE(lots.quarantined_quantity, 0) AS quarantined_quantity,
              COALESCE(lots.expiring_soon_quantity, 0) AS expiring_soon_quantity,
              a.name AS area_name,
              COALESCE(s.name, i.supplier_name) AS supplier_display_name,
              (GREATEST(0, ${usable} - COALESCE(reserved.quantity, 0)) <= i.reorder_point
                AND i.reorder_point > 0) AS is_low,
              COALESCE(
                jsonb_agg(DISTINCT jsonb_build_object('id', fmi.id, 'name', fmi.name))
                  FILTER (WHERE fmi.id IS NOT NULL), '[]'::jsonb
              ) AS affected_menu_items
         FROM restaurant_inventory_items i
         LEFT JOIN ${lotTotalsSubquery('$1')} lots ON lots.inventory_item_id = i.id
         LEFT JOIN restaurant_inventory_storage_areas a
           ON a.id = i.storage_area_id
          AND a.restaurant_id = i.restaurant_id
         LEFT JOIN restaurant_inventory_suppliers s
           ON s.id = i.supplier_id
          AND s.restaurant_id = i.restaurant_id
         LEFT JOIN (
           SELECT restaurant_id, inventory_item_id, SUM(quantity) AS quantity
             FROM restaurant_inventory_order_reservations
            WHERE status = 'reserved'
              AND (expires_at IS NULL OR expires_at > NOW())
            GROUP BY restaurant_id, inventory_item_id
         ) reserved
           ON reserved.inventory_item_id = i.id
          AND reserved.restaurant_id = i.restaurant_id
         LEFT JOIN restaurant_inventory_item_mappings m
           ON m.inventory_item_id = i.id
          AND m.restaurant_id = i.restaurant_id
         LEFT JOIN food_menu_items fmi
           ON fmi.id = m.menu_item_id
          AND fmi.restaurant_id = i.restaurant_id
        WHERE i.restaurant_id = $1${includeInactive ? '' : ' AND i.is_active = TRUE AND i.deleted_at IS NULL'}${scope.sql}
          ${lowOnly ? `AND GREATEST(0, ${usable} - COALESCE(reserved.quantity, 0)) <= i.reorder_point AND i.reorder_point > 0` : ''}
        GROUP BY i.id, a.name, s.name, reserved.quantity,
                 lots.lot_quantity, lots.usable_lot_quantity, lots.expired_quantity,
                 lots.quarantined_quantity, lots.expiring_soon_quantity
        ORDER BY i.name ASC`,
      [restaurantId, ...scope.values]
    );
    res.json({ items: rows });
  } catch (err) {
    next(err);
  }
};

// Phase 6 (gap 14): lots for one inventory item, FEFO order (earliest
// expiry first, no-expiry last), with an expired flag so the dashboard can
// surface short-dated stock before it becomes waste.
exports.listItemLots = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const itemId = parsePositiveInt(req.params.itemId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const { rows: [item] } = await pool.query(
      `SELECT id, name, unit, quantity, location_id FROM restaurant_inventory_items WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND deleted_at IS NULL`,
      [itemId, restaurantId]
    );
    if (!item) throw new AppError('Inventory item not found', 404, 'inventory_item_not_found');
    await assertExistingItemLocationAccess(restaurant, req.user.id, item.location_id, pool);
    const { rows } = await pool.query(
      `SELECT l.*,
              (l.expires_at IS NOT NULL AND l.expires_at <= NOW()) AS is_expired,
              (l.expires_at IS NOT NULL AND l.expires_at > NOW()
                AND l.expires_at <= NOW() + INTERVAL '7 days') AS expires_soon
         FROM restaurant_inventory_lots l
        WHERE l.restaurant_id = $1 AND l.inventory_item_id = $2
        ORDER BY l.expires_at ASC NULLS LAST, l.created_at ASC, l.id ASC`,
      [restaurantId, itemId]
    );
    const lotTotal = rows.reduce((sum, lot) => sum + (Number(lot.quantity) || 0), 0);
    res.json({
      item,
      lots: rows,
      untracked_quantity: round3(Math.max(0, (Number(item.quantity) || 0) - lotTotal)),
    });
  } catch (err) {
    next(err);
  }
};

// Quarantine takes a lot out of usable stock without moving the ledger
// total (suspect quality, recall hold, already-expired stock awaiting a
// decision). Write-off is the manager-approved removal: on-hand drops by
// the lot quantity and the shrinkage lands in the adjustment ledger as
// write_off. Expired lots are excluded from usable stock automatically;
// neither action ever happens silently.
async function loadLotForAction(req, action) {
  const restaurantId = parsePositiveInt(req.params.restaurantId);
  const itemId = parsePositiveInt(req.params.itemId);
  const lotId = parsePositiveInt(req.params.lotId);
  const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
  await requireInventoryPermission(
    req.user.id, restaurant, action === 'write_off' ? MANAGE_INVENTORY : UPDATE_INVENTORY
  );
  return { restaurantId, itemId, lotId, restaurant };
}

exports.quarantineLot = async (req, res, next) => {
  try {
    const { restaurantId, itemId, lotId, restaurant } = await loadLotForAction(req, 'quarantine');
    const clientOperationId = parseOperationId(req.body.clientOperationId);
    const reason = normalizeString(req.body.reason, 500);
    const hash = payloadHash({ action: 'quarantine', itemId, lotId, reason: canonicalText(reason, 500) });
    const result = await withTransaction(pool, async (client) => {
      if (clientOperationId) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`inventory-lot:${restaurantId}:${clientOperationId}`]);
        const replay = await replayOperation(client, {
          restaurantId, clientOperationId, operationType: 'lot_quarantine', payloadHash: hash, entityType: 'lot',
          assertLocation: (locationId) => assertExistingItemLocationAccess(restaurant, req.user.id, locationId, client),
        });
        if (replay) {
          if (Number(replay.lot?.id) !== lotId) {
            throw new AppError('Lot action retry payload does not match the recorded operation', 409, 'idempotency_conflict');
          }
          return replay;
        }
        const { rows: [prior] } = await client.query(
          `SELECT l.*, i.location_id AS item_location_id
             FROM restaurant_inventory_lots l
             JOIN restaurant_inventory_items i ON i.id = l.inventory_item_id AND i.restaurant_id = l.restaurant_id
            WHERE l.restaurant_id = $1 AND l.lot_operation_id = $2`,
          [restaurantId, clientOperationId]
        );
        if (prior) {
          await assertExistingItemLocationAccess(restaurant, req.user.id, prior.item_location_id, client);
          if (Number(prior.id) !== lotId || !prior.lot_operation_hash || prior.lot_operation_hash !== hash) {
            throw new AppError('Lot action retry payload does not match the recorded operation', 409, 'idempotency_conflict');
          }
          const { item_location_id, ...lot } = prior;
          return { lot, replayed: true };
        }
      }
      const { rows: [item] } = await client.query(
        `SELECT id, location_id, quantity FROM restaurant_inventory_items
          WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND deleted_at IS NULL FOR UPDATE`,
        [itemId, restaurantId]
      );
      if (!item) throw new AppError('Item not found', 404, 'inventory_item_not_found');
      await assertExistingItemLocationAccess(restaurant, req.user.id, item.location_id, client);
      const { rows: [lot] } = await client.query(
        `SELECT * FROM restaurant_inventory_lots
          WHERE id = $1 AND restaurant_id = $2 AND inventory_item_id = $3 FOR UPDATE`,
        [lotId, restaurantId, itemId]
      );
      if (!lot || lot.status !== 'active' || Number(lot.quantity) <= 0) {
        throw new AppError('Active lot not found', 404, 'inventory_lot_not_found');
      }
      // Quarantine must not strand stock reserved for open orders: usable
      // stock after the hold still has to cover active reservations.
      const breakdown = await getStockBreakdown(client, restaurantId, itemId);
      const lotUsable = (!lot.expires_at || new Date(lot.expires_at).getTime() > Date.now())
        ? Number(lot.quantity) : 0;
      const usableAfter = round3(Math.max(0, Math.min(
        breakdown.quantity,
        breakdown.untrackedQuantity + Math.max(0, breakdown.usableLotQuantity - lotUsable)
      )));
      if (usableAfter < breakdown.reservedQuantity) {
        throw new AppError(
          'Quarantining this lot would take stock reserved for open orders',
          409, 'stock_reserved',
          { usableQuantityAfter: usableAfter, reservedQuantity: breakdown.reservedQuantity }
        );
      }
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_inventory_lots
            SET status = 'quarantined', quarantine_reason = $4,
                quarantined_at = NOW(), quarantined_by = $5, updated_at = NOW(),
                lot_operation_id = $6, lot_operation_hash = $7
          WHERE id = $1 AND restaurant_id = $2 AND inventory_item_id = $3
            AND status = 'active' AND quantity > 0
          RETURNING *`,
        [lotId, restaurantId, itemId, reason, req.user.id, clientOperationId, clientOperationId ? hash : null]
      );
      if (!updated) throw new AppError('Active lot not found', 404, 'inventory_lot_not_found');
      await syncMappedMenuAvailability(client, restaurantId, {
        inventoryItemId: itemId, locationId: item.location_id, apply: true, createdBy: req.user.id,
      });
      await logInventoryAudit(client, auditEntry(restaurant, 'lot_quarantined', 'item', itemId, req, {
        lotId: Number(updated.id),
        lotNumber: updated.lot_number,
        quantity: Number(updated.quantity),
        expiresAt: updated.expires_at,
        reason,
        reservedQuantity: breakdown.reservedQuantity,
        usableQuantityAfter: usableAfter,
      }, clientOperationId));
      await recordOperationReplay(client, {
        restaurantId, clientOperationId, operationType: 'lot_quarantine', payloadHash: hash,
        entityType: 'lot', entityId: Number(updated.id), locationId: item.location_id,
        actorUserId: req.user.id, response: { lot: updated },
      });
      return { lot: updated, replayed: false };
    });
    res.json(result);
  } catch (err) { next(err); }
};

// Release returns a quarantined lot to usable stock. Expired stock can
// never be released back into usable quantity; it is written off instead.
// Stock reserved for open orders is flagged in the response and audit so
// the operator sees the hold the released quantity now sits under.
exports.releaseQuarantineLot = async (req, res, next) => {
  try {
    const { restaurantId, itemId, lotId, restaurant } = await loadLotForAction(req, 'quarantine');
    const clientOperationId = parseOperationId(req.body.clientOperationId);
    const reason = normalizeString(req.body.reason, 500);
    const hash = payloadHash({ action: 'release_quarantine', itemId, lotId, reason: canonicalText(reason, 500) });
    const result = await withTransaction(pool, async (client) => {
      if (clientOperationId) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`inventory-lot:${restaurantId}:${clientOperationId}`]);
        const replay = await replayOperation(client, {
          restaurantId, clientOperationId, operationType: 'lot_release_quarantine', payloadHash: hash, entityType: 'lot',
          assertLocation: (locationId) => assertExistingItemLocationAccess(restaurant, req.user.id, locationId, client),
        });
        if (replay) {
          if (Number(replay.lot?.id) !== lotId) {
            throw new AppError('Lot action retry payload does not match the recorded operation', 409, 'idempotency_conflict');
          }
          return replay;
        }
        const { rows: [prior] } = await client.query(
          `SELECT l.*, i.location_id AS item_location_id
             FROM restaurant_inventory_lots l
             JOIN restaurant_inventory_items i ON i.id = l.inventory_item_id AND i.restaurant_id = l.restaurant_id
            WHERE l.restaurant_id = $1 AND l.lot_operation_id = $2`,
          [restaurantId, clientOperationId]
        );
        if (prior) {
          await assertExistingItemLocationAccess(restaurant, req.user.id, prior.item_location_id, client);
          if (Number(prior.id) !== lotId || !prior.lot_operation_hash || prior.lot_operation_hash !== hash) {
            throw new AppError('Lot action retry payload does not match the recorded operation', 409, 'idempotency_conflict');
          }
          const { item_location_id, ...lot } = prior;
          return { lot, reserved_quantity: null, replayed: true };
        }
      }
      const { rows: [item] } = await client.query(
        `SELECT id, location_id FROM restaurant_inventory_items
          WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND deleted_at IS NULL FOR UPDATE`,
        [itemId, restaurantId]
      );
      if (!item) throw new AppError('Item not found', 404, 'inventory_item_not_found');
      await assertExistingItemLocationAccess(restaurant, req.user.id, item.location_id, client);
      const { rows: [lot] } = await client.query(
        `SELECT * FROM restaurant_inventory_lots
          WHERE id = $1 AND restaurant_id = $2 AND inventory_item_id = $3 FOR UPDATE`,
        [lotId, restaurantId, itemId]
      );
      if (!lot || lot.status !== 'quarantined' || Number(lot.quantity) <= 0) {
        throw new AppError('Quarantined lot not found', 404, 'inventory_lot_not_found');
      }
      if (lot.expires_at && new Date(lot.expires_at).getTime() <= Date.now()) {
        throw new AppError(
          'Expired stock cannot be released from quarantine. Write it off instead.',
          409, 'inventory_lot_expired', { expiresAt: lot.expires_at }
        );
      }
      const {rows:[held]}=await client.query(`SELECT 1 FROM restaurant_inventory_recall_lots rl JOIN restaurant_inventory_recalls r ON r.id=rl.recall_id
        WHERE rl.lot_id=$1 AND rl.restaurant_id=$2 AND rl.disposition='held' AND r.status IN ('open','contained') LIMIT 1`,[lotId,restaurantId]);
      if(held)throw new AppError('Lot remains subject to an active recall',409,'recall_lot_held');
      const { rows: [reserved] } = await client.query(
        `SELECT COALESCE(SUM(quantity), 0) AS quantity
           FROM restaurant_inventory_order_reservations
          WHERE restaurant_id = $1 AND inventory_item_id = $2 AND status = 'reserved'
            AND (expires_at IS NULL OR expires_at > NOW())`,
        [restaurantId, itemId]
      );
      const reservedQuantity = Number(reserved.quantity) || 0;
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_inventory_lots
            SET status = 'active', quarantine_reason = NULL,
                quarantined_at = NULL, quarantined_by = NULL, updated_at = NOW(),
                lot_operation_id = $2, lot_operation_hash = $3
          WHERE id = $1 RETURNING *`,
        [lotId, clientOperationId, clientOperationId ? hash : null]
      );
      await syncMappedMenuAvailability(client, restaurantId, {
        inventoryItemId: itemId, locationId: item.location_id, apply: true, createdBy: req.user.id,
      });
      await logInventoryAudit(client, auditEntry(restaurant, 'lot_quarantine_released', 'item', itemId, req, {
        lotId: Number(updated.id),
        lotNumber: updated.lot_number,
        quantity: Number(updated.quantity),
        expiresAt: updated.expires_at,
        previousQuarantineReason: lot.quarantine_reason,
        reservedQuantity,
        reason,
      }, clientOperationId));
      await recordOperationReplay(client, {
        restaurantId, clientOperationId, operationType: 'lot_release_quarantine', payloadHash: hash,
        entityType: 'lot', entityId: Number(updated.id), locationId: item.location_id,
        actorUserId: req.user.id, response: { lot: updated, reserved_quantity: reservedQuantity },
      });
      return { lot: updated, reserved_quantity: reservedQuantity, replayed: false };
    });
    res.json(result);
  } catch (err) { next(err); }
};

exports.writeOffLot = async (req, res, next) => {
  try {
    const { restaurantId, itemId, lotId, restaurant } = await loadLotForAction(req, 'write_off');
    const clientOperationId = parseOperationId(req.body.clientOperationId);
    const note = normalizeString(req.body.note, 1000);
    const reason = normalizeString(req.body.reason, 120);
    const hash = payloadHash({
      itemId, lotId, note: canonicalText(note), reason: canonicalText(reason, 120),
    });
    const result = await withTransaction(pool, async (client) => {
      if (clientOperationId) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`inventory-write-off:${restaurantId}:${clientOperationId}`]);
        const { rows: [existing] } = await client.query(
          `SELECT item_id, source_id, payload_hash
             FROM restaurant_inventory_adjustments
            WHERE restaurant_id = $1 AND client_operation_id = $2`,
          [restaurantId, clientOperationId]
        );
        if (existing) {
          if (Number(existing.item_id) !== itemId
            || Number(existing.source_id) !== lotId
            || (!existing.payload_hash || existing.payload_hash !== hash)) {
            throw new AppError('Write-off retry payload does not match the recorded operation', 409, 'idempotency_conflict');
          }
          const { rows: [item] } = await client.query(
            `SELECT * FROM restaurant_inventory_items WHERE id = $1 AND restaurant_id = $2`,
            [itemId, restaurantId]
          );
          if (!item) throw new AppError('Item not found', 404, 'inventory_item_not_found');
          await assertExistingItemLocationAccess(restaurant, req.user.id, item.location_id, client);
          const { rows: [lot] } = await client.query(
            `SELECT * FROM restaurant_inventory_lots
              WHERE id = $1 AND restaurant_id = $2 AND inventory_item_id = $3`,
            [lotId, restaurantId, itemId]
          );
          return { lot, item, availability: { changes: [], applied: false }, replayed: true };
        }
      }
      const { rows: [item] } = await client.query(
        `SELECT * FROM restaurant_inventory_items
          WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND deleted_at IS NULL FOR UPDATE`,
        [itemId, restaurantId]
      );
      if (!item) throw new AppError('Item not found', 404, 'inventory_item_not_found');
      await assertExistingItemLocationAccess(restaurant, req.user.id, item.location_id, client);
      const { rows: [lot] } = await client.query(
        `SELECT * FROM restaurant_inventory_lots
          WHERE id = $1 AND restaurant_id = $2 AND inventory_item_id = $3 FOR UPDATE`,
        [lotId, restaurantId, itemId]
      );
      if (!lot || lot.status === 'written_off' || Number(lot.quantity) <= 0) {
        throw new AppError('Lot with stock to write off not found', 404, 'inventory_lot_not_found');
      }
      const quantity = Number(lot.quantity);
      const onHand = Number(item.quantity) || 0;
      // Drift reconciliation: a legacy lot can hold more than on-hand.
      // The manager write-off is the reconciliation act, so it zeroes the
      // lot and ledgers only the actual on-hand delta, with the
      // discrepancy stated in the ledger note and audit. On-hand never
      // goes negative and no shrinkage is invented beyond the ledger.
      const breakdown = await getStockBreakdown(client, restaurantId, itemId);
      const lotUsable = (lot.status === 'active'
        && (!lot.expires_at || new Date(lot.expires_at).getTime() > Date.now()))
        ? quantity : 0;
      const usableAfter = round3(Math.max(0, Math.min(
        Math.max(0, onHand - Math.min(quantity, Math.max(0, onHand))),
        breakdown.untrackedQuantity + Math.max(0, breakdown.usableLotQuantity - lotUsable)
      )));
      if (usableAfter < breakdown.reservedQuantity) {
        throw new AppError(
          'Writing off this lot would take stock reserved for open orders',
          409, 'stock_reserved',
          { usableQuantityAfter: usableAfter, reservedQuantity: breakdown.reservedQuantity }
        );
      }
      const ledgerQuantity = round3(Math.min(quantity, Math.max(0, onHand)));
      const discrepancyQuantity = round3(quantity - ledgerQuantity);
      const after = round3(onHand - ledgerQuantity);
      const { rows: [updatedLot] } = await client.query(
        `UPDATE restaurant_inventory_lots
            SET quantity = 0, status = 'written_off',
                written_off_at = NOW(), written_off_by = $2, updated_at = NOW()
          WHERE id = $1 RETURNING *`,
        [lotId, req.user.id]
      );
      const { rows: [updatedItem] } = await client.query(
        `UPDATE restaurant_inventory_items SET quantity = $1, updated_at = NOW()
          WHERE id = $2 RETURNING *`,
        [after, itemId]
      );
      const ledgerNote = discrepancyQuantity > 0
        ? [note, `Lot quantity ${quantity} exceeded on-hand ${onHand}; discrepancy ${discrepancyQuantity} reconciled by manager write-off.`]
          .filter(Boolean).join(' ')
        : note;
      await client.query(
        `INSERT INTO restaurant_inventory_adjustments
           (restaurant_id, location_id, item_id, item_name, adjustment_type, quantity_delta,
            quantity_after, note, reason, adjusted_by, client_operation_id, payload_hash, source_type, source_id)
         VALUES ($1,$12,$2,$3,'write_off',$4,$5,$6,$7,$8,$9,$10,'lot',$11)`,
        [restaurantId, itemId, item.name, -ledgerQuantity, after,
          ledgerNote,
          reason || 'lot_write_off',
          req.user.id, clientOperationId, hash, lotId, item.location_id]
      );
      const availability = await syncMappedMenuAvailability(client, restaurantId, {
        inventoryItemId: itemId, locationId: item.location_id, apply: true, createdBy: req.user.id,
      });
      await logInventoryAudit(client, auditEntry(restaurant, 'lot_written_off', 'item', itemId, req, {
        lotId: Number(lot.id),
        lotNumber: lot.lot_number,
        quantity,
        ledgerQuantity,
        discrepancyQuantity,
        expiresAt: lot.expires_at,
        wasExpired: Boolean(lot.expires_at && new Date(lot.expires_at).getTime() <= Date.now()),
        reason,
      }, clientOperationId));
      return { lot: updatedLot, item: updatedItem, availability, replayed: false };
    });
    res.json(result);
  } catch (err) { next(err); }
};

exports.createItem = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, MANAGE_INVENTORY);

    const name = normalizeString(req.body.name, 160);
    if (!name) throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Name is required' });
    const has = (key) => Object.prototype.hasOwnProperty.call(req.body, key);
    // Reactivation preserves the recorded item unless a field was
    // explicitly supplied: an omitted field (or an empty input) is not
    // an instruction to wipe category, thresholds, sku, supplier, area,
    // or unit cost back to create-time defaults.
    // An empty string is an empty input, not a clear instruction: it
    // preserves like an omitted field. Only an explicit null (the
    // client's touched-then-emptied supplier/area) clears a recorded
    // sku, supplier, or storage area on reactivation.
    const isEmptyString = (value) => typeof value === 'string' && value.trim() === '';
    const suppliedValue = (key) => has(key) && !isEmptyString(req.body[key]);
    const supplied = {
      category: CATEGORIES.includes(req.body.category),
      reorderPoint: (has('reorderPoint') && req.body.reorderPoint !== null && req.body.reorderPoint !== '')
        || (has('lowStockThreshold') && req.body.lowStockThreshold !== null && req.body.lowStockThreshold !== ''),
      criticalLevel: has('criticalLevel') && req.body.criticalLevel !== null && req.body.criticalLevel !== '',
      parLevel: has('parLevel') && req.body.parLevel !== null && req.body.parLevel !== '',
      sku: suppliedValue('sku'),
      supplier: suppliedValue('supplierId') || suppliedValue('supplierName'),
      storageArea: suppliedValue('storageAreaId'),
      unitCost: has('unitCost') && req.body.unitCost !== null && req.body.unitCost !== '',
    };
    const category = supplied.category ? req.body.category : 'general';
    const quantity = parseQty(req.body.quantity) ?? 0;
    // reorderPoint ''/null falls through to lowStockThreshold instead
    // of shadowing it with an empty input parsed as zero.
    const reorderInput = [req.body.reorderPoint, req.body.lowStockThreshold]
      .find((value) => value !== undefined && value !== null && value !== '');
    const reorderPoint = parseQty(reorderInput, 'reorderPoint') ?? 0;
    const criticalLevel = parseQty(req.body.criticalLevel, 'criticalLevel') ?? 0;
    const parLevel = parseQty(req.body.parLevel, 'parLevel') ?? 0;
    const rawUnitCost = req.body.unitCost;
    const emptyMoney = rawUnitCost === undefined || rawUnitCost === null
      || rawUnitCost === '' || Number(rawUnitCost) === 0;
    let unitCostCurrencyCode;
    try {
      unitCostCurrencyCode = parseCurrencyCode(
        req.body.unitCostCurrencyCode ?? req.body.currencyCode, 'unitCostCurrencyCode'
      );
    } catch (err) {
      // Legacy invalid currency must not trap an empty-money save: the
      // invalid code is dropped, never stored or assumed.
      if (!emptyMoney) throw err;
      unitCostCurrencyCode = null;
    }
    const unitCost = parseMoneyMajor(req.body.unitCost, unitCostCurrencyCode, 'unitCost') ?? 0;
    if ([quantity, reorderPoint, criticalLevel, parLevel, unitCost].some((value) => value < 0)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        quantity: quantity < 0 ? 'Quantity cannot be negative' : undefined,
        reorderPoint: reorderPoint < 0 ? 'Threshold cannot be negative' : undefined,
        criticalLevel: criticalLevel < 0 ? 'Threshold cannot be negative' : undefined,
        parLevel: parLevel < 0 ? 'Par cannot be negative' : undefined,
        unitCost: unitCost < 0 ? 'Cost cannot be negative' : undefined,
      });
    }
    const supplierId = parsePositiveInt(isEmptyString(req.body.supplierId) ? null : req.body.supplierId);
    const storageAreaId = parsePositiveInt(isEmptyString(req.body.storageAreaId) ? null : req.body.storageAreaId);
    const lotNumber = normalizeString(req.body.lotNumber, 120);
    const lotExpiresAt = parseLotExpiry(req.body.expiresAt ?? req.body.expiryDate, 'expiresAt', restaurant.timezone);
    // Stable operation ids for the whole AddItem act: the item, the supplier
    // created for it, and its opening stock each replay instead of
    // duplicating when a response is lost and the operator retries.
    const clientOperationId = parseOperationId(req.body.clientOperationId);
    const supplierClientOperationId = parseOperationId(req.body.supplierClientOperationId);
    const openingStockClientOperationId = parseOperationId(req.body.openingStockClientOperationId);
    const unit = normalizeString(req.body.unit, 24) || 'ea';
    const sku = normalizeString(req.body.sku, 60);
    const supplierName = normalizeString(req.body.supplierName, 160);
    const note = normalizeString(req.body.note, 1000);
    const requestedLocationId = parsePositiveInt(req.body.locationId || req.body.location_id);
    const hash = payloadHash({
      name: canonicalText(name, 160), category, unit: canonicalText(unit, 24),
      quantity: canonicalQuantity(quantity),
      reorderPoint: canonicalQuantity(reorderPoint),
      criticalLevel: canonicalQuantity(criticalLevel),
      parLevel: canonicalQuantity(parLevel),
      unitCost: canonicalQuantity(unitCost), unitCostCurrencyCode,
      sku: canonicalText(sku, 60), supplierId,
      supplierName: canonicalText(supplierName, 160),
      supplierClientOperationId, storageAreaId,
      locationId: requestedLocationId,
      lotNumber: canonicalText(lotNumber, 120), lotExpiresAt,
      note: canonicalText(note), openingStockClientOperationId,
      reactivate: req.body.reactivate === true,
      supplied,
    });
    const openingHash = payloadHash({
      openingStock: true, quantity: canonicalQuantity(quantity),
      lotNumber: canonicalText(lotNumber, 120), lotExpiresAt,
      note: canonicalText(note),
    });
    const result = await withTransaction(pool, async (client) => {
      if (clientOperationId) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`inventory-item:${restaurantId}:${clientOperationId}`]);
        const { rows: [existing] } = await client.query(
          `SELECT * FROM restaurant_inventory_items
            WHERE restaurant_id = $1 AND client_operation_id = $2`,
          [restaurantId, clientOperationId]
        );
        if (existing) {
          await assertExistingItemLocationAccess(restaurant, req.user.id, existing.location_id, client);
          if (!existing.payload_hash || existing.payload_hash !== hash) {
            throw new AppError('Item retry payload does not match the recorded operation', 409, 'idempotency_conflict');
          }
          return { item: existing, replayed: true };
        }
      }
      // F-02 phase 1: stock belongs to a store (explicit request, else
      // the restaurant's primary location).
      const itemLocationId = await restaurantLocationService.resolveLocationId(client, {
        restaurantId,
        requestedLocationId,
      });
      await assertExistingItemLocationAccess(restaurant, req.user.id, itemLocationId, client);
      // Serialize creates for one item identity so the active/inactive
      // twin decision below cannot race a concurrent Add of the same
      // name/unit/store into reactivating a twin beside a live item.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `inventory-item-identity:${restaurantId}:${name.trim().toLowerCase()}:${unit.trim().toLowerCase()}:${itemLocationId ?? ''}`,
      ]);
      let supplierRecordName = null;
      if (supplierId || storageAreaId) {
        const { rows: [ownership] } = await client.query(
          `SELECT ($2::bigint IS NULL OR EXISTS(
                    SELECT 1 FROM restaurant_inventory_suppliers
                     WHERE id = $2 AND restaurant_id = $1 AND is_active = TRUE AND status = 'active'
                  )) AS supplier_ok,
                  ($3::bigint IS NULL OR EXISTS(
                    SELECT 1 FROM restaurant_inventory_storage_areas WHERE id = $3 AND restaurant_id = $1 AND is_active = TRUE
                  )) AS area_ok,
                  (SELECT name FROM restaurant_inventory_suppliers
                    WHERE id = $2 AND restaurant_id = $1) AS supplier_name`,
          [restaurantId, supplierId, storageAreaId]
        );
        if (!ownership.supplier_ok || !ownership.area_ok) {
          throw new AppError('Inventory reference not found', 404, 'inventory_reference_not_found');
        }
        supplierRecordName = ownership.supplier_name || null;
      }
      const effectiveSupplierName = supplierRecordName || supplierName;
      const { rows: identityMatches } = await client.query(
        `SELECT * FROM restaurant_inventory_items
          WHERE restaurant_id = $1 AND LOWER(TRIM(name)) = LOWER(TRIM($2))
            AND LOWER(TRIM(unit)) = LOWER(TRIM($3))
            AND location_id IS NOT DISTINCT FROM $4
          ORDER BY (is_active = TRUE AND deleted_at IS NULL) DESC,
                   deleted_at NULLS FIRST, id
          FOR UPDATE`,
        [restaurantId, name, unit, itemLocationId]
      );
      // A live item with this identity makes any deleted/inactive twin
      // irrelevant: Add proceeds as a plain create (the same as adding
      // beside a live item with no twin) and never prompts for, 409s on,
      // or reactivates the twin into a duplicate.
      const activeMatch = identityMatches.find(
        (row) => row.is_active === true && !row.deleted_at
      ) || null;
      const inactiveMatch = activeMatch ? null : (identityMatches[0] || null);
      const deletedMatch = inactiveMatch?.deleted_at ? inactiveMatch : null;
      if (deletedMatch && req.body.reactivate !== true) {
        throw new AppError(
          'A deleted item with this name exists; confirm creating a new item without its history',
          409, 'item_deleted_name_exists', { itemId: deletedMatch.id }
        );
      }
      if (inactiveMatch && !deletedMatch && req.body.reactivate !== true) {
        throw new AppError(
          'An inactive item with this name exists; confirm reactivation to reuse it',
          409, 'item_reactivation_required', { itemId: inactiveMatch.id }
        );
      }
      if (inactiveMatch && !deletedMatch && quantity > 0) {
        throw new AppError(
          'Reactivating an item restores its existing stock; opening quantity must be empty',
          409, 'item_reactivation_quantity', { itemId: inactiveMatch.id }
        );
      }
      let created;
      let reactivated = false;
      const createdAfterDeleted = Boolean(deletedMatch);
      if (inactiveMatch && !deletedMatch) {
        reactivated = true;
        // Preserve every recorded field the operator did not explicitly
        // supply; only supplied fields overwrite the revived item.
        const preserved = {
          category: supplied.category ? category : (inactiveMatch.category || 'general'),
          lowStockThreshold: supplied.reorderPoint
            ? reorderPoint : (Number(inactiveMatch.low_stock_threshold) || 0),
          reorderPoint: supplied.reorderPoint
            ? reorderPoint : (Number(inactiveMatch.reorder_point) || 0),
          criticalLevel: supplied.criticalLevel
            ? criticalLevel : (Number(inactiveMatch.critical_level) || 0),
          parLevel: supplied.parLevel
            ? parLevel : (Number(inactiveMatch.par_level) || 0),
          sku: supplied.sku ? sku : inactiveMatch.sku,
          supplierName: supplied.supplier ? effectiveSupplierName : inactiveMatch.supplier_name,
          supplierId: supplied.supplier ? supplierId : inactiveMatch.supplier_id,
          storageAreaId: supplied.storageArea ? storageAreaId : inactiveMatch.storage_area_id,
          unitCost: supplied.unitCost ? unitCost : (Number(inactiveMatch.unit_cost) || 0),
          // A currency supplied without a cost never reinterprets the
          // preserved cost; cost and currency move together or not at all.
          unitCostCurrencyCode: supplied.unitCost
            ? unitCostCurrencyCode : inactiveMatch.unit_cost_currency_code,
        };
        const { rows: [revived] } = await client.query(
          `UPDATE restaurant_inventory_items
              SET name = $2, category = $3, unit = $4, quantity = $5,
                  low_stock_threshold = $6, reorder_point = $7,
                  critical_level = $8, par_level = $9, sku = $10,
                  supplier_name = $11, supplier_id = $12,
                  storage_area_id = $13, unit_cost = $14,
                  unit_cost_currency_code = $15,
                  client_operation_id = $16, payload_hash = $17,
                  is_active = TRUE, updated_at = NOW()
            WHERE id = $1 RETURNING *`,
          [inactiveMatch.id, name, preserved.category, unit,
            Number(inactiveMatch.quantity) || 0,
            preserved.lowStockThreshold, preserved.reorderPoint,
            preserved.criticalLevel, preserved.parLevel, preserved.sku,
            preserved.supplierName, preserved.supplierId,
            preserved.storageAreaId, preserved.unitCost,
            preserved.unitCostCurrencyCode,
            clientOperationId, clientOperationId ? hash : null]
        );
        created = revived;
      } else {
      const { rows: [inserted] } = await client.query(
        `INSERT INTO restaurant_inventory_items
           (restaurant_id, name, category, unit, quantity, low_stock_threshold,
            reorder_point, critical_level, par_level, sku, supplier_name,
            supplier_id, storage_area_id, unit_cost, created_by, location_id,
            unit_cost_currency_code, client_operation_id, payload_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
         RETURNING *`,
        [
          restaurantId, name, category,
          unit,
          quantity,
          reorderPoint,
          criticalLevel,
          parLevel,
          sku,
          effectiveSupplierName,
          supplierId,
          storageAreaId,
          unitCost,
          req.user.id,
          itemLocationId,
          unitCostCurrencyCode,
          clientOperationId,
          clientOperationId ? hash : null,
        ]
      );
      created = inserted;
      }
      if (quantity > 0) {
        // Opening stock arrives as a tracked lot so lots and on-hand agree
        // from the first write. Expiry stays null unless the operator
        // supplied one; nothing is invented.
        await createLot(client, {
          restaurantId,
          inventoryItemId: created.id,
          locationId: itemLocationId,
          lotNumber,
          quantity,
          expiresAt: lotExpiresAt,
          receivedBy: req.user.id,
        });
        await client.query(
          `INSERT INTO restaurant_inventory_adjustments
             (restaurant_id, location_id, item_id, item_name, adjustment_type, quantity_delta,
              quantity_after, note, adjusted_by, source_type, client_operation_id, payload_hash)
           VALUES ($1,$7,$2,$3,'receive',$4,$4,$5,$6,'opening_stock',$8,$9)`,
          [restaurantId, created.id, created.name, quantity,
            note, req.user.id, itemLocationId,
            openingStockClientOperationId || clientOperationId,
            (openingStockClientOperationId || clientOperationId) ? openingHash : null]
        );
      }
      // A revived item rejoins mapped-menu availability immediately:
      // its restored stock (or lack of it) decides the menu state now,
      // not at the next unrelated stock write.
      const availability = reactivated
        ? await syncMappedMenuAvailability(client, restaurantId, {
          inventoryItemId: created.id, locationId: itemLocationId,
          apply: true, createdBy: req.user.id,
        })
        : { changes: [], applied: false };
      await logInventoryAudit(client, auditEntry(restaurant, 'item_created', 'item', created.id, req, {
        name: created.name,
        category: created.category,
        quantity: created.quantity,
        unit: created.unit,
        supplierId: created.supplier_id,
        reactivated,
        createdAfterDeleted,
        supplierClientOperationId,
        openingStockClientOperationId,
      }, clientOperationId));
      return { item: created, replayed: false, reactivated, createdAfterDeleted, availability };
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (err) {
    next(err);
  }
};

exports.updateItem = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const itemId = parsePositiveInt(req.params.itemId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, MANAGE_INVENTORY);

    const sets = [];
    const vals = [];
    let i = 1;
    if (req.body.name !== undefined) {
      const name = normalizeString(req.body.name, 160);
      if (!name) throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Name is required' });
      sets.push(`name = $${i++}`); vals.push(name);
    }
    if (req.body.category !== undefined && CATEGORIES.includes(req.body.category)) { sets.push(`category = $${i++}`); vals.push(req.body.category); }
    if (req.body.unit !== undefined) { sets.push(`unit = $${i++}`); vals.push(normalizeString(req.body.unit, 24) || 'ea'); }
    if (req.body.lowStockThreshold !== undefined) {
      const threshold = parseQty(req.body.lowStockThreshold, 'lowStockThreshold') ?? 0;
      if (threshold < 0) {
        throw new AppError('Validation failed', 400, 'validation_failed', { lowStockThreshold: 'Threshold cannot be negative' });
      }
      sets.push(`low_stock_threshold = $${i++}`); vals.push(threshold);
      if (req.body.reorderPoint === undefined) {
        sets.push(`reorder_point = $${i++}`); vals.push(threshold);
      }
    }
    if (req.body.reorderPoint !== undefined) {
      const threshold = parseQty(req.body.reorderPoint, 'reorderPoint') ?? 0;
      if (threshold < 0) throw new AppError('Validation failed', 400, 'validation_failed', { reorderPoint: 'Threshold cannot be negative' });
      sets.push(`reorder_point = $${i++}`); vals.push(threshold);
      sets.push(`low_stock_threshold = $${i++}`); vals.push(threshold);
    }
    if (req.body.criticalLevel !== undefined) {
      const threshold = parseQty(req.body.criticalLevel, 'criticalLevel') ?? 0;
      if (threshold < 0) throw new AppError('Validation failed', 400, 'validation_failed', { criticalLevel: 'Threshold cannot be negative' });
      sets.push(`critical_level = $${i++}`); vals.push(threshold);
    }
    if (req.body.parLevel !== undefined) {
      const par = parseQty(req.body.parLevel, 'parLevel') ?? 0;
      if (par < 0) throw new AppError('Validation failed', 400, 'validation_failed', { parLevel: 'Par cannot be negative' });
      sets.push(`par_level = $${i++}`); vals.push(par);
    }
    let suppliedUnitCost;
    if (req.body.unitCost !== undefined) {
      // Precision is checked against the effective currency inside the
      // transaction, where the existing row is locked.
      suppliedUnitCost = req.body.unitCost === '' || req.body.unitCost === null
        ? 0 : req.body.unitCost;
      sets.push(`unit_cost = $${i++}`); vals.push(null); // placeholder, set in tx
    }
    const unitCostValIndex = suppliedUnitCost === undefined ? -1 : vals.length - 1;
    if (req.body.sku !== undefined) { sets.push(`sku = $${i++}`); vals.push(normalizeString(req.body.sku, 60)); }
    if (req.body.supplierName !== undefined) { sets.push(`supplier_name = $${i++}`); vals.push(normalizeString(req.body.supplierName, 160)); }
    if (req.body.supplierId !== undefined) {
      const supplierId = parsePositiveInt(req.body.supplierId);
      if (supplierId) {
        const { rows: [supplier] } = await pool.query(
          `SELECT id FROM restaurant_inventory_suppliers
            WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND status = 'active'`,
          [supplierId, restaurantId]
        );
        if (!supplier) throw new AppError('Supplier not found', 404, 'supplier_not_found');
      }
      sets.push(`supplier_id = $${i++}`); vals.push(supplierId);
    }
    if (req.body.storageAreaId !== undefined) {
      const storageAreaId = parsePositiveInt(req.body.storageAreaId);
      if (storageAreaId) {
        const { rows: [area] } = await pool.query(
          `SELECT id FROM restaurant_inventory_storage_areas WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE`,
          [storageAreaId, restaurantId]
        );
        if (!area) throw new AppError('Storage area not found', 404, 'storage_area_not_found');
      }
      sets.push(`storage_area_id = $${i++}`); vals.push(storageAreaId);
    }
    let suppliedCurrencyCode;
    if (req.body.unitCostCurrencyCode !== undefined || req.body.currencyCode !== undefined) {
      try {
        suppliedCurrencyCode = parseCurrencyCode(
          req.body.unitCostCurrencyCode ?? req.body.currencyCode, 'unitCostCurrencyCode'
        );
      } catch (err) {
        const emptyMoney = suppliedUnitCost !== undefined && Number(suppliedUnitCost) === 0;
        if (!emptyMoney) throw err;
        suppliedCurrencyCode = null;
      }
      sets.push(`unit_cost_currency_code = $${i++}`);
      vals.push(suppliedCurrencyCode);
    }
    if (req.body.isActive !== undefined) {
      sets.push(`is_active = $${i++}`); vals.push(req.body.isActive !== false);
      // A soft-deleted item is never resurrected by PATCH; the deleted row
      // check below refuses the whole edit.
    }
    // NOTE: quantity is intentionally NOT editable here — it only changes via
    // /adjust so every change is ledgered. This keeps stock auditable.
    if (!sets.length) throw new AppError('No updatable fields provided', 400, 'validation_failed', { body: 'No updatable fields provided' });
    sets.push('updated_at = NOW()');

    const result = await withTransaction(pool, async (client) => {
      const { rows: [existing] } = await client.query(
        `SELECT id, location_id, deleted_at, is_active, unit_cost, unit_cost_currency_code FROM restaurant_inventory_items WHERE id = $1 AND restaurant_id = $2 FOR UPDATE`,
        [itemId, restaurantId]
      );
      if (!existing || existing.deleted_at) throw new AppError('Item not found', 404, 'inventory_item_not_found');
      await assertExistingItemLocationAccess(restaurant, req.user.id, existing.location_id, client);
      if (suppliedUnitCost !== undefined || suppliedCurrencyCode !== undefined) {
        const effectiveCurrency = suppliedCurrencyCode !== undefined
          ? suppliedCurrencyCode : existing.unit_cost_currency_code;
        const effectiveCost = suppliedUnitCost !== undefined
          ? parseMoneyMajor(suppliedUnitCost, effectiveCurrency, 'unitCost') ?? 0
          : Number(existing.unit_cost) || 0;
        if (effectiveCost > 0 && !isValidCurrencyCode(effectiveCurrency)) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            unitCostCurrencyCode: 'Currency is required with a cost',
          });
        }
        if (effectiveCost === 0 && effectiveCurrency && !isValidCurrencyCode(effectiveCurrency)
          && suppliedCurrencyCode === undefined) {
          sets.push(`unit_cost_currency_code = $${i++}`);
          vals.push(null);
        }
        if (suppliedUnitCost === undefined && effectiveCurrency) {
          parseMoneyMajor(String(effectiveCost), effectiveCurrency, 'unitCost');
        }
        if (unitCostValIndex >= 0) vals[unitCostValIndex] = effectiveCost;
      }
      if (req.body.isActive === false) {
        await assertItemDeletable(client, restaurantId, itemId);
      }
      const reactivated = existing.is_active === false
        && req.body.isActive !== undefined && req.body.isActive !== false;
      if (reactivated && req.body.reactivate !== true) {
        throw new AppError(
          'Confirm reactivation to reactivate this item',
          409, 'item_reactivation_required', { itemId }
        );
      }
      const { rows: [item] } = await client.query(
        `UPDATE restaurant_inventory_items SET ${sets.join(', ')}
          WHERE id = $${i++} AND restaurant_id = $${i}
          RETURNING *`,
        [...vals, itemId, restaurantId]
      );
      if (!item) throw new AppError('Item not found', 404, 'inventory_item_not_found');
      const affectsAvailability = req.body.lowStockThreshold !== undefined
        || req.body.reorderPoint !== undefined
        || req.body.criticalLevel !== undefined
        || req.body.isActive !== undefined;
      const availability = affectsAvailability
        ? await syncMappedMenuAvailability(client, restaurantId, {
          inventoryItemId: itemId, locationId: item.location_id, apply: true, createdBy: req.user.id,
        })
        : { changes: [], applied: false };
      await logInventoryAudit(client, auditEntry(restaurant, 'item_updated', 'item', item.id, req, {
        changedFields: sets.filter((set) => !set.startsWith('updated_at')).map((set) => set.split(' = ')[0]),
      }));
      return { item, availability, reactivated };
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
};

// Fail closed: an item with live reservations or open purchase requests
// cannot be deleted or deactivated out from under those commitments.
async function assertItemDeletable(client, restaurantId, itemId) {
  const { rows: [blockers] } = await client.query(
    `SELECT
       (SELECT COUNT(*)::int FROM restaurant_inventory_order_reservations
         WHERE restaurant_id = $1 AND inventory_item_id = $2 AND status = 'reserved'
           AND (expires_at IS NULL OR expires_at > NOW())) AS active_reservations,
       (SELECT COUNT(*)::int FROM restaurant_inventory_purchase_requests pr
         JOIN restaurant_inventory_items i ON i.id = $2 AND i.restaurant_id = $1
         WHERE pr.restaurant_id = $1
           AND pr.status = ANY($3::varchar[])
           AND (pr.inventory_item_id = $2
                OR (pr.inventory_item_id IS NULL
                    AND LOWER(TRIM(pr.item_name)) = LOWER(TRIM(i.name))
                    AND pr.location_id IS NOT DISTINCT FROM i.location_id))) AS open_requests`,
    [restaurantId, itemId, OPEN_PURCHASE_STATUSES]
  );
  if (blockers.active_reservations > 0 || blockers.open_requests > 0) {
    throw new AppError(
      'This item has active reservations or open purchase requests and cannot be deleted yet',
      409,
      'inventory_item_in_use',
      {
        activeReservations: blockers.active_reservations,
        openPurchaseRequests: blockers.open_requests,
      }
    );
  }
}

exports.deleteItem = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const itemId = parsePositiveInt(req.params.itemId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, MANAGE_INVENTORY);
    const availability = await withTransaction(pool, async (client) => {
      const { rows: [existing] } = await client.query(
        `SELECT id, location_id FROM restaurant_inventory_items WHERE id = $1 AND restaurant_id = $2 FOR UPDATE`,
        [itemId, restaurantId]
      );
      if (!existing) throw new AppError('Item not found', 404, 'inventory_item_not_found');
      await assertExistingItemLocationAccess(restaurant, req.user.id, existing.location_id, client);
      await assertItemDeletable(client, restaurantId, itemId);
      // Soft delete only: receipt, lot, and ledger history keep pointing at
      // a real row. The item leaves every list and availability computation.
      const { rows: [item] } = await client.query(
        `UPDATE restaurant_inventory_items
            SET is_active = FALSE, deleted_at = NOW(), deleted_by = $3, updated_at = NOW()
          WHERE id = $1 AND restaurant_id = $2 AND deleted_at IS NULL
          RETURNING id, name, category`,
        [itemId, restaurantId, req.user.id]
      );
      if (!item) throw new AppError('Item not found', 404, 'inventory_item_not_found');
      const syncResult = await syncMappedMenuAvailability(client, restaurantId, {
        locationId: existing.location_id, apply: true, createdBy: req.user.id,
      });
      await logInventoryAudit(client, auditEntry(restaurant, 'item_deleted', 'item', item.id, req, {
        locationId: existing.location_id,
        name: item.name,
        category: item.category,
      }));
      return syncResult;
    });
    res.json({ ok: true, availability });
  } catch (err) {
    next(err);
  }
};

// ── Adjustments (the only way stock quantity changes) ───────────────────────
// type 'count' sets the on-hand to an absolute value (delta computed from
// current). All other types apply a signed delta (receive +, waste/usage -).
exports.adjustItem = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const itemId = parsePositiveInt(req.params.itemId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, UPDATE_INVENTORY);

    const type = ADJ_TYPES.includes(req.body.type) ? req.body.type : null;
    if (!type) throw new AppError('Validation failed', 400, 'validation_failed', { type: 'Unsupported adjustment type' });
    const clientOperationId = parseOperationId(req.body.clientOperationId);
    const lotNumber = normalizeString(req.body.lotNumber, 120);
    const lotExpiresAt = parseLotExpiry(req.body.expiresAt ?? req.body.expiryDate, 'expiresAt', restaurant.timezone);
    const note = normalizeString(req.body.note, 1000);
    const reason = normalizeString(req.body.reason, 120);
    const hash = payloadHash({
      itemId, type,
      quantity: canonicalQuantity(req.body.quantity),
      delta: canonicalQuantity(req.body.delta),
      lotNumber: canonicalText(lotNumber, 120),
      lotExpiresAt,
      note: canonicalText(note),
      reason: canonicalText(reason, 120),
    });

    const result = await withTransaction(pool, async (client) => {
      if (clientOperationId) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`inventory-adjustment:${restaurantId}:${clientOperationId}`]);
        const { rows: [existing] } = await client.query(
          `SELECT a.item_id, a.payload_hash AS adjustment_payload_hash, i.*
             FROM restaurant_inventory_adjustments a
             JOIN restaurant_inventory_items i
               ON i.id = a.item_id
              AND i.restaurant_id = a.restaurant_id
            WHERE a.restaurant_id = $1 AND a.client_operation_id = $2`,
          [restaurantId, clientOperationId]
        );
        if (existing) {
          await assertExistingItemLocationAccess(restaurant, req.user.id, existing.location_id, client);
          if (Number(existing.item_id) !== itemId
            || (!existing.adjustment_payload_hash || existing.adjustment_payload_hash !== hash)) {
            throw new AppError('Adjustment retry payload does not match the recorded operation', 409, 'idempotency_conflict');
          }
          return { item: existing, availability: { changes: [], applied: false }, replayed: true };
        }
      }
      const { rows: [item] } = await client.query(
        `SELECT i.*,
                COALESCE(lots.lot_quantity, 0) AS lot_quantity,
                COALESCE(lots.usable_lot_quantity, 0) AS usable_lot_quantity,
                COALESCE(lots.expired_quantity, 0) AS expired_quantity,
                COALESCE(lots.quarantined_quantity, 0) AS quarantined_quantity,
                COALESCE(reserved.quantity, 0) AS reserved_quantity
           FROM restaurant_inventory_items i
           LEFT JOIN ${lotTotalsSubquery('$1')} lots ON lots.inventory_item_id = i.id
           LEFT JOIN (
             SELECT inventory_item_id, SUM(quantity) AS quantity
               FROM restaurant_inventory_order_reservations
              WHERE restaurant_id = $1 AND status = 'reserved'
                AND (expires_at IS NULL OR expires_at > NOW())
              GROUP BY inventory_item_id
           ) reserved ON reserved.inventory_item_id = i.id
          WHERE i.id = $2 AND i.restaurant_id = $1
          FOR UPDATE OF i`,
        [restaurantId, itemId]
      );
      if (!item || item.deleted_at || item.is_active === false) {
        throw new AppError('Item not found', 404, 'inventory_item_not_found');
      }
      await assertExistingItemLocationAccess(restaurant, req.user.id, item.location_id, client);

      const current = Number(item.quantity);
      const usable = usableFromParts({
        quantity: current,
        lotQuantity: item.lot_quantity,
        usableLotQuantity: item.usable_lot_quantity,
      });
      const reserved = Number(item.reserved_quantity) || 0;
      const heldBack = round3((Number(item.expired_quantity) || 0)
        + (Number(item.quarantined_quantity) || 0));
      let delta;
      let after;
      if (type === 'count') {
        const counted = parseQty(req.body.quantity, 'quantity');
        if (counted === null) throw new AppError('Validation failed', 400, 'validation_failed', { quantity: 'Counted quantity is required' });
        if (counted < 0) {
          throw new AppError('Validation failed', 400, 'validation_failed', { quantity: 'Counted quantity cannot be negative' });
        }
        after = counted;
        delta = round3(after - current);
        if (after < reserved) {
          throw new AppError(
            'Counted quantity is below stock reserved for open orders',
            409, 'count_below_reserved',
            { countedQuantity: after, reservedQuantity: reserved }
          );
        }
        if (after < heldBack) {
          throw new AppError(
            'Counted quantity is below expired or quarantined stock. Write that stock off first so the shrinkage is recorded.',
            409, 'count_below_quarantined',
            { countedQuantity: after, expiredOrQuarantinedQuantity: heldBack }
          );
        }
      } else {
        const d = parseQty(req.body.delta, 'delta');
        if (d === null) throw new AppError('Validation failed', 400, 'validation_failed', { delta: 'Delta is required' });
        if (d === 0 || (type !== 'correction' && d < 0)) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            delta: type === 'correction' ? 'Correction delta cannot be zero' : 'Delta must be greater than zero',
          });
        }
        // Receive adds; waste/usage subtract; only correction may be signed.
        delta = (type === 'waste' || type === 'usage') ? -d : d;
        after = round3(current + delta);
      }

      if (delta < 0) {
        const removal = round3(-delta);
        // No silent clamp: removing more than usable stock (expired and
        // quarantined lots do not count) is refused, never trimmed.
        if (removal > usable) {
          throw new AppError(
            'Not enough usable stock for this adjustment. Expired or quarantined stock must be written off separately.',
            409, 'insufficient_usable_stock',
            { requestedQuantity: removal, usableQuantity: usable, expiredOrQuarantinedQuantity: heldBack }
          );
        }
        if (round3(usable - removal) < reserved) {
          throw new AppError(
            'This adjustment would take stock reserved for open orders',
            409, 'stock_reserved',
            { usableQuantity: usable, reservedQuantity: reserved }
          );
        }
        if (Number(item.lot_quantity) > 0) {
          // FEFO across usable lots; any remainder comes from the
          // untracked bucket, which has no expiry and sorts last. The
          // lot-backed share is stated so lots pinned to another store
          // fail closed instead of drifting from the totals.
          await consumeUsableLots(client, {
            restaurantId, inventoryItemId: itemId, quantity: removal,
            locationId: item.location_id,
            expectedLotQuantity: Math.min(removal, Number(item.usable_lot_quantity) || 0),
          });
        }
      }

      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_inventory_items
            SET quantity = $1,
                last_counted_at = CASE WHEN $3 = 'count' THEN NOW() ELSE last_counted_at END,
                updated_at = NOW()
          WHERE id = $2 RETURNING *`,
        [after, itemId, type]
      );
      if (delta > 0) {
        // Stock arriving by receive, count-up, or positive correction is a
        // tracked lot from this write on. Expiry is whatever the operator
        // supplied, or null; it is never invented.
        await createLot(client, {
          restaurantId,
          inventoryItemId: itemId,
          locationId: item.location_id,
          lotNumber,
          quantity: delta,
          expiresAt: lotExpiresAt,
          receivedBy: req.user.id,
        });
      }
      await client.query(
        `INSERT INTO restaurant_inventory_adjustments
           (restaurant_id, location_id, item_id, item_name, adjustment_type, quantity_delta,
            quantity_after, note, reason, adjusted_by, client_operation_id, payload_hash)
         VALUES ($1,$12,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [restaurantId, itemId, item.name, type, delta, after,
          note, reason, req.user.id, clientOperationId, hash, item.location_id]
      );
      const availability = await syncMappedMenuAvailability(client, restaurantId, {
        inventoryItemId: itemId,
        locationId: updated.location_id,
        apply: true,
        createdBy: req.user.id,
      });
      await logInventoryAudit(client, auditEntry(restaurant, 'stock_adjusted', 'item', itemId, req, {
        itemName: item.name,
        adjustmentType: type,
        quantityBefore: current,
        quantityDelta: delta,
        quantityAfter: after,
        usableQuantityBefore: usable,
        reservedQuantity: reserved,
        expiredOrQuarantinedQuantity: heldBack,
        lotNumber,
        lotExpiresAt,
        reason,
        note,
      }, clientOperationId));
      return { item: updated, availability, replayed: false };
    });
    res.json({
      item: {
        ...result.item,
        is_low: Number(result.item.quantity) <= Number(result.item.low_stock_threshold) && Number(result.item.low_stock_threshold) > 0,
      },
      availability: result.availability,
      replayed: result.replayed,
    });
  } catch (err) {
    next(err);
  }
};

exports.listAdjustments = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const itemId = parsePositiveInt(req.query.itemId);

    const params = [restaurantId];
    let where = 'a.restaurant_id = $1';
    if (itemId) { params.push(itemId); where += ` AND a.item_id = $${params.length}`; }
    const scope = locationScopeClause(restaurant.locationScope, 'a', params.length + 1);
    where += scope.sql;
    params.push(...scope.values);
    params.push(limit, offset);

    const { rows } = await pool.query(
      `SELECT a.*, COALESCE(i.unit, 'unit') AS unit,
              COALESCE(i.category, 'general') AS category,
              NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), '') AS adjusted_by_name
         FROM restaurant_inventory_adjustments a
         LEFT JOIN restaurant_inventory_items i ON i.id = a.item_id AND i.restaurant_id = a.restaurant_id
         LEFT JOIN users u ON u.id = a.adjusted_by
        WHERE ${where}
        ORDER BY a.created_at DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    res.json({ adjustments: rows, limit, offset });
  } catch (err) {
    next(err);
  }
};

// ── Purchase requests ────────────────────────────────────────────────────────
exports.listPurchaseRequests = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const statusFilter = ['pending', 'approved', 'ordered', 'partially_received', 'received', 'rejected', 'cancelled']
      .includes(req.query.status) ? req.query.status : null;
    const scope = locationScopeClause(restaurant.locationScope, 'r', 2);
    const statusSql = statusFilter ? ` AND r.status = $${2 + scope.values.length}` : '';
    const statusValues = statusFilter ? [statusFilter] : [];

    const [{ rows }, { rows: countRows }] = await Promise.all([
      pool.query(
        `SELECT r.*, NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), '') AS requested_by_name
           FROM restaurant_inventory_purchase_requests r
           LEFT JOIN users u ON u.id = r.requested_by
          WHERE r.restaurant_id = $1${scope.sql}${statusSql}
          ORDER BY r.created_at DESC
          LIMIT $${2 + scope.values.length + statusValues.length} OFFSET $${3 + scope.values.length + statusValues.length}`,
        [restaurantId, ...scope.values, ...statusValues, limit, offset]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS total
           FROM restaurant_inventory_purchase_requests r
          WHERE r.restaurant_id = $1${scope.sql}${statusSql}`,
        [restaurantId, ...scope.values, ...statusValues]
      ),
    ]);
    res.json({ requests: rows, total: countRows[0]?.total || 0, limit, offset });
  } catch (err) {
    next(err);
  }
};

exports.createPurchaseRequest = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, UPDATE_INVENTORY);

    const itemName = normalizeString(req.body.itemName, 160);
    if (!itemName) throw new AppError('Validation failed', 400, 'validation_failed', { itemName: 'Item name is required' });
    const requestedQuantity = parseQty(req.body.requestedQuantity, 'requestedQuantity');
    if (requestedQuantity === null || requestedQuantity <= 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', { requestedQuantity: 'Quantity must be greater than zero' });
    }

    // A request is born pending, full stop. Approved, ordered, received,
    // delivered, rejected, and cancelled are all reached through the
    // transition machine or a receipt, never at creation.
    if (req.body.status !== undefined && req.body.status !== 'pending') {
      throw new AppError('A purchase request is created pending; approval and receiving happen afterwards', 409, 'purchase_request_requires_approval');
    }
    const status = 'pending';
    const inventoryItemId = parsePositiveInt(req.body.inventoryItemId ?? req.body.inventory_item_id);
    const supplierId = parsePositiveInt(req.body.supplierId ?? req.body.supplier_id);
    const urgency = URGENCY_LEVELS.includes(req.body.urgency) ? req.body.urgency : 'medium';
    const estimatedCost = req.body.estimatedCost == null ? null : parseQty(req.body.estimatedCost, 'estimatedCost');
    const estimatedUnitCostCents = parseEstimatedUnitCostCents(req.body.estimatedUnitCostCents ?? req.body.estimated_unit_cost_cents);
    const estimatedCurrencyCode = parseCurrencyCode(req.body.estimatedCurrencyCode ?? req.body.estimated_currency_code);
    if (estimatedUnitCostCents != null && !estimatedCurrencyCode) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        estimatedCurrencyCode: 'Currency is required with an estimated unit cost',
      });
    }
    if (estimatedCost != null && estimatedCost < 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        estimatedCost: 'Estimated cost cannot be negative',
      });
    }
    const clientOperationId = parseOperationId(req.body.clientOperationId);
    const hash = payloadHash({
      itemName: canonicalText(itemName, 160),
      requestedQuantity: canonicalQuantity(requestedQuantity),
      unit: canonicalText(normalizeString(req.body.unit, 24), 24),
      supplierName: canonicalText(normalizeString(req.body.supplierName, 160), 160),
      supplierId, inventoryItemId,
      locationId: parsePositiveInt(req.body.locationId || req.body.location_id),
      etaWindow: canonicalText(normalizeString(req.body.etaWindow, 80), 80),
      note: canonicalText(normalizeString(req.body.note, 1000)),
      estimatedCost: canonicalQuantity(estimatedCost),
      estimatedUnitCostCents, estimatedCurrencyCode, urgency,
    });
    const result = await withTransaction(pool, async (client) => {
      if (clientOperationId) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`inventory-request:${restaurantId}:${clientOperationId}`]);
        const { rows: [existing] } = await client.query(
          `SELECT * FROM restaurant_inventory_purchase_requests WHERE restaurant_id = $1 AND client_operation_id = $2`,
          [restaurantId, clientOperationId]
        );
        if (existing) {
          await assertExistingItemLocationAccess(restaurant, req.user.id, existing.location_id, client);
          if (!existing.payload_hash || existing.payload_hash !== hash) {
            throw new AppError('Purchase request retry payload does not match the recorded operation', 409, 'idempotency_conflict');
          }
          return { request: existing, replayed: true };
        }
      }
      let linkedItem = null;
      if (inventoryItemId) {
        // Lock the item row: a concurrent soft delete then either waits
        // and sees this open request, or lands first and this create
        // finds the item gone instead of drafting against deleted stock.
        const { rows: [item] } = await client.query(
          `SELECT id, name, unit, location_id, supplier_id, supplier_name
             FROM restaurant_inventory_items
            WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND deleted_at IS NULL
            FOR UPDATE`,
          [inventoryItemId, restaurantId]
        );
        if (!item) throw new AppError('Inventory item not found', 404, 'inventory_item_not_found');
        linkedItem = item;
      }
      // The request unit is the item unit when an item is linked; a
      // different unit would make receiving quantities meaningless.
      const requestedUnit = normalizeString(req.body.unit, 24);
      if (linkedItem && requestedUnit && !sameUnit(requestedUnit, linkedItem.unit)) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          unit: `Unit must match the inventory item unit (${linkedItem.unit})`,
        });
      }
      const unit = linkedItem ? linkedItem.unit : (requestedUnit || 'units');
      let supplierName = normalizeString(req.body.supplierName, 160);
      if (supplierId) {
        const { rows: [supplier] } = await client.query(
          `SELECT id, name FROM restaurant_inventory_suppliers
            WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND status = 'active'`,
          [supplierId, restaurantId]
        );
        if (!supplier) throw new AppError('Supplier not found', 404, 'supplier_not_found');
        // Name and id are one fact: the recorded name is the supplier's.
        supplierName = supplier.name;
      }
      const requestLocationId = await restaurantLocationService.resolveLocationId(client, {
        restaurantId,
        requestedLocationId: parsePositiveInt(req.body.locationId || req.body.location_id)
          || linkedItem?.location_id || null,
      });
      if (!linkedItem) {
        // Name-only request: lock a same-name active item at this store so a
        // concurrent soft delete either waits and sees this open request or
        // lands first; the delete guard counts name-only requests too.
        await client.query(
          `SELECT id FROM restaurant_inventory_items
            WHERE restaurant_id = $1 AND is_active = TRUE AND deleted_at IS NULL
              AND LOWER(TRIM(name)) = LOWER(TRIM($2))
              AND location_id IS NOT DISTINCT FROM $3
            FOR UPDATE`,
          [restaurantId, itemName, requestLocationId]
        );
      }
      await assertExistingItemLocationAccess(restaurant, req.user.id, requestLocationId, client);
      if (linkedItem?.location_id != null && requestLocationId != null
        && Number(linkedItem.location_id) !== Number(requestLocationId)) {
        throw new AppError('Purchase request store does not match the inventory item', 400, 'location_mismatch');
      }
      const { rows: [request] } = await client.query(
        `INSERT INTO restaurant_inventory_purchase_requests
           (restaurant_id, location_id, item_name, requested_quantity, unit, supplier_name, status,
            eta_window, note, requested_by, estimated_cost, estimated_unit_cost_cents,
            estimated_currency_code, urgency, client_operation_id, payload_hash, inventory_item_id, supplier_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
         RETURNING *`,
        [restaurantId, requestLocationId, itemName, requestedQuantity, unit,
          supplierName, status, normalizeString(req.body.etaWindow, 80),
          normalizeString(req.body.note, 1000), req.user.id, estimatedCost, estimatedUnitCostCents,
          estimatedCurrencyCode, urgency, clientOperationId, hash, inventoryItemId, supplierId]
      );
      await logInventoryAudit(client, auditEntry(restaurant, 'purchase_request_created', 'purchase_request', request.id, req, {
        itemName: request.item_name,
        requestedQuantity: request.requested_quantity,
        unit: request.unit,
        status: request.status,
        urgency: request.urgency,
        estimatedUnitCostCents: request.estimated_unit_cost_cents,
        estimatedCurrencyCode: request.estimated_currency_code,
      }, clientOperationId));
      return { request, replayed: false };
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (err) {
    next(err);
  }
};

exports.updatePurchaseRequest = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const requestId = parsePositiveInt(req.params.requestId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, MANAGE_INVENTORY);

    // Parse every supplied field first; nothing is written until the
    // current row is locked and the transition and edit rules pass.
    const fields = {};
    if (req.body.itemName !== undefined) {
      const itemName = normalizeString(req.body.itemName, 160);
      if (!itemName) throw new AppError('Validation failed', 400, 'validation_failed', { itemName: 'Item name is required' });
      fields.item_name = itemName;
    }
    if (req.body.requestedQuantity !== undefined) {
      const requestedQuantity = parseQty(req.body.requestedQuantity, 'requestedQuantity');
      if (requestedQuantity === null || requestedQuantity <= 0) {
        throw new AppError('Validation failed', 400, 'validation_failed', { requestedQuantity: 'Quantity must be greater than zero' });
      }
      fields.requested_quantity = requestedQuantity;
    }
    if (req.body.unit !== undefined) fields.unit = normalizeString(req.body.unit, 24) || 'units';
    if (req.body.supplierName !== undefined) fields.supplier_name = normalizeString(req.body.supplierName, 160);
    if (req.body.supplierId !== undefined || req.body.supplier_id !== undefined) {
      fields.supplier_id = parsePositiveInt(req.body.supplierId ?? req.body.supplier_id);
    }
    if (req.body.inventoryItemId !== undefined || req.body.inventory_item_id !== undefined) {
      fields.inventory_item_id = parsePositiveInt(req.body.inventoryItemId ?? req.body.inventory_item_id);
    }
    if (req.body.etaWindow !== undefined) fields.eta_window = normalizeString(req.body.etaWindow, 80);
    if (req.body.note !== undefined) fields.note = normalizeString(req.body.note, 1000);
    if (req.body.estimatedCost !== undefined) {
      fields.estimated_cost = req.body.estimatedCost == null ? null : parseQty(req.body.estimatedCost, 'estimatedCost');
    }
    if (req.body.estimatedUnitCostCents !== undefined || req.body.estimated_unit_cost_cents !== undefined) {
      fields.estimated_unit_cost_cents = parseEstimatedUnitCostCents(
        req.body.estimatedUnitCostCents ?? req.body.estimated_unit_cost_cents
      );
    }
    if (req.body.estimatedCurrencyCode !== undefined || req.body.estimated_currency_code !== undefined) {
      fields.estimated_currency_code = parseCurrencyCode(
        req.body.estimatedCurrencyCode ?? req.body.estimated_currency_code
      );
    }
    if (req.body.urgency !== undefined) {
      if (!URGENCY_LEVELS.includes(req.body.urgency)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { urgency: 'Unsupported urgency' });
      }
      fields.urgency = req.body.urgency;
    }
    let targetStatus = null;
    if (req.body.status !== undefined) {
      if (!PURCHASE_STATUSES.includes(req.body.status)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Unsupported status' });
      }
      targetStatus = req.body.status;
    }
    if (!Object.keys(fields).length && !targetStatus) {
      throw new AppError('No updatable fields provided', 400, 'validation_failed', { body: 'No updatable fields provided' });
    }
    // Material fields are what approval approved. Changing one after
    // approval sends the request back to pending for a fresh approval;
    // changing one after partial receipt is refused outright.
    const MATERIAL_FIELDS = [
      'item_name', 'requested_quantity', 'unit', 'supplier_name', 'supplier_id',
      'inventory_item_id', 'estimated_cost', 'estimated_unit_cost_cents',
      'estimated_currency_code',
    ];

    const request = await withTransaction(pool, async (client) => {
      const { rows: [current] } = await client.query(
        `SELECT * FROM restaurant_inventory_purchase_requests
          WHERE id = $1 AND restaurant_id = $2 FOR UPDATE`,
        [requestId, restaurantId]
      );
      if (!current) throw new AppError('Purchase request not found', 404, 'purchase_request_not_found');
      await assertExistingItemLocationAccess(restaurant, req.user.id, current.location_id, client);
      const effectiveEstimateCents = 'estimated_unit_cost_cents' in fields
        ? fields.estimated_unit_cost_cents : current.estimated_unit_cost_cents;
      const effectiveEstimateCurrency = 'estimated_currency_code' in fields
        ? fields.estimated_currency_code : current.estimated_currency_code;
      if (effectiveEstimateCents != null && !isValidCurrencyCode(effectiveEstimateCurrency)) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          estimatedCurrencyCode: 'Currency is required with an estimated unit cost',
        });
      }
      const clearingLegacyCurrency = effectiveEstimateCents == null
        && effectiveEstimateCurrency && !isValidCurrencyCode(effectiveEstimateCurrency)
        && !('estimated_currency_code' in fields);
      if (clearingLegacyCurrency) fields.estimated_currency_code = null;
      if (fields.estimated_cost != null && fields.estimated_cost < 0) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          estimatedCost: 'Estimated cost cannot be negative',
        });
      }

      const materialChanges = MATERIAL_FIELDS.filter((field) => {
        if (clearingLegacyCurrency && field === 'estimated_currency_code') return false;
        if (!(field in fields)) return false;
        const before = current[field];
        const after = fields[field];
        if (before == null || after == null) return before !== after;
        return String(before) !== String(after)
          && Number(before) !== Number(after);
      });
      const terminal = !OPEN_PURCHASE_STATUSES.includes(current.status);
      if (materialChanges.length && terminal) {
        throw new AppError('A closed purchase request cannot be edited', 409, 'purchase_request_closed');
      }
      if (materialChanges.length && current.status === 'partially_received') {
        throw new AppError(
          'Approved fields cannot change after partial receipt. Close this request short and raise a new one.',
          409, 'purchase_request_partially_received'
        );
      }
      const needsReapproval = materialChanges.length > 0
        && (current.status === 'approved' || current.status === 'ordered');
      if (needsReapproval && targetStatus && targetStatus !== 'pending') {
        throw new AppError(
          'Changing approved fields returns the request to pending for reapproval',
          409, 'purchase_request_requires_reapproval'
        );
      }
      if (targetStatus && targetStatus !== current.status && !needsReapproval) {
        const allowed = PURCHASE_TRANSITIONS[current.status] || [];
        if (!allowed.includes(targetStatus)) {
          throw new AppError(
            `A ${current.status} purchase request cannot move to ${targetStatus}`,
            409, 'purchase_request_invalid_transition',
            { fromStatus: current.status, toStatus: targetStatus, allowedStatuses: allowed }
          );
        }
        // Partially-received guards: closing short requires stock actually
        // received; cancelling is only the escape for a zero-received
        // request, never a way to abandon a part-filled order.
        if (current.status === 'partially_received' && targetStatus === 'received'
          && !(Number(current.received_quantity) > 0)) {
          throw new AppError(
            'Nothing has been received against this request yet, so it cannot be closed as received',
            409, 'purchase_request_nothing_received'
          );
        }
        if (current.status === 'partially_received' && targetStatus === 'cancelled'
          && Number(current.received_quantity) > 0) {
          throw new AppError(
            'Stock has already been received against this request; close it short instead of cancelling',
            409, 'purchase_request_partially_received'
          );
        }
      }
      if (fields.supplier_id) {
        const { rows: [supplier] } = await client.query(
          `SELECT id, name FROM restaurant_inventory_suppliers
            WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND status = 'active'`,
          [fields.supplier_id, restaurantId]
        );
        if (!supplier) throw new AppError('Supplier not found', 404, 'supplier_not_found');
        // Supplier name follows the supplier row whenever an id is set.
        fields.supplier_name = supplier.name;
      }
      // The effective linked item (newly linked or already linked) is
      // locked against a concurrent soft delete, and the effective unit
      // must stay the item unit.
      const effectiveItemId = 'inventory_item_id' in fields
        ? fields.inventory_item_id : current.inventory_item_id;
      const closingOnly = targetStatus && ['cancelled', 'rejected'].includes(targetStatus)
        && !materialChanges.length;
      if (effectiveItemId && !closingOnly) {
        const { rows: [item] } = await client.query(
          `SELECT id, unit, location_id FROM restaurant_inventory_items
            WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND deleted_at IS NULL
            FOR UPDATE`,
          [effectiveItemId, restaurantId]
        );
        if (!item) throw new AppError('Inventory item not found', 404, 'inventory_item_not_found');
        if (item.location_id != null && current.location_id != null
          && Number(item.location_id) !== Number(current.location_id)) {
          throw new AppError('Purchase request store does not match the inventory item', 400, 'location_mismatch');
        }
        const effectiveUnit = 'unit' in fields ? fields.unit : current.unit;
        if (!sameUnit(effectiveUnit, item.unit)) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            unit: `Unit must match the inventory item unit (${item.unit})`,
          });
        }
      }
      // Dual control: the requester can never approve or order their own
      // request, and closing short is also a second-person act.
      if (targetStatus && ['approved', 'ordered', 'received'].includes(targetStatus)
        && current.requested_by && String(current.requested_by) === String(req.user.id)) {
        throw new AppError('The person who requested a purchase cannot approve it', 409, 'purchase_approval_self_approval');
      }

      const sets = [];
      const vals = [];
      let i = 1;
      for (const [field, value] of Object.entries(fields)) {
        sets.push(`${field} = $${i++}`);
        vals.push(value);
      }
      const nextStatus = needsReapproval ? 'pending' : (targetStatus || current.status);
      sets.push(`status = $${i++}`); vals.push(nextStatus);
      if (needsReapproval) {
        sets.push('approved_by = NULL', 'approved_at = NULL');
      } else if (targetStatus === 'approved') {
        sets.push(`approved_by = $${i++}`); vals.push(req.user.id);
        sets.push('approved_at = NOW()');
      }
      sets.push('updated_at = NOW()');
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_inventory_purchase_requests SET ${sets.join(', ')}
          WHERE id = $${i++} AND restaurant_id = $${i}
          RETURNING *`,
        [...vals, requestId, restaurantId]
      );
      await logInventoryAudit(client, auditEntry(restaurant, 'purchase_request_updated', 'purchase_request', updated.id, req, {
        fromStatus: current.status,
        status: updated.status,
        urgency: updated.urgency,
        approvedBy: updated.approved_by || null,
        materialChanges,
        reapprovalRequired: needsReapproval,
        closedShort: current.status === 'partially_received' && nextStatus === 'received',
        changedFields: Object.keys(fields),
      }));
      return updated;
    });
    res.json({ request });
  } catch (err) {
    next(err);
  }
};

// ── Supplier issues ─────────────────────────────────────────────────────────
exports.listSupplierIssues = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const openOnly = req.query.status === 'open';
    const scope = locationScopeClause(restaurant.locationScope, 'i', 2);
    const statusSql = openOnly ? ` AND i.status IN ('open', 'monitoring', 'in_progress')` : '';

    const [{ rows }, { rows: countRows }] = await Promise.all([
      pool.query(
        `SELECT i.*, NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), '') AS reported_by_name
           FROM restaurant_inventory_supplier_issues i
           LEFT JOIN users u ON u.id = i.reported_by
          WHERE i.restaurant_id = $1${scope.sql}${statusSql}
          ORDER BY i.created_at DESC
          LIMIT $${2 + scope.values.length} OFFSET $${3 + scope.values.length}`,
        [restaurantId, ...scope.values, limit, offset]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS total
           FROM restaurant_inventory_supplier_issues i
          WHERE i.restaurant_id = $1${scope.sql}${statusSql}`,
        [restaurantId, ...scope.values]
      ),
    ]);
    res.json({ issues: rows, total: countRows[0]?.total || 0, limit, offset });
  } catch (err) {
    next(err);
  }
};

exports.createSupplierIssue = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, UPDATE_INVENTORY);

    const supplierName = normalizeString(req.body.supplierName, 160);
    const issue = normalizeString(req.body.issue, 2000);
    if (!supplierName) throw new AppError('Validation failed', 400, 'validation_failed', { supplierName: 'Supplier name is required' });
    if (!issue) throw new AppError('Validation failed', 400, 'validation_failed', { issue: 'Issue details are required' });

    const relatedPurchaseRequestId = parsePositiveInt(req.body.relatedPurchaseRequestId);
    if (relatedPurchaseRequestId) {
      const { rows } = await pool.query(
        `SELECT id, location_id FROM restaurant_inventory_purchase_requests
          WHERE id = $1 AND restaurant_id = $2`,
        [relatedPurchaseRequestId, restaurantId]
      );
      if (!rows[0]) throw new AppError('Related purchase request not found', 404, 'purchase_request_not_found');
      await assertExistingItemLocationAccess(restaurant, req.user.id, rows[0].location_id, pool);
    }

    const status = ISSUE_STATUSES.includes(req.body.status) ? req.body.status : 'open';
    const issueType = ISSUE_TYPES.includes(req.body.issueType) ? req.body.issueType : 'other';
    const affectedItemNames = Array.isArray(req.body.affectedItemNames)
      ? req.body.affectedItemNames.map((name) => normalizeString(name, 160)).filter(Boolean).slice(0, 100)
      : [];
    const clientOperationId = parseOperationId(req.body.clientOperationId);
    const hash = payloadHash({
      supplierName: canonicalText(supplierName, 160),
      issue: canonicalText(issue, 2000),
      status, issueType, relatedPurchaseRequestId,
      locationId: parsePositiveInt(req.body.locationId || req.body.location_id),
      deliveryReference: canonicalText(normalizeString(req.body.deliveryReference, 120), 120),
      affectedItemNames,
    });
    const result = await withTransaction(pool, async (client) => {
      if (clientOperationId) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`inventory-issue:${restaurantId}:${clientOperationId}`]);
        const { rows: [existing] } = await client.query(
          `SELECT * FROM restaurant_inventory_supplier_issues WHERE restaurant_id = $1 AND client_operation_id = $2`,
          [restaurantId, clientOperationId]
        );
        if (existing) {
          await assertExistingItemLocationAccess(restaurant, req.user.id, existing.location_id, client);
          if (!existing.payload_hash || existing.payload_hash !== hash) {
            throw new AppError('Supplier issue retry payload does not match the recorded operation', 409, 'idempotency_conflict');
          }
          return { issue: existing, replayed: true };
        }
      }
      const issueLocationId = await restaurantLocationService.resolveLocationId(client, {
        restaurantId,
        requestedLocationId: parsePositiveInt(req.body.locationId || req.body.location_id),
      });
      await assertExistingItemLocationAccess(restaurant, req.user.id, issueLocationId, client);
      const { rows: [issueRow] } = await client.query(
        `INSERT INTO restaurant_inventory_supplier_issues
           (restaurant_id, location_id, supplier_name, issue, status, related_purchase_request_id,
            reported_by, issue_type, delivery_reference, affected_item_names, client_operation_id, payload_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12)
         RETURNING *`,
        [restaurantId, issueLocationId, supplierName, issue, status, relatedPurchaseRequestId, req.user.id,
          issueType, normalizeString(req.body.deliveryReference, 120), JSON.stringify(affectedItemNames), clientOperationId, hash]
      );
      await logInventoryAudit(client, auditEntry(restaurant, 'supplier_issue_created', 'supplier_issue', issueRow.id, req, {
        supplierName: issueRow.supplier_name,
        issueType: issueRow.issue_type,
        status: issueRow.status,
        affectedItemNames,
      }, clientOperationId));
      return { issue: issueRow, replayed: false };
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (err) {
    next(err);
  }
};

exports.updateSupplierIssue = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const issueId = parsePositiveInt(req.params.issueId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, MANAGE_INVENTORY);

    const sets = [];
    const vals = [];
    let i = 1;
    if (req.body.supplierName !== undefined) {
      const supplierName = normalizeString(req.body.supplierName, 160);
      if (!supplierName) throw new AppError('Validation failed', 400, 'validation_failed', { supplierName: 'Supplier name is required' });
      sets.push(`supplier_name = $${i++}`); vals.push(supplierName);
    }
    if (req.body.issue !== undefined) {
      const issue = normalizeString(req.body.issue, 2000);
      if (!issue) throw new AppError('Validation failed', 400, 'validation_failed', { issue: 'Issue details are required' });
      sets.push(`issue = $${i++}`); vals.push(issue);
    }
    if (req.body.status !== undefined && ISSUE_STATUSES.includes(req.body.status)) { sets.push(`status = $${i++}`); vals.push(req.body.status); }
    if (req.body.issueType !== undefined && ISSUE_TYPES.includes(req.body.issueType)) { sets.push(`issue_type = $${i++}`); vals.push(req.body.issueType); }
    if (req.body.deliveryReference !== undefined) { sets.push(`delivery_reference = $${i++}`); vals.push(normalizeString(req.body.deliveryReference, 120)); }
    if (req.body.affectedItemNames !== undefined) {
      const names = Array.isArray(req.body.affectedItemNames)
        ? req.body.affectedItemNames.map((name) => normalizeString(name, 160)).filter(Boolean).slice(0, 100)
        : [];
      sets.push(`affected_item_names = $${i++}::jsonb`); vals.push(JSON.stringify(names));
    }
    if (req.body.relatedPurchaseRequestId !== undefined) {
      const relatedPurchaseRequestId = parsePositiveInt(req.body.relatedPurchaseRequestId);
      if (relatedPurchaseRequestId) {
        const { rows } = await pool.query(
          `SELECT id, location_id FROM restaurant_inventory_purchase_requests
            WHERE id = $1 AND restaurant_id = $2`,
          [relatedPurchaseRequestId, restaurantId]
        );
        if (!rows[0]) throw new AppError('Related purchase request not found', 404, 'purchase_request_not_found');
        await assertExistingItemLocationAccess(restaurant, req.user.id, rows[0].location_id, pool);
      }
      sets.push(`related_purchase_request_id = $${i++}`); vals.push(relatedPurchaseRequestId);
    }
    if (!sets.length) throw new AppError('No updatable fields provided', 400, 'validation_failed', { body: 'No updatable fields provided' });
    sets.push('updated_at = NOW()');
    const scope = locationScopeClause(restaurant.locationScope, '', i + 2);

    const issueRow = await withTransaction(pool, async (client) => {
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_inventory_supplier_issues SET ${sets.join(', ')}
          WHERE id = $${i++} AND restaurant_id = $${i}${scope.sql}
          RETURNING *`,
        [...vals, issueId, restaurantId, ...scope.values]
      );
      if (!updated) throw new AppError('Supplier issue not found', 404, 'supplier_issue_not_found');
      await logInventoryAudit(client, auditEntry(restaurant, 'supplier_issue_updated', 'supplier_issue', updated.id, req, {
        supplierName: updated.supplier_name,
        issueType: updated.issue_type,
        status: updated.status,
        changedFields: sets.filter((set) => !set.startsWith('updated_at')).map((set) => set.split(' = ')[0]),
      }));
      return updated;
    });
    res.json({ issue: issueRow });
  } catch (err) {
    next(err);
  }
};

// ── Ingredient to menu mappings ─────────────────────────────────────────────
exports.listMappings = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const scope = locationScopeClause(restaurant.locationScope, 'rii', 2);
    const { rows } = await pool.query(
      `SELECT rim.id,
              rim.inventory_item_id,
              rii.name AS inventory_item_name,
              rim.menu_item_id,
              fmi.name AS menu_item_name,
              rim.usage_label,
              rim.required_quantity,
              COALESCE(rim.required_unit, rii.unit) AS required_unit,
              rim.conversion_factor,
              rim.yield_percent,
              rim.auto_manage
         FROM restaurant_inventory_item_mappings rim
         JOIN restaurant_inventory_items rii
           ON rii.id = rim.inventory_item_id
          AND rii.restaurant_id = rim.restaurant_id
          AND rii.is_active = TRUE AND rii.deleted_at IS NULL
         JOIN food_menu_items fmi
           ON fmi.id = rim.menu_item_id
          AND fmi.restaurant_id = rim.restaurant_id
        WHERE rim.restaurant_id = $1${scope.sql}
        ORDER BY rii.name ASC, fmi.name ASC`,
      [restaurantId, ...scope.values]
    );
    res.json({ mappings: rows });
  } catch (err) {
    next(err);
  }
};

exports.upsertMapping = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, MANAGE_INVENTORY);
    const inventoryItemId = parsePositiveInt(req.body.inventoryItemId || req.body.inventory_item_id);
    const menuItemId = parsePositiveInt(req.body.menuItemId || req.body.menu_item_id);
    const usageLabel = normalizeString(req.body.usageLabel || req.body.usage_label, 120);
    const requiredQuantity = parseQty(req.body.requiredQuantity ?? req.body.required_quantity ?? 0.001, 'requiredQuantity');
    const requiredUnit = normalizeString(req.body.requiredUnit || req.body.required_unit, 24);
    const conversionFactor = parseQty(req.body.conversionFactor ?? req.body.conversion_factor ?? 1, 'conversionFactor');
    const yieldPercent = parseQty(req.body.yieldPercent ?? req.body.yield_percent ?? 100, 'yieldPercent');
    if (!inventoryItemId || !menuItemId || !usageLabel) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        inventoryItemId: 'Inventory item is required',
        menuItemId: 'Menu item is required',
        usageLabel: 'Usage label is required',
      });
    }
    if (requiredQuantity === null || requiredQuantity <= 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        requiredQuantity: 'Required quantity must be greater than zero',
      });
    }
    if (conversionFactor === null || conversionFactor <= 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        conversionFactor: 'Conversion factor must be greater than zero',
      });
    }
    if (yieldPercent === null || yieldPercent <= 0 || yieldPercent > 100) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        yieldPercent: 'Yield percent must be greater than zero and at most 100',
      });
    }
    const result = await withTransaction(pool, async (client) => {
      const { rows: [lockedItem] } = await client.query(
        `SELECT id, location_id FROM restaurant_inventory_items
          WHERE id = $2 AND restaurant_id = $1 AND is_active = TRUE AND deleted_at IS NULL
          FOR UPDATE`,
        [restaurantId, inventoryItemId]
      );
      const { rows: [ownership] } = await client.query(
        `SELECT $3::boolean AS inventory_exists,
                EXISTS(
                  SELECT 1 FROM food_menu_items WHERE id = $2 AND restaurant_id = $1
                ) AS menu_exists,
                $4::bigint AS location_id`,
        [restaurantId, menuItemId, Boolean(lockedItem), lockedItem?.location_id ?? null]
      );
      if (!ownership.inventory_exists) throw new AppError('Inventory item not found', 404, 'inventory_item_not_found');
      if (!ownership.menu_exists) throw new AppError('Menu item not found', 404, 'menu_item_not_found');
      await assertExistingItemLocationAccess(restaurant, req.user.id, ownership.location_id, client);
      const { rows: [mapping] } = await client.query(
        `INSERT INTO restaurant_inventory_item_mappings
           (restaurant_id, inventory_item_id, menu_item_id, usage_label,
            required_quantity, required_unit, conversion_factor, yield_percent,
            auto_manage, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (restaurant_id, inventory_item_id, menu_item_id)
         DO UPDATE SET usage_label = EXCLUDED.usage_label,
                       required_quantity = EXCLUDED.required_quantity,
                       required_unit = EXCLUDED.required_unit,
                       conversion_factor = EXCLUDED.conversion_factor,
                       yield_percent = EXCLUDED.yield_percent,
                       auto_manage = EXCLUDED.auto_manage,
                       updated_at = NOW()
         RETURNING *`,
        [restaurantId, inventoryItemId, menuItemId, usageLabel, requiredQuantity,
          requiredUnit, conversionFactor, yieldPercent,
          req.body.autoManage !== false && req.body.auto_manage !== false, req.user.id]
      );
      const availability = await syncMappedMenuAvailability(client, restaurantId, {
        menuItemId, locationId: ownership.location_id, apply: true, createdBy: req.user.id,
      });
      await logInventoryAudit(client, auditEntry(restaurant, 'mapping_upserted', 'mapping', mapping.id, req, {
        inventoryItemId: mapping.inventory_item_id,
        menuItemId: mapping.menu_item_id,
        usageLabel: mapping.usage_label,
        requiredQuantity: mapping.required_quantity,
        requiredUnit: mapping.required_unit,
        conversionFactor: mapping.conversion_factor,
        yieldPercent: mapping.yield_percent,
        autoManage: mapping.auto_manage,
      }));
      return { mapping, availability };
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
};

exports.deleteMapping = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const mappingId = parsePositiveInt(req.params.mappingId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, MANAGE_INVENTORY);
    const result = await withTransaction(pool, async (client) => {
      const { rows: [existing] } = await client.query(
        `SELECT rim.id, rii.location_id
           FROM restaurant_inventory_item_mappings rim
           JOIN restaurant_inventory_items rii
             ON rii.id = rim.inventory_item_id AND rii.restaurant_id = rim.restaurant_id
          WHERE rim.id = $1 AND rim.restaurant_id = $2 FOR UPDATE OF rim, rii`,
        [mappingId, restaurantId]
      );
      if (!existing) throw new AppError('Inventory mapping not found', 404, 'inventory_mapping_not_found');
      await assertExistingItemLocationAccess(restaurant, req.user.id, existing.location_id, client);
      const { rows: [mapping] } = await client.query(
        `DELETE FROM restaurant_inventory_item_mappings
          WHERE id = $1 AND restaurant_id = $2 RETURNING *`,
        [mappingId, restaurantId]
      );
      if (!mapping) throw new AppError('Inventory mapping not found', 404, 'inventory_mapping_not_found');
      const availability = await syncMappedMenuAvailability(client, restaurantId, {
        menuItemId: mapping.menu_item_id, locationId: existing.location_id, apply: true, createdBy: req.user.id,
      });
      await logInventoryAudit(client, auditEntry(restaurant, 'mapping_deleted', 'mapping', mapping.id, req, {
        locationId: existing.location_id,
        inventoryItemId: mapping.inventory_item_id,
        menuItemId: mapping.menu_item_id,
      }));
      return { mapping, availability };
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
};

exports.bootstrapMappings = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, MANAGE_INVENTORY);

    await withTransaction(pool, async (client) => {
      const itemScope = locationScopeClause(restaurant.locationScope, '', 2);
      const { rows: inventoryRows } = await client.query(
        `SELECT id, name, unit, location_id
           FROM restaurant_inventory_items
          WHERE restaurant_id = $1 AND is_active = TRUE AND deleted_at IS NULL${itemScope.sql}
          ORDER BY location_id, id
          FOR UPDATE`,
        [restaurantId, ...itemScope.values]
      );
      const { rows: menuRows } = await client.query(
        `SELECT id, name
           FROM food_menu_items
          WHERE restaurant_id = $1
          ORDER BY sort_order ASC, id ASC`,
        [restaurantId]
      );
      if (!inventoryRows.length || !menuRows.length) return;

      const seeds = [
        ['burger buns', 'classic ox burger', '1 bun', 1],
        ['ground beef', 'classic ox burger', '0.33 lb', 0.33],
        ['cold brew', 'cold brew', '12 oz', 12],
      ];

      let inserted = 0;
      for (const inventoryItem of inventoryRows) {
        const seed = seeds.find(([inventoryName]) => inventoryName === String(inventoryItem.name).toLowerCase());
        if (!seed) continue;
        const [, menuName, usageLabel, requiredQuantity] = seed;
        for (const menuItem of menuRows.filter((row) => String(row.name).toLowerCase() === menuName)) {
          const result = await client.query(
            `INSERT INTO restaurant_inventory_item_mappings
               (restaurant_id, inventory_item_id, menu_item_id, usage_label, required_quantity, created_by)
             VALUES ($1,$2,$3,$4,$5,$6)
             ON CONFLICT (restaurant_id, inventory_item_id, menu_item_id) DO NOTHING RETURNING id`,
            [restaurantId, inventoryItem.id, menuItem.id, usageLabel, requiredQuantity, req.user.id]
          );
          inserted += result.rows.length;
        }
      }
      if (inserted) await logInventoryAudit(client, auditEntry(restaurant, 'mappings_bootstrapped', 'mapping', null, req, {
        seedCount: inserted,
      }));
    });

    await withTransaction(pool, async (client) => {
      const scope = locationScopeClause(restaurant.locationScope, 'i', 2);
      const { rows: stores } = await client.query(
        `SELECT DISTINCT i.location_id FROM restaurant_inventory_items i
          WHERE i.restaurant_id = $1 AND i.location_id IS NOT NULL
            AND i.is_active = TRUE AND i.deleted_at IS NULL${scope.sql}`,
        [restaurantId, ...scope.values]
      );
      for (const store of stores) {
        await syncMappedMenuAvailability(client, restaurantId, {
          locationId: store.location_id, apply: true, createdBy: req.user.id,
        });
      }
    });

    return exports.listMappings(req, res, next);
  } catch (err) {
    next(err);
  }
};

// ── Plate cost / margin (Phase 6, gap 10) ────────────────────────────────
// Computed on read from the live mappings and unit costs, so a mapping edit
// or a supplier price change is reflected immediately; nothing is cached.
function foodCostLocationIds(restaurant) {
  return restaurant.locationScope?.mode === 'assigned'
    ? restaurant.locationScope.location_ids
    : null;
}

exports.getMenuItemFoodCost = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const menuItemId = parsePositiveInt(req.params.itemId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const foodCost = await computeMenuItemFoodCost(pool, {
      restaurantId,
      menuItemId,
      locationIds: foodCostLocationIds(restaurant),
    });
    res.json({ food_cost: foodCost });
  } catch (err) {
    next(err);
  }
};

exports.listMenuFoodCosts = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const sort = ['margin_asc', 'margin_desc', 'name'].includes(req.query.sort)
      ? req.query.sort
      : 'margin_asc';
    const foodCosts = await listMenuFoodCosts(pool, {
      restaurantId,
      locationIds: foodCostLocationIds(restaurant),
      sort,
    });
    res.json({ food_costs: foodCosts, sort });
  } catch (err) {
    next(err);
  }
};

// ── Modifier → inventory mappings (Phase 6, gap 14) ──────────────────────
// A modifier option (e.g. extra chicken) depletes its mapped inventory at
// order time, once per dish unit, through reserveInventoryForOrder. Without
// a mapping a modifier depletes nothing; the dish mappings are untouched.
// Phase 6 (gap 14): the modifier options a mapping can target, so the
// inventory page can offer a picker instead of a bare id field.
exports.listModifierOptions = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const { rows } = await pool.query(
      `SELECT fm.id,
              fm.name AS modifier_name,
              mg.id AS modifier_group_id,
              mg.name AS modifier_group_name,
              mg.menu_item_id,
              fmi.name AS menu_item_name
         FROM food_modifiers fm
         JOIN food_modifier_groups mg ON mg.id = fm.modifier_group_id
         JOIN food_menu_items fmi ON fmi.id = mg.menu_item_id AND fmi.restaurant_id = mg.restaurant_id
        WHERE mg.restaurant_id = $1
        ORDER BY fmi.name ASC, mg.name ASC, fm.sort_order ASC, fm.id ASC`,
      [restaurantId]
    );
    res.json({ options: rows });
  } catch (err) {
    next(err);
  }
};

exports.listModifierMappings = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const scope = locationScopeClause(restaurant.locationScope, 'rii', 2);
    const { rows } = await pool.query(
      `SELECT mm.id,
              mm.modifier_id,
              fm.name AS modifier_name,
              mg.name AS modifier_group_name,
              mg.menu_item_id,
              fmi.name AS menu_item_name,
              mm.inventory_item_id,
              rii.name AS inventory_item_name,
              mm.usage_label,
              mm.required_quantity,
              COALESCE(mm.required_unit, rii.unit) AS required_unit,
              mm.conversion_factor,
              mm.yield_percent,
              mm.auto_manage
         FROM restaurant_inventory_modifier_mappings mm
         JOIN food_modifiers fm ON fm.id = mm.modifier_id
         JOIN food_modifier_groups mg ON mg.id = fm.modifier_group_id
         JOIN food_menu_items fmi ON fmi.id = mg.menu_item_id AND fmi.restaurant_id = mm.restaurant_id
         JOIN restaurant_inventory_items rii
           ON rii.id = mm.inventory_item_id
          AND rii.restaurant_id = mm.restaurant_id
          AND rii.is_active = TRUE AND rii.deleted_at IS NULL
        WHERE mm.restaurant_id = $1${scope.sql}
        ORDER BY fmi.name ASC, mg.name ASC, fm.name ASC`,
      [restaurantId, ...scope.values]
    );
    res.json({ mappings: rows });
  } catch (err) {
    next(err);
  }
};

exports.upsertModifierMapping = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, MANAGE_INVENTORY);
    const modifierId = parsePositiveInt(req.body.modifierId || req.body.modifier_id);
    const inventoryItemId = parsePositiveInt(req.body.inventoryItemId || req.body.inventory_item_id);
    const usageLabel = normalizeString(req.body.usageLabel || req.body.usage_label, 120);
    const requiredQuantity = parseQty(req.body.requiredQuantity ?? req.body.required_quantity ?? 0.001, 'requiredQuantity');
    const requiredUnit = normalizeString(req.body.requiredUnit || req.body.required_unit, 24);
    const conversionFactor = parseQty(req.body.conversionFactor ?? req.body.conversion_factor ?? 1, 'conversionFactor');
    const yieldPercent = parseQty(req.body.yieldPercent ?? req.body.yield_percent ?? 100, 'yieldPercent');
    if (!modifierId || !inventoryItemId || !usageLabel) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        modifierId: 'Modifier option is required',
        inventoryItemId: 'Inventory item is required',
        usageLabel: 'Usage label is required',
      });
    }
    if (requiredQuantity === null || requiredQuantity <= 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        requiredQuantity: 'Required quantity must be greater than zero',
      });
    }
    if (conversionFactor === null || conversionFactor <= 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        conversionFactor: 'Conversion factor must be greater than zero',
      });
    }
    if (yieldPercent === null || yieldPercent <= 0 || yieldPercent > 100) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        yieldPercent: 'Yield percent must be greater than zero and at most 100',
      });
    }
    const result = await withTransaction(pool, async (client) => {
      const { rows: [lockedItem] } = await client.query(
        `SELECT id, location_id FROM restaurant_inventory_items
          WHERE id = $2 AND restaurant_id = $1 AND is_active = TRUE AND deleted_at IS NULL
          FOR UPDATE`,
        [restaurantId, inventoryItemId]
      );
      const { rows: [ownership] } = await client.query(
        `SELECT $3::boolean AS inventory_exists,
                EXISTS(
                  SELECT 1 FROM food_modifiers fm
                    JOIN food_modifier_groups mg ON mg.id = fm.modifier_group_id
                   WHERE fm.id = $2 AND mg.restaurant_id = $1
                ) AS modifier_exists,
                $4::bigint AS location_id`,
        [restaurantId, modifierId, Boolean(lockedItem), lockedItem?.location_id ?? null]
      );
      if (!ownership.inventory_exists) throw new AppError('Inventory item not found', 404, 'inventory_item_not_found');
      if (!ownership.modifier_exists) throw new AppError('Modifier option not found', 404, 'modifier_not_found');
      await assertExistingItemLocationAccess(restaurant, req.user.id, ownership.location_id, client);
      const { rows: [mapping] } = await client.query(
        `INSERT INTO restaurant_inventory_modifier_mappings
           (restaurant_id, modifier_id, inventory_item_id, usage_label,
            required_quantity, required_unit, conversion_factor, yield_percent,
            auto_manage, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (restaurant_id, modifier_id, inventory_item_id)
         DO UPDATE SET usage_label = EXCLUDED.usage_label,
                       required_quantity = EXCLUDED.required_quantity,
                       required_unit = EXCLUDED.required_unit,
                       conversion_factor = EXCLUDED.conversion_factor,
                       yield_percent = EXCLUDED.yield_percent,
                       auto_manage = EXCLUDED.auto_manage,
                       updated_at = NOW()
         RETURNING *`,
        [restaurantId, modifierId, inventoryItemId, usageLabel, requiredQuantity,
          requiredUnit, conversionFactor, yieldPercent,
          req.body.autoManage !== false && req.body.auto_manage !== false, req.user.id]
      );
      await logInventoryAudit(client, auditEntry(restaurant, 'modifier_mapping_upserted', 'modifier_mapping', mapping.id, req, {
        inventoryItemId: mapping.inventory_item_id,
        modifierId: mapping.modifier_id,
        usageLabel: mapping.usage_label,
        requiredQuantity: mapping.required_quantity,
        requiredUnit: mapping.required_unit,
        conversionFactor: mapping.conversion_factor,
        yieldPercent: mapping.yield_percent,
        autoManage: mapping.auto_manage,
      }));
      return { mapping };
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
};

exports.deleteModifierMapping = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const mappingId = parsePositiveInt(req.params.mappingId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, MANAGE_INVENTORY);
    const result = await withTransaction(pool, async (client) => {
      const { rows: [existing] } = await client.query(
        `SELECT mm.id, rii.location_id
           FROM restaurant_inventory_modifier_mappings mm
           JOIN restaurant_inventory_items rii
             ON rii.id = mm.inventory_item_id AND rii.restaurant_id = mm.restaurant_id
          WHERE mm.id = $1 AND mm.restaurant_id = $2 FOR UPDATE OF mm, rii`,
        [mappingId, restaurantId]
      );
      if (!existing) throw new AppError('Inventory modifier mapping not found', 404, 'inventory_modifier_mapping_not_found');
      await assertExistingItemLocationAccess(restaurant, req.user.id, existing.location_id, client);
      const { rows: [mapping] } = await client.query(
        `DELETE FROM restaurant_inventory_modifier_mappings
          WHERE id = $1 AND restaurant_id = $2 RETURNING *`,
        [mappingId, restaurantId]
      );
      if (!mapping) throw new AppError('Inventory modifier mapping not found', 404, 'inventory_modifier_mapping_not_found');
      await logInventoryAudit(client, auditEntry(restaurant, 'modifier_mapping_deleted', 'modifier_mapping', mapping.id, req, {
        locationId: existing.location_id,
        inventoryItemId: mapping.inventory_item_id,
        modifierId: mapping.modifier_id,
      }));
      return { mapping };
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
};

// ── Auto-reorder drafts (Phase 6, gap 14) ────────────────────────────────
// Drafts purchase requests for items below their reorder point. Drafts
// only: nothing is ordered or approved here; a manager reviews the drafts
// in the purchase-request list like any manual request.
exports.draftAutoReorders = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, UPDATE_INVENTORY);
    const locationIds = restaurant.locationScope?.mode === 'assigned'
      ? restaurant.locationScope.location_ids
      : null;
    const result = await draftAutoReorderRequests(pool, {
      restaurantId,
      locationIds,
      actorUserId: req.user.id,
    });
    res.status(201).json({
      drafted: result.created,
      skipped: result.skipped,
      drafted_count: result.created.length,
      skipped_count: result.skipped.length,
    });
  } catch (err) {
    next(err);
  }
};
