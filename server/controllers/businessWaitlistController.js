const {userContactRead:contactRead}=require('../security/userContactRead');
const CUSTOMER_CONTACT=[{alias:'u',prefix:'customer',fields:{email:'customer_email'},deleted:'null'}];
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');

const UI_TO_DB_STATUS = {
  waiting: 'waiting',
  notified: 'offered',
  booked: 'accepted',
  removed: 'cancelled',
  offered: 'offered',
  accepted: 'accepted',
  cancelled: 'cancelled',
  expired: 'expired',
};

const DB_TO_UI_STATUS = {
  waiting: 'waiting',
  offered: 'notified',
  accepted: 'booked',
  cancelled: 'removed',
  expired: 'removed',
};

function formatTimeRange(start, end) {
  if (start && end) return `${String(start).slice(0, 5)}–${String(end).slice(0, 5)}`;
  if (start) return String(start).slice(0, 5);
  return null;
}

function mapWaitlistRow(row) {
  return {
    id: row.id,
    business_id: row.business_id,
    service_id: row.service_id,
    customer_id: row.customer_id,
    customer_name: row.customer_name,
    customer_email: row.customer_email,
    service_name: row.service_name,
    status: DB_TO_UI_STATUS[row.status] || row.status,
    position: row.position_in_queue,
    preferred_date: row.preferred_date_start,
    preferred_time_range: formatTimeRange(row.preferred_time_start, row.preferred_time_end),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

exports.listWaitlist = async (req, res, next) => {
  const { businessId } = req.params;
  const { service_id, status } = req.query;
  try {
    let where = 'WHERE bs.business_id = $1';
    const params = [businessId];
    let p = 2;
    if (service_id) { where += ` AND w.service_id = $${p++}`; params.push(service_id); }
    if (status) {
      where += ` AND w.status = $${p++}`;
      params.push(UI_TO_DB_STATUS[status] || status);
    }
    const rows = await pool.query(
      `SELECT w.id, w.service_id, w.customer_id, w.status, w.position_in_queue,
              w.preferred_date_start, w.preferred_date_end, w.preferred_time_start, w.preferred_time_end,
              w.created_at, w.updated_at,
              bs.business_id,
              NULLIF(TRIM(BOTH FROM CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), '') AS customer_name,
              ${contactRead.projectJoined(CUSTOMER_CONTACT)},
              bs.name AS service_name
       FROM appointment_waitlist w
       JOIN business_services bs ON bs.id = w.service_id
       LEFT JOIN users u ON w.customer_id = u.id
                          AND u.is_active = TRUE
                          AND u.deleted_at IS NULL
       ${where}
       ORDER BY w.position_in_queue ASC NULLS LAST, w.created_at ASC`,
      params
    );
    res.json(rows.rows.map(row=>mapWaitlistRow(contactRead.hydrateJoined(row,CUSTOMER_CONTACT))));
  } catch (err) { next(err); }
};

exports.addToWaitlist = async (req, res, next) => {
  const { businessId } = req.params;
  const { service_id, preferred_date, preferred_time_range } = req.body;
  try {
    if (!service_id) return res.status(400).json({ error: 'Service is required', code: 'validation_failed' });

    const service = await pool.query(
      `SELECT bs.id, bs.is_active, bs.allow_online_booking,
              b.is_active AS business_is_active, b.is_listed, b.is_hidden_by_admin,
              b.setup_status, b.business_kind, b.deleted_at AS business_deleted_at,
              owner.deleted_at AS owner_deleted_at, owner.is_active AS owner_is_active,
              owner.email_verified AS owner_email_verified,
              owner.onboarding_completed AS owner_onboarding_completed
         FROM business_services bs
         JOIN businesses b ON b.id = bs.business_id
         JOIN users owner ON owner.id = b.user_id
        WHERE bs.id = $1
          AND bs.business_id = $2
          AND bs.deleted_at IS NULL`,
      [service_id, businessId]
    );
    const serviceRow = service.rows[0];
    if (!serviceRow || serviceRow.business_deleted_at
      || serviceRow.business_is_active !== true
      || serviceRow.is_listed !== true
      || serviceRow.is_hidden_by_admin === true
      || serviceRow.setup_status !== 'active'
      || serviceRow.business_kind !== 'service'
      || serviceRow.owner_deleted_at
      || serviceRow.owner_is_active !== true
      || serviceRow.owner_email_verified !== true
      || serviceRow.owner_onboarding_completed !== true) {
      return res.status(404).json({ error: 'Business not found', code: 'not_found' });
    }
    if (serviceRow.is_active !== true || serviceRow.allow_online_booking === false) {
      return res.status(409).json({ error: 'Service is not accepting waitlist requests', code: 'service_not_bookable' });
    }

    let preferredTimeStart = null;
    let preferredTimeEnd = null;
    if (typeof preferred_time_range === 'string' && preferred_time_range.includes('–')) {
      const [start, end] = preferred_time_range.split('–').map((part) => part.trim());
      preferredTimeStart = start || null;
      preferredTimeEnd = end || null;
    } else if (typeof preferred_time_range === 'string' && preferred_time_range.includes('-')) {
      const [start, end] = preferred_time_range.split('-').map((part) => part.trim());
      preferredTimeStart = start || null;
      preferredTimeEnd = end || null;
    }

    const row = await withTransaction(pool, async (client) => {
      // Serialize queue-position allocation per service. Without a shared
      // lock, concurrent customers can observe the same MAX(position) and
      // enter the waitlist with duplicate positions.
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`business-waitlist:${service_id}`],
      );
      const posRow = await client.query(
        'SELECT COALESCE(MAX(position_in_queue),0)+1 AS next_pos FROM appointment_waitlist WHERE service_id=$1 AND status=\'waiting\'',
        [service_id]
      );
      const insert = await client.query(
        `INSERT INTO appointment_waitlist
           (service_id, customer_id, preferred_date_start, preferred_time_start, preferred_time_end, position_in_queue, status)
         VALUES ($1,$2,$3,$4,$5,$6,'waiting') RETURNING *`,
        [service_id, req.user.id, preferred_date || null, preferredTimeStart, preferredTimeEnd, posRow.rows[0].next_pos]
      );
      return insert.rows[0];
    }, 'business_waitlist_add');
    res.status(201).json(mapWaitlistRow({
      ...row,
      business_id: Number(businessId),
      customer_name: null,
      customer_email: null,
      service_name: null,
    }));
  } catch (err) {
    if (err?.code === '23505' && err?.constraint === 'idx_appointment_waitlist_unique_waiting') {
      return res.status(409).json({ error: 'You are already on this service waitlist', code: 'already_waitlisted' });
    }
    next(err);
  }
};

