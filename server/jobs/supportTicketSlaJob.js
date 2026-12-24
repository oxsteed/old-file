// server/jobs/supportTicketSlaJob.js
// One Case (Phase 3): the claim-SLA sweeper runs on support cases
// (support_conversations rows carrying a case_number and sla_due_at).
// It used to sweep support_tickets; Phase 1 folded every ticket into
// a case with its sla_due_at and escalation stamp carried over, and
// Phase 3 repointed the remaining ticket writers to the case service,
// so cases are the only queue left to sweep. The module and export
// names keep their ticket-era spellings until Phase 4 removes the
// ticket surface entirely.
//
// The sweeper runs every 15 minutes and escalates open, unclaimed
// cases whose SLA deadline (sla_due_at, set at creation from the case
// priority) has passed. Escalation bumps the priority one level,
// stamps sla_escalated_at (so each case escalates once), sends a
// persistent staff notification per breach (item 21), and broadcasts
// to admins; assignment itself stays a human decision via the claim
// flow. A case that stays open and unclaimed re-escalates on a 4-hour
// cadence until it is claimed or resolved, so the breach never goes
// silent after the first alert.
//
// SLA windows (supportCaseService SLA_WINDOW_MS):
//   urgent 1h, high 4h, normal 24h, low 72h.

const pool = require('../db');
const logger = require('../utils/logger');
const { withFencedJobLock } = require('./jobLockingService');
const { resolveSupportStaffIds, notifySupportStaff } = require('../services/supportNotificationService');

const JOB_NAME = 'support-ticket-sla';
const CRON_EXPRESSION = '*/15 * * * *'; // every 15 minutes
const BATCH_SIZE = 200;
// Item 21: an unclaimed breached case re-escalates (and re-notifies)
// every 4 hours until it is claimed or resolved.
const RE_ESCALATION_INTERVAL_HOURS = 4;

const PRIORITY_ORDER = ['low', 'normal', 'high', 'urgent'];

function bumpPriority(priority) {
  const idx = PRIORITY_ORDER.indexOf(priority);
  if (idx === -1 || idx === PRIORITY_ORDER.length - 1) return PRIORITY_ORDER[PRIORITY_ORDER.length - 1];
  return PRIORITY_ORDER[idx + 1];
}

