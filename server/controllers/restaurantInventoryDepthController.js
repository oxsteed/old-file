'use strict';

// Inventory depth: count program, expiry safety / recall, replenishment
// intelligence. Everything reads and writes the one lot ledger: count
// posting and recall write-off are ledger adjustments, recall holds are lot
// quarantine, replenishment drafts are pending purchase requests with their
// basis attached. Nothing here auto-orders, auto-approves, or silently
// writes stock off; expired and recalled stock stays visible until a
// manager dispositions it.

const pool = require('../db');
const { AppError } = require('../middleware/errorHandler');
const { resolveRestaurantAccess } = require('../services/scopeModel');
const { withTransaction } = require('../utils/transaction');
const { syncMappedMenuAvailability } = require('../services/restaurantInventoryAvailabilityService');
const { getEffectivePermissions, hasAny } = require('../services/permissionsService');
const { logInventoryAudit } = require('../services/restaurantInventoryAuditService');
const { getLocationScope, assertLocationAccess } = require('../services/restaurantLocationAccessService');
const { assertScopedLocation } = require('../services/restaurantStoreBoundary');
const {
  round3, lotTotalsSubquery, usableQuantitySql, usableFromParts,
  consumeUsableLots, createLot, payloadHash, getStockBreakdown,
  canonicalQuantity, canonicalText,
} = require('../services/restaurantInventoryStockService');
const { varianceForLine, replenishmentBasis } = require('../services/restaurantInventoryDepthService');
const { inventoryId: parsePositiveInt } = require('../services/restaurantInventoryValidation');

const VIEW = ['inventory.view', 'inventory.update', 'inventory.manage'];
const UPDATE = ['inventory.update', 'inventory.manage'];
const MANAGE = ['inventory.manage'];
const CATEGORIES = ['general', 'produce', 'meat', 'dairy', 'dry_goods', 'frozen', 'beverage', 'packaging', 'cleaning'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function text(value, max = 255) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s ? s.slice(0, max) : null;
}
function operationId(value) {
  if (value === undefined || value === null || value === '') return null;
  const id = String(value).trim();
  if (!UUID_RE.test(id)) {
    throw new AppError('Validation failed', 400, 'validation_failed', { clientOperationId: 'Must be a UUID' });
  }
  return id;
}
function qty(value, field) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1e9) {
    throw new AppError('Validation failed', 400, 'validation_failed', { [field]: 'Must be a non-negative number' });
  }
  return round3(n);
}
async function restaurantFor(req) {
  const restaurantId = parsePositiveInt(req.params.restaurantId);
  if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  const restaurant = await resolveRestaurantAccess(req.user.id, restaurantId);
  return { restaurantId, restaurant: { ...restaurant, locationScope: await getLocationScope(restaurant, req.user.id) } };
}
async function permissionsFor(req, restaurant) {
  if (restaurant.effective_role === 'owner') return new Set(['inventory.view', 'inventory.update', 'inventory.manage']);
  const result = await getEffectivePermissions({
    businessId: restaurant.business_id, userId: req.user.id,
    role: restaurant.effective_role, membershipId: restaurant.membership_id || null,
  });
  return result.permissions;
}
async function requirePerm(req, restaurant, codes) {
  const perms = await permissionsFor(req, restaurant);
  if (!hasAny(perms, codes)) {
    throw new AppError('You do not have permission to access restaurant inventory', 403, 'forbidden');
  }
  return perms;
}
function audit(restaurant, eventType, entityType, entityId, req, metadata = {}, clientOperationId = null) {
  return {
    restaurantId: Number(restaurant.id), businessId: restaurant.business_id,
    eventType, entityType, entityId, actorUserId: req.user.id,
    clientOperationId, metadata,
  };
}
function scopeClause(scope, alias, idx) {
  return scope?.mode === 'assigned'
    ? { sql: ` AND ${alias}.location_id = ANY($${idx}::bigint[])`, values: [scope.location_ids] }
    : { sql: '', values: [] };
}
async function assertItemLocation(restaurant, userId, locationId, db) {
  assertScopedLocation(restaurant.locationScope, locationId);
  if (locationId != null) return assertLocationAccess(restaurant, userId, locationId, db);
}

// A session can span stores: every line must be authorized before posting.
async function assertCountScope(client, restaurant, userId, session) {
  if(session.location_id) await assertItemLocation(restaurant,userId,session.location_id,client);
  const {rows:lines}=await client.query('SELECT location_id FROM restaurant_inventory_count_lines WHERE session_id=$1 AND restaurant_id=$2',[session.id,session.restaurant_id]);
  if(restaurant.locationScope?.mode==='assigned'&&!lines.length) throw new AppError('Count session not found',404,'count_session_not_found');
  for(const line of lines) await assertItemLocation(restaurant,userId,line.location_id,client);
}
async function assertRecallScope(client,restaurant,userId,recallId,restaurantId) {
  const {rows:lots}=await client.query(`SELECT i.location_id FROM restaurant_inventory_recall_lots rl
    JOIN restaurant_inventory_items i ON i.id=rl.inventory_item_id AND i.restaurant_id=rl.restaurant_id
    WHERE rl.recall_id=$1 AND rl.restaurant_id=$2`,[recallId,restaurantId]);
  if(restaurant.locationScope?.mode==='assigned'&&!lots.length)throw new AppError('Recall not found',404,'recall_not_found');
  for(const lot of lots)await assertItemLocation(restaurant,userId,lot.location_id,client);
}
// ── Count program ───────────────────────────────────────────────────────────

exports.listCountDue = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, VIEW);
    const defaultDays = Math.min(365, Math.max(1, Number.parseInt(req.query.defaultIntervalDays, 10) || 30));
    const scope = scopeClause(restaurant.locationScope, 'i', 3);
    const { rows } = await pool.query(
      `SELECT i.id, i.name, i.unit, i.category, i.location_id, i.storage_area_id,
              i.quantity, i.last_counted_at,
              COALESCE(i.count_interval_days, $2) AS count_interval_days,
              CASE WHEN i.last_counted_at IS NULL THEN NULL
                   ELSE FLOOR(EXTRACT(EPOCH FROM (NOW() - i.last_counted_at)) / 86400)::int END AS days_since_count
         FROM restaurant_inventory_items i
        WHERE i.restaurant_id = $1 AND i.is_active = TRUE AND i.deleted_at IS NULL
          AND (i.last_counted_at IS NULL
               OR i.last_counted_at <= NOW() - (COALESCE(i.count_interval_days, $2) || ' days')::interval)${scope.sql}
        ORDER BY i.last_counted_at ASC NULLS FIRST, i.name ASC
        LIMIT 201`,
      [restaurantId, defaultDays, ...scope.values]
    );
    res.json({ due: rows.slice(0, 200), truncated: rows.length > 200, defaultIntervalDays: defaultDays });
  } catch (err) { next(err); }
};

