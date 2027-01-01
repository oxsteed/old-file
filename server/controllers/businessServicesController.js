// Business services controller
// Manage services, staff assignments, and availability scheduling

const pool = require('../db');
const { AppError } = require('../utils/apiError');
const { withTransaction } = require('../utils/transaction');
const logger = require('../utils/logger');
const { resolvePublicBusinessOwner } = require('../services/businessPublicOwner');

// D-2030 (BO-A1/BOR-A1): the route gates prove the caller manages the
// business in the URL; they say nothing about the service or staff id in
// the request. Both write paths below re-scope server-side before writing:
// the service must belong to that business, and a named staff member must
// be the business owner or an active, unexpired member of it. A service
// from another business reads as not found, never as a write target.
async function assertServiceInBusiness(db, businessId, serviceId) {
  const { rows } = await db.query(
    'SELECT id FROM business_services WHERE id=$1 AND business_id=$2 AND deleted_at IS NULL',
    [serviceId, businessId]
  );
  if (!rows.length) throw new AppError('Service not found', 404, 'service_not_found');
}

async function assertStaffInBusiness(db, businessId, staffId) {
  const { rows } = await db.query(
    `SELECT 1 AS ok FROM businesses b
      WHERE b.id=$1 AND b.deleted_at IS NULL
        AND (b.user_id=$2 OR EXISTS (
          SELECT 1 FROM business_members m
           WHERE m.business_id=$1 AND m.member_id=$2 AND m.status='active'
             AND (m.access_valid_until IS NULL OR m.access_valid_until > NOW())
             AND (m.expires_at IS NULL OR m.expires_at > NOW())
        ))`,
    [businessId, staffId]
  );
  if (!rows.length) {
    throw new AppError('Staff member does not belong to this business', 409, 'staff_not_business_member');
  }
}

// Get all services for a business
async function listServices(req, res, next) {
  try {
    const { businessId } = req.params;
    const { include_inactive = false } = req.query;
    if (!await resolvePublicBusinessOwner(businessId)) {
      return res.status(404).json({ error: 'Business not found' });
    }

    const query = `
      SELECT
        bs.id, bs.business_id, bs.name, bs.description, bs.category,
        bs.duration_minutes, bs.preparation_minutes, bs.base_price_cents,
        bs.max_capacity, bs.min_notice_hours, bs.cancellation_policy_hours,
        bs.is_active, bs.created_at,
        (SELECT COUNT(*) FROM business_service_staff WHERE service_id = bs.id) as staff_count,
        (SELECT json_agg(json_build_object(
          'id', bss.staff_id,
          'name', (SELECT NULLIF(TRIM(BOTH FROM CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), '')
                   FROM users u WHERE u.id = bss.staff_id)
        ))
         FROM business_service_staff bss WHERE bss.service_id = bs.id LIMIT 5) as staff
      FROM business_services bs
      WHERE bs.business_id = $1 AND bs.deleted_at IS NULL AND (bs.is_active = true OR $2 = true)
      ORDER BY bs.created_at DESC
    `;

    const result = await pool.query(query, [businessId, include_inactive === 'true']);
    res.json(result.rows);
  } catch (error) {
    logger.error('Error listing services', { error, businessId: req.params.businessId });
    next(new AppError('Failed to list services', 500));
  }
}

// Assign staff to service
async function assignStaffToService(req, res, next) {
  try {
    const { businessId, serviceId } = req.params;
    const { staff_id, service_price_override_cents } = req.body;

    if (!staff_id) {
      return next(new AppError('Staff ID is required', 400));
    }
    // D-2162 (G5R-A4): the price override was write-only. Nothing read
    // it, so staff-specific pricing silently did nothing. The field is
    // out of the API until booking pricing actually honors it; sending
    // it is refused instead of stored and ignored.
    if (service_price_override_cents !== undefined && service_price_override_cents !== null) {
      return next(new AppError('Staff price overrides are not supported', 400, 'price_override_unsupported'));
    }

    await assertServiceInBusiness(pool, businessId, serviceId);
    await assertStaffInBusiness(pool, businessId, staff_id);

    const result = await pool.query(
      `INSERT INTO business_service_staff
       (service_id, staff_id)
       VALUES ($1, $2)
       ON CONFLICT (service_id, staff_id) DO NOTHING
       RETURNING *`,
      [serviceId, staff_id]
    );

    if (result.rows[0]) return res.status(201).json(result.rows[0]);
    const existing = await pool.query(
      'SELECT * FROM business_service_staff WHERE service_id = $1 AND staff_id = $2',
      [serviceId, staff_id]
    );
    res.status(200).json(existing.rows[0]);
  } catch (error) {
    if (error instanceof AppError) return next(error);
    logger.error('Error assigning staff', { error });
    next(new AppError('Failed to assign staff', 500));
  }
}

// Set service availability (weekly schedule)
async function setServiceAvailability(req, res, next) {
  try {
    const { businessId, serviceId } = req.params;
    const { staff_id, availability } = req.body; // availability = [{day_of_week: 0, start_time: "09:00", end_time: "17:00"}]

    if (!Array.isArray(availability)) {
      return next(new AppError('Availability must be an array', 400));
    }

    // Validate every slot before touching stored rows: day_of_week 0 is
    // Sunday and must pass (BO-A10), and a bad slot late in the list must
    // not leave the service with its schedule already deleted.
    const seenDays = new Set();
    for (const slot of availability) {
      const day = slot?.day_of_week;
      if (!Number.isInteger(day) || day < 0 || day > 6 || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(slot.start_time||'') || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(slot.end_time||'') || slot.start_time.length!==slot.end_time.length || slot.start_time>=slot.end_time) {
        return next(new AppError('Each availability slot must have day_of_week (0-6), start_time, and end_time', 400));
      }
      if (seenDays.has(day)) {
        return next(new AppError('Each day_of_week may appear only once', 400));
      }
      seenDays.add(day);
    }

    // D-2030 (BOR-A1): scope service and staff to the caller's business,
    // then replace the schedule atomically so a failed insert cannot
    // strand the service with no availability.
    await withTransaction(pool, async (db) => {
      await assertServiceInBusiness(db, businessId, serviceId);
      if (staff_id) await assertStaffInBusiness(db, businessId, staff_id);

      const deleteQuery = staff_id
        ? 'DELETE FROM business_service_availability WHERE service_id = $1 AND staff_id = $2'
        : 'DELETE FROM business_service_availability WHERE service_id = $1 AND staff_id IS NULL';
      await db.query(deleteQuery, staff_id ? [serviceId, staff_id] : [serviceId]);

      for (const slot of availability) {
        await db.query(
          `INSERT INTO business_service_availability
           (service_id, staff_id, day_of_week, start_time, end_time, is_available)
           VALUES ($1, $2, $3, $4, $5, true)`,
          [serviceId, staff_id || null, slot.day_of_week, slot.start_time, slot.end_time]
        );
      }
    }, 'business_service_availability_replace');

    res.json({ message: 'Availability updated successfully' });
  } catch (error) {
    if (error instanceof AppError) return next(error);
    logger.error('Error setting availability', { error });
    next(new AppError('Failed to set availability', 500));
  }
}

// D-2161 (BO-A11): the unmounted business getAvailableSlots handler was
// deleted. It was routed nowhere and crashed on timestamp start_time
// values; business slot lookup lives in the booking slot engine.
module.exports = {
  listServices,
  assignStaffToService,
  setServiceAvailability
};
