'use strict';

// One Door, One Case, Phase 2: the customer-facing case endpoints.
// A case is a support_conversations row plus its thread in
// support_conversation_messages. These handlers replace the ticket-era
// my-tickets user surface: list, thread, reply, reopen, resolve, plus
// the guest token surface (an emailed link replaces the verification
// code flow for cases created at the one door).
// Spec: oxsteed-support-one-case-spec.md.

const db = require('../db');
const logger = require('../utils/logger');
const socketService = require('../services/socketService');
const { AppError } = require('../middleware/errorHandler');
const {
  SLA_WINDOW_MS,
  hashCaseAccessToken,
} = require('../services/supportCaseService');

const TERMINAL_STATUSES = ['resolved', 'closed'];

function isUuid(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

const hashAccessToken = hashCaseAccessToken;

// The user-facing status word. Internal statuses stay on the row; the
// pill the customer sees is derived: staff replied last and the case
// waits on the customer reads "waiting_for_customer" already, and a
// reopened case is an open case whose reopened_at is set.
function presentCase(row) {
  return {
    id: row.id,
    case_number: row.case_number,
    // Ticket-era compatibility for shared components.
    ticket_number: row.case_number,
    subject: row.subject,
    area: row.area || row.category || 'other',
    category: row.area || row.category || 'other',
    priority: row.priority,
    status: row.status,
    reopened: Boolean(row.reopened_at) && !TERMINAL_STATUSES.includes(row.status),
    linked_type: row.linked_type,
    linked_id: row.linked_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    last_message_at: row.last_message_at,
    message_count: row.message_count,
  };
}

const CASE_COLUMNS = `id, case_number, subject, area, category, priority,
  status, reopened_at, linked_type, linked_id, created_at, updated_at,
  last_message_at, message_count`;

async function loadOwnedCase(caseId, userId) {
  const { rows } = await db.query(
    `SELECT ${CASE_COLUMNS}, agent_id FROM support_conversations
      WHERE id = $1 AND customer_id = $2`,
    [caseId, userId],
  );
  return rows[0] || null;
}

async function loadCaseMessages(caseId) {
  const { rows } = await db.query(
    `SELECT id, sender_name, content, is_agent AS is_from_admin, created_at
       FROM support_conversation_messages
      WHERE conversation_id = $1 AND message_type = 'text'
      ORDER BY created_at ASC`,
    [caseId],
  );
  return rows;
}

async function appendCustomerMessage(client, { caseRow, userId, name, email, content, clientMessageId }) {
  const insert = await client.query(
    clientMessageId
      ? `INSERT INTO support_conversation_messages
           (conversation_id, sender_id, sender_name, sender_email, content,
            is_agent, message_type, client_message_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, FALSE, 'text', $6, NOW(), NOW())
         ON CONFLICT (conversation_id, client_message_id)
         WHERE client_message_id IS NOT NULL DO NOTHING
         RETURNING id, sender_name, content, is_agent AS is_from_admin, created_at`
      : `INSERT INTO support_conversation_messages
           (conversation_id, sender_id, sender_name, sender_email, content,
            is_agent, message_type, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, FALSE, 'text', NOW(), NOW())
         RETURNING id, sender_name, content, is_agent AS is_from_admin, created_at`,
    clientMessageId
      ? [caseRow.id, userId, name, email, content, clientMessageId]
      : [caseRow.id, userId, name, email, content],
  );
  let message = insert.rows[0];
  let replayed = false;
  if (!message && clientMessageId) {
    const existing = await client.query(
      `SELECT id, sender_name, content, is_agent AS is_from_admin, created_at
         FROM support_conversation_messages
        WHERE conversation_id = $1 AND client_message_id = $2`,
      [caseRow.id, clientMessageId],
    );
    message = existing.rows[0];
    replayed = Boolean(message);
  }
  if (!message) throw new AppError('Message retry could not be recovered', 409, 'message_retry_failed');
  if (!replayed) {
    // A customer reply while staff wait on them moves the case back to
    // the working queue state; the counts and thread clock follow.
    await client.query(
      `UPDATE support_conversations
          SET status = CASE WHEN status = 'waiting_for_customer'
                            THEN CASE WHEN agent_id IS NOT NULL
                                      THEN 'in_progress' ELSE 'open' END
                            ELSE status END,
              message_count = message_count + 1,
              customer_message_count = customer_message_count + 1,
              last_message_at = NOW(),
              updated_at = NOW()
        WHERE id = $1`,
      [caseRow.id],
    );
  }
  return { message, replayed };
}

// Reopen semantics (approved 2026-12-24): same case, same thread. The
// case returns to the shared queue UNASSIGNED, the original agent is
// notified but does not own it, and the response clock restarts so a
// reopened case cannot sit unclaimed (the ticket #1001 failure mode).
async function reopenCaseRow(client, caseRow) {
  const windowMs = SLA_WINDOW_MS[caseRow.priority] || SLA_WINDOW_MS.normal;
  const { rows } = await client.query(
    `UPDATE support_conversations
        SET status = 'open',
            agent_id = NULL,
            assigned_at = NULL,
            reopened_at = NOW(),
            resolved_at = NULL,
            closed_at = NULL,
            sla_due_at = $2,
            sla_escalated_at = NULL,
            updated_at = NOW()
      WHERE id = $1
      RETURNING ${CASE_COLUMNS}`,
    [caseRow.id, new Date(Date.now() + windowMs)],
  );
  return rows[0];
}

async function notifyOriginalAgent(caseRow, previousAgentId) {
  if (!previousAgentId) return;
  try {
    const { rows } = await db.query(
      'SELECT user_id FROM support_agents WHERE id = $1',
      [previousAgentId],
    );
    const agentUserId = rows[0]?.user_id;
    if (agentUserId) {
      socketService.broadcastToUser(agentUserId, 'support:case_reopened', {
        case_id: caseRow.id,
        case_number: caseRow.case_number,
        subject: caseRow.subject,
      });
    }
  } catch (err) {
    logger.warn('Failed to notify original agent of reopen', { err: err.message, caseId: caseRow.id });
  }
}

/** GET /api/support/my-cases */
exports.listMyCases = async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT ${CASE_COLUMNS} FROM support_conversations
        WHERE customer_id = $1
        ORDER BY COALESCE(last_message_at, created_at) DESC
        LIMIT 50`,
      [req.user.id],
    );
    return res.json({ cases: rows.map(presentCase) });
  } catch (err) {
    logger.error('listMyCases error', { err });
    return res.status(500).json({ error: 'Failed to fetch cases.' });
  }
};

/** GET /api/support/my-cases/:caseId */
exports.getMyCase = async (req, res, next) => {
  try {
    const caseRow = await loadOwnedCase(req.params.caseId, req.user.id);
    if (!caseRow) throw new AppError('Support case not found', 404, 'case_not_found');
    const messages = await loadCaseMessages(caseRow.id);
    return res.json({ case: presentCase(caseRow), messages });
  } catch (err) {
    return next(err);
  }
};

/** POST /api/support/my-cases/:caseId/reply */
exports.replyToMyCase = async (req, res, next) => {
  try {
    const { content } = req.body || {};
    const clientMessageId = req.get('Idempotency-Key')
      || req.body?.clientMessageId
      || req.body?.client_message_id
      || null;
    if (clientMessageId && !isUuid(clientMessageId)) {
      throw new AppError('clientMessageId must be a valid UUID', 400, 'validation_failed');
    }
    if (!content?.trim()) {
      throw new AppError('Message content is required', 400, 'validation_failed', { content: 'Message content cannot be empty' });
    }
    const caseRow = await loadOwnedCase(req.params.caseId, req.user.id);
    if (!caseRow) throw new AppError('Support case not found', 404, 'case_not_found');
    if (TERMINAL_STATUSES.includes(caseRow.status)) {
      throw new AppError('This case is closed. Reopen it to continue the same thread.', 409, 'case_closed');
    }
    const name = [req.user.first_name, req.user.last_name].filter(Boolean).join(' ').trim() || null;
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const { message, replayed } = await appendCustomerMessage(client, {
        caseRow,
        userId: req.user.id,
        name,
        email: req.user.email || null,
        content: content.trim().slice(0, 10000),
        clientMessageId,
      });
      await client.query('COMMIT');
      return res.status(replayed ? 200 : 201).json({ message });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return next(err);
  }
};

/** POST /api/support/my-cases/:caseId/reopen */
exports.reopenMyCase = async (req, res, next) => {
  try {
    const caseRow = await loadOwnedCase(req.params.caseId, req.user.id);
    if (!caseRow) throw new AppError('Support case not found', 404, 'case_not_found');
    if (!TERMINAL_STATUSES.includes(caseRow.status)) {
      throw new AppError('Only a resolved or closed case can be reopened', 409, 'case_not_terminal');
    }
    const previousAgentId = caseRow.agent_id;
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const updated = await reopenCaseRow(client, caseRow);
      await client.query('COMMIT');
      await notifyOriginalAgent(updated, previousAgentId);
      return res.json({ case: presentCase(updated) });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return next(err);
  }
};

/** POST /api/support/my-cases/:caseId/resolve */
exports.resolveMyCase = async (req, res, next) => {
  try {
    const caseRow = await loadOwnedCase(req.params.caseId, req.user.id);
    if (!caseRow) throw new AppError('Support case not found', 404, 'case_not_found');
    if (TERMINAL_STATUSES.includes(caseRow.status)) {
      return res.json({ case: presentCase(caseRow) });
    }
    const { rows } = await db.query(
      `UPDATE support_conversations
          SET status = 'resolved', resolved_at = NOW(), updated_at = NOW()
        WHERE id = $1
        RETURNING ${CASE_COLUMNS}`,
      [caseRow.id],
    );
    return res.json({ case: presentCase(rows[0]) });
  } catch (err) {
    return next(err);
  }
};

// ─── GUEST TOKEN SURFACE ─────────────────────────────────────────────
// The emailed case link carries a one-time-shown token; only its hash
// is stored. The token opens exactly one case: thread, reply, reopen,
// resolve. It never lists anything else.

async function loadGuestCase(req) {
  const token = req.get('X-Case-Token') || req.query?.t || req.body?.token || '';
  if (!token) return null;
  const { rows } = await db.query(
    `SELECT ${CASE_COLUMNS}, agent_id, guest_name, guest_email
       FROM support_conversations
      WHERE id = $1 AND access_token_hash = $2`,
    [req.params.caseId, hashAccessToken(token)],
  );
  return rows[0] || null;
}

/** GET /api/support/guest/cases/:caseId?t=... */
exports.getGuestCase = async (req, res, next) => {
  try {
    const caseRow = await loadGuestCase(req);
    if (!caseRow) throw new AppError('Support case not found', 404, 'case_not_found');
    const messages = await loadCaseMessages(caseRow.id);
    return res.json({ case: presentCase(caseRow), messages });
  } catch (err) {
    return next(err);
  }
};

/** POST /api/support/guest/cases/:caseId/reply */
exports.replyToGuestCase = async (req, res, next) => {
  try {
    const { content } = req.body || {};
    const clientMessageId = req.body?.clientMessageId || req.body?.client_message_id || null;
    if (clientMessageId && !isUuid(clientMessageId)) {
      throw new AppError('clientMessageId must be a valid UUID', 400, 'validation_failed');
    }
    if (!content?.trim()) {
      throw new AppError('Message content is required', 400, 'validation_failed', { content: 'Message content cannot be empty' });
    }
    const caseRow = await loadGuestCase(req);
    if (!caseRow) throw new AppError('Support case not found', 404, 'case_not_found');
    if (TERMINAL_STATUSES.includes(caseRow.status)) {
      throw new AppError('This case is closed. Reopen it to continue the same thread.', 409, 'case_closed');
    }
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const { message, replayed } = await appendCustomerMessage(client, {
        caseRow,
        userId: null,
        name: caseRow.guest_name,
        email: caseRow.guest_email,
        content: content.trim().slice(0, 10000),
        clientMessageId,
      });
      await client.query('COMMIT');
      return res.status(replayed ? 200 : 201).json({ message });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return next(err);
  }
};

/** POST /api/support/guest/cases/:caseId/reopen */
exports.reopenGuestCase = async (req, res, next) => {
  try {
    const caseRow = await loadGuestCase(req);
    if (!caseRow) throw new AppError('Support case not found', 404, 'case_not_found');
    if (!TERMINAL_STATUSES.includes(caseRow.status)) {
      throw new AppError('Only a resolved or closed case can be reopened', 409, 'case_not_terminal');
    }
    const previousAgentId = caseRow.agent_id;
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const updated = await reopenCaseRow(client, caseRow);
      await client.query('COMMIT');
      await notifyOriginalAgent(updated, previousAgentId);
      return res.json({ case: presentCase(updated) });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return next(err);
  }
};

/** POST /api/support/guest/cases/:caseId/resolve */
exports.resolveGuestCase = async (req, res, next) => {
  try {
    const caseRow = await loadGuestCase(req);
    if (!caseRow) throw new AppError('Support case not found', 404, 'case_not_found');
    if (TERMINAL_STATUSES.includes(caseRow.status)) {
      return res.json({ case: presentCase(caseRow) });
    }
    const { rows } = await db.query(
      `UPDATE support_conversations
          SET status = 'resolved', resolved_at = NOW(), updated_at = NOW()
        WHERE id = $1
        RETURNING ${CASE_COLUMNS}`,
      [caseRow.id],
    );
    return res.json({ case: presentCase(rows[0]) });
  } catch (err) {
    return next(err);
  }
};

module.exports.hashAccessToken = hashAccessToken;
module.exports.presentCase = presentCase;
