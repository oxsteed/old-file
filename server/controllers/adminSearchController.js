'use strict';
const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');
const { userContactRead: contactRead } = require('../security/userContactRead');
const db = require('../db');
const { hashIP } = require('../utils/encryption');
const logger = require('../utils/logger');
const { hasGlobalGrant } = require('../middleware/adminAuth');

const CONTACTS = Object.freeze({
  users: [{alias:'u',prefix:'user',fields:{email:'email'},deleted:'null'}],
  jobs: [{alias:'u',prefix:'client',fields:{email:'client_email'},deleted:'null'}],
  messages: [{alias:'s',prefix:'sender',fields:{email:'sender_email'},deleted:'null'}],
  disputes: [{alias:'rb',prefix:'raiser',fields:{email:'raised_by_email'},deleted:'null'},{alias:'au',prefix:'against',fields:{email:'against_email'},deleted:'null'}],
  payments: [{alias:'pr',prefix:'payer',fields:{email:'payer_email'},deleted:'null'},{alias:'pe',prefix:'payee',fields:{email:'payee_email'},deleted:'null'}],
  reviews: [{alias:'rr',prefix:'reviewer',fields:{email:'reviewer_email'},deleted:'null'},{alias:'re',prefix:'reviewee',fields:{email:'reviewee_email'},deleted:'null'}],
  bids: [{alias:'h',prefix:'helper',fields:{email:'helper_email'},deleted:'null'}],
  logs: [{alias:'u',prefix:'admin',fields:{email:'admin_email'},deleted:'null'}],
});
const STANDARD_HIDDEN_PLACEHOLDER = '00000000-0000-0000-0000-000000000001';

// ── Valid entity types the search engine covers ───────────────────────────────
const ALL_ENTITY_TYPES = [
  'users', 'jobs', 'messages',
  'disputes', 'payments', 'support_tickets', 'reviews', 'bids',
];
const MAX_PER_TYPE = 10; // per-entity cap per page
const DEFAULT_PAGE = 1;

// Entity types that require an additional grant beyond view_search_logs.
// A search permission must not become alternate access to private messages
// or financial records (T17-F01).
const ENTITY_GRANT_REQUIREMENTS = {
  users: 'manage_users',
  jobs: 'manage_operations',
  messages: 'manage_support',
  payments: 'view_financials',
  disputes: 'manage_disputes',
  support_tickets: 'manage_support',
  reviews: 'moderate_content',
  bids: 'moderate_content',
};

async function hasGrant(userId, isSuper, permission) {
  if (isSuper) return true;
  return hasGlobalGrant(userId, permission);
}

