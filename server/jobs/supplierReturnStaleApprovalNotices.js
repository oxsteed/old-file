// server/jobs/supplierReturnStaleApprovalNotices.js
// G15-B3 (D-906): a stale approved return sits forever when the buyer
// never ships it back — the approval notice tells them they can ship,
// but nothing follows up. This job nudges once, hourly:
//
//   Approved returns whose updated_at (the approval time: nothing else
//   touches the row while it stays approved) is more than STALE_DAYS
//   old and that have never been nudged get one in-app notification
//   (plus push/email per the recipient's prefs) through
//   sendNotification, then the approved_nudge_sent_at stamp makes the
//   job safe to re-run. A failed send leaves the stamp unset so the
//   next hour retries.
//
// Follows the bidDeadlineNotices shape: hourly cron, batched sweep,
// exported runner for tests. The reminder type is registered in
// utils/notificationTypeCatalog.js with localized copy in utils/i18n.js
// (supplier_return_ship_reminder); without the catalog entry the
// title/body would be lost for non-English recipients.
'use strict';

const pool = require('../db');
const logger = require('../utils/logger');
const { sendNotification } = require('../services/notificationService');

const JOB_NAME = 'supplier-return-stale-approval-notices';
const CRON_EXPRESSION = '41 * * * *'; // hourly, offset from bid-deadline-notices (37)
const BATCH_SIZE = 500;
const STALE_DAYS = 7;

async function sweepSupplierReturnStaleApprovalNotices(db) {
  const { rows } = await db.query(
    `SELECT r.id, r.order_id, r.user_id
       FROM order_return_requests r
      WHERE r.status = 'approved'
        AND r.updated_at <= NOW() - ($2 || ' days')::interval
        AND r.approved_nudge_sent_at IS NULL
      ORDER BY r.updated_at ASC
      LIMIT $1`,
    [BATCH_SIZE, String(STALE_DAYS)],
  );
  let notified = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      const result = await sendNotification({
        userId: row.user_id,
        type: 'supplier_return_ship_reminder',
        data: { order_id: row.order_id, return_id: row.id, params: { orderId: row.order_id } },
        action_url: `/marketplace/orders/${row.order_id}`,
        idempotencyKey: `supplier-return-ship-reminder:${row.id}`,
      });
      if (result && result.success === false) {
        throw new Error(result.error || 'send_failed');
      }
      await db.query(
        `UPDATE order_return_requests
            SET approved_nudge_sent_at = NOW()
          WHERE id = $1 AND approved_nudge_sent_at IS NULL`,
        [row.id],
      );
      notified += 1;
    } catch (err) {
      failed += 1;
      logger.warn('Supplier return stale-approval nudge failed', { returnId: row.id, error: err.message });
    }
  }
  return { notified, failed, examined: rows.length };
}

async function runSupplierReturnStaleApprovalNoticesJob(dbClient) {
  const db = dbClient || pool;
  const result = await sweepSupplierReturnStaleApprovalNotices(db);
  if (result.notified > 0 || result.failed > 0) {
    logger.info('Supplier return stale-approval nudge sweep completed', { ...result, job: JOB_NAME });
  }
  return result;
}

function startSupplierReturnStaleApprovalNoticesJob() {
  const cron = require('node-cron');
  cron.schedule(CRON_EXPRESSION, async () => {
    try {
      await runSupplierReturnStaleApprovalNoticesJob();
    } catch (err) {
      logger.error('Supplier return stale-approval notices cron error', { error: err.message });
    }
  });
  logger.info('Supplier return stale-approval notices job scheduled', { cron: CRON_EXPRESSION });
}

module.exports = {
  startSupplierReturnStaleApprovalNoticesJob,
  runSupplierReturnStaleApprovalNoticesJob,
  sweepSupplierReturnStaleApprovalNotices,
  cronExpression: CRON_EXPRESSION,
  staleDays: STALE_DAYS,
};
