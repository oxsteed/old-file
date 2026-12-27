'use strict';

const { userContactRead: contactRead } = require('../security/userContactRead');
const INVENTORY_AUDIT_CONTACT = [{ alias: 'u', prefix: 'audit_actor', fields: { email: 'actor_email' }, deleted: 'null' }];


const pool = require('../db');
const { safeTimezone, zonedParts } = require('../utils/foodOperatingHours');
const { AppError } = require('../middleware/errorHandler');
const { resolveRestaurantAccess } = require('../services/scopeModel');
const { withTransaction } = require('../utils/transaction');
const { syncMappedMenuAvailability } = require('../services/restaurantInventoryAvailabilityService');
const { getEffectivePermissions, hasAny } = require('../services/permissionsService');
const { logInventoryAudit } = require('../services/restaurantInventoryAuditService');
const { replayOperation, recordOperationReplay } = require('../services/restaurantInventoryReplayService');
const { assertScopedLocation } = require('../services/restaurantStoreBoundary');
const { getLocationScope, assertLocationAccess } = require('../services/restaurantLocationAccessService');
const {
  lotTotalsSubquery, usableQuantitySql, reservedQuantitySubquery,
  availableQuantitySql, round3, payloadHash, getStockBreakdown, createLot,
  parseLotExpiryValue, canonicalQuantity, canonicalText,
} = require('../services/restaurantInventoryStockService');
const { minorUnitsPerMajor, minorUnitDecimals, isValidCurrencyCode } = require('../utils/currencyPrecision');

const AREA_TYPES = new Set(['dry_storage', 'walk_in_cooler', 'freezer', 'bar', 'packaging', 'receiving', 'prep', 'other']);
const SUPPLIER_STATUSES = new Set(['active', 'inactive', 'issue_reported']);
const TRANSFER_STATUSES = new Set(['pending', 'in_transit', 'partially_received', 'completed', 'cancelled']);
const INVOICE_MATCH_STATUSES = new Set(['unmatched', 'matched', 'exception']);
const { inventoryId: positiveInt, foodCostRange } = require('../services/restaurantInventoryValidation');
// Shared CSV cell sanitizer (ADM-152): neutralizes formula injection
// (leading =, +, -, @) on top of RFC 4180 quoting.
const { csvCell } = require('../utils/csv');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function text(value, max = 255) {
  if (value === undefined || value === null) return null;
  const normalized = String(value).trim();
  return normalized ? normalized.slice(0, max) : null;
}



function quantity(value, field = 'quantity') {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new AppError('Validation failed', 400, 'validation_failed', { [field]: 'Must be a non-negative number' });
  }
  return Math.round(number * 1000) / 1000;
}

// Phase 6 (gap 14): lot expiry is a calendar date (or timestamp). A past
// date is allowed at receipt time (the stock may already be short-dated);
// FEFO ordering, not a rejection, is what expiry drives. A date-only value
// means end of that day in the restaurant timezone.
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

// Money defaults to the restaurant's currency, never a hardcoded USD.
function restaurantCurrency(restaurant, supplied) {
  const code = String(supplied || restaurant?.currency_code || '').trim().toUpperCase();
  return isValidCurrencyCode(code) ? code : null;
}

function invoiceTotalCents(value, field = 'invoiceTotalCents') {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      [field]: 'Invoice total must be non-negative cents',
    });
  }
  return number;
}

// F-23: per-line receiving cost, recorded into the vendor price history.
function unitCostCents(value, field = 'unitCostCents') {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      [field]: 'Unit cost must be non-negative cents',
    });
  }
  return number;
}

function operationId(value) {
  if (value === undefined || value === null || value === '') return null;
  const normalized = String(value).trim();
  if (!UUID_RE.test(normalized)) {
    throw new AppError('Validation failed', 400, 'validation_failed', { clientOperationId: 'Must be a UUID' });
  }
  return normalized;
}

// Canonical restaurant access gate (scope report Area 4). This was the last
// local copy of the ownership CASE; the shared gate returns a superset of the
// columns it selected (fr.*, effective_role, membership_id) with the same 404.
async function restaurantAccess(userId, restaurantId) {
  if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  return resolveRestaurantAccess(userId, restaurantId);
}

function transferScopeClause(scope, parameterIndex) {
  return scope?.mode === 'assigned'
    ? { sql: ` AND (t.location_id = ANY($${parameterIndex}::bigint[]))`, values: [scope.location_ids] }
    : { sql: '', values: [] };
}

async function getTransferScope(restaurant, userId) {
  if (restaurant.effective_role === 'owner' || !restaurant.effective_membership_id) return null;
  return getLocationScope(restaurant, userId);
}

// WP-066: storage areas and suppliers are shared by every store of the
// restaurant (and an upsert overwrites the existing record), so creating or
// changing them needs all-store scope. A named responsible person must be the
// owner or an active member of this business.
async function requireAllStoreInventory(restaurant, userId) {
  const scope = await getTransferScope(restaurant, userId);
  if (scope?.mode === 'assigned') {
    throw new AppError('All-store access is required to change shared inventory records', 403, 'location_scope_forbidden');
  }
}
async function assertTeamUser(client, restaurant, userId) {
  if (!userId) return null;
  const { rows } = await client.query(
    `SELECT 1 FROM businesses b
      WHERE b.id = $2 AND (b.user_id::text = $1::text OR EXISTS (
        SELECT 1 FROM business_members bm WHERE bm.business_id = b.id AND bm.member_id::text = $1::text AND bm.status = 'active'))`,
    [String(userId), restaurant.business_id]);
  if (!rows.length) throw new AppError('Validation failed', 400, 'validation_failed', { responsibleUserId: 'Must be someone on this team' });
  return userId;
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

async function inventoryPermissions(userId, restaurant) {
  if (restaurant.effective_role === 'owner') {
    return { can_view: true, can_update: true, can_manage: true };
  }
  const result = await getEffectivePermissions({
    businessId: restaurant.business_id,
    userId,
    role: restaurant.effective_role,
    membershipId: restaurant.membership_id || null,
  });
  return {
    can_view: hasAny(result.permissions, VIEW_INVENTORY),
    can_update: hasAny(result.permissions, UPDATE_INVENTORY),
    can_manage: hasAny(result.permissions, MANAGE_INVENTORY),
  };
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

async function receiptWithLines(client, restaurantId, receiptId) {
  const { rows: [receipt] } = await client.query(
    `SELECT r.*, COALESCE(
       jsonb_agg(to_jsonb(l) ORDER BY l.id) FILTER (WHERE l.id IS NOT NULL), '[]'::jsonb
     ) AS lines
       FROM restaurant_inventory_receipts r
       LEFT JOIN restaurant_inventory_receipt_lines l
         ON l.receipt_id = r.id
        AND l.restaurant_id = r.restaurant_id
      WHERE r.restaurant_id = $1 AND r.id = $2
      GROUP BY r.id`,
    [restaurantId, receiptId]
  );
  return receipt || null;
}

// F-23: line-level three-way PO / receipt / invoice match. Each receipt
// line's receiving unit cost is compared against the linked purchase
// request's estimated unit cost; variances beyond the restaurant's
// tolerance (settings.inventory.priceVarianceToleranceBps, default 500 =
// 5%) are flagged. Lines are matched to the single-item PO by item name;
// unmatched lines report po_matched: false and no variance.
async function computeReceiptPriceVariances(db, { restaurant, receipt, purchaseRequestId }) {
  const empty = { variances: [], flagged: 0, tolerance_bps: 0 };
  const requestId = purchaseRequestId || receipt.purchase_request_id;
  if (!requestId) return empty;
  const { rows: [request] } = await db.query(
    `SELECT item_name, unit, estimated_unit_cost_cents, estimated_currency_code
       FROM restaurant_inventory_purchase_requests
      WHERE id = $1 AND restaurant_id = $2`,
    [requestId, restaurant.id]
  );
  if (!request || request.estimated_unit_cost_cents == null) return empty;
  const { rows: lines } = await db.query(
    `SELECT id, item_name, unit, unit_cost_cents
       FROM restaurant_inventory_receipt_lines
      WHERE receipt_id = $1 AND restaurant_id = $2
      ORDER BY id`,
    [receipt.id, restaurant.id]
  );
  const settings = restaurant.settings && typeof restaurant.settings === 'object' ? restaurant.settings : {};
  const inventorySettings = settings.inventory && typeof settings.inventory === 'object' ? settings.inventory : {};
  const toleranceBps = Math.max(0, Math.floor(Number(inventorySettings.priceVarianceToleranceBps ?? 500) || 0));
  // Unknown currency is never assumed to be the restaurant's: variance
  // is comparable only when both sides carry the same real code.
  const receiptCurrency = isValidCurrencyCode(receipt.invoice_currency_code)
    ? String(receipt.invoice_currency_code).trim().toUpperCase() : null;
  const estimateCurrency = isValidCurrencyCode(request.estimated_currency_code)
    ? String(request.estimated_currency_code).trim().toUpperCase() : null;
  const comparable = Boolean(receiptCurrency && estimateCurrency
    && estimateCurrency === receiptCurrency);
  const estimateCents = Number(request.estimated_unit_cost_cents);
  const requestName = String(request.item_name || '').trim().toLowerCase();
  const variances = lines.map((line) => {
    const poMatched = String(line.item_name || '').trim().toLowerCase() === requestName;
    const actualCents = line.unit_cost_cents == null ? null : Number(line.unit_cost_cents);
    const entry = {
      receipt_line_id: Number(line.id),
      item_name: line.item_name,
      po_matched: poMatched,
      estimated_unit_cost_cents: poMatched ? estimateCents : null,
      actual_unit_cost_cents: actualCents,
      currency_code: receiptCurrency,
      variance_bps: null,
      flagged: false,
    };
    if (poMatched && comparable && actualCents != null && estimateCents > 0) {
      const varianceBps = Math.round(((actualCents - estimateCents) / estimateCents) * 10000);
      entry.variance_bps = varianceBps;
      entry.flagged = Math.abs(varianceBps) > toleranceBps;
    }
    return entry;
  });
  return {
    variances,
    flagged: variances.filter((v) => v.flagged).length,
    tolerance_bps: toleranceBps,
  };
}


// Substitute-supplier receiving (Emile approved): a receipt whose supplier
// differs from the purchase request supplier, or that omits supplierId when
// the request names a supplier, is a variance. It proceeds only with
// inventory.manage approval and a recorded reason; the expected supplier,
// reason, and approver land on the receipt and in the audit trail.
function supplierMismatch(request, supplierId, supplierName) {
  if (!request) return null;
  if (request.supplier_id) {
    if (supplierId && Number(request.supplier_id) === Number(supplierId)) return null;
    return {
      expectedSupplierId: Number(request.supplier_id),
      expectedSupplierName: request.supplier_name || null,
      actualSupplierId: supplierId ? Number(supplierId) : null,
      actualSupplierName: supplierName || null,
      omittedSupplierId: !supplierId,
    };
  }
  if (request.supplier_name && supplierName
    && String(request.supplier_name).trim().toLowerCase()
      !== String(supplierName).trim().toLowerCase()) {
    return {
      expectedSupplierId: null,
      expectedSupplierName: request.supplier_name,
      actualSupplierId: supplierId ? Number(supplierId) : null,
      actualSupplierName: supplierName,
      omittedSupplierId: false,
    };
  }
  return null;
}

function substituteApprovalInput(req) {
  return {
    approved: req.body.substituteSupplierApproved === true
      || req.body.supplierMismatchApproved === true,
    reason: text(
      req.body.supplierMismatchReason || req.body.substituteSupplierReason
        || req.body.supplierVarianceReason,
      1000
    ),
  };
}

async function requireSubstituteApproval(req, restaurant, mismatch) {
  if (!mismatch) return null;
  const { approved, reason } = substituteApprovalInput(req);
  const permissions = await inventoryPermissions(req.user.id, restaurant);
  if (!permissions.can_manage || !approved || !reason) {
    throw new AppError(
      'Receipt supplier does not match the purchase request supplier. A manager must approve the substitute supplier with a reason.',
      409, 'receipt_supplier_mismatch',
      {
        ...mismatch,
        requiresManagerApproval: true,
        managerApproved: Boolean(permissions.can_manage && approved),
        reasonRecorded: Boolean(reason),
      }
    );
  }
  return { ...mismatch, reason, approvedBy: req.user.id };
}

// Invoice match is a comparison, never metadata alone: the invoice total
// and currency are compared with the purchase request estimate for the
// quantity this receipt accepted, inside the price-variance tolerance.
function evaluateInvoiceMatch({ restaurant, request, acceptedQuantity, invoiceTotalCents, invoiceCurrency }) {
  const settings = restaurant.settings && typeof restaurant.settings === 'object' ? restaurant.settings : {};
  const inventorySettings = settings.inventory && typeof settings.inventory === 'object' ? settings.inventory : {};
  const toleranceBps = Math.max(0, Math.floor(Number(inventorySettings.priceVarianceToleranceBps ?? 500) || 0));
  const estimateCents = request?.estimated_unit_cost_cents == null
    ? null : Number(request.estimated_unit_cost_cents);
  const expectedCurrency = isValidCurrencyCode(request?.estimated_currency_code)
    ? String(request.estimated_currency_code).trim().toUpperCase() : null;
  const actualCurrency = String(invoiceCurrency || '').trim().toUpperCase() || null;
  const expectedTotalCents = estimateCents == null
    ? null : Math.round(estimateCents * (Number(acceptedQuantity) || 0));
  const varianceCents = (invoiceTotalCents == null || expectedTotalCents == null)
    ? null : invoiceTotalCents - expectedTotalCents;
  const varianceBps = varianceCents == null ? null
    : expectedTotalCents > 0
      ? Math.round((varianceCents / expectedTotalCents) * 10000)
      : (varianceCents === 0 ? 0 : null);
  const currencyMatches = Boolean(expectedCurrency && actualCurrency
    && expectedCurrency === actualCurrency);
  const matched = Boolean(request && acceptedQuantity > 0
    && invoiceTotalCents != null && expectedTotalCents != null
    && currencyMatches && varianceBps != null
    && Math.abs(varianceBps) <= toleranceBps);
  return {
    matched,
    expectedTotalCents,
    expectedCurrencyCode: expectedCurrency,
    invoiceTotalCents: invoiceTotalCents ?? null,
    invoiceCurrencyCode: actualCurrency,
    varianceCents,
    varianceBps,
    toleranceBps,
    currencyMatches,
    hasEstimate: estimateCents != null,
  };
}

async function receiptAcceptedQuantity(client, restaurantId, receiptId) {
  const { rows: [row] } = await client.query(
    `SELECT COALESCE(SUM(accepted_quantity), 0) AS accepted
       FROM restaurant_inventory_receipt_lines
      WHERE receipt_id = $1 AND restaurant_id = $2`,
    [receiptId, restaurantId]
  );
  return Number(row.accepted) || 0;
}

async function requireReceiptLocation(client, restaurant, userId, { requestedLocationId, requestLocationId }) {
  const locationId = requestLocationId || requestedLocationId;
  if (locationId) {
    await assertLocationAccess(restaurant, userId, locationId, client);
    if (requestLocationId && requestedLocationId && Number(requestLocationId) !== Number(requestedLocationId)) {
      throw new AppError('Receipt store does not match the purchase request', 400, 'location_mismatch');
    }
    return locationId;
  }
  const resolved = await client.query(
    `SELECT id FROM restaurant_locations
      WHERE restaurant_id = $1 AND status <> 'inactive'
      ORDER BY is_primary DESC, id ASC LIMIT 1`,
    [restaurant.id]
  );
  const primary = resolved.rows[0]?.id || null;
  if (primary) await assertLocationAccess(restaurant, userId, primary, client);
  return primary;
}

// Every query uses the same typed timezone/store parameters. The clock is
// evaluated by PostgreSQL so local midnight and DST boundaries stay consistent.
async function inventoryReadContext(restaurant, userId) {
  const scope = await getTransferScope(restaurant, userId);
  const params = [restaurant.id, safeTimezone(restaurant.timezone)];
  if (scope?.mode === 'assigned') params.push(scope.location_ids);
  params.push(restaurantCurrency(restaurant, null));
  return {
    currencyParam: `$${params.length}`,
    filter: (alias = '') => scope?.mode === 'assigned'
      ? ` AND ${alias ? `${alias}.` : ''}location_id = ANY($3::bigint[])` : '',
    stores: scope?.mode === 'assigned' ? ' AND id = ANY($3::bigint[])' : '',
    query: (sql) => pool.query(`WITH inventory_clock AS (
      SELECT (NOW() AT TIME ZONE $2::text)::date AS today
    ), inventory_stock AS (
      SELECT i.*,
             ${usableQuantitySql('i', 'lots')} AS usable_quantity,
             GREATEST(0, ${usableQuantitySql('i', 'lots')} - COALESCE(holds.quantity, 0)) AS available_quantity,
             COALESCE(holds.quantity, 0) AS reserved_quantity,
             COALESCE(lots.expired_quantity, 0) AS expired_quantity,
             COALESCE(lots.quarantined_quantity, 0) AS quarantined_quantity,
             COALESCE(lots.expiring_soon_quantity, 0) AS expiring_soon_quantity,
             COALESCE(lots.expiring_soon_lots, 0) AS expiring_soon_lots
        FROM restaurant_inventory_items i
        LEFT JOIN ${lotTotalsSubquery('$1')} lots ON lots.inventory_item_id = i.id
        LEFT JOIN (
          SELECT inventory_item_id, SUM(quantity) AS quantity
            FROM restaurant_inventory_order_reservations
           WHERE restaurant_id = $1 AND status = 'reserved'
             AND (expires_at IS NULL OR expires_at > NOW())
           GROUP BY inventory_item_id
        ) holds ON holds.inventory_item_id = i.id
       WHERE i.restaurant_id = $1
    ) ${sql}`, sql.includes(`$${params.length}`) ? params : params.slice(0, -1)),
  };
}

exports.getDashboard = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const context = await inventoryReadContext(restaurant, req.user.id);
    const [locationResult, riskResult, activityResult, prioritiesResult, impactsResult] = await Promise.all([
      context.query(
        `SELECT id, name, address_city, address_state, is_primary
           FROM restaurant_locations
          WHERE restaurant_id = $1 AND status <> 'inactive'${context.stores}
          ORDER BY is_primary DESC, id ASC`
      ),
      context.query(
        `SELECT COUNT(*)::int AS total_items,
                COUNT(*) FILTER (WHERE reorder_point > 0 AND available_quantity <= reorder_point)::int AS low_stock,
                COALESCE(SUM(expiring_soon_lots), 0)::int AS expiring_soon,
                COUNT(*) FILTER (WHERE expiring_soon_quantity > 0)::int AS expiring_soon_items,
                COUNT(*) FILTER (WHERE expired_quantity > 0)::int AS expired_items,
                COALESCE(SUM(expired_quantity), 0) AS expired_quantity,
                COUNT(*) FILTER (WHERE quarantined_quantity > 0)::int AS quarantined_items,
                COALESCE(SUM(quarantined_quantity), 0) AS quarantined_quantity,
                COUNT(*) FILTER (WHERE available_quantity <= 0)::int AS out_of_stock,
                COUNT(*) FILTER (WHERE last_counted_at IS NULL OR last_counted_at < NOW() - INTERVAL '7 days')::int AS needs_count,
                (SELECT COUNT(*)::int FROM restaurant_inventory_supplier_issues
                  WHERE restaurant_id = $1${context.filter()} AND status IN ('open','monitoring','in_progress')) AS supplier_issues,
                (SELECT COUNT(*)::int FROM restaurant_inventory_purchase_requests
                  WHERE restaurant_id = $1${context.filter()} AND status IN ('pending','approved','ordered','partially_received')) AS pending_requests,
                (SELECT COUNT(*)::int FROM restaurant_inventory_purchase_requests
                  WHERE restaurant_id = $1${context.filter()} AND status = 'pending') AS pending_approvals
           FROM inventory_stock
          WHERE restaurant_id = $1${context.filter()} AND is_active = TRUE AND deleted_at IS NULL`
      ),
      context.query(
        `SELECT COUNT(*) FILTER (WHERE adjustment_type = 'count')::int AS counts_done,
                COUNT(DISTINCT source_id) FILTER (WHERE adjustment_type = 'receive' AND source_type = 'receipt')::int AS deliveries,
                COUNT(*) FILTER (WHERE adjustment_type = 'waste')::int AS waste_reports,
                (SELECT COUNT(*)::int FROM restaurant_inventory_purchase_requests
                  WHERE restaurant_id = $1${context.filter()} AND created_at >= ((SELECT today FROM inventory_clock)::timestamp AT TIME ZONE $2)) AS requests
           FROM restaurant_inventory_adjustments
          WHERE restaurant_id = $1${context.filter()} AND created_at >= ((SELECT today FROM inventory_clock)::timestamp AT TIME ZONE $2)`
      ),
      context.query(
        `SELECT i.id, i.name, i.quantity, i.usable_quantity, i.available_quantity, i.reserved_quantity, i.expired_quantity, i.quarantined_quantity, i.unit, i.par_level, i.reorder_point,
                i.critical_level, a.name AS area_name,
                COUNT(m.id)::int AS affected_menu_count
           FROM inventory_stock i
           LEFT JOIN restaurant_inventory_storage_areas a
             ON a.id = i.storage_area_id
            AND a.restaurant_id = i.restaurant_id
           LEFT JOIN restaurant_inventory_item_mappings m
             ON m.inventory_item_id = i.id
            AND m.restaurant_id = i.restaurant_id
          WHERE i.restaurant_id = $1${context.filter('i')} AND i.is_active = TRUE AND i.deleted_at IS NULL
            AND (i.available_quantity <= 0 OR (i.reorder_point > 0 AND i.available_quantity <= i.reorder_point)
                 OR i.last_counted_at IS NULL OR i.last_counted_at < NOW() - INTERVAL '7 days')
          GROUP BY i.id, i.name, i.quantity, i.usable_quantity, i.available_quantity, i.reserved_quantity, i.expired_quantity, i.quarantined_quantity, i.unit, i.par_level, i.reorder_point, i.critical_level, a.name
          ORDER BY CASE WHEN i.available_quantity <= 0 THEN 0
                        WHEN i.critical_level > 0 AND i.available_quantity <= i.critical_level THEN 1
                        ELSE 2 END, i.available_quantity ASC
          LIMIT 10`
      ),
      context.query(
        `SELECT fmi.id AS menu_item_id, fmi.name AS menu_item_name,
                i.id AS inventory_item_id, i.name AS inventory_item_name,
                i.quantity, i.available_quantity, i.reorder_point, i.critical_level
           FROM restaurant_inventory_item_mappings m
           JOIN inventory_stock i ON i.id = m.inventory_item_id AND i.restaurant_id = m.restaurant_id
           JOIN food_menu_items fmi ON fmi.id = m.menu_item_id AND fmi.restaurant_id = m.restaurant_id
          WHERE m.restaurant_id = $1${context.filter('i')} AND m.auto_manage = TRUE
            AND i.is_active = TRUE AND i.deleted_at IS NULL
            AND (i.available_quantity <= 0 OR (i.reorder_point > 0 AND i.available_quantity <= i.reorder_point))
          ORDER BY i.available_quantity ASC, fmi.name ASC
          LIMIT 20`
      ),
    ]);

    const location = locationResult.rows[0] || null;
    const permissions = await inventoryPermissions(req.user.id, restaurant);
    const scope = await getTransferScope(restaurant, req.user.id);
    res.json({
      permissions,
      // Stores this user may pick from (assigned scope already applied),
      // primary first, plus whether shared records are theirs to change.
      locations: locationResult.rows.map((row) => ({
        id: Number(row.id), name: row.name, is_primary: row.is_primary === true,
      })),
      location_scope: scope?.mode === 'assigned' ? 'assigned' : 'all',
      scope: {
        mode: scope?.mode === 'assigned' ? 'assigned' : 'all',
        role: restaurant.effective_role,
        location_ids: locationResult.rows.map((row) => Number(row.id)),
        locations: locationResult.rows.map((row) => ({
          id: Number(row.id), name: row.name, is_primary: row.is_primary === true,
        })),
      },
      restaurant: {
        id: restaurant.id,
        business_id: restaurant.business_id,
        name: restaurant.display_name || restaurant.name || null,
        logo_url: restaurant.logo_url || null,
        city: location?.address_city || restaurant.address_city,
        state: location?.address_state || restaurant.address_state,
        area: location?.name || 'Main inventory',
        timezone: restaurant.timezone,
        currency_code: restaurant.currency_code,
      },
      user: {
        id: req.user.id,
        first_name: req.user.first_name || null,
        last_name: req.user.last_name || null,
        email: req.user.email || null,
        role: restaurant.effective_role,
      },
      risk: riskResult.rows[0] || {},
      activity: activityResult.rows[0] || {},
      priorities: prioritiesResult.rows,
      menu_impacts: impactsResult.rows,
      generated_at: new Date().toISOString(),
    });
  } catch (error) {
    next(error);
  }
};

