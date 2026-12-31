const pool = require('../db');
const AppError = require('../utils/appError');
const { usesExternalRuntimeSchema } = require('../utils/externalSchemaMode');

async function hasBusinessReviewsTable() {
  const { rows } = await pool.query(
    `SELECT 1 FROM information_schema.tables WHERE table_name='business_reviews' LIMIT 1`
  );
  return rows.length > 0;
}

async function ensureReviewReplyColumns() {
  if (usesExternalRuntimeSchema()) {
    // In external-schema mode the runtime cannot repair schema drift. Check
    // canonical physical types; a missing/mismatched column is a deployment
    // fault, not absence of reviews. Never dispatch owner-only ALTER TABLE.
    const { rows } = await pool.query(`
      SELECT EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname='business_reviews' AND c.relkind='r'
          AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a
            WHERE a.attrelid=c.oid AND a.attname='response' AND NOT a.attisdropped
              AND a.atttypid='pg_catalog.text'::regtype AND NOT a.attnotnull)
          AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a
            WHERE a.attrelid=c.oid AND a.attname='owner_reply_at' AND NOT a.attisdropped
              AND a.atttypid='pg_catalog.timestamptz'::regtype AND NOT a.attnotnull)
      ) AS ready
    `);
    if (rows[0]?.ready !== true) {
      throw new AppError('Business review schema is not ready', 503, 'business_review_schema_not_ready');
    }
    return true;
  }
  if (!await hasBusinessReviewsTable()) return false;

  // Owner replies live in the canonical `response` column (migration 078,
  // read by the public review endpoints). owner_reply_at keeps the reply
  // timestamp. The legacy `owner_reply` column (migration 239) is no longer
  // written; migration 821 backfilled it into `response`.
  await pool.query(`
    ALTER TABLE business_reviews
      ADD COLUMN IF NOT EXISTS owner_reply_at TIMESTAMPTZ
  `);
  return true;
}

exports.listReviews = async (req, res, next) => {
  const { businessId } = req.params;
  const { limit = 20, offset = 0, replied } = req.query;
  try {
    if (!await ensureReviewReplyColumns()) {
      return res.json({ reviews: [], total: 0, avg_rating: 0 });
    }

    let where = 'WHERE r.business_id = $1';
    const params = [businessId];
    if (replied === 'true')  where += " AND NULLIF(BTRIM(r.response), '') IS NOT NULL";
    if (replied === 'false') where += " AND NULLIF(BTRIM(r.response), '') IS NULL";
    const rows = await pool.query(
      `SELECT r.*,
              COALESCE(u.display_name_preference, u.first_name || ' ' || u.last_name, 'Anonymous') AS reviewer_name,
              u.profile_photo_url AS reviewer_avatar,
              l.assigned_to_id,
              TRIM(CONCAT(a.first_name,' ',a.last_name)) AS assigned_to_name
       FROM public.business_reviews r
       LEFT JOIN users u ON r.customer_id = u.id
       LEFT JOIN business_leads l ON l.id = r.lead_id
       LEFT JOIN users a ON a.id = l.assigned_to_id
       ${where} ORDER BY r.created_at DESC LIMIT $${params.length+1} OFFSET $${params.length+2}`,
      [...params, parseInt(limit), parseInt(offset)]
    );
    const total = await pool.query(`SELECT COUNT(*), AVG(r.rating)::numeric(3,2) AS avg_rating FROM public.business_reviews r ${where}`, params);
    res.json({ reviews: rows.rows, total: parseInt(total.rows[0].count), avg_rating: parseFloat(total.rows[0].avg_rating) || 0 });
  } catch (err) { next(err); }
};

exports.replyToReview = async (req, res, next) => {
  const { businessId, reviewId } = req.params;
  const { reply } = req.body;
  if (!reply || !reply.trim()) return res.status(400).json({ error: 'Reply text is required' });
  try {
    if (!await ensureReviewReplyColumns()) {
      return res.status(404).json({ error: 'Review not found' });
    }

    const row = await pool.query(
      `UPDATE public.business_reviews SET response=$1, owner_reply_at=NOW()
       WHERE id=$2 AND business_id=$3 RETURNING *`,
      [reply.trim(), reviewId, businessId]
    );
    if (!row.rows.length) return res.status(404).json({ error: 'Review not found' });
    res.json({ review: row.rows[0] });
  } catch (err) { next(err); }
};

exports.deleteReply = async (req, res, next) => {
  const { businessId, reviewId } = req.params;
  try {
    if (!await ensureReviewReplyColumns()) {
      return res.status(404).json({ error: 'Review not found' });
    }

    const row = await pool.query(
      'UPDATE public.business_reviews SET response=NULL, owner_reply_at=NULL WHERE id=$1 AND business_id=$2 RETURNING *',
      [reviewId, businessId]
    );
    if (!row.rows.length) return res.status(404).json({ error: 'Review not found' });
    res.json({ success: true, review: row.rows[0] });
  } catch (err) { next(err); }
};

exports.sendReviewRequest = async (req, res, next) => {
  const { businessId } = req.params;
  const { customer_id, appointment_id, channel = 'email' } = req.body;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(customer_id || '') || !uuid.test(appointment_id || '') || !['email','sms','in_app'].includes(channel)) {
    return res.status(400).json({ error: 'Valid customer, appointment and channel required' });
  }
  try {
    const row = await pool.query(
      `INSERT INTO business_review_requests (business_id, customer_id, appointment_id, channel, status)
       SELECT business_id,customer_id,id,$4,'pending' FROM business_appointments
       WHERE business_id=$1 AND customer_id=$2 AND id=$3 AND status='completed'
       ON CONFLICT (business_id,customer_id,appointment_id) WHERE customer_id IS NOT NULL AND appointment_id IS NOT NULL DO NOTHING RETURNING *`,
      [businessId, customer_id, appointment_id, channel]
    );
    if (row.rows[0]) return res.status(201).json(row.rows[0]);
    const existing=await pool.query('SELECT * FROM business_review_requests WHERE business_id=$1 AND customer_id=$2 AND appointment_id=$3',[businessId,customer_id,appointment_id]);
    if(!existing.rows[0])return res.status(404).json({error:'Completed appointment not found for this customer'});
    if(existing.rows[0].channel!==channel)return res.status(409).json({error:'Existing invitation uses a different channel'});
    res.json({...existing.rows[0],replayed:true});
  } catch (err) { next(err); }
};

exports.listReviewRequests = async (req, res, next) => {
  const { businessId } = req.params;
  try {
    const rows = await pool.query(
      `SELECT rr.id,rr.business_id,rr.customer_id,rr.appointment_id,rr.channel,rr.status,rr.sent_at,rr.created_at,
              COALESCE(rr.client_name, CONCAT_WS(' ', u.first_name,u.last_name)) AS customer_name
       FROM business_review_requests rr LEFT JOIN users u ON rr.customer_id=u.id
       WHERE rr.business_id=$1 ORDER BY rr.created_at DESC,rr.id DESC LIMIT 100`,
      [businessId]
    );
    res.json(rows.rows);
  } catch (err) { next(err); }
};
