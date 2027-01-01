const db = require('../db');
const { sendError, sendSuccess } = require('../utils/apiError');
const logger = require('../utils/logger');
const { canAccessBusiness } = require('../utils/businessOwnership');
const { businessScopeSatisfies } = require('../middleware/scopeGates');
const { PLATFORM_CURRENCY_MINOR_UNITS } = require('../utils/platformCurrencies');
const { validateMediaUrl } = require('../utils/mediaUrlValidation');
const { maybeUnpublishBusinessIfIncomplete } = require('./businessController');

function parsePositiveInt(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseNonNegativeInt(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// G5R-A1 (D-2155): price (advertised) and base_price_cents (charged)
// are one value in two units, derived atomically from whichever the
// caller sent. Both present must agree; either out of range, negative,
// fractional-cents, or non-numeric is refused on create and update
// alike, so the advertised price can never diverge from the charge.
const MAX_SERVICE_PRICE_CENTS = 99999999; // 999999.99, the create bound
function validateServicePrice(body = {}) {
  const hasPrice = body.price !== undefined && body.price !== null && body.price !== '';
  const hasCents = body.base_price_cents !== undefined
    && body.base_price_cents !== null && body.base_price_cents !== '';
  if (!hasPrice && !hasCents) return { price: undefined, base_price_cents: null };
  let centsFromPrice = null;
  if (hasPrice) {
    const dollars = typeof body.price === 'number' || typeof body.price === 'string'
      ? Number(body.price) : NaN;
    if (!Number.isFinite(dollars) || dollars < 0 || dollars > 999999.99) {
      return { error: 'Price must be a number between 0 and 999999.99' };
    }
    centsFromPrice = Math.round(dollars * 100);
  }
  let cents = null;
  if (hasCents) {
    const raw = typeof body.base_price_cents === 'number'
      || typeof body.base_price_cents === 'string'
      ? Number(body.base_price_cents) : NaN;
    if (!Number.isInteger(raw) || raw < 0 || raw > MAX_SERVICE_PRICE_CENTS) {
      return { error: 'Price must be a number between 0 and 999999.99' };
    }
    cents = raw;
  }
  if (centsFromPrice != null && cents != null && centsFromPrice !== cents) {
    return { error: 'Price and base_price_cents must describe the same amount' };
  }
  const finalCents = cents != null ? cents : centsFromPrice;
  return { price: finalCents / 100, base_price_cents: finalCents };
}

function coerceServiceFields(body = {}) {
  const validated = validateServicePrice(body);
  const price = validated.price;
  const basePriceCents = validated.base_price_cents;

  let duration = body.duration;
  let durationMinutes = parsePositiveInt(body.duration_minutes);
  if (durationMinutes == null && duration != null && String(duration).trim() !== '') {
    const parsed = parseInt(String(duration), 10);
    if (Number.isFinite(parsed) && parsed > 0) durationMinutes = parsed;
  }
  if ((duration === undefined || duration === null || duration === '') && durationMinutes != null) {
    duration = String(durationMinutes);
  }

  return {
    name: body.name != null ? String(body.name).trim() : undefined,
    description: body.description,
    price,
    price_unit: body.price_unit,
    duration,
    popular: body.popular,
    category: body.category,
    is_active: body.is_active,
    duration_minutes: durationMinutes,
    base_price_cents: basePriceCents,
    price_error: validated.error || null,
    max_capacity: parsePositiveInt(body.max_capacity),
    min_notice_hours: parseNonNegativeInt(body.min_notice_hours),
    cancellation_policy_hours: parseNonNegativeInt(body.cancellation_policy_hours),
    preparation_minutes: body.preparation_minutes == null ? null : Number(body.preparation_minutes),
    preparation_error: body.preparation_minutes != null && (!Number.isSafeInteger(Number(body.preparation_minutes)) || Number(body.preparation_minutes)<0 || Number(body.preparation_minutes)>240),
    allow_online_booking: typeof body.allow_online_booking === 'boolean'
      ? body.allow_online_booking
      : undefined,
  };
}

const SERVICE_SELECT = `id, name, description, price, price_unit, duration, popular, category, sort_order, is_active,
         duration_minutes, preparation_minutes, base_price_cents, max_capacity, min_notice_hours, cancellation_policy_hours,
         allow_online_booking, paused_at, paused_until, pause_reason, region_mode, region_states, region_postal_prefixes,
         created_at, updated_at,
         (SELECT b.currency_code FROM businesses b WHERE b.id=business_services.business_id) AS currency_code,
         (SELECT COUNT(*)::int FROM business_service_staff ss WHERE ss.service_id=business_services.id AND ss.is_available) AS staff_count`;

// ─── Public visibility gate ────────────────────────────────────────────────
// Same predicate the aggregate public profile uses
// (businessController.respondBusinessProfile): content served publicly only
// for businesses that are active, listed, not admin-hidden, setup-complete,
// service-kind, and not deleted. Returns true when the gate passes.
async function isBusinessPubliclyVisible(client, businessId) {
  const { rows } = await client.query(
    `SELECT 1
       FROM businesses b
      WHERE b.id = $1
        AND b.deleted_at IS NULL
        AND b.is_active = TRUE
        AND b.is_listed = TRUE
        AND COALESCE(b.is_hidden_by_admin, FALSE) = FALSE
        AND b.setup_status = 'active'
        AND b.business_kind = 'service'`,
    [businessId]
  );
  return rows.length > 0;
}

// Owners/managers always see their own business content: the Business Hub
// editor reads these same GET endpoints, including for draft/unlisted
// businesses. Everyone else must pass the public visibility gate (404).
// GV-4: per-section visibility (businesses.show_* from migration 730).
const SECTION_FLAG = Object.freeze({
  services: 'show_services',
  gallery: 'show_gallery',
  policies: 'show_policies',
  faqs: 'show_faqs',
  hours: 'show_hours',
});

async function isSectionHidden(client, businessId, section) {
  const column = SECTION_FLAG[section];
  if (!column) return false;
  try {
    const { rows } = await client.query(
      `SELECT ${column} AS visible FROM businesses WHERE id = $1`,
      [businessId]
    );
    return rows[0]?.visible === false;
  } catch (err) {
    // Older databases may not have the optional section columns yet. Only
    // that known schema-compatibility case may default to visible. A real
    // database failure must not silently publish a section whose visibility
    // could not be checked.
    const missingColumn = err?.code === '42703'
      || /column .* does not exist/i.test(String(err?.message || ''));
    if (missingColumn) {
      logger.warn('business section visibility column missing; using visible default', {
        section,
        err: err.message,
        code: err.code,
      });
      return false;
    }
    throw err;
  }
}

// 'allow'  -> serve the content
// 'hidden' -> public viewer, business hid this section: serve an empty list
// 'deny'   -> business not publicly visible (404)
// Owners/managers always get 'allow' so the Business Hub editor sees everything.
async function resolveContentGate(req, client, businessId, section) {
  const canManage = await canAccessBusiness(req.user?.id, businessId, ['owner', 'manager']);
  if (canManage) return 'allow';
  if (!(await isBusinessPubliclyVisible(client, businessId))) return 'deny';
  if (section && (await isSectionHidden(client, businessId, section))) return 'hidden';
  return 'allow';
}

// ─── SERVICES ────────────────────────────────────────────────────────────────

exports.getBusinessServices = async (req, res) => {
  try {
    const { businessId } = req.params;
    const showAll = req.query.all === 'true'; // For Business Hub editing: show all services including inactive

    const client = await db.connect();

    try {
      // If requesting all services (for Business Hub editing), require auth and ownership check
      if (showAll) {
        const hasAccess = businessScopeSatisfies(req, businessId, 'manager') || await canAccessBusiness(req.user?.id, businessId, ['owner', 'manager']);
        if (!hasAccess) return sendError(res, 403, 'Access denied');
      } else {
        const gate = await resolveContentGate(req, client, businessId, 'services');
        if (gate === 'deny') return sendError(res, 404, 'Business not found');
        if (gate === 'hidden') return sendSuccess(res, []);
      }

      const query = `SELECT ${SERVICE_SELECT}
        ${showAll?`,(SELECT COALESCE(json_agg(json_build_object('day_of_week',a.day_of_week,'start_time',a.start_time,'end_time',a.end_time) ORDER BY a.day_of_week),'[]'::json)
          FROM business_service_availability a WHERE a.service_id=business_services.id AND a.staff_id IS NULL AND a.is_available) AS availability,
          (SELECT COALESCE(json_agg(json_build_object('id',ss.staff_id,'name',NULLIF(TRIM(CONCAT(u.first_name,' ',u.last_name)),''))),'[]'::json)
          FROM business_service_staff ss JOIN users u ON u.id=ss.staff_id AND u.deleted_at IS NULL WHERE ss.service_id=business_services.id AND ss.is_available) AS assigned_staff`:''}
         FROM business_services
         WHERE business_id = $1
         AND deleted_at IS NULL
         ${!showAll ? "AND is_active = true AND (paused_at IS NULL OR (paused_until IS NOT NULL AND paused_until <= NOW()))" : ''}
         ORDER BY sort_order ASC, created_at DESC`;

      const result = await client.query(query, [businessId]);
      sendSuccess(res, result.rows.map(row=>({...row,currency_code:Object.prototype.hasOwnProperty.call(PLATFORM_CURRENCY_MINOR_UNITS,row.currency_code)?row.currency_code:null})));
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('getBusinessServices failed', { error: err.message });
    sendError(res, 500, 'Failed to fetch services');
  }
};

exports.createBusinessService = async (req, res) => {
  try {
    const { businessId } = req.params;
    const fields = coerceServiceFields(req.body);
    const expectedCurrency=req.body?.currency_code;
    if(expectedCurrency!==undefined&&PLATFORM_CURRENCY_MINOR_UNITS[expectedCurrency]!==2)return sendError(res,400,'Service booking currency unavailable','service_currency_unavailable');

    // Validate access
    const hasAccess = await canAccessBusiness(req.user.id, businessId, ['owner', 'manager']);
    if (!hasAccess) return sendError(res, 403, 'Access denied');

    // Validate required fields
    if (!fields.name) return sendError(res, 400, 'Name is required');
    if (fields.price_error) return sendError(res, 400, fields.price_error);
    if (fields.preparation_error) return sendError(res,400,'Invalid preparation minutes','validation_failed');
    if (fields.price === undefined || fields.price === null) return sendError(res, 400, 'Price is required');
    if(fields.allow_online_booking===true&&(!fields.duration_minutes||fields.duration_minutes<15))return sendError(res,400,'Bookable service requires a duration','validation_failed');
    const priceNum = fields.price;

    // Validate business ID is numeric
    if (isNaN(parseInt(businessId, 10))) {
      return sendError(res, 400, 'Invalid business ID');
    }

    const client = await db.connect();
    try {
      const result = await client.query(
        `INSERT INTO business_services (
            business_id, name, description, price, price_unit, duration, popular, category,
            duration_minutes, base_price_cents, max_capacity, min_notice_hours,
            cancellation_policy_hours, allow_online_booking, created_by_id, preparation_minutes
         )
         ${expectedCurrency!==undefined?`SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16
           WHERE EXISTS(SELECT 1 FROM businesses b WHERE b.id=$1 AND b.currency_code=$17)`:
           'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)'}
         RETURNING *`,
        [
          parseInt(businessId, 10),
          fields.name,
          fields.description || null,
          priceNum,
          fields.price_unit || 'flat',
          fields.duration || null,
          fields.popular || false,
          fields.category || 'General',
          fields.duration_minutes,
          fields.base_price_cents != null ? fields.base_price_cents : Math.round(priceNum * 100),
          fields.max_capacity || 1,
          fields.min_notice_hours != null ? fields.min_notice_hours : 24,
          fields.cancellation_policy_hours != null ? fields.cancellation_policy_hours : 24,
          fields.allow_online_booking !== undefined ? fields.allow_online_booking : false,
          req.user?.id || null,
          fields.preparation_minutes ?? 0,
          ...(expectedCurrency===undefined?[]:[expectedCurrency]),
        ]
      );

      if(expectedCurrency!==undefined&&!result.rows.length)return sendError(res,409,'Service currency changed; refresh and review price','service_currency_changed');
      sendSuccess(res, result.rows[0], 201);
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('createBusinessService failed', { error: err.message });
    sendError(res, 500, 'Failed to create service');
  }
};

exports.updateBusinessService = async (req, res) => {
  try {
    const { businessId, serviceId } = req.params;
    const fields = coerceServiceFields(req.body);
    const expectedCurrency=req.body?.currency_code;
    if(expectedCurrency!==undefined&&PLATFORM_CURRENCY_MINOR_UNITS[expectedCurrency]!==2)return sendError(res,400,'Service booking currency unavailable','service_currency_unavailable');
    // G5R-A1: same price validation as create, before any write.
    if (fields.price_error) return sendError(res, 400, fields.price_error);
    if (fields.preparation_error) return sendError(res,400,'Invalid preparation minutes','validation_failed');

    // Validate access
    const hasAccess = await canAccessBusiness(req.user.id, businessId, ['owner', 'manager']);
    if (!hasAccess) return sendError(res, 403, 'Access denied');

    const client = await db.connect();
    try {
      const result = await client.query(
        `UPDATE business_services
         SET name = COALESCE($1, name),
             description = COALESCE($2, description),
             price = COALESCE($3, price),
             price_unit = COALESCE($4, price_unit),
             duration = COALESCE($5, duration),
             popular = COALESCE($6, popular),
             category = COALESCE($7, category),
             is_active = COALESCE($8, is_active),
             duration_minutes = COALESCE($9, duration_minutes),
             base_price_cents = COALESCE($10, base_price_cents),
             max_capacity = COALESCE($11, max_capacity),
             min_notice_hours = COALESCE($12, min_notice_hours),
             cancellation_policy_hours = COALESCE($13, cancellation_policy_hours),
             allow_online_booking = COALESCE($14, allow_online_booking),
             preparation_minutes = COALESCE($17, preparation_minutes),
             updated_at = NOW()
         WHERE id = $15 AND business_id = $16 AND deleted_at IS NULL
           ${expectedCurrency===undefined?'':'AND EXISTS(SELECT 1 FROM businesses b WHERE b.id=$16 AND b.currency_code=$18)'}
         RETURNING *`,
        [
          fields.name || null,
          fields.description,
          fields.price,
          fields.price_unit,
          fields.duration,
          fields.popular,
          fields.category,
          fields.is_active,
          fields.duration_minutes,
          fields.base_price_cents,
          fields.max_capacity,
          fields.min_notice_hours,
          fields.cancellation_policy_hours,
          fields.allow_online_booking,
          serviceId,
          businessId,
          fields.preparation_minutes,
          ...(expectedCurrency===undefined?[]:[expectedCurrency]),
        ]
      );

      if (result.rows.length === 0) return expectedCurrency!==undefined?sendError(res,409,'Service or operating currency changed; refresh and review price','service_currency_changed'):sendError(res,404,'Service not found');
      // Audit fix (P2-3-F13): deactivating services can break publish
      // readiness. Re-check and auto-unpublish if the business is now
      // incomplete.
      const { unpublished, missing } = await maybeUnpublishBusinessIfIncomplete(db, businessId, {
        actorUserId: req.user.id, actorRole: 'owner',
        impersonatedBy: req.impersonatedBy || null,
      });
      const payload = result.rows[0];
      if (unpublished) {
        payload.businessUnpublished = true;
        payload.unpublishMissing = missing;
      }
      sendSuccess(res, payload);
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('updateBusinessService failed', { error: err.message });
    sendError(res, 500, 'Failed to update service');
  }
};

exports.deleteBusinessService = async (req, res) => {
  try {
    const { businessId, serviceId } = req.params;

    // Validate access
    const hasAccess = await canAccessBusiness(req.user.id, businessId, ['owner', 'manager']);
    if (!hasAccess) return sendError(res, 403, 'Access denied');

    const client = await db.connect();
    try {
      // Audit fix (P2-3-F12): soft-delete instead of hard-delete.
      // business_appointments.service_id is ON DELETE RESTRICT, so a hard
      // delete 500s whenever appointments exist; a soft delete preserves
      // history and keeps past appointments readable. Deleted rows are also
      // deactivated so every is_active-filtered read path hides them.
      const result = await client.query(
        `UPDATE business_services
            SET deleted_at = NOW(), is_active = false, updated_at = NOW()
          WHERE id = $1 AND business_id = $2 AND deleted_at IS NULL
          RETURNING id`,
        [serviceId, businessId]
      );

      if (!result.rows.length) {
        return sendError(res, 404, 'Service not found');
      }

      // Audit fix (P2-3-F13): deleting the last active service breaks publish
      // readiness. Re-check and auto-unpublish if the business is now
      // incomplete.
      const { unpublished, missing } = await maybeUnpublishBusinessIfIncomplete(db, businessId, {
        actorUserId: req.user.id, actorRole: 'owner',
        impersonatedBy: req.impersonatedBy || null,
      });

      sendSuccess(res, unpublished ? { deleted: true, businessUnpublished: true, unpublishMissing: missing } : { deleted: true });
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('deleteBusinessService failed', { error: err.message });
    sendError(res, 500, 'Failed to delete service');
  }
};

// ─── SERVICE BLOCKED TIMES (time off) ─────────────────────────────────────────
// Review P2-3-F03: business_service_blocked_times had zero writers anywhere in
// server/, migrations, or tests, while the slot engine (bookingSlotEngine),
// booking rules, and the customer-facing slot endpoint all read it. Merchants
// had no way to block bookings for time off. These endpoints are the writers.

async function getBlockedTimeService(client, businessId, serviceId) {
  const { rows } = await client.query(
    `SELECT id FROM business_services
      WHERE id = $1 AND business_id = $2 AND deleted_at IS NULL`,
    [serviceId, businessId]
  );
  return rows[0] || null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

exports.listServiceBlockedTimes = async (req, res) => {
  try {
    const { businessId, serviceId } = req.params;
    const hasAccess = await canAccessBusiness(req.user.id, businessId, ['owner', 'manager']);
    if (!hasAccess) return sendError(res, 403, 'Access denied');

    const client = await db.connect();
    try {
      const svc = await getBlockedTimeService(client, businessId, serviceId);
      if (!svc) return sendError(res, 404, 'Service not found');
      const { rows } = await client.query(
        `SELECT id, service_id, staff_id, business_id, start_time, end_time,
                reason, created_by_id, created_at
           FROM business_service_blocked_times
          WHERE business_id = $1 AND service_id = $2
          ORDER BY start_time ASC`,
        [businessId, serviceId]
      );
      sendSuccess(res, rows);
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('listServiceBlockedTimes failed', { error: err.message });
    sendError(res, 500, 'Failed to fetch blocked times');
  }
};

exports.createServiceBlockedTime = async (req, res) => {
  try {
    const { businessId, serviceId } = req.params;
    const hasAccess = await canAccessBusiness(req.user.id, businessId, ['owner', 'manager']);
    if (!hasAccess) return sendError(res, 403, 'Access denied');

    let { start_time, end_time, start_local, end_local, reason, staff_id } = req.body || {};
    if(start_local||end_local){
      const {rows:[biz]}=await db.query('SELECT timezone FROM businesses WHERE id=$1',[businessId]);
      if(!biz?.timezone)return sendError(res,409,'Configure business timezone before adding time off');
      try{const {localInstant}=require('../services/businessBookingClock');start_time=localInstant(start_local,biz.timezone).toISOString();end_time=localInstant(end_local,biz.timezone).toISOString();}
      catch{return sendError(res,400,'Invalid or ambiguous local time in the business timezone');}
    }
    const start = new Date(start_time);
    const end = new Date(end_time);
    if (!start_time || !end_time || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return sendError(res, 400, 'Valid start_time and end_time are required');
    }
    if (start >= end) return sendError(res, 400, 'end_time must be after start_time');
    if (end <= new Date()) return sendError(res, 400, 'Blocked time must end in the future');
    if (staff_id != null && staff_id !== '' && !UUID_RE.test(String(staff_id))) {
      return sendError(res, 400, 'Invalid staff member');
    }
    const safeReason = reason != null ? String(reason).slice(0, 500) : null;

    const client = await db.connect();
    try {
      const svc = await getBlockedTimeService(client, businessId, serviceId);
      if (!svc) return sendError(res, 404, 'Service not found');
      if(staff_id){
        const member=await client.query(`SELECT 1 FROM businesses b WHERE b.id=$1 AND (b.user_id=$2 OR EXISTS(SELECT 1 FROM business_members m WHERE m.business_id=b.id AND m.member_id=$2 AND m.status='active' AND (m.expires_at IS NULL OR m.expires_at>NOW()) AND (m.access_valid_until IS NULL OR m.access_valid_until>NOW())))`,[businessId,staff_id]);
        if(!member.rows.length)return sendError(res,400,'Invalid staff member');
      }
      const { rows: overlap } = await client.query(
        `SELECT id FROM business_service_blocked_times
          WHERE business_id = $1 AND service_id = $2
            AND start_time < $4 AND end_time > $3
          LIMIT 1`,
        [businessId, serviceId, start.toISOString(), end.toISOString()]
      );
      if (overlap.length) return sendError(res, 409, 'This time range is already blocked');
      const { rows } = await client.query(
        `INSERT INTO business_service_blocked_times
           (service_id, staff_id, business_id, start_time, end_time, reason, created_by_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, service_id, staff_id, business_id, start_time, end_time,
                   reason, created_by_id, created_at`,
        [serviceId, staff_id || null, businessId, start.toISOString(), end.toISOString(), safeReason, req.user.id]
      );
      sendSuccess(res, rows[0], 201);
    } finally {
      client.release();
    }
  } catch (err) {
    if (err.code === '23503') return sendError(res, 400, 'Invalid staff member');
    logger.error('createServiceBlockedTime failed', { error: err.message });
    sendError(res, 500, 'Failed to create blocked time');
  }
};

exports.deleteServiceBlockedTime = async (req, res) => {
  try {
    const { businessId, serviceId, blockId } = req.params;
    const hasAccess = await canAccessBusiness(req.user.id, businessId, ['owner', 'manager']);
    if (!hasAccess) return sendError(res, 403, 'Access denied');

    const client = await db.connect();
    try {
      const { rowCount } = await client.query(
        `DELETE FROM business_service_blocked_times
          WHERE id = $1 AND business_id = $2 AND service_id = $3`,
        [blockId, businessId, serviceId]
      );
      if (!rowCount) return sendError(res, 404, 'Blocked time not found');
      sendSuccess(res, { deleted: true });
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('deleteServiceBlockedTime failed', { error: err.message });
    sendError(res, 500, 'Failed to delete blocked time');
  }
};

// ─── GALLERY ──────────────────────────────────────────────────────────────────

exports.getBusinessGallery = async (req, res) => {
  try {
    const { businessId } = req.params;
    const client = await db.connect();

    try {
      // Audit fix: unlisted businesses hide their gallery. Widened to the
      // full aggregate-profile visibility predicate (active, listed, not
      // admin-hidden, setup complete, service kind, not deleted).
      // Owners/managers still see their own gallery.
      const gate = await resolveContentGate(req, client, businessId, 'gallery');
      if (gate === 'deny') return sendError(res, 404, 'Business not found');
      if (gate === 'hidden') return sendSuccess(res, []);

      const result = await client.query(
        `SELECT id, url, caption, alt, sort_order, created_at
         FROM business_gallery
         WHERE business_id = $1
         ORDER BY sort_order ASC, created_at DESC`,
        [businessId]
      );

      sendSuccess(res, result.rows);
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('getBusinessGallery failed', { error: err.message });
    sendError(res, 500, 'Failed to fetch gallery');
  }
};

exports.addBusinessGalleryPhoto = async (req, res) => {
  try {
    const { businessId } = req.params;
    const { url, caption = null, alt = null } = req.body;

    // Validate access
    const hasAccess = await canAccessBusiness(req.user.id, businessId, ['owner', 'manager']);
    if (!hasAccess) return sendError(res, 403, 'Access denied');

    if (!url) return sendError(res, 400, 'URL is required');

    // PS-5: validate the gallery URL (reject non-http(s) and private hosts).
    let validUrl;
    try {
      validUrl = validateMediaUrl(url, 'url');
    } catch (err) {
      return sendError(res, err.status || 400, err.message);
    }
    if (!validUrl) return sendError(res, 400, 'URL is required');

    const client = await db.connect();
    try {
      const result = await client.query(
        `INSERT INTO business_gallery (business_id, url, caption, alt)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [businessId, validUrl, caption, alt]
      );

      sendSuccess(res, result.rows[0], 201);
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('addBusinessGalleryPhoto failed', { error: err.message });
    sendError(res, 500, 'Failed to add photo');
  }
};

exports.updateBusinessGalleryPhoto = async (req, res) => {
  try {
    const { businessId, photoId } = req.params;
    const { caption, alt, sort_order } = req.body;

    // Validate access
    const hasAccess = await canAccessBusiness(req.user.id, businessId, ['owner', 'manager']);
    if (!hasAccess) return sendError(res, 403, 'Access denied');

    const client = await db.connect();
    try {
      const result = await client.query(
        `UPDATE business_gallery
         SET caption = COALESCE($1, caption),
             alt = COALESCE($2, alt),
             sort_order = COALESCE($3, sort_order),
             updated_at = NOW()
         WHERE id = $4 AND business_id = $5
         RETURNING *`,
        [caption, alt, sort_order, photoId, businessId]
      );

      if (result.rows.length === 0) return sendError(res, 404, 'Photo not found');
      sendSuccess(res, result.rows[0]);
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('updateBusinessGalleryPhoto failed', { error: err.message });
    sendError(res, 500, 'Failed to update photo');
  }
};

exports.deleteBusinessGalleryPhoto = async (req, res) => {
  try {
    const { businessId, photoId } = req.params;

    // Validate access
    const hasAccess = await canAccessBusiness(req.user.id, businessId, ['owner', 'manager']);
    if (!hasAccess) return sendError(res, 403, 'Access denied');

    const client = await db.connect();
    try {
      await client.query(
        `DELETE FROM business_gallery WHERE id = $1 AND business_id = $2`,
        [photoId, businessId]
      );

      sendSuccess(res, { deleted: true });
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('deleteBusinessGalleryPhoto failed', { error: err.message });
    sendError(res, 500, 'Failed to delete photo');
  }
};

// ─── POLICIES ─────────────────────────────────────────────────────────────────

exports.getBusinessPolicies = async (req, res) => {
  try {
    const { businessId } = req.params;
    const client = await db.connect();

    try {
      // Audit fix: same public visibility gate as the aggregate profile.
      const gate = await resolveContentGate(req, client, businessId, 'policies');
      if (gate === 'deny') return sendError(res, 404, 'Business not found');
      if (gate === 'hidden') return sendSuccess(res, []);

      const result = await client.query(
        `SELECT id, title, content, icon, sort_order, created_at
         FROM business_policies
         WHERE business_id = $1
         ORDER BY sort_order ASC, created_at DESC`,
        [businessId]
      );

      sendSuccess(res, result.rows);
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('getBusinessPolicies failed', { error: err.message });
    sendError(res, 500, 'Failed to fetch policies');
  }
};

exports.createBusinessPolicy = async (req, res) => {
  try {
    const { businessId } = req.params;
    const { title, content, icon = 'file-text' } = req.body;

    // Validate access
    const hasAccess = await canAccessBusiness(req.user.id, businessId, ['owner', 'manager']);
    if (!hasAccess) return sendError(res, 403, 'Access denied');

    if (!title || !content) return sendError(res, 400, 'Title and content are required');

    const client = await db.connect();
    try {
      const result = await client.query(
        `INSERT INTO business_policies (business_id, title, content, icon)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [businessId, title, content, icon]
      );

      sendSuccess(res, result.rows[0], 201);
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('createBusinessPolicy failed', { error: err.message });
    sendError(res, 500, 'Failed to create policy');
  }
};

exports.updateBusinessPolicy = async (req, res) => {
  try {
    const { businessId, policyId } = req.params;
    const { title, content, icon } = req.body;

    // Validate access
    const hasAccess = await canAccessBusiness(req.user.id, businessId, ['owner', 'manager']);
    if (!hasAccess) return sendError(res, 403, 'Access denied');

    const client = await db.connect();
    try {
      const result = await client.query(
        `UPDATE business_policies
         SET title = COALESCE($1, title),
             content = COALESCE($2, content),
             icon = COALESCE($3, icon),
             updated_at = NOW()
         WHERE id = $4 AND business_id = $5
         RETURNING *`,
        [title, content, icon, policyId, businessId]
      );

      if (result.rows.length === 0) return sendError(res, 404, 'Policy not found');
      sendSuccess(res, result.rows[0]);
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('updateBusinessPolicy failed', { error: err.message });
    sendError(res, 500, 'Failed to update policy');
  }
};

exports.deleteBusinessPolicy = async (req, res) => {
  try {
    const { businessId, policyId } = req.params;

    // Validate access
    const hasAccess = await canAccessBusiness(req.user.id, businessId, ['owner', 'manager']);
    if (!hasAccess) return sendError(res, 403, 'Access denied');

    const client = await db.connect();
    try {
      await client.query(
        `DELETE FROM business_policies WHERE id = $1 AND business_id = $2`,
        [policyId, businessId]
      );

      sendSuccess(res, { deleted: true });
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('deleteBusinessPolicy failed', { error: err.message });
    sendError(res, 500, 'Failed to delete policy');
  }
};

// ─── FAQs ─────────────────────────────────────────────────────────────────────

exports.getBusinessFAQs = async (req, res) => {
  try {
    const { businessId } = req.params;
    const client = await db.connect();

    try {
      // Audit fix: same public visibility gate as the aggregate profile.
      const gate = await resolveContentGate(req, client, businessId, 'faqs');
      if (gate === 'deny') return sendError(res, 404, 'Business not found');
      if (gate === 'hidden') return sendSuccess(res, []);

      const result = await client.query(
        `SELECT id, question, answer, sort_order, created_at
         FROM business_faqs
         WHERE business_id = $1
         ORDER BY sort_order ASC, created_at DESC`,
        [businessId]
      );

      sendSuccess(res, result.rows);
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('getBusinessFAQs failed', { error: err.message });
    sendError(res, 500, 'Failed to fetch FAQs');
  }
};

exports.createBusinessFAQ = async (req, res) => {
  try {
    const { businessId } = req.params;
    const { question, answer } = req.body;

    // Validate access
    const hasAccess = await canAccessBusiness(req.user.id, businessId, ['owner', 'manager']);
    if (!hasAccess) return sendError(res, 403, 'Access denied');

    if (!question || !answer) return sendError(res, 400, 'Question and answer are required');

    const client = await db.connect();
    try {
      const result = await client.query(
        `INSERT INTO business_faqs (business_id, question, answer)
         VALUES ($1, $2, $3)
         RETURNING *`,
        [businessId, question, answer]
      );

      sendSuccess(res, result.rows[0], 201);
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('createBusinessFAQ failed', { error: err.message });
    sendError(res, 500, 'Failed to create FAQ');
  }
};

exports.updateBusinessFAQ = async (req, res) => {
  try {
    const { businessId, faqId } = req.params;
    const { question, answer, sort_order } = req.body;

    // Validate access
    const hasAccess = await canAccessBusiness(req.user.id, businessId, ['owner', 'manager']);
    if (!hasAccess) return sendError(res, 403, 'Access denied');

    const client = await db.connect();
    try {
      const result = await client.query(
        `UPDATE business_faqs
         SET question = COALESCE($1, question),
             answer = COALESCE($2, answer),
             sort_order = COALESCE($3, sort_order),
             updated_at = NOW()
         WHERE id = $4 AND business_id = $5
         RETURNING *`,
        [question, answer, sort_order, faqId, businessId]
      );

      if (result.rows.length === 0) return sendError(res, 404, 'FAQ not found');
      sendSuccess(res, result.rows[0]);
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('updateBusinessFAQ failed', { error: err.message });
    sendError(res, 500, 'Failed to update FAQ');
  }
};

exports.deleteBusinessFAQ = async (req, res) => {
  try {
    const { businessId, faqId } = req.params;

    // Validate access
    const hasAccess = await canAccessBusiness(req.user.id, businessId, ['owner', 'manager']);
    if (!hasAccess) return sendError(res, 403, 'Access denied');

    const client = await db.connect();
    try {
      await client.query(
        `DELETE FROM business_faqs WHERE id = $1 AND business_id = $2`,
        [faqId, businessId]
      );

      sendSuccess(res, { deleted: true });
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('deleteBusinessFAQ failed', { error: err.message });
    sendError(res, 500, 'Failed to delete FAQ');
  }
};

// ─── HOURS ────────────────────────────────────────────────────────────────────

exports.getBusinessHours = async (req, res) => {
  try {
    const { businessId } = req.params;
    const client = await db.connect();

    try {
      // Audit fix: same public visibility gate as the aggregate profile.
      const gate = await resolveContentGate(req, client, businessId, 'hours');
      if (gate === 'deny') return sendError(res, 404, 'Business not found');
      if (gate === 'hidden') return sendSuccess(res, []);

      const result = await client.query(
        `SELECT id, day_of_week, start_time, end_time, is_closed, created_at
         FROM business_hours
         WHERE business_id = $1
         ORDER BY day_of_week ASC`,
        [businessId]
      );

      sendSuccess(res, result.rows);
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('getBusinessHours failed', { error: err.message });
    sendError(res, 500, 'Failed to fetch hours');
  }
};

exports.updateBusinessHours = async (req, res) => {
  try {
    const { businessId } = req.params;
    const { day_of_week, start_time, end_time, is_closed } = req.body;

    // Validate access
    const hasAccess = await canAccessBusiness(req.user.id, businessId, ['owner', 'manager']);
    if (!hasAccess) return sendError(res, 403, 'Access denied');

    if (day_of_week === undefined) return sendError(res, 400, 'Day of week is required');

    const client = await db.connect();
    try {
      const result = await client.query(
        `INSERT INTO business_hours (business_id, day_of_week, start_time, end_time, is_closed)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (business_id, day_of_week) DO UPDATE
         SET start_time = COALESCE($3, business_hours.start_time),
             end_time = COALESCE($4, business_hours.end_time),
             is_closed = COALESCE($5, business_hours.is_closed),
             updated_at = NOW()
         RETURNING *`,
        [businessId, day_of_week, start_time || null, end_time || null, is_closed || false]
      );

      sendSuccess(res, result.rows[0]);
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('updateBusinessHours failed', { error: err.message });
    sendError(res, 500, 'Failed to update hours');
  }
};