exports.getReports = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const context = await inventoryReadContext(restaurant, req.user.id);
    const [wasteDaily, wasteSummary, countSummary, varianceDaily, topWasted, deliverySummary, deliverySuppliers] = await Promise.all([
      context.query(
        `SELECT (created_at AT TIME ZONE $2)::date AS day,
                COUNT(*)::int AS reports,
                COALESCE(SUM(ABS(quantity_delta)), 0) AS quantity
           FROM restaurant_inventory_adjustments
          WHERE restaurant_id = $1${context.filter()} AND adjustment_type = 'waste'
            AND created_at >= (((SELECT today FROM inventory_clock) - 6)::timestamp AT TIME ZONE $2)
          GROUP BY (created_at AT TIME ZONE $2)::date ORDER BY day`
      ),
      context.query(
        `SELECT COUNT(*)::int AS reports,
                COALESCE(SUM(ABS(a.quantity_delta)), 0) AS quantity,
                COALESCE(SUM(ABS(a.quantity_delta) * i.unit_cost) FILTER (
                  WHERE i.id IS NOT NULL
                    AND i.unit_cost_currency_code = ${context.currencyParam}), 0) AS estimated_cost,
                COUNT(*) FILTER (
                  WHERE i.id IS NOT NULL
                    AND i.unit_cost_currency_code IS DISTINCT FROM ${context.currencyParam})::int AS estimated_cost_excluded_mixed_currency
           FROM restaurant_inventory_adjustments a
           LEFT JOIN restaurant_inventory_items i ON i.id = a.item_id AND i.restaurant_id = a.restaurant_id AND i.is_active = TRUE AND i.deleted_at IS NULL
          WHERE a.restaurant_id = $1${context.filter('a')} AND a.adjustment_type = 'waste'
            AND a.created_at >= (date_trunc('week', (SELECT today FROM inventory_clock)::timestamp) AT TIME ZONE $2)`
      ),
      context.query(
        `SELECT COUNT(*) FILTER (WHERE ABS(quantity_delta) = 0)::int AS exact,
                COUNT(*) FILTER (WHERE ABS(quantity_delta) > 0 AND ABS(quantity_delta) <= 1)::int AS minor,
                COUNT(*) FILTER (WHERE ABS(quantity_delta) > 1)::int AS major
           FROM restaurant_inventory_adjustments
          WHERE restaurant_id = $1${context.filter()} AND adjustment_type = 'count'
            AND created_at >= ((SELECT today FROM inventory_clock)::timestamp AT TIME ZONE $2)`
      ),
      context.query(
        `SELECT (created_at AT TIME ZONE $2)::date AS day, COALESCE(SUM(ABS(quantity_delta)), 0) AS variance
           FROM restaurant_inventory_adjustments
          WHERE restaurant_id = $1${context.filter()} AND adjustment_type = 'count'
            AND created_at >= (((SELECT today FROM inventory_clock) - 6)::timestamp AT TIME ZONE $2)
          GROUP BY (created_at AT TIME ZONE $2)::date ORDER BY day`
      ),
      context.query(
        `SELECT a.item_name, COALESCE(i.unit, 'unit') AS unit,
                COALESCE(SUM(ABS(a.quantity_delta)), 0) AS quantity,
                COALESCE(SUM(ABS(a.quantity_delta) * i.unit_cost) FILTER (
                  WHERE i.id IS NOT NULL
                    AND i.unit_cost_currency_code = ${context.currencyParam}), 0) AS estimated_cost,
                COUNT(*) FILTER (
                  WHERE i.id IS NOT NULL
                    AND i.unit_cost_currency_code IS DISTINCT FROM ${context.currencyParam})::int AS estimated_cost_excluded_mixed_currency
           FROM restaurant_inventory_adjustments a
           LEFT JOIN restaurant_inventory_items i ON i.id = a.item_id AND i.restaurant_id = a.restaurant_id AND i.is_active = TRUE AND i.deleted_at IS NULL
          WHERE a.restaurant_id = $1${context.filter('a')} AND a.adjustment_type = 'waste'
            AND a.created_at >= (date_trunc('week', (SELECT today FROM inventory_clock)::timestamp) AT TIME ZONE $2)
          GROUP BY a.item_name, i.unit ORDER BY quantity DESC LIMIT 5`
      ),
      context.query(
        `SELECT COUNT(DISTINCT r.id)::int AS total,
                COUNT(DISTINCT r.id) FILTER (WHERE l.received_quantity > l.accepted_quantity)::int AS with_issues,
                CASE WHEN COALESCE(SUM(l.expected_quantity), 0) > 0
                     THEN ROUND(100 * SUM(l.accepted_quantity) / SUM(l.expected_quantity))
                     ELSE 100 END AS fill_rate
           FROM restaurant_inventory_receipts r
           LEFT JOIN restaurant_inventory_receipt_lines l
             ON l.receipt_id = r.id
            AND l.restaurant_id = r.restaurant_id
          WHERE r.restaurant_id = $1${context.filter('r')}
            AND r.received_at >= (date_trunc('week', (SELECT today FROM inventory_clock)::timestamp) AT TIME ZONE $2)`
      ),
      context.query(
        `SELECT r.supplier_name, COUNT(l.id)::int AS lines,
                COUNT(l.id) FILTER (WHERE l.received_quantity > l.accepted_quantity)::int AS issue_lines
           FROM restaurant_inventory_receipts r
           LEFT JOIN restaurant_inventory_receipt_lines l
             ON l.receipt_id = r.id
            AND l.restaurant_id = r.restaurant_id
          WHERE r.restaurant_id = $1${context.filter('r')}
            AND r.received_at >= (date_trunc('week', (SELECT today FROM inventory_clock)::timestamp) AT TIME ZONE $2)
          GROUP BY r.supplier_name ORDER BY lines DESC, r.supplier_name LIMIT 8`
      ),
    ]);
    res.json({
      waste: {
        daily: wasteDaily.rows,
        ...(wasteSummary.rows[0] || { reports: 0, quantity: 0, estimated_cost: 0, estimated_cost_excluded_mixed_currency: 0 }),
        estimated_cost_currency_code: restaurant.currency_code || null,
        top_items: topWasted.rows,
      },
      counts: {
        ...(countSummary.rows[0] || { exact: 0, minor: 0, major: 0 }),
        daily_variance: varianceDaily.rows,
      },
      deliveries: {
        ...(deliverySummary.rows[0] || { total: 0, with_issues: 0, fill_rate: 100 }),
        suppliers: deliverySuppliers.rows,
      },
    });
  } catch (error) { next(error); }
};

