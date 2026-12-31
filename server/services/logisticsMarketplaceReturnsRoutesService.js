'use strict';
/**
 * Logistics checkpoint: supplier bulk marketplace browse, returns with
 * restock disposition, recurring route templates.
 * Fail-closed: listings require approved product + approved active supplier;
 * returns advance only through the custody state machine; restock requires
 * an inspected case with disposition 'restock'. No money moves here:
 * 'refund_pending' only flags the case for the existing refund-case flow.
 */
const crypto = require('crypto');
const pool = require('../db');

const RETURN_REASONS = ['damaged', 'wrong_item', 'quality', 'changed_mind', 'other'];
const RETURN_TRANSITIONS = {
  requested: ['dropped_off', 'cancelled'],
  dropped_off: ['in_custody'],
  in_custody: ['inspected'],
  inspected: ['restocked', 'rejected', 'refund_pending'],
  restocked: ['closed'],
  rejected: ['closed'],
  refund_pending: ['closed'],
  closed: [],
  cancelled: [],
};
// Owner may only cancel a not-yet-dropped-off return; every custody step is operator work.
const OWNER_TRANSITIONS = { requested: ['cancelled'] };
const DISPOSITIONS = ['restock', 'resale', 'dispose', 'return_to_seller'];
const ROUTE_CADENCES = ['daily', 'weekly', 'biweekly', 'monthly'];
const ROUTE_VEHICLES = ['moto', 'van', 'truck'];
const ROUTE_STATUSES = ['active', 'paused', 'archived'];

function fail(message, status = 400, code = 'validation_failed') {
  const err = new Error(message);
  err.status = status; err.statusCode = status; err.code = code;
  return err;
}

function validateReturnInput(body = {}) {
  const reason = String(body.reason || '').trim();
  if (!RETURN_REASONS.includes(reason)) throw fail(`reason must be one of: ${RETURN_REASONS.join(', ')}`);
  const quantity = body.quantity == null ? 1 : Number(body.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) throw fail('quantity must be a positive integer');
  const purchaseOrderId = body.purchase_order_id == null ? null : Number(body.purchase_order_id);
  const supplierProductId = body.supplier_product_id == null ? null : Number(body.supplier_product_id);
  if (purchaseOrderId != null && (!Number.isInteger(purchaseOrderId) || purchaseOrderId < 1)) throw fail('purchase_order_id invalid');
  if (supplierProductId != null && (!Number.isInteger(supplierProductId) || supplierProductId < 1)) throw fail('supplier_product_id invalid');
  return {
    reason, quantity, purchaseOrderId, supplierProductId,
    conditionNotes: body.condition_notes ? String(body.condition_notes).slice(0, 2000) : null,
  };
}

function validateReturnTransition(current, next, { isOperator = false, disposition = null } = {}) {
  const allowed = isOperator ? (RETURN_TRANSITIONS[current] || []) : (OWNER_TRANSITIONS[current] || []);
  if (!allowed.includes(next)) {
    throw fail(`return cannot move from ${current} to ${next}`, 409, 'invalid_transition');
  }
  if (disposition != null && !DISPOSITIONS.includes(disposition)) throw fail('disposition invalid');
  if (next === 'restocked' && disposition !== 'restock') {
    throw fail('restocked requires disposition restock after inspection', 409, 'invalid_transition');
  }
  return true;
}

function validateRecurringRouteInput(body = {}) {
  const title = String(body.title || '').trim();
  const origin = String(body.origin_label || '').trim();
  const destination = String(body.destination_label || '').trim();
  if (!title || !origin || !destination) throw fail('title, origin_label and destination_label are required');
  if (origin.toLowerCase() === destination.toLowerCase()) throw fail('origin and destination must differ');
  const cadence = body.cadence || 'weekly';
  if (!ROUTE_CADENCES.includes(cadence)) throw fail('cadence invalid');
  const vehicleType = body.vehicle_type || 'moto';
  if (!ROUTE_VEHICLES.includes(vehicleType)) throw fail('vehicle_type invalid');
  let weekday = body.weekday == null ? null : Number(body.weekday);
  if (weekday != null && (!Number.isInteger(weekday) || weekday < 0 || weekday > 6)) throw fail('weekday must be 0-6');
  if ((cadence === 'weekly' || cadence === 'biweekly') && weekday == null) throw fail('weekday is required for weekly routes');
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  const windowStart = body.window_start || null;
  const windowEnd = body.window_end || null;
  if (windowStart && !timeRe.test(windowStart)) throw fail('window_start must be HH:MM');
  if (windowEnd && !timeRe.test(windowEnd)) throw fail('window_end must be HH:MM');
  if (windowStart && windowEnd && windowEnd <= windowStart) throw fail('window_end must be after window_start');
  return {
    title: title.slice(0, 240), originLabel: origin.slice(0, 240),
    destinationLabel: destination.slice(0, 240), cadence, weekday,
    windowStart, windowEnd, vehicleType,
    notes: body.notes ? String(body.notes).slice(0, 2000) : null,
  };
}