exports.search = async (req, res) => {
  const adminId = req.user.id;
  const rawQuery = (req.query.q || '').trim();

  if (rawQuery.length < 2) {
    return res.status(400).json({ error: 'Query must be at least 2 characters.' });
  }
  if (rawQuery.length > 200) {
    return res.status(400).json({ error: 'Query too long.' });
  }

  // Which entity types to search (defaults to all)
  const explicitlyRequested = !!req.query.types;
  const requestedTypes = req.query.types
    ? req.query.types.split(',').map(t => t.trim()).filter(t => ALL_ENTITY_TYPES.includes(t))
    : [...ALL_ENTITY_TYPES];

  if (requestedTypes.length === 0) {
    return res.status(400).json({ error: `Valid types: ${ALL_ENTITY_TYPES.join(', ')}` });
  }

  // T17-F01: scope entity types by grant. If a restricted type was explicitly
  // requested without the grant, reject; otherwise silently exclude it.
  const isSuper = req.user.role === 'super_admin';
  const allowedTypes = [];
  for (const type of requestedTypes) {
    const required = ENTITY_GRANT_REQUIREMENTS[type];
    if (!required) {
      allowedTypes.push(type);
      continue;
    }
    let granted;
    try { granted = await hasGrant(adminId, isSuper, required); }
    catch (error) {
      logger.warn('Search scope unavailable', { code: error.code });
      return res.status(503).json({ error: 'Search permissions are temporarily unavailable.', code: 'search_scope_unavailable', retryable: true });
    }
    if (granted) {
      allowedTypes.push(type);
    } else if (explicitlyRequested) {
      return res.status(403).json({
        error: `Permission '${required}' required to search ${type}.`,
      });
    }
  }

  // Pagination
  const parsedPage = parseInt(req.query.page, 10);
  const parsedLimit = parseInt(req.query.limit, 10);
  const page   = Number.isSafeInteger(parsedPage) && parsedPage > 0 ? Math.min(parsedPage, 1_000_000) : DEFAULT_PAGE;
  const limit  = Number.isSafeInteger(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 50) : MAX_PER_TYPE;
  const offset = (page - 1) * limit;

  // Escape ILIKE special characters
  const escaped = rawQuery.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
  const ilike   = `%${escaped}%`;

  try {
    const userExact = contactRead.exactSearch(rawQuery, { alias: 'u', param: 4 });
    const emailExact = contactRead.exactSearch(rawQuery, { alias: 'u', param: 4, fields: ['email'] });
    const phoneLookup = contactRead.encrypted && userExact.params.length > emailExact.params.length;
    const userContacts = phoneLookup ? [{ ...CONTACTS.users[0], fields: { email: 'email', phone: 'phone' } }] : CONTACTS.users;
    const contactPredicate = (alias, legacy) => contactRead.encrypted
      ? contactRead.exactSearch(rawQuery, { alias, param: 4, fields: ['email'] }).clauses[0] || 'FALSE'
      : legacy;
    // ── Run all searches in parallel ─────────────────────────────────────────
    const [
      usersRes, jobsRes, messagesRes,
      disputesRes, paymentsRes, supportRes, reviewsRes, bidsRes,
    ] = await Promise.allSettled([

      // ── Users ──────────────────────────────────────────────────────────────
      allowedTypes.includes('users')
        ? db.query(`
            SELECT
              u.id, u.first_name, u.last_name, ${contactRead.encrypted ? contactRead.projectJoined(userContacts) : 'u.email'}, u.role,
              u.is_active, u.is_banned, u.created_at,
              hp.avg_rating, hp.completed_jobs_count,
              COUNT(*) OVER() AS total_count
            FROM users u
            LEFT JOIN helper_profiles hp ON hp.user_id = u.id
            WHERE u.deleted_at IS NULL
              AND u.role NOT IN ('admin', 'super_admin')
              ${contactRead.encrypted ? `AND u.is_internal_contact_domain IS FALSE AND u.id::text <> '${STANDARD_HIDDEN_PLACEHOLDER}'` : ''}
              AND (
                u.first_name ILIKE $1
                OR u.last_name  ILIKE $1
                OR ${contactRead.encrypted ? userExact.clauses.join(' OR ') || 'FALSE' : 'u.email ILIKE $1 OR u.phone ILIKE $1'}
                OR (u.first_name || ' ' || u.last_name) ILIKE $1
                OR u.id::text   ILIKE $1
              )
            ORDER BY u.created_at DESC${contactRead.encrypted ? ', u.id ASC' : ''}
            LIMIT $2 OFFSET $3
          `, [ilike, limit, offset, ...userExact.params])
        : Promise.resolve({ rows: [] }),

      // ── Jobs ───────────────────────────────────────────────────────────────
      allowedTypes.includes('jobs')
        ? db.query(`
            SELECT
              j.id, j.title, j.status, j.category_name,
              j.location_city, j.location_state,
              j.budget_min, j.budget_max, j.created_at,
              u.first_name || ' ' || u.last_name AS client_name,
              ${contactRead.projectJoined(CONTACTS.jobs)},
              COUNT(*) OVER() AS total_count
            FROM jobs j
            JOIN users u ON u.id = j.client_id
            WHERE (
              j.title            ILIKE $1
              OR j.description   ILIKE $1
              OR j.location_city ILIKE $1
              OR j.category_name ILIKE $1
              OR j.id::text      ILIKE $1
              OR (u.first_name || ' ' || u.last_name) ILIKE $1
              OR ${contactPredicate('u', 'u.email ILIKE $1')}
            )
            ORDER BY j.created_at DESC${contactRead.encrypted ? ', j.id ASC' : ''}
            LIMIT $2 OFFSET $3
          `, [ilike, limit, offset, ...emailExact.params])
        : Promise.resolve({ rows: [] }),

      // ── Messages ───────────────────────────────────────────────────────────
      allowedTypes.includes('messages')
        ? (primaryMessageEncryption.READ_PRIMARY_MESSAGES ? Promise.reject(primaryMessageEncryption.searchUnavailable()) : db.query(`
            SELECT
              m.id, m.content, m.created_at, m.conversation_id,
              s.first_name || ' ' || s.last_name AS sender_name,
              ${contactRead.projectJoined(CONTACTS.messages)}, s.id AS sender_id,
              COUNT(*) OVER() AS total_count
            FROM messages m
            JOIN users s ON s.id = m.sender_id
            WHERE m.content ILIKE $1
              -- A support grant is not a blanket read of every private
              -- message. Regular admins remain limited to conversations they
              -- own; only super-admins may search the full admin inbox.
              AND (
                $4
                OR EXISTS (
                  SELECT 1
                    FROM conversations c
                   WHERE c.id = m.conversation_id
                     AND c.job_id IS NULL
                     AND c.customer_id = $5
                )
              )
            ORDER BY m.created_at DESC${contactRead.encrypted ? ', m.id ASC' : ''}
            LIMIT $2 OFFSET $3
          `, [ilike, limit, offset, isSuper, adminId]))
        : Promise.resolve({ rows: [] }),

      // ── Disputes ───────────────────────────────────────────────────────────
      allowedTypes.includes('disputes')
        ? db.query(`
            SELECT
              d.id, d.reason, d.description, d.status,
              d.resolution_type, d.refund_amount, d.created_at,
              j.title AS job_title, j.id AS job_id,
              rb.first_name || ' ' || rb.last_name AS raised_by_name,
              ${contactRead.projectJoined(CONTACTS.disputes)},
              au.first_name || ' ' || au.last_name AS against_name,
              COUNT(*) OVER() AS total_count
            FROM disputes d
            JOIN jobs  j  ON j.id  = d.job_id
            JOIN users rb ON rb.id = d.raised_by
            JOIN users au ON au.id = d.against_user
            WHERE (
              d.description ILIKE $1
              OR d.reason    ILIKE $1
              OR d.resolution ILIKE $1
              OR d.id::text  ILIKE $1
              OR j.title     ILIKE $1
              OR (rb.first_name || ' ' || rb.last_name) ILIKE $1
              OR ${contactPredicate('rb', 'rb.email ILIKE $1')}
              OR (au.first_name || ' ' || au.last_name) ILIKE $1
              OR ${contactPredicate('au', 'au.email ILIKE $1')}
            )
            ORDER BY d.created_at DESC${contactRead.encrypted ? ', d.id ASC' : ''}
            LIMIT $2 OFFSET $3
          `, [ilike, limit, offset, ...emailExact.params])
        : Promise.resolve({ rows: [] }),

      // ── Payments ───────────────────────────────────────────────────────────
      allowedTypes.includes('payments')
        ? db.query(`
            SELECT
              p.id, p.amount, p.platform_fee, p.helper_payout,
              p.status, p.escrow_status, p.currency,
              p.stripe_payment_intent_id, p.stripe_charge_id,
              p.created_at,
              j.title AS job_title, j.id AS job_id,
              pr.first_name || ' ' || pr.last_name AS payer_name,
              ${contactRead.projectJoined(CONTACTS.payments)},
              pe.first_name || ' ' || pe.last_name AS payee_name,
              COUNT(*) OVER() AS total_count
            FROM payments p
            JOIN jobs  j  ON j.id  = p.job_id
            JOIN users pr ON pr.id = p.payer_id
            JOIN users pe ON pe.id = p.payee_id
            WHERE (
              p.stripe_payment_intent_id ILIKE $1
              OR p.stripe_charge_id      ILIKE $1
              OR p.stripe_transfer_id    ILIKE $1
              OR p.id::text              ILIKE $1
              OR j.title                 ILIKE $1
              OR (pr.first_name || ' ' || pr.last_name) ILIKE $1
              OR ${contactPredicate('pr', 'pr.email ILIKE $1')}
              OR (pe.first_name || ' ' || pe.last_name) ILIKE $1
              OR ${contactPredicate('pe', 'pe.email ILIKE $1')}
            )
            ORDER BY p.created_at DESC${contactRead.encrypted ? ', p.id ASC' : ''}
            LIMIT $2 OFFSET $3
          `, [ilike, limit, offset, ...emailExact.params])
        : Promise.resolve({ rows: [] }),

      // ── Support Tickets ────────────────────────────────────────────────────
      allowedTypes.includes('support_tickets')
        ? db.query(`
            SELECT
              st.id, st.case_number AS ticket_number, st.subject, st.category,
              st.priority, st.status, st.guest_name AS name, st.guest_email AS email,
              st.created_at, st.resolved_at,
              u.first_name || ' ' || u.last_name AS user_name,
              u.id AS user_id,
              COUNT(*) OVER() AS total_count
            FROM support_conversations st
            LEFT JOIN users u ON u.id = st.customer_id
            WHERE (
              st.subject    ILIKE $1
              OR st.guest_name ILIKE $1
              OR st.guest_email ILIKE $1
              OR st.category ILIKE $1
              OR st.case_number::text ILIKE $1
              OR st.id::text ILIKE $1
              OR (u.first_name || ' ' || u.last_name) ILIKE $1
            )
            ORDER BY st.created_at DESC
            LIMIT $2 OFFSET $3
          `, [ilike, limit, offset])
        : Promise.resolve({ rows: [] }),

      // ── Reviews ────────────────────────────────────────────────────────────
      allowedTypes.includes('reviews')
        ? db.query(`
            SELECT
              r.id, r.rating, r.comment, r.is_public, r.created_at,
              j.title AS job_title, j.id AS job_id,
              rr.first_name || ' ' || rr.last_name AS reviewer_name,
              ${contactRead.projectJoined(CONTACTS.reviews)},
              re.first_name || ' ' || re.last_name AS reviewee_name,
              COUNT(*) OVER() AS total_count
            FROM reviews r
            JOIN jobs  j  ON j.id  = r.job_id
            JOIN users rr ON rr.id = r.reviewer_id
            JOIN users re ON re.id = r.reviewee_id
            WHERE (
              r.comment  ILIKE $1
              OR r.id::text ILIKE $1
              OR j.title ILIKE $1
              OR (rr.first_name || ' ' || rr.last_name) ILIKE $1
              OR ${contactPredicate('rr', 'rr.email ILIKE $1')}
              OR (re.first_name || ' ' || re.last_name) ILIKE $1
              OR ${contactPredicate('re', 're.email ILIKE $1')}
            )
            ORDER BY r.created_at DESC${contactRead.encrypted ? ', r.id ASC' : ''}
            LIMIT $2 OFFSET $3
          `, [ilike, limit, offset, ...emailExact.params])
        : Promise.resolve({ rows: [] }),

      // ── Bids ───────────────────────────────────────────────────────────────
      allowedTypes.includes('bids')
        ? db.query(`
            SELECT
              b.id, b.amount, b.status, b.message, b.eta_hours,
              b.created_at,
              j.title AS job_title, j.id AS job_id,
              h.first_name || ' ' || h.last_name AS helper_name,
              ${contactRead.projectJoined(CONTACTS.bids)}, h.id AS helper_id,
              COUNT(*) OVER() AS total_count
            FROM bids b
            JOIN jobs  j ON j.id = b.job_id
            JOIN users h ON h.id = b.helper_id
            WHERE (
              b.message   ILIKE $1
              OR b.id::text ILIKE $1
              OR j.title  ILIKE $1
              OR (h.first_name || ' ' || h.last_name) ILIKE $1
              OR ${contactPredicate('h', 'h.email ILIKE $1')}
            )
            ORDER BY b.created_at DESC${contactRead.encrypted ? ', b.id ASC' : ''}
            LIMIT $2 OFFSET $3
          `, [ilike, limit, offset, ...emailExact.params])
        : Promise.resolve({ rows: [] }),
    ]);

    // ── Extract rows + totals ─────────────────────────────────────────────────
    function extract(settled, specs) {
      if (settled.status !== 'fulfilled') return { rows: [], total: 0, available: false };
      const rows = settled.value.rows;
      const total = rows.length > 0 ? parseInt(rows[0].total_count || 0) : 0;
      // Strip the window function column before sending to client
      try {
        return { rows: rows.map(({ total_count, ...r }) => specs ? contactRead.hydrateJoined(r, specs) : r), total, available: true };
      } catch (err) {
        logger.warn('Search contact read unavailable', { code: err.code });
        return { rows: [], total: 0, available: false };
      }
    }

    const users         = extract(usersRes, userContacts);
    // Phone is authenticated for an exact-phone match but was never part of the search DTO.
    if (phoneLookup) users.rows.forEach(row => { delete row.phone; });
    const jobs          = extract(jobsRes, CONTACTS.jobs);
    const messages      = extract(messagesRes, CONTACTS.messages);
    const disputes      = extract(disputesRes, CONTACTS.disputes);
    const payments      = extract(paymentsRes, CONTACTS.payments);
    const support       = extract(supportRes);
    const reviews       = extract(reviewsRes, CONTACTS.reviews);
    const bids          = extract(bidsRes, CONTACTS.bids);

    const totalCount =
      users.rows.length + jobs.rows.length + messages.rows.length +
      disputes.rows.length + payments.rows.length + support.rows.length +
      reviews.rows.length + bids.rows.length;

    // ── Totals per type (for pagination indicators) ───────────────────────────
    const totals = {
      users:          users.total,
      jobs:           jobs.total,
      messages:       messages.total,
      disputes:       disputes.total,
      payments:       payments.total,
      support_tickets: support.total,
      reviews:        reviews.total,
      bids:           bids.total,
    };
    const sourceStatus = {
      users: users.available ? 'ok' : 'unavailable',
      jobs: jobs.available ? 'ok' : 'unavailable',
      messages: messages.available ? 'ok' : 'unavailable',
      disputes: disputes.available ? 'ok' : 'unavailable',
      payments: payments.available ? 'ok' : 'unavailable',
      support_tickets: support.available ? 'ok' : 'unavailable',
      reviews: reviews.available ? 'ok' : 'unavailable',
      bids: bids.available ? 'ok' : 'unavailable',
    };

    // ── Log the search (non-blocking) ─────────────────────────────────────────
    const rawIpAddress = req.ip || req.headers['x-forwarded-for'] || 'unknown';
    const ipAddress = hashIP(rawIpAddress);
    db.query(
      `INSERT INTO admin_search_log (admin_id, query, entity_types, result_count, ip_address)
       VALUES ($1, $2, $3, $4, $5)`,
      [adminId, contactRead.encrypted && userExact.params.length ? '[contact query]' : rawQuery, requestedTypes, totalCount, ipAddress]
    ).catch(err => logger.error('adminSearchLog insert error:', { err: err }));

    res.json({
      query:        rawQuery,
      entity_types: requestedTypes,
      total:        totalCount,
      totals,
      source_status: sourceStatus,
      ...(contactRead.encrypted ? { contact_search: { mode: 'exact_email_phone', partial: ['name', 'id'] } } : {}),
      page,
      limit,
      results: {
        users:           users.rows,
        jobs:            jobs.rows,
        messages:        messages.rows,
        disputes:        disputes.rows,
        payments:        payments.rows,
        support_tickets: support.rows,
        reviews:         reviews.rows,
        bids:            bids.rows,
      },
    });
  } catch (err) {
    logger.error('adminSearch error:', { err: err });
    res.status(500).json({ error: 'Search failed.' });
  }
};

