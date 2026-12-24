'use strict';

const db = require('../db');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const { logAdminAction } = require('./auditService');
const { SLA_WINDOW_MS } = require('./supportCaseService');

// One Door, One Case: the lifecycle runs on cases, in the case status
// vocabulary. Phase 4 renamed the module from its ticket-era name;
// the exported function keeps the transitionTicket name because its
// callers pass case ids under the ticket-era parameter vocabulary.
const TRANSITIONS = {
  open: new Set(['in_progress', 'waiting_for_customer', 'resolved']),
  in_progress: new Set(['waiting_for_customer', 'resolved', 'closed']),
  waiting_for_customer: new Set(['in_progress', 'resolved', 'closed']),
  resolved: new Set(['closed', 'open']),
  closed: new Set(['open']),
};

const EVIDENCE_FIELDS = [
  ['resolutionSummary', 'resolution_summary'],
  ['moneyReference', 'money_reference'],
  ['rootCause', 'root_cause'],
];

function normalizedEvidence(closureEvidence) {
  if (!closureEvidence) return null;
  const normalized = {};
  for (const [camel, snake] of EVIDENCE_FIELDS) {
    const value = closureEvidence[camel];
    normalized[snake] = value ? String(value).trim() || null : null;
  }
  return normalized;
}

function existingEvidence(metadata) {
  const existing = {};
  for (const [, snake] of EVIDENCE_FIELDS) {
    const value = metadata?.[snake];
    existing[snake] = value ? String(value).trim() || null : null;
  }
  return existing;
}