async function sweepSupportTicketSla(db) {
  const escalated = [];
  const reescalated = [];

  // Resolve support staff once per sweep, lazily (only when a breach
  // needs notifying). A resolution failure must never block the
  // escalation itself; the breach is warn-logged and the re-escalation
  // cadence below retries the notification. A successful resolution
  // with zero staff is different: there is nobody to notify, so the
  // round completes instead of retrying every sweep.
  let staffResolution;
  async function getStaffIds() {
    if (staffResolution === undefined) {
      try {
        staffResolution = { ids: await resolveSupportStaffIds(db), failed: false };
      } catch (err) {
        logger.warn('Support case SLA staff resolution failed', { error: err.message });
        staffResolution = { ids: [], failed: true };
      }
    }
    return staffResolution;
  }

  // Persistent admin notification per breach (item 21), via the shared
  // staff fan-out: one in-app row (visible in the notification center),
  // push, and email per staff member, deduped by a per-round
  // idempotency key. Never throws; a failure is reported, never stamped.
  async function notifyBreach(supportCase, roundKey, { reescalation }) {
    const { ids: recipientIds, failed: resolutionFailed } = await getStaffIds();
    if (resolutionFailed) return { notified: 0, failed: 0, skipped: true, resolutionFailed: true };
    if (!recipientIds.length) return { notified: 0, failed: 0, skipped: false };
    try {
      return await notifySupportStaff({
        type: 'support_sla_breach',
        title: 'Support case SLA breached',
        body: reescalation
          ? `Case #${supportCase.case_number} is still unclaimed after breaching its SLA.`
          : `Case #${supportCase.case_number} breached its SLA and is unclaimed.`,
        data: {
          supportCaseId: String(supportCase.id),
          caseNumber: supportCase.case_number,
          escalationRound: roundKey,
          reescalation: Boolean(reescalation),
        },
        action_url: '/admin/support/chat', // the case itself in the staff workspace, not the inbox list
        // D-2747: first breach and re-escalation are distinct rounds
        // with distinct keys; retries of the same round reuse the key
        // and dedupe on delivery_key. (They used to share the
        // escalated_at key, so the 4-hour re-alert was swallowed.)
        idempotencyKeyPrefix: `support-case-sla:${supportCase.id}:${reescalation ? 're' : 'first'}:${roundKey}`,
        recipientIds,
        dbClient: db,
      });
    } catch (err) {
      logger.warn('Support case SLA breach notification failed', {
        caseId: supportCase.id,
        error: err.message,
      });
      return { notified: 0, failed: recipientIds.length };
    }
  }

  const { rows } = await db.query(
    `SELECT id, case_number, priority, created_at, sla_due_at
       FROM support_conversations
      WHERE status = 'open'
        AND agent_id IS NULL
        AND sla_escalated_at IS NULL
        AND case_number IS NOT NULL
        AND sla_due_at IS NOT NULL
        AND sla_due_at <= NOW()
      ORDER BY sla_due_at ASC
      LIMIT $1`,
    [BATCH_SIZE]
  );

  for (const supportCase of rows) {
    const newPriority = bumpPriority(supportCase.priority);
    const escalatedAt = new Date().toISOString();
    const { rowCount } = await db.query(
      `UPDATE support_conversations
          SET sla_escalated_at = NOW(),
              priority = $2,
              metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb,
              updated_at = NOW()
        WHERE id = $1
          AND status = 'open'
          AND agent_id IS NULL
          AND sla_escalated_at IS NULL`,
      [
        supportCase.id,
        newPriority,
        JSON.stringify({
          sla_breached_priority: supportCase.priority,
          sla_escalation_count: 1,
        }),
      ]
    );
    if (rowCount > 0) {
      escalated.push({ ...supportCase, new_priority: newPriority });
      logger.warn('Support case breached SLA and was escalated', {
        caseId: supportCase.id,
        caseNumber: supportCase.case_number,
        oldPriority: supportCase.priority,
        newPriority,
      });
      await notifyBreach({ ...supportCase, new_priority: newPriority }, escalatedAt, { reescalation: false });
    }
  }

  // Re-escalation cadence (item 21): a case that is still open, still
  // unclaimed, and still past due re-notifies every 4 hours. The round
  // key is the last stamped round, so a retry after a failed notify
  // reuses the same idempotency key instead of duplicating the alert.
  const { rows: stale } = await db.query(
    `SELECT id, case_number, priority, created_at, sla_due_at, sla_escalated_at, metadata
       FROM support_conversations
      WHERE status = 'open'
        AND agent_id IS NULL
        AND sla_escalated_at IS NOT NULL
        AND case_number IS NOT NULL
        AND sla_due_at IS NOT NULL
        AND sla_due_at <= NOW()
        AND COALESCE(
          (metadata->>'sla_last_reescalated_at')::timestamptz,
          sla_escalated_at
        ) <= NOW() - INTERVAL '${RE_ESCALATION_INTERVAL_HOURS} hours'
      ORDER BY sla_due_at ASC
      LIMIT $1`,
    [BATCH_SIZE]
  );

  for (const supportCase of stale) {
    const roundKey = supportCase.metadata?.sla_last_reescalated_at
      || (supportCase.sla_escalated_at instanceof Date
        ? supportCase.sla_escalated_at.toISOString()
        : String(supportCase.sla_escalated_at));
    const result = await notifyBreach(supportCase, roundKey, { reescalation: true });
    // Money rule: never mark a round notified on a failed or unknown
    // delivery. The stamp is written only when every recipient was
    // notified (or there was nobody to notify), so a failed round stays
    // eligible for the next sweep.
    if (result.failed === 0 && !result.resolutionFailed) {
      const stampedAt = new Date().toISOString();
      const escalationCount = Number(supportCase.metadata?.sla_escalation_count || 1) + 1;
      const { rowCount } = await db.query(
        `UPDATE support_conversations
            SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb,
                updated_at = NOW()
          WHERE id = $1
            AND status = 'open'
            AND agent_id IS NULL
            AND sla_escalated_at IS NOT NULL
            AND COALESCE(
              (metadata->>'sla_last_reescalated_at')::timestamptz,
              sla_escalated_at
            ) <= NOW() - INTERVAL '${RE_ESCALATION_INTERVAL_HOURS} hours'`,
        [
          supportCase.id,
          JSON.stringify({
            sla_last_reescalated_at: stampedAt,
            sla_escalation_count: escalationCount,
          }),
        ]
      );
      if (rowCount > 0) {
        reescalated.push({ ...supportCase, new_priority: supportCase.priority });
        logger.warn('Support case SLA re-escalated while unclaimed', {
          caseId: supportCase.id,
          caseNumber: supportCase.case_number,
          escalationCount,
        });
      }
    }
  }

  // Notify admins once per sweep (socket broadcast; the persistent
  // per-breach notification above is the durable leg, this is the live
  // nudge for connected admins).
  const breached = [...escalated, ...reescalated];
  if (breached.length > 0) {
    try {
      const socketService = require('../services/socketService');
      socketService.broadcastToAdmins('support:case_sla_breach', {
        count: breached.length,
        cases: breached.map((c) => ({
          case_id: c.id,
          case_number: c.case_number,
          old_priority: c.priority,
          new_priority: c.new_priority,
          sla_due_at: c.sla_due_at,
        })),
      });
    } catch (notifyErr) {
      logger.warn('Support SLA breach broadcast failed', { error: notifyErr.message });
    }
  }

  return { escalated: escalated.length, reescalated: reescalated.length };
}

async function runSupportTicketSlaJob(dbClient) {
  const db = dbClient || pool;
  // Item 29: the sweep runs under the fenced job lock (300s TTL for the
  // 15-minute cadence), like the outbox jobs, so two replicas never run
  // the same escalation pass concurrently. A tick that cannot acquire
  // the lock is skipped instead of double-escalating.
  const result = await withFencedJobLock(JOB_NAME, async () => sweepSupportTicketSla(db), 300);
  if (result?.skipped) {
    logger.info('Support case SLA sweep skipped (another instance holds the lock)', { job: JOB_NAME });
    return { escalated: 0, reescalated: 0, skipped: true };
  }
  if (result.escalated > 0 || result.reescalated > 0) {
    logger.info('Support case SLA sweep completed', { ...result, job: JOB_NAME });
  }
  return result;
}

function startSupportTicketSlaJob() {
  const cron = require('node-cron');
  // Item 31: pin the timezone explicitly (America/New_York, the repo
  // convention for ET jobs) instead of running on host-local time.
  cron.schedule(CRON_EXPRESSION, async () => {
    try {
      await runSupportTicketSlaJob();
    } catch (err) {
      logger.error('Support case SLA cron error', { error: err.message });
    }
  }, { timezone: 'America/New_York' });
  logger.info('Support case SLA job scheduled', { cron: CRON_EXPRESSION });
}

module.exports = {
  startSupportTicketSlaJob,
  runSupportTicketSlaJob,
  sweepSupportTicketSla,
  bumpPriority,
  cronExpression: CRON_EXPRESSION,
};
