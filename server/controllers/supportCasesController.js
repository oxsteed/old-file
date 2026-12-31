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
const { withTransaction } = require('../utils/transaction');
const socketService = require('../services/socketService');
const { AppError } = require('../middleware/errorHandler');
const {
  SLA_WINDOW_MS,
  hashCaseAccessToken,
} = require('../services/supportCaseService');

const { hydrateSupportAttachment } = require('../services/supportAttachmentRead');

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
    reopened: Boolean(row.reopened_at) && row.status !== 'merged' && !TERMINAL_STATUSES.includes(row.status),
    ...(row.owned_merge_target_id ? { merged_into_case_id: row.owned_merge_target_id } : {}),
    linked_type: row.linked_type,
    linked_id: row.linked_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    last_message_at: row.last_message_at,
    message_count: row.message_count,
  };
}

const CASE_COLUMNS = `id, case_number, subject, area, category, priority,
  status, reopened_at, linked_type, linked_id, merged_into_conversation_id, created_at, updated_at,
  last_message_at, message_count`;

async function loadOwnedCase(caseId, userId, client = db) {
  const { rows } = await client.query(
    `SELECT ${CASE_COLUMNS}, agent_id, business_id FROM support_conversations
      WHERE id = $1 AND customer_id = $2 ${client === db ? '' : 'FOR UPDATE'}`,
    [caseId, userId],
  );
  return rows[0] || null;
}

async function loadCaseMessages(caseId) {
  const { rows } = await db.query(
    `SELECT id, sender_name, content, is_agent AS is_from_admin, created_at, message_type, attachment_url, attachment_name,
            (redacted_at IS NULL AND expires_at > statement_timestamp()) AS __attachment_retained
       FROM support_conversation_messages
      WHERE conversation_id = $1 AND message_type IN ('text', 'attachment', 'image')
      ORDER BY created_at ASC`,
    [caseId],
  );
  // Both signed-in owners and token-authenticated guests reach this only
  // after successful case ownership validation.
  await db.query(`UPDATE support_conversation_messages SET read_by_recipient = TRUE,
       read_at = COALESCE(read_at, NOW()), status = 'read'
       WHERE conversation_id = $1 AND is_agent IS TRUE
         AND message_type <> 'internal_note' AND read_by_recipient = FALSE AND id=ANY($2::uuid[])`, [caseId,rows.map(row=>row.id)]);
  return Promise.all(rows.map(hydrateSupportAttachment));
}