// D-2705/D-2706: recipe theoretical-vs-actual depth. Theoretical usage
// mirrors order consumption exactly: auto-managed menu AND modifier
// mappings, conversion and yield, for paid and partially-refunded orders,
// with dish units restocked by a partial refund subtracted (a goodwill
// refund without restock keeps the food sold). Actual depletion is the
// ledger truth in parts: net usage (usage minus refund-restore
// corrections), waste, write-offs, and count shrinkage. Net sales subtract
// settled POS refunds on the period's orders. Unknown unit cost reports
// null cost, never zero; mixed currencies stay excluded from totals.
exports.foodCostSummary = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const timezone = safeTimezone(restaurant.timezone);
    const today = zonedParts(new Date(), timezone).dateKey;
    const { fromDate, toDate } = foodCostRange(req.query, today);
    const scope = await getTransferScope(restaurant, req.user.id);
    const currencyCode = restaurantCurrency(restaurant, null);
    const settings = restaurant.settings && typeof restaurant.settings === 'object' ? restaurant.settings : {};
    const inventorySettings = settings.inventory && typeof settings.inventory === 'object' ? settings.inventory : {};
    const thresholdBps = Math.max(0, Math.floor(Number(inventorySettings.recipeVarianceThresholdBps ?? 1000) || 0));
    const params = [restaurantId, fromDate, toDate, timezone, currencyCode ? minorUnitsPerMajor(currencyCode) : 1];
    let locationFilter = '';
    let salesLocationFilter = '';
    let usageLocationFilter = '';
    if (scope?.mode === 'assigned') {
      params.push(scope.location_ids);
      locationFilter = ' AND i.location_id = ANY($6::bigint[])';
      salesLocationFilter = ' AND fo.location_id = ANY($6::bigint[])';
      usageLocationFilter = ' AND location_id = ANY($6::bigint[])';
    }
    params.push(currencyCode);
    const currencyParam = `$${params.length}`;
    const soldOrder = `fo.restaurant_id = $1
            AND fo.created_at >= (($2::date)::timestamp AT TIME ZONE $4)
            AND fo.created_at < ((($3::date + 1))::timestamp AT TIME ZONE $4)
            AND fo.payment_status IN ('paid', 'partially_refunded')
            AND fo.status NOT IN ('cancelled', 'refunded')${salesLocationFilter}`;
    const retainedQty = `GREATEST(0, foi.quantity - COALESCE(restock.dish_quantity, 0))`;
    const { rows } = await pool.query(
      `WITH sales AS (
         SELECT COALESCE(SUM(fo.total_cents), 0)::numeric / $5::numeric AS gross_sales,
                COALESCE(SUM(COALESCE(refunds.refund_cents, 0)), 0)::numeric / $5::numeric AS refund_sales
           FROM food_orders fo
           LEFT JOIN (
             SELECT food_order_id, SUM(amount_cents) AS refund_cents
               FROM restaurant_pos_payments
              WHERE restaurant_id = $1 AND payment_type = 'refund'
                AND status IN ('recorded', 'captured', 'refunded')
              GROUP BY food_order_id
           ) refunds ON refunds.food_order_id = fo.id
          WHERE ${soldOrder}
       ), restocked AS (
         SELECT food_order_item_id, SUM(dish_quantity) AS dish_quantity
           FROM restaurant_inventory_refund_restores
          WHERE restaurant_id = $1
          GROUP BY food_order_item_id
       ), theoretical AS (
         SELECT inventory_item_id, SUM(quantity) AS quantity FROM (
           SELECT rim.inventory_item_id,
                  COALESCE(SUM(${retainedQty} * rim.required_quantity * rim.conversion_factor
                    * (CASE WHEN rim.yield_percent IS NULL OR rim.yield_percent = 0 THEN 1.0 ELSE 100.0 / rim.yield_percent END)), 0) AS quantity
             FROM food_orders fo
             JOIN food_order_items foi ON foi.order_id = fo.id
             LEFT JOIN restocked restock ON restock.food_order_item_id = foi.id
             JOIN restaurant_inventory_item_mappings rim
               ON rim.menu_item_id = foi.menu_item_id AND rim.restaurant_id = fo.restaurant_id
              AND rim.auto_manage = TRUE
             JOIN restaurant_inventory_items mapped_stock
               ON mapped_stock.id = rim.inventory_item_id AND mapped_stock.restaurant_id = fo.restaurant_id
              AND mapped_stock.location_id = fo.location_id
              AND mapped_stock.is_active = TRUE AND mapped_stock.deleted_at IS NULL
            WHERE ${soldOrder}
            GROUP BY rim.inventory_item_id
           UNION ALL
           SELECT mm.inventory_item_id,
                  COALESCE(SUM(${retainedQty} * mm.required_quantity * mm.conversion_factor
                    * (CASE WHEN mm.yield_percent IS NULL OR mm.yield_percent = 0 THEN 1.0 ELSE 100.0 / mm.yield_percent END)), 0) AS quantity
             FROM food_orders fo
             JOIN food_order_items foi ON foi.order_id = fo.id
             LEFT JOIN restocked restock ON restock.food_order_item_id = foi.id
             JOIN food_order_item_modifiers foim ON foim.order_item_id = foi.id
             JOIN restaurant_inventory_modifier_mappings mm
               ON mm.modifier_id = foim.modifier_id AND mm.restaurant_id = fo.restaurant_id
              AND mm.auto_manage = TRUE
             JOIN restaurant_inventory_items mapped_stock
               ON mapped_stock.id = mm.inventory_item_id AND mapped_stock.restaurant_id = fo.restaurant_id
              AND mapped_stock.location_id = fo.location_id
              AND mapped_stock.is_active = TRUE AND mapped_stock.deleted_at IS NULL
            WHERE ${soldOrder}
            GROUP BY mm.inventory_item_id
         ) combined
         GROUP BY inventory_item_id
       ), actual AS (
         SELECT item_id,
                COALESCE(SUM(-quantity_delta) FILTER (WHERE adjustment_type = 'usage'), 0) AS usage_quantity,
                COALESCE(SUM(quantity_delta) FILTER (
                  WHERE adjustment_type = 'correction' AND source_type = 'food_order' AND quantity_delta > 0
                ), 0) AS restored_quantity,
                COALESCE(SUM(-quantity_delta) FILTER (WHERE adjustment_type = 'waste'), 0) AS waste_quantity,
                COALESCE(SUM(-quantity_delta) FILTER (WHERE adjustment_type = 'write_off'), 0) AS write_off_quantity,
                COALESCE(SUM(-quantity_delta) FILTER (
                  WHERE adjustment_type = 'count' AND quantity_delta < 0
                ), 0) AS count_shrinkage_quantity
           FROM restaurant_inventory_adjustments
          WHERE restaurant_id = $1${usageLocationFilter}
            AND created_at >= (($2::date)::timestamp AT TIME ZONE $4)
            AND created_at < ((($3::date + 1))::timestamp AT TIME ZONE $4)
          GROUP BY item_id
       )
       SELECT i.id AS inventory_item_id, i.name, i.unit, i.unit_cost,
              i.location_id, loc.name AS location_name,
              i.unit_cost_currency_code AS unit_cost_currency_code,
              (i.unit_cost_currency_code IS DISTINCT FROM ${currencyParam}) AS cost_currency_mismatch,
              (sales.gross_sales - sales.refund_sales) AS net_sales,
              sales.gross_sales, sales.refund_sales,
              COALESCE(t.quantity, 0) AS theoretical_quantity,
              COALESCE(a.usage_quantity, 0) AS usage_quantity,
              COALESCE(a.restored_quantity, 0) AS restored_quantity,
              COALESCE(a.waste_quantity, 0) AS waste_quantity,
              COALESCE(a.write_off_quantity, 0) AS write_off_quantity,
              COALESCE(a.count_shrinkage_quantity, 0) AS count_shrinkage_quantity,
              (COALESCE(a.usage_quantity, 0) - COALESCE(a.restored_quantity, 0)
                + COALESCE(a.waste_quantity, 0) + COALESCE(a.write_off_quantity, 0)
                + COALESCE(a.count_shrinkage_quantity, 0)) AS actual_quantity,
              ((COALESCE(a.usage_quantity, 0) - COALESCE(a.restored_quantity, 0)
                + COALESCE(a.waste_quantity, 0) + COALESCE(a.write_off_quantity, 0)
                + COALESCE(a.count_shrinkage_quantity, 0))
                - COALESCE(t.quantity, 0)) AS variance_quantity,
              CASE WHEN i.unit_cost IS NULL THEN NULL
                   ELSE COALESCE(t.quantity, 0) * i.unit_cost END AS theoretical_cost,
              CASE WHEN i.unit_cost IS NULL THEN NULL
                   ELSE (COALESCE(a.usage_quantity, 0) - COALESCE(a.restored_quantity, 0)
                     + COALESCE(a.waste_quantity, 0) + COALESCE(a.write_off_quantity, 0)
                     + COALESCE(a.count_shrinkage_quantity, 0)) * i.unit_cost END AS actual_cost,
              CASE WHEN i.unit_cost IS NULL THEN NULL
                   ELSE ((COALESCE(a.usage_quantity, 0) - COALESCE(a.restored_quantity, 0)
                     + COALESCE(a.waste_quantity, 0) + COALESCE(a.write_off_quantity, 0)
                     + COALESCE(a.count_shrinkage_quantity, 0))
                     - COALESCE(t.quantity, 0)) * i.unit_cost END AS variance_cost
         FROM restaurant_inventory_items i
         LEFT JOIN restaurant_locations loc
           ON loc.id = i.location_id AND loc.restaurant_id = i.restaurant_id
         LEFT JOIN theoretical t ON t.inventory_item_id = i.id
         LEFT JOIN actual a ON a.item_id = i.id
        CROSS JOIN sales
        WHERE i.restaurant_id = $1 AND i.is_active = TRUE AND i.deleted_at IS NULL${locationFilter}
        ORDER BY ABS(COALESCE(((COALESCE(a.usage_quantity, 0) - COALESCE(a.restored_quantity, 0)
                + COALESCE(a.waste_quantity, 0) + COALESCE(a.write_off_quantity, 0)
                + COALESCE(a.count_shrinkage_quantity, 0))
                - COALESCE(t.quantity, 0)) * i.unit_cost, 0)) DESC, i.name ASC`,
      params
    );
    // Mixed-currency and unknown unit costs are never summed as restaurant
    // currency: those rows stay visible with their own currency (or null
    // cost) and are excluded from totals, with exclusions counted honestly.
    const enriched = rows.map((row) => {
      const theoretical = Number(row.theoretical_quantity) || 0;
      const variance = Number(row.variance_quantity) || 0;
      const variancePct = theoretical > 0
        ? Number(((variance / theoretical) * 100).toFixed(2)) : null;
      return {
        ...row,
        variance_pct: variancePct,
        variance_flagged: variancePct != null && Math.abs(variancePct) * 100 > thresholdBps,
      };
    });
    const totals = enriched.reduce((sum, row) => {
      sum.net_sales = currencyCode ? (Number(row.net_sales) || sum.net_sales) : null;
      sum.gross_sales = currencyCode ? (Number(row.gross_sales) || sum.gross_sales) : null;
      sum.refund_sales = currencyCode ? (Number(row.refund_sales) || sum.refund_sales) : null;
      if (row.variance_flagged) sum.flagged_items += 1;
      if (row.unit_cost == null) {
        sum.excluded_no_cost_items += 1;
        return sum;
      }
      if (row.cost_currency_mismatch) {
        sum.excluded_mixed_currency_items += 1;
        return sum;
      }
      sum.theoretical_cost += Number(row.theoretical_cost) || 0;
      sum.actual_cost += Number(row.actual_cost) || 0;
      sum.variance_cost += Number(row.variance_cost) || 0;
      return sum;
    }, {
      net_sales: 0, gross_sales: 0, refund_sales: 0,
      theoretical_cost: 0, actual_cost: 0, variance_cost: 0,
      excluded_mixed_currency_items: 0, excluded_no_cost_items: 0, flagged_items: 0,
    });
    totals.currency_code = currencyCode;
    totals.variance_threshold_bps = thresholdBps;
    if (!currencyCode) { totals.net_sales = null; totals.gross_sales = null; totals.refund_sales = null; }
    totals.theoretical_cost_pct = totals.net_sales > 0
      ? Number(((totals.theoretical_cost / totals.net_sales) * 100).toFixed(2)) : null;
    totals.actual_cost_pct = totals.net_sales > 0
      ? Number(((totals.actual_cost / totals.net_sales) * 100).toFixed(2)) : null;
    totals.variance_cost_pct = totals.net_sales > 0
      ? Number(((totals.variance_cost / totals.net_sales) * 100).toFixed(2)) : null;
    res.json({
      from_date: fromDate, to_date: toDate,
      rows: enriched.slice(0, 500), truncated: enriched.length > 500, totals,
    });
  } catch (error) { next(error); }
};

exports.listAuditEvents = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);

    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 200);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const entityType = text(req.query.entityType, 60);
    const entityId = positiveInt(req.query.entityId);
    const eventType = text(req.query.eventType, 80);
    const params = [restaurantId];
    const where = ['e.restaurant_id = $1'];
    const scope = await getTransferScope(restaurant, req.user.id);
    if (scope?.mode === 'assigned') {
      params.push(scope.location_ids);
      where.push(`e.location_id = ANY($${params.length}::bigint[])`);
    }

    if (entityType) {
      params.push(entityType);
      where.push(`e.entity_type = $${params.length}`);
    }
    if (entityId) {
      params.push(entityId);
      where.push(`e.entity_id = $${params.length}`);
    }
    if (eventType) {
      params.push(eventType);
      where.push(`e.event_type = $${params.length}`);
    }
    params.push(limit, offset);

    const { rows } = await pool.query(
      `SELECT e.*,
              NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), '') AS actor_name,
              ${contactRead.projectJoined(INVENTORY_AUDIT_CONTACT)}
         FROM restaurant_inventory_audit_events e
         LEFT JOIN users u ON u.id = e.actor_user_id
        WHERE ${where.join(' AND ')}
        ORDER BY e.created_at DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    res.json({ events: rows.map(row => contactRead.hydrateJoined(row, INVENTORY_AUDIT_CONTACT)), limit, offset });
  } catch (error) { next(error); }
};

exports.listAreas = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const scope = await getTransferScope(restaurant, req.user.id);
    const assigned = scope?.mode === 'assigned';
    const { rows } = await pool.query(
      `SELECT a.*, COUNT(i.id)::int AS item_count,
              COUNT(i.id) FILTER (WHERE ${availableQuantitySql('i', 'lots', 'reserved')} <= i.reorder_point AND i.reorder_point > 0)::int AS critical_count,
              MAX(i.last_counted_at) AS last_counted_at,
              TRIM(CONCAT(u.first_name, ' ', u.last_name)) AS responsible_party
         FROM restaurant_inventory_storage_areas a
         LEFT JOIN restaurant_inventory_items i
           ON i.storage_area_id = a.id
          AND i.restaurant_id = a.restaurant_id
          AND i.is_active = TRUE AND i.deleted_at IS NULL${assigned ? ' AND i.location_id = ANY($2::bigint[])' : ''}
         LEFT JOIN ${lotTotalsSubquery('$1')} lots ON lots.inventory_item_id = i.id
         LEFT JOIN ${reservedQuantitySubquery('$1')} reserved ON reserved.inventory_item_id = i.id
         LEFT JOIN users u ON u.id = a.responsible_user_id
        WHERE a.restaurant_id = $1${req.query.includeInactive === '1' || req.query.includeInactive === 'true' ? '' : ' AND a.is_active = TRUE'}
        GROUP BY a.id, u.first_name, u.last_name
        ORDER BY a.name`,
      [restaurantId, ...(assigned ? [scope.location_ids] : [])]
    );
    res.json({ areas: rows });
  } catch (error) { next(error); }
};

exports.createArea = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, MANAGE_INVENTORY);
    await requireAllStoreInventory(restaurant, req.user.id);
    const name = text(req.body.name, 160);
    if (!name) throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Name is required' });
    const has = (key) => Object.prototype.hasOwnProperty.call(req.body, key);
    const clientOperationId = operationId(req.body.clientOperationId);
    const hash = payloadHash({
      name: canonicalText(name, 160),
      areaType: has('areaType') ? req.body.areaType : null,
      temperatureRange: has('temperatureRange') ? canonicalText(text(req.body.temperatureRange, 80), 80) : null,
      responsibleUserId: has('responsibleUserId') ? (req.body.responsibleUserId || null) : null,
      isActive: has('isActive') ? req.body.isActive !== false : null,
      reactivate: req.body.reactivate === true,
    });
    const result = await withTransaction(pool, async (client) => {
      if (clientOperationId) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`inventory-area:${restaurantId}:${clientOperationId}`]);
        const replay = await replayOperation(client, {
          restaurantId, clientOperationId, operationType: 'area_upsert', payloadHash: hash, entityType: 'area',
        });
        if (replay) return replay;
        const { rows: [prior] } = await client.query(
          `SELECT * FROM restaurant_inventory_storage_areas
            WHERE restaurant_id = $1 AND client_operation_id = $2`,
          [restaurantId, clientOperationId]
        );
        if (prior) {
          if (!prior.payload_hash || prior.payload_hash !== hash) {
            throw new AppError('Storage area retry payload does not match the recorded operation', 409, 'idempotency_conflict');
          }
          return { area: prior, replayed: true };
        }
      }
      const responsibleUserId = has('responsibleUserId')
        ? await assertTeamUser(client, restaurant, req.body.responsibleUserId || null) : undefined;
      const { rows: [existing] } = await client.query(
        `SELECT * FROM restaurant_inventory_storage_areas
          WHERE restaurant_id = $1 AND LOWER(BTRIM(name)) = LOWER(BTRIM($2)) FOR UPDATE`,
        [restaurantId, name]
      );
      let upserted;
      const reactivated = Boolean(existing && existing.is_active === false
        && has('isActive') && req.body.isActive !== false);
      if (reactivated && req.body.reactivate !== true) {
        throw new AppError(
          'Confirm reactivation to reactivate this storage area',
          409, 'area_reactivation_required', { areaId: existing.id }
        );
      }
      if (existing) {
        // Name-only (or partial) upsert never wipes recorded fields and
        // never reactivates an inactive area: only supplied fields change.
        const sets = []; const vals = []; let i = 1;
        if (has('areaType')) { sets.push(`area_type = $${i++}`); vals.push(AREA_TYPES.has(req.body.areaType) ? req.body.areaType : 'other'); }
        if (has('temperatureRange')) { sets.push(`temperature_range = $${i++}`); vals.push(text(req.body.temperatureRange, 80)); }
        if (has('responsibleUserId')) { sets.push(`responsible_user_id = $${i++}`); vals.push(responsibleUserId); }
        if (has('isActive')) { sets.push(`is_active = $${i++}`); vals.push(req.body.isActive !== false); }
        if (clientOperationId) { sets.push(`client_operation_id = $${i++}`); vals.push(clientOperationId); sets.push(`payload_hash = $${i++}`); vals.push(hash); }
        if (!sets.length) {
          upserted = existing;
        } else {
          sets.push('updated_at = NOW()');
          const { rows: [updated] } = await client.query(
            `UPDATE restaurant_inventory_storage_areas SET ${sets.join(', ')}
              WHERE id = $${i} RETURNING *`,
            [...vals, existing.id]
          );
          upserted = updated;
        }
      } else {
        const { rows: [created] } = await client.query(
          `INSERT INTO restaurant_inventory_storage_areas
             (restaurant_id, name, area_type, temperature_range, responsible_user_id, created_by,
              is_active, client_operation_id, payload_hash)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
          [restaurantId, name,
            AREA_TYPES.has(req.body.areaType) ? req.body.areaType : 'other',
            text(req.body.temperatureRange, 80),
            responsibleUserId === undefined ? null : responsibleUserId,
            req.user.id,
            has('isActive') ? req.body.isActive !== false : true,
            clientOperationId, clientOperationId ? hash : null]
        );
        upserted = created;
      }
      await logInventoryAudit(client, auditEntry(restaurant, 'area_upserted', 'area', upserted.id, req, {
        name: upserted.name,
        areaType: upserted.area_type,
        reactivated,
      }, clientOperationId));
      await recordOperationReplay(client, {
        restaurantId, clientOperationId, operationType: 'area_upsert', payloadHash: hash,
        entityType: 'area', entityId: Number(upserted.id), actorUserId: req.user.id,
        response: { area: upserted, reactivated },
      });
      return { area: upserted, replayed: false, reactivated };
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) { next(error); }
};

exports.listSuppliers = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const scope = await getTransferScope(restaurant, req.user.id);
    const assigned = scope?.mode === 'assigned';
    const { rows } = await pool.query(
      `SELECT s.*, COUNT(DISTINCT i.id)::int AS item_count,
              COUNT(DISTINCT si.id) FILTER (WHERE si.status IN ('open','monitoring','in_progress'))::int AS open_issue_count
         FROM restaurant_inventory_suppliers s
         LEFT JOIN restaurant_inventory_items i
           ON i.supplier_id = s.id
          AND i.restaurant_id = s.restaurant_id
          AND i.is_active = TRUE AND i.deleted_at IS NULL${assigned ? ' AND i.location_id = ANY($2::bigint[])' : ''}
         LEFT JOIN restaurant_inventory_supplier_issues si
           ON si.restaurant_id = s.restaurant_id AND LOWER(si.supplier_name) = LOWER(s.name)${assigned ? ' AND si.location_id = ANY($2::bigint[])' : ''}
        WHERE s.restaurant_id = $1${req.query.includeInactive === '1' || req.query.includeInactive === 'true' ? '' : " AND s.is_active = TRUE AND s.status = 'active'"}
        GROUP BY s.id ORDER BY s.name`,
      [restaurantId, ...(assigned ? [scope.location_ids] : [])]
    );
    res.json({ suppliers: rows });
  } catch (error) { next(error); }
};

