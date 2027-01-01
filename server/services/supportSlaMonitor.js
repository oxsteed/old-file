'use strict';

const pool = require('../db');
const { createHash } = require('crypto');
const WebSocketService = require('./websocketService');
const { sendNotification } = require('./notificationService');
const logger = require('../utils/logger');
const { TERMINAL_CONVERSATION_STATUS_SQL } = require('./supportConversationTerminal');

const ADVISORY_LOCK_KEY = 379;
const ADVISORY_LOCK_SCOPE = 3;
const BATCH_SIZE = 100;

// Use the same live predicates at selection, dispatch and acknowledgement.
// Completed late responses are still historical breaches; terminal cases
// are excluded from live alerts without erasing their reporting fields.
const ACTIVE = `sc.status NOT IN (${TERMINAL_CONVERSATION_STATUS_SQL}) AND sc.status <> 'pending_verification' AND sc.linked_type IS DISTINCT FROM 'marketplace_sla_obligation'`;
const FIRST_RESPONSE_BREACH = `(
  COALESCE(sc.sla_first_response_breached, FALSE) = FALSE
  AND sc.sla_first_response_target IS NOT NULL
  AND (
    (sc.first_response_at IS NOT NULL AND sc.first_response_at > sc.sla_first_response_target)
    OR (sc.first_response_at IS NULL AND sc.sla_first_response_target < (NOW() AT TIME ZONE 'UTC'))
  )
)`;
const RESOLUTION_BREACH = `(
  COALESCE(sc.sla_resolution_breached, FALSE) = FALSE
  AND sc.sla_resolution_target IS NOT NULL
  AND (
    (sc.resolved_at IS NOT NULL AND sc.resolved_at > sc.sla_resolution_target)
    OR (sc.resolved_at IS NULL AND sc.sla_resolution_target < (NOW() AT TIME ZONE 'UTC'))
  )
)`;
const ELIGIBLE = `${ACTIVE} AND (${FIRST_RESPONSE_BREACH} OR ${RESOLUTION_BREACH})`;
// A retry can run on a different pool/worker timezone. Preserve exact
// microseconds while canonicalizing the timestamp used in delivery keys.
const utcToken = (expression) => `to_char((${expression}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
// The response/resolution targets in migration 139 are UTC wall-clock
// TIMESTAMPs (not timezone-aware). Do not reinterpret them in the session zone.
const wallClockToken = (expression) => `to_char(${expression}, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const BREACH_SELECT = `SELECT sc.id, sc.business_id, sc.agent_id, sc.subject, sc.priority,
  ${FIRST_RESPONSE_BREACH} AS first_response_breach,
  ${RESOLUTION_BREACH} AS resolution_breach,
  sa.user_id AS agent_user_id,
  ${wallClockToken('sc.assigned_at')} AS assignment_token,
  ${utcToken('sc.reopened_at')} AS reopen_token,
  ${wallClockToken('sc.sla_first_response_target')} AS first_target_token,
  ${wallClockToken('sc.sla_resolution_target')} AS resolution_target_token
  FROM support_conversations sc LEFT JOIN support_agents sa ON sa.id = sc.agent_id`;

function deliveryKey(row, firstResponseBreach, resolutionBreach) {
  // Notification and push delivery keys are globally unique, not scoped
  // to user ID. Reassignment must not dedupe against the previous agent.
  // Scope retries to the recipient, assignment and exact breach cycle.
  const scope = createHash('sha256').update(JSON.stringify([
    row.agent_user_id, row.agent_id, row.assignment_token, row.reopen_token,
    firstResponseBreach ? row.first_target_token : null,
    resolutionBreach ? row.resolution_target_token : null,
  ])).digest('hex').slice(0, 32);
  return `support-sla-breach:${row.id}:fr${firstResponseBreach ? 1 : 0}:res${resolutionBreach ? 1 : 0}:${scope}`;
}

/**
 * Mark newly overdue support conversations once per interval. The advisory
 * lock keeps multiple app/worker replicas from emitting duplicate alerts.
 *
 * Item 48: the breach flags used to be marked in the same CTE that
 * selected the batch, before any notification ran, so a mid-loop throw
 * permanently lost the remaining breaches. The flags are now marked per
 * row only after that row's notify succeeds; a failed row stays eligible
 * for the next interval and never blocks later rows.
 */
async function runSupportSlaMonitor() {
  const client = await pool.connect();
  let locked = false;
  try {
    locked = Boolean((await client.query(
      'SELECT pg_try_advisory_lock($1, $2) AS locked',
      [ADVISORY_LOCK_KEY, ADVISORY_LOCK_SCOPE]
    )).rows[0]?.locked);
    if (!locked) return { locked: false, updated: 0 };

    const { rows } = await client.query(
      `${BREACH_SELECT} WHERE ${ELIGIBLE} AND sa.user_id IS NOT NULL
        ORDER BY sc.updated_at ASC LIMIT ${BATCH_SIZE}`,
      [],
    );

    let marked = 0;
    for (const selected of rows) {
      try {
        // A selection is not a delivery authority. Re-read under the same
        // live eligibility rules, including assignment and breach type.
        const { rows: current } = await client.query(
          `${BREACH_SELECT} WHERE sc.id = $1 AND ${ELIGIBLE}`,
          [selected.id],
        );
        const row = current[0];
        if (!row || row.reopen_token !== selected.reopen_token) continue;
        const firstResponseBreach = Boolean(row.first_response_breach);
        const resolutionBreach = Boolean(row.resolution_breach);
        const payload = {
          conversationId: row.id,
          businessId: row.business_id,
          agentId: row.agent_id,
          priority: row.priority,
          firstResponseBreach,
          resolutionBreach,
        };
        // An unassigned case has no authorized assigned recipient. The claim
        // sweeper handles its staff alert; do not acknowledge this distinct
        // first-response/resolution alert until actual durable delivery.
        if (!row.agent_user_id) continue;
        WebSocketService.broadcastToAdmins('support:sla-breached', payload);

        if (row.agent_user_id) {
          const result = await sendNotification({
            userId: row.agent_user_id,
            type: 'support_conversation_sla_breach',
            title: 'Support SLA breached',
            body: `${firstResponseBreach ? 'First response' : 'Resolution'} SLA breached for ${row.subject || 'a support conversation'}.`,
            data: { conversationId: row.id, priority: row.priority },
            action_url: '/admin/support/chat',
            idempotencyKey: deliveryKey(row, firstResponseBreach, resolutionBreach),
            beforeDispatch: async () => {
              const { rows: live } = await client.query(
                `${BREACH_SELECT} WHERE sc.id = $1 AND ${ELIGIBLE}`, [row.id],
              );
              const next = live[0];
              return Boolean(next
                && next.agent_id === row.agent_id && next.agent_user_id === row.agent_user_id
                && next.business_id === row.business_id
                && next.assignment_token === row.assignment_token && next.reopen_token === row.reopen_token
                && (!firstResponseBreach || (next.first_response_breach && next.first_target_token === row.first_target_token))
                && (!resolutionBreach || (next.resolution_breach && next.resolution_target_token === row.resolution_target_token)));
            },
          });
          if (!result?.success || !Object.values(result.delivered || {}).some(Boolean)) {
            throw new Error('Support SLA breach notification was not delivered');
          }
        }

        // No slow external call is held under a row transaction. An
        // assignment, terminal transition, reopen, or changed SLA target
        // during delivery prevents acknowledging the old recipient/cycle.
        // Newly overdue kinds not sent in this pass remain unmarked.
        const result = await client.query(
          `UPDATE support_conversations sc
              SET sla_first_response_breached = CASE
                    WHEN $2 THEN TRUE ELSE sc.sla_first_response_breached END,
                  sla_resolution_breached = CASE
                    WHEN $3 THEN TRUE ELSE sc.sla_resolution_breached END,
                  updated_at = NOW()
            WHERE sc.id = $1 AND ${ACTIVE}
              AND sc.agent_id IS NOT DISTINCT FROM $4
              AND sc.business_id IS NOT DISTINCT FROM $5
              AND (SELECT sa.user_id FROM support_agents sa WHERE sa.id = sc.agent_id) IS NOT DISTINCT FROM $6
              AND sc.assigned_at IS NOT DISTINCT FROM $7::timestamp
              AND sc.reopened_at IS NOT DISTINCT FROM $8::timestamptz
              AND (NOT $2 OR (sc.sla_first_response_target = $9::timestamp AND ${FIRST_RESPONSE_BREACH}))
              AND (NOT $3 OR (sc.sla_resolution_target = $10::timestamp AND ${RESOLUTION_BREACH}))`,
          [row.id, firstResponseBreach, resolutionBreach, row.agent_id, row.business_id,
            row.agent_user_id, row.assignment_token, row.reopen_token,
            row.first_target_token, row.resolution_target_token],
        );
        marked += result.rowCount || 0;
      } catch (rowError) {
        logger.warn('Support SLA breach notification failed for a conversation', {
          conversationId: selected.id,
          error: rowError.message,
        });
      }
    }

    return { locked: true, updated: marked };
  } catch (error) {
    logger.error('Support SLA monitor failed', { error: error.message });
    throw error;
  } finally {
    try {
      if (locked) await client.query(
        'SELECT pg_advisory_unlock($1, $2)',
        [ADVISORY_LOCK_KEY, ADVISORY_LOCK_SCOPE]
      );
    } finally {
      client.release();
    }
  }
}

module.exports = { runSupportSlaMonitor };