exports.createCountSession = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, UPDATE);
    const name = text(req.body.name, 160);
    if (!name) throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Name is required' });
    const category = req.body.category ? String(req.body.category) : null;
    if (category && !CATEGORIES.includes(category)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { category: 'Unsupported category' });
    }
    const locationId = parsePositiveInt(req.body.locationId);
    const storageAreaId = parsePositiveInt(req.body.storageAreaId);
    if(Array.isArray(req.body.itemIds)&&req.body.itemIds.length>500)throw new AppError('Split count into batches of at most 500 items',422,'count_scope_too_large');
    const itemIds = Array.isArray(req.body.itemIds)
      ? [...new Set(req.body.itemIds.map((v) => parsePositiveInt(v)).filter(Boolean))]
      : null;
    if (itemIds && !itemIds.length) {
      throw new AppError('Validation failed', 400, 'validation_failed', { itemIds: 'At least one item is required' });
    }
    const tolerancePct = req.body.tolerancePct == null ? 5 : Number(req.body.tolerancePct);
    if (!Number.isFinite(tolerancePct) || tolerancePct < 0 || tolerancePct > 100) {
      throw new AppError('Validation failed', 400, 'validation_failed', { tolerancePct: 'Must be between 0 and 100' });
    }
    const blind = req.body.blind !== false;
    const dueAt = req.body.dueAt ? new Date(req.body.dueAt) : null;
    if (dueAt && Number.isNaN(dueAt.getTime())) {
      throw new AppError('Validation failed', 400, 'validation_failed', { dueAt: 'Must be a valid date' });
    }
    const clientOperationId = operationId(req.body.clientOperationId);
    const hash = payloadHash({
      name, category, locationId, storageAreaId, itemIds, tolerancePct, blind,
      dueAt: dueAt ? dueAt.toISOString() : null,
    });
    const result = await withTransaction(pool, async (client) => {
      if (clientOperationId) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
          [`inventory-count-session:${restaurantId}:${clientOperationId}`]);
        const { rows: [existing] } = await client.query(
          `SELECT * FROM restaurant_inventory_count_sessions
            WHERE restaurant_id = $1 AND client_operation_id = $2`,
          [restaurantId, clientOperationId]
        );
        if (existing) {
          await assertCountScope(client,restaurant,req.user.id,existing);
          if (!existing.payload_hash || existing.payload_hash !== hash) {
            throw new AppError('Count session retry payload does not match the recorded operation', 409, 'idempotency_conflict');
          }
          return { session: existing, replayed: true };
        }
      }
      if (locationId) await assertItemLocation(restaurant, req.user.id, locationId, client);
      const params = [restaurantId];
      let where = 'i.restaurant_id = $1 AND i.is_active = TRUE AND i.deleted_at IS NULL';
      if (itemIds && itemIds.length) { params.push(itemIds); where += ` AND i.id = ANY($${params.length}::bigint[])`; }
      if (category) { params.push(category); where += ` AND i.category = $${params.length}`; }
      if (locationId) { params.push(locationId); where += ` AND i.location_id = $${params.length}`; }
      if (storageAreaId) { params.push(storageAreaId); where += ` AND i.storage_area_id = $${params.length}`; }
      const scope = scopeClause(restaurant.locationScope, 'i', params.length + 1);
      where += scope.sql; params.push(...scope.values);
      const { rows: items } = await client.query(
        `SELECT i.id, i.name, i.unit, i.location_id, i.quantity
           FROM restaurant_inventory_items i WHERE ${where}
          ORDER BY i.name ASC,i.id ASC LIMIT 501 FOR UPDATE OF i`,
        params
      );
      if(items.length>500||itemIds&&items.length!==itemIds.length)throw new AppError('Some selected items are unavailable or exceed the 500 item limit; revise count scope',422,'count_scope_incomplete');
      if (!items.length) {
        throw new AppError('No inventory items match this count scope', 422, 'count_scope_empty');
      }
      const { rows: [session] } = await client.query(
        `INSERT INTO restaurant_inventory_count_sessions
           (restaurant_id, location_id, storage_area_id, name, scope_category,
            blind, tolerance_pct, due_at, created_by, client_operation_id, payload_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [restaurantId, locationId, storageAreaId, name, category, blind,
          tolerancePct, dueAt, req.user.id, clientOperationId, hash]
      );
      for (const item of items) {
        await client.query(
          `INSERT INTO restaurant_inventory_count_lines
             (restaurant_id, session_id, inventory_item_id, item_name, unit, location_id, expected_quantity)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [restaurantId, session.id, item.id, item.name, item.unit || 'ea', item.location_id, item.quantity]
        );
      }
      await logInventoryAudit(client, audit(restaurant, 'count_session_created', 'count_session', session.id, req,
        { name, lineCount: items.length, blind, tolerancePct, category, locationId }, clientOperationId));
      return { session, lineCount: items.length, replayed: false };
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (err) { next(err); }
};

function presentLine(line, session, canManage) {
  const hideExpected = session.blind && session.status === 'in_progress' && !canManage;
  const variance = hideExpected
    ? { varianceQuantity: null, variancePct: null, beyondTolerance: false }
    : varianceForLine(line.expected_quantity, line.counted_quantity, session.tolerance_pct);
  return {
    ...line,
    expected_quantity: hideExpected ? null : line.expected_quantity,
    variance_quantity: variance.varianceQuantity,
    variance_pct: variance.variancePct,
    beyond_tolerance: variance.beyondTolerance,
  };
}

exports.listCountSessions = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, VIEW);
    const status = text(req.query.status, 20);
    const params = [restaurantId];
    let where = 's.restaurant_id = $1';
    if (status) { params.push(status); where += ` AND s.status = $${params.length}`; }
    // Assigned-scope staff see sessions for their stores plus unscoped ones
    // whose lines they can reach; line-level scope is enforced on read.
    where += restaurant.locationScope?.mode === 'assigned'
      ? ` AND (s.location_id IS NULL OR s.location_id = ANY($${params.length + 1}::bigint[]))` : '';
    if (restaurant.locationScope?.mode === 'assigned') params.push(restaurant.locationScope.location_ids);
    const { rows } = await pool.query(
      `SELECT s.*,
              COUNT(l.id)::int AS line_count,
              COUNT(l.id) FILTER (WHERE l.status IN ('counted','posted'))::int AS counted_count
         FROM restaurant_inventory_count_sessions s
         LEFT JOIN restaurant_inventory_count_lines l ON l.session_id = s.id
        WHERE ${where}
        GROUP BY s.id ORDER BY s.created_at DESC LIMIT 100`,
      params
    );
    res.json({ sessions: rows });
  } catch (err) { next(err); }
};

exports.getCountSession = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    const perms = await requirePerm(req, restaurant, VIEW);
    const sessionId = parsePositiveInt(req.params.sessionId);
    const { rows: [session] } = await pool.query(
      `SELECT * FROM restaurant_inventory_count_sessions WHERE id = $1 AND restaurant_id = $2`,
      [sessionId, restaurantId]
    );
    if (!session) throw new AppError('Count session not found', 404, 'count_session_not_found');
    if (session.location_id) await assertItemLocation(restaurant, req.user.id, session.location_id, pool);
    const scope = scopeClause(restaurant.locationScope, 'l', 3);
    const { rows: lines } = await pool.query(
      `SELECT l.* FROM restaurant_inventory_count_lines l
        WHERE l.session_id = $1 AND l.restaurant_id = $2${scope.sql}
        ORDER BY l.item_name ASC`,
      [sessionId, restaurantId, ...scope.values]
    );
    if (restaurant.locationScope?.mode === 'assigned' && !session.location_id && !lines.length) {
      throw new AppError('Count session not found', 404, 'count_session_not_found');
    }
    const canManage = hasAny(perms, MANAGE);
    res.json({ session, lines: lines.map((l) => presentLine(l, session, canManage)) });
  } catch (err) { next(err); }
};

