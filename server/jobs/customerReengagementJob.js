const {userContactRead:contactRead}=require('../security/userContactRead');

const { mapBounded } = require('../utils/boundedBatch');
/**
 * customerReengagementJob.js
 *
 * Runs daily at 10am Eastern.
 * Finds customers whose last completed job was 7–30 days ago
 * and who have posted no new job since, then sends a nudge
 * notification + email to bring them back into the flywheel.
 *
 * Idle window: 7 days (configurable via REENGAGEMENT_IDLE_DAYS env var).
 * Upper cap: 30 days — beyond that the user is likely churned; a separate
 * win-back campaign should handle them to avoid spam complaints.
 */

const cron = require('node-cron');
const db   = require('../db');
const { withFencedJobLock } = require('./jobLockingService');
const { sendNotification } = require('../services/notificationService');
const { deliverDigestEmail } = require('../services/digestDelivery');
const { generateUnsubscribeToken } = require('../controllers/emailPreferencesController');
const { tNotif, tNotifEmail } = require('../utils/i18n');
const logger               = require('../utils/logger');

const IDLE_DAYS = parseInt(process.env.REENGAGEMENT_IDLE_DAYS || '7',  10);
const CAP_DAYS  = parseInt(process.env.REENGAGEMENT_CAP_DAYS  || '30', 10);
const APP_URL   = process.env.APP_URL || process.env.CLIENT_URL || 'https://oxsteed.com';

