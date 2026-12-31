'use strict';
const db = require('../db');
const { getGuestViewerPrefs, notificationAllowed } = require('./guestInquiryPrefs');
const { mentionsRecipient } = require('./msgNotifyService');
const logger = require('../utils/logger');

async function deliverGuestInquiry({ notification, sessionId, messageId = null,
  body = '', emit = null, dbClient = db }) {
  const prefs = await getGuestViewerPrefs(dbClient, notification.userId, sessionId);
  if (!prefs) return { authorized: false, notified: false };
  const allowed = notificationAllowed(prefs, body);
  // Muting does not hide durable chat traffic from its authorized viewer.
  // Only alert UI is suppressed, never the unread count or active timeline.
  if (emit) emit(allowed);
  if (!allowed) return { authorized: true, notified: false };
  if (prefs.email_digest) {
    // Do not send email prematurely if queueing fails; retain immediate
    // in-app/push, surface the server error for operational recovery.
    try {
      await dbClient.query(
        `INSERT INTO guest_inquiry_email_reminders (user_id, session_id, message_id, event_key, mentioned)
           VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (event_key) DO NOTHING`,
        [notification.userId, sessionId, messageId, notification.idempotencyKey, mentionsRecipient(body, prefs.first_name)]
      );
    } catch (err) {
      logger.error('Guest inquiry email reminder enqueue failed', { error: err.message });
    }
  }
  const { sendNotification } = require('./notificationService');
  // This path delivers only guest-message alerts; do not let a caller
  // accidentally route a different notification type or bypass a channel.
  await sendNotification({
    userId: notification.userId,
    type: 'new_message',
    title: notification.title,
    body: notification.body,
    data: notification.data,
    action_url: notification.action_url,
    idempotencyKey: notification.idempotencyKey,
    emailChannel: !prefs.email_digest,
  });
  return { authorized: true, notified: true };
}

module.exports = { deliverGuestInquiry };
