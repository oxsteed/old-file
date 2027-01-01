// server/jobs/supportCaseSlaJob.js
// One Case (Phase 3): the claim-SLA sweeper runs on support cases
// (support_conversations rows carrying a case_number and sla_due_at).
// It used to sweep support_tickets; Phase 1 folded every ticket into
// a case with its sla_due_at and escalation stamp carried over, and
// Phase 3 repointed the remaining ticket writers to the case service,
// so cases are the only queue left to sweep. Phase 4 renamed the
// module, the export, and the job to their case names.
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
// Claim windows are snapshotted by support_sla_policy on each case cycle.

const pool = require('../db');
const logger = require('../utils/logger');
const { withFencedJobLock } = require('./jobLockingService');
const { resolveSupportStaffIds, notifySupportStaff } = require('../services/supportNotificationService');

const JOB_NAME = 'support-case-sla';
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

// The persisted round timestamp identifies the exact breach cycle. Reopens
// restart the claim deadline and clear the escalation stamp; old selected
// rows must never notify or update that new cycle.
const CASE_ELIGIBLE = `status IN ('open','reopened','waiting_for_agent')
  AND linked_type IS DISTINCT FROM 'marketplace_sla_obligation'
  AND agent_id IS NULL
  AND case_number IS NOT NULL
  AND sla_due_at IS NOT NULL
  AND sla_due_at <= NOW()`;
