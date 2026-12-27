'use strict';
const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');
const {userContactRead: contactRead}=require('../security/userContactRead');
const PARTICIPANTS=[{alias:'cu',prefix:'customer',fields:{email:'customer_email'},deleted:'null'},{alias:'hu',prefix:'helper',fields:{email:'helper_email'},deleted:'null'}];
const SENDER=[{alias:'u',prefix:'sender',fields:{email:'sender_email'},deleted:'null'}];
const guestMessageEncryption = require('../security/guestProfileMessageEncryption');
const inboundEncryption=require('../security/guestInboundBodyEncryption');

const db = require('../db');
const logger = require('../utils/logger');
const { logAdminAction } = require('../services/auditService');
const { hasGlobalGrant } = require('../middleware/adminAuth');
const { latestFreshAuthEvent } = require('../middleware/requireFreshAuth');
const { normalizeBreakGlassReason } = require('../services/chatThreadAccess');
const { toPublicQuoteCard } = require('../services/chatQuotes');
const { toPublicPopCard } = require('../services/chatProofOfPayment');
const { toPublicAgreementCard } = require('../services/chatAgreements');
const { toPublicPaymentRequestCard } = require('../services/chatOxsteedCreditPayment');
const { maskEmail } = require('../utils/directQuote');
// Dec 1 audit batch (B2, D-1133): the list search uses the shared LIKE
// escaper (was a local copy in A15).
const { escapeLikePattern } = require('../utils/likeEscape');

// Dec 1 audit batch (B11, D-1141): thread / guest-inquiry message history
// paginates. Limit defaults to 50 and caps at 100 (the A15 list cap); a
// missing page serves the LAST page, so the admin client — which renders
// the returned array and scrolls to the end — keeps showing the most
// recent messages with no client change.
const THREAD_MESSAGE_LIMIT_DEFAULT = 50;
const THREAD_MESSAGE_LIMIT_MAX = 100;

function parseMessagePage(req) {
  const limit = Math.min(
    Math.max(parseInt(req.query?.limit, 10) || THREAD_MESSAGE_LIMIT_DEFAULT, 1),
    THREAD_MESSAGE_LIMIT_MAX,
  );
  const requestedPage = parseInt(req.query?.page, 10);
  return { limit, requestedPage: Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 0 };
}

async function pagedMessages({ countSql, pageSql, params, limit, requestedPage }) {
  const { rows: countRows } = await db.query(countSql, params);
  const total = parseInt(countRows[0]?.count, 10) || 0;
  const lastPage = Math.max(1, Math.ceil(total / limit));
  const page = requestedPage ? Math.min(requestedPage, lastPage) : lastPage;
  const offset = (page - 1) * limit;
  const { rows } = await db.query(pageSql, [...params, limit, offset]);
  return { messages: rows, total, page, limit };
}

// Dec 1 audit batch (A15, D-1131): explicit guest-inquiry column list.
// The two token hashes are deliberately excluded — a break-glass read
// must never return credential material.
const GUEST_INQUIRY_COLUMNS = [
  'id', 'helper_id', 'business_id', 'guest_name', 'guest_email', 'message',
  'created_at', 'session_status', 'helper_invitation_sent_at',
  'helper_response_deadline', 'ai_fallback_triggered_at',
  'helper_claimed_from_ai_at', 'last_guest_message_at',
  'last_helper_message_at', 'last_activity_at', 'guest_abandoned_at',
  'guest_consent_monitoring', 'consent_requested_at', 'consent_accepted_at',
  'ai_messages_count', 'helper_messages_count', 'guest_messages_count',
  'total_resolution_time_seconds', 'ai_summary', 'suggested_next_step',
  'guest_id', 'claimed_user_id', 'claimed_conversation_id', 'claimed_at',
  'guest_token_expires_at', 'guest_verified_at', 'verification_status',
  'client_request_id', 'guest_history_access_code_expires_at',
  'guest_history_access_code_used_at', 'verification_last_sent_at',
  'verification_send_count',
].join(', ');

