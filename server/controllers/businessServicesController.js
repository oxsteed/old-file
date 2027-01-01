// Business services controller
// Manage services, staff assignments, and availability scheduling

const pool = require('../db');
const { AppError } = require('../utils/apiError');
const { withTransaction } = require('../utils/transaction');
const logger = require('../utils/logger');
const { resolvePublicBusinessOwner } = require('../services/businessPublicOwner');
const { lockBusinessAppointments } = require('../services/bookingRequestLifecycle');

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
        (SELECT COUNT(*) FROM business_service_staff WHERE service_id = bs.id AND is_available) as staff_count,
        (SELECT json_agg(json_build_object(
          'id', bss.staff_id,
          'name', (SELECT NULLIF(TRIM(BOTH FROM CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), '')
                   FROM users u WHERE u.id = bss.staff_id)
        ))
         FROM business_service_staff bss WHERE bss.service_id = bs.id AND bss.is_available LIMIT 5) as staff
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

    const outcome=await withTransaction(pool,async db=>{
      await lockBusinessAppointments(db,businessId);
      await assertServiceInBusiness(db,businessId,serviceId);
      await assertStaffInBusiness(db,businessId,staff_id);
      const result=await db.query(`INSERT INTO business_service_staff(service_id,staff_id,is_available)
        VALUES($1,$2,TRUE) ON CONFLICT(service_id,staff_id) DO UPDATE SET is_available=TRUE
        WHERE business_service_staff.is_available IS DISTINCT FROM TRUE RETURNING *`,[serviceId,staff_id]);
      if(result.rows[0])return {row:result.rows[0],created:true};
      const existing=await db.query('SELECT * FROM business_service_staff WHERE service_id=$1 AND staff_id=$2',[serviceId,staff_id]);
      return {row:existing.rows[0],created:false};
    },'assign_service_staff');
    res.status(outcome.created?201:200).json(outcome.row);
  } catch (error) {
    if (error instanceof AppError) return next(error);
    logger.error('Error assigning staff', { error });
    next(new AppError('Failed to assign staff', 500));
  }
}

// Explicitly disable an assignment, never delete its historical row or
// staff-specific hours. Serialize with appointment writers and dispatch.
async function removeStaffFromService(req,res,next){
  try{
    const {businessId,serviceId,staffId}=req.params;
    if(req.body?.confirmed!==true||!/^\d+$/.test(String(serviceId))||!/^\d+$/.test(String(businessId))||
      !Number.isInteger(Number(serviceId))||Number(serviceId)<1||Number(serviceId)>2147483647||
      !Number.isInteger(Number(businessId))||Number(businessId)<1||Number(businessId)>2147483647||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(staffId||'')){
      throw new AppError('Confirm a valid service staff removal',400,'validation_failed');
    }
    const result=await withTransaction(pool,async db=>{
      await lockBusinessAppointments(db,businessId);
      const {rows:[service]}=await db.query(`SELECT id,name,is_active,allow_online_booking,paused_at,paused_until
        FROM business_services WHERE id=$1 AND business_id=$2 AND deleted_at IS NULL FOR UPDATE`,[serviceId,businessId]);
      if(!service)throw new AppError('Service not found',404,'service_not_found');
      const {rows:[assignment]}=await db.query(`SELECT id,is_available FROM business_service_staff
        WHERE service_id=$1 AND staff_id=$2 FOR UPDATE`,[serviceId,staffId]);
      // An exact already-disabled row is a successful retry; missing or
      // unrelated user IDs never create an assignment.
      if(!assignment)throw new AppError('Service staff assignment not found',404,'service_staff_not_found');
      if(assignment.is_available===false)return {removed:true,id:assignment.id};
      const {rows:[conflicts]}=await db.query(`SELECT
        EXISTS(SELECT 1 FROM business_appointments a WHERE a.business_id=$1 AND a.service_id=$2 AND (a.staff_id=$3 OR EXISTS(SELECT 1 FROM business_appointment_crew c WHERE c.appointment_id=a.id AND c.user_id=$3 AND c.attendance<>'declined'))
          AND a.status IN('pending','confirmed','in_progress')) AS appointment,
        EXISTS(SELECT 1 FROM booking_requests r LEFT JOIN business_appointments a ON a.id=r.business_appointment_id AND a.business_id=r.business_id
          WHERE r.business_id=$1 AND r.helper_id=$3
          AND (r.service_id::text=$2::text OR (LOWER(TRIM(r.service_name))=LOWER(TRIM($4::text))
            AND NOT EXISTS(SELECT 1 FROM business_services selected WHERE selected.business_id=$1 AND selected.id::text=r.service_id::text AND selected.is_active AND selected.deleted_at IS NULL)))
          AND ((r.status IN('pending','counter_proposed') AND (r.expires_at IS NULL OR r.expires_at>NOW()))
            OR (r.status='accepted' AND (a.id IS NULL OR a.status IN('pending','confirmed','in_progress'))))) AS booking,
        EXISTS(SELECT 1 FROM business_service_staff ss JOIN businesses b ON b.id=$1
          JOIN users u ON u.id=ss.staff_id AND u.deleted_at IS NULL AND u.is_active
          WHERE ss.service_id=$2 AND ss.staff_id<>$3 AND ss.is_available
          AND (ss.staff_id=b.user_id OR EXISTS(SELECT 1 FROM business_members m WHERE m.business_id=b.id AND m.member_id=ss.staff_id AND m.status='active'
            AND (m.expires_at IS NULL OR m.expires_at>NOW()) AND (m.access_valid_until IS NULL OR m.access_valid_until>NOW())))) AS other_staff`,
        [businessId,serviceId,staffId,service.name]);
      if(!conflicts)throw new AppError('Could not verify service bookings',503,'service_staff_check_unavailable');
      if(conflicts.appointment||conflicts.booking)throw new AppError('Reassign or resolve this staff member’s current bookings first',409,'service_staff_has_bookings');
      // A temporary pause may expire without an operator action, so the
      // last assignment can only be removed after online booking is disabled.
      if(service.is_active&&service.allow_online_booking&&!conflicts?.other_staff)
        throw new AppError('Assign replacement staff or disable online booking before removing the last staff member',409,'service_staff_last_online');
      const changed=await db.query(`UPDATE business_service_staff SET is_available=FALSE WHERE id=$1 AND service_id=$2 AND staff_id=$3`,[assignment.id,serviceId,staffId]);
      if(changed.rowCount!==1)throw new AppError('Service staff assignment changed; refresh',409,'service_staff_changed');
      return {removed:true,id:assignment.id};
    },'remove_service_staff');
    res.status(200).json(result);
  }catch(error){
    if(error instanceof AppError)return next(error);
    logger.error('Error removing service staff',{error});
    next(new AppError('Failed to remove service staff',500));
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
  removeStaffFromService,
  setServiceAvailability
};