exports.createSupplier = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, MANAGE_INVENTORY);
    await requireAllStoreInventory(restaurant, req.user.id);
    const name = text(req.body.name, 160);
    if (!name) throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Name is required' });
    const has = (key) => Object.prototype.hasOwnProperty.call(req.body, key);
    const clientOperationId = operationId(req.body.clientOperationId);
    const fields = {};
    if (has('category')) fields.category = text(req.body.category, 160);
    if (has('contactName')) fields.contact_name = text(req.body.contactName, 160);
    if (has('phone')) fields.phone = text(req.body.phone, 40);
    if (has('email')) fields.email = text(req.body.email, 320);
    if (has('leadTimeDays')) fields.lead_time_days = Math.max(0, Number.parseInt(req.body.leadTimeDays, 10) || 0);
    if (has('status')) {
      if (!SUPPLIER_STATUSES.has(req.body.status)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Unsupported supplier status' });
      }
      fields.status = req.body.status;
    }
    if (has('rating')) fields.rating = req.body.rating == null ? null : Math.max(0, Math.min(5, Number(req.body.rating)));
    if (has('isActive')) fields.is_active = req.body.isActive !== false;
    const hash = payloadHash({ name: canonicalText(name, 160), ...fields, reactivate: req.body.reactivate === true });
    const result = await withTransaction(pool, async (client) => {
      if (clientOperationId) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`inventory-supplier:${restaurantId}:${clientOperationId}`]);
        const replay = await replayOperation(client, {
          restaurantId, clientOperationId, operationType: 'supplier_upsert', payloadHash: hash, entityType: 'supplier',
        });
        if (replay) return replay;
        const { rows: [prior] } = await client.query(
          `SELECT * FROM restaurant_inventory_suppliers
            WHERE restaurant_id = $1 AND client_operation_id = $2`,
          [restaurantId, clientOperationId]
        );
        if (prior) {
          if (!prior.payload_hash || prior.payload_hash !== hash) {
            throw new AppError('Supplier retry payload does not match the recorded operation', 409, 'idempotency_conflict');
          }
          return { supplier: prior, replayed: true };
        }
      }
      const { rows: [existing] } = await client.query(
        `SELECT * FROM restaurant_inventory_suppliers
          WHERE restaurant_id = $1 AND LOWER(BTRIM(name)) = LOWER(BTRIM($2)) FOR UPDATE`,
        [restaurantId, name]
      );
      let upserted;
      const reactivated = Boolean(existing
        && (existing.is_active === false || existing.status !== 'active')
        && ((has('isActive') && req.body.isActive !== false)
          || (has('status') && fields.status === 'active')));
      if (reactivated && req.body.reactivate !== true) {
        throw new AppError(
          'Confirm reactivation to reactivate this supplier',
          409, 'supplier_reactivation_required',
          { supplierId: existing.id, previousStatus: existing.status }
        );
      }
      if (reactivated) {
        // Either signal (status: 'active' or isActive: true) is a full
        // reactivation: both fields land active together, so the
        // response never claims reactivated while the supplier stays
        // inactive on the field the caller did not send.
        fields.status = 'active';
        fields.is_active = true;
      }
      if (existing) {
        // Name-only (or partial) upsert never wipes contact/pricing fields
        // and never reactivates an inactive supplier.
        const sets = []; const vals = []; let i = 1;
        for (const [field, value] of Object.entries(fields)) {
          sets.push(`${field} = $${i++}`); vals.push(value);
        }
        if (clientOperationId) {
          sets.push(`client_operation_id = $${i++}`); vals.push(clientOperationId);
          sets.push(`payload_hash = $${i++}`); vals.push(hash);
        }
        if (!sets.length) {
          upserted = existing;
        } else {
          sets.push('updated_at = NOW()');
          const { rows: [updated] } = await client.query(
            `UPDATE restaurant_inventory_suppliers SET ${sets.join(', ')}
              WHERE id = $${i} RETURNING *`,
            [...vals, existing.id]
          );
          upserted = updated;
        }
      } else {
        const { rows: [created] } = await client.query(
          `INSERT INTO restaurant_inventory_suppliers
             (restaurant_id, name, category, contact_name, phone, email, lead_time_days,
              status, rating, created_by, is_active, client_operation_id, payload_hash)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
          [restaurantId, name, fields.category ?? null, fields.contact_name ?? null,
            fields.phone ?? null, fields.email ?? null, fields.lead_time_days ?? 0,
            fields.status ?? 'active', fields.rating ?? null, req.user.id,
            fields.is_active ?? true, clientOperationId, clientOperationId ? hash : null]
        );
        upserted = created;
      }
      await logInventoryAudit(client, auditEntry(restaurant, 'supplier_upserted', 'supplier', upserted.id, req, {
        name: upserted.name,
        status: upserted.status,
        category: upserted.category,
        reactivated,
        previousStatus: existing?.status || null,
      }, clientOperationId));
      await recordOperationReplay(client, {
        restaurantId, clientOperationId, operationType: 'supplier_upsert', payloadHash: hash,
        entityType: 'supplier', entityId: Number(upserted.id), actorUserId: req.user.id,
        response: { supplier: upserted, reactivated },
      });
      return { supplier: upserted, replayed: false, reactivated };
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) { next(error); }
};

exports.listSupplierCatalog = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const scope = await getTransferScope(restaurant, req.user.id);
    const params = [restaurantId];
    const where = ['c.restaurant_id = $1', 'c.is_active = TRUE'];
    if (positiveInt(req.query.supplierId)) {
      params.push(positiveInt(req.query.supplierId));
      where.push(`c.supplier_id = $${params.length}`);
    }
    if (positiveInt(req.query.inventoryItemId)) {
      params.push(positiveInt(req.query.inventoryItemId));
      where.push(`c.inventory_item_id = $${params.length}`);
    }
    if (scope?.mode === 'assigned') {
      params.push(scope.location_ids);
      where.push(`(i.location_id = ANY($${params.length}::bigint[]))`);
    }
    const { rows } = await pool.query(
      `SELECT c.*, s.name AS supplier_name, i.name AS inventory_item_name, i.unit AS inventory_unit
         FROM restaurant_inventory_supplier_catalog c
         JOIN restaurant_inventory_suppliers s ON s.id = c.supplier_id AND s.restaurant_id = c.restaurant_id
         JOIN restaurant_inventory_items i ON i.id = c.inventory_item_id AND i.restaurant_id = c.restaurant_id
          AND i.is_active = TRUE AND i.deleted_at IS NULL
        WHERE ${where.join(' AND ')}
        ORDER BY s.name ASC, i.name ASC`,
      params
    );
    res.json({ catalog: rows });
  } catch (error) { next(error); }
};

exports.upsertSupplierCatalog = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, MANAGE_INVENTORY);
    const supplierId = positiveInt(req.body.supplierId || req.body.supplier_id);
    const inventoryItemId = positiveInt(req.body.inventoryItemId || req.body.inventory_item_id);
    const packQuantity = quantity(req.body.packQuantity ?? req.body.pack_quantity ?? 1, 'packQuantity');
    const packUnit = text(req.body.packUnit || req.body.pack_unit, 24);
    const unitCost = Number(req.body.unitCost ?? req.body.unit_cost ?? 0);
    const currencyCode = restaurantCurrency(
      restaurant, req.body.currencyCode || req.body.currency_code
    ) || '';
    const leadTimeDays = req.body.leadTimeDays ?? req.body.lead_time_days;
    if (!supplierId || !inventoryItemId || !packUnit) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        supplierId: 'Supplier is required', inventoryItemId: 'Inventory item is required', packUnit: 'Pack unit is required',
      });
    }
    if (!Number.isFinite(unitCost) || unitCost < 0 || unitCost > 100000000) {
      throw new AppError('Validation failed', 400, 'validation_failed', { unitCost: 'Unit cost must be non-negative' });
    }
    if (!isValidCurrencyCode(currencyCode)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { currencyCode: 'Currency must be a valid ISO 4217 code' });
    }
    const unitCostRaw = String(req.body.unitCost ?? req.body.unit_cost ?? 0).trim();
    const unitCostFraction = unitCostRaw.includes('.') ? unitCostRaw.split('.')[1].length : 0;
    if (!/^\d+(\.\d+)?$/.test(unitCostRaw) || unitCostFraction > minorUnitDecimals(currencyCode)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        unitCost: `Amount has more decimal places than ${currencyCode} allows`,
      });
    }
    if (packQuantity <= 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', { packQuantity: 'Pack quantity must be greater than zero' });
    }
    const lead = leadTimeDays === undefined || leadTimeDays === null || leadTimeDays === '' ? null : Number(leadTimeDays);
    if (lead !== null && (!Number.isInteger(lead) || lead < 0 || lead > 365)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { leadTimeDays: 'Lead time must be between 0 and 365 days' });
    }
    const result = await withTransaction(pool, async (client) => {
      const { rows: [refs] } = await client.query(
        `SELECT s.id AS supplier_id, i.id AS inventory_item_id, i.location_id
           FROM restaurant_inventory_suppliers s
           CROSS JOIN restaurant_inventory_items i
          WHERE s.id = $1 AND s.restaurant_id = $3 AND s.is_active = TRUE AND s.status = 'active'
            AND i.id = $2 AND i.restaurant_id = $3 AND i.is_active = TRUE AND i.deleted_at IS NULL`,
        [supplierId, inventoryItemId, restaurantId]
      );
      if (!refs) throw new AppError('Supplier or inventory item not found', 404, 'inventory_reference_not_found');
      if (restaurant.effective_role !== 'owner' && restaurant.effective_membership_id) {
        assertScopedLocation(await getLocationScope(restaurant,req.user.id,client),refs.location_id);
      }
      const { rows: [catalog] } = await client.query(
        `INSERT INTO restaurant_inventory_supplier_catalog
           (restaurant_id, supplier_id, inventory_item_id, supplier_sku, pack_quantity,
            pack_unit, unit_cost, currency_code, lead_time_days, is_preferred, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (restaurant_id, supplier_id, inventory_item_id)
         DO UPDATE SET supplier_sku = EXCLUDED.supplier_sku,
                       pack_quantity = EXCLUDED.pack_quantity,
                       pack_unit = EXCLUDED.pack_unit,
                       unit_cost = EXCLUDED.unit_cost,
                       currency_code = EXCLUDED.currency_code,
                       lead_time_days = EXCLUDED.lead_time_days,
                       is_preferred = EXCLUDED.is_preferred,
                       is_active = TRUE,
                       updated_at = NOW()
         RETURNING *`,
        [restaurantId, supplierId, inventoryItemId, text(req.body.supplierSku || req.body.supplier_sku, 80),
          packQuantity, packUnit, unitCost, currencyCode, lead,
          req.body.isPreferred === true || req.body.is_preferred === true, req.user.id]
      );
      await logInventoryAudit(client, auditEntry(restaurant, 'supplier_catalog_upserted', 'supplier_catalog', catalog.id, req, {
        supplierId, inventoryItemId, unitCost: catalog.unit_cost, currencyCode: catalog.currency_code,
      }));
      return catalog;
    });
    res.status(201).json({ catalog: result });
  } catch (error) { next(error); }
};

// ── Transfers: area moves and inter-store lot moves ────────────────────────
// One lot ledger. An area transfer records stock moving between storage
// areas of one store and never changes on-hand; its quantity is still
// bounded by available stock so the record can never claim more than the
// store holds. A store transfer moves real stock: FEFO usable lots are
// re-homed to an explicit destination item at a different store (lot
// number and expiry preserved, untracked remainder stays untracked, no
// invented lot), both items' on-hand move in the same transaction, and
// transfer_out / transfer_in ledger adjustments record both legs.
// Expired, quarantined, and reserved stock never transfers. Status is
// forward-only: pending may complete or cancel, terminal rows are
// immutable. A store transfer is either immediate (born completed, stock
// moved atomically) or in-transit (D-2703): dispatch deducts the source
// and stages the lot share at the destination in in_transit lots that are
// on hand nowhere; only receiving confirmation at the destination store
// credits destination stock, for what actually arrived. A shortfall
// closed by a manager with a reason is discrepancy, never destination
// stock. In-transit rows cannot be flipped or cancelled by status edit.

const TRANSFER_TRANSITIONS = {
  pending: new Set(['completed', 'cancelled']),
  in_transit: new Set(),
  partially_received: new Set(),
  completed: new Set(),
  cancelled: new Set(),
};

exports.listTransfers = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const transferScope = await getTransferScope(restaurant, req.user.id);
    const scope = transferScope?.mode === 'assigned'
      ? { sql: ' AND (t.location_id = ANY($2::bigint[]) OR t.to_location_id = ANY($2::bigint[]))', values: [transferScope.location_ids] }
      : { sql: '', values: [] };
    const { rows } = await pool.query(
      `SELECT t.*, TRIM(CONCAT(u.first_name, ' ', u.last_name)) AS transferred_by_name,
              fl.name AS from_location_name, tl.name AS to_location_name,
              di.name AS destination_item_name
         FROM restaurant_inventory_transfers t
         LEFT JOIN users u ON u.id = t.transferred_by
         LEFT JOIN restaurant_locations fl
           ON fl.id = t.from_location_id AND fl.restaurant_id = t.restaurant_id
         LEFT JOIN restaurant_locations tl
           ON tl.id = t.to_location_id AND tl.restaurant_id = t.restaurant_id
         LEFT JOIN restaurant_inventory_items di
           ON di.id = t.destination_item_id AND di.restaurant_id = t.restaurant_id
        WHERE t.restaurant_id = $1${scope.sql} ORDER BY t.created_at DESC LIMIT 201`,
      [restaurantId, ...scope.values]
    );
    res.json({ transfers: rows.slice(0, 200), truncated: rows.length > 200 });
  } catch (error) { next(error); }
};

// Per-store rollup for HQ: usable / reserved / expired / quarantined / low
// per location, scoped to the caller's stores. Stock value is only summed
// when every priced item at the store shares one currency; mixed
// currencies report the codes and a null value, never an invented FX rate.
exports.getStoreRollup = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const scope = await getTransferScope(restaurant, req.user.id);
    const params = [restaurantId];
    let scopeSql = '';
    if (scope?.mode === 'assigned') {
      params.push(scope.location_ids);
      scopeSql = ` AND i.location_id = ANY($${params.length}::bigint[])`;
    }
    const usable = usableQuantitySql('i', 'lots');
    const { rows: inTransitRows } = await pool.query(
      `SELECT to_location_id,
              COUNT(*)::int AS in_transit_count,
              COALESCE(SUM(quantity - received_quantity - discrepancy_quantity), 0) AS in_transit_quantity,
              COUNT(*) FILTER (WHERE dispatched_at IS NOT NULL
                AND dispatched_at < NOW() - INTERVAL '48 hours')::int AS overdue_count
         FROM restaurant_inventory_transfers
        WHERE restaurant_id = $1 AND kind = 'store'
          AND status IN ('in_transit', 'partially_received')
        GROUP BY to_location_id`,
      [restaurantId]
    );
    const inTransitByLocation = new Map(inTransitRows.map((row) => [
      row.to_location_id == null ? null : Number(row.to_location_id), row,
    ]));
    const { rows } = await pool.query(
      `SELECT i.location_id, loc.name AS location_name,
              COUNT(*)::int AS item_count,
              COALESCE(SUM(${usable}), 0) AS usable_quantity,
              COALESCE(SUM(COALESCE(reserved.quantity, 0)), 0) AS reserved_quantity,
              COALESCE(SUM(COALESCE(lots.expired_quantity, 0)), 0) AS expired_quantity,
              COALESCE(SUM(COALESCE(lots.quarantined_quantity, 0)), 0) AS quarantined_quantity,
              COUNT(*) FILTER (
                WHERE GREATEST(0, ${usable} - COALESCE(reserved.quantity, 0)) <= i.reorder_point
                  AND i.reorder_point > 0
              )::int AS low_count,
              COALESCE(
                jsonb_agg(DISTINCT i.unit_cost_currency_code)
                  FILTER (WHERE i.unit_cost_currency_code IS NOT NULL AND i.unit_cost > 0),
                '[]'::jsonb
              ) AS cost_currencies,
              COALESCE(SUM(${usable} * i.unit_cost)
                FILTER (WHERE i.unit_cost > 0 AND i.unit_cost_currency_code IS NOT NULL), 0) AS stock_value
         FROM restaurant_inventory_items i
         LEFT JOIN restaurant_locations loc
           ON loc.id = i.location_id AND loc.restaurant_id = i.restaurant_id
         LEFT JOIN ${lotTotalsSubquery('$1')} lots ON lots.inventory_item_id = i.id
         LEFT JOIN ${reservedQuantitySubquery('$1')} reserved
           ON reserved.inventory_item_id = i.id
        WHERE i.restaurant_id = $1 AND i.is_active = TRUE AND i.deleted_at IS NULL${scopeSql}
        GROUP BY i.location_id, loc.name
        ORDER BY loc.name ASC NULLS LAST
        LIMIT 501`,
      params
    );
    const stores = rows.slice(0, 500).map((row) => {
      const currencies = Array.isArray(row.cost_currencies) ? row.cost_currencies : [];
      return {
        locationId: row.location_id == null ? null : Number(row.location_id),
        locationName: row.location_name || null,
        itemCount: Number(row.item_count) || 0,
        usableQuantity: round3(row.usable_quantity),
        reservedQuantity: round3(row.reserved_quantity),
        expiredQuantity: round3(row.expired_quantity),
        quarantinedQuantity: round3(row.quarantined_quantity),
        lowCount: Number(row.low_count) || 0,
        costCurrencies: currencies,
        stockValue: currencies.length === 1 ? round3(row.stock_value) : null,
        stockValueCurrency: currencies.length === 1 ? currencies[0] : null,
        inTransitQuantity: round3(inTransitByLocation.get(
          row.location_id == null ? null : Number(row.location_id))?.in_transit_quantity || 0),
        inTransitCount: Number(inTransitByLocation.get(
          row.location_id == null ? null : Number(row.location_id))?.in_transit_count || 0),
        inTransitOverdueCount: Number(inTransitByLocation.get(
          row.location_id == null ? null : Number(row.location_id))?.overdue_count || 0),
      };
    });
    res.json({ stores, truncated: rows.length > 500 });
  } catch (error) { next(error); }
};

exports.createTransfer = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, UPDATE_INVENTORY);
    const scope = await getTransferScope(restaurant, req.user.id);
    const itemId = positiveInt(req.body.itemId);
    const destinationItemId = positiveInt(req.body.destinationItemId);
    const amount = quantity(req.body.quantity);
    if (!itemId || amount <= 0) throw new AppError('Validation failed', 400, 'validation_failed', { itemId: 'Item is required', quantity: 'Must be greater than zero' });
    if (destinationItemId && destinationItemId === itemId) {
      throw new AppError('Validation failed', 400, 'validation_failed', { destinationItemId: 'Destination must be a different item' });
    }
    const kind = destinationItemId ? 'store' : 'area';
    const requestedStatus = TRANSFER_STATUSES.has(req.body.status) ? req.body.status : 'completed';
    if (kind === 'store' && !['completed', 'in_transit'].includes(requestedStatus)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        status: 'A store transfer is immediate (completed) or dispatched in transit; it cannot be pending or cancelled',
      });
    }
    if (kind === 'area' && ['in_transit', 'partially_received'].includes(requestedStatus)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        status: 'Only a store transfer can be in transit',
      });
    }
    const clientOperationId = operationId(req.body.clientOperationId);
    const hash = payloadHash({
      itemId,
      destinationItemId: destinationItemId || null,
      kind,
      quantity: canonicalQuantity(amount),
      fromAreaId: positiveInt(req.body.fromAreaId),
      toAreaId: positiveInt(req.body.toAreaId),
      fromAreaName: canonicalText(text(req.body.fromAreaName, 160), 160),
      toAreaName: canonicalText(text(req.body.toAreaName, 160), 160),
      status: requestedStatus,
      note: canonicalText(text(req.body.note, 1000)),
    });
    const result = await withTransaction(pool, async (client) => {
      if (clientOperationId) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`inventory-transfer:${restaurantId}:${clientOperationId}`]);
        const { rows: [existing] } = await client.query(
          `SELECT * FROM restaurant_inventory_transfers WHERE restaurant_id = $1 AND client_operation_id = $2`,
          [restaurantId, clientOperationId]
        );
        if (existing) {
          if (scope?.mode === 'assigned'
            && !scope.location_ids.includes(Number(existing.location_id))) {
            throw new AppError('Transfer not found', 404, 'inventory_transfer_not_found');
          }
          const legacyHash = kind === 'area' ? payloadHash({
            itemId,
            quantity: canonicalQuantity(amount),
            fromAreaId: positiveInt(req.body.fromAreaId),
            toAreaId: positiveInt(req.body.toAreaId),
            fromAreaName: canonicalText(text(req.body.fromAreaName, 160), 160),
            toAreaName: canonicalText(text(req.body.toAreaName, 160), 160),
            status: requestedStatus,
            note: canonicalText(text(req.body.note, 1000)),
          }) : null;
          if (!existing.payload_hash || (existing.payload_hash !== hash && existing.payload_hash !== legacyHash)) {
            throw new AppError('Transfer retry payload does not match the recorded operation', 409, 'idempotency_conflict');
          }
          return { transfer: existing, replayed: true };
        }
      }
      // Lock both items in id order so opposing transfers cannot deadlock.
      const lockIds = destinationItemId ? [itemId, destinationItemId].sort((a, b) => a - b) : [itemId];
      const { rows: lockedItems } = await client.query(
        `SELECT id, name, unit, location_id, quantity FROM restaurant_inventory_items
          WHERE id = ANY($1::bigint[]) AND restaurant_id = $2
            AND is_active = TRUE AND deleted_at IS NULL
          ORDER BY id ASC FOR UPDATE`,
        [lockIds, restaurantId]
      );
      const item = lockedItems.find((row) => Number(row.id) === itemId);
      if (!item) throw new AppError('Item not found', 404, 'inventory_item_not_found');
      const destination = destinationItemId
        ? lockedItems.find((row) => Number(row.id) === destinationItemId)
        : null;
      if (destinationItemId && !destination) {
        throw new AppError('Destination item not found', 404, 'inventory_item_not_found');
      }
      if (restaurant.effective_role !== 'owner' && restaurant.effective_membership_id) {
        const locationScope = await getLocationScope(restaurant, req.user.id, client);
        assertScopedLocation(locationScope, item.location_id);
        if (destination) assertScopedLocation(locationScope, destination.location_id);
      }
      const breakdown = await getStockBreakdown(client, restaurantId, itemId);
      if (!breakdown || amount > breakdown.availableQuantity) {
        throw new AppError(
          'Transfer quantity exceeds available stock at the source store',
          409, 'inventory_insufficient_available',
          {
            requestedQuantity: amount,
            availableQuantity: breakdown ? breakdown.availableQuantity : 0,
            reservedQuantity: breakdown ? breakdown.reservedQuantity : 0,
            expiredQuantity: breakdown ? breakdown.expiredQuantity : 0,
            quarantinedQuantity: breakdown ? breakdown.quarantinedQuantity : 0,
          }
        );
      }

      if (kind === 'area') {
        const fromAreaId = positiveInt(req.body.fromAreaId);
        const toAreaId = positiveInt(req.body.toAreaId);
        const { rows: areas } = await client.query(
          `SELECT id, name FROM restaurant_inventory_storage_areas
            WHERE restaurant_id = $1 AND id = ANY($2::bigint[]) AND is_active = TRUE`,
          [restaurantId, [fromAreaId, toAreaId].filter(Boolean)]
        );
        const fromName = areas.find((area) => Number(area.id) === fromAreaId)?.name || text(req.body.fromAreaName, 160);
        const toName = areas.find((area) => Number(area.id) === toAreaId)?.name || text(req.body.toAreaName, 160);
        if (!fromName || !toName || fromName === toName) {
          throw new AppError('Validation failed', 400, 'validation_failed', { areas: 'Different source and destination areas are required' });
        }
        const { rows: [transfer] } = await client.query(
          `INSERT INTO restaurant_inventory_transfers
             (restaurant_id, location_id, item_id, item_name, quantity, unit, from_area_id, to_area_id,
              from_area_name, to_area_name, status, note, transferred_by, client_operation_id, payload_hash,
              kind, completed_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'area',
                   CASE WHEN $11::varchar = 'completed' THEN NOW() ELSE NULL END) RETURNING *`,
          [restaurantId, item.location_id || null, item.id, item.name, amount, item.unit, fromAreaId, toAreaId,
            fromName, toName, requestedStatus, text(req.body.note, 1000), req.user.id, clientOperationId, hash]
        );
        await logInventoryAudit(client, auditEntry(restaurant, 'transfer_created', 'transfer', transfer.id, req, {
          itemId: transfer.item_id,
          itemName: transfer.item_name,
          quantity: transfer.quantity,
          unit: transfer.unit,
          fromAreaName: transfer.from_area_name,
          toAreaName: transfer.to_area_name,
          status: transfer.status,
          kind: 'area',
        }, clientOperationId));
        return { transfer, replayed: false };
      }

      // Store transfer: explicit destination, different store, same unit.
      if (item.location_id == null || destination.location_id == null
        || Number(item.location_id) === Number(destination.location_id)) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          destinationItemId: 'Source and destination items must belong to different stores',
        });
      }
      if (!sameUnit(item.unit, destination.unit)) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          destinationItemId: 'Source and destination items must share a unit',
        });
      }
      const { rows: locations } = await client.query(
        `SELECT id, name FROM restaurant_locations
          WHERE restaurant_id = $1 AND id = ANY($2::bigint[])`,
        [restaurantId, [item.location_id, destination.location_id]]
      );
      const fromLocationName = locations.find((l) => Number(l.id) === Number(item.location_id))?.name || null;
      const toLocationName = locations.find((l) => Number(l.id) === Number(destination.location_id))?.name || null;
      if (!fromLocationName || !toLocationName) {
        throw new AppError('Store not found', 404, 'restaurant_location_not_found');
      }

      // FEFO usable lots move first, preserving lot number and expiry.
      // Lots pinned to another store are not this item's stock to move;
      // a shortfall against the lot-backed share fails closed.
      const inTransit = requestedStatus === 'in_transit';
      const lotBacked = round3(Math.min(amount, breakdown.usableLotQuantity));
      const { rows: lots } = await client.query(
        `SELECT id, lot_number, quantity, expires_at FROM restaurant_inventory_lots
          WHERE restaurant_id = $1 AND inventory_item_id = $2 AND quantity > 0
            AND status = 'active'
            AND (expires_at IS NULL OR expires_at > NOW())
            AND (location_id = $3 OR location_id IS NULL)
          ORDER BY expires_at ASC NULLS LAST, created_at ASC, id ASC
          FOR UPDATE`,
        [restaurantId, itemId, item.location_id]
      );
      let remainingLot = lotBacked;
      const lotPlan = [];
      for (const lot of lots) {
        if (remainingLot <= 0) break;
        const take = round3(Math.min(Number(lot.quantity), remainingLot));
        if (take <= 0) continue;
        lotPlan.push({ lot, take });
        remainingLot = round3(remainingLot - take);
      }
      if (remainingLot > 0) {
        throw new AppError(
          'Lot stock for this item is recorded at a different store. Reconcile the lots before transferring stock.',
          409, 'inventory_consistency_conflict',
          { inventoryItemId: itemId, expectedLotQuantity: lotBacked, allocatedLotQuantity: round3(lotBacked - remainingLot) }
        );
      }
      const untrackedMoved = round3(amount - lotBacked);
      const sourceAfter = round3(Number(item.quantity) - amount);
      const destinationAfter = inTransit
        ? round3(Number(destination.quantity))
        : round3(Number(destination.quantity) + amount);

      const { rows: [transfer] } = await client.query(
        `INSERT INTO restaurant_inventory_transfers
           (restaurant_id, location_id, item_id, item_name, quantity, unit,
            from_area_name, to_area_name, status, note, transferred_by,
            client_operation_id, payload_hash, kind, destination_item_id,
            from_location_id, to_location_id, lot_quantity, completed_at,
            received_quantity, received_lot_quantity, dispatched_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$17,$9,$10,$11,$12,'store',$13,$14,$15,$16,
                 CASE WHEN $17::varchar = 'completed' THEN NOW() ELSE NULL END,
                 CASE WHEN $17::varchar = 'completed' THEN $5::numeric ELSE 0 END,
                 CASE WHEN $17::varchar = 'completed' THEN $16::numeric ELSE 0 END,
                 CASE WHEN $17::varchar = 'in_transit' THEN NOW() ELSE NULL END)
         RETURNING *`,
        [restaurantId, item.location_id, item.id, item.name, amount, item.unit,
          fromLocationName, toLocationName, text(req.body.note, 1000), req.user.id,
          clientOperationId, hash, destination.id, item.location_id,
          destination.location_id, lotBacked, requestedStatus]
      );

      const movedLots = [];
      for (const { lot, take } of lotPlan) {
        await client.query(
          `UPDATE restaurant_inventory_lots SET quantity = quantity - $1, updated_at = NOW() WHERE id = $2`,
          [take, lot.id]
        );
        const created = await createLot(client, {
          restaurantId,
          inventoryItemId: destination.id,
          locationId: destination.location_id,
          lotNumber: lot.lot_number,
          quantity: take,
          expiresAt: lot.expires_at,
          receivedBy: req.user.id,
          status: inTransit ? 'in_transit' : null,
        });
        await client.query(
          `UPDATE restaurant_inventory_lots SET transfer_id = $1 WHERE id = $2`,
          [transfer.id, created.id]
        );
        movedLots.push({ fromLotId: Number(lot.id), toLotId: Number(created.id), quantity: take, lotNumber: lot.lot_number, expiresAt: lot.expires_at });
      }

      await client.query(
        `UPDATE restaurant_inventory_items SET quantity = $1, updated_at = NOW() WHERE id = $2`,
        [sourceAfter, item.id]
      );
      if (!inTransit) {
        await client.query(
          `UPDATE restaurant_inventory_items SET quantity = $1, updated_at = NOW() WHERE id = $2`,
          [destinationAfter, destination.id]
        );
      }
      await client.query(
        `INSERT INTO restaurant_inventory_adjustments
           (restaurant_id, location_id, item_id, item_name, adjustment_type, quantity_delta,
            quantity_after, note, reason, adjusted_by, source_type, source_id)
         VALUES ($1,$2,$3,$4,'transfer_out',$5,$6,$7,'store_transfer',$8,'transfer',$9)`,
        [restaurantId, item.location_id, item.id, item.name, -amount, sourceAfter,
          inTransit
            ? `Dispatched ${amount} ${item.unit} in transit to ${toLocationName} (${destination.name}).`
            : `Transferred ${amount} ${item.unit} to ${toLocationName} (${destination.name}).`,
          req.user.id, transfer.id]
      );
      if (!inTransit) {
        await client.query(
          `INSERT INTO restaurant_inventory_adjustments
             (restaurant_id, location_id, item_id, item_name, adjustment_type, quantity_delta,
              quantity_after, note, reason, adjusted_by, source_type, source_id)
           VALUES ($1,$2,$3,$4,'transfer_in',$5,$6,$7,'store_transfer',$8,'transfer',$9)`,
          [restaurantId, destination.location_id, destination.id, destination.name, amount, destinationAfter,
            `Received ${amount} ${destination.unit} from ${fromLocationName} (${item.name}).`,
            req.user.id, transfer.id]
        );
      }
      await syncMappedMenuAvailability(client, restaurantId, {
        inventoryItemId: item.id, locationId: item.location_id, apply: true, createdBy: req.user.id,
      });
      if (!inTransit) {
        await syncMappedMenuAvailability(client, restaurantId, {
          inventoryItemId: destination.id, locationId: destination.location_id, apply: true, createdBy: req.user.id,
        });
      }
      await logInventoryAudit(client, auditEntry(restaurant, inTransit ? 'transfer_dispatched' : 'transfer_created', 'transfer', transfer.id, req, {
        itemId: transfer.item_id,
        itemName: transfer.item_name,
        destinationItemId: Number(destination.id),
        destinationItemName: destination.name,
        quantity: transfer.quantity,
        unit: transfer.unit,
        fromLocationId: Number(item.location_id),
        toLocationId: Number(destination.location_id),
        lotQuantity: lotBacked,
        untrackedQuantity: untrackedMoved,
        movedLots,
        status: transfer.status,
        kind: 'store',
      }, clientOperationId));
      return { transfer, replayed: false, movedLots, untrackedQuantity: untrackedMoved };
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) { next(error); }
};

exports.updateTransfer = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const transferId = positiveInt(req.params.transferId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, MANAGE_INVENTORY);
    const scope = await getTransferScope(restaurant, req.user.id);
    if (!transferId) throw new AppError('Transfer not found', 404, 'inventory_transfer_not_found');
    if (!TRANSFER_STATUSES.has(req.body.status)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        status: 'Status must be pending, completed, or cancelled',
      });
    }
    if (['in_transit', 'partially_received'].includes(req.body.status)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        status: 'In-transit state is set by dispatch and receiving confirmation, not by status edit',
      });
    }
    const scopeClause = scope?.mode === 'assigned'
      ? ' AND (location_id = ANY($3::bigint[]))' : '';
    const transfer = await withTransaction(pool, async (client) => {
      const { rows: [existing] } = await client.query(
        `SELECT * FROM restaurant_inventory_transfers
          WHERE id = $1 AND restaurant_id = $2${scopeClause} FOR UPDATE`,
        [transferId, restaurantId, ...(scope?.mode === 'assigned' ? [scope.location_ids] : [])]
      );
      if (!existing) throw new AppError('Transfer not found', 404, 'inventory_transfer_not_found');
      const allowed = TRANSFER_TRANSITIONS[existing.status] || new Set();
      if (existing.status !== req.body.status && !allowed.has(req.body.status)) {
        throw new AppError(
          `A ${existing.status} transfer cannot become ${req.body.status}`,
          409, 'inventory_transfer_transition_invalid',
          { fromStatus: existing.status, toStatus: req.body.status, kind: existing.kind || 'area' }
        );
      }
      if (existing.status === req.body.status) return existing;
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_inventory_transfers
            SET status = $1, updated_at = NOW(),
                completed_at = CASE WHEN $1::varchar = 'completed' THEN NOW() ELSE completed_at END
          WHERE id = $2 AND restaurant_id = $3
          RETURNING *`,
        [req.body.status, transferId, restaurantId]
      );
      await logInventoryAudit(client, auditEntry(restaurant, 'transfer_updated', 'transfer', updated.id, req, {
        status: updated.status,
        fromStatus: existing.status,
        kind: updated.kind || 'area',
      }));
      return updated;
    });
    res.json({ transfer });
  } catch (error) { next(error); }
};

