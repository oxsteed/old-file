// server/controllers/calendarNotificationController.js
//
// Three responsibilities:
//   * HTTP endpoints: list / mark-read / stats for the current user.
//   * Cron worker: processReminderNotifications() - fired by jobs/calendarReminders.
//   * Helper: respect quiet-hours and notification_preferences.

const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { userContactRead: contactRead } = require('../security/userContactRead');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');
const emailService = require('../services/emailService');
const { sendNotification } = require('../services/notificationService');
const { sendSMSIfOptedIn } = require('../services/smsNotificationService');
const { broadcastToUser } = require('../services/socketService');
const { renderAppointmentEmail, renderAppointmentSms } = require('../utils/calendarEmails');
const { tNotif } = require('../utils/i18n');

const REMINDER_TYPES = new Set([
  'appointment_requested',
  'appointment_confirmed',
  'appointment_cancelled',
  'appointment_rescheduled',
  'reschedule_proposed',
  'reschedule_declined',
  'reminder_24h',
  'reminder_2h',
  'reminder_same_day',
  'appointment_completed',
]);

function subjectForType(type, language = 'en') {
  return tNotif(type, language).title || tNotif('appointment_requested', language).title;
}

// ─── HTTP: list pending + sent notifications ─────────────────
exports.getPendingNotifications = async (req, res, next) => {
  const userId = req.user.id;
  try {
    const result = await pool.query(
      `SELECT cn.*,
              a.scheduled_start_time,
              a.service_description,
              a.customer_id,
              a.helper_id,
              other.first_name        AS other_name,
              other.profile_photo_url AS other_avatar
         FROM calendar_notifications cn
         JOIN appointments a ON cn.appointment_id = a.id
         JOIN users recipient ON recipient.id = cn.user_id
                                    AND recipient.is_active = TRUE
                                    AND recipient.deleted_at IS NULL
         LEFT JOIN users other ON other.id = CASE
              WHEN cn.user_id = a.customer_id THEN a.helper_id
              ELSE a.customer_id
            END
        WHERE cn.user_id = $1
          AND cn.status IN ('pending','sent')
        ORDER BY cn.created_at DESC
        LIMIT 50`,
      [userId]
    );
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
};

// ─── HTTP: mark as read ──────────────────────────────────────
exports.markNotificationAsRead = async (req, res, next) => {
  const { id } = req.params;
  const userId = req.user.id;

  try {
    if (!/^\d+$/.test(String(id))) {
      throw new AppError('Invalid notification id', 400, 'validation_failed', { id: 'Must be a numeric ID' });
    }

    const r = await pool.query(
      `UPDATE calendar_notifications
          SET opened_at = COALESCE(opened_at, now())
        WHERE id = $1 AND user_id = $2
        RETURNING *`,
      [id, userId]
    );
    if (r.rows.length === 0) {
      throw new AppError('Notification not found', 404, 'not_found');
    }
    res.json(r.rows[0]);
  } catch (err) {
    next(err);
  }
};

// ─── HTTP: stats (last 30 days) ──────────────────────────────
exports.getNotificationStats = async (req, res, next) => {
  const userId = req.user.id;
  try {
    const r = await pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'pending')::int                                 AS pending_count,
         COUNT(*) FILTER (WHERE opened_at IS NULL AND status = 'sent')::int              AS unread_count,
         COUNT(*)::int                                                                    AS total_count
       FROM calendar_notifications
       WHERE user_id = $1
         AND created_at > now() - interval '30 days'`,
      [userId]
    );
    res.json(r.rows[0]);
  } catch (err) {
    next(err);
  }
};

// Operator visibility for failed reminders. Keep this separate from the
// user-facing feed so an operator can distinguish provider failures from
// unread in-app notifications.
exports.getFailedNotifications = async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT cn.id, cn.user_id, cn.appointment_id, cn.notification_type,
              cn.channel, cn.status, cn.attempts, cn.last_attempt_at,
              cn.next_attempt_at, cn.error_message, cn.created_at
         FROM calendar_notifications cn
        WHERE cn.status = 'failed'
        ORDER BY cn.created_at DESC
        LIMIT 100`
    );
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
};