async function writeBreakGlassLog({ adminId, conversationId, guestSessionId, reason, req }) {
  await db.query(
    `INSERT INTO admin_conversation_access_log
       (admin_id, conversation_id, guest_session_id, reason, ip_address, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      adminId,
      conversationId || null,
      guestSessionId || null,
      reason,
      req?.ip || null,
      req?.headers?.['user-agent'] || null,
    ],
  );
  try {
    await logAdminAction({
      adminId,
      action: 'conversation_break_glass',
      targetType: conversationId ? 'conversation' : 'guest_session',
      targetId: conversationId || guestSessionId,
      description: reason,
      req,
    });
  } catch (e) {
    /* audit best-effort */
  }
}

async function loadLinkedArtifacts(conversationId) {
  const [quotesBiz, quotesHelper, pops, agreements, bookings, paymentRequests] = await Promise.all([
    db
      .query(
        `SELECT * FROM business_quotes WHERE conversation_id = $1 ORDER BY created_at DESC NULLS LAST LIMIT 50`,
        [conversationId],
      )
      .catch(() => ({ rows: [] })),
    db
      .query(
        `SELECT * FROM helper_quotes WHERE conversation_id = $1 ORDER BY created_at DESC NULLS LAST LIMIT 50`,
        [conversationId],
      )
      .catch(() => ({ rows: [] })),
    db
      .query(
        `SELECT * FROM chat_proof_of_payments WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [conversationId],
      )
      .catch(() => ({ rows: [] })),
    db
      .query(
        `SELECT * FROM chat_agreements WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [conversationId],
      )
      .catch(() => ({ rows: [] })),
    db
      .query(
        `SELECT id, status, requested_date, requested_start_time, service_name, created_at, quote_id
           FROM booking_requests
          WHERE conversation_id = $1
          ORDER BY created_at DESC NULLS LAST
          LIMIT 50`,
        [conversationId],
      )
      .catch(() => ({ rows: [] })),
    db
      .query(
        `SELECT * FROM chat_payment_requests WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [conversationId],
      )
      .catch(() => ({ rows: [] })),
  ]);

  return {
    quotes: [
      ...quotesBiz.rows.map((r) => toPublicQuoteCard('business', r)),
      ...quotesHelper.rows.map((r) => toPublicQuoteCard('helper', r)),
    ].filter(Boolean),
    proof_of_payments: pops.rows.map((r) => toPublicPopCard(r)),
    // Dec 1 audit batch (B11, D-1141): linked agreement cards in the
    // admin thread view carry no body text. The chat surfaces keep the
    // default (includeBody true) because the customer/helper reads the
    // agreement text there; the admin view links to the agreement itself.
    agreements: agreements.rows.map((r) => toPublicAgreementCard(r, { includeBody: false })),
    payment_requests: paymentRequests.rows.map((r) => toPublicPaymentRequestCard(r)),
    bookings: bookings.rows,
  };
}

