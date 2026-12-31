const cron              = require('node-cron');
const db                = require('../db');
const logger            = require('../utils/logger');
const { sendNotification } = require('../services/notificationService');
const { withTransaction } = require('../utils/transaction');

/**
 * Planned Needs Scheduler - runs daily at 6 AM Eastern.
 *
 * Pass 1 - Mark "activating_soon"
 *   Needs where activation day is tomorrow get a heads-up status.
 *
 * Pass 1b - Personal-care due-soon reminder (G1-B3)
 *   Needs in the same 1-day window as Pass 1, restricted to
 *   category 'personal_care', notify their owner (customer) once that
 *   the need posts for helpers tomorrow. Once-only per need+occasion
 *   rides the notification delivery key (need id + due date).
 *
 * Pass 2 - Auto-publish
 *   Needs where (due_date − lead_time_days) <= today get a job post.
 *   • No preferred helper → job published immediately to all.
 *   • Preferred helper set → job created as 'published' with held_for_helper_id.
 *     Helper can bid immediately; after 72h hold expires, all helpers can bid.
 *
 * Pass 3 - 72-hour preferred-helper expiry
 *   Jobs whose hold_expires_at has passed: clear held_for_helper_id,
 *   notify customer.
 */
/**
 * Attempt to publish a single planned need.
 *
 * T20-F02: the candidate row is re-read under FOR UPDATE and its full
 * eligibility (unpublished, publishable status, not paused) is revalidated
 * before any job INSERT. A need cancelled or paused after candidate selection
 * but before this lock is skipped, never published.
 *
 * @returns {Promise<{published: boolean, jobId?: string, reason?: string}>}
 */
async function tryPublishPlannedNeed(need) {
  // Wrap the publish in a transaction so the INSERT-job / UPDATE-planned-need
  // pair is atomic. Without this, a crash between the two statements would
  // leave an orphan job AND a planned_need row with NULL published_job_id -
  // which the next cron run would then publish AGAIN, creating a duplicate.
  const client = await db.connect();
  try {
    await client.query('BEGIN');

    // Re-check eligibility under FOR UPDATE so two concurrent scheduler runs
    // (e.g., manual + cron) can't both publish, and so a cancellation or
    // pause committed after candidate selection is honored.
    const { rows: lockRows } = await client.query(
      `SELECT pn.*, COALESCE(pn.is_paused, FALSE) AS is_paused,
              (pn.due_date-pn.lead_time_days) <= CURRENT_DATE AS lead_eligible,
              u.city AS location_city,u.state AS location_state,u.zip_code AS location_zip,
              COALESCE(ph.is_active,FALSE) AND ph.deleted_at IS NULL AS helper_is_active
       FROM planned_needs pn
       JOIN users u ON u.id=pn.user_id
       LEFT JOIN users ph ON ph.id=pn.preferred_helper_id
       WHERE pn.id = $1 FOR UPDATE OF pn`,
      [need.id]
    );
    const locked = lockRows[0];
    const eligible = locked
      && !locked.published_job_id
      && ['planned', 'funding', 'activating_soon'].includes(locked.status)
      && !locked.is_paused && locked.lead_eligible === true;
    if (!eligible) {
      await client.query('ROLLBACK');
      return { published: false, reason: 'not eligible under lock' };
    }

    // Candidate selection is only a hint; never publish its stale content.
    need = locked;
    if (!String(need.location_city || '').trim()) {
      await client.query('ROLLBACK');
      return { published: false, reason: 'missing customer location' };
    }
    const categoryName = categoryToJobName(need.category);
    const cost = parseFloat(need.estimated_cost || 0);
    const budgetMin = cost > 0 ? Math.round(cost * 0.8 * 100) / 100 : null;
    const budgetMax = cost > 0 ? cost : null;
    const description = need.description
      || `Auto-scheduled: ${need.title}. Posted automatically from Planned Needs.`;

    // Task 10: Skip inactive preferred helpers
    const hasPreferred = !!need.preferred_helper_id && need.helper_is_active !== false;

    // Task 1: ALL jobs are created as 'published' now.
    // If there's a preferred helper, we set held_for_helper_id + hold_expires_at.
    const { rows: jobRows } = await client.query(`
      INSERT INTO jobs
        (client_id, title, description, category_name, status,
         budget_min, budget_max,
         location_city, location_state, location_zip,
         scheduled_date, expires_at,
         planned_need_id,
         held_for_helper_id, held_at, hold_expires_at,
         metadata)
      VALUES ($1,$2,$3,$4,'published',
              $5,$6,$7,$8,$9,$10,
              NOW() + INTERVAL '30 days',
              $11,
              $12, CASE WHEN $12::uuid IS NOT NULL THEN NOW() ELSE NULL END,
              CASE WHEN $12::uuid IS NOT NULL THEN NOW() + INTERVAL '72 hours' ELSE NULL END,
              jsonb_build_object('source','planned_need','planned_need_id',$11::integer))
      RETURNING id
    `, [
      need.user_id, need.title, description, categoryName,
      budgetMin, budgetMax,
      need.location_city || null, need.location_state || null, need.location_zip || null,
      need.due_date,
      need.id,
      hasPreferred ? need.preferred_helper_id : null,
    ]);
    const jobId = jobRows[0].id;

    if (hasPreferred) {
      await client.query(`
        UPDATE planned_needs
        SET status = 'published',
            published_job_id = $2,
            published_at     = NOW(),
            preferred_helper_status = 'pending',
            helper_notified_at      = NOW(),
            updated_at       = NOW()
        WHERE id = $1
      `, [need.id, jobId]);

      await client.query('COMMIT');

      // Notification is fire-and-forget AFTER the commit so a transient
      // notification failure doesn't roll back a successful publish.
      sendNotification({
        userId: need.preferred_helper_id,
        type:   'planned_need_request',
        title:  'A customer wants to hire you',
        body:   `${need.title} is scheduled and they'd like you to handle it. You can accept or decline within 72 hours.`,
        data:   { job_id: jobId, planned_need_id: need.id },
        action_url: `/jobs/${jobId}`,
        idempotencyKey: `planned-need-request:${need.id}:${jobId}:${need.preferred_helper_id}`,
      }).catch(err => logger.warn('Preferred-helper notification failed', { plannedNeedId: need.id, error: err.message }));

      logger.info('Planned need published with helper hold', {
        plannedNeedId: need.id,
        jobId,
        helperId: need.preferred_helper_id,
      });
    } else {
      // Broadcast immediately (no hold)
      await client.query(`
        UPDATE planned_needs
        SET status = 'published',
            published_job_id = $2,
            published_at     = NOW(),
            preferred_helper_status = NULL,
            helper_notified_at = NULL,
            updated_at       = NOW()
        WHERE id = $1
      `, [need.id, jobId]);

      await client.query('COMMIT');

      logger.info('Planned need published (no hold)', {
        plannedNeedId: need.id,
        jobId,
        title: need.title,
      });
    }

    return { published: true, jobId };
  } catch (innerErr) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore rollback errors */ }
    logger.error('Failed to publish planned need', {
      plannedNeedId: need.id,
      error: innerErr.message,
    });
    return { published: false, reason: innerErr.message };
  } finally {
    client.release();
  }
}