exports.countLine = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    const perms=await requirePerm(req, restaurant, UPDATE);
    const canManage=hasAny(perms,MANAGE);
    const sessionId = parsePositiveInt(req.params.sessionId);
    const lineId = parsePositiveInt(req.params.lineId);
    const counted = qty(req.body.countedQuantity, 'countedQuantity');
    if (counted == null) {
      throw new AppError('Validation failed', 400, 'validation_failed', { countedQuantity: 'Counted quantity is required' });
    }
    const clientOperationId = operationId(req.body.clientOperationId);
    const hash = payloadHash({ sessionId, lineId, countedQuantity: canonicalQuantity(counted) });
    const result = await withTransaction(pool, async (client) => {
      const { rows: [session] } = await client.query(
        `SELECT * FROM restaurant_inventory_count_sessions
          WHERE id = $1 AND restaurant_id = $2 FOR UPDATE`,
        [sessionId, restaurantId]
      );
      if (!session) throw new AppError('Count session not found', 404, 'count_session_not_found');
      const { rows: [line] } = await client.query(
        `SELECT * FROM restaurant_inventory_count_lines
          WHERE id = $1 AND session_id = $2 AND restaurant_id = $3 FOR UPDATE`,
        [lineId, sessionId, restaurantId]
      );
      if (!line) throw new AppError('Count line not found', 404, 'count_line_not_found');
      await assertItemLocation(restaurant, req.user.id, line.location_id, client);
      if (clientOperationId && line.client_operation_id === clientOperationId) {
        if (!line.payload_hash || line.payload_hash !== hash) {
          throw new AppError('Count retry payload does not match the recorded operation', 409, 'idempotency_conflict');
        }
        return { line:presentLine(line,session,canManage), replayed: true };
      }
      if (session.status !== 'in_progress') {
        throw new AppError('This count session is no longer open for counting', 409, 'count_session_closed');
      }
      // Ledger state at physical-count entry, not session creation. Later
      // movements remain in on-hand when this variance posts.
      const {rows:[item]}=await client.query('SELECT quantity,location_id FROM restaurant_inventory_items WHERE id=$1 AND restaurant_id=$2 AND is_active=TRUE AND deleted_at IS NULL FOR UPDATE',[line.inventory_item_id,restaurantId]);
      if(!item)throw new AppError('Counted item no longer active',409,'count_item_inactive');
      await assertItemLocation(restaurant,req.user.id,item.location_id,client);
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_inventory_count_lines
            SET expected_quantity = $6, counted_quantity = $1, status = 'counted', counted_by = $2,
                counted_at = NOW(), client_operation_id = $3, payload_hash = $4,
                updated_at = NOW()
          WHERE id = $5 RETURNING *`,
        [counted, req.user.id, clientOperationId, clientOperationId ? hash : null, lineId,item.quantity]
      );
      return { line: presentLine(updated,session,canManage), replayed: false };
    });
    res.json(result);
  } catch (err) { next(err); }
};

exports.requestRecount = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, MANAGE);
    const sessionId = parsePositiveInt(req.params.sessionId);
    const lineId = parsePositiveInt(req.params.lineId);
    const result = await withTransaction(pool, async (client) => {
      const { rows: [session] } = await client.query(
        `SELECT * FROM restaurant_inventory_count_sessions WHERE id = $1 AND restaurant_id = $2 FOR UPDATE`,
        [sessionId, restaurantId]
      );
      if (!session) throw new AppError('Count session not found', 404, 'count_session_not_found');
      if (!['in_progress', 'submitted'].includes(session.status)) {
        throw new AppError('This count session can no longer be recounted', 409, 'count_session_closed');
      }
      const { rows: [line] } = await client.query(
        `SELECT * FROM restaurant_inventory_count_lines
          WHERE id = $1 AND session_id = $2 AND restaurant_id = $3 FOR UPDATE`,
        [lineId, sessionId, restaurantId]
      );
      if (!line) throw new AppError('Count line not found', 404, 'count_line_not_found');
      await assertItemLocation(restaurant, req.user.id, line.location_id, client);
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_inventory_count_lines
            SET status = 'recount', counted_quantity = NULL, counted_by = NULL,
                counted_at = NULL, recount_requested_by = $1,
                recount_requested_at = NOW(), client_operation_id = NULL,
                payload_hash = NULL, updated_at = NOW()
          WHERE id = $2 RETURNING *`,
        [req.user.id, lineId]
      );
      if (session.status === 'submitted') {
        await client.query(
          `UPDATE restaurant_inventory_count_sessions
              SET status = 'in_progress', requires_approval = FALSE,
                  submitted_by = NULL, submitted_at = NULL, updated_at = NOW()
            WHERE id = $1`,
          [sessionId]
        );
      }
      await logInventoryAudit(client, audit(restaurant, 'count_recount_requested', 'count_session', sessionId, req,
        { lineId: Number(lineId), itemName: line.item_name }));
      return { line: updated };
    });
    res.json(result);
  } catch (err) { next(err); }
};