// SWEEP2-1: closureEvidence ({ resolutionSummary, moneyReference,
// rootCause }) is stamped onto the ticket metadata inside this same
// transaction, so a queue close can never land the status change and
// silently lose the evidence (root_cause included) to a failed
// follow-up write.
//
// ADMIN-NEW-2: a replay (already at the target status) used to stamp
// new evidence over the old values and return before the ticket event
// and admin audit writes, so closure evidence was mutable after the
// fact with no trail. Now, on an already resolved or closed ticket:
// evidence identical to what is recorded is an idempotent no-op;
// evidence that only fills missing fields stamps with a ticket event
// and an admin audit row (before/after); evidence that differs from a
// recorded value is refused, so changing closure evidence requires a
// reopen (itself audited) and a fresh close.
async function transitionTicket({ ticketId, actor, status, ownerOnly = false, req, closureEvidence = null }) {
  if (!actor?.id) throw new AppError('Authentication required', 401, 'authentication_required');
  if (!ownerOnly && !['admin', 'super_admin'].includes(actor.role)) {
    throw new AppError('Admin access required', 403, 'admin_required');
  }
  if (!Object.hasOwn(TRANSITIONS, status) || (ownerOnly && status !== 'open')) {
    throw new AppError('Invalid ticket status', 400, 'invalid_ticket_status');
  }
  return withTransaction(db, async client => {
    const { rows: [before] } = await client.query(
      `SELECT t.*, t.customer_id AS user_id, t.case_number AS ticket_number, u.preferred_language
         FROM support_conversations t LEFT JOIN users u ON u.id = t.customer_id
        WHERE t.id = $1 ${ownerOnly ? 'AND t.customer_id = $2' : ''}
        FOR UPDATE OF t`, ownerOnly ? [ticketId, actor.id] : [ticketId],
    );
    if (!before) throw new AppError('Ticket not found', 404, 'ticket_not_found');
    if (ownerOnly && !['resolved', 'closed'].includes(before.status)) {
      throw new AppError('Only resolved or closed tickets can be reopened.', 409, 'ticket_not_reopenable');
    }
    const proposed = normalizedEvidence(closureEvidence);
    const recorded = existingEvidence(before.metadata);
    const alreadyClosedOut = ['resolved', 'closed'].includes(before.status);
    // Which proposed fields would actually change the recorded evidence:
    // a non-empty proposal over an empty recorded value fills a gap; a
    // non-empty proposal that differs from a recorded value conflicts
    // once the ticket is resolved or closed.
    const fillsGap = proposed
      ? EVIDENCE_FIELDS.some(([, snake]) => proposed[snake] && !recorded[snake])
      : false;
    if (proposed && alreadyClosedOut) {
      const conflicts = EVIDENCE_FIELDS.some(([, snake]) => (
        proposed[snake] && recorded[snake] && proposed[snake] !== recorded[snake]
      ));
      if (conflicts) {
        throw new AppError(
          'This ticket already has closure evidence recorded. Reopen it before changing the resolution summary, root cause, or money reference.',
          409, 'ticket_closure_evidence_conflict',
        );
      }
    }
    const stampEvidence = async () => {
      if (!proposed) return null;
      const { rows: [stamped] } = await client.query(
        `UPDATE support_conversations
            SET metadata = COALESCE(metadata, '{}'::jsonb)
              || jsonb_build_object(
                   'resolution_summary', COALESCE($2, metadata->>'resolution_summary'),
                   'money_reference', COALESCE($3, metadata->>'money_reference'),
                   'root_cause', COALESCE($4, metadata->>'root_cause'))
          WHERE id = $1
          RETURNING *`,
        [ticketId, proposed.resolution_summary, proposed.money_reference, proposed.root_cause],
      );
      return stamped || null;
    };
    if (before.status === status) {
      // Idempotent replay: no evidence, or evidence that is already
      // fully recorded, writes nothing. A gap-filling stamp is a real
      // change, so it gets the ticket event and admin audit row the
      // old replay path skipped.
      if (!proposed || !fillsGap) {
        return { ticket: before, replayed: true };
      }
      const stamped = await stampEvidence();
      const finalTicket = stamped || before;
      const { rows: [event] } = await client.query(
        `INSERT INTO support_conversation_lifecycle_events (conversation_id, status_from, status_to, changed_by, change_reason)
         VALUES ($1, $2, $2, $3, 'closure_evidence_stamped') RETURNING id`,
        [ticketId, before.status, actor.id],
      );
      if (!ownerOnly) await logAdminAction({
        client, adminId: actor.id, action: 'support_ticket_closure_evidence_stamped',
        targetType: 'support_ticket', targetId: ticketId,
        before: { status: before.status, ...recorded },
        after: { status, ...existingEvidence(finalTicket.metadata) },
        req, throwOnError: true,
      });
      return {
        ticket: { ...finalTicket, preferred_language: before.preferred_language },
        eventId: event.id, replayed: true,
      };
    }
    if (!TRANSITIONS[before.status]?.has(status)) {
      throw new AppError('This ticket status change is not allowed.', 409, 'invalid_status_transition');
    }
    // Reopen (approved semantics): the case returns to the shared
    // queue unassigned and the claim clock restarts, matching
    // supportCasesController.reopenCaseRow.
    const reopening = status === 'open' && ['resolved', 'closed'].includes(before.status);
    const slaDueAt = reopening
      ? new Date(Date.now() + (SLA_WINDOW_MS[before.priority] || SLA_WINDOW_MS.normal))
      : null;
    const { rows: [ticket] } = await client.query(
      `UPDATE support_conversations SET status = $2::text, updated_at = now(),
         resolved_at = CASE WHEN $2::text = 'resolved' THEN now() WHEN $2::text = 'open' THEN NULL ELSE resolved_at END,
         closed_at = CASE WHEN $2::text = 'closed' THEN now() WHEN $2::text = 'open' THEN NULL ELSE closed_at END,
         agent_id = CASE WHEN $4::boolean THEN NULL ELSE agent_id END,
         assigned_at = CASE WHEN $4::boolean THEN NULL ELSE assigned_at END,
         reopened_at = CASE WHEN $4::boolean THEN now() ELSE reopened_at END,
         sla_escalated_at = CASE WHEN $4::boolean THEN NULL ELSE sla_escalated_at END,
         sla_due_at = CASE WHEN $4::boolean THEN $5::timestamptz ELSE sla_due_at END
       WHERE id = $1 AND status = $3
       RETURNING *, customer_id AS user_id, case_number AS ticket_number`, [ticketId, status, before.status, reopening, slaDueAt],
    );
    if (!ticket) throw new AppError('Ticket changed during update', 409, 'ticket_state_conflict');
    const stamped = await stampEvidence();
    const finalTicket = stamped || ticket;
    const reopened = status === 'open' && ['resolved', 'closed'].includes(before.status);
    const { rows: [event] } = await client.query(
      `INSERT INTO support_conversation_lifecycle_events (conversation_id, status_from, status_to, changed_by, change_reason)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [ticketId, before.status, status, actor.id, reopened ? 'reopened' : 'status_changed'],
    );
    if (!ownerOnly) await logAdminAction({
      client, adminId: actor.id, action: reopened ? 'support_ticket_reopened' : 'support_ticket_status_changed',
      targetType: 'support_ticket', targetId: ticketId, before: { status: before.status },
      after: proposed
        ? { status, ...existingEvidence(finalTicket.metadata) }
        : { status }, req, throwOnError: true,
    });
    return { ticket: { ...finalTicket, preferred_language: before.preferred_language }, eventId: event.id, replayed: false };
  }, 'support_ticket_transition');
}

module.exports = { transitionTicket };