// ── Search log viewer (super-admin only) ─────────────────────────────────────

exports.getSearchLogs = async (req, res) => {
  try {
    const { admin_id, q, limit = 50, offset = 0 } = req.query;

    const conditions = [];
    const params = [];

    if (admin_id) {
      params.push(admin_id);
      conditions.push(`sl.admin_id = $${params.length}`);
    }
    if (q) {
      const escapedQ = q.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
      params.push(`%${escapedQ}%`);
      conditions.push(`sl.query ILIKE $${params.length}`);
    }

    const where      = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const pageLimit  = Math.min(parseInt(limit)  || 50,  200);
    const pageOffset = Math.max(parseInt(offset) || 0,   0);

    params.push(pageLimit, pageOffset);

    const { rows } = await db.query(`
      SELECT
        sl.id, sl.query, sl.entity_types, sl.result_count,
        sl.ip_address, sl.created_at,
        u.first_name || ' ' || u.last_name AS admin_name,
        ${contactRead.projectJoined(CONTACTS.logs)},
        u.role  AS admin_role
      FROM admin_search_log sl
      JOIN users u ON u.id = sl.admin_id
      ${where}
      ORDER BY sl.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `, params);

    const countParams = params.slice(0, -2);
    const { rows: countRows } = await db.query(
      `SELECT COUNT(*) AS total FROM admin_search_log sl ${where}`,
      countParams
    );

    res.json({
      logs:   rows.map(row => contactRead.hydrateJoined(row, CONTACTS.logs)),
      total:  parseInt(countRows[0].total),
      limit:  pageLimit,
      offset: pageOffset,
    });
  } catch (err) {
    logger.error('getSearchLogs error:', { err: err });
    res.status(500).json({ error: 'Failed to fetch search logs.' });
  }
};