// Posting applies each line's variance delta to current on-hand, so stock
// received or used while counting is preserved. The whole session fails
// closed if any line would breach reservations or the expired/quarantined
// holdback; no partial posting, no silent clamp.
async function postCountSession(client, { restaurant, restaurantId, session, req }) {
  const { rows: lines } = await client.query(
    `SELECT * FROM restaurant_inventory_count_lines
      WHERE session_id = $1 AND restaurant_id = $2 AND status = 'counted'
      ORDER BY inventory_item_id ASC FOR UPDATE`,
    [session.id, restaurantId]
  );
  const posted = [];
  for (const line of lines) {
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
        WHERE i.id = $2 AND i.restaurant_id = $1 FOR UPDATE OF i`,
      [restaurantId, line.inventory_item_id]
    );
    if (!item || item.deleted_at || item.is_active === false) {
      throw new AppError(`Counted item ${line.item_name} is no longer active`, 409, 'count_item_inactive',
        { inventoryItemId: Number(line.inventory_item_id) });
    }
    await assertItemLocation(restaurant,req.user.id,item.location_id,client);
    if(item.last_counted_at && line.counted_at && new Date(item.last_counted_at)>=new Date(line.counted_at)) {
      throw new AppError('Another count posted since this line was counted; recount before posting',409,'count_post_conflict');
    }
    const current = Number(item.quantity) || 0;
    const variance = varianceForLine(line.expected_quantity, line.counted_quantity, session.tolerance_pct);
    const delta = variance.varianceQuantity;
    const after = round3(current + delta);
    const reserved = Number(item.reserved_quantity) || 0;
    const heldBack = round3((Number(item.expired_quantity) || 0) + (Number(item.quarantined_quantity) || 0));
    if (after < 0 || after < reserved || after < heldBack) {
      throw new AppError(
        `Posting the count for ${line.item_name} would breach reserved or held stock. Recount or disposition held stock first.`,
        409, 'count_post_conflict',
        { inventoryItemId: Number(line.inventory_item_id), quantityAfter: after, reservedQuantity: reserved, expiredOrQuarantinedQuantity: heldBack }
      );
    }
    if (delta < 0) {
      const usable = usableFromParts({
        quantity: current, lotQuantity: item.lot_quantity, usableLotQuantity: item.usable_lot_quantity,
      });
      if (round3(-delta) > usable) {
        throw new AppError(
          `Count shrinkage for ${line.item_name} exceeds usable stock. Write off expired or quarantined stock separately.`,
          409, 'insufficient_usable_stock',
          { inventoryItemId: Number(line.inventory_item_id), requestedQuantity: round3(-delta), usableQuantity: usable }
        );
      }
      if (Number(item.lot_quantity) > 0) {
        await consumeUsableLots(client, {
          restaurantId, inventoryItemId: line.inventory_item_id, quantity: round3(-delta),
          locationId: item.location_id,
          expectedLotQuantity: Math.min(round3(-delta), Number(item.usable_lot_quantity) || 0),
        });
      }
    }
    await client.query(
      `UPDATE restaurant_inventory_items
          SET quantity = $1, last_counted_at = NOW(), updated_at = NOW() WHERE id = $2`,
      [after, line.inventory_item_id]
    );
    if (delta > 0) {
      await createLot(client, {
        restaurantId, inventoryItemId: line.inventory_item_id,
        locationId: item.location_id, quantity: delta, receivedBy: req.user.id,
      });
    }
    const { rows: [adjustment] } = await client.query(
      `INSERT INTO restaurant_inventory_adjustments
         (restaurant_id, location_id, item_id, item_name, adjustment_type, quantity_delta,
          quantity_after, note, reason, adjusted_by, source_type, source_id)
       VALUES ($1,$2,$3,$4,'count',$5,$6,$7,'count_session',$8,'count_session',$9)
       RETURNING id`,
      [restaurantId, item.location_id, line.inventory_item_id, line.item_name, delta, after,
        `Count session ${session.id}: expected ${line.expected_quantity}, counted ${line.counted_quantity}.`,
        req.user.id, session.id]
    );
    await client.query(
      `UPDATE restaurant_inventory_count_lines
          SET status = 'posted', adjustment_id = $1, updated_at = NOW() WHERE id = $2`,
      [adjustment.id, line.id]
    );
    await syncMappedMenuAvailability(client, restaurantId, {
      inventoryItemId: line.inventory_item_id, locationId: item.location_id,
      apply: true, createdBy: req.user.id,
    });
    posted.push({
      lineId: Number(line.id), inventoryItemId: Number(line.inventory_item_id),
      itemName: line.item_name, varianceQuantity: delta, quantityAfter: after,
    });
  }
  const { rows: [updated] } = await client.query(
    `UPDATE restaurant_inventory_count_sessions
        SET status = 'posted', posted_by = $1, posted_at = NOW(), updated_at = NOW()
      WHERE id = $2 RETURNING *`,
    [req.user.id, session.id]
  );
  await logInventoryAudit(client, audit(restaurant, 'count_session_posted', 'count_session', session.id, req,
    { postedLines: posted.length, lines: posted }));
  return { session: updated, posted };
}

exports.submitCountSession = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, UPDATE);
    const sessionId = parsePositiveInt(req.params.sessionId);
    const result = await withTransaction(pool, async (client) => {
      const { rows: [session] } = await client.query(
        `SELECT * FROM restaurant_inventory_count_sessions WHERE id = $1 AND restaurant_id = $2 FOR UPDATE`,
        [sessionId, restaurantId]
      );
      if (!session) throw new AppError('Count session not found', 404, 'count_session_not_found');
      if (session.status !== 'in_progress') {
        throw new AppError('This count session is not open for submission', 409, 'count_session_closed');
      }
      const { rows: lines } = await client.query(
        `SELECT * FROM restaurant_inventory_count_lines
          WHERE session_id = $1 AND restaurant_id = $2 ORDER BY id ASC FOR UPDATE`,
        [sessionId, restaurantId]
      );
      for (const line of lines) {
        await assertItemLocation(restaurant, req.user.id, line.location_id, client);
      }
      const uncounted = lines.filter((l) => l.status !== 'counted');
      if (uncounted.length) {
        throw new AppError('Every line must be counted before submission', 422, 'count_incomplete',
          { uncountedLineIds: uncounted.map((l) => Number(l.id)) });
      }
      const beyond = lines.filter((l) => varianceForLine(
        l.expected_quantity, l.counted_quantity, session.tolerance_pct
      ).beyondTolerance);
      const requiresApproval = beyond.length > 0;
      const { rows: [submitted] } = await client.query(
        `UPDATE restaurant_inventory_count_sessions
            SET status = 'submitted', requires_approval = $1,
                submitted_by = $2, submitted_at = NOW(), updated_at = NOW()
          WHERE id = $3 RETURNING *`,
        [requiresApproval, req.user.id, sessionId]
      );
      await logInventoryAudit(client, audit(restaurant, 'count_session_submitted', 'count_session', sessionId, req,
        { lineCount: lines.length, beyondToleranceLineIds: beyond.map((l) => Number(l.id)), requiresApproval }));
      if (requiresApproval) return { session: submitted, posted: null, requiresApproval: true };
      const postedResult = await postCountSession(client, { restaurant, restaurantId, session: submitted, req });
      return { ...postedResult, requiresApproval: false };
    });
    res.json(result);
  } catch (err) { next(err); }
};

exports.approveCountSession = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, MANAGE);
    const sessionId = parsePositiveInt(req.params.sessionId);
    const result = await withTransaction(pool, async (client) => {
      const { rows: [session] } = await client.query(
        `SELECT * FROM restaurant_inventory_count_sessions WHERE id = $1 AND restaurant_id = $2 FOR UPDATE`,
        [sessionId, restaurantId]
      );
      if (!session) throw new AppError('Count session not found', 404, 'count_session_not_found');
      await assertCountScope(client,restaurant,req.user.id,session);
      if (session.status === 'posted') return { session, posted: [], replayed: true };
      if (session.status !== 'submitted') {
        throw new AppError('Only a submitted count session can be approved', 409, 'count_session_not_submitted');
      }
      const { rows: [approved] } = await client.query(
        `UPDATE restaurant_inventory_count_sessions
            SET status = 'approved', approved_by = $1, approved_at = NOW(), updated_at = NOW()
          WHERE id = $2 RETURNING *`,
        [req.user.id, sessionId]
      );
      await logInventoryAudit(client, audit(restaurant, 'count_session_approved', 'count_session', sessionId, req, {}));
      const postedResult = await postCountSession(client, { restaurant, restaurantId, session: approved, req });
      return { ...postedResult, replayed: false };
    });
    res.json(result);
  } catch (err) { next(err); }
};

exports.cancelCountSession = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, MANAGE);
    const sessionId = parsePositiveInt(req.params.sessionId);
    const session=await withTransaction(pool,async client=>{
      const {rows:[existing]}=await client.query('SELECT * FROM restaurant_inventory_count_sessions WHERE id=$1 AND restaurant_id=$2 FOR UPDATE',[sessionId,restaurantId]);
      if(!existing)throw new AppError('Open count session not found',404,'count_session_not_found');
      await assertCountScope(client,restaurant,req.user.id,existing);
      const { rows: [session] } = await client.query(
      `UPDATE restaurant_inventory_count_sessions
          SET status = 'cancelled', cancelled_by = $1, cancelled_at = NOW(), updated_at = NOW()
        WHERE id = $2 AND restaurant_id = $3 AND status IN ('in_progress', 'submitted')
        RETURNING *`,
      [req.user.id, sessionId, restaurantId]
    );
    if (!session) throw new AppError('Open count session not found', 404, 'count_session_not_found');
    await logInventoryAudit(client, audit(restaurant, 'count_session_cancelled', 'count_session', sessionId, req, {}));
      return session;
    });
    res.json({ session });
  } catch (err) { next(err); }
};

// ── Expiry safety ───────────────────────────────────────────────────────────

exports.expiryWatchlist = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, VIEW);
    const horizonDays = Math.min(90, Math.max(1, Number.parseInt(req.query.horizonDays, 10) || 7));
    const scope = scopeClause(restaurant.locationScope, 'i', 3);
    const { rows: [summaryRow] } = await pool.query(
      `SELECT COUNT(*) FILTER (WHERE l.expires_at <= NOW())::int AS expired_lots,
              COALESCE(SUM(l.quantity) FILTER (WHERE l.expires_at <= NOW()), 0) AS expired_quantity,
              COUNT(*) FILTER (WHERE l.expires_at > NOW())::int AS expiring_lots,
              COUNT(*)::int AS total_lots
         FROM restaurant_inventory_lots l
         JOIN restaurant_inventory_items i
           ON i.id = l.inventory_item_id AND i.restaurant_id = l.restaurant_id
        WHERE l.restaurant_id = $1 AND l.quantity > 0 AND l.status <> 'written_off'
          AND i.is_active = TRUE AND i.deleted_at IS NULL
          AND l.expires_at IS NOT NULL
          AND l.expires_at <= NOW() + ($2 || ' days')::interval${scope.sql}`,
      [restaurantId, horizonDays, ...scope.values]
    );
    const { rows } = await pool.query(
      `SELECT l.id AS lot_id, l.inventory_item_id, i.name AS item_name, i.unit,
              i.location_id, l.lot_number, l.quantity, l.expires_at, l.status,
              (l.expires_at <= NOW()) AS is_expired,
              FLOOR(EXTRACT(EPOCH FROM (l.expires_at - NOW())) / 86400)::int AS days_until_expiry
         FROM restaurant_inventory_lots l
         JOIN restaurant_inventory_items i
           ON i.id = l.inventory_item_id AND i.restaurant_id = l.restaurant_id
        WHERE l.restaurant_id = $1 AND l.quantity > 0 AND l.status <> 'written_off'
          AND i.is_active = TRUE AND i.deleted_at IS NULL
          AND l.expires_at IS NOT NULL
          AND l.expires_at <= NOW() + ($2 || ' days')::interval${scope.sql}
        ORDER BY l.expires_at ASC, i.name ASC
        LIMIT 300`,
      [restaurantId, horizonDays, ...scope.values]
    );
    res.json({
      horizonDays,
      lots: rows,
      truncated: (Number(summaryRow?.total_lots) || 0) > rows.length,
      summary: {
        expiredLots: Number(summaryRow?.expired_lots) || 0,
        expiredQuantity: round3(summaryRow?.expired_quantity),
        expiringLots: Number(summaryRow?.expiring_lots) || 0,
      },
    });
  } catch (err) { next(err); }
};

// Manager disposition of expired stock in bulk. Each lot keeps its own
// ledger write-off; reserved stock is never taken; nothing is clamped.
exports.writeOffExpired = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, MANAGE);
    const reason = text(req.body.reason, 120) || 'expired';
    if(req.body.lotIds!==undefined&&(!Array.isArray(req.body.lotIds)||!req.body.lotIds.length||req.body.lotIds.length>200||req.body.lotIds.some(v=>!parsePositiveInt(v))))throw new AppError('Select 1–200 valid expired lots',400,'validation_failed');
    const lotIds = Array.isArray(req.body.lotIds) ? [...new Set(req.body.lotIds.map(v=>parsePositiveInt(v)))] : null;
    const result = await withTransaction(pool, async (client) => {
      const params = [restaurantId];
      let where = `l.restaurant_id = $1 AND l.quantity > 0 AND l.status <> 'written_off'
                   AND l.expires_at IS NOT NULL AND l.expires_at <= NOW()
                   AND i.is_active = TRUE AND i.deleted_at IS NULL
                   AND NOT EXISTS (
                     SELECT 1 FROM restaurant_inventory_recall_lots rl
                      JOIN restaurant_inventory_recalls r ON r.id = rl.recall_id
                      WHERE rl.lot_id = l.id AND rl.disposition = 'held'
                        AND r.status IN ('open', 'contained')
                   )`;
      if (lotIds && lotIds.length) { params.push(lotIds); where += ` AND l.id = ANY($${params.length}::bigint[])`; }
      const scope = scopeClause(restaurant.locationScope, 'i', params.length + 1);
      where += scope.sql; params.push(...scope.values);
      const { rows: lots } = await client.query(
        `SELECT l.*, i.name AS item_name, i.location_id AS item_location_id
           FROM restaurant_inventory_lots l
           JOIN restaurant_inventory_items i
             ON i.id = l.inventory_item_id AND i.restaurant_id = l.restaurant_id
          WHERE ${where}
          ORDER BY l.inventory_item_id ASC, l.expires_at ASC
          LIMIT 200 FOR UPDATE OF l, i`,
        params
      );
      const writtenOff = [];
      for (const lot of lots) {
        const { rows: [item] } = await client.query(
          `SELECT * FROM restaurant_inventory_items WHERE id = $1 AND restaurant_id = $2`,
          [lot.inventory_item_id, restaurantId]
        );
        const onHand = Number(item.quantity) || 0;
        const ledgerQuantity = round3(Math.min(Number(lot.quantity), Math.max(0, onHand)));
        const after = round3(onHand - ledgerQuantity);
        await client.query(
          `UPDATE restaurant_inventory_lots
              SET quantity = 0, status = 'written_off', written_off_at = NOW(),
                  written_off_by = $1, updated_at = NOW() WHERE id = $2`,
          [req.user.id, lot.id]
        );
        await client.query(
          `UPDATE restaurant_inventory_items SET quantity = $1, updated_at = NOW() WHERE id = $2`,
          [after, item.id]
        );
        await client.query(
          `INSERT INTO restaurant_inventory_adjustments
             (restaurant_id, location_id, item_id, item_name, adjustment_type, quantity_delta,
              quantity_after, note, reason, adjusted_by, source_type, source_id)
           VALUES ($1,$2,$3,$4,'write_off',$5,$6,$7,$8,$9,'expired_lot',$10)`,
          [restaurantId, item.location_id, item.id, lot.item_name, -ledgerQuantity, after,
            `Expired lot ${lot.lot_number || lot.id} written off from the expiry watchlist.`,
            reason, req.user.id, lot.id]
        );
        await syncMappedMenuAvailability(client, restaurantId, {
          inventoryItemId: item.id, locationId: item.location_id, apply: true, createdBy: req.user.id,
        });
        writtenOff.push({
          lotId: Number(lot.id), inventoryItemId: Number(item.id),
          itemName: lot.item_name, quantity: ledgerQuantity,
        });
      }
      await logInventoryAudit(client, audit(restaurant, 'expired_lots_written_off', 'inventory', null, req,
        { reason, lots: writtenOff }));
      return { writtenOff };
    });
    res.json(result);
  } catch (err) { next(err); }
};

// ── Recall depth ────────────────────────────────────────────────────────────

exports.createRecall = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, UPDATE);
    const title = text(req.body.title, 200);
    if (!title) throw new AppError('Validation failed', 400, 'validation_failed', { title: 'Title is required' });
    const source = ['supplier_notice', 'internal', 'authority', 'other'].includes(req.body.source)
      ? req.body.source : 'internal';
    const lotNumber = text(req.body.lotNumber, 120);
    const itemId = parsePositiveInt(req.body.inventoryItemId);
    const supplierId = parsePositiveInt(req.body.supplierId);
    if (!lotNumber && !itemId) {
      throw new AppError('Validation failed', 400, 'validation_failed',
        { lotNumber: 'A lot number or an inventory item is required to scope a recall' });
    }
    const reason = text(req.body.reason, 1000);
    const clientOperationId = operationId(req.body.clientOperationId);
    const hash = payloadHash({ title, source, lotNumber: canonicalText(lotNumber, 120), itemId, supplierId, reason: canonicalText(reason) });
    const result = await withTransaction(pool, async (client) => {
      if (clientOperationId) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
          [`inventory-recall:${restaurantId}:${clientOperationId}`]);
        const { rows: [existing] } = await client.query(
          `SELECT * FROM restaurant_inventory_recalls WHERE restaurant_id = $1 AND client_operation_id = $2`,
          [restaurantId, clientOperationId]
        );
        if (existing) {
          await assertRecallScope(client,restaurant,req.user.id,existing.id,restaurantId);
          if (!existing.payload_hash || existing.payload_hash !== hash) {
            throw new AppError('Recall retry payload does not match the recorded operation', 409, 'idempotency_conflict');
          }
          return { recall: existing, replayed: true };
        }
      }
      if (supplierId) {
        const { rows: [supplier] } = await client.query(
          `SELECT id FROM restaurant_inventory_suppliers WHERE id = $1 AND restaurant_id = $2`,
          [supplierId, restaurantId]
        );
        if (!supplier) throw new AppError('Supplier not found', 404, 'inventory_supplier_not_found');
      }
      if (itemId) {
        const { rows: [scopedItem] } = await client.query(
          `SELECT id, location_id FROM restaurant_inventory_items
            WHERE id = $1 AND restaurant_id = $2 AND deleted_at IS NULL`,
          [itemId, restaurantId]
        );
        if (!scopedItem) throw new AppError('Item not found', 404, 'inventory_item_not_found');
        await assertItemLocation(restaurant, req.user.id, scopedItem.location_id, client);
      }
      const params = [restaurantId];
      let where = `l.restaurant_id = $1 AND l.status <> 'written_off'
                   AND i.is_active = TRUE AND i.deleted_at IS NULL`;
      if (lotNumber) { params.push(lotNumber); where += ` AND LOWER(l.lot_number) = LOWER($${params.length})`; }
      if (itemId) { params.push(itemId); where += ` AND l.inventory_item_id = $${params.length}`; }
      // Use lot receipt provenance, not an item's current supplier setting.
      if(supplierId){params.push(supplierId);where+=` AND (receipt.supplier_id=$${params.length} OR receipt.supplier_id IS NULL)`;}
      const scope = scopeClause(restaurant.locationScope, 'i', params.length + 1);
      where += scope.sql; params.push(...scope.values);
      const { rows: lots } = await client.query(
        `SELECT l.*, i.name AS item_name, i.location_id AS item_location_id, receipt.supplier_id AS receipt_supplier_id
           FROM restaurant_inventory_lots l
           JOIN restaurant_inventory_items i
             ON i.id = l.inventory_item_id AND i.restaurant_id = l.restaurant_id
           LEFT JOIN restaurant_inventory_receipts receipt ON receipt.id=l.receipt_id AND receipt.restaurant_id=l.restaurant_id
          WHERE ${where}
          ORDER BY l.inventory_item_id ASC, l.id ASC
          LIMIT 501 FOR UPDATE OF l`,
        params
      );
      if(lots.length>500)throw new AppError('Recall exceeds 500 matching lots; divide scope before declaring containment',422,'recall_scope_too_large');
      if(supplierId&&lots.some(l=>!l.receipt_supplier_id))throw new AppError('Matching lots have unknown supplier provenance; review scope',409,'recall_supplier_unknown');
      if (!lots.length) {
        // Fail closed: a typo must not create a recall that contains nothing.
        throw new AppError('No lots match this recall scope', 422, 'recall_no_matching_lots');
      }
      const { rows: [recall] } = await client.query(
        `INSERT INTO restaurant_inventory_recalls
           (restaurant_id, title, reason, source, supplier_id, inventory_item_id,
            lot_number, status, created_by, client_operation_id, payload_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'open',$8,$9,$10) RETURNING *`,
        [restaurantId, title, reason, source, supplierId, itemId, lotNumber,
          req.user.id, clientOperationId, hash]
      );
      let heldQuantity = 0;
      const affectedItems = new Map();
      for (const lot of lots) {
        const quantity = Number(lot.quantity) || 0;
        const wasQuarantined = lot.status === 'quarantined';
        if (lot.status === 'active' && quantity > 0) {
          await client.query(
            `UPDATE restaurant_inventory_lots
                SET status = 'quarantined', quarantine_reason = $1,
                    quarantined_at = NOW(), quarantined_by = $2, updated_at = NOW()
              WHERE id = $3`,
            [`Recall ${recall.id}: ${title}`, req.user.id, lot.id]
          );
          heldQuantity = round3(heldQuantity + quantity);
          affectedItems.set(Number(lot.inventory_item_id), lot.item_location_id);
        }
        await client.query(
          `INSERT INTO restaurant_inventory_recall_lots
             (restaurant_id, recall_id, lot_id, inventory_item_id, item_name,
              lot_number, quantity_at_hold, was_quarantined, disposition)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [restaurantId, recall.id, lot.id, lot.inventory_item_id, lot.item_name,
            lot.lot_number, quantity, wasQuarantined,
            quantity > 0 ? 'held' : 'consumed']
        );
      }
      for (const [affectedItemId, locationId] of affectedItems) {
        await syncMappedMenuAvailability(client, restaurantId, {
          inventoryItemId: affectedItemId, locationId, apply: true, createdBy: req.user.id,
        });
      }
      const { rows: [contained] } = await client.query(
        `UPDATE restaurant_inventory_recalls SET status = 'contained', updated_at = NOW()
          WHERE id = $1 RETURNING *`,
        [recall.id]
      );
      await logInventoryAudit(client, audit(restaurant, 'recall_created', 'recall', recall.id, req,
        { title, source, lotNumber, itemId, lotCount: lots.length, heldQuantity }, clientOperationId));
      return { recall: contained, lotCount: lots.length, heldQuantity, replayed: false };
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (err) { next(err); }
};