exports.retryFailedNotification = async (req, res, next) => {
  const id = String(req.params.id || '');
  if (!/^\d+$/.test(id)) return next(new AppError('Invalid notification id', 400, 'validation_failed'));
  try {
    const result = await pool.query(
      `UPDATE calendar_notifications
          SET status = 'pending', attempts = 0, last_attempt_at = NULL,
              next_attempt_at = NOW(), error_message = NULL
        WHERE id = $1 AND status = 'failed'
        RETURNING *`,
      [id]
    );
    if (!result.rows.length) throw new AppError('Failed notification not found', 404, 'not_found');
    res.json(result.rows[0]);
  } catch (err) {
    next(err);
  }
};

// ─── CRON: dispatch due notifications ────────────────────────
const dueQuery = `SELECT cn.id                AS notification_id,
              cn.user_id,
              (SELECT preferred_language FROM users WHERE id = cn.user_id LIMIT 1) AS recipient_preferred_language,
              cn.appointment_id,
              cn.notification_type,
              cn.channel, cn.delivered_channels,
              a.customer_id, a.helper_id, a.service_description,
              a.scheduled_start_time, a.location_address,
              cust.first_name AS customer_name, hlp.first_name AS helper_name,
              ${contactRead.encrypted ? `${contactRead.project(['email','phone'], 'recipient')}, recipient.phone_verified, recipient.phone_number` : 'cust.email AS customer_email, cust.phone AS customer_phone, hlp.email AS helper_email, hlp.phone AS helper_phone'},
              np.appointment_confirmed_channels,
              np.appointment_cancelled_channels,
              np.reminder_24h_channels,
              np.reminder_2h_channels,
              np.reminder_same_day_channels,
              np.quiet_hours_start,
              np.quiet_hours_end,
              np.quiet_hours_enabled,
              np.timezone
         FROM calendar_notifications cn
         JOIN appointments a   ON a.id = cn.appointment_id
         JOIN users recipient  ON recipient.id = cn.user_id
                              AND recipient.is_active = TRUE
                              AND recipient.deleted_at IS NULL
         LEFT JOIN users cust  ON cust.id = a.customer_id
         LEFT JOIN users hlp   ON hlp.id  = a.helper_id
         LEFT JOIN notification_preferences np ON np.user_id = cn.user_id
        WHERE cn.status IN ('pending', 'failed')
          AND COALESCE(cn.next_attempt_at, cn.scheduled_send_at) <= now()
          AND cn.attempts < 5
          AND (
            (cn.notification_type = 'appointment_cancelled' AND a.status = 'cancelled')
            OR (cn.notification_type = 'appointment_completed' AND a.status = 'completed')
            OR (cn.notification_type NOT IN ('appointment_cancelled','appointment_completed')
                AND a.status IN ('requested','confirmed','in_progress')
                AND (cn.notification_type NOT LIKE 'reminder_%' OR a.scheduled_start_time > clock_timestamp()))
          )`;

exports.processReminderNotifications = async () => {
  let dueRows;
  try {
    const result = await pool.query(dueQuery + ' ORDER BY cn.scheduled_send_at, cn.id LIMIT 100');
    dueRows = result.rows;
  } catch (err) {
    logger.error('processReminderNotifications: query failed', { err: err.message });
    return;
  }

  for (const row of dueRows) {
    try {
      await withTransaction(pool, async (client) => {
        // Lock in the same order as lifecycle writes (appointment then event).
        // Re-read after acquiring the lock so cancellation/reschedule cannot
        // race a cached row or be overwritten by a stale worker.
        await client.query('SELECT id FROM appointments WHERE id = $1 FOR UPDATE', [row.appointment_id]);
        const { rows: [current] } = await client.query(
          dueQuery + ' AND cn.id = $1 FOR UPDATE OF cn', [row.notification_id]
        );
        if (!current) return;
        if (current.quiet_hours_enabled && current.quiet_hours_start && current.quiet_hours_end &&
            isInQuietHours(current.timezone || 'UTC', current.quiet_hours_start, current.quiet_hours_end)) {
          // A deferral is not an attempt; move it out of the current batch.
          await client.query(
            `UPDATE calendar_notifications SET next_attempt_at = now() + interval '5 minutes' WHERE id = $1`,
            [current.notification_id]
          );
          return;
        }
        const claimed = await client.query(
          `UPDATE calendar_notifications SET attempts = attempts + 1, last_attempt_at = NOW()
            WHERE id = $1 AND status IN ('pending', 'failed') RETURNING id`, [current.notification_id]
        );
        if (!claimed.rows.length) return;
        await dispatchNotification(current, client);
      }, 'calendar_notification_dispatch');
    } catch (err) {
      // dispatchNotification already updates cn.status = 'failed';
      // this catch is the outer safety net.
      logger.warn('Calendar notification dispatch threw', {
        notification_id: row.notification_id,
        err: err.message,
      });
    }
  }

  if (dueRows.length > 0) {
    logger.info('Calendar reminders processed', { count: dueRows.length });
  }
};