// D-2703/D-2704: receiving confirmation for an in-transit store transfer.
// Only the destination store confirms what arrived; the source store cannot
// confirm its own dispatch. Destination stock is credited for the received
// quantity only. A shortfall may be closed as discrepancy by a manager with
// a reason: staged lots for the missing share are written off and the loss
// ledgers as transfer_discrepancy at zero destination delta (the stock
// never arrived; it already left the source at dispatch). Partial receipts
// leave the remainder in transit. Replay-safe by client operation id.
exports.receiveTransfer = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const transferId = positiveInt(req.params.transferId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, UPDATE_INVENTORY);
    const scope = await getTransferScope(restaurant, req.user.id);
    if (!transferId) throw new AppError('Transfer not found', 404, 'inventory_transfer_not_found');
    const receivedQty = quantity(req.body.quantity ?? 0);
    const discrepancyQty = quantity(req.body.discrepancyQuantity ?? req.body.discrepancy_quantity ?? 0, 'discrepancyQuantity');
    if (receivedQty <= 0 && discrepancyQty <= 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        quantity: 'Received or discrepancy quantity must be greater than zero',
      });
    }
    const note = text(req.body.note, 1000);
    if (discrepancyQty > 0) {
      await requireInventoryPermission(req.user.id, restaurant, MANAGE_INVENTORY);
      if (!note) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          note: 'A reason is required to close a transfer short',
        });
      }
    }
    const clientOperationId = operationId(req.body.clientOperationId);
    const hash = payloadHash({
      transferId,
      quantity: canonicalQuantity(receivedQty),
      discrepancyQuantity: canonicalQuantity(discrepancyQty),
      note: canonicalText(note),
    });
    const result = await withTransaction(pool, async (client) => {
      if (clientOperationId) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
          [`inventory-transfer-receive:${restaurantId}:${clientOperationId}`]);
        const { rows: [existingReceipt] } = await client.query(
          `SELECT * FROM restaurant_inventory_transfer_receipts
            WHERE restaurant_id = $1 AND client_operation_id = $2`,
          [restaurantId, clientOperationId]
        );
        if (existingReceipt) {
          if (Number(existingReceipt.transfer_id) !== transferId
            || !existingReceipt.payload_hash || existingReceipt.payload_hash !== hash) {
            throw new AppError('Receiving retry payload does not match the recorded operation', 409, 'idempotency_conflict');
          }
          const { rows: [transfer] } = await client.query(
            `SELECT * FROM restaurant_inventory_transfers WHERE id = $1 AND restaurant_id = $2`,
            [transferId, restaurantId]
          );
          if (!transfer || (scope?.mode === 'assigned'
            && !scope.location_ids.includes(Number(transfer.to_location_id)))) {
            throw new AppError('Transfer not found', 404, 'inventory_transfer_not_found');
          }
          return { transfer, receipt: existingReceipt, replayed: true, expiredQuantity: 0 };
        }
      }
      const { rows: [transfer] } = await client.query(
        `SELECT * FROM restaurant_inventory_transfers
          WHERE id = $1 AND restaurant_id = $2 FOR UPDATE`,
        [transferId, restaurantId]
      );
      if (!transfer || (scope?.mode === 'assigned'
        && !scope.location_ids.includes(Number(transfer.to_location_id)))) {
        throw new AppError('Transfer not found', 404, 'inventory_transfer_not_found');
      }
      if (transfer.kind !== 'store' || !['in_transit', 'partially_received'].includes(transfer.status)) {
        throw new AppError(
          `A ${transfer.status} transfer cannot receive stock`,
          409, 'inventory_transfer_transition_invalid',
          { fromStatus: transfer.status, kind: transfer.kind || 'area' }
        );
      }
      const totalQty = Number(transfer.quantity);
      const alreadyReceived = Number(transfer.received_quantity) || 0;
      const alreadyDiscrepancy = Number(transfer.discrepancy_quantity) || 0;
      const remaining = round3(totalQty - alreadyReceived - alreadyDiscrepancy);
      if (round3(receivedQty + discrepancyQty) > remaining) {
        throw new AppError(
          'Received plus discrepancy exceeds the quantity still in transit',
          409, 'inventory_transfer_receive_exceeds',
          { remainingQuantity: remaining, requestedQuantity: round3(receivedQty + discrepancyQty) }
        );
      }
      const { rows: [destination] } = await client.query(
        `SELECT id, name, unit, location_id, quantity FROM restaurant_inventory_items
          WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND deleted_at IS NULL
          FOR UPDATE`,
        [transfer.destination_item_id, restaurantId]
      );
      if (!destination) throw new AppError('Destination item not found', 404, 'inventory_item_not_found');
      if (restaurant.effective_role !== 'owner' && restaurant.effective_membership_id) {
        const locationScope = await getLocationScope(restaurant, req.user.id, client);
        assertScopedLocation(locationScope, destination.location_id);
      }

      // Lot-backed share of this receipt, cumulative-rounded against the
      // transfer total so partial receipts activate staged lots exactly.
      const lotTotal = Number(transfer.lot_quantity) || 0;
      const receivedAfter = round3(alreadyReceived + receivedQty);
      const discrepancyAfter = round3(alreadyDiscrepancy + discrepancyQty);
      const closed = round3(receivedAfter + discrepancyAfter) >= totalQty;
      const lotTargetAfter = closed && discrepancyAfter === 0
        ? lotTotal
        : round3(lotTotal * receivedAfter / totalQty);
      const { rows: stagedLots } = await client.query(
        `SELECT id, lot_number, quantity, expires_at FROM restaurant_inventory_lots
          WHERE restaurant_id = $1 AND transfer_id = $2 AND status = 'in_transit' AND quantity > 0
          ORDER BY expires_at ASC NULLS LAST, created_at ASC, id ASC
          FOR UPDATE`,
        [restaurantId, transferId]
      );
      const stagedTotal = round3(stagedLots.reduce((sum, lot) => sum + Number(lot.quantity), 0));
      const lotAlreadyActivated = Number(transfer.received_lot_quantity) || 0;
      let lotBudget = Math.max(0, Math.min(stagedTotal, round3(lotTargetAfter - lotAlreadyActivated)));
      const lotActivatedNow = lotBudget;
      let expiredQuantity = 0;
      const activatedLots = [];
      for (const lot of stagedLots) {
        if (lotBudget <= 0) break;
        const take = round3(Math.min(Number(lot.quantity), lotBudget));
        if (take <= 0) continue;
        lotBudget = round3(lotBudget - take);
        if (lot.expires_at && new Date(lot.expires_at).getTime() <= Date.now()) {
          expiredQuantity = round3(expiredQuantity + take);
        }
        if (take >= Number(lot.quantity)) {
          await client.query(
            `UPDATE restaurant_inventory_lots SET status = 'active', updated_at = NOW() WHERE id = $1`,
            [lot.id]
          );
          activatedLots.push({ lotId: Number(lot.id), quantity: take, lotNumber: lot.lot_number, expiresAt: lot.expires_at });
        } else {
          await client.query(
            `UPDATE restaurant_inventory_lots SET quantity = quantity - $1, updated_at = NOW() WHERE id = $2`,
            [take, lot.id]
          );
          const created = await createLot(client, {
            restaurantId,
            inventoryItemId: destination.id,
            locationId: destination.location_id,
            lotNumber: lot.lot_number,
            quantity: take,
            expiresAt: lot.expires_at,
            receivedBy: req.user.id,
          });
          await client.query(
            `UPDATE restaurant_inventory_lots SET transfer_id = $1 WHERE id = $2`,
            [transfer.id, created.id]
          );
          activatedLots.push({ lotId: Number(created.id), quantity: take, lotNumber: lot.lot_number, expiresAt: lot.expires_at });
        }
      }
      if (closed) {
        // Whatever is still staged never arrived: write it off so it can
        // never become usable destination stock.
        await client.query(
          `UPDATE restaurant_inventory_lots
              SET quantity = 0, status = 'written_off',
                  written_off_at = NOW(), written_off_by = $3, updated_at = NOW()
            WHERE restaurant_id = $1 AND transfer_id = $2 AND status = 'in_transit'`,
          [restaurantId, transferId, req.user.id]
        );
      }

      const destinationAfter = round3(Number(destination.quantity) + receivedQty);
      if (receivedQty > 0) {
        await client.query(
          `UPDATE restaurant_inventory_items SET quantity = $1, updated_at = NOW() WHERE id = $2`,
          [destinationAfter, destination.id]
        );
        await client.query(
          `INSERT INTO restaurant_inventory_adjustments
             (restaurant_id, location_id, item_id, item_name, adjustment_type, quantity_delta,
              quantity_after, note, reason, adjusted_by, source_type, source_id)
           VALUES ($1,$2,$3,$4,'transfer_in',$5,$6,$7,'store_transfer',$8,'transfer',$9)`,
          [restaurantId, destination.location_id, destination.id, destination.name, receivedQty, destinationAfter,
            `Received ${receivedQty} ${destination.unit} from in-transit transfer #${transfer.id} (${transfer.from_area_name}).`,
            req.user.id, transfer.id]
        );
      }
      if (discrepancyQty > 0) {
        await client.query(
          `INSERT INTO restaurant_inventory_adjustments
             (restaurant_id, location_id, item_id, item_name, adjustment_type, quantity_delta,
              quantity_after, note, reason, adjusted_by, source_type, source_id)
           VALUES ($1,$2,$3,$4,'transfer_discrepancy',0,$5,$6,'store_transfer_discrepancy',$7,'transfer',$8)`,
          [restaurantId, destination.location_id, destination.id, destination.name, destinationAfter,
            `Transfer #${transfer.id} closed short by ${discrepancyQty} ${destination.unit}: ${note}`,
            req.user.id, transfer.id]
        );
      }
      const nextStatus = closed ? 'completed' : 'partially_received';
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_inventory_transfers
            SET status = $1, received_quantity = $2, discrepancy_quantity = $3,
                received_lot_quantity = $7,
                received_at = CASE WHEN $1::varchar = 'completed' THEN NOW() ELSE received_at END,
                completed_at = CASE WHEN $1::varchar = 'completed' THEN NOW() ELSE completed_at END,
                received_by = $4, updated_at = NOW()
          WHERE id = $5 AND restaurant_id = $6
          RETURNING *`,
        [nextStatus, receivedAfter, discrepancyAfter, req.user.id, transferId, restaurantId,
          round3(lotAlreadyActivated + lotActivatedNow)]
      );
      const { rows: [receipt] } = await client.query(
        `INSERT INTO restaurant_inventory_transfer_receipts
           (restaurant_id, transfer_id, quantity, discrepancy_quantity, note,
            received_by, client_operation_id, payload_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [restaurantId, transferId, receivedQty, discrepancyQty, note, req.user.id, clientOperationId, hash]
      );
      await syncMappedMenuAvailability(client, restaurantId, {
        inventoryItemId: destination.id, locationId: destination.location_id, apply: true, createdBy: req.user.id,
      });
      await logInventoryAudit(client, auditEntry(restaurant, 'transfer_received', 'transfer', transfer.id, req, {
        destinationItemId: Number(destination.id),
        receivedQuantity: receivedQty,
        discrepancyQuantity: discrepancyQty,
        remainingQuantity: round3(totalQty - receivedAfter - discrepancyAfter),
        expiredQuantity,
        activatedLots,
        status: nextStatus,
        kind: 'store',
      }, clientOperationId));
      return { transfer: updated, receipt, replayed: false, expiredQuantity, activatedLots };
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) { next(error); }
};

