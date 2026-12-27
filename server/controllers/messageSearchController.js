'use strict';
const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');

// Message search (slice G, items 62-69): global All-messages search, the
// filtered conversation list search, and server-side saved searches.
//
// Auth: every route here sits behind router.use(authenticate) in
// server/routes/messages.js, and every query below re-checks that the
// caller is a participant (inside canonical business-member scope / booking site
// contact) of each conversation it touches. A caller never sees rows from
// a conversation they cannot open.
//
// D-1514: message content is matched against the messages.content_tsv
// tsvector (GIN-indexed) added by migration 20261207150000.
// D-1515: the tsvector match is OR-ed with an escaped ILIKE so stopword-only
// or partial-word queries still recall.
// D-1516: needs-attention = a sent (unresponded) helper/business quote on
// the conversation job, or an open chat payment request on the conversation.
// D-1517: saved searches are server-side rows in msg_saved_searches.

const pool = require('../db');
const logger = require('../utils/logger');
const { likeContains } = require('../utils/likeEscape');
const { conversationParticipantSql } = require('../services/chatThreadAccess');

const MAX_LIMIT = 50;
const MAX_QUERY_LENGTH = 200;
const VALID_SENDERS = ['all', 'me', 'other'];

// D-2486: canonical conversation access (membership expiry + message
// permission scope), plus the G-7 booking site-contact leg search has
// always admitted. One fragment, owned by chatThreadAccess.
function conversationAccessSql(userParam) {
  return conversationParticipantSql(userParam, { includeSiteContact: true });
}

// A message has an attachment when its attachments array is non-empty or
// it was stored as an attachment message.
function hasAttachmentSql(messageAlias) {
  return `(COALESCE(jsonb_array_length(${messageAlias}.attachments), 0) > 0 OR ${messageAlias}.message_type = 'attachment')`;
}

// D-1516: sent helper quotes sit on the conversation job; sent business
// quotes are linked by the quote marker embedded in a message of the
// conversation; unpaid payment requests are open rows on the conversation.
function hasUnreadQuoteSql(conversationAlias) {
  return `(
    EXISTS (
      SELECT 1 FROM helper_quotes hq
      WHERE hq.job_id = ${conversationAlias}.job_id
        AND hq.status = 'sent'
        AND (hq.valid_until IS NULL OR hq.valid_until > NOW())
    )
    OR EXISTS (
      SELECT 1 FROM messages mq
      JOIN business_quotes bq
        ON mq.content LIKE '%[quote:business|' || bq.id::text || '|%'
      WHERE mq.conversation_id = ${conversationAlias}.id
        AND bq.status = 'sent'
        AND mq.deleted_at IS NULL
    )
  )`;
}

function hasUnpaidPaymentRequestSql(conversationAlias) {
  return `EXISTS (
    SELECT 1 FROM chat_payment_requests cpr
    WHERE cpr.conversation_id = ${conversationAlias}.id
      AND cpr.status = 'open'
  )`;
}

function parseBoolean(value) {
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  return null;
}

