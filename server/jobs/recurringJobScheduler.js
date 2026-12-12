/**
 * recurringJobScheduler.js
 *
 * Runs every hour. Finds jobs marked as recurring that have been completed,
 * and spawns the next instance of the job — preserving the original title,
 * description, category, budget, location, requirements, and preferred helper.
 *
 * Recurrence values: 'daily', 'weekly', 'biweekly', 'monthly'
 * A job is ready to recur when: status = 'completed' AND no successor already exists.
 *
 * Successor detection (sweep #9 item 3, D-1987): every spawn records
 * parent_job_id = original.id and a partial unique index allows exactly
 * one successor per parent, ever. A parent whose successor already
 * exists (any status) never respawns; the chain advances only from the
 * successor itself. Chains spawned before the link existed are covered
 * by the legacy same-title guard below.
 */

const cron = require('node-cron');
const db   = require('../db');
const { sendNotification } = require('../services/notificationService');
const logger = require('../utils/logger');
const { withFencedJobLock } = require('./jobLockingService');

const JOB_NAME = 'recurring-job-scheduler';

const RECURRENCE_INTERVAL = {
  daily:     1,
  weekly:    7,
  biweekly: 14,
  monthly:  30,
};

async function spawnRecurringJobs() {
  return withFencedJobLock(JOB_NAME, (fence) => spawnRecurringJobsLocked(fence), 900, { throwOnError: true });
}

async function spawnRecurringJobsLocked(fence) {
  const query = fence?.db?.query ? fence.db.query : db.query.bind(db);
  try {
    // Fetch completed recurring jobs that have no successor yet. The
    // parent_job_id link is the fence; the same-title clause only
    // covers legacy successors spawned before the link existed (they
    // carry no parent_job_id), and it counts successors in ANY status
    // so a completed legacy successor cannot make its parent respawn
    // alongside the successor's own next instance (the duplicate-chain
    // mechanism). Bounded per run so a backlog cannot spawn unbounded
    // postings in one tick; the next hourly run takes the rest.
    const { rows: jobs } = await query(`
      SELECT
        j.id, j.client_id, j.title, j.description,
        j.category_id, j.job_type, j.budget_min, j.budget_max,
        j.budget_type, j.location_address, j.location_city,
        j.location_state, j.location_zip, j.location_point,
        j.location_lat, j.location_lng,
        j.requirements, j.urgency, j.recurrence,
        j.preferred_helper_id, j.preferred_helper_name,
        j.completed_at
      FROM jobs j
      WHERE j.recurrence IS NOT NULL
        AND j.recurrence != 'none'
        AND j.status = 'completed'
        AND j.completed_at IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM jobs successor
          WHERE successor.parent_job_id = j.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM jobs successor
          WHERE successor.parent_job_id IS NULL
            AND successor.id        <> j.id
            AND successor.client_id = j.client_id
            AND successor.title     = j.title
            AND successor.created_at > j.completed_at
        )
        -- Only recur if enough time has passed since completion
        AND j.completed_at < NOW() - (
          CASE j.recurrence
            WHEN 'daily'    THEN INTERVAL '1 day'
            WHEN 'weekly'   THEN INTERVAL '7 days'
            WHEN 'biweekly' THEN INTERVAL '14 days'
            WHEN 'monthly'  THEN INTERVAL '30 days'
            ELSE INTERVAL '999 years'
          END
        )
      ORDER BY j.completed_at ASC
      LIMIT 500
    `);

    if (jobs.length === 0) return;

    logger.info(`[recurringJobs] Found ${jobs.length} recurring job(s) ready to respawn`);

    for (const job of jobs) {
      try {
        const intervalDays = RECURRENCE_INTERVAL[job.recurrence] || 7;
        const nextScheduled = new Date();
        nextScheduled.setDate(nextScheduled.getDate() + intervalDays);

        const { rows: inserted } = await query(`
          INSERT INTO jobs (
            client_id, title, description, category_id,
            job_type, budget_min, budget_max, budget_type,
            location_address, location_city, location_state, location_zip,
            location_point, location_lat, location_lng,
            requirements, urgency, recurrence,
            preferred_helper_id, preferred_helper_name,
            parent_job_id,
            status, scheduled_time, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4,
            $5, $6, $7, $8,
            $9, $10, $11, $12,
            $13, $14, $15,
            $16, $17, $18,
            $19, $20,
            $21,
            'published', $22, NOW(), NOW()
          )
          ON CONFLICT (parent_job_id) WHERE parent_job_id IS NOT NULL DO NOTHING
          RETURNING id
        `, [
          job.client_id, job.title, job.description, job.category_id,
          job.job_type, job.budget_min, job.budget_max, job.budget_type,
          job.location_address, job.location_city, job.location_state, job.location_zip,
          job.location_point, job.location_lat, job.location_lng,
          job.requirements, job.urgency, job.recurrence,
          job.preferred_helper_id, job.preferred_helper_name,
          job.id,
          nextScheduled.toISOString(),
        ]);

        const newJobId = inserted[0]?.id;
        if (!newJobId) {
          // The unique parent link already has a successor (a concurrent
          // or earlier run spawned it): no duplicate posting, no notice.
          logger.info(`[recurringJobs] Successor already exists for ${job.id}; skipping duplicate spawn`);
          continue;
        }
        logger.info(`[recurringJobs] Spawned recurring job ${newJobId} from ${job.id} (${job.recurrence})`);

        // Notify the client that their recurring job has been re-posted
        await sendNotification({
          userId:     job.client_id,
          type:       'job_recurring_posted',
          data:       {
            job_id: newJobId,
            original_job_id: job.id,
            job_title: job.title,
          },
          action_url: `/jobs/${newJobId}`,
          idempotencyKey: `job-recurring-posted:${job.id}:${newJobId}:${job.client_id}`,
        });

        // If there's a preferred helper, notify them first
        if (job.preferred_helper_id) {
          await sendNotification({
            userId:     job.preferred_helper_id,
            type:       'job_matched',
            title:      '⭐ Your Repeat Customer Posted Again',
            body:       `${job.title} — a recurring job from a previous customer is available.`,
            data:       { job_id: newJobId },
            action_url: `/jobs/${newJobId}`,
            idempotencyKey: `job-recurring-matched:${job.id}:${newJobId}:${job.preferred_helper_id}`,
          });
        }
      } catch (jobErr) {
        logger.error(`[recurringJobs] Failed to spawn recurring job from ${job.id}`, { error: jobErr.message });
      }
    }
    return { spawned: jobs.length };
  } catch (err) {
    logger.error('[recurringJobs] Scheduler error', { error: err.message });
    return { error: err };
  }
}

function startRecurringJobScheduler() {
  // Run every hour at :05 past the hour
  cron.schedule('5 * * * *', spawnRecurringJobs, { timezone: 'America/New_York' });
  logger.info('[recurringJobs] Recurring job scheduler started (hourly)');
}

module.exports = { startRecurringJobScheduler, spawnRecurringJobs, spawnRecurringJobsLocked };
