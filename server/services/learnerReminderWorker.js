'use strict';

// G16-A2 (D-1938): learning-reminder delivery worker.
//
// Reads learner_reminder_settings and delivers due reminders as
// learn_reminder_due notices. Three kinds, each gated by its own
// toggle (a missing settings row means the defaults: enabled, daily
// cadence, continue nudges on, milestone reminders on):
//
//   apply_later — an apply-later opportunity reminder whose remind_at
//     passed and which was never delivered. Delivery stamps
//     notified_at; the reminder stays pending until the learner marks
//     it done or dismisses it.
//   continue — a learner with active learning (an active goal or an
//     active program enrollment) and no lesson completion in the last
//     7 days gets one nudge per cadence period (D-1938).
//   milestone — a milestone achieved inside the learner's cadence
//     window (24h daily, 7d weekly) gets one reminder; each milestone
//     key is reminded once ever, and an achievement older than the
//     window is never backfilled.
//
// Idempotency has two layers, like the support follow-up worker: an
// explicit delivery key makes a repeated sendNotification a no-op at
// the notifications table, and a marker (notified_at, or a
// learner_reminder_deliveries row) is written only after the send
// succeeds, so a transient failure stays eligible for a later retry.
// One learner's failure never kills the sweep: every item is its own
// try/catch, and each phase is fenced the same way.

const pool = require('../db');
const { sendNotification } = require('./notificationService');
const logger = require('../utils/logger');
const growth = require('./learnerGrowth');

const ADVISORY_LOCK_KEY = 421;
const ADVISORY_LOCK_SCOPE = 1;
const BATCH_SIZE = 100;
// D-1938: a continue nudge is due after this many days without a
// lesson completion.
const CONTINUE_INACTIVITY_DAYS = 7;

function cadenceWindowMs(cadence) {
  return cadence === 'weekly' ? 7 * 24 * 3600 * 1000 : 24 * 3600 * 1000;
}

