'use strict';

// Support case seam (2026-12-24): the agent workspace works
// support_conversations while the admin ticket queue and the SLA sweeper
// work support_tickets. The two records for one case were never synced,
// so a case claimed and resolved in the workspace kept breaching its SLA
// as an open, unclaimed ticket (ticket #1001). This service mirrors claim,
// resolution, closure, and reopen across the link in both directions.
//
// Every mirror is fail-soft: a sync failure is logged and never blocks or
// rolls back the primary action the operator just took. Mirrors are also
// idempotent: each UPDATE re-asserts the state it expects to move from,
// so a replay or a race is a no-op instead of an overwrite.

const logger = require('../utils/logger');

async function findLinkedTicketId(db, conversationId) {
  const { rows } = await db.query(
    'SELECT support_ticket_id FROM support_conversations WHERE id = $1',
    [conversationId],
  );
  return rows[0]?.support_ticket_id || null;
}

async function findLinkedConversationId(db, ticketId) {
  const { rows } = await db.query(
    'SELECT id FROM support_conversations WHERE support_ticket_id = $1 ORDER BY created_at ASC LIMIT 1',
    [ticketId],
  );
  return rows[0]?.id || null;
}

function stamp(via, extra = {}) {
  return JSON.stringify({ case_sync_via: via, case_sync_at: new Date().toISOString(), ...extra });
}

// Conversation claimed in the workspace -> claim the linked ticket so the
// SLA sweeper stops treating the case as unclaimed.
async function mirrorConversationClaim(db, conversationId, agentUserId) {
  try {
    const ticketId = await findLinkedTicketId(db, conversationId);
    if (!ticketId || !agentUserId) return { mirrored: false };
    const { rowCount } = await db.query(
      `UPDATE support_tickets
          SET assigned_to = $2, assigned_at = NOW(),
              status = CASE WHEN status = 'open' THEN 'assigned' ELSE status END,
              metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb,
              updated_at = NOW()
        WHERE id = $1
          AND assigned_to IS NULL
          AND status NOT IN ('resolved', 'closed')`,
      [ticketId, agentUserId, stamp('conversation_claim')],
    );
    return { mirrored: rowCount > 0, ticketId };
  } catch (err) {
    logger.warn('supportCaseSync: conversation claim mirror failed', { conversationId, error: err.message });
    return { mirrored: false, failed: true };
  }
}

// Conversation resolved/closed/reopened in the workspace -> move the
// linked ticket the same way, carrying the resolution summary so the
// ticket record states what was done.
async function mirrorConversationStatus(db, conversationId, status, { resolutionSummary = null } = {}) {
  try {
    const ticketId = await findLinkedTicketId(db, conversationId);
    if (!ticketId) return { mirrored: false };
    let result;
    if (status === 'resolved' || status === 'closed') {
      result = await db.query(
        `UPDATE support_tickets
            SET status = $2,
                metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb,
                updated_at = NOW()
          WHERE id = $1 AND status NOT IN ('resolved', 'closed')`,
        [ticketId, status, stamp('conversation_status', { resolution_summary: resolutionSummary || null, closed_via: 'linked_conversation' })],
      );
    } else if (status === 'open' || status === 'reopened') {
      result = await db.query(
        `UPDATE support_tickets
            SET status = 'open', assigned_to = NULL, assigned_at = NULL,
                metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb,
                updated_at = NOW()
          WHERE id = $1 AND status IN ('resolved', 'closed')`,
        [ticketId, stamp('conversation_reopen')],
      );
    } else {
      return { mirrored: false };
    }
    return { mirrored: result.rowCount > 0, ticketId };
  } catch (err) {
    logger.warn('supportCaseSync: conversation status mirror failed', { conversationId, status, error: err.message });
    return { mirrored: false, failed: true };
  }
}

// Ticket claimed in admin -> mark the linked conversation in progress.
// The conversation agent is only set when the admin maps to a support
// agent row; status truth does not depend on that mapping.
async function mirrorTicketClaim(db, ticketId, adminUserId) {
  try {
    const conversationId = await findLinkedConversationId(db, ticketId);
    if (!conversationId) return { mirrored: false };
    const { rows: agentRows } = await db.query(
      'SELECT id FROM support_agents WHERE user_id = $1 LIMIT 1',
      [adminUserId],
    );
    const agentId = agentRows[0]?.id || null;
    const { rowCount } = await db.query(
      `UPDATE support_conversations
          SET status = 'in_progress',
              agent_id = COALESCE(agent_id, $2),
              assigned_at = CASE WHEN agent_id IS NULL AND $2 IS NOT NULL THEN CURRENT_TIMESTAMP ELSE assigned_at END,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND status IN ('open', 'waiting_for_agent', 'waiting_for_customer')`,
      [conversationId, agentId],
    );
    return { mirrored: rowCount > 0, conversationId };
  } catch (err) {
    logger.warn('supportCaseSync: ticket claim mirror failed', { ticketId, error: err.message });
    return { mirrored: false, failed: true };
  }
}

// Ticket resolved/closed/reopened in admin -> move the linked
// conversation the same way, carrying the ticket's resolution summary.
async function mirrorTicketStatus(db, ticketId, status) {
  try {
    const conversationId = await findLinkedConversationId(db, ticketId);
    if (!conversationId) return { mirrored: false };
    let result;
    if (status === 'resolved' || status === 'closed') {
      const { rows } = await db.query(
        "SELECT metadata->>'resolution_summary' AS summary FROM support_tickets WHERE id = $1",
        [ticketId],
      );
      const summary = rows[0]?.summary || null;
      result = await db.query(
        `UPDATE support_conversations
            SET status = $2,
                resolved_at = CASE WHEN $2 = 'resolved' THEN CURRENT_TIMESTAMP ELSE resolved_at END,
                closed_at = CASE WHEN $2 = 'closed' THEN CURRENT_TIMESTAMP ELSE closed_at END,
                resolution_status = 'resolved',
                resolution_summary = COALESCE(NULLIF($3, ''), resolution_summary),
                updated_at = CURRENT_TIMESTAMP
          WHERE id = $1 AND status NOT IN ('resolved', 'closed')`,
        [conversationId, status, summary || ''],
      );
    } else if (status === 'open') {
      result = await db.query(
        `UPDATE support_conversations
            SET status = 'open', resolved_at = NULL, closed_at = NULL,
                resolution_status = NULL, resolution_summary = NULL,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = $1 AND status IN ('resolved', 'closed')`,
        [conversationId],
      );
    } else {
      return { mirrored: false };
    }
    return { mirrored: result.rowCount > 0, conversationId };
  } catch (err) {
    logger.warn('supportCaseSync: ticket status mirror failed', { ticketId, status, error: err.message });
    return { mirrored: false, failed: true };
  }
}

module.exports = {
  findLinkedTicketId,
  findLinkedConversationId,
  mirrorConversationClaim,
  mirrorConversationStatus,
  mirrorTicketClaim,
  mirrorTicketStatus,
};