exports.listRecalls = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, VIEW);
    const assigned=restaurant.locationScope?.mode==='assigned';
    const { rows } = await pool.query(
      `SELECT r.*,
              COUNT(rl.id)::int AS lot_count,
              COUNT(rl.id) FILTER (WHERE rl.disposition = 'held')::int AS held_count,
              COALESCE(SUM(rl.quantity_at_hold) FILTER (WHERE rl.disposition = 'held'), 0) AS held_quantity
         FROM restaurant_inventory_recalls r
         LEFT JOIN restaurant_inventory_recall_lots rl ON rl.recall_id = r.id
         LEFT JOIN restaurant_inventory_items i ON i.id=rl.inventory_item_id AND i.restaurant_id=r.restaurant_id
        WHERE r.restaurant_id = $1 ${assigned?'AND i.location_id=ANY($2::bigint[])':''}
        GROUP BY r.id ORDER BY r.created_at DESC LIMIT 100`,
      [restaurantId,...(assigned?[restaurant.locationScope.location_ids]:[])]
    );
    res.json({ recalls: rows });
  } catch (err) { next(err); }
};

exports.getRecall = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, VIEW);
    const recallId = parsePositiveInt(req.params.recallId);
    const { rows: [recall] } = await pool.query(
      `SELECT * FROM restaurant_inventory_recalls WHERE id = $1 AND restaurant_id = $2`,
      [recallId, restaurantId]
    );
    if (!recall) throw new AppError('Recall not found', 404, 'recall_not_found');
    const lotScope = scopeClause(restaurant.locationScope, 'i', 3);
    const { rows: lots } = await pool.query(
      `SELECT rl.*, l.quantity AS lot_quantity, l.status AS lot_status,
              l.expires_at, i.unit, i.location_id
         FROM restaurant_inventory_recall_lots rl
         JOIN restaurant_inventory_lots l ON l.id = rl.lot_id
         JOIN restaurant_inventory_items i ON i.id = rl.inventory_item_id
        WHERE rl.recall_id = $1 AND rl.restaurant_id = $2${lotScope.sql}
        ORDER BY rl.item_name ASC, rl.lot_id ASC`,
      [recallId, restaurantId, ...lotScope.values]
    );
    if (restaurant.locationScope?.mode === 'assigned' && !lots.length) {
      throw new AppError('Recall not found', 404, 'recall_not_found');
    }
    // Lot-to-order trace: which orders consumed recalled stock. Order ids
    // and status only; customer contact details never ride along.
    const { rows: trace } = await pool.query(
      `SELECT c.lot_id, c.inventory_item_id, c.food_order_id, c.quantity,
              c.created_at, o.status AS order_status, o.fulfillment_type,
              o.created_at AS order_created_at
         FROM restaurant_inventory_lot_consumptions c
         JOIN restaurant_inventory_recall_lots rl
           ON rl.lot_id = c.lot_id AND rl.recall_id = $1
         LEFT JOIN food_orders o
           ON o.id = c.food_order_id AND o.restaurant_id = c.restaurant_id
        WHERE c.restaurant_id = $2 AND c.lot_id = ANY($3::bigint[])
        ORDER BY c.created_at DESC LIMIT 500`,
      [recallId, restaurantId, lots.map((l) => l.lot_id)]
    );
    res.json({ recall, lots, trace });
  } catch (err) { next(err); }
};

