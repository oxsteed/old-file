// server/jobs/businessTeamTaskDueNotices.js
// D-1284 (BO-A8/A9): one shared sweeper for business team tasks and
// reminders. Before this slice a task's due date was passive display
// only (the read endpoint computed `overdue` on read): nobody was told
// when a task came due, and the assignee was never told a task had been
// created for them. This job does the due half, hourly:
//
//   Notify once: open tasks and reminders whose due_at passed get one
//   in-app notification (plus push/email per the recipient's prefs)
//   through sendNotification, then the due_notified_at stamp makes the
//   job safe to re-run. No repeated nagging: a stamped row is never
//   selected again, and completing a task removes it from the sweep.
//
// Follows the bidDeadlineNotices shape: hourly cron, batched sweep,
// exported runner for tests. The due type is registered in
// utils/notificationTypeCatalog.js with localized copy in
// utils/businessTeamNotificationTemplates.js (business_task_due); without
// the catalog entry the title/body would be lost for non-English
// recipients. The creation notice lives in
// services/businessTeamReadiness.js createTask (business_task_created_for_you).
'use strict';

const pool = require('../db');
const logger = require('../utils/logger');
const { sendNotification } = require('../services/notificationService');

const JOB_NAME = 'business-team-task-due-notices';
const CRON_EXPRESSION = '41 * * * *'; // hourly, offset from bid-deadline-notices (37)
const BATCH_SIZE = 500;

async function sweepBusinessTeamTaskDueNotices(db) {
  const { rows } = await db.query(
    `SELECT t.id, t.business_id, t.assignee_id, t.title, t.due_at
       FROM business_team_tasks t
      WHERE t.status = 'open'
        AND t.due_at <= NOW()
        AND t.due_notified_at IS NULL
      ORDER BY t.due_at ASC
      LIMIT $1`,
    [BATCH_SIZE],
  );
  let notified = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      const result = await sendNotification({
        userId: row.assignee_id,
        type: 'business_task_due',
        data: {
          params: { title: row.title },
          businessId: row.business_id,
          taskId: row.id,
        },
        action_url: `/business/${row.business_id}/workspace/my-work`,
        idempotencyKey: `business-task-due:${row.id}`,
      });
      if (result?.success !== true) throw new Error(result?.error || result?.reason || 'Notification failed');
      await db.query(
        `UPDATE business_team_tasks
            SET due_notified_at = NOW()
          WHERE id = $1 AND due_notified_at IS NULL`,
        [row.id],
      );
      notified += 1;
    } catch (err) {
      failed += 1;
      logger.warn('Business team task due notice failed', { taskId: row.id, error: err.message });
    }
  }
  return { notified, failed, examined: rows.length };
}

async function runBusinessTeamTaskDueNoticesJob(dbClient) {
  const db = dbClient || pool;
  const result = await sweepBusinessTeamTaskDueNotices(db);
  if (result.notified > 0 || result.failed > 0) {
    logger.info('Business team task due notice sweep completed', { ...result, job: JOB_NAME });
  }
  return result;
}

function startBusinessTeamTaskDueNoticesJob() {
  const cron = require('node-cron');
  cron.schedule(CRON_EXPRESSION, async () => {
    try {
      await runBusinessTeamTaskDueNoticesJob();
    } catch (err) {
      logger.error('Business team task due notices cron error', { error: err.message });
    }
  });
  logger.info('Business team task due notices job scheduled', { cron: CRON_EXPRESSION });
}

module.exports = {
  startBusinessTeamTaskDueNoticesJob,
  runBusinessTeamTaskDueNoticesJob,
  sweepBusinessTeamTaskDueNotices,
  cronExpression: CRON_EXPRESSION,
};
