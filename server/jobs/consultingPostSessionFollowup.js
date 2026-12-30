const cron = require('node-cron');
const db = require('../db');
const { sendEmailOrThrow } = require('../utils/email');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const escapeHtml = require('../utils/escapeHtml');
const logger = require('../utils/logger');
const { sessionStartInstant } = require('../utils/consultingTimezone');
const {
  mintFeedbackToken,
  recordFollowup,
} = require('../utils/consultingFeedbackToken');

/**
 * Every day at 6pm Eastern
 * Check for consulting sessions completed today and send follow-up emails
 * with action items and feedback request to customers.
 *
 * G10-26 repair (Dec 6 Slice C): the old query joined
 * consulting_sessions_scheduled and required status='completed' AND
 * DATE(updated_at)=CURRENT_DATE, so admin-created sessions (which never
 * get a scheduled row) never got a token, and any session completed while
 * workers were down was never retried. The query now starts from
 * consulting_sessions with a LEFT JOIN, covers completions from the last
 * 30 days, and skips only sessions with a post-session follow-up or a
 * submitted feedback row on record — so a missed night is retried the
 * next night instead of silently dropped.
 */
async function runConsultingPostSessionFollowup() {
  try {
    // Completed sessions from the last 30 days with no post-session
    // follow-up or submitted feedback on record, whether or not they
    // have a scheduled row. The scheduled row is a LEFT JOIN: an
    // admin-created session completes with no appointment row at all.
    const { rows: completedSessions } = await db.query(
      `SELECT
          cs.id AS session_id,
          css.id AS scheduled_id,
          css.scheduled_date::text AS scheduled_date,
          css.scheduled_time,
          css.timezone,
          cs.scheduled_at,
          cs.email,
          cs.first_name,
          cs.business_name,
          cons_u.first_name as consultant_first_name,
          cons_u.last_name as consultant_last_name
        FROM consulting_sessions cs
        LEFT JOIN consulting_sessions_scheduled css ON css.session_id = cs.id
        LEFT JOIN consultants c ON cs.consultant_id = c.id
        LEFT JOIN users cons_u ON c.user_id = cons_u.id
        WHERE cs.status = 'completed'
          AND cs.updated_at >= NOW() - INTERVAL '30 days'
          AND NOT EXISTS (
            SELECT 1 FROM consulting_session_followups csf
            WHERE csf.followup_type IN ('post_session', 'feedback')
              AND (csf.session_scheduled_id = css.id OR csf.session_id = cs.id)
          )
        ORDER BY cs.updated_at ASC`
    );

    let sent = 0;
    let failed = 0;

    // A session with several scheduled rows comes back once per row; one
    // session gets one follow-up (the first row's key binds the email).
    const seenSessions = new Set();
    const uniqueSessions = completedSessions.filter((row) => {
      if (seenSessions.has(row.session_id)) return false;
      seenSessions.add(row.session_id);
      return true;
    });

    for (const session of uniqueSessions) {
      try {
        const minted = await mintFeedbackToken(db, session.session_id);
        if (!minted) {
          failed++;
          logger.error('Failed to mint post-session feedback token', {
            session_id: session.session_id,
          });
          continue;
        }
        const feedbackToken = minted.token;
        const feedbackUrl = minted.url;

        // Fetch action items for this session that are visible to client
        const { rows: actionItems } = await db.query(
          `SELECT id, title, description, due_date, priority, assigned_to_type
            FROM consulting_action_items
            WHERE session_id = $1 AND client_visible = true
            ORDER BY priority DESC, due_date ASC`,
          [session.session_id]
        );

        const consultantName = session.consultant_first_name
          ? `${session.consultant_first_name} ${session.consultant_last_name}`
          : 'Your Consultant';

        // Build action items as escaped HTML + plain text for the branded
        // template (P3-3-F19: no raw untemplated HTML, always a text part).
        let actionItemsHtml = '';
        let actionItemsText = '';
        if (actionItems.length > 0) {
          actionItemsHtml = '<h3>Action Items:</h3><ul>';
          actionItemsText = 'Action items:\n';
          for (const item of actionItems) {
            const dueDate = item.due_date ? new Date(item.due_date).toLocaleDateString('en-US') : 'N/A';
            const priorityLabel = item.priority
              ? item.priority.charAt(0).toUpperCase() + item.priority.slice(1)
              : 'Normal';
            actionItemsHtml += `<li><strong>${escapeHtml(item.title)}</strong> (${escapeHtml(priorityLabel)} Priority, Due: ${escapeHtml(dueDate)})${item.description ? `<br/><em>${escapeHtml(item.description)}</em>` : ''}</li>`;
            actionItemsText += `- ${item.title} (${priorityLabel} priority, due: ${dueDate})${item.description ? ` - ${item.description}` : ''}\n`;
          }
          actionItemsHtml += '</ul>';
        } else {
          actionItemsHtml = '<p>No action items assigned at this time.</p>';
          actionItemsText = 'No action items assigned at this time.\n';
        }

        // The session date is a wall-clock date/time in the stored zone
        // (or the legacy scheduled_at instant when there is no
        // scheduled row); render it in that zone, never the server's.
        let sessionDateStr = 'your recent session';
        if (session.scheduled_date && session.scheduled_time) {
          const start = sessionStartInstant(
            session.scheduled_date instanceof Date
              ? session.scheduled_date.toISOString().slice(0, 10)
              : session.scheduled_date,
            session.scheduled_time,
            session.timezone,
          );
          sessionDateStr = start.toLocaleDateString('en-US', {
            timeZone: session.timezone || 'America/New_York',
          });
        } else if (session.scheduled_at) {
          sessionDateStr = new Date(session.scheduled_at).toLocaleDateString('en-US');
        }
        const appBase = process.env.APP_URL || process.env.CLIENT_URL || 'https://oxsteed.com';
        const postSession = renderOxSteedEmail({
          language: 'en',
          eyebrow: 'OXSTEED CONSULTING',
          title: 'Thank you for your session',
          intro: `Hi ${session.first_name || 'there'},`,
          bodyText: `Thank you for participating in your consulting session with ${consultantName} on ${sessionDateStr}.\n\nWe hope you found the session valuable and actionable. Below are the action items discussed:\n\n${actionItemsText}\nNext steps:\n- Review the action items above.\n- Work on items assigned to you according to the due dates.\n- Reach out if you have any questions or need clarification.\n- Schedule your next session when you are ready for the next phase.\n\nReady to execute? Find a helper on OxSteed: ${appBase}/post-job (or browse helpers: ${appBase}/helpers). Many action items benefit from hands-on help while you focus on growing your business.\n\nWe would love to hear about your experience. Please provide your feedback here (takes less than 2 minutes): ${feedbackUrl}\n\nBest regards,\nThe OxSteed Consulting Team`,
          bodyHtml: `<p>Thank you for participating in your consulting session with ${escapeHtml(consultantName)} on ${escapeHtml(sessionDateStr)}.</p><p>We hope you found the session valuable and actionable. Below are the action items discussed:</p>${actionItemsHtml}<p><strong>Next steps:</strong></p><ul><li>Review the action items above</li><li>Work on items assigned to you according to the due dates</li><li>Reach out if you have any questions or need clarification</li><li>Schedule your next session when you are ready for the next phase</li></ul><p>Many action items benefit from hands-on help. <a href="${escapeHtml(appBase)}/post-job">Post a job</a> or <a href="${escapeHtml(appBase)}/helpers">browse helpers</a> on OxSteed while you focus on growing your business.</p><p>We would love to hear about your experience. <a href="${escapeHtml(feedbackUrl)}">Please provide your feedback here</a> (takes less than 2 minutes).</p><p>Best regards,<br>The OxSteed Consulting Team</p>`,
          footerText: 'You are receiving this message because you booked an OxSteed consulting session.',
          cta: { url: feedbackUrl, label: 'Share your feedback' },
        });

        // Send follow-up email to customer. The idempotency key binds to
        // the scheduled row when one exists, otherwise to the session, so
        // a retried run can never double-email the same appointment.
        const idempotencyKey = session.scheduled_id
          ? `consulting-post-session:${session.scheduled_id}`
          : `consulting-post-session:session-${session.session_id}`;
        await sendEmailOrThrow({
          to: session.email,
          idempotencyKey,
          subject: 'Thank You for Your OxSteed Consulting Session',
          text: postSession.text,
          html: postSession.html,
        });

        // Record that follow-up was sent, keyed to the scheduled row
        // when one exists and to the session otherwise. This is what
        // keeps the next night's run from re-sending — and what lets a
        // missed completion be retried until it lands.
        // The email is out, so a failed record must not look like a failed
        // send (which would re-send tomorrow). Retry the record once, then
        // log loudly with what is needed to reconcile.
        let recorded = false;
        for (let attempt = 0; attempt < 2 && !recorded; attempt++) {
          try {
            await recordFollowup(db, {
              scheduledId: session.scheduled_id || null,
              sessionId: session.session_id,
              followupType: 'post_session',
            });
            recorded = true;
          } catch (recordErr) {
            logger.error('Post-session follow-up email sent but not recorded', {
              session_id: session.session_id,
              attempt: attempt + 1,
              error: recordErr.message,
            });
          }
        }

        sent++;
      } catch (sessionErr) {
        failed++;
        logger.error('Failed to send post-session follow-up email', {
          session_id: session.session_id,
          error: sessionErr.message,
        });
      }
    }

    if (uniqueSessions.length > 0) {
      logger.info('Consulting post-session follow-ups complete', {
        total: uniqueSessions.length,
        sent,
        failed,
      });
    }
    return { total: uniqueSessions.length, sent, failed };
  } catch (err) {
    logger.error('Consulting post-session follow-up job failed', { error: err.message });
    return { total: 0, sent: 0, failed: 0 };
  }
}

const startConsultingPostSessionFollowup = () => {
  cron.schedule('0 18 * * *', runConsultingPostSessionFollowup, { timezone: 'America/New_York' });
};

module.exports = { startConsultingPostSessionFollowup, runConsultingPostSessionFollowup };