function isoWeekKey(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function periodKeyFor(cadence, now) {
  return cadence === 'weekly' ? isoWeekKey(now) : now.toISOString().slice(0, 10);
}

async function deliverApplyLaterReminders(client, now) {
  const { rows } = await client.query(
    `SELECT r.id, r.learner_id, r.opening_id, r.remind_at
       FROM learner_opportunity_reminders r
       LEFT JOIN learner_reminder_settings s ON s.user_id = r.learner_id
      WHERE r.status = 'pending'
        AND r.remind_at <= $1
        AND r.notified_at IS NULL
        AND COALESCE(s.enabled, TRUE) = TRUE
      ORDER BY r.remind_at ASC
      LIMIT ${BATCH_SIZE}`,
    [now.toISOString()],
  );
  let delivered = 0;
  for (const reminder of rows) {
    try {
      await sendNotification({
        userId: reminder.learner_id,
        type: 'learn_reminder_due',
        data: {
          kind: 'apply_later',
          reminder_id: String(reminder.id),
          opening_id: String(reminder.opening_id),
        },
        action_url: '/learn',
        idempotencyKey: `learn-reminder-due:apply-later:${reminder.id}`,
      });
      // The marker is written only after the send; if the send
      // succeeds but this UPDATE fails, the next tick would resend.
      // The key makes that retry a delivery-level no-op.
      const marked = await client.query(
        `UPDATE learner_opportunity_reminders
            SET notified_at = NOW(), updated_at = NOW()
          WHERE id = $1 AND status = 'pending' AND notified_at IS NULL
          RETURNING id`,
        [reminder.id],
      );
      if (marked.rows.length) delivered += 1;
    } catch (error) {
      logger.warn('Learner apply-later reminder failed', {
        reminderId: String(reminder.id),
        learnerId: String(reminder.learner_id),
        error: error.message,
      });
    }
  }
  return delivered;
}

async function deliverContinueNudges(client, now) {
  const inactivityCutoff = new Date(now.getTime() - CONTINUE_INACTIVITY_DAYS * 24 * 3600 * 1000);
  const { rows } = await client.query(
    `SELECT u.id, u.created_at,
            COALESCE(s.enabled, TRUE) AS reminders_enabled,
            COALESCE(s.cadence, 'daily') AS cadence,
            COALESCE(s.continue_nudges, TRUE) AS continue_nudges,
            (SELECT MAX(c.completed_at) FROM user_guide_completions c WHERE c.user_id = u.id) AS last_completion_at
       FROM users u
       LEFT JOIN learner_reminder_settings s ON s.user_id = u.id
      WHERE u.deleted_at IS NULL
        AND COALESCE(s.enabled, TRUE) = TRUE
        AND COALESCE(s.continue_nudges, TRUE) = TRUE
        AND (EXISTS (SELECT 1 FROM learner_goals g WHERE g.user_id = u.id AND g.status = 'active')
          OR EXISTS (SELECT 1 FROM learn_enrollments e WHERE e.user_id = u.id AND e.status = 'enrolled'))
      ORDER BY u.id ASC
      LIMIT ${BATCH_SIZE}`,
    [],
  );
  let delivered = 0;
  for (const learner of rows) {
    try {
      const lastActivity = learner.last_completion_at
        ? new Date(learner.last_completion_at)
        : new Date(learner.created_at);
      if (Number.isNaN(lastActivity.getTime()) || lastActivity >= inactivityCutoff) continue;
      const cadence = learner.cadence === 'weekly' ? 'weekly' : 'daily';
      const periodKey = periodKeyFor(cadence, now);
      const already = await client.query(
        `SELECT 1 FROM learner_reminder_deliveries
          WHERE user_id = $1 AND kind = 'continue' AND period_key = $2 LIMIT 1`,
        [learner.id, periodKey],
      );
      if (already.rows.length) continue;
      await sendNotification({
        userId: learner.id,
        type: 'learn_reminder_due',
        data: { kind: 'continue', period_key: periodKey },
        action_url: '/learn',
        idempotencyKey: `learn-reminder-due:continue:${learner.id}:${periodKey}`,
      });
      const logged = await client.query(
        `INSERT INTO learner_reminder_deliveries (user_id, kind, period_key)
         VALUES ($1, 'continue', $2)
         ON CONFLICT (user_id, kind, period_key) DO NOTHING
         RETURNING id`,
        [learner.id, periodKey],
      );
      if (logged.rows.length) delivered += 1;
    } catch (error) {
      logger.warn('Learner continue nudge failed', {
        learnerId: String(learner.id),
        error: error.message,
      });
    }
  }
  return delivered;
}

async function deliverMilestoneReminders(client, now) {
  // Candidates: any learner with a milestone-source event in the last
  // 7 days (the widest cadence window). The per-learner facts check
  // below is authoritative; this is only the candidate funnel.
  const windowStart = new Date(now.getTime() - 7 * 24 * 3600 * 1000).toISOString();
  const { rows } = await client.query(
    `SELECT DISTINCT user_id FROM (
        SELECT user_id FROM user_guide_completions WHERE completed_at >= $1
        UNION SELECT user_id FROM skill_badges WHERE awarded_at >= $1
        UNION SELECT a.learner_id FROM learner_assessment_decisions d
                JOIN learner_skill_assessments a ON a.id = d.assessment_id
               WHERE d.created_at >= $1
        UNION SELECT learner_id FROM learner_mentor_sessions
               WHERE status = 'completed' AND completed_at >= $1
        UNION SELECT user_id FROM learn_enrollments
               WHERE status = 'completed' AND completed_at >= $1
        UNION SELECT learner_id FROM learner_work_samples WHERE created_at >= $1
        UNION SELECT learner_id FROM learner_portfolios
               WHERE status = 'published' AND updated_at >= $1
        UNION SELECT p.learner_id FROM learner_portfolio_shares s
                JOIN learner_portfolios p ON p.id = s.portfolio_id
               WHERE s.created_at >= $1
        UNION SELECT p.learner_id FROM learner_portfolio_links l
                JOIN learner_portfolios p ON p.id = l.portfolio_id
               WHERE l.created_at >= $1
        UNION SELECT learner_id FROM learner_opportunity_shortlist WHERE created_at >= $1
        UNION SELECT learner_id FROM learner_opportunity_reminders
               WHERE status = 'done' AND updated_at >= $1
      ) candidates
      ORDER BY user_id ASC
      LIMIT ${BATCH_SIZE}`,
    [windowStart],
  );
  let delivered = 0;
  for (const { user_id: learnerId } of rows) {
    try {
      const { rows: settingsRows } = await client.query(
        `SELECT COALESCE(enabled, TRUE) AS enabled,
                COALESCE(cadence, 'daily') AS cadence,
                COALESCE(milestone_reminders, TRUE) AS milestone_reminders
           FROM learner_reminder_settings WHERE user_id = $1`,
        [learnerId],
      );
      const settings = settingsRows[0] || { enabled: true, cadence: 'daily', milestone_reminders: true };
      if (!settings.enabled || !settings.milestone_reminders) continue;
      const cadence = settings.cadence === 'weekly' ? 'weekly' : 'daily';
      const windowStartMs = now.getTime() - cadenceWindowMs(cadence);
      const facts = await growth.loadMilestoneFacts(client, learnerId);
      const milestones = growth.buildMilestones(facts);
      const fresh = milestones.filter((m) => {
        if (!m.achieved || !m.achievedAt) return false;
        return new Date(m.achievedAt).getTime() >= windowStartMs;
      });
      if (!fresh.length) continue;
      const { rows: loggedRows } = await client.query(
        `SELECT period_key FROM learner_reminder_deliveries
          WHERE user_id = $1 AND kind = 'milestone'`,
        [learnerId],
      );
      const loggedKeys = new Set(loggedRows.map((r) => r.period_key));
      const freshKeys = fresh.map((m) => m.key).filter((k) => !loggedKeys.has(k));
      if (!freshKeys.length) continue;
      const keyList = [...freshKeys].sort().join('+');
      await sendNotification({
        userId: learnerId,
        type: 'learn_reminder_due',
        data: { kind: 'milestone', milestone_keys: freshKeys },
        action_url: '/learn',
        idempotencyKey: `learn-reminder-due:milestone:${learnerId}:${keyList}`,
      });
      let inserted = 0;
      for (const key of freshKeys) {
        const logged = await client.query(
          `INSERT INTO learner_reminder_deliveries (user_id, kind, period_key)
           VALUES ($1, 'milestone', $2)
           ON CONFLICT (user_id, kind, period_key) DO NOTHING
           RETURNING id`,
          [learnerId, key],
        );
        if (logged.rows.length) inserted += 1;
      }
      if (inserted) delivered += 1;
    } catch (error) {
      logger.warn('Learner milestone reminder failed', {
        learnerId: String(learnerId),
        error: error.message,
      });
    }
  }
  return delivered;
}

/**
 * Deliver due learning reminders once. The advisory lock prevents
 * duplicate fan-out when multiple app replicas run the same cron
 * schedule. A phase failure never kills the other phases: each phase
 * is fenced, and each learner inside a phase is its own try/catch.
 */
async function processLearnerReminders({ now = new Date() } = {}) {
  const client = await pool.connect();
  let locked = false;
  try {
    locked = Boolean((await client.query(
      'SELECT pg_try_advisory_lock($1, $2) AS locked',
      [ADVISORY_LOCK_KEY, ADVISORY_LOCK_SCOPE],
    )).rows[0]?.locked);
    if (!locked) return { locked: false, applyLater: 0, continue: 0, milestone: 0 };

    const counts = { applyLater: 0, continue: 0, milestone: 0 };
    try {
      counts.applyLater = await deliverApplyLaterReminders(client, now);
    } catch (error) {
      logger.warn('Learner apply-later reminder phase failed', { error: error.message });
    }
    try {
      counts.continue = await deliverContinueNudges(client, now);
    } catch (error) {
      logger.warn('Learner continue nudge phase failed', { error: error.message });
    }
    try {
      counts.milestone = await deliverMilestoneReminders(client, now);
    } catch (error) {
      logger.warn('Learner milestone reminder phase failed', { error: error.message });
    }
    return { locked: true, ...counts };
  } catch (error) {
    logger.error('Learner reminder worker failed', { error: error.message });
    throw error;
  } finally {
    try {
      if (locked) {
        await client.query(
          'SELECT pg_advisory_unlock($1, $2)',
          [ADVISORY_LOCK_KEY, ADVISORY_LOCK_SCOPE],
        );
      }
    } finally {
      client.release();
    }
  }
}

module.exports = { processLearnerReminders };