exports.listReceipts = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const scope = transferScopeClause(await getTransferScope(restaurant, req.user.id), 2);
    const { rows } = await pool.query(
      `SELECT r.*, TRIM(CONCAT(u.first_name, ' ', u.last_name)) AS received_by_name,
              COALESCE(jsonb_agg(to_jsonb(l) ORDER BY l.id) FILTER (WHERE l.id IS NOT NULL), '[]'::jsonb) AS lines
         FROM restaurant_inventory_receipts r
         LEFT JOIN restaurant_inventory_receipt_lines l
           ON l.receipt_id = r.id
          AND l.restaurant_id = r.restaurant_id
         LEFT JOIN users u ON u.id = r.received_by
        WHERE r.restaurant_id = $1${scope.sql.replaceAll('t.location_id', 'r.location_id')}
        GROUP BY r.id, u.first_name, u.last_name
        ORDER BY r.created_at DESC LIMIT 100`,
      [restaurantId, ...scope.values]
    );
    res.json({ receipts: rows });
  } catch (error) { next(error); }
};

exports.exportReceiptsCsv = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const scope = transferScopeClause(await getTransferScope(restaurant, req.user.id), 2);
    const { rows } = await pool.query(
      `SELECT r.id, r.received_at, r.location_id, l.name AS location_name,
              r.supplier_id, r.supplier_name, r.invoice_number, r.status,
              r.purchase_request_id, r.invoice_match_status,
              r.invoice_total_cents, r.invoice_currency_code,
              r.general_note, r.received_by,
              TRIM(CONCAT(u.first_name, ' ', u.last_name)) AS received_by_name
         FROM restaurant_inventory_receipts r
         LEFT JOIN restaurant_locations l ON l.id = r.location_id
         LEFT JOIN users u ON u.id = r.received_by
        WHERE r.restaurant_id = $1${scope.sql.replaceAll('t.location_id', 'r.location_id')}
        ORDER BY r.received_at DESC LIMIT 10000`,
      [restaurantId, ...scope.values]
    );
    const columns = [
      'receipt_id', 'received_at', 'location_id', 'location_name', 'supplier_id',
      'supplier_name', 'invoice_number', 'status', 'purchase_request_id',
      'invoice_match_status', 'invoice_total_cents', 'invoice_currency_code',
      'general_note', 'received_by', 'received_by_name',
    ];
    const lines = [columns.join(',')];
    for (const row of rows) {
      lines.push([
        row.id, row.received_at, row.location_id, row.location_name, row.supplier_id,
        row.supplier_name, row.invoice_number, row.status, row.purchase_request_id,
        row.invoice_match_status, row.invoice_total_cents, row.invoice_currency_code,
        row.general_note, row.received_by, row.received_by_name,
      ].map(csvCell).join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="inventory-receipts.csv"');
    res.send(`${lines.join('\n')}\n`);
  } catch (error) { next(error); }
};