async function appendCustomerMessage(client, { caseRow, userId, name, email, content, clientMessageId }) {
  // Verify the exact sender and content before applying current case eligibility.
  // The row lock held by both customer and guest handlers prevents resolution
  // or merging between this check and insertion.
  async function recoverReplay() {
    const { rows } = await client.query(
      `SELECT id, sender_name, content, is_agent AS is_from_admin, created_at,
              sender_id, sender_email
         FROM support_conversation_messages
        WHERE conversation_id = $1 AND client_message_id = $2`,
      [caseRow.id, clientMessageId],
    );
    if (!rows.length) return null;
    const { sender_id, sender_email, ...message } = rows[0];
    if (message.is_from_admin || sender_id !== userId
        || (userId === null && sender_email !== email) || message.content !== content) {
      throw new AppError('Message key already used', 409, 'message_key_conflict');
    }
    return { message, replayed: true };
  }
  if (clientMessageId) {
    const replay = await recoverReplay();
    if (replay) return replay;
  }
  if (caseRow.status === 'merged') {
    throw new AppError('This case was merged. Continue in the other case or contact support for help.', 409, 'case_merged');
  }
  if (TERMINAL_STATUSES.includes(caseRow.status)) {
    throw new AppError('This case is closed. Reopen it to continue the same thread.', 409, 'case_closed');
  }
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
  const message = insert.rows[0];
  if (!message && clientMessageId) {
    const replay = await recoverReplay();
    if (replay) return replay;
  }
  if (!message) throw new AppError('Message retry could not be recovered', 409, 'message_retry_failed');
  {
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
  return { message, replayed: false };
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
            resolution_status = NULL,
            resolution_summary = NULL,
            resolution_reason_code = NULL,
            sla_due_at = $2,
            sla_escalated_at = NULL,
            updated_at = NOW()
      WHERE id = $1
      RETURNING ${CASE_COLUMNS}`,
    [caseRow.id, new Date(Date.now() + windowMs)],
  );
  await releaseCaseAssignments(client, caseRow.id);
  if (caseRow.business_id != null) {
    // Restore only one queue entry; retire historical duplicates.
    await client.query(
      `UPDATE support_queue SET status = 'removed', removed_at = NOW()
        WHERE conversation_id = $1 AND status <> 'removed'`, [caseRow.id]);
    const restored = await client.query(
      `UPDATE support_queue
          SET status = 'waiting', removed_at = NULL, reason_removed = NULL,
              routed_to_agent_id = NULL, claimed_at = NULL, queued_at = NOW(),
              time_in_queue_seconds = NULL, priority = $2
        WHERE id = (SELECT id FROM support_queue WHERE conversation_id = $1
                     AND business_id = $3 ORDER BY created_at DESC, id DESC LIMIT 1)
        RETURNING id`, [caseRow.id, caseRow.priority, caseRow.business_id]);
    if (!restored.rows.length) {
      await client.query(`INSERT INTO support_queue (business_id, conversation_id, priority, status)
        VALUES ($1, $2, $3, 'waiting')`, [caseRow.business_id, caseRow.id, caseRow.priority]);
    }
  }
  return rows[0];
}

async function releaseCaseAssignments(client, caseId) {
  await client.query(
    `UPDATE conversation_assignments SET status = 'completed',
            released_at = COALESCE(released_at, NOW()),
            duration_seconds = COALESCE(duration_seconds, EXTRACT(EPOCH FROM NOW() - claimed_at)::integer)
       WHERE conversation_id = $1 AND status = 'active'`, [caseId]);
}

async function resolveCaseRow(client, caseRow) {
  if (caseRow.status === 'merged') {
    throw new AppError('This case was merged and cannot be resolved separately.', 409, 'case_merged');
  }
  const { rows } = TERMINAL_STATUSES.includes(caseRow.status) ? { rows: [caseRow] } :
    await client.query(
      `UPDATE support_conversations SET status = 'resolved', resolved_at = NOW(), updated_at = NOW()
        WHERE id = $1 RETURNING ${CASE_COLUMNS}`, [caseRow.id]);
  await client.query(
    `UPDATE support_queue SET status = 'removed', removed_at = NOW(), reason_removed = 'resolved'
      WHERE conversation_id = $1 AND status <> 'removed'`, [caseRow.id]);
  await releaseCaseAssignments(client, caseRow.id);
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
    // A merge may span guest and registered cases. Only expose the target
    // when this signed-in account independently owns it. Never transfer a
    // guest case token to another case or disclose its destination.
    let ownedMergeTargetId = null;
    if (caseRow.status === 'merged' && caseRow.merged_into_conversation_id) {
      const target = await loadOwnedCase(caseRow.merged_into_conversation_id, req.user.id);
      if (target) ownedMergeTargetId = target.id;
    }
    const messages = await loadCaseMessages(caseRow.id);
    return res.json({ case: presentCase({ ...caseRow, owned_merge_target_id: ownedMergeTargetId }), messages });
  } catch (err) {
    return next(err);
  }
};

// All mutation endpoints acquire the authorized case row lock before reading
// status. The same lock serializes customer replies, resolution, staff claims,
// and reopening in PostgreSQL.
const loadMyCaseForUpdate = (req, client) => loadOwnedCase(req.params.caseId, req.user.id, client);

function makeReply(loadCase, guest = false) {
  return async (req, res, next) => {
    try {
      const { content } = req.body || {};
      const clientMessageId = req.get('Idempotency-Key') || req.body?.clientMessageId || req.body?.client_message_id || null;
      if (clientMessageId && !isUuid(clientMessageId)) {
        throw new AppError('clientMessageId must be a valid UUID', 400, 'validation_failed');
      }
      if (typeof content !== 'string' || !content.trim()) {
        throw new AppError('Message content is required', 400, 'validation_failed', { content: 'Message content cannot be empty' });
      }
      const { message, replayed } = await withTransaction(db, async (client) => {
        const caseRow = await loadCase(req, client);
        if (!caseRow) throw new AppError('Support case not found', 404, 'case_not_found');
        return appendCustomerMessage(client, {
          caseRow,
          userId: guest ? null : req.user.id,
          name: guest ? caseRow.guest_name : [req.user.first_name, req.user.last_name].filter(Boolean).join(' ').trim() || null,
          email: guest ? caseRow.guest_email : req.user.email || null,
          content: content.trim().slice(0, 10000),
          clientMessageId,
        });
      }, 'customer_case_reply');
      return res.status(replayed ? 200 : 201).json({ message });
    } catch (err) {
      return next(err);
    }
  };
}

function makeReopen(loadCase) {
  return async (req, res, next) => {
    try {
      const { updated, previousAgentId } = await withTransaction(db, async (client) => {
        const caseRow = await loadCase(req, client);
        if (!caseRow) throw new AppError('Support case not found', 404, 'case_not_found');
        if (!TERMINAL_STATUSES.includes(caseRow.status)) {
          throw new AppError('Only a resolved or closed case can be reopened', 409, 'case_not_terminal');
        }
        return { updated: await reopenCaseRow(client, caseRow), previousAgentId: caseRow.agent_id };
      }, 'customer_case_reopen');
      await notifyOriginalAgent(updated, previousAgentId);
      return res.json({ case: presentCase(updated) });
    } catch (err) {
      return next(err);
    }
  };
}

function makeResolve(loadCase) {
  return async (req, res, next) => {
    try {
      const updated = await withTransaction(db, async (client) => {
        const caseRow = await loadCase(req, client);
        if (!caseRow) throw new AppError('Support case not found', 404, 'case_not_found');
        return resolveCaseRow(client, caseRow);
      }, 'customer_case_resolve');
      return res.json({ case: presentCase(updated) });
    } catch (err) {
      return next(err);
    }
  };
}

exports.replyToMyCase = makeReply(loadMyCaseForUpdate);
exports.reopenMyCase = makeReopen(loadMyCaseForUpdate);
exports.resolveMyCase = makeResolve(loadMyCaseForUpdate);

// ─── GUEST TOKEN SURFACE ─────────────────────────────────────────────
// The emailed case link carries a one-time-shown token; only its hash
// is stored. The token opens exactly one case: thread, reply, reopen,
// resolve. It never lists anything else.

async function loadGuestCase(req, client = db) {
  const token = req.get('X-Case-Token') || req.query?.t || req.body?.token || '';
  if (!token) return null;
  const { rows } = await client.query(
    `SELECT ${CASE_COLUMNS}, agent_id, business_id, guest_name, guest_email
       FROM support_conversations
      WHERE id = $1 AND access_token_hash = $2 ${client === db ? '' : 'FOR UPDATE'}`,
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

exports.replyToGuestCase = makeReply(loadGuestCase, true);
exports.reopenGuestCase = makeReopen(loadGuestCase);
exports.resolveGuestCase = makeResolve(loadGuestCase);

module.exports.hashAccessToken = hashAccessToken;
module.exports.presentCase = presentCase;