exports.listConversations = async (req, res) => {
  try {
    // Dec 1 audit batch (A15, D-1131): limit is capped (B11's cap lands
    // here too) and page/limit are validated so a bogus value cannot
    // produce a LIMIT NaN 500 or an unbounded dump.
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 100);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const { search = '', status = '' } = req.query;
    const offset = (page - 1) * limit;
    const params = [];
    let p = 1;
    const conds = [];

    let exactContact = false;
    if (search && contactRead.encrypted) {
      const name = `$${p++}`;
      params.push(`%${escapeLikePattern(search)}%`);
      const exact = contactRead.exactSearch(search,{alias:'cu',param:p,fields:['email']});
      const helper = contactRead.exactSearch(search,{alias:'hu',param:p,fields:['email']});
      exactContact=exact.params.length>0;
      const clauses=[`cu.first_name || ' ' || cu.last_name ILIKE ${name} ESCAPE '\\'`,`hu.first_name || ' ' || hu.last_name ILIKE ${name} ESCAPE '\\'`,`cu.id::text ILIKE ${name} ESCAPE '\\'`,`hu.id::text ILIKE ${name} ESCAPE '\\'`,...exact.clauses,...helper.clauses];
      params.push(...exact.params);p+=exact.params.length;
      conds.push(`(${clauses.join(' OR ')})`);
    } else if (search) {
      conds.push(
        `(cu.email ILIKE $${p} ESCAPE '\\' OR hu.email ILIKE $${p} ESCAPE '\\' OR cu.first_name || ' ' || cu.last_name ILIKE $${p} ESCAPE '\\' OR hu.first_name || ' ' || hu.last_name ILIKE $${p} ESCAPE '\\')`,
      );
      params.push(`%${escapeLikePattern(search)}%`);
      p++;
    }
    if (status) {
      conds.push(`c.status = $${p++}`);
      params.push(status);
    }
    const wc = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

    const { rows } = await db.query(
      `
      SELECT c.id, c.status, c.last_message_at, c.created_at, c.job_id, c.business_id,
             j.title AS job_title,
             cu.id AS customer_id,
             cu.first_name || ' ' || cu.last_name AS customer_name,
             ${contactRead.encrypted ? contactRead.projectJoined(PARTICIPANTS) : 'cu.email AS customer_email, hu.email AS helper_email'},
             hu.id AS helper_id,
             hu.first_name || ' ' || hu.last_name AS helper_name,
             (SELECT COUNT(*)::int FROM messages m WHERE m.conversation_id = c.id) AS message_count
        FROM conversations c
        JOIN users cu ON c.customer_id = cu.id
        JOIN users hu ON c.helper_id = hu.id
        LEFT JOIN jobs j ON c.job_id = j.id
        ${wc}
       ORDER BY c.last_message_at DESC NULLS LAST${contactRead.encrypted ? ' , c.id ASC' : ''}
       LIMIT $${p} OFFSET $${p + 1}
    `,
      [...params, limit, offset],
    );

    const { rows: countRows } = await db.query(
      `SELECT COUNT(*) FROM conversations c JOIN users cu ON c.customer_id = cu.id JOIN users hu ON c.helper_id = hu.id ${wc}`,
      params,
    );

    try {
      await logAdminAction({
        adminId: req.user.id,
        action: 'conversations_list_viewed',
        targetType: 'conversations',
        targetId: null,
        description: search ? `search: ${exactContact ? '[contact query]' : search}` : null,
        req,
      });
    } catch (e) {
      /* ignore */
    }

    // Dec 1 audit batch (A15, D-1131): the list masks emails. Full
    // addresses are revealed only by a break-glass thread open
    // (getThread), which requires a reason and is audited.
    const masked = rows.map(raw=>contactRead.hydrateJoined(raw,PARTICIPANTS)).map((r) => ({
      ...r,
      customer_email: maskEmail(r.customer_email),
      helper_email: maskEmail(r.helper_email),
    }));

    res.json({ conversations: masked, total: parseInt(countRows[0].count, 10), ...(contactRead.encrypted?{contact_search:{mode:'exact_email',partial:['name','id']}}:{}) });
  } catch (err) {
    logger.error('listConversations error', { err });
    res.status(500).json({ error: 'Failed to fetch conversations.' });
  }
};

/**
 * Break-glass open: requires reason in the request body (or the
 * x-break-glass-reason header). The query string is deliberately NOT
 * accepted: URLs land in proxy/access logs, and the reason is sensitive
 * (ADM-124).
 */
exports.getThread = async (req, res) => {
  try {
    const { id } = req.params;
    const reasonRaw = req.body?.reason || req.headers['x-break-glass-reason'];
    const normalized = normalizeBreakGlassReason(reasonRaw);
    if (!normalized.ok) {
      return res.status(400).json({ error: normalized.error, code: 'break_glass_reason_required' });
    }

    const { rows: convRows } = await db.query(
      `
      SELECT c.id, c.status, c.job_id, c.business_id, c.last_message_at, c.created_at,
             c.customer_id, c.helper_id,
             j.title AS job_title,
             cu.first_name || ' ' || cu.last_name AS customer_name,
             hu.first_name || ' ' || hu.last_name AS helper_name, ${contactRead.projectJoined(PARTICIPANTS)}
        FROM conversations c
        JOIN users cu ON c.customer_id = cu.id
        JOIN users hu ON c.helper_id = hu.id
        LEFT JOIN jobs j ON c.job_id = j.id
       WHERE c.id = $1
    `,
      [id],
    );
    if (!convRows.length) return res.status(404).json({ error: 'Conversation not found.' });

    await writeBreakGlassLog({
      adminId: req.user.id,
      conversationId: id,
      reason: normalized.reason,
      req,
    });

    const { limit, requestedPage } = parseMessagePage(req);
    const { messages, total, page } = await pagedMessages({
      countSql: 'SELECT COUNT(*) AS count FROM messages WHERE conversation_id = $1',
      pageSql: `
      SELECT m.id, ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? primaryMessageEncryption.bodyProjection('m') : 'm.content'}, m.message_type, m.is_read, m.created_at, m.attachments,
             u.id AS sender_id,
             u.first_name || ' ' || u.last_name AS sender_name,
             ${contactRead.projectJoined(SENDER)}
        FROM messages m
        JOIN users u ON m.sender_id = u.id
       WHERE m.conversation_id = $1
       ORDER BY m.created_at ASC
       LIMIT $2 OFFSET $3
    `,
      params: [id],
      limit,
      requestedPage,
    });

    const linked = await loadLinkedArtifacts(id);

    res.json({
      conversation: contactRead.hydrateJoined(convRows[0],PARTICIPANTS),
      messages: primaryMessageEncryption.presentRows(messages,id).map(row=>contactRead.hydrateJoined(row,SENDER)),
      messages_total: total,
      messages_page: page,
      messages_limit: limit,
      ...linked,
      break_glass: {
        reason: normalized.reason,
        accessed_at: new Date().toISOString(),
        admin_id: req.user.id,
      },
    });
  } catch (err) {
    logger.error('getThread error', { err });
    res.status(500).json({ error: 'Failed to fetch thread.' });
  }
};

