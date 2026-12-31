const cron = require('node-cron');
const db = require('../db');
const { sendEmailOrThrow } = require('../utils/email');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const escapeHtml = require('../utils/escapeHtml');
const logger = require('../utils/logger');

// PostgreSQL computes the scheduled instant from the persisted wall time
// and canonical zone; neither the database nor process local zone matters.
// Use the exact selected lead time for rendering and the per-revision key.
const sessionStartSql = `((css.scheduled_date + css.scheduled_time) AT TIME ZONE
  COALESCE((SELECT name FROM pg_timezone_names WHERE name = css.timezone LIMIT 1), 'America/New_York'))`;
const dueSql = `SELECT css.id, css.session_id, css.duration_minutes, css.meeting_type,
      COALESCE(NULLIF(css.meeting_link, ''), css.meeting_url) AS meeting_url,
      css.timezone, css.reminder_schedule_revision, cs.email, cs.first_name, cs.business_name,
      ${sessionStartSql} AS starts_at,
      CASE WHEN ${sessionStartSql} <= clock_timestamp() + interval '1 hour'
        THEN '1h' ELSE '24h' END AS lead
    FROM consulting_sessions_scheduled css
    JOIN consulting_sessions cs ON css.session_id = cs.id
    WHERE css.status = 'confirmed' AND ${sessionStartSql} > clock_timestamp()
      AND ((${sessionStartSql} <= clock_timestamp() + interval '1 hour'
              AND css.reminder_1h_sent_at IS NULL)
        OR (${sessionStartSql} > clock_timestamp() + interval '1 hour'
              AND ${sessionStartSql} <= clock_timestamp() + interval '24 hours'
              AND css.reminder_24h_sent_at IS NULL))
      AND (css.reminder_retry_after IS NULL OR css.reminder_retry_after<=clock_timestamp() OR css.reminder_attempt_revision IS DISTINCT FROM css.reminder_schedule_revision OR css.reminder_attempt_lead IS DISTINCT FROM CASE WHEN ${sessionStartSql} <= clock_timestamp()+interval '1 hour' THEN '1h' ELSE '24h' END)`;

const { withTransaction } = require('../utils/transaction');
const { DEFAULT_TIMEZONE, isValidIanaZone } = require('../utils/consultingTimezone');

async function processConsultingSessionReminders() {
  try {
      const { rows: sessionsDue } = await db.query(dueSql + ' ORDER BY starts_at, css.id LIMIT 100');
      let sent = 0;
      let failed = 0;
      for (const candidate of sessionsDue) {
        try {
          const delivered = await withTransaction(db, async client => {
            const { rows: [session] } = await client.query(dueSql + ' AND css.id = $1 FOR UPDATE OF css SKIP LOCKED', [candidate.id]);
            if (!session) return false;
            const sessionDateTime = new Date(session.starts_at);
            if (!Number.isFinite(sessionDateTime.getTime()) || sessionDateTime.getTime() <= Date.now()) return false;
            const zone = isValidIanaZone(session.timezone) ? session.timezone : DEFAULT_TIMEZONE;
            let meetingUrl = null;
            try {
              const parsed = new URL(session.meeting_url);
              if (['https:', 'http:'].includes(parsed.protocol)) meetingUrl = parsed.href;
            } catch { /* no usable link */ }
            const meetingText = meetingUrl || 'Not available yet. Check your OxSteed consulting portal.';

            const timeUntil = sessionDateTime.getTime() - Date.now();
            const hoursUntil = timeUntil / 3600000;
            const timeStr = sessionDateTime.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: zone, timeZoneName: 'short' });
            const subject = session.lead === '1h'
              ? 'Reminder: Your OxSteed Consulting Session Starts Soon'
              : hoursUntil >= 23 ? 'Reminder: Your OxSteed Consulting Session is Tomorrow'
                : 'Reminder: Your Upcoming OxSteed Consulting Session';
            const body = session.lead === '1h'
              ? `Your consulting session starts soon at ${timeStr}.`
              : `Your consulting session is coming up at ${timeStr}.`;
          // P3-3-F19: render through the branded OxSteed template with a text
          // part instead of raw inline HTML.
          const dateTimeStr = sessionDateTime.toLocaleString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: zone, timeZoneName: 'short' });
          const rendered = renderOxSteedEmail({
            language: 'en',
            eyebrow: 'OXSTEED CONSULTING',
            title: subject,
            intro: `Hi ${session.first_name || 'there'},`,
            bodyText: `${body}\n\nSession details:\nDate and time: ${dateTimeStr}\nDuration: ${session.duration_minutes || 120} minutes\nType: ${session.meeting_type || 'zoom'}\nMeeting link: ${meetingText}\n\nPlease be ready to join 5 minutes early.\n\nBest regards,\nThe OxSteed Consulting Team`,
            bodyHtml: `<p>${escapeHtml(body)}</p><p><strong>Session details:</strong></p><ul><li><strong>Date and time:</strong> ${escapeHtml(dateTimeStr)}</li><li><strong>Duration:</strong> ${escapeHtml(String(session.duration_minutes || 120))} minutes</li><li><strong>Type:</strong> ${escapeHtml(session.meeting_type || 'zoom')}</li><li><strong>Meeting link:</strong> ${meetingUrl ? `<a href="${escapeHtml(meetingUrl)}">${escapeHtml(meetingUrl)}</a>` : escapeHtml(meetingText)}</li></ul><p>Please be ready to join 5 minutes early.</p><p>Best regards,<br>The OxSteed Consulting Team</p>`,
            footerText: 'You are receiving this message because you booked an OxSteed consulting session.',
          });
          await sendEmailOrThrow({
            to: session.email,
            idempotencyKey: `consulting-session-reminder:${session.id}:${session.reminder_schedule_revision}:${session.lead}`,
            subject,
            text: rendered.text,
            html: rendered.html,
          });

          // Mark reminder as sent
          const stamp = session.lead === '1h' ? 'reminder_1h_sent_at' : 'reminder_24h_sent_at';
          await client.query(
            `UPDATE consulting_sessions_scheduled SET ${stamp} = NOW(), reminder_sent_at = NOW(), reminder_retry_after=NULL
              WHERE id = $1 AND reminder_schedule_revision = $2`,
            [session.id, session.reminder_schedule_revision]
          );
          return true;
          }, 'consulting_reminder');
          if (delivered) sent++;
        } catch (sessionErr) {
          failed++;
          await db.query("UPDATE consulting_sessions_scheduled SET reminder_attempt_revision=$2, reminder_attempt_lead=$3, reminder_retry_after=NOW()+interval '30 minutes' WHERE id=$1 AND reminder_schedule_revision=$2",[candidate.id,candidate.reminder_schedule_revision,candidate.lead]).catch(err=>logger.warn('Consulting reminder retry fence failed',{error:err.message}));
          logger.error('Failed to send consulting session reminder', {
            session_id: candidate.session_id,
            error: sessionErr.message,
          });
        }
      }

      if (sessionsDue.length > 0) {
        logger.info('Consulting session reminders complete', {
          total: sessionsDue.length,
          sent,
          failed,
        });
      }
    } catch (err) {
      logger.error('Consulting session reminder job failed', { error: err.message });
    }
}
const startConsultingSessionReminders = () => cron.schedule('*/15 * * * *', processConsultingSessionReminders, { timezone: 'America/New_York' });
module.exports = { startConsultingSessionReminders, processConsultingSessionReminders };