exports.updateWaitlistEntry = async (req, res, next) => {
  const { businessId, entryId } = req.params;
  const { status } = req.body;
  try {
    const dbStatus = status ? (UI_TO_DB_STATUS[status] || status) : null;
    const row = await pool.query(
      `UPDATE appointment_waitlist w
         SET status = COALESCE($1, w.status), updated_at = NOW()
       FROM business_services bs
       WHERE w.id = $2
         AND w.service_id = bs.id
         AND bs.business_id = $3
       RETURNING w.*`,
      [dbStatus, entryId, businessId]
    );
    if (!row.rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(mapWaitlistRow({ ...row.rows[0], business_id: Number(businessId), customer_name: null, customer_email: null, service_name: null }));
  } catch (err) { next(err); }
};

exports.removeFromWaitlist = async (req, res, next) => {
  const { businessId, entryId } = req.params;
  try {
    const removed = await pool.query(
      `UPDATE appointment_waitlist w
         SET status = 'cancelled', updated_at = NOW()
       FROM business_services bs
       WHERE w.id = $1
         AND w.service_id = bs.id
         AND bs.business_id = $2`,
      [entryId, businessId]
    );
    if (!removed.rowCount) return res.status(404).json({ error: 'Not found' });
    res.json({ success: true });
  } catch (err) { next(err); }
};