// ─── internal: dispatch one notification ─────────────────────
async function dispatchNotification(row, client) {
  const {
    notification_id,
    user_id,
    appointment_id,
    notification_type,
    channel,
    recipient_preferred_language,
    customer_id, helper_id,
    customer_email, customer_name, customer_phone,
    helper_email,   helper_name,   helper_phone,
    service_description,
    scheduled_start_time,
    location_address,
    appointment_confirmed_channels,
    appointment_cancelled_channels,
    reminder_24h_channels,
    reminder_2h_channels,
    reminder_same_day_channels,
    quiet_hours_start, quiet_hours_end, quiet_hours_enabled, timezone,
  } = row;

  const isCustomer = user_id === customer_id;
  const recipientEmail = isCustomer ? customer_email : helper_email;
  const recipientName  = isCustomer ? customer_name  : helper_name;
  const recipientPhone = isCustomer ? customer_phone : helper_phone;
  const otherName      = isCustomer ? helper_name    : customer_name;
  const recipientLanguage = recipient_preferred_language || 'en';

  // Resolve channels:
  //   * Each row has its own `channel` (we usually create rows with channel='in_app');
  //   * For email/sms reminders we look at the user's preference array and broadcast
  //     in-app + email + sms as appropriate. If no prefs row exists yet, fall back
  //     to the row's `channel`.
  const prefMap = {
    appointment_confirmed: appointment_confirmed_channels,
    appointment_cancelled: appointment_cancelled_channels,
    reminder_24h:          reminder_24h_channels,
    reminder_2h:           reminder_2h_channels,
    reminder_same_day:     reminder_same_day_channels,
  };
  const actualParty = user_id === customer_id || user_id === helper_id;
  const channels = !actualParty ? [] : [...new Set(prefMap[notification_type] ??
    (notification_type === 'appointment_confirmed' ? ['in_app', 'email'] : [channel]))];
  const delivered = new Set(row.delivered_channels || []);
  let lastError = actualParty ? null : 'recipient is not an appointment participant';

  // In-app: persist a notifications row through sendNotification (in-app
  // channel only) so the reminder renders in the notification centre even
  // when the user is offline. The socket broadcast stays for realtime
  // clients, but `sent` now depends on the persisted row, not on the
  // fire-and-forget broadcast: an opted-out or undelivered row leaves the
  // reminder failed so it retries instead of being marked sent.
  if (channels.includes('in_app') && !delivered.has('in_app')) {
    try {
      broadcastToUser(user_id, 'calendar:notification', {
        type: notification_type,
        appointmentId: appointment_id,
        otherName,
        service: service_description,
        startTime: scheduled_start_time,
      });
      const inAppResult = await sendNotification({
        userId: user_id,
        type: notification_type,
        title: subjectForType(notification_type, recipientLanguage),
        body: renderAppointmentSms(notification_type, {
          recipientName: recipientName || '',
          when: scheduled_start_time,
        }, recipientLanguage).replace(/ - OxSteed$/, ''),
        data: {
          appointment_id,
          notification_type,
          otherName,
          service: service_description,
          startTime: scheduled_start_time,
        },
        action_url: `/calendar/appointments/${appointment_id}`,
        idempotencyKey: `calendar-reminder:${notification_id}`,
        inAppChannel: true,
        pushChannel: false,
        emailChannel: false,
      });
      const rowDelivered = inAppResult?.delivered
        ? inAppResult.delivered.inApp === true
        : inAppResult?.success === true;
      if (rowDelivered) delivered.add('in_app');
      else lastError = `in_app: ${inAppResult?.error || inAppResult?.reason || 'not delivered'}`;
    } catch (err) {
      lastError = err.message;
    }
  }

  // Email
  if (channels.includes('email') && !delivered.has('email')) {
    try {
      const emailTarget = contactRead.encrypted ? contactRead.hydrate(row, ['email'], { rowId: user_id }).email : recipientEmail;
      if (!emailTarget) throw new Error('current email destination unavailable');
      const html = renderAppointmentEmail(notification_type, {
        recipientName: recipientName || 'there',
        otherName,
        service: service_description,
        when: scheduled_start_time,
        location: location_address,
      }, recipientLanguage);
      // Review P3-844: emailService.send throws EmailDeliveryError on provider
      // failure but returns null when no provider is configured. A null
      // result must NOT count as sent, or the notification is lost silently
      // instead of being retried with backoff.
      const emailResult = await emailService.send({
        to: emailTarget,
        subject: subjectForType(notification_type, recipientLanguage),
        html,
        idempotencyKey: `calendar-reminder:${notification_id}:email`,
      });
      if (emailResult) {
        delivered.add('email');
      } else {
        lastError = 'email: provider not configured';
      }
    } catch (err) {
      lastError = `email: ${err.message}`;
    }
  }

  // SMS — Item 14: through sendSMSIfOptedIn, which checks the verified
  // number, sms_enabled, the SMS master toggle, the per-type key, the
  // sms_opt_outs STOP list, and the 5-minute rate limit. The old sendSMS
  // path (sendTransactionalSMS) checked none of those. Reminder types pass
  // smsType 'reminder', but there is NO sms_reminder column on
  // notification_preferences — the only sms_reminder columns are
  // per-interview flags on careers interview tables — so the per-type
  // lookup reads absent and defaults to allowed. Reminder SMS is governed
  // by the checks above, not by a reminder toggle; the behaviour is safe,
  // the earlier comment claiming a toggle was wrong.
  if (channels.includes('sms') && !delivered.has('sms')) {
    try {
      if (contactRead.encrypted && !contactRead.verifiedSmsTarget(contactRead.hydrate(row, ['phone'], { rowId: user_id }))) throw new Error('current verified SMS destination unavailable');
      const body = renderAppointmentSms(notification_type, {
        recipientName: recipientName || '',
        when: scheduled_start_time,
      }, recipientLanguage);
      const smsType = String(notification_type).startsWith('reminder') ? 'reminder' : notification_type;
      const smsSent = await sendSMSIfOptedIn(user_id, body, smsType);
      if (smsSent) delivered.add('sms');
      else lastError = 'sms: opted out, unverified, or rate-limited';
    } catch (err) {
      lastError = `sms: ${err.message}`;
    }
  }

  const sent = actualParty && channels.every(c => delivered.has(c));
  await client.query(
    `UPDATE calendar_notifications
        SET status        = $1::text,
            delivered_channels = $4,
            sent_at       = CASE WHEN $1::text = 'sent' THEN now() ELSE sent_at END,
            error_message = $2,
            next_attempt_at = CASE
              WHEN $1::text = 'failed' THEN NOW() + LEAST(60, POWER(2, GREATEST(attempts - 1, 0))) * INTERVAL '1 minute'
              ELSE NULL
            END
      WHERE id = $3 AND status IN ('pending','failed')`,
    [sent ? 'sent' : 'failed', sent ? null : (lastError || 'channel not delivered'), notification_id, [...delivered]]
  );
}

// ─── internal: quiet-hours check ─────────────────────────────
function isInQuietHours(timezone, startHHMM, endHHMM) {
  try {
    const [sh, sm] = String(startHHMM).split(':').map(Number);
    const [eh, em] = String(endHHMM).split(':').map(Number);
    if ([sh, sm, eh, em].some(n => Number.isNaN(n))) return false;

    const formatter = new Intl.DateTimeFormat('en-US', {
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: timezone,
    });
    const parts = formatter.formatToParts(new Date());
    const hr = Number(parts.find(p => p.type === 'hour')?.value || 0);
    const mn = Number(parts.find(p => p.type === 'minute')?.value || 0);
    const cur = hr * 60 + mn;
    const start = sh * 60 + sm;
    const end = eh * 60 + em;
    return start <= end
      ? (cur >= start && cur < end)
      : (cur >= start || cur < end);
  } catch (err) {
    logger.warn('Quiet-hours evaluation failed; treating as not-quiet', {
      timezone, err: err.message,
    });
    return false;
  }
}
