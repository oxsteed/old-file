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

    await assertServiceInBusiness(pool, businessId, serviceId);
    await assertStaffInBusiness(pool, businessId, staff_id);

    const result = await pool.query(
      `INSERT INTO business_service_staff
       (service_id, staff_id, service_price_override_cents)
       VALUES ($1, $2, $3)
       ON CONFLICT (service_id, staff_id) DO UPDATE
       SET service_price_override_cents = EXCLUDED.service_price_override_cents
       RETURNING *`,
      [serviceId, staff_id, service_price_override_cents || null]
    );

    res.status(201).json(result.rows[0]);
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
      if (!Number.isInteger(day) || day < 0 || day > 6 || !slot.start_time || !slot.end_time) {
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

// Get available time slots
async function getAvailableSlots(req, res, next) {
  try {
    const { businessId, serviceId } = req.params;
    const { date, staff_id } = req.query;

    if (!date) {
      return next(new AppError('Date is required (YYYY-MM-DD)', 400));
    }

    // Get service details
    const serviceResult = await pool.query(
      'SELECT * FROM business_services WHERE id = $1 AND business_id = $2',
      [serviceId, businessId]
    );

    if (!serviceResult.rows.length) {
      return next(new AppError('Service not found', 404));
    }

    const service = serviceResult.rows[0];
    const slotDuration = service.duration_minutes;

    // Get the day of week from the date
    const dateObj = new Date(date);
    const dayOfWeek = dateObj.getUTCDay();

    // Get availability for this day
    let availQuery = `
      SELECT start_time, end_time FROM business_service_availability
      WHERE service_id = $1 AND day_of_week = $2
    `;
    const availParams = [serviceId, dayOfWeek];

    if (staff_id) {
      availQuery += ` AND staff_id = $${availParams.length + 1}`;
      availParams.push(staff_id);
    }

    const availResult = await pool.query(availQuery, availParams);

    if (!availResult.rows.length) {
      return res.json({ available_slots: [] });
    }

    // Get existing appointments for this service on this date
    const appointmentsResult = await pool.query(
      `SELECT start_time, end_time FROM business_appointments
       WHERE service_id = $1 AND DATE(start_time AT TIME ZONE 'UTC') = $2 AND status != 'cancelled'`,
      [serviceId, date]
    );

    const bookedTimes = appointmentsResult.rows.map(apt => ({
      start: apt.start_time,
      end: apt.end_time
    }));

    // Generate available slots
    const slots = [];
    for (const avail of availResult.rows) {
      const [startHour, startMin] = avail.start_time.split(':').map(Number);
      const [endHour, endMin] = avail.end_time.split(':').map(Number);

      let currentMinutes = startHour * 60 + startMin;
      const endMinutes = endHour * 60 + endMin;

      while (currentMinutes + slotDuration <= endMinutes) {
        const slotStart = `${String(Math.floor(currentMinutes / 60)).padStart(2, '0')}:${String(currentMinutes % 60).padStart(2, '0')}`;
        const slotEnd = `${String(Math.floor((currentMinutes + slotDuration) / 60)).padStart(2, '0')}:${String((currentMinutes + slotDuration) % 60).padStart(2, '0')}`;

        // Check if slot conflicts with existing appointments
        const isBooked = bookedTimes.some(booked => {
          const bookedStart = booked.start.split(':').map(Number);
          const bookedEnd = booked.end.split(':').map(Number);
          const bookedStartMin = bookedStart[0] * 60 + bookedStart[1];
          const bookedEndMin = bookedEnd[0] * 60 + bookedEnd[1];

          return (currentMinutes < bookedEndMin) && (currentMinutes + slotDuration > bookedStartMin);
        });

        if (!isBooked) {
          slots.push({
            start_time: slotStart,
            end_time: slotEnd,
            price_cents: service.base_price_cents
          });
        }

        currentMinutes += 30; // 30-minute intervals
      }
    }

    res.json({ available_slots: slots });
  } catch (error) {
    logger.error('Error getting available slots', { error });
    next(new AppError('Failed to get available slots', 500));
  }
}

module.exports = {
  listServices,
  assignStaffToService,
  setServiceAvailability,
  getAvailableSlots
};