/**
 * Run one full scheduler pass (Passes 1, 1b, 2, 3 + pending cleanup).
 * Exported so tests can drive the real passes against a test database
 * without waiting for the 06:00 ET cron; `database` defaults to the
 * pool. `tryPublishPlannedNeed` still uses the pool directly.
 */
async function runPlannedNeedsScheduler(database) {
  const dbClient = database || db;
  logger.info('Planned needs scheduler started');
  const summary = { published: 0, skipped: 0, publicationFailures: 0, holdExpiryFailures: 0 };

  try {
    // ── Pass 1: activating_soon ───────────────────────────────────────
    // Use `<=` (not `=`) so a missed cron day doesn't permanently skip a need
    // — anything within 1 day of activation gets the heads-up flag on the
    // next run. We still gate on `due_date >= CURRENT_DATE` so we don't touch
    // already-overdue rows that should fall through to Pass 2 / human review.
    const { rowCount: soonCount } = await dbClient.query(`
      UPDATE planned_needs
      SET status = 'activating_soon', updated_at = NOW()
      WHERE status IN ('planned', 'funding')
        AND COALESCE(is_paused, FALSE) = FALSE
        AND (due_date - lead_time_days - 1) <= CURRENT_DATE
        AND (due_date - lead_time_days)     >  CURRENT_DATE
    `);
    if (soonCount > 0) {
      logger.info('Marked planned needs as activating_soon', { count: soonCount });
    }

    // ── Pass 1b: personal-care due-soon reminder (G1-B3, D-689) ─────
    // The need owner (customer) is told once, the day before the need
    // activates, that their personal-care need posts for helpers
    // tomorrow. Same 1-day window Pass 1 just flagged, restricted to
    // personal_care: a need due today is published by Pass 2 in this
    // same run, so there is no separate "due today" reminder moment.
    // Once-only per need+occasion: the delivery key carries the need
    // id and the due date, and notifications.delivery_key is unique
    // (migration 555), so a re-run replays instead of duplicating;
    // a regenerated recurring need gets a new row and a new due date,
    // so it reminds again for its own occasion.
    const { rows: toRemind } = await dbClient.query(`
      SELECT pn.id, pn.user_id, pn.title, pn.due_date
      FROM planned_needs pn
      WHERE pn.category = 'personal_care'
        AND pn.status IN ('planned', 'funding', 'activating_soon')
        AND COALESCE(pn.is_paused, FALSE) = FALSE
        AND pn.published_job_id IS NULL
        AND (pn.due_date - pn.lead_time_days - 1) <= CURRENT_DATE
        AND (pn.due_date - pn.lead_time_days)     >  CURRENT_DATE
    `);
    for (const need of toRemind) {
      try {
        const dueDay = need.due_date instanceof Date
          ? need.due_date.toISOString().slice(0, 10)
          : String(need.due_date).slice(0, 10);
        await sendNotification({
          userId: need.user_id,
          type: 'planned_need_reminder',
          title: 'Personal care reminder',
          body: `Your personal care need "${need.title}" is coming up tomorrow and will be posted for helpers then.`,
          data: { planned_need_id: need.id, params: { title: need.title } },
          action_url: '/dashboard', // Dec 2 B2 (D-1107): was '/planned-needs' (launch-bounced to /dashboard)
          idempotencyKey: `planned-need-reminder:${need.id}:${dueDay}`,
        });
      } catch (innerErr) {
        logger.warn('Personal-care reminder failed', {
          plannedNeedId: need.id, error: innerErr.message,
        });
      }
    }
    if (toRemind.length > 0) {
      logger.info('Personal-care due-soon reminders sent', { count: toRemind.length });
    }

    // ── Pass 1c: personal-care overdue catch-up (G1-D13, D-1899) ─────
    // Pass 1b only fires when the activation day is exactly tomorrow:
    // a missed scheduler day silently dropped that cycle's reminder,
    // and a past-due unpublished need matched no window at all. This
    // leg catches those needs up once. The window is activation day
    // strictly in the past; activation-day needs are excluded on
    // purpose because Pass 2 publishes them in this same run.
    // Once-only per need+due date rides a distinct delivery key
    // (planned-need-reminder-overdue:<id>:<dueDay>, unique per
    // migration 555): a second run replays instead of duplicating, so
    // an overdue need is never nagged daily. The key is distinct from
    // the due-soon key on purpose: a need that was reminded on time
    // but stayed unpublished past its activation day still gets this
    // one overdue notice.
    const { rows: toRemindOverdue } = await dbClient.query(`
      SELECT pn.id, pn.user_id, pn.title, pn.due_date
      FROM planned_needs pn
      WHERE pn.category = 'personal_care'
        AND pn.status IN ('planned', 'funding', 'activating_soon')
        AND COALESCE(pn.is_paused, FALSE) = FALSE
        AND pn.published_job_id IS NULL
        AND (pn.due_date - pn.lead_time_days) < CURRENT_DATE
    `);
    for (const need of toRemindOverdue) {
      try {
        const dueDay = need.due_date instanceof Date
          ? need.due_date.toISOString().slice(0, 10)
          : String(need.due_date).slice(0, 10);
        await sendNotification({
          userId: need.user_id,
          type: 'planned_need_reminder_overdue',
          title: 'Personal care reminder',
          body: `Your personal care need "${need.title}" is past due and has not been posted for helpers yet.`,
          data: { planned_need_id: need.id, params: { title: need.title } },
          action_url: '/dashboard', // Same D-1107 routing as the due-soon leg; both move together if that decision is revisited.
          idempotencyKey: `planned-need-reminder-overdue:${need.id}:${dueDay}`,
        });
      } catch (innerErr) {
        logger.warn('Personal-care overdue reminder failed', {
          plannedNeedId: need.id, error: innerErr.message,
        });
      }
    }
    if (toRemindOverdue.length > 0) {
      logger.info('Personal-care overdue reminders sent', { count: toRemindOverdue.length });
    }

    // ── Pass 2: auto-publish ────────────────────────────────────────
    const { rows: toPublish } = await dbClient.query(`
      SELECT
        pn.id, pn.user_id, pn.title, pn.description, pn.category,
        pn.estimated_cost, pn.due_date, pn.lead_time_days,
        pn.preferred_helper_id,
        u.city AS location_city, u.state AS location_state, u.zip_code AS location_zip,
        ph.first_name AS helper_first_name,
        ph.is_active  AS helper_is_active
      FROM planned_needs pn
      JOIN users u  ON u.id  = pn.user_id
      LEFT JOIN users ph ON ph.id = pn.preferred_helper_id
      WHERE pn.status IN ('planned', 'funding', 'activating_soon')
        AND COALESCE(pn.is_paused, FALSE) = FALSE
        AND (pn.due_date - pn.lead_time_days) <= CURRENT_DATE
        AND pn.published_job_id IS NULL
    `);
    logger.info('Planned needs ready for auto-publish', { count: toPublish.length });

    for (const need of toPublish) {
      const result = await tryPublishPlannedNeed(need);
      if (result.published) summary.published++;
      else if (['missing customer location','not eligible under lock'].includes(result.reason)) summary.skipped++;
      else summary.publicationFailures++;

    }

  } catch (err) {
    summary.publicationFailures++;
    logger.error('Planned needs publication phase failed', { error: err.message });
  }
  try {
    // ── Pass 3: 72-hour preferred-helper expiry ─────────────────────
    // Now we check hold_expires_at on the jobs table directly
    const { rows: expiredJobs } = await dbClient.query(`
      SELECT
        j.id AS job_id, j.held_for_helper_id, j.planned_need_id,
        pn.id AS pn_id, pn.user_id, pn.title,
        ph.first_name AS helper_first_name
      FROM jobs j
      LEFT JOIN planned_needs pn ON pn.id = j.planned_need_id
      LEFT JOIN users ph ON ph.id = j.held_for_helper_id
      WHERE j.held_for_helper_id IS NOT NULL
        AND j.hold_expires_at <= NOW()
    `);

    if (expiredJobs.length > 0) {
      logger.info('Preferred helper holds expired', { count: expiredJobs.length });
    }

    for (const row of expiredJobs) {
      try {
        const notice = await expirePreferredHold(row);
        if (notice?.user_id) {
          await sendNotification({
            userId:notice.user_id, type:'planned_need_expired',
            title:"Preferred helper didn't respond",
            body:`The preferred helper didn't confirm availability for "${notice.title}" within 72 hours. The job is now open to all helpers nearby.`,
            data:{job_id:row.job_id,planned_need_id:notice.id},
            action_url:`/jobs/${row.job_id}`,
            idempotencyKey:`planned-need-expired:${row.job_id}:${notice.user_id}`,
          });
        }
      } catch (innerErr) {
        summary.holdExpiryFailures++;
        logger.error('Failed to expire job hold', {jobId:row.job_id,error:innerErr.message});
      }
    }

    // Legacy pending plans with no corresponding job hold can expire
    // without a misleading notification or overwriting an accepted decision.
    await dbClient.query(`
      UPDATE planned_needs pn SET preferred_helper_status='expired',updated_at=NOW()
      WHERE pn.preferred_helper_status='pending' AND pn.helper_notified_at<=NOW()-INTERVAL '72 hours'
        AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id=pn.published_job_id AND j.held_for_helper_id=pn.preferred_helper_id)
    `);
    logger.info('Planned needs scheduler completed');
  } catch (err) {
    summary.holdExpiryFailures++;
    logger.error('Planned needs hold expiry phase failed', { error: err.message });
  }
  logger.info('Planned needs scheduler result', summary);
  return summary;
}