const FIRST_PENDING = `COALESCE(metadata->>'sla_first_notification_pending', 'false') = 'true'`;
const ROUND_AT = `COALESCE(
  (metadata->>'sla_last_reescalated_at')::timestamptz,
  (metadata->>'sla_first_notified_at')::timestamptz,
  sla_escalated_at
)`;
// Canonical UTC with microseconds avoids comparing connection-local TZ
// renderings of the same round when pool connections differ.
const utcToken = (expression) => `to_char((${expression}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const CASE_FIELDS = `id, case_number, priority, created_at, sla_due_at, sla_escalated_at, metadata,
  ${utcToken('sla_due_at')} AS due_token, ${utcToken('sla_escalated_at')} AS escalation_token,
  ${utcToken(ROUND_AT)} AS round_token`;
const SAME_CYCLE = `id = $1
  AND ${CASE_ELIGIBLE}
  AND sla_escalated_at = $2::timestamptz
  AND sla_due_at = $3::timestamptz`;
const REPEAT_DUE = `NOT (${FIRST_PENDING})
  AND ${ROUND_AT} <= NOW() - INTERVAL '${RE_ESCALATION_INTERVAL_HOURS} hours'`;
const isoDate = (value) => value instanceof Date ? value.toISOString() : new Date(value).toISOString();
const sameCycleParams = (row) => [row.id, row.escalation_token, row.due_token];

async function sweepSupportCaseSla(db) {
  const escalated = [];
  const reescalated = [];
  const attemptedFirst = new Set();

  // Recipients are resolved lazily, once per sweep. Resolution itself can
  // await the database, so eligibility is checked AFTER that await.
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

  async function freshRound(row, reescalation) {
    const { rows } = await db.query(
      `SELECT ${CASE_FIELDS} FROM support_conversations
        WHERE ${SAME_CYCLE}
          AND ${reescalation
            ? `${REPEAT_DUE} AND ${ROUND_AT} = $4::timestamptz`
            : FIRST_PENDING}`,
      [...sameCycleParams(row), ...(reescalation ? [row.round_token] : [])],
    );
    return rows[0] || null;
  }

  async function notifyBreach(selected, { reescalation }) {
    const { ids: recipientIds, failed: resolutionFailed } = await getStaffIds();
    if (resolutionFailed) return null;
    const supportCase = await freshRound(selected, reescalation);
    if (!supportCase) return null;

    // Existing repeat keys remain unchanged for old rounds. A newly
    // escalated case stores its pending first round before any delivery,
    // so a failed/partial fan-out retries exactly that same key.
    const roundKey = reescalation
      ? supportCase.metadata?.sla_last_reescalated_at
        || supportCase.metadata?.sla_first_notified_at
        || isoDate(supportCase.sla_escalated_at)
      : isoDate(supportCase.sla_escalated_at);
    if (!recipientIds.length) return null;
    try {
      const result = await notifySupportStaff({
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
        action_url: '/admin/support/chat',
        idempotencyKeyPrefix: `support-case-sla:${supportCase.id}:${reescalation ? 're' : 'first'}:${roundKey}`,
        recipientIds,
        dbClient: db,
        beforeDispatch: async (recipientId) => {
          // Resolution may take time and the selected on-call staff can
          // change. Check current recipient authority, then the exact round.
          const allowed = await resolveSupportStaffIds(db);
          if (!allowed.some((id) => String(id) === String(recipientId))) return false;
          return Boolean(await freshRound(supportCase, reescalation));
        },
      });
      return result?.failed === 0 && result?.notified > 0 ? supportCase : null;
    } catch (err) {
      logger.warn('Support case SLA breach notification failed', { caseId: supportCase.id, error: err.message });
      return null;
    }
  }

  async function deliverFirst(row) {
    attemptedFirst.add(String(row.id));
    const delivered = await notifyBreach(row, { reescalation: false });
    if (!delivered) return;
    // Never stamp a claimed/terminal/reopened case after delivery. Start
    // the cadence at confirmed first delivery (not a failed old attempt).
    await db.query(
      `UPDATE support_conversations
          SET metadata = (COALESCE(metadata, '{}'::jsonb) - 'sla_first_notification_pending')
              || jsonb_build_object('sla_first_notified_at', NOW()),
              updated_at = NOW()
        WHERE ${SAME_CYCLE} AND ${FIRST_PENDING}`,
      sameCycleParams(delivered),
    );
  }

  const { rows } = await db.query(
    `SELECT ${CASE_FIELDS} FROM support_conversations
      WHERE ${CASE_ELIGIBLE} AND sla_escalated_at IS NULL
      ORDER BY sla_due_at ASC LIMIT $1`,
    [BATCH_SIZE],
  );
  for (const supportCase of rows) {
    const newPriority = bumpPriority(supportCase.priority);
    const { rows: stamped } = await db.query(
      `UPDATE support_conversations
          SET sla_escalated_at = NOW(),
              priority = $2,
              metadata = (COALESCE(metadata, '{}'::jsonb)
                - 'sla_last_reescalated_at' - 'sla_first_notified_at') || $3::jsonb,
              updated_at = NOW()
        WHERE id = $1
          AND ${CASE_ELIGIBLE}
          AND sla_escalated_at IS NULL
          AND sla_due_at = $4::timestamptz
          AND priority IS NOT DISTINCT FROM $5
        RETURNING ${CASE_FIELDS}`,
      [supportCase.id, newPriority, JSON.stringify({
        sla_breached_priority: supportCase.priority,
        sla_escalation_count: 1,
        sla_first_notification_pending: true,
      }), supportCase.due_token, supportCase.priority],
    );
    const current = stamped[0];
    if (!current) continue;
    escalated.push({ ...current, priority: supportCase.priority, new_priority: current.priority });
    logger.warn('Support case breached SLA and was escalated', {
      caseId: current.id, caseNumber: current.case_number,
      oldPriority: supportCase.priority, newPriority: current.priority,
    });
    await deliverFirst(current);
  }

  // Only records created by the new pending marker are retried immediately;
  // historical escalations without it retain their established 4h cadence.
  const { rows: pendingFirst } = await db.query(
    `SELECT ${CASE_FIELDS} FROM support_conversations
      WHERE ${CASE_ELIGIBLE}
        AND sla_escalated_at IS NOT NULL AND ${FIRST_PENDING}
        AND NOT (id::text = ANY($1::text[]))
      ORDER BY sla_due_at ASC LIMIT $2`,
    [[...attemptedFirst], BATCH_SIZE],
  );
  for (const row of pendingFirst) await deliverFirst(row);

  const { rows: stale } = await db.query(
    `SELECT ${CASE_FIELDS} FROM support_conversations
      WHERE ${CASE_ELIGIBLE} AND sla_escalated_at IS NOT NULL AND ${REPEAT_DUE}
      ORDER BY sla_due_at ASC LIMIT $1`,
    [BATCH_SIZE],
  );
  for (const supportCase of stale) {
    const delivered = await notifyBreach(supportCase, { reescalation: true });
    if (!delivered) continue;
    const escalationCount = Number(delivered.metadata?.sla_escalation_count || 1) + 1;
    const stampedAt = new Date().toISOString();
    const { rows: stamped } = await db.query(
      `UPDATE support_conversations
          SET metadata = COALESCE(metadata, '{}'::jsonb) || $5::jsonb,
              updated_at = NOW()
        WHERE ${SAME_CYCLE}
          AND ${REPEAT_DUE}
          AND ${ROUND_AT} = $4::timestamptz
        RETURNING ${CASE_FIELDS}`,
      [...sameCycleParams(delivered), delivered.round_token, JSON.stringify({
        sla_last_reescalated_at: stampedAt,
        sla_escalation_count: escalationCount,
      })],
    );
    if (stamped[0]) {
      reescalated.push({ ...stamped[0], new_priority: stamped[0].priority });
      logger.warn('Support case SLA re-escalated while unclaimed', {
        caseId: delivered.id, caseNumber: delivered.case_number, escalationCount,
      });
    }
  }

  // Historical escalation counts reflect committed transitions, but live
  // alerts must describe current work. Re-read all candidate cycles in a
  // single query immediately before the synchronous socket dispatch.
  const breached = [...escalated, ...reescalated];
  if (breached.length) {
    try {
      const socketService = require('../services/socketService');
      const { rows: current } = await db.query(
        `SELECT ${CASE_FIELDS} FROM support_conversations
          WHERE ${CASE_ELIGIBLE} AND sla_escalated_at IS NOT NULL
            AND id::text = ANY($1::text[])`,
        [breached.map((row) => String(row.id))],
      );
      const byId = new Map(current.map((row) => [String(row.id), row]));
      const live = breached.filter((row) => {
        const now = byId.get(String(row.id));
        return now && now.escalation_token === row.escalation_token && now.due_token === row.due_token;
      });
      if (live.length) socketService.broadcastToAdmins('support:case_sla_breach', {
        count: live.length,
        cases: live.map((row) => {
          const now = byId.get(String(row.id));
          return {
            case_id: row.id, case_number: now.case_number,
            old_priority: row.priority, new_priority: now.priority, sla_due_at: now.sla_due_at,
          };
        }),
      });
    } catch (notifyErr) {
      logger.warn('Support SLA breach broadcast failed', { error: notifyErr.message });
    }
  }

  return { escalated: escalated.length, reescalated: reescalated.length };
}

async function runSupportCaseSlaJob(dbClient) {
  const db = dbClient || pool;
  // Item 29: the sweep runs under the fenced job lock (300s TTL for the
  // 15-minute cadence), like the outbox jobs, so two replicas never run
  // the same escalation pass concurrently. A tick that cannot acquire
  // the lock is skipped instead of double-escalating.
  const result = await withFencedJobLock(JOB_NAME, async () => sweepSupportCaseSla(db), 300);
  if (result?.skipped) {
    logger.info('Support case SLA sweep skipped (another instance holds the lock)', { job: JOB_NAME });
    return { escalated: 0, reescalated: 0, skipped: true };
  }
  if (result.escalated > 0 || result.reescalated > 0) {
    logger.info('Support case SLA sweep completed', { ...result, job: JOB_NAME });
  }
  return result;
}

function startSupportCaseSlaJob() {
  const cron = require('node-cron');
  // Item 31: pin the timezone explicitly (America/New_York, the repo
  // convention for ET jobs) instead of running on host-local time.
  cron.schedule(CRON_EXPRESSION, async () => {
    try {
      await runSupportCaseSlaJob();
    } catch (err) {
      logger.error('Support case SLA cron error', { error: err.message });
    }
  }, { timezone: 'America/New_York' });
  logger.info('Support case SLA job scheduled', { cron: CRON_EXPRESSION });
}

module.exports = {
  startSupportCaseSlaJob,
  runSupportCaseSlaJob,
  sweepSupportCaseSla,
  bumpPriority,
  cronExpression: CRON_EXPRESSION,
};
