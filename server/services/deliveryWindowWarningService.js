// server/services/deliveryWindowWarningService.js
// Group 9 Slice C (item 463): proactive time-window warnings for the
// assigned driver.
//
// Windows were stored and displayed, and rescheduling validated them,
// but nothing warned the driver when a window was closing or had passed
// without the stop completing. This sweep runs every 15 minutes over
// active assigned jobs: for each pending stop it sends the driver one
// in-app notification when the window is closing (within
// WINDOW_CLOSING_MINUTES, D-69) and one more if the window passes
// uncompleted. Each warning is stamped on the stop row, so a re-run
// never repeats it and a failed send retries on the next run (its stamp
// is still NULL). Warn-only: the sweep never cancels, reschedules, or
// otherwise changes a job or a stop.
'use strict';

const { loadJobStops, ensureJobStops, computeWindowWarnings, ACTIVE_STATUSES } = require('./deliveryJobStopsService');

const BATCH_SIZE = 500;
const { withTransaction }=require('../utils/transaction');

async function sweepDeliveryWindowWarnings(db, { now = new Date(), send = null } = {}) {
  const sender = send || require('./notificationService').sendNotification;
  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
  const { rows: jobs } = await db.query(
    `SELECT * FROM delivery_jobs
      WHERE status = ANY($1::local_delivery_status[])
        AND (helper_user_id IS NOT NULL OR internal_driver_user_id IS NOT NULL)
      AND (EXISTS (SELECT 1 FROM delivery_job_stops s WHERE s.delivery_job_id=delivery_jobs.id AND s.status='pending' AND ((s.window_end <= $3::timestamptz AND (s.window_expired_notice_sent_at IS NULL OR s.window_expired_notice_recipient_id IS DISTINCT FROM COALESCE(delivery_jobs.helper_user_id,delivery_jobs.internal_driver_user_id))) OR (s.window_end > $3::timestamptz AND s.window_end <= $3::timestamptz+interval '60 minutes' AND (s.window_closing_notice_sent_at IS NULL OR s.window_closing_notice_recipient_id IS DISTINCT FROM COALESCE(delivery_jobs.helper_user_id,delivery_jobs.internal_driver_user_id))))) OR (NOT EXISTS (SELECT 1 FROM delivery_job_stops s WHERE s.delivery_job_id=delivery_jobs.id) AND (pickup_window_end <= $3::timestamptz+interval '60 minutes' OR delivery_window_end <= $3::timestamptz+interval '60 minutes')))
      ORDER BY updated_at ASC,id
      LIMIT $2`,
    [ACTIVE_STATUSES, BATCH_SIZE,new Date(nowMs).toISOString()],
  );
  let closing = 0;
  let expired = 0;
  let failed = 0;
  for (const job of jobs) {
    const driverId = job.helper_user_id || job.internal_driver_user_id;
    try {
      // Jobs created before the stops migration (or inserted directly)
      // have no stop rows: materialize their two legacy stops first so
      // the warning stamps have a row to land on.
      const stops=await withTransaction(db,async client=>{
        const {rows:[current]}=await client.query('SELECT * FROM delivery_jobs WHERE id=$1 AND status=ANY($2::local_delivery_status[]) AND COALESCE(helper_user_id,internal_driver_user_id)=$3 FOR UPDATE',[job.id,ACTIVE_STATUSES,driverId]);
        if(!current)return [];
        await ensureJobStops(client,current);
        return loadJobStops(client,current);
      },'delivery-window-materialization');
      const warnings = computeWindowWarnings(stops, new Date(nowMs));
      for (const warning of warnings) {
        const outcome = await withTransaction(db,async db => {
        const {rows:jobLock}=await db.query('SELECT id FROM delivery_jobs WHERE id=$1 AND status=ANY($2::local_delivery_status[]) AND COALESCE(helper_user_id,internal_driver_user_id)=$3 FOR UPDATE',[job.id,ACTIVE_STATUSES,driverId]);
        if(!jobLock.length)return null;
        const stampColumn = warning.kind === 'closing'
          ? 'window_closing_notice_sent_at'
          : 'window_expired_notice_sent_at';
        const recipientColumn=warning.kind==='closing'?'window_closing_notice_recipient_id':'window_expired_notice_recipient_id';
        const { rows: pending } = await db.query(
          `SELECT s.id, s.stop_type, s.stop_order, s.window_end,s.window_end::text AS window_revision
             FROM delivery_job_stops s JOIN delivery_jobs j ON j.id=s.delivery_job_id
            WHERE s.id = $1 AND (s.${stampColumn} IS NULL OR s.${recipientColumn} IS DISTINCT FROM $3) AND s.status='pending' AND j.status=ANY($2::local_delivery_status[]) AND COALESCE(j.helper_user_id,j.internal_driver_user_id)=$3 AND date_trunc('milliseconds',s.window_end)=$4::timestamptz FOR UPDATE OF s`,
          [warning.stopId,ACTIVE_STATUSES,driverId,warning.windowEnd],
        );
        if (!pending[0]) return null;
        const stop = pending[0];
        const when = warning.kind === 'closing'
          ? `closes in ${warning.minutesUntilEnd} minute${warning.minutesUntilEnd === 1 ? '' : 's'}`
          : `passed ${warning.minutesOverdue} minute${warning.minutesOverdue === 1 ? '' : 's'} ago`;
        const stopLabel = stop.stop_type === 'pickup' ? 'Pickup' : 'Drop-off';
        const delivered = await sender({
          userId: driverId,
          type: 'delivery_window_warning',
          title: warning.kind === 'closing'
            ? `Delivery window closing: ${job.reference}`
            : `Delivery window passed: ${job.reference}`,
          body: warning.kind === 'closing'
            ? `${stopLabel} stop ${stop.stop_order} of delivery ${job.reference} ${when}. The stop is not complete yet.`
            : `${stopLabel} stop ${stop.stop_order} of delivery ${job.reference} ${when} and the stop is not complete yet. No change was made to the job.`,
          data: { deliveryJobId: job.id, reference: job.reference, stopId: stop.id, kind: warning.kind },
          action_url: `/delivery/jobs/${job.id}`,
          idempotencyKey:`delivery-window:${stop.id}:${warning.kind}:${driverId}:${stop.window_revision}`,
        });
        if(delivered?.success !== true)return false;
        const { rowCount } = await db.query(
          `UPDATE delivery_job_stops SET ${stampColumn} = NOW(), ${recipientColumn}=$3, updated_at = NOW()
            WHERE id = $1 AND (${stampColumn} IS NULL OR ${recipientColumn} IS DISTINCT FROM $3) AND status='pending' AND EXISTS (SELECT 1 FROM delivery_jobs j WHERE j.id=delivery_job_stops.delivery_job_id AND j.status=ANY($2::local_delivery_status[]) AND COALESCE(j.helper_user_id,j.internal_driver_user_id)=$3) AND window_end=$4::timestamptz`,
          [stop.id,ACTIVE_STATUSES,driverId,stop.window_revision],
        );
        return rowCount>0;
        },'delivery_window_warning');
        if(outcome===false) failed++;
        else if(outcome===true) {if(warning.kind==='closing')closing++;else expired++;}
      }
    } catch (err) {
      failed += 1;
    }
  }
  return { closing, expired, failed, examined: jobs.length };
}

module.exports = { sweepDeliveryWindowWarnings };