// ── Search log stats ──────────────────────────────────────────────────────────

exports.getSearchStats = async (req, res) => {
  try {
    const { rows } = await db.query(`
      SELECT
        COUNT(*) AS total_searches,
        COUNT(DISTINCT admin_id) AS unique_admins,
        ROUND(AVG(result_count), 1) AS avg_results,
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours') AS searches_24h,
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')   AS searches_7d
      FROM admin_search_log
    `);

    const { rows: topQueries } = await db.query(`
      SELECT
        query,
        COUNT(*) AS search_count,
        MAX(created_at) AS last_searched_at
      FROM admin_search_log
      WHERE created_at >= NOW() - INTERVAL '30 days'
      GROUP BY query
      ORDER BY search_count DESC
      LIMIT 10
    `);

    const { rows: topAdmins } = await db.query(`
      SELECT
        u.first_name || ' ' || u.last_name AS admin_name,
        u.email AS admin_email,
        COUNT(*) AS search_count,
        MAX(sl.created_at) AS last_search_at
      FROM admin_search_log sl
      JOIN users u ON u.id = sl.admin_id
      WHERE sl.created_at >= NOW() - INTERVAL '30 days'
      GROUP BY sl.admin_id, u.first_name, u.last_name, u.email
      ORDER BY search_count DESC
      LIMIT 10
    `);

    res.json({ summary: rows[0], top_queries: topQueries, top_admins: topAdmins });
  } catch (err) {
    logger.error('getSearchStats error:', { err: err });
    res.status(500).json({ error: 'Failed to fetch search stats.' });
  }
};