// External invoice systems often deliver their document after the stock
// receipt. Keep that reconciliation inside the same restaurant/store scope as
// receipt creation, and record every state change for later accounting export.
exports.updateReceiptInvoiceMatch = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const receiptId = positiveInt(req.params.receiptId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, UPDATE_INVENTORY);
    const status = text(req.body.invoiceMatchStatus || req.body.invoice_match_status, 24) || 'unmatched';
    if (!INVOICE_MATCH_STATUSES.has(status)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        invoiceMatchStatus: 'Unsupported invoice match status',
      });
    }
    const hasTotal = Object.prototype.hasOwnProperty.call(req.body, 'invoiceTotalCents')
      || Object.prototype.hasOwnProperty.call(req.body, 'invoice_total_cents');
    const parsedInvoiceTotal = invoiceTotalCents(
      req.body.invoiceTotalCents ?? req.body.invoice_total_cents,
    );
    const hasCurrency = Object.prototype.hasOwnProperty.call(req.body, 'invoiceCurrencyCode')
      || Object.prototype.hasOwnProperty.call(req.body, 'invoice_currency_code');
    const invoiceCurrency = hasCurrency
      ? String(req.body.invoiceCurrencyCode || req.body.invoice_currency_code || '').trim().toUpperCase()
      : null;
    if (hasCurrency && invoiceCurrency && !isValidCurrencyCode(invoiceCurrency)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        invoiceCurrencyCode: 'Currency must be a valid ISO 4217 code',
      });
    }
    const purchaseRequestId = positiveInt(req.body.purchaseRequestId || req.body.purchase_request_id);
    // Matched is never metadata alone: it needs a linked purchase request
    // (supplied now or already on the receipt) whose estimate the invoice
    // total and currency are compared against below.
    const receipt = await withTransaction(pool, async (client) => {
      const { rows: [current] } = await client.query(
        `SELECT * FROM restaurant_inventory_receipts
          WHERE id = $1 AND restaurant_id = $2
          FOR UPDATE`,
        [receiptId, restaurantId]
      );
      if (!current) throw new AppError('Receipt not found', 404, 'inventory_receipt_not_found');
      await assertLocationAccess(restaurant, req.user.id, current.location_id, client);

      // Once a receipt counts against a purchase request, that link is
      // fixed: relinking would move received quantities between requests
      // with no ledger trace. Naming the same request again is a no-op.
      if (purchaseRequestId && current.purchase_request_id
        && Number(current.purchase_request_id) !== purchaseRequestId) {
        throw new AppError(
          'This receipt already counts against a different purchase request and cannot be relinked',
          409, 'receipt_purchase_request_locked',
          { purchaseRequestId: Number(current.purchase_request_id) }
        );
      }
      const linking = Boolean(purchaseRequestId && !current.purchase_request_id);
      let request = null;
      let cumulativeReceived = null;
      let receiptStatus = current.status;
      let supplierVariance = null;
      const effectivePurchaseRequestId = purchaseRequestId || current.purchase_request_id;
      if (status === 'matched' && !effectivePurchaseRequestId) {
        throw new AppError(
          'An invoice cannot be matched without a linked purchase request',
          409, 'receipt_invoice_match_requires_purchase_request'
        );
      }
      if (effectivePurchaseRequestId) {
        const { rows: [found] } = await client.query(
          `SELECT id, location_id, status, item_name, unit, requested_quantity,
                  inventory_item_id, supplier_id, supplier_name, received_quantity,
                  estimated_unit_cost_cents, estimated_currency_code
             FROM restaurant_inventory_purchase_requests
            WHERE id = $1 AND restaurant_id = $2
            FOR UPDATE`,
          [effectivePurchaseRequestId, restaurantId]
        );
        if (!found) {
          throw new AppError('Purchase request not found', 404, 'purchase_request_not_found');
        }
        if (['pending', 'rejected', 'cancelled'].includes(found.status)) {
          throw new AppError(
            `An invoice cannot be matched to a ${found.status} purchase request`,
            409, 'purchase_request_not_receivable', { status: found.status }
          );
        }
        await assertLocationAccess(restaurant, req.user.id, found.location_id, client);
        if (current.location_id != null && found.location_id != null
          && Number(current.location_id) !== Number(found.location_id)) {
          throw new AppError('Invoice purchase request must belong to the receipt store', 400, 'location_mismatch');
        }
        request = found;
      }
      if (linking) {
        // A fresh link is a receiving act, validated like one: every line
        // is the requested item in the requested unit, the supplier is the
        // requested supplier, and the cumulative accepted quantity fits
        // the approved quantity. Only then does it count, in this same
        // transaction, toward the request's received quantity and status.
        if (['draft', 'rejected', 'cancelled'].includes(current.status)) {
          throw new AppError(
            `A ${current.status} receipt cannot be linked to a purchase request`,
            409, 'receipt_not_linkable', { status: current.status }
          );
        }
        supplierVariance = await requireSubstituteApproval(
          req, restaurant,
          supplierMismatch(request, current.supplier_id, current.supplier_name)
        );
        const { rows: lines } = await client.query(
          `SELECT item_id, item_name, unit, accepted_quantity
             FROM restaurant_inventory_receipt_lines
            WHERE receipt_id = $1 AND restaurant_id = $2 ORDER BY id`,
          [receiptId, restaurantId]
        );
        let acceptedTotal = 0;
        for (const line of lines) {
          const itemMatches = request.inventory_item_id
            ? Number(line.item_id) === Number(request.inventory_item_id)
            : String(line.item_name || '').trim().toLowerCase()
              === String(request.item_name || '').trim().toLowerCase();
          if (!itemMatches) {
            throw new AppError('Receipt line does not match the purchase request item', 409, 'receipt_item_mismatch',
              { requestedItem: request.item_name, receivedItem: line.item_name });
          }
          if (!sameUnit(line.unit, request.unit)) {
            throw new AppError('Receipt line unit does not match the purchase request unit', 409, 'receipt_unit_mismatch',
              { requestedUnit: request.unit, receivedUnit: line.unit });
          }
          acceptedTotal = round3(acceptedTotal + (Number(line.accepted_quantity) || 0));
        }
        const { rows: [prior] } = await client.query(
          `SELECT COALESCE(SUM(l.accepted_quantity), 0) AS accepted
             FROM restaurant_inventory_receipt_lines l
             JOIN restaurant_inventory_receipts r ON r.id = l.receipt_id
            WHERE r.restaurant_id = $1 AND r.purchase_request_id = $2
              AND r.status NOT IN ('cancelled', 'rejected')`,
          [restaurantId, purchaseRequestId]
        );
        const alreadyReceived = Number(prior.accepted) || 0;
        cumulativeReceived = round3(alreadyReceived + acceptedTotal);
        const requested = Number(request.requested_quantity) || 0;
        if (cumulativeReceived > requested) {
          throw new AppError('Receipt exceeds the approved quantity for this purchase request', 409, 'receipt_over_quantity',
            { requestedQuantity: requested, alreadyReceivedQuantity: alreadyReceived, receiptQuantity: acceptedTotal });
        }
        // Close-short path: linking a partial receipt to a request a
        // manager already closed short still counts the accepted quantity
        // (status stays received) so its invoice can be matched against
        // the accepted quantity below. Over-quantity stays refused above.
        if (acceptedTotal > 0) {
          receiptStatus = cumulativeReceived >= requested ? 'received' : 'partial';
          const nextStatus = ['approved', 'ordered', 'partially_received'].includes(request.status)
            ? (cumulativeReceived >= requested ? 'received' : 'partially_received')
            : request.status;
          await client.query(
            `UPDATE restaurant_inventory_purchase_requests
                SET status = $3, received_quantity = $4, updated_at = NOW()
              WHERE id = $1 AND restaurant_id = $2`,
            [purchaseRequestId, restaurantId, nextStatus, cumulativeReceived]
          );
          request = { ...request, status: nextStatus, received_quantity: cumulativeReceived };
        } else {
          // Nothing accepted counts for nothing: the request keeps its
          // status and the receipt records the rejection.
          receiptStatus = 'rejected';
        }
      }
      // Already-linked substitute supplier: matching needs the recorded
      // manager approval, or a fresh approval with reason now.
      if (!linking && request) {
        const mismatch = supplierMismatch(request, current.supplier_id, current.supplier_name);
        if (mismatch && current.supplier_mismatch_reason && current.supplier_mismatch_approved_by) {
          supplierVariance = {
            ...mismatch,
            reason: current.supplier_mismatch_reason,
            approvedBy: current.supplier_mismatch_approved_by,
          };
        } else if (mismatch && status === 'matched') {
          supplierVariance = await requireSubstituteApproval(req, restaurant, mismatch);
        } else if (mismatch) {
          supplierVariance = mismatch;
        }
      }
      if (!linking && request && status === 'matched') {
        // Already-linked (including legacy) receipts are revalidated
        // before matched, exactly like a fresh link: every line is the
        // requested item in the requested unit, something was accepted,
        // and the cumulative accepted quantity across every receipt on
        // the request fits the approved quantity. A legacy link that
        // never passed these checks cannot reach matched on metadata.
        const { rows: linkedLines } = await client.query(
          `SELECT item_id, item_name, unit, accepted_quantity
             FROM restaurant_inventory_receipt_lines
            WHERE receipt_id = $1 AND restaurant_id = $2 ORDER BY id`,
          [receiptId, restaurantId]
        );
        if (!linkedLines.length) {
          throw new AppError('Receipt has no lines to match', 409, 'receipt_no_lines');
        }
        for (const line of linkedLines) {
          const itemMatches = request.inventory_item_id
            ? Number(line.item_id) === Number(request.inventory_item_id)
            : String(line.item_name || '').trim().toLowerCase()
              === String(request.item_name || '').trim().toLowerCase();
          if (!itemMatches) {
            throw new AppError('Receipt line does not match the purchase request item', 409, 'receipt_item_mismatch',
              { requestedItem: request.item_name, receivedItem: line.item_name });
          }
          if (!sameUnit(line.unit, request.unit)) {
            throw new AppError('Receipt line unit does not match the purchase request unit', 409, 'receipt_unit_mismatch',
              { requestedUnit: request.unit, receivedUnit: line.unit });
          }
        }
        const { rows: [cumulative] } = await client.query(
          `SELECT COALESCE(SUM(l.accepted_quantity), 0) AS accepted
             FROM restaurant_inventory_receipt_lines l
             JOIN restaurant_inventory_receipts r ON r.id = l.receipt_id
            WHERE r.restaurant_id = $1 AND r.purchase_request_id = $2
              AND r.status NOT IN ('cancelled', 'rejected')`,
          [restaurantId, request.id]
        );
        const cumulativeAccepted = Number(cumulative.accepted) || 0;
        const requested = Number(request.requested_quantity) || 0;
        if (cumulativeAccepted > requested) {
          throw new AppError('Receipt exceeds the approved quantity for this purchase request', 409, 'receipt_over_quantity',
            { requestedQuantity: requested, cumulativeReceivedQuantity: cumulativeAccepted });
        }
        cumulativeReceived = cumulativeAccepted;
      }
      const acceptedQuantity = await receiptAcceptedQuantity(client, restaurantId, receiptId);
      if (status === 'matched' && acceptedQuantity <= 0) {
        throw new AppError('A receipt with nothing accepted cannot be invoice matched', 409, 'receipt_nothing_accepted');
      }
      const effectiveTotal = hasTotal ? parsedInvoiceTotal : current.invoice_total_cents;
      let effectiveCurrency = hasCurrency ? (invoiceCurrency || null) : current.invoice_currency_code;
      const clearingLegacyCurrency = effectiveTotal == null
        && effectiveCurrency && !isValidCurrencyCode(effectiveCurrency) && !hasCurrency;
      if (effectiveTotal != null && !isValidCurrencyCode(effectiveCurrency)) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          invoiceCurrencyCode: 'Currency must be a valid ISO 4217 code',
        });
      }
      if (clearingLegacyCurrency) effectiveCurrency = null;
      const invoiceMatch = request ? evaluateInvoiceMatch({
        restaurant, request, acceptedQuantity,
        invoiceTotalCents: effectiveTotal == null ? null : Number(effectiveTotal),
        invoiceCurrency: effectiveCurrency,
      }) : null;
      if (status === 'matched') {
        // Partial is never matched while the request is still open. The
        // one partial path is close-short: a manager closed the request
        // as received with less than requested, and this receipt invoice
        // matches the accepted quantity. A rejected receipt never matches.
        const closedShort = request
          && ['received', 'delivered'].includes(request.status)
          && Number(request.received_quantity) < Number(request.requested_quantity);
        if (['rejected', 'cancelled', 'draft'].includes(receiptStatus)
          || !request
          || ['partially_received', 'approved', 'ordered'].includes(request.status)
          || (receiptStatus === 'partial' && !closedShort
            && Number(request.received_quantity) < Number(request.requested_quantity))) {
          throw new AppError(
            'A partial receipt cannot be invoice matched until the request is fully received or closed short',
            409, 'receipt_partial_not_matchable',
            { receiptStatus, requestStatus: request?.status || null }
          );
        }
        if (!invoiceMatch?.matched) {
          throw new AppError(
            'Invoice total or currency does not match the purchase request estimate',
            409, 'receipt_invoice_match_variance',
            { invoiceMatch }
          );
        }
      }
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_inventory_receipts
            SET purchase_request_id = COALESCE($1, purchase_request_id),
                status = $10,
                invoice_match_status = $2::text,
                invoice_total_cents = CASE WHEN $3::boolean THEN $4 ELSE invoice_total_cents END,
                invoice_currency_code = CASE WHEN $5::boolean THEN $6 WHEN $18::boolean THEN NULL ELSE invoice_currency_code END,
                matched_at = CASE WHEN $2::text = 'unmatched' THEN NULL ELSE NOW() END,
                matched_by = CASE WHEN $2::text = 'unmatched' THEN NULL ELSE $7::uuid END,
                expected_supplier_id = COALESCE($11, expected_supplier_id),
                expected_supplier_name = COALESCE($12, expected_supplier_name),
                supplier_mismatch_reason = COALESCE($13, supplier_mismatch_reason),
                supplier_mismatch_approved_by = COALESCE($14::uuid, supplier_mismatch_approved_by),
                invoice_expected_total_cents = $15,
                invoice_variance_cents = $16,
                invoice_variance_bps = $17
          WHERE id = $8 AND restaurant_id = $9
          RETURNING *`,
        [request?.id || null, status, hasTotal, parsedInvoiceTotal, hasCurrency, invoiceCurrency,
          status === 'unmatched' ? null : req.user.id, receiptId, restaurantId, receiptStatus,
          supplierVariance?.expectedSupplierId ?? null,
          supplierVariance?.expectedSupplierName ?? null,
          supplierVariance?.reason ?? null,
          supplierVariance?.approvedBy ?? null,
          invoiceMatch?.expectedTotalCents ?? null,
          invoiceMatch?.varianceCents ?? null,
          invoiceMatch?.varianceBps ?? null,
          clearingLegacyCurrency]
      );
      await logInventoryAudit(client, auditEntry(restaurant, 'receipt_invoice_match_updated', 'receipt', receiptId, req, {
        previousStatus: current.invoice_match_status,
        invoiceMatchStatus: updated.invoice_match_status,
        previousPurchaseRequestId: current.purchase_request_id,
        purchaseRequestId: updated.purchase_request_id,
        linkedNow: linking,
        cumulativeReceivedQuantity: cumulativeReceived,
        receiptStatus: updated.status,
        invoiceTotalCents: updated.invoice_total_cents,
        invoiceCurrencyCode: updated.invoice_currency_code,
        invoiceMatch,
        supplierVariance,
      }));
      // F-23: line-level three-way match flags price variances.
      const priceMatch = await computeReceiptPriceVariances(client, {
        restaurant,
        receipt: updated,
        purchaseRequestId: updated.purchase_request_id,
      });
      return { receipt: await receiptWithLines(client, restaurantId, updated.id), priceMatch, invoiceMatch, supplierVariance };
    });
    res.json({ receipt: receipt.receipt, priceMatch: receipt.priceMatch, invoiceMatch: receipt.invoiceMatch, supplierVariance: receipt.supplierVariance });
  } catch (error) { next(error); }
};

exports.createReceipt = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, UPDATE_INVENTORY);
    const supplierName = text(req.body.supplierName, 160);
    const lines = Array.isArray(req.body.lines) ? req.body.lines : [];
    if (!supplierName || !lines.length) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        supplierName: supplierName ? undefined : 'Supplier is required',
        lines: lines.length ? undefined : 'At least one line is required',
      });
    }
    const purchaseRequestId = positiveInt(req.body.purchaseRequestId || req.body.purchase_request_id);
    const invoiceTotalInput = req.body.invoiceTotalCents ?? req.body.invoice_total_cents;
    const parsedInvoiceTotal = invoiceTotalInput === undefined || invoiceTotalInput === null || invoiceTotalInput === ''
      ? null : invoiceTotalCents(invoiceTotalInput);
    const suppliedInvoiceCurrency = String(
      req.body.invoiceCurrencyCode || req.body.invoice_currency_code || ''
    ).trim().toUpperCase();
    if (suppliedInvoiceCurrency && !isValidCurrencyCode(suppliedInvoiceCurrency)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { invoiceCurrencyCode: 'Currency must be a valid ISO 4217 code' });
    }
    const hasLineCosts = lines.some((line) => line.unitCostCents != null || line.unit_cost_cents != null);
    const invoiceCurrency = suppliedInvoiceCurrency || restaurantCurrency(restaurant, null);
    if (!invoiceCurrency && (parsedInvoiceTotal != null || hasLineCosts)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { invoiceCurrencyCode: 'Currency must be a valid ISO 4217 code' });
    }
    const clientOperationId = operationId(req.body.clientOperationId);
    // Complete canonical payload: every field that changes what the
    // receipt records, numbers normalized so a retry that serializes the
    // same quantities differently still replays.
    const hash = payloadHash({
      supplierName: canonicalText(supplierName, 160),
      supplierId: positiveInt(req.body.supplierId),
      purchaseRequestId,
      locationId: positiveInt(req.body.locationId || req.body.location_id),
      invoiceNumber: canonicalText(text(req.body.invoiceNumber, 120), 120),
      invoiceTotalCents: parsedInvoiceTotal,
      invoiceCurrency,
      substituteSupplierApproved: substituteApprovalInput(req).approved,
      supplierMismatchReason: canonicalText(substituteApprovalInput(req).reason),
      generalNote: canonicalText(text(req.body.generalNote, 2000), 2000),
      lines: lines.map((line) => ({
        itemId: positiveInt(line.itemId),
        expectedQuantity: canonicalQuantity(line.expectedQuantity ?? 0),
        receivedQuantity: canonicalQuantity(line.receivedQuantity ?? 0),
        acceptedQuantity: canonicalQuantity(line.acceptedQuantity ?? line.receivedQuantity ?? 0),
        unitCostCents: unitCostCents(line.unitCostCents ?? line.unit_cost_cents),
        issueType: canonicalText(text(line.issueType, 32), 32),
        issueNote: canonicalText(text(line.issueNote, 1000)),
        lotNumber: canonicalText(text(line.lotNumber ?? line.lot_number, 120), 120),
        expiresAt: parseLotExpiry(
          line.expiresAt ?? line.expires_at ?? line.expiryDate ?? line.expiry_date,
          'expiresAt', restaurant.timezone
        ),
      })),
    });
    const result = await withTransaction(pool, async (client) => {
      if (clientOperationId) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`inventory-receipt:${restaurantId}:${clientOperationId}`]);
        const { rows: [existing] } = await client.query(
          `SELECT id, location_id, payload_hash FROM restaurant_inventory_receipts WHERE restaurant_id = $1 AND client_operation_id = $2`,
          [restaurantId, clientOperationId]
        );
        if (existing) {
          await assertLocationAccess(restaurant, req.user.id, existing.location_id, client);
          if (!existing.payload_hash || existing.payload_hash !== hash) {
            throw new AppError('Receipt retry payload does not match the recorded operation', 409, 'idempotency_conflict');
          }
          return { receipt: await receiptWithLines(client, restaurantId, existing.id), replayed: true };
        }
      }
      const supplierId = positiveInt(req.body.supplierId);
      let receiptSupplierName = supplierName;
      if (supplierId) {
        const { rows: [supplier] } = await client.query(
          `SELECT id, name FROM restaurant_inventory_suppliers
            WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND status = 'active'`,
          [supplierId, restaurantId]
        );
        if (!supplier) throw new AppError('Supplier not found', 404, 'supplier_not_found');
        receiptSupplierName = supplier.name;
      }
      const invoiceNumber = text(req.body.invoiceNumber, 120);
      if (invoiceNumber) {
        // Lock on the invoice number alone so the id and name-only
        // representations of the same supplier serialize together; the
        // check matches either representation.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
          [`inventory-invoice:${restaurantId}:${invoiceNumber.trim().toLowerCase()}`]);
        const { rows: [duplicate] } = await client.query(
          `SELECT r.id FROM restaurant_inventory_receipts r
            LEFT JOIN restaurant_inventory_suppliers s
              ON s.id = r.supplier_id AND s.restaurant_id = r.restaurant_id
            WHERE r.restaurant_id = $1
              AND r.status NOT IN ('rejected', 'cancelled')
              AND LOWER(BTRIM(r.invoice_number)) = LOWER(BTRIM($3))
              AND (($2::bigint IS NOT NULL AND r.supplier_id = $2)
                OR LOWER(BTRIM(r.supplier_name)) = LOWER(BTRIM($4))
                OR LOWER(BTRIM(s.name)) = LOWER(BTRIM($4))
                OR ($2::bigint IS NOT NULL AND EXISTS (
                  SELECT 1 FROM restaurant_inventory_receipts prior
                   WHERE prior.restaurant_id = $1 AND prior.supplier_id = $2
                     AND LOWER(BTRIM(prior.supplier_name)) = LOWER(BTRIM(r.supplier_name))
                )))
            LIMIT 1`,
          [restaurantId, supplierId || null, invoiceNumber, receiptSupplierName]
        );
        if (duplicate) {
          throw new AppError(
            'This supplier invoice number is already recorded on another receipt',
            409, 'duplicate_supplier_invoice',
            { invoiceNumber }
          );
        }
      }
      let purchaseRequest = null;
      let supplierVariance = null;
      if (purchaseRequestId) {
        const { rows: [request] } = await client.query(
          `SELECT id, location_id, supplier_id, supplier_name, status, item_name, unit,
                  requested_quantity, inventory_item_id, received_quantity,
                  estimated_unit_cost_cents, estimated_currency_code
             FROM restaurant_inventory_purchase_requests
            WHERE id = $1 AND restaurant_id = $2 FOR UPDATE`,
          [purchaseRequestId, restaurantId]
        );
        if (!request) {
          throw new AppError('Purchase request not found', 404, 'purchase_request_not_found');
        }
        // Receiving is only possible against an approved order. Pending,
        // rejected, cancelled, and already-received requests refuse the
        // receipt before any stock moves.
        if (!['approved', 'ordered', 'partially_received'].includes(request.status)) {
          throw new AppError(
            `A ${request.status} purchase request cannot be received against`,
            409, 'purchase_request_not_receivable',
            { status: request.status }
          );
        }
        await assertLocationAccess(restaurant, req.user.id, request.location_id, client);
        supplierVariance = await requireSubstituteApproval(
          req, restaurant,
          supplierMismatch(request, supplierId, receiptSupplierName)
        );
        purchaseRequest = request;
      }
      const receiptLocationId = await requireReceiptLocation(client, restaurant, req.user.id, {
        requestedLocationId: positiveInt(req.body.locationId || req.body.location_id),
        requestLocationId: purchaseRequest?.location_id || null,
      });

      // Validate every line before writing anything: item, store scope,
      // match against the purchase request, and cumulative quantity.
      const prepared = [];
      let acceptedTotal = 0;
      for (const [index, line] of lines.entries()) {
        const itemId = positiveInt(line.itemId);
        if (!itemId) throw new AppError('Validation failed', 400, 'validation_failed', { [`lines.${index}.itemId`]: 'Item is required' });
        const expected = quantity(line.expectedQuantity || 0, `lines.${index}.expectedQuantity`);
        const received = quantity(line.receivedQuantity || 0, `lines.${index}.receivedQuantity`);
        const accepted = quantity(line.acceptedQuantity ?? received, `lines.${index}.acceptedQuantity`);
        if (accepted > received) throw new AppError('Validation failed', 400, 'validation_failed', { [`lines.${index}.acceptedQuantity`]: 'Cannot exceed received quantity' });
        const { rows: [item] } = await client.query(
          `SELECT * FROM restaurant_inventory_items WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND deleted_at IS NULL FOR UPDATE`,
          [itemId, restaurantId]
        );
        if (!item) throw new AppError('Item not found', 404, 'inventory_item_not_found');
        if (item.location_id != null && receiptLocationId != null && Number(item.location_id) !== Number(receiptLocationId)) {
          throw new AppError('Receipt items must belong to the receipt store', 400, 'location_mismatch');
        }
        assertScopedLocation(await getLocationScope(restaurant, req.user.id, client), item.location_id);
        if (purchaseRequest) {
          const itemMatches = purchaseRequest.inventory_item_id
            ? Number(purchaseRequest.inventory_item_id) === Number(item.id)
            : String(item.name || '').trim().toLowerCase()
              === String(purchaseRequest.item_name || '').trim().toLowerCase();
          if (!itemMatches) {
            throw new AppError(
              'Receipt line does not match the purchase request item',
              409, 'receipt_item_mismatch',
              { requestedItem: purchaseRequest.item_name, receivedItem: item.name }
            );
          }
          if (!sameUnit(item.unit, purchaseRequest.unit)) {
            throw new AppError(
              'Receipt line unit does not match the purchase request unit',
              409, 'receipt_unit_mismatch',
              { requestedUnit: purchaseRequest.unit, receivedUnit: item.unit }
            );
          }
        }
        acceptedTotal = round3(acceptedTotal + accepted);
        prepared.push({
          index, line, item, expected, received, accepted,
          unitCost: unitCostCents(line.unitCostCents ?? line.unit_cost_cents, `lines.${index}.unitCostCents`),
          lotNumber: text(line.lotNumber ?? line.lot_number, 120),
          lotExpiresAt: parseLotExpiry(
            line.expiresAt ?? line.expires_at ?? line.expiryDate ?? line.expiry_date,
            `lines.${index}.expiresAt`, restaurant.timezone
          ),
        });
      }

      let receiptStatus = 'received';
      let invoiceMatchStatus = 'unmatched';
      let cumulativeReceived = null;
      let invoiceMatch = null;
      if (acceptedTotal <= 0) {
        // Nothing accepted is a rejected delivery: recorded as an
        // exception, and it never moves the purchase request, so an
        // approved or ordered request stays receivable (and cancellable)
        // instead of stranding in partially_received with zero received.
        receiptStatus = 'rejected';
        invoiceMatchStatus = 'exception';
      }
      if (purchaseRequest) {
        invoiceMatch = evaluateInvoiceMatch({
          restaurant, request: purchaseRequest, acceptedQuantity: acceptedTotal,
          invoiceTotalCents: parsedInvoiceTotal, invoiceCurrency,
        });
        const { rows: [prior] } = await client.query(
          `SELECT COALESCE(SUM(l.accepted_quantity), 0) AS accepted
             FROM restaurant_inventory_receipt_lines l
             JOIN restaurant_inventory_receipts r ON r.id = l.receipt_id
            WHERE r.restaurant_id = $1 AND r.purchase_request_id = $2
              AND r.status NOT IN ('cancelled', 'rejected')`,
          [restaurantId, purchaseRequestId]
        );
        const alreadyReceived = Number(prior.accepted) || 0;
        cumulativeReceived = round3(alreadyReceived + acceptedTotal);
        const requested = Number(purchaseRequest.requested_quantity) || 0;
        if (cumulativeReceived > requested) {
          throw new AppError(
            'Receipt exceeds the approved quantity for this purchase request',
            409, 'receipt_over_quantity',
            {
              requestedQuantity: requested,
              alreadyReceivedQuantity: alreadyReceived,
              receiptQuantity: acceptedTotal,
            }
          );
        }
        if (acceptedTotal > 0 && cumulativeReceived < requested) {
          // Partial is never matched and never closes the request.
          receiptStatus = 'partial';
          invoiceMatchStatus = 'exception';
        } else if (acceptedTotal > 0 && parsedInvoiceTotal != null) {
          // Matched only when invoice total and currency compare inside
          // tolerance against the PO estimate for the accepted quantity.
          invoiceMatchStatus = invoiceMatch?.matched ? 'matched' : 'exception';
        } else if (acceptedTotal > 0 && text(req.body.invoiceNumber, 120)) {
          // An invoice number alone is metadata, not a match.
          invoiceMatchStatus = 'exception';
        }
      }

      const { rows: [receipt] } = await client.query(
        `INSERT INTO restaurant_inventory_receipts
           (restaurant_id, location_id, supplier_id, supplier_name, invoice_number, status, general_note,
            purchase_request_id, invoice_match_status, invoice_total_cents, invoice_currency_code,
            matched_at, matched_by, received_by, received_at, client_operation_id, payload_hash,
            expected_supplier_id, expected_supplier_name, supplier_mismatch_reason,
            supplier_mismatch_approved_by, invoice_expected_total_cents,
            invoice_variance_cents, invoice_variance_bps)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW(),$15,$16,$17,$18,$19,$20,$21,$22,$23) RETURNING *`,
        [restaurantId, receiptLocationId, supplierId, receiptSupplierName, text(req.body.invoiceNumber, 120),
          receiptStatus, text(req.body.generalNote, 2000), purchaseRequestId,
          invoiceMatchStatus, parsedInvoiceTotal, invoiceCurrency,
          invoiceMatchStatus === 'matched' ? new Date() : null,
          invoiceMatchStatus === 'matched' ? req.user.id : null,
          req.user.id, clientOperationId, hash,
          supplierVariance?.expectedSupplierId ?? null,
          supplierVariance?.expectedSupplierName ?? null,
          supplierVariance?.reason ?? null,
          supplierVariance?.approvedBy ?? null,
          invoiceMatch?.expectedTotalCents ?? null,
          invoiceMatch?.varianceCents ?? null,
          invoiceMatch?.varianceBps ?? null]
      );
      const auditLines = [];
      // Running on-hand per item so several lines for one item ledger
      // quantity_after correctly instead of re-reading the stale row.
      const runningQuantity = new Map();
      for (const entry of prepared) {
        const { line, item, expected, received, accepted } = entry;
        auditLines.push({
          itemId: item.id,
          itemName: item.name,
          expectedQuantity: expected,
          receivedQuantity: received,
          acceptedQuantity: accepted,
          unit: item.unit,
          unitCostCents: entry.unitCost,
          issueType: text(line.issueType, 32),
          lotNumber: entry.lotNumber,
          expiresAt: entry.lotExpiresAt,
        });
        const { rows: [receiptLine] } = await client.query(
          `INSERT INTO restaurant_inventory_receipt_lines
             (receipt_id, restaurant_id, item_id, item_name, expected_quantity,
              received_quantity, accepted_quantity, unit, unit_cost_cents, issue_type, issue_note,
              lot_number, expires_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
           RETURNING id`,
          [receipt.id, restaurantId, item.id, item.name, expected, received, accepted, item.unit,
            entry.unitCost, text(line.issueType, 32), text(line.issueNote, 1000),
            entry.lotNumber, entry.lotExpiresAt]
        );
        if (entry.unitCost != null) {
          await client.query(
            `INSERT INTO restaurant_inventory_vendor_price_history
               (restaurant_id, supplier_id, inventory_item_id, unit, unit_cost_cents,
                currency_code, source_type, source_id, recorded_by)
             VALUES ($1,$2,$3,$4,$5,$6,'receipt',$7,$8)`,
            [restaurantId, supplierId, item.id, item.unit, entry.unitCost, invoiceCurrency,
              receiptLine.id, req.user.id]
          );
        }
        if (accepted > 0) {
          const before = runningQuantity.has(item.id)
            ? runningQuantity.get(item.id) : Number(item.quantity);
          const after = round3(before + accepted);
          runningQuantity.set(item.id, after);
          await client.query(
            `UPDATE restaurant_inventory_items SET quantity = $1, updated_at = NOW() WHERE id = $2`,
            [after, item.id]
          );
          await client.query(
            `INSERT INTO restaurant_inventory_lots
               (restaurant_id, inventory_item_id, location_id, lot_number,
                quantity, received_quantity, expires_at, receipt_id, received_by)
             VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8)`,
            [restaurantId, item.id, item.location_id ?? receiptLocationId,
              entry.lotNumber, accepted, entry.lotExpiresAt, receipt.id, req.user.id]
          );
          await client.query(
            `INSERT INTO restaurant_inventory_adjustments
               (restaurant_id, location_id, item_id, item_name, adjustment_type, quantity_delta,
                quantity_after, note, adjusted_by, source_type, source_id)
             VALUES ($1,$9,$2,$3,'receive',$4,$5,$6,$7,'receipt',$8)`,
            [restaurantId, item.id, item.name, accepted, after, text(line.issueNote, 1000), req.user.id, receipt.id,
              item.location_id ?? receiptLocationId]
          );
          await syncMappedMenuAvailability(client, restaurantId, {
            inventoryItemId: item.id, locationId: item.location_id, apply: true, createdBy: req.user.id,
          });
        }
      }
      if (supplierId) {
        await client.query(
          `UPDATE restaurant_inventory_suppliers SET last_delivery_at = NOW(), updated_at = NOW()
            WHERE id = $1 AND restaurant_id = $2`,
          [supplierId, restaurantId]
        );
      }
      if (purchaseRequest && acceptedTotal > 0) {
        const requested = Number(purchaseRequest.requested_quantity) || 0;
        await client.query(
          `UPDATE restaurant_inventory_purchase_requests
              SET status = $3, received_quantity = $4, updated_at = NOW()
            WHERE id = $1 AND restaurant_id = $2`,
          [purchaseRequestId, restaurantId,
            cumulativeReceived >= requested ? 'received' : 'partially_received',
            cumulativeReceived]
        );
      }
      await logInventoryAudit(client, auditEntry(restaurant, 'receipt_created', 'receipt', receipt.id, req, {
        supplierId,
        supplierName: receipt.supplier_name,
        invoiceNumber: receipt.invoice_number,
        locationId: receipt.location_id,
        purchaseRequestId: receipt.purchase_request_id,
        invoiceMatchStatus: receipt.invoice_match_status,
        receiptStatus,
        cumulativeReceivedQuantity: cumulativeReceived,
        invoiceMatch,
        supplierVariance,
        lineCount: auditLines.length,
        acceptedLineCount: auditLines.filter((line) => line.acceptedQuantity > 0).length,
        lines: auditLines.slice(0, 50),
      }, clientOperationId));
      return { receipt: await receiptWithLines(client, restaurantId, receipt.id), replayed: false, invoiceMatch, supplierVariance };
    });
    if (!result.replayed && result.receipt.purchase_request_id) {
      result.priceMatch = await computeReceiptPriceVariances(pool, {
        restaurant,
        receipt: result.receipt,
        purchaseRequestId: result.receipt.purchase_request_id,
      });
    }
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) { next(error); }
};

// ── F-23: vendor price history ───────────────────────────────────────
// Append-only ledger of the unit price paid per vendor per inventory
// item. Receipt lines with a unit cost write here automatically; this
// endpoint covers manual entries (phone quotes, price lists).

exports.listVendorPriceHistory = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, VIEW_INVENTORY);
    const itemId = positiveInt(req.query.itemId || req.query.item_id);
    const supplierId = positiveInt(req.query.supplierId || req.query.supplier_id);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const conditions = ['h.restaurant_id = $1'];
    const params = [restaurantId];
    if (itemId) {
      params.push(itemId);
      conditions.push(`h.inventory_item_id = $${params.length}`);
    }
    if (supplierId) {
      params.push(supplierId);
      conditions.push(`h.supplier_id = $${params.length}`);
    }
    const scope = await getTransferScope(restaurant, req.user.id);
    if (scope?.mode === 'assigned') { params.push(scope.location_ids); conditions.push(`i.location_id = ANY($${params.length}::bigint[])`); }
    params.push(limit);
    const { rows } = await pool.query(
      `SELECT h.*, s.name AS supplier_name, i.name AS item_name
         FROM restaurant_inventory_vendor_price_history h
         LEFT JOIN restaurant_inventory_suppliers s ON s.id = h.supplier_id
         LEFT JOIN restaurant_inventory_items i ON i.id = h.inventory_item_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY h.recorded_at DESC, h.id DESC
        LIMIT $${params.length}`,
      params
    );
    res.json({ priceHistory: rows });
  } catch (error) { next(error); }
};

exports.recordVendorPrice = async (req, res, next) => {
  try {
    const restaurantId = positiveInt(req.params.restaurantId);
    const restaurant = await restaurantAccess(req.user.id, restaurantId);
    await requireInventoryPermission(req.user.id, restaurant, UPDATE_INVENTORY);
    const itemId = positiveInt(req.body.itemId || req.body.item_id);
    if (!itemId) {
      throw new AppError('Validation failed', 400, 'validation_failed', { itemId: 'Item is required' });
    }
    const costCents = unitCostCents(req.body.unitCostCents ?? req.body.unit_cost_cents, 'unitCostCents');
    if (costCents == null) {
      throw new AppError('Validation failed', 400, 'validation_failed', { unitCostCents: 'Unit cost is required' });
    }
    const supplierId = positiveInt(req.body.supplierId || req.body.supplier_id);
    const unit = text(req.body.unit, 24) || 'ea';
    const currency = restaurantCurrency(
      restaurant, req.body.currencyCode || req.body.currency_code
    ) || '';
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { currencyCode: 'Currency must be a 3-letter code' });
    }
    const entry = await withTransaction(pool, async (client) => {
      const { rows: [item] } = await client.query(
        `SELECT id, location_id FROM restaurant_inventory_items
          WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND deleted_at IS NULL`,
        [itemId, restaurantId]
      );
      if (!item) throw new AppError('Item not found', 404, 'inventory_item_not_found');
      assertScopedLocation(await getLocationScope(restaurant,req.user.id,client),item.location_id);
      let supplier = null;
      if (supplierId) {
        const { rows: [found] } = await client.query(
          `SELECT id FROM restaurant_inventory_suppliers
            WHERE id = $1 AND restaurant_id = $2 AND is_active = TRUE AND status = 'active'`,
          [supplierId, restaurantId]
        );
        if (!found) throw new AppError('Supplier not found', 404, 'supplier_not_found');
        supplier = found;
      }
      const { rows: [created] } = await client.query(
        `INSERT INTO restaurant_inventory_vendor_price_history
           (restaurant_id, supplier_id, inventory_item_id, unit, unit_cost_cents,
            currency_code, source_type, recorded_by)
         VALUES ($1,$2,$3,$4,$5,$6,'manual',$7)
         RETURNING *`,
        [restaurantId, supplier ? supplier.id : null, itemId, unit, costCents, currency, req.user.id]
      );
      await logInventoryAudit(client, auditEntry(restaurant, 'vendor_price_recorded', 'vendor_price', created.id, req, {
        itemId,
        supplierId: supplier ? supplier.id : null,
        unit,
        unitCostCents: costCents,
        currencyCode: currency,
      }));
      return created;
    }, 'inventory_record_vendor_price');
    res.status(201).json({ priceEntry: entry });
  } catch (error) { next(error); }
};
