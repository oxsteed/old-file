'use strict';

// server/jobs/plannedNeedJobExpiryJob.js
// G1R3-B2 (decision D-2117): a published job that came from a planned
// need and simply expires never terminal-transitioned. Expiry was
// derived on read, so the job stayed stored as published (still
// server-biddable), the need stayed published, and its Credit hold
// stayed reserved until the customer happened to cancel by hand.
//
// This hourly fenced sweep closes that leg, narrowly: only expired
// open jobs (published/matched/negotiating, no helper assigned) that a
// still-published planned need points at. Each job ends through the
// shared cancellation core as a system_posting_expiry actor, which
// revalidates expiry, assignment, accepted bids, and live payments
// under its own transaction, rejects open bids, cancels appointments,
// and releases the need hold through the existing terminal release
// path. Release-only: no new money movement. A job with a live payment
// hold is never auto-cancelled; it is raised as a reconciliation
// exception for an operator, mirroring the accepted-job expiry sweep.
// Ordinary expired postings without a planned need are out of scope:
// no hold is stranded on them, and sweeping them is a broader product
// call than this finding.

const pool = require('../db');
const logger = require('../utils/logger');
const { sendNotification } = require('../services/notificationService');
const { cancelJobTransaction, finalizeJobCancellation } = require('../services/jobCancellationService');
const { withFencedJobLock } = require('./jobLockingService');

const JOB_NAME = 'planned-need-job-expiry';
const CRON_EXPRESSION = '15 * * * *'; // hourly, offset from accepted-job expiry
const BATCH_SIZE = 200;

async function notifyOwner(job) {
  return sendNotification({
    userId: job.client_id,
    type: 'planned_need_job_expired',
    title: 'Your planned job posting expired',
    body: `The posting for "${job.title || 'your planned need'}" expired before a helper was hired. Any Credit held for it was released, and the need is paused so you can review, re-fund, or cancel it.`,
    data: {
      job_id: job.id,
      planned_need_id: job.planned_need_id || null,
      params: { title: job.title || '' },
    },
    action_url: `/jobs/${job.id}`,
    idempotencyKey: `planned-need-job-expired:${job.id}:${job.client_id}`,
  });
}

async function sweepExpiredPlannedNeedJobs(db, deps = {}) {
  const cancelJob = deps.cancelJob || cancelJobTransaction;
  const finalize = deps.finalize || finalizeJobCancellation;
  const notify = deps.notifyOwner || notifyOwner;
  const fence = deps.fence || null;
  const result = { expired: 0, held: 0, failed: 0, notificationErrors: 0 };

  const { rows: staleJobs } = await db.query(
    `SELECT j.id, j.title, j.client_id, j.expires_at, pn.id AS planned_need_id
       FROM jobs j
       JOIN planned_needs pn
         ON pn.published_job_id = j.id AND pn.status = 'published'
      WHERE j.status IN ('published', 'matched', 'negotiating')
        AND j.expires_at IS NOT NULL
        AND j.expires_at <= NOW()
        AND j.deleted_at IS NULL
        AND j.assigned_helper_id IS NULL
      ORDER BY j.expires_at
      LIMIT $1`,
    [BATCH_SIZE]
  );

  for (const job of staleJobs) {
    try {
      if (fence) fence.assertActive();
      const cancelled = await cancelJob({
        jobId: job.id,
        actorId: null,
        actorKind: 'system_posting_expiry',
        reason: 'posting_expired',
      });
      await finalize(cancelled);
      result.expired += 1;
    } catch (err) {
      if (err.code === 'pending_payments') {
        result.held += 1;
        // Sweep LOW (2026-12-14 slice C): recording the exception must
        // never abort the rest of the batch. A failure here is logged
        // and the next hourly run retries the same job; no money moves
        // either way.
        try {
          const recordException = deps.recordException
            || require('../services/reconciliationExceptions').recordException;
          await recordException({
            domain: 'payment_refund',
            referenceId: `expired_planned_need_job:${job.id}`,
            severity: 'warning',
            summary: `Planned-need job ${job.id} expired before a hire and holds a live payment. Release or refund it, then cancel the job so the need hold can release.`,
            details: { job_id: job.id, planned_need_id: job.planned_need_id || null, expires_at: job.expires_at },
          });
        } catch (recordErr) {
          result.exceptionErrors = (result.exceptionErrors || 0) + 1;
          logger.error('Failed to record planned-need job expiry exception', {
            jobId: job.id, error: recordErr.message,
          });
        }
      } else if (err.code === 'state_conflict') {
        // Hired, cancelled, or otherwise transitioned concurrently:
        // the guarded cancel refused and nothing was released twice.
      } else {
        result.failed += 1;
        logger.error('Failed to expire planned-need job', { jobId: job.id, error: err.message });
      }
    }
  }

  const {rows: pendingNotices}=await db.query(`SELECT id,title,client_id,planned_expiry_notice_need_id AS planned_need_id
     FROM jobs WHERE planned_expiry_notice_pending AND status='cancelled' AND cancellation_reason='posting_expired'
     ORDER BY cancelled_at,id LIMIT $1`,[BATCH_SIZE]);
  for(const job of pendingNotices){
    try{
      const delivered=await notify(job);
      if(delivered?.success!==true)throw new Error('notification not acknowledged');
      await db.query('UPDATE jobs SET planned_expiry_notice_pending=FALSE WHERE id=$1 AND planned_expiry_notice_pending',[job.id]);
    }catch(err){
      result.notificationErrors++;
      logger.warn('Planned-need job expiry owner notice failed',{jobId:job.id,error:err.message});
    }
  }
  if (result.failed > 0 && result.failed === staleJobs.length) {
    throw new Error(`Planned-need job expiry failed for all ${result.failed} due job(s)`);
  }
  return result;
}

async function runPlannedNeedJobExpiryJob(db = pool) {
  let result = { locked: false };
  await withFencedJobLock(JOB_NAME, async (fence) => {
    fence.assertActive();
    result = { locked: true, ...(await sweepExpiredPlannedNeedJobs(db, { fence })) };
  }, 900, { throwOnError: true });
  logger.info('Planned-need job expiry run finished', result);
  return result;
}

function startPlannedNeedJobExpiryJob() {
  const cron = require('node-cron');
  cron.schedule(CRON_EXPRESSION, async () => {
    try {
      await runPlannedNeedJobExpiryJob();
    } catch (err) {
      logger.error('Planned-need job expiry cron error', { error: err.message });
    }
  });
  logger.info('Planned-need job expiry job scheduled', { cron: CRON_EXPRESSION });
}

module.exports = {
  startPlannedNeedJobExpiryJob,
  runPlannedNeedJobExpiryJob,
  sweepExpiredPlannedNeedJobs,
  cronExpression: CRON_EXPRESSION,
  BATCH_SIZE,
};