async function listMarketplaceListings({ category, country, q, limit = 50, offset = 0 } = {}) {
  const conditions = [
    'sp.is_active = TRUE', 'sp.is_approved = TRUE',
    's.is_active = TRUE', 's.approved_at IS NOT NULL',
  ];
  const params = [];
  if (category) conditions.push(`sp.category = $${params.push(category)}`);
  if (country) conditions.push(`s.country = $${params.push(String(country).toUpperCase().slice(0, 2))}`);
  if (q) conditions.push(`sp.title ILIKE $${params.push(`%${String(q).slice(0, 120)}%`)}`);
  const lim = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 100);
  const off = Math.max(parseInt(offset, 10) || 0, 0);
  const where = conditions.join(' AND ');
  const count = await pool.query(
    `SELECT COUNT(*)::int AS total FROM supplier_products sp
     JOIN supplier_profiles s ON s.id = sp.supplier_id WHERE ${where}`, params);
  const rows = await pool.query(
    `SELECT sp.id, sp.title, sp.category, sp.subcategory, sp.description,
            sp.unit_of_measure, sp.moq, sp.moq_unit, sp.price_tiers,
            sp.estimated_production_days, sp.sample_price_usd, sp.image_urls,
            s.id AS supplier_id, s.company_name AS supplier_name, s.country AS supplier_country,
            s.city AS supplier_city, s.quality_score
     FROM supplier_products sp JOIN supplier_profiles s ON s.id = sp.supplier_id
     WHERE ${where} ORDER BY sp.created_at DESC LIMIT $${params.push(lim)} OFFSET $${params.push(off)}`,
    params);
  return { data: rows.rows, total: count.rows[0].total, limit: lim, offset: off };
}

async function createReturnCase(ownerUserId, body) {
  const v = validateReturnInput(body);
  if (v.purchaseOrderId != null) {
    // Fail closed: a return may only reference the owner's own purchase order.
    const po = await pool.query(
      'SELECT id FROM purchase_orders WHERE id = $1 AND buyer_user_id = $2',
      [v.purchaseOrderId, ownerUserId]);
    if (!po.rows.length) throw fail('purchase order not found for this account', 404, 'not_found');
  }
  const reference = `RET-${new Date().getFullYear()}-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const res = await pool.query(
    `INSERT INTO logistics_return_cases
       (reference, owner_user_id, purchase_order_id, supplier_product_id, reason, condition_notes, quantity)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [reference, ownerUserId, v.purchaseOrderId, v.supplierProductId, v.reason, v.conditionNotes, v.quantity]);
  return res.rows[0];
}

async function listReturnCases(ownerUserId, { isOperator = false, status } = {}) {
  const conditions = [];
  const params = [];
  if (!isOperator) conditions.push(`owner_user_id = $${params.push(ownerUserId)}`);
  if (status) conditions.push(`status = $${params.push(status)}`);
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const res = await pool.query(
    `SELECT * FROM logistics_return_cases ${where} ORDER BY created_at DESC LIMIT 100`, params);
  return res.rows;
}

async function transitionReturnCase(id, actorUserId, { status, disposition = null, isOperator = false }) {
  const cur = await pool.query('SELECT * FROM logistics_return_cases WHERE id = $1', [id]);
  const row = cur.rows[0];
  if (!row || (!isOperator && row.owner_user_id !== actorUserId)) {
    throw fail('return case not found', 404, 'not_found');
  }
  const nextDisposition = disposition != null ? disposition : row.disposition;
  validateReturnTransition(row.status, status, { isOperator, disposition: nextDisposition });
  const res = await pool.query(
    `UPDATE logistics_return_cases SET status = $2::varchar, disposition = $3, handled_by = $4,
       custody_scanned_at = CASE WHEN $2 = 'in_custody' THEN NOW() ELSE custody_scanned_at END,
       inspected_at = CASE WHEN $2 = 'inspected' THEN NOW() ELSE inspected_at END,
       restocked_at = CASE WHEN $2 = 'restocked' THEN NOW() ELSE restocked_at END,
       updated_at = NOW()
     WHERE id = $1 AND status = $5 RETURNING *`,
    [id, status, nextDisposition, actorUserId, row.status]);
  if (!res.rows.length) throw fail('return case changed concurrently', 409, 'invalid_transition');
  return res.rows[0];
}

async function createRecurringRoute(ownerUserId, body) {
  const v = validateRecurringRouteInput(body);
  const res = await pool.query(
    `INSERT INTO logistics_recurring_routes
       (owner_user_id, title, origin_label, destination_label, cadence, weekday,
        window_start, window_end, vehicle_type, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [ownerUserId, v.title, v.originLabel, v.destinationLabel, v.cadence, v.weekday,
     v.windowStart, v.windowEnd, v.vehicleType, v.notes]);
  return res.rows[0];
}

async function listRecurringRoutes(ownerUserId) {
  const res = await pool.query(
    `SELECT * FROM logistics_recurring_routes WHERE owner_user_id = $1
     ORDER BY created_at DESC LIMIT 100`, [ownerUserId]);
  return res.rows;
}

async function updateRecurringRouteStatus(id, ownerUserId, status) {
  if (!ROUTE_STATUSES.includes(status)) throw fail('status invalid');
  const res = await pool.query(
    `UPDATE logistics_recurring_routes SET status = $3, updated_at = NOW()
     WHERE id = $1 AND owner_user_id = $2 RETURNING *`, [id, ownerUserId, status]);
  if (!res.rows.length) throw fail('recurring route not found', 404, 'not_found');
  return res.rows[0];
}

module.exports = {
  RETURN_REASONS, RETURN_TRANSITIONS, OWNER_TRANSITIONS, DISPOSITIONS,
  ROUTE_CADENCES, ROUTE_VEHICLES, ROUTE_STATUSES,
  validateReturnInput, validateReturnTransition, validateRecurringRouteInput,
  listMarketplaceListings, createReturnCase, listReturnCases, transitionReturnCase,
  createRecurringRoute, listRecurringRoutes, updateRecurringRouteStatus,
};