/** Explicit POST break-glass (same payload as GET with reason). */
exports.breakGlass = async (req, res) => {
  // Audit fix: reason comes from the body only, not the query string.
  // Query params end up in logs and URLs; the reason is sensitive.
  // getThread reads the reason from the body, so no query-string
  // copy is needed (ADM-124).
  const reason = req.body?.reason;
  if (!reason || !String(reason).trim()) {
    return res.status(400).json({ error: 'A reason is required for break-glass access.' });
  }
  return exports.getThread(req, res);
};

exports.setConversationStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, reason } = req.body;
    const allowed = ['active', 'blocked', 'archived'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${allowed.join(', ')}` });
    }
    const { rows } = await db.query('SELECT id, status FROM conversations WHERE id = $1', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Conversation not found.' });

    // Dec 1 audit batch (A8, D-1123): blocking or unblocking a thread is
    // a break-glass-grade action, like opening the thread. It requires
    // the investigate_conversations grant, a mandatory reason, and fresh
    // step-up (purpose conversation_block, single-use). The grant check
    // follows platform semantics: super-admins pass unconditionally, so
    // on this super-admin-only route the binding controls are the reason
    // and the step-up; the grant binds if the route is ever widened to
    // non-super-admins.
    const touchesBlock = status === 'blocked' || rows[0].status === 'blocked';
    if (touchesBlock) {
      if (!req.isSuper && !(await hasGlobalGrant(req.user.id, 'investigate_conversations'))) {
        return res.status(403).json({ error: 'Permission \'investigate_conversations\' required.' });
      }
      if (!reason || !String(reason).trim()) {
        return res.status(400).json({ error: 'A reason is required when blocking or unblocking a conversation.' });
      }
      if (!(await latestFreshAuthEvent(req.user.id, 'conversation_block'))) {
        return res.status(401).json({ error: 'A current authenticator code is required.', code: 'fresh_auth_required' });
      }
    }

    await db.query('UPDATE conversations SET status = $1 WHERE id = $2', [status, id]);
    try {
      await logAdminAction({
        adminId: req.user.id,
        action: `conversation_${status}`,
        targetType: 'conversation',
        targetId: id,
        before: { status: rows[0].status },
        after: { status },
        description: reason || null,
        req,
      });
    } catch (e) {
      /* ignore */
    }
    res.json({ message: `Conversation ${status}.` });
  } catch (err) {
    logger.error('setConversationStatus error', { err });
    res.status(500).json({ error: 'Failed to update conversation.' });
  }
};

/**
 * GET /api/admin/super/guest-inquiries/:id
 * Dec 1 audit batch (A15, D-1131): the reason comes from the body or the
 * x-break-glass-reason header only. The query string is deliberately NOT
 * accepted: URLs land in proxy/access logs, and the reason is sensitive
 * (same rule as getThread / breakGlass, ADM-124).
 */
exports.getGuestInquiry = async (req, res) => {
  try {
    const { id } = req.params;
    const normalized = normalizeBreakGlassReason(
      req.body?.reason || req.headers['x-break-glass-reason'],
    );
    if (!normalized.ok) {
      return res.status(400).json({ error: normalized.error, code: 'break_glass_reason_required' });
    }

    const strict = guestMessageEncryption.READ_GUEST_PROFILE_MESSAGES;
    const inboundStrict=inboundEncryption.READ_GUEST_INBOUND_BODY;
    const inboundColumns = inboundStrict ? GUEST_INQUIRY_COLUMNS.replace('guest_email, message,', 'guest_email, '+inboundEncryption.projection('',true)+',') : strict ? GUEST_INQUIRY_COLUMNS.replace('guest_email, message,',
      "guest_email, CASE WHEN message='' THEN ''::text ELSE NULL::text END AS message, (NULLIF(message,'') IS NOT NULL) AS has_legacy_body,") : GUEST_INQUIRY_COLUMNS;
    const { rows } = await db
      .query(`SELECT ${inboundColumns} FROM guest_profile_chat_inbound WHERE id = $1`, [id])
      .catch(() => ({ rows: [] }));
    if (!rows.length) return res.status(404).json({ error: 'Guest inquiry not found.' });
    if (strict && !inboundStrict && rows[0].has_legacy_body) throw guestMessageEncryption.fail('guest_legacy_inbound_body_unavailable');
    if (strict) delete rows[0].has_legacy_body;

    await writeBreakGlassLog({
      adminId: req.user.id,
      guestSessionId: id,
      reason: normalized.reason,
      req,
    });

    if(inboundStrict)rows[0]=inboundEncryption.present(rows[0],id,true);

    const { limit, requestedPage } = parseMessagePage(req);
    // The guest message table may not exist on older schemas; an empty
    // history is returned instead of failing the inquiry read.
    const fields = ['id','sender_type','sender_name','message AS content','created_at'];
    let paged = { messages: [], total: 0, page: 1 };
    try {
      paged = await pagedMessages({
        countSql: 'SELECT COUNT(*) AS count FROM guest_profile_chat_messages WHERE session_id = $1',
        pageSql: `
        SELECT ${guestMessageEncryption.projection(fields,strict)}
           FROM guest_profile_chat_messages
          WHERE session_id = $1
          ORDER BY created_at ASC
          LIMIT $2 OFFSET $3`,
        params: [id],
        limit,
        requestedPage,
      });
    } catch(error) { if (strict) throw error; /* legacy missing table: empty history */ }
    const { total, page } = paged;
    const messages = guestMessageEncryption.presentRows(paged.messages,fields,id,strict);

    const [pops, agreements, quotesH, quotesB, paymentRequests] = await Promise.all([
      db
        .query(`SELECT * FROM chat_proof_of_payments WHERE guest_session_id = $1 ORDER BY created_at DESC LIMIT 50`, [
          id,
        ])
        .catch(() => ({ rows: [] })),
      db
        .query(`SELECT * FROM chat_agreements WHERE guest_session_id = $1 ORDER BY created_at DESC LIMIT 50`, [id])
        .catch(() => ({ rows: [] })),
      db
        .query(`SELECT * FROM helper_quotes WHERE guest_session_id = $1 ORDER BY created_at DESC LIMIT 50`, [id])
        .catch(() => ({ rows: [] })),
      db
        .query(`SELECT * FROM business_quotes WHERE guest_session_id = $1 ORDER BY created_at DESC LIMIT 50`, [id])
        .catch(() => ({ rows: [] })),
      db
        .query(`SELECT * FROM chat_payment_requests WHERE guest_session_id = $1 ORDER BY created_at DESC LIMIT 50`, [id])
        .catch(() => ({ rows: [] })),
    ]);

    res.json({
      guest_inquiry: rows[0],
      messages,
      messages_total: total,
      messages_page: page,
      messages_limit: limit,
      proof_of_payments: pops.rows.map((r) => toPublicPopCard(r)),
      // Dec 1 audit batch (B11, D-1141): no body text on linked agreement
      // cards in the admin view (see loadLinkedArtifacts).
      agreements: agreements.rows.map((r) => toPublicAgreementCard(r, { includeBody: false })),
      payment_requests: paymentRequests.rows.map((r) => toPublicPaymentRequestCard(r)),
      quotes: [
        ...quotesB.rows.map((r) => toPublicQuoteCard('business', r)),
        ...quotesH.rows.map((r) => toPublicQuoteCard('helper', r)),
      ].filter(Boolean),
      break_glass: {
        reason: normalized.reason,
        accessed_at: new Date().toISOString(),
        admin_id: req.user.id,
      },
    });
  } catch (err) {
    logger.error('getGuestInquiry error', { err });
    res.status(500).json({ error: 'Failed to fetch guest inquiry.' });
  }
};