function parseDateParam(value) {
  if (value === undefined || value === null || value === '') return null;
  const text = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return undefined;
  const parsed = new Date(`${text}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return text;
}

// Shared query-string parsing for the search endpoints. Returns
// { filters } or { error } (invalid input is a 400, never a silent ignore).
function parseMessageSearchFilters(query = {}) {
  const q = String(query.q || '').trim().slice(0, MAX_QUERY_LENGTH);
  const sender = String(query.sender || 'all').toLowerCase();
  if (!VALID_SENDERS.includes(sender)) {
    return { error: 'Invalid sender filter' };
  }
  const dateFrom = parseDateParam(query.date_from ?? query.dateFrom);
  const dateTo = parseDateParam(query.date_to ?? query.dateTo);
  if (dateFrom === undefined || dateTo === undefined) {
    return { error: 'Invalid date filter (use YYYY-MM-DD)' };
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    return { error: 'date_from must be on or before date_to' };
  }
  const hasAttachment = parseBoolean(query.has_attachment ?? query.hasAttachment);
  const hasFiles = parseBoolean(query.has_files ?? query.hasFiles);
  const needsAttention = parseBoolean(query.needs_attention ?? query.needsAttention);
  if (
    (query.has_attachment ?? query.hasAttachment) !== undefined && hasAttachment === null
    || (query.has_files ?? query.hasFiles) !== undefined && hasFiles === null
    || (query.needs_attention ?? query.needsAttention) !== undefined && needsAttention === null
  ) {
    return { error: 'Invalid boolean filter' };
  }
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 25, 1), MAX_LIMIT);
  const offset = Math.max(parseInt(query.offset, 10) || 0, 0);
  return {
    filters: {
      q,
      sender,
      dateFrom,
      dateTo,
      hasAttachment: Boolean(hasAttachment),
      hasFiles: Boolean(hasFiles),
      needsAttention: Boolean(needsAttention),
      limit,
      offset,
    },
  };
}

// Append message-level WHERE terms (content, sender, date, attachment) to a
// query already parameterised as `params`. `messageAlias` is the messages
// table alias in the query; `userId` is appended as a parameter when the
// sender filter needs it. Returns the additional SQL ('' when no terms).
function appendMessageTerms({ filters, params, messageAlias, userId }) {
  const terms = [];
  if (filters.q) {
    params.push(filters.q);
    const tsParam = params.length;
    params.push(likeContains(filters.q));
    const likeParam = params.length;
    terms.push(`(${messageAlias}.content_tsv @@ plainto_tsquery('english', $${tsParam}) OR ${messageAlias}.content ILIKE $${likeParam} ESCAPE '\\')`);
  }
  if (filters.sender === 'me') {
    params.push(userId);
    terms.push(`${messageAlias}.sender_id = $${params.length}`);
  } else if (filters.sender === 'other') {
    params.push(userId);
    terms.push(`${messageAlias}.sender_id != $${params.length}`);
  }
  if (filters.dateFrom) {
    params.push(filters.dateFrom);
    terms.push(`${messageAlias}.created_at >= $${params.length}::timestamptz`);
  }
  if (filters.dateTo) {
    params.push(filters.dateTo);
    terms.push(`${messageAlias}.created_at < ($${params.length}::date + INTERVAL '1 day')`);
  }
  if (filters.hasAttachment) {
    terms.push(hasAttachmentSql(messageAlias));
  }
  return terms.length ? ` AND ${terms.join(' AND ')}` : '';
}

// GET /api/messages/search — global All-messages search (item 66) with the
// item 63 filters (date range, sender, has attachment). Returns matching
// messages newest-first with their conversation context and a total count.
const searchAllMessages = async (req, res) => {
  try {
    const userId = req.user.id;
    const { filters, error } = parseMessageSearchFilters(req.query || {});
    if (error) return res.status(400).json({ error });
    if (primaryMessageEncryption.READ_PRIMARY_MESSAGES && filters.q) return res.status(503).json({ error: 'Encrypted message search is not yet available', code: 'primary_message_encrypted_search_not_available' });
    const params = [userId];
    const messageTerms = appendMessageTerms({ filters, params, messageAlias: 'm', userId });
    params.push(filters.limit);
    const limitParam = params.length;
    params.push(filters.offset);
    const offsetParam = params.length;
    const fromWhere = `FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       LEFT JOIN users h ON c.helper_id = h.id
       LEFT JOIN users cu ON c.customer_id = cu.id
       LEFT JOIN users u ON m.sender_id = u.id
       LEFT JOIN jobs j ON c.job_id = j.id
       LEFT JOIN businesses cb ON cb.id = c.business_id AND cb.is_active = TRUE
       WHERE m.deleted_at IS NULL
         AND c.status = 'active' AND c.archived_at IS NULL
         AND ${conversationAccessSql('$1')}
         ${messageTerms}`;
    const result = await pool.query(
      `SELECT m.id, m.conversation_id, m.sender_id, ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? primaryMessageEncryption.bodyProjection('m') : 'm.content'}, m.message_type,
              m.created_at, m.attachments,
              u.first_name || ' ' || u.last_name AS sender_name,
              ${hasAttachmentSql('m')} AS has_attachment,
              CASE
                WHEN c.customer_id = $1 AND NULLIF(cb.business_name, '') IS NOT NULL THEN cb.business_name
                WHEN c.customer_id = $1 THEN h.first_name || ' ' || h.last_name
                WHEN c.helper_id = $1 THEN cu.first_name || ' ' || cu.last_name
                ELSE cu.first_name || ' ' || cu.last_name
              END AS other_user_name,
              j.title AS job_title,
              COUNT(*) OVER() AS _total_count
       ${fromWhere}
       ORDER BY m.created_at DESC
       LIMIT $${limitParam} OFFSET $${offsetParam}`,
      params
    );
    let total = result.rows.length > 0 ? parseInt(result.rows[0]._total_count, 10) : 0;
    if (!result.rows.length && filters.offset > 0) {
      const { rows: [count] } = await pool.query(
        `SELECT COUNT(*) AS total ${fromWhere}`,params.slice(0,-2));
      total = parseInt(count?.total || '0',10);
    }
    const results = result.rows.map(({ _total_count, ...rest }) => primaryMessageEncryption.present(rest,rest.conversation_id));
    res.json({
      results,
      total,
      limit: filters.limit,
      offset: filters.offset,
      hasMore: filters.offset + filters.limit < total,
    });
  } catch (err) {
    logger.error('Error searching all messages', { err: err.message });
    if (primaryMessageEncryption.READ_PRIMARY_MESSAGES && err.status === 503)
      return res.status(503).json({error:'Message content is unavailable',code:err.code});
    res.status(500).json({ error: 'Failed to search messages' });
  }
};

// GET /api/messages/search/conversations — conversation list search
// (items 62, 63, 67, 68): content matches plus the conversation-level
// filters. Each row carries match_count and the has_files /
// needs-attention flags the list renders.
const searchConversations = async (req, res) => {
  try {
    // Even q-empty lists compute has_unread_quote from embedded business
    // quote markers in message content. Keep the entire strict path
    // explicitly unavailable pending an exact authenticated reference
    // proof; a business_quotes FK is not proven equivalent.
    if (primaryMessageEncryption.READ_PRIMARY_MESSAGES) return res.status(503).json({ error: 'Encrypted message search is not yet available', code: 'primary_message_encrypted_search_not_available' });
    const userId = req.user.id;
    const { filters, error } = parseMessageSearchFilters(req.query || {});
    if (error) return res.status(400).json({ error });
    const params = [userId];
    const messageTerms = appendMessageTerms({ filters, params, messageAlias: 'sm', userId });
    const conversationTerms = [];
    if (filters.hasFiles) {
      conversationTerms.push(`EXISTS (
        SELECT 1 FROM messages fm
        WHERE fm.conversation_id = c.id AND fm.deleted_at IS NULL
          AND ${hasAttachmentSql('fm')}
      )`);
    }
    if (filters.needsAttention) {
      conversationTerms.push(`(${hasUnreadQuoteSql('c')} OR ${hasUnpaidPaymentRequestSql('c')})`);
    }
    // A content query restricts to conversations with at least one match;
    // without a query every accessible conversation is a candidate.
    const matchCondition = filters.q || filters.sender !== 'all' || filters.dateFrom
      || filters.dateTo || filters.hasAttachment
      ? `AND (
          SELECT COUNT(*) FROM messages sm
          WHERE sm.conversation_id = c.id AND sm.deleted_at IS NULL
          ${messageTerms}
        ) > 0`
      : '';
    const extraTerms = conversationTerms.length ? ` AND ${conversationTerms.join(' AND ')}` : '';
    params.push(filters.limit);
    const limitParam = params.length;
    params.push(filters.offset);
    const offsetParam = params.length;
    const fromWhere = `FROM conversations c
       LEFT JOIN users h ON c.helper_id = h.id
       LEFT JOIN users cu ON c.customer_id = cu.id
       LEFT JOIN jobs j ON c.job_id = j.id
       LEFT JOIN businesses hb ON hb.user_id = c.helper_id AND hb.is_primary = TRUE AND hb.is_active = TRUE
       LEFT JOIN businesses cb ON cb.id = c.business_id AND cb.is_active = TRUE
       LEFT JOIN LATERAL (
         SELECT content, sender_id
         FROM messages
         WHERE conversation_id = c.id
         ORDER BY created_at DESC
         LIMIT 1
       ) lm ON TRUE
       LEFT JOIN LATERAL (
         SELECT COUNT(*) AS cnt
         FROM messages
         WHERE conversation_id = c.id AND sender_id != $1 AND is_read = FALSE
       ) uc ON TRUE
       WHERE c.status = 'active' AND c.archived_at IS NULL
         AND ${conversationAccessSql('$1')}
         ${matchCondition}
         ${extraTerms}`;
    const result = await pool.query(
      `SELECT c.id, c.job_id, c.customer_id, c.helper_id, c.business_id, c.status,
              c.archived_at, c.last_message_at, c.created_at, c.updated_at,
              CASE
                WHEN c.customer_id = $1 AND NULLIF(cb.business_name, '') IS NOT NULL THEN cb.business_name
                WHEN c.customer_id = $1 THEN h.first_name || ' ' || h.last_name
                WHEN c.helper_id = $1 THEN cu.first_name || ' ' || cu.last_name
                ELSE cu.first_name || ' ' || cu.last_name
              END AS other_user_name,
              CASE
                WHEN c.customer_id = $1 THEN c.helper_id
                WHEN c.helper_id = $1 THEN c.customer_id
                ELSE c.customer_id
              END AS other_user_id,
              j.title AS job_title,
              lm.content AS last_message,
              lm.sender_id AS last_message_sender_id,
              hb.business_name AS helper_business_name,
              cb.business_name AS conversation_business_name,
              uc.cnt AS unread_count,
              (
                SELECT COUNT(*) FROM messages sm
                WHERE sm.conversation_id = c.id AND sm.deleted_at IS NULL
                ${messageTerms}
              ) AS match_count,
              EXISTS (
                SELECT 1 FROM messages fm
                WHERE fm.conversation_id = c.id AND fm.deleted_at IS NULL
                  AND ${hasAttachmentSql('fm')}
              ) AS has_files,
              ${hasUnreadQuoteSql('c')} AS has_unread_quote,
              ${hasUnpaidPaymentRequestSql('c')} AS has_unpaid_payment_request,
              COUNT(*) OVER() AS _total_count
       ${fromWhere}
       ORDER BY c.last_message_at DESC NULLS LAST
       LIMIT $${limitParam} OFFSET $${offsetParam}`,
      params
    );
    let total = result.rows.length > 0 ? parseInt(result.rows[0]._total_count, 10) : 0;
    if (!result.rows.length && filters.offset > 0) {
      const { rows: [count] } = await pool.query(
        `SELECT COUNT(*) AS total ${fromWhere}`,params.slice(0,-2));
      total = parseInt(count?.total || '0',10);
    }
    const conversations = result.rows.map(({ _total_count, ...rest }) => rest);
    res.json({
      conversations,
      total,
      limit: filters.limit,
      offset: filters.offset,
      hasMore: filters.offset + filters.limit < total,
    });
  } catch (err) {
    logger.error('Error searching conversations', { err: err.message });
    res.status(500).json({ error: 'Failed to search conversations' });
  }
};

// ── Saved searches (item 65) ────────────────────────────────────────────────

const ALLOWED_FILTER_KEYS = ['dateFrom', 'dateTo', 'sender', 'hasAttachment', 'hasFiles', 'needsAttention'];

function sanitizeSavedFilters(raw) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  const filters = {};
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_FILTER_KEYS.includes(key)) return null;
  }
  if (raw.dateFrom !== undefined) {
    const parsed = parseDateParam(raw.dateFrom);
    if (parsed === undefined) return null;
    if (parsed) filters.dateFrom = parsed;
  }
  if (raw.dateTo !== undefined) {
    const parsed = parseDateParam(raw.dateTo);
    if (parsed === undefined) return null;
    if (parsed) filters.dateTo = parsed;
  }
  if (raw.sender !== undefined) {
    if (!VALID_SENDERS.includes(String(raw.sender).toLowerCase())) return null;
    filters.sender = String(raw.sender).toLowerCase();
  }
  for (const key of ['hasAttachment', 'hasFiles', 'needsAttention']) {
    if (raw[key] !== undefined) {
      if (typeof raw[key] !== 'boolean') return null;
      filters[key] = raw[key];
    }
  }
  return filters;
}

const listSavedSearches = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, query, filters, created_at
       FROM msg_saved_searches
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [req.user.id]
    );
    res.json({ savedSearches: rows });
  } catch (err) {
    logger.error('Error listing saved searches', { err: err.message });
    res.status(500).json({ error: 'Failed to load saved searches' });
  }
};

const createSavedSearch = async (req, res) => {
  try {
    const userId = req.user.id;
    const name = String(req.body?.name || '').trim().slice(0, 120);
    const query = String(req.body?.query || '').trim().slice(0, MAX_QUERY_LENGTH);
    if (!name) return res.status(400).json({ error: 'A name is required' });
    const filters = sanitizeSavedFilters(req.body?.filters);
    if (filters === null) return res.status(400).json({ error: 'Invalid filters' });
    if (!query && Object.keys(filters).length === 0) {
      return res.status(400).json({ error: 'A search term or filter is required' });
    }
    const { rows } = await pool.query(
      `INSERT INTO msg_saved_searches (user_id, name, query, filters)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (user_id, name) DO UPDATE
         SET query = EXCLUDED.query, filters = EXCLUDED.filters, updated_at = NOW()
       RETURNING id, name, query, filters, created_at`,
      [userId, name, query, JSON.stringify(filters)]
    );
    res.json({ savedSearch: rows[0] });
  } catch (err) {
    logger.error('Error saving search', { err: err.message });
    res.status(500).json({ error: 'Failed to save search' });
  }
};

const deleteSavedSearch = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `DELETE FROM msg_saved_searches WHERE user_id = $1 AND id = $2 RETURNING id`,
      [req.user.id, req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Saved search not found' });
    res.json({ success: true });
  } catch (err) {
    logger.error('Error deleting saved search', { err: err.message });
    res.status(500).json({ error: 'Failed to delete saved search' });
  }
};

module.exports = {
  searchAllMessages,
  searchConversations,
  listSavedSearches,
  createSavedSearch,
  deleteSavedSearch,
  parseMessageSearchFilters,
  sanitizeSavedFilters,
};