async function runCustomerReengagement() {
  try {
    // Find customers idle for IDLE_DAYS–CAP_DAYS since their last completed job,
    // with no new job posted after that completion.
    let cursor = null, sent = 0, failed = 0, total = 0;
    while (true) {
      const { rows: customers } = await db.query(`
        SELECT DISTINCT ON (u.id)
          u.id,
          u.first_name,
          ${contactRead.project(['email'],'u')},
          u.preferred_language,
          np.unsubscribe_all,
          np.email_notifications,
          np.email_frequency,
          np.marketing_emails,
          j.id        AS last_job_id,
          j.title     AS last_job_title,
          j.completed_at
        FROM users u
        JOIN jobs j ON j.client_id = u.id
          AND j.status = 'completed'
          AND j.completed_at IS NOT NULL
        -- Audit fix: respect notification preferences. Skip users who have
        -- unsubscribed from marketing emails or from all emails.
        LEFT JOIN notification_preferences np ON np.user_id = u.id
        WHERE u.deleted_at IS NULL
          AND ($1::uuid IS NULL OR u.id > $1)
          AND (u.role = 'customer' OR EXISTS (
            SELECT 1 FROM businesses owned WHERE owned.user_id=u.id AND owned.deleted_at IS NULL
          ))
          AND (np.marketing_emails IS NULL OR np.marketing_emails = TRUE)
          AND (np.unsubscribe_all IS NULL OR np.unsubscribe_all = FALSE)
          -- Last completed job is within our idle window
          AND j.completed_at > NOW() - INTERVAL '${CAP_DAYS} days'
          AND j.completed_at < NOW() - INTERVAL '${IDLE_DAYS} days'
          -- No new job posted after that completion
          AND NOT EXISTS (
            SELECT 1 FROM jobs newer
             WHERE newer.client_id = u.id
               AND newer.created_at > j.completed_at
               AND newer.status NOT IN ('cancelled', 'closed')
          )
          -- Don't spam the same user more than once per week
          AND NOT EXISTS (
            SELECT 1 FROM reengagement_log rl
             WHERE rl.user_id = u.id
               AND rl.sent_at > NOW() - INTERVAL '7 days'
          )
        ORDER BY u.id, j.completed_at DESC
        LIMIT 100
      `, [cursor]);

      if (!customers.length) break;
      total += customers.length;

      logger.info(`[reengagement] ${customers.length} idle customer(s) to nudge`);

      await mapBounded(customers, 5, async (c) => {
        const notificationLang = c.preferred_language || 'en';
        const { title: reengagementTitle, body: reengagementBody } = tNotif('reengagement_nudge', notificationLang);
        const emailTranslations = tNotifEmail('reengagement_nudge', notificationLang);
        const emailTranslationsEn = tNotifEmail('reengagement_nudge', 'en');
        const reengagementBodyWithContext = `${reengagementBody}${c.last_job_title ? ` ("${c.last_job_title}")` : ''}`;
        const ctaText = emailTranslations.buttonText || emailTranslationsEn.buttonText;
        const manageNotificationsText = emailTranslations.manageNotificationsText || emailTranslationsEn.manageNotificationsText;
        const footerPrefixText = emailTranslations.footerPrefix || emailTranslationsEn.footerPrefix;
        const footerFallbackText = emailTranslations.footerFallbackText || emailTranslationsEn.footerFallbackText;
        try {
          // In-app push notification. Item 27: the nudge is marketing
          // content, so mark it promotional — the 2-per-7-days governor
          // in sendNotification applies (previously the nudge had no
          // per-type toggle and no governor at all).
          await sendNotification({
            userId:     c.id,
            type:       'reengagement_nudge',
            promotional: true,
            idempotencyKey: `reengagement-nudge:${c.id}:${c.last_job_id}`,
            title:      `👋 ${reengagementTitle}`,
            body:       `${reengagementBody} ${c.last_job_title ? `("${c.last_job_title}")` : ''}`,
            data:       { last_job_id: c.last_job_id },
            action_url: '/post-job',
          });

          // Email nudge (best-effort — don't fail the loop if email is missing).
          // Item 27: this used to mail directly via sendEmail, bypassing
          // email_frequency entirely. Route through the shared
          // digestDelivery helper: frequency 'off' skips, daily/weekly
          // queues into the digest batch, real-time sends now. The
          // preloaded recipient carries the preferences this query
          // already selected, so no second lookup is needed.
          let emailHandled = false;
          if(contactRead.encrypted){
            try{c.email=contactRead.hydrate(c,['email']).email;}catch(err){c.email=null;logger.warn('[reengagement] canonical contact unavailable',{userId:c.id,code:err.code});}
          }
          if (c.email) {
            // RFC 8058 one-click unsubscribe: mint a per-recipient marketing
            // token and advertise the one-click endpoint in the headers.
            // Transactional mail elsewhere is untouched.
            const oneClickToken = await generateUnsubscribeToken(c.id, 'marketing');
            const oneClickUrl = oneClickToken
              ? `${APP_URL}/api/notifications/email/unsubscribe-one-click?token=${encodeURIComponent(oneClickToken)}`
              : null;
            const emailResult = await deliverDigestEmail(db, {
              userId: c.id,
              recipient: {
                userId: c.id,
                email: c.email,
                firstName: c.first_name,
                preferredLanguage: c.preferred_language,
                deletedAt: null,
                isActive: true,
                prefs: {
                  unsubscribe_all: c.unsubscribe_all,
                  email_notifications: c.email_notifications,
                  email_frequency: c.email_frequency,
                  marketing_emails: c.marketing_emails,
                },
              },
              type: 'reengagement_nudge',
              subject: `${c.first_name}, ${reengagementTitle}`,
              ...(oneClickUrl ? {
                headers: {
                  'List-Unsubscribe': `<${oneClickUrl}>`,
                  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
                },
              } : {}),
              html: `
                <p>Hi ${c.first_name},</p>
                <p>${reengagementBodyWithContext}.</p>
                <div style="margin:24px 0;">
                  <a href="${APP_URL}/post-job"
                     style="display:inline-block;padding:12px 24px;background:#7c3aed;color:white;text-decoration:none;border-radius:8px;font-weight:600;font-size:15px;">
                    ${ctaText} →
                  </a>
                </div>
                <p style="color:#6b7280;font-size:13px;">
                  ${footerPrefixText}
                  <a href="${APP_URL}/helpers" style="color:#7c3aed;">${APP_URL}/helpers</a>
                </p>
                <p>${footerFallbackText}</p>
                <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;" />
                <p style="color:#9ca3af;font-size:11px;">
                  ${manageNotificationsText}:
                  <a href="${APP_URL}/settings/notifications" style="color:#9ca3af;">${manageNotificationsText}</a>
                </p>
              `,
              text: `${reengagementBodyWithContext} ${ctaText}: ${APP_URL}/post-job`,
              deliveryKey: `reengagement-nudge-email:${c.id}:${c.last_job_id}`,
              skipWhenPrefFalse: ['marketing_emails'],
            });
            emailHandled = emailResult.delivered || emailResult.queued;
          }

          // Record that we sent this nudge so we don't double-send.
          // Item 2: the 7-day guard above skips users with a recent
          // reengagement_log row, but the trigger (last completed job)
          // does not change until the user completes another job, so a
          // bare ON CONFLICT DO NOTHING left sent_at stale and the guard
          // passed every day after week one. Refresh sent_at on conflict
          // so the 7-day window restarts on every send.
          await db.query(
            `INSERT INTO reengagement_log (user_id, sent_at, trigger_job_id)
             VALUES ($1, NOW(), $2)
             ON CONFLICT (user_id, trigger_job_id) DO UPDATE SET sent_at = NOW()`,
            [c.id, c.last_job_id]
          );

          // Global marketing caps (growth spec 17.2): legacy platform sends
          // count toward the same per-person caps as offer campaigns.
          const { recordMarketingContact } = require('../growth/marketingLog');
          await recordMarketingContact(db, {
            userId: c.id,
            source: 'customer_reengagement',
            channel: 'in_app',
          });
          if (emailHandled)
            await recordMarketingContact(db, {
              userId: c.id,
              source: 'customer_reengagement',
              channel: 'email',
            });

          sent++;
        } catch (userErr) {
          failed++;
          logger.error('[reengagement] Failed to nudge customer', {
            user_id: c.id,
            error:   userErr.message,
          });
        }
      });

      cursor = customers[customers.length - 1].id;
    }
    logger.info('[reengagement] Done', { total, sent, failed });
  } catch (err) {
    logger.error('[reengagement] Job failed', { error: err.message });
  }
}

function startCustomerReengagementJob() {
  // Daily at 10:00am Eastern. Item 29: fence the pass like the outboxes
  // so two replicas never run the full scan concurrently (TTL 15 min).
  cron.schedule('0 10 * * *', async () => {
    try {
      await withFencedJobLock('customer-reengagement', runCustomerReengagement, 900);
    } catch (err) {
      logger.error('[reengagement] Job failed', { error: err.message });
    }
  }, { timezone: 'America/New_York' });
  logger.info('[reengagement] Customer re-engagement job scheduled (daily 10am ET)');
}

module.exports = { startCustomerReengagementJob };