async function expirePreferredHold(row) {
  return withTransaction(db, async client=>{
    const need = row.pn_id ? (await client.query(
      'SELECT * FROM planned_needs WHERE id=$1 FOR UPDATE',[row.pn_id])).rows[0] : null;
    // Expiry and acceptance share lock order. Only the transaction which
    // clears an unchanged expired hold can transition a pending offer.
    const {rowCount} = await client.query(`
      UPDATE jobs SET held_for_helper_id=NULL,hold_expires_at=NULL,updated_at=NOW()
      WHERE id=$1 AND held_for_helper_id=$2 AND hold_expires_at<=clock_timestamp()`,
      [row.job_id,row.held_for_helper_id]);
    if (!rowCount || !need || need.status!=='published'
      || String(need.published_job_id)!==String(row.job_id)
      || String(need.preferred_helper_id)!==String(row.held_for_helper_id)
      || need.preferred_helper_status!=='pending') return null;
    const {rows:[expired]}=await client.query(`
      UPDATE planned_needs SET preferred_helper_status='expired',updated_at=NOW()
      WHERE id=$1 AND preferred_helper_status='pending' RETURNING *`,[need.id]);
    return expired || null;
  },'planned_need_expire_hold');
}

const startPlannedNeedsScheduler = () => {
  cron.schedule('0 6 * * *', () => runPlannedNeedsScheduler(), { timezone: 'America/New_York' });
};

function categoryToJobName(category) {
  const map = {
    car_care:      'Auto Repair',
    personal_care: 'General Labor',
    other:         'Other / Specify in Description',
  };
  return map[category] || 'Other / Specify in Description';
}

module.exports = { startPlannedNeedsScheduler, tryPublishPlannedNeed, runPlannedNeedsScheduler, expirePreferredHold };