exports.dispositionRecallLot = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, MANAGE);
    const recallId = parsePositiveInt(req.params.recallId);
    const lotId = parsePositiveInt(req.params.lotId);
    const action = req.body.action === 'release' ? 'released'
      : req.body.action === 'write_off' ? 'written_off' : null;
    if (!action) {
      throw new AppError('Validation failed', 400, 'validation_failed', { action: 'Must be release or write_off' });
    }
    const note = text(req.body.note, 1000);
    const result = await withTransaction(pool, async (client) => {
      const { rows: [recall] } = await client.query(
        `SELECT * FROM restaurant_inventory_recalls WHERE id = $1 AND restaurant_id = $2 FOR UPDATE`,
        [recallId, restaurantId]
      );
      if (!recall) throw new AppError('Recall not found', 404, 'recall_not_found');
      if (recall.status === 'closed' || recall.status === 'cancelled') {
        throw new AppError('This recall is closed', 409, 'recall_closed');
      }
      const { rows: [recallLot] } = await client.query(
        `SELECT * FROM restaurant_inventory_recall_lots
          WHERE recall_id = $1 AND lot_id = $2 AND restaurant_id = $3 FOR UPDATE`,
        [recallId, lotId, restaurantId]
      );
      if (!recallLot) throw new AppError('Recall lot not found', 404, 'recall_lot_not_found');
      const { rows: [item] } = await client.query(
        `SELECT * FROM restaurant_inventory_items
          WHERE id = $1 AND restaurant_id = $2 FOR UPDATE`,
        [recallLot.inventory_item_id, restaurantId]
      );
      if (!item) throw new AppError('Item not found', 404, 'inventory_item_not_found');
      await assertItemLocation(restaurant, req.user.id, item.location_id, client);
      if(recallLot.disposition!=='held'){
        if(recallLot.disposition!==action)throw new AppError('Recall lot already had a different disposition',409,'recall_disposition_conflict');
        return {recallLot,replayed:true};
      }
      const { rows: [lot] } = await client.query(
        `SELECT * FROM restaurant_inventory_lots WHERE id = $1 AND restaurant_id = $2 FOR UPDATE`,
        [lotId, restaurantId]
      );
      if (action === 'released') {
        if (lot.expires_at && new Date(lot.expires_at).getTime() <= Date.now()) {
          throw new AppError('Expired stock cannot be released from a recall hold. Write it off instead.',
            409, 'inventory_lot_expired', { expiresAt: lot.expires_at });
        }
        // Other live recalls retain quarantine; previously quarantined
        // stock remains held for the independent disposition.
        const {rows:[other]}=await client.query(`SELECT 1 FROM restaurant_inventory_recall_lots rl JOIN restaurant_inventory_recalls r ON r.id=rl.recall_id
          WHERE rl.lot_id=$1 AND rl.recall_id<>$2 AND rl.disposition='held' AND r.status IN ('open','contained') LIMIT 1`,[lotId,recallId]);
        if(!other&&!recallLot.was_quarantined) await client.query(
          `UPDATE restaurant_inventory_lots
              SET status = 'active', quarantine_reason = NULL, quarantined_at = NULL,
                  quarantined_by = NULL, updated_at = NOW()
            WHERE id = $1 AND status = 'quarantined'`,
          [lotId]
        );
      } else {
        const onHand = Number(item.quantity) || 0;
        const ledgerQuantity = round3(Math.min(Number(lot.quantity) || 0, Math.max(0, onHand)));
        const after = round3(onHand - ledgerQuantity);
        await client.query(
          `UPDATE restaurant_inventory_lots
              SET quantity = 0, status = 'written_off', written_off_at = NOW(),
                  written_off_by = $1, updated_at = NOW() WHERE id = $2`,
          [req.user.id, lotId]
        );
        await client.query(
          `UPDATE restaurant_inventory_items SET quantity = $1, updated_at = NOW() WHERE id = $2`,
          [after, item.id]
        );
        await client.query(
          `INSERT INTO restaurant_inventory_adjustments
             (restaurant_id, location_id, item_id, item_name, adjustment_type, quantity_delta,
              quantity_after, note, reason, adjusted_by, source_type, source_id)
           VALUES ($1,$2,$3,$4,'write_off',$5,$6,$7,'recall',$8,'recall',$9)`,
          [restaurantId, item.location_id, item.id, recallLot.item_name, -ledgerQuantity, after,
            note || `Recall ${recallId} lot ${lot.lot_number || lotId} written off.`,
            req.user.id, recallId]
        );
      }
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_inventory_recall_lots
            SET disposition = $1, disposition_by = $2, disposition_at = NOW(),
                disposition_note = $3
          WHERE id = $4 RETURNING *`,
        [action, req.user.id, note, recallLot.id]
      );
      await syncMappedMenuAvailability(client, restaurantId, {
        inventoryItemId: item.id, locationId: item.location_id, apply: true, createdBy: req.user.id,
      });
      await logInventoryAudit(client, audit(restaurant, 'recall_lot_dispositioned', 'recall', recallId, req,
        { lotId: Number(lotId), action, itemName: recallLot.item_name }));
      return { recallLot: updated, replayed: false };
    });
    res.json(result);
  } catch (err) { next(err); }
};

exports.closeRecall = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, MANAGE);
    const recallId = parsePositiveInt(req.params.recallId);
    const result = await withTransaction(pool, async (client) => {
      const { rows: [recall] } = await client.query(
        `SELECT * FROM restaurant_inventory_recalls WHERE id = $1 AND restaurant_id = $2 FOR UPDATE`,
        [recallId, restaurantId]
      );
      if (!recall) throw new AppError('Recall not found', 404, 'recall_not_found');
      await assertRecallScope(client,restaurant,req.user.id,recallId,restaurantId);
      if (recall.status === 'closed') return { recall, replayed: true };
      const { rows: [{ held }] } = await client.query(
        `SELECT COUNT(*)::int AS held FROM restaurant_inventory_recall_lots
          WHERE recall_id = $1 AND disposition = 'held'`,
        [recallId]
      );
      if (held > 0) {
        throw new AppError('Every held lot must be released or written off before closing this recall',
          409, 'recall_lots_held', { heldLots: held });
      }
      const { rows: [closed] } = await client.query(
        `UPDATE restaurant_inventory_recalls
            SET status = 'closed', closed_by = $1, closed_at = NOW(), updated_at = NOW()
          WHERE id = $2 RETURNING *`,
        [req.user.id, recallId]
      );
      await logInventoryAudit(client, audit(restaurant, 'recall_closed', 'recall', recallId, req, {}));
      return { recall: closed, replayed: false };
    });
    res.json(result);
  } catch (err) { next(err); }
};

// ── Replenishment intelligence ──────────────────────────────────────────────

async function loadSuggestions(client, { restaurant, restaurantId, windowDays, itemIds = null }) {
  const params = [restaurantId, windowDays];
  let where = 'i.restaurant_id = $1 AND i.is_active = TRUE AND i.deleted_at IS NULL';
  if (itemIds && itemIds.length) { params.push(itemIds); where += ` AND i.id = ANY($${params.length}::bigint[])`; }
  const scope = scopeClause(restaurant.locationScope, 'i', params.length + 1);
  where += scope.sql; params.push(...scope.values);
  const usable = usableQuantitySql('i', 'lots');
  const { rows } = await client.query(
    `SELECT i.id, i.name, i.unit, i.location_id, i.supplier_id, i.supplier_name,
            i.reorder_point, i.par_level, i.lead_time_days,
            GREATEST(0, ${usable} - COALESCE(reserved.quantity, 0)) AS available_quantity,
            COALESCE(usage.usage_quantity, 0) AS usage_quantity,
            COALESCE(usage.waste_quantity, 0) AS waste_quantity,
            COALESCE(usage.active_days, 0) AS usage_active_days,
            COALESCE(open_requests.on_order_quantity, 0) AS on_order_quantity,
            COALESCE(open_requests.open_count, 0) AS open_request_count
       FROM restaurant_inventory_items i
       LEFT JOIN restaurant_inventory_suppliers sup
         ON sup.id = i.supplier_id AND sup.restaurant_id = i.restaurant_id
        AND sup.is_active = TRUE AND sup.status = 'active'
       LEFT JOIN ${lotTotalsSubquery('$1')} lots ON lots.inventory_item_id = i.id
       LEFT JOIN (
         SELECT inventory_item_id, SUM(quantity) AS quantity
           FROM restaurant_inventory_order_reservations
          WHERE restaurant_id = $1 AND status = 'reserved'
            AND (expires_at IS NULL OR expires_at > NOW())
          GROUP BY inventory_item_id
       ) reserved ON reserved.inventory_item_id = i.id
       LEFT JOIN (
         SELECT item_id,
                SUM(-quantity_delta) FILTER (WHERE adjustment_type = 'usage') AS usage_quantity,
                SUM(-quantity_delta) FILTER (WHERE adjustment_type = 'waste') AS waste_quantity,
                COUNT(DISTINCT DATE(created_at)) FILTER (WHERE adjustment_type = 'usage')::int AS active_days
           FROM restaurant_inventory_adjustments
          WHERE restaurant_id = $1 AND item_id IS NOT NULL
            AND adjustment_type IN ('usage', 'waste') AND quantity_delta < 0
            AND created_at >= NOW() - ($2 || ' days')::interval
          GROUP BY item_id
       ) usage ON usage.item_id = i.id
       LEFT JOIN (
         SELECT inventory_item_id,
                SUM(GREATEST(0, requested_quantity - COALESCE(received_quantity, 0))) AS on_order_quantity,
                COUNT(*)::int AS open_count
           FROM restaurant_inventory_purchase_requests
          WHERE restaurant_id = $1 AND inventory_item_id IS NOT NULL
            AND status IN ('pending', 'approved', 'ordered', 'partially_received')
          GROUP BY inventory_item_id
       ) open_requests ON open_requests.inventory_item_id = i.id
      WHERE ${where}
      ORDER BY i.name ASC LIMIT 301`,
    params
  );
  const truncated = rows.length > 300;
  const suggestions = rows.slice(0, 300).map((row) => ({
    inventoryItemId: Number(row.id),
    name: row.name,
    unit: row.unit,
    locationId: row.location_id == null ? null : Number(row.location_id),
    supplierId: row.supplier_id == null ? null : Number(row.supplier_id),
    supplierName: row.supplier_name,
    reorderPoint: Number(row.reorder_point) || 0,
    parLevel: Number(row.par_level) || 0,
    openRequestCount: Number(row.open_request_count) || 0,
    basis: replenishmentBasis({
      availableQuantity: row.available_quantity,
      onOrderQuantity: row.on_order_quantity,
      usageQuantity: row.usage_quantity,
      wasteQuantity: row.waste_quantity,
      usageActiveDays: row.usage_active_days,
      windowDays,
      leadTimeDays: row.lead_time_days == null ? 3 : Number(row.lead_time_days),
      reorderPoint: row.reorder_point,
      parLevel: row.par_level,
    }),
  }));
  return { suggestions, truncated };
}

exports.replenishmentSuggestions = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, VIEW);
    const windowDays = Math.min(90, Math.max(7, Number.parseInt(req.query.windowDays, 10) || 28));
    const { suggestions, truncated } = await loadSuggestions(pool, { restaurant, restaurantId, windowDays });
    res.json({
      windowDays,
      truncated,
      suggestions: suggestions.filter((s) => s.basis.needsOrder || s.basis.dailyUsage > 0),
    });
  } catch (err) { next(err); }
};

// Draft-only: creates pending purchase requests carrying their basis.
// Items with an open request are skipped, never stacked.
exports.draftReplenishment = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, UPDATE);
    const windowDays = Math.min(90, Math.max(7, Number.parseInt(req.body.windowDays, 10) || 28));
    const itemIds = Array.isArray(req.body.itemIds)
      ? [...new Set(req.body.itemIds.map((v) => parsePositiveInt(v)).filter(Boolean))].slice(0, 100)
      : null;
    const result = await withTransaction(pool, async (client) => {
      const { suggestions } = await loadSuggestions(client, { restaurant, restaurantId, windowDays, itemIds });
      const created = [];
      const skipped = [];
      for (const suggestion of suggestions) {
        if (suggestion.openRequestCount > 0) {
          skipped.push({ inventoryItemId: suggestion.inventoryItemId, name: suggestion.name, reason: 'open_request_exists' });
          continue;
        }
        if (!suggestion.basis.needsOrder || suggestion.basis.suggestedQuantity <= 0) {
          skipped.push({ inventoryItemId: suggestion.inventoryItemId, name: suggestion.name, reason: 'no_need' });
          continue;
        }
        const { rows: [locked] } = await client.query(
          `SELECT id FROM restaurant_inventory_items
            WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND deleted_at IS NULL FOR UPDATE`,
          [suggestion.inventoryItemId, restaurantId]
        );
        if (!locked) {
          skipped.push({ inventoryItemId: suggestion.inventoryItemId, name: suggestion.name, reason: 'item_deleted' });
          continue;
        }
        const { rows: [existing] } = await client.query(
          `SELECT id FROM restaurant_inventory_purchase_requests
            WHERE restaurant_id = $1 AND inventory_item_id = $2
              AND status IN ('pending', 'approved', 'ordered', 'partially_received')
            LIMIT 1`,
          [restaurantId, suggestion.inventoryItemId]
        );
        if (existing) {
          skipped.push({ inventoryItemId: suggestion.inventoryItemId, name: suggestion.name, reason: 'open_request_exists' });
          continue;
        }
        const { rows: [request] } = await client.query(
          `INSERT INTO restaurant_inventory_purchase_requests
             (restaurant_id, location_id, item_name, requested_quantity, unit,
              supplier_name, supplier_id, status, requested_by, source,
              inventory_item_id, replenishment_basis)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8,'auto_reorder',$9,$10::jsonb)
           RETURNING *`,
          [restaurantId, suggestion.locationId, suggestion.name,
            suggestion.basis.suggestedQuantity, suggestion.unit || 'units',
            suggestion.supplierName, suggestion.supplierId, req.user.id,
            suggestion.inventoryItemId, JSON.stringify(suggestion.basis)]
        );
        await logInventoryAudit(client, audit(restaurant, 'replenishment_drafted', 'purchase_request', request.id, req,
          { itemName: suggestion.name, inventoryItemId: suggestion.inventoryItemId, basis: suggestion.basis }));
        created.push(request);
      }
      return { created, skipped };
    });
    res.json(result);
  } catch (err) { next(err); }
};

exports.updateDepthSettings = async (req, res, next) => {
  try {
    const { restaurantId, restaurant } = await restaurantFor(req);
    await requirePerm(req, restaurant, MANAGE);
    const itemId = parsePositiveInt(req.params.itemId);
    const parseDays = (value, field, min) => {
      if (value === undefined) return undefined;
      if (value === null || value === '') return null;
      const n = Number(value);
      if (!Number.isInteger(n) || n < min || n > 365) {
        throw new AppError('Validation failed', 400, 'validation_failed', { [field]: `Must be a whole number of days (${min}-365) or empty` });
      }
      return n;
    };
    const leadTimeDays = parseDays(req.body.leadTimeDays, 'leadTimeDays', 0);
    const countIntervalDays = parseDays(req.body.countIntervalDays, 'countIntervalDays', 1);
    if (leadTimeDays === undefined && countIntervalDays === undefined) {
      throw new AppError('Validation failed', 400, 'validation_failed', { leadTimeDays: 'Nothing to update' });
    }
    const result = await withTransaction(pool, async (client) => {
      const { rows: [item] } = await client.query(
        `SELECT id, location_id FROM restaurant_inventory_items
          WHERE id = $1 AND restaurant_id = $2 AND deleted_at IS NULL FOR UPDATE`,
        [itemId, restaurantId]
      );
      if (!item) throw new AppError('Item not found', 404, 'inventory_item_not_found');
      await assertItemLocation(restaurant, req.user.id, item.location_id, client);
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_inventory_items
            SET lead_time_days = CASE WHEN $3::boolean THEN $4 ELSE lead_time_days END,
                count_interval_days = CASE WHEN $5::boolean THEN $6 ELSE count_interval_days END,
                updated_at = NOW()
          WHERE id = $1 AND restaurant_id = $2 RETURNING *`,
        [itemId, restaurantId, leadTimeDays !== undefined, leadTimeDays ?? null,
          countIntervalDays !== undefined, countIntervalDays ?? null]
      );
      await logInventoryAudit(client, audit(restaurant, 'inventory_depth_settings_updated', 'item', itemId, req,
        { leadTimeDays: updated.lead_time_days, countIntervalDays: updated.count_interval_days }));
      return { item: updated };
    });
    res.json(result);
  } catch (err) { next(err); }
};
