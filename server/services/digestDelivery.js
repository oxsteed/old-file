'use strict';
const {userContactRead:contactRead}=require('../security/userContactRead');
const digestEncryption=require('../security/emailDigestSnapshotEncryption');



/**
 * digestDelivery.js — ONE shared delivery path for digest/summary email.
 *
 * Notifications audit, Track D (follow-up: build shared helpers over
 * one-off patches — the AI surfaces batch and Group 5 stack on this
 * branch and reuse them).
 *
 * Weekly summaries flow through sendNotification, whose email leg already
 * honors preferences, email_frequency and the digest queue; reengagement
 * nudges and discover digests used to call sendEmail directly and bypass
 * all of that. They now flow through here instead, so the preference
 * check, email-frequency honoring and digest-queue dead-letter handling
 * live in exactly one place:
 *
 *   - decideEmailDelivery: pure preference/frequency decision.
 *   - loadDigestRecipient: user + notification_preferences in one query.
 *   - deliverDigestEmail: skip (unsubscribed / email off / frequency
 *     off), queue into email_digest_queue (daily/weekly frequency), or
 *     send now (real-time). Never marks anything sent on a failed or
 *     unknown delivery; a failed queue insert falls back to realtime
 *     send (mirroring sendNotification) rather than dropping the mail.
 *
 * The digest queue's dead-letter handling (purge + attempt counting,
 * item 28) lives in this module too and is wired by emailDigestBatch.
 *
 * `queryable` is any { query } object (db, pool, or a fence db) so
 * fenced callers route writes through their fence.
 */

const { sendEmail } = require('../utils/email');
const logger = require('../utils/logger');

// Rows that fail this many consecutive delivery attempts are
// dead-lettered: excluded from selection and purged after retention.
const DIGEST_MAX_ATTEMPTS = 3;
const DIGEST_DEAD_LETTER_RETENTION_DAYS = 30;

/**
 * Pure decision over a loaded recipient. `skipWhenPrefFalse` names extra
 * per-type preference keys that must not be false (e.g. marketing_emails
 * for reengagement mail). Absent preference rows default to allowed
 * (opt-out semantics, matching prefAllows in notificationService).
 * N1: `type` is the notification type being delivered; a per-type
 * email opt-out in notification_type_opt_outs skips the mail, so the
 * Settings toggle actually stops digest mail for that type.
 */
function decideEmailDelivery(recipient, { skipWhenPrefFalse = [], type = null } = {}) {
  if (!recipient || !recipient.email) return { action: 'skip', reason: 'no_recipient' };
  if (recipient.deletedAt) return { action: 'skip', reason: 'user_deleted' };
  if (recipient.isActive === false) return { action: 'skip', reason: 'user_inactive' };
  const prefs = recipient.prefs || {};
  if (prefs.unsubscribe_all === true) return { action: 'skip', reason: 'unsubscribed_all' };
  if (prefs.email_notifications === false) return { action: 'skip', reason: 'email_notifications_off' };
  if (type && Array.isArray(prefs.type_opt_outs) && prefs.type_opt_outs.includes(`${type}|email`)) {
    return { action: 'skip', reason: `type_opted_out:${type}` };
  }
  for (const key of skipWhenPrefFalse) {
    if (prefs[key] === false) return { action: 'skip', reason: `pref_off:${key}` };
  }
  const frequency = String(prefs.email_frequency || 'real-time');
  if (frequency === 'off') return { action: 'skip', reason: 'frequency_off' };
  if (frequency === 'daily' || frequency === 'weekly') {
    return { action: 'queue', reason: 'frequency_digest', digestType: frequency };
  }
  return { action: 'send', reason: 'real_time' };
}

async function loadDigestRecipient(queryable, userId) {
  const { rows } = await queryable.query(
    `SELECT u.id, ${contactRead.project(['email'],'u')}, u.first_name, u.preferred_language,
            u.deleted_at, u.is_active,
            np.unsubscribe_all, np.email_notifications, np.email_frequency,
            np.marketing_emails,
            COALESCE((SELECT json_agg(notification_type || '|' || channel)
                        FROM notification_type_opt_outs o
                       WHERE o.user_id = u.id), '[]'::json) AS type_opt_outs
       FROM users u
       LEFT JOIN notification_preferences np ON np.user_id = u.id
      WHERE u.id = $1`,
    [userId]
  );
  if (!rows.length) return null;
  const raw=rows[0];
  const row=contactRead.encrypted&&(raw.deleted_at||raw.is_active===false)?{...raw,email:null}:contactRead.hydrate(raw,['email']);
  return {
    userId: row.id,
    email: row.email,
    firstName: row.first_name,
    preferredLanguage: row.preferred_language,
    deletedAt: row.deleted_at,
    isActive: row.is_active,
    prefs: {
      unsubscribe_all: row.unsubscribe_all,
      email_notifications: row.email_notifications,
      email_frequency: row.email_frequency,
      marketing_emails: row.marketing_emails,
      // N1: per-type opt-outs ride along so decideEmailDelivery can
      // honour the Settings toggle for this type.
      type_opt_outs: row.type_opt_outs || [],
    },
  };
}

/**
 * Deliver one digest/summary email through the shared path.
 * Returns { delivered, queued, reason, digestType?, error? }.
 * `recipient` may be preloaded (loadDigestRecipient) to avoid a second
 * query; otherwise it is loaded here. `deliveryKey` dedupes the digest
 * queue insert and the provider send; pass a stable per-content key.
 */
async function deliverDigestEmail(queryable, {
  userId,
  recipient: preloadedRecipient,
  type,
  subject,
  text,
  html,
  headers,
  deliveryKey,
  skipWhenPrefFalse = [],
}) {
  let recipient = preloadedRecipient || (await loadDigestRecipient(queryable, userId));
  // N1: a preloaded recipient (the reengagement job builds prefs from
  // its own query) carries no per-type opt-outs. Load them here so the
  // decision below sees the same opt-outs a fresh load would; a lookup
  // failure fails closed (no mail) like prefAllows.
  if (recipient && recipient.prefs && recipient.prefs.type_opt_outs === undefined) {
    try {
      const { rows } = await queryable.query(
        `SELECT notification_type || '|' || channel AS opt_out
           FROM notification_type_opt_outs WHERE user_id = $1`,
        [recipient.userId],
      );
      recipient = {
        ...recipient,
        prefs: { ...recipient.prefs, type_opt_outs: rows.map((r) => r.opt_out) },
      };
    } catch (err) {
      logger.warn('[digestDelivery] type opt-out lookup failed; skipping email', { userId, type, error: err.message });
      return { delivered: false, queued: false, reason: 'opt_out_lookup_failed', error: err.message };
    }
  }
  const decision = decideEmailDelivery(recipient, { skipWhenPrefFalse, type });
  if (decision.action === 'skip') {
    logger.debug('[digestDelivery] email skipped by preference', { userId, type, reason: decision.reason });
    return { delivered: false, queued: false, reason: decision.reason };
  }
  if (decision.action === 'queue') {
    try {
      await digestEncryption.insertSnapshot(queryable,
        [recipient.userId, decision.digestType, type, subject || type, text || '', deliveryKey || null]
      );
      return { delivered: false, queued: true, reason: 'queued_for_digest', digestType: decision.digestType };
    } catch (queueErr) {
      if (digestEncryption.STAGE_EMAIL_DIGEST_SNAPSHOTS) {
        logger.warn('[digestDelivery] staged digest snapshot unavailable', { userId, type });
        return { delivered: false, queued: false, reason: 'digest_snapshot_unavailable' };
      }
      // Fail open on the queue write: the user still gets the email, just
      // immediately instead of in the digest. Never drop it silently.
      logger.warn('[digestDelivery] digest queue insert failed; sending realtime', {
        userId, type, error: queueErr.message,
      });
    }
  }
  let delivery;
  try {
    delivery = await sendEmail({
      to: recipient.email,
      subject,
      ...(html ? { html } : {}),
      ...(text ? { text } : {}),
      ...(headers ? { headers } : {}),
      ...(deliveryKey ? { idempotencyKey: deliveryKey } : {}),
    });
  } catch (err) {
    logger.warn('[digestDelivery] email delivery threw', { userId, type, error: err.message });
    return { delivered: false, queued: false, reason: 'delivery_failed', error: err.message };
  }
  if (delivery?.success) return { delivered: true, queued: false, reason: 'sent' };
  logger.warn('[digestDelivery] email delivery failed', {
    userId, type, error: delivery?.error || 'provider unavailable',
  });
  return { delivered: false, queued: false, reason: 'delivery_failed', error: delivery?.error || 'provider unavailable' };
}

/**
 * Item 28: purge digest queue rows that can never be delivered again —
 * the user was deleted, unsubscribed from all email, or turned email
 * notifications off — plus dead-lettered rows past retention. N10: also
 * purge rows for users whose email frequency is 'off' (the batch only
 * ever selects daily/weekly rows, so 'off' rows sit forever) and rows
 * for users with no notification_preferences row at all (the batch's
 * INNER JOIN on notification_preferences never selects them). N1: also
 * purge rows whose notification type the user has since opted out of
 * for email (queued before the opt-out, otherwise delivered by the
 * batch despite the toggle); the linked-notification case covers queue
 * rows that carry only a notification_id.
 * Returns the number of rows removed.
 */
async function purgeStaleDigestQueueRows(queryable) {
  const { rowCount } = await queryable.query(
    `DELETE FROM email_digest_queue edq
      WHERE (edq.dead_lettered_at IS NOT NULL
             AND edq.dead_lettered_at < NOW() - ($1::text || ' days')::interval)
         OR EXISTS (SELECT 1 FROM users u
                     WHERE u.id = edq.user_id AND u.deleted_at IS NOT NULL)
         OR EXISTS (SELECT 1 FROM notification_preferences np
                     WHERE np.user_id = edq.user_id
                       AND (np.unsubscribe_all = TRUE OR np.email_notifications = FALSE))
         OR EXISTS (SELECT 1 FROM notification_preferences np
                     WHERE np.user_id = edq.user_id
                       AND np.email_frequency = 'off')
         OR NOT EXISTS (SELECT 1 FROM notification_preferences np
                         WHERE np.user_id = edq.user_id)
         OR EXISTS (SELECT 1 FROM notification_type_opt_outs o
                     WHERE o.user_id = edq.user_id
                       AND o.channel = 'email'
                       AND (o.notification_type = edq.notification_type
                            OR EXISTS (SELECT 1 FROM notifications n
                                        WHERE n.id = edq.notification_id
                                          AND n.type = o.notification_type)))`,
    [String(DIGEST_DEAD_LETTER_RETENTION_DAYS)]
  );
  if (rowCount) logger.info('[digestDelivery] purged stale digest queue rows', { purged: rowCount });
  return rowCount || 0;
}

/** Item 28/50: drop one user's undelivered digest rows (deleted user, or
 *  a per-user lookup miss). Returns the number of rows removed. */
async function purgeUserDigestQueueRows(queryable, userId) {
  const { rowCount } = await queryable.query(
    'DELETE FROM email_digest_queue WHERE user_id = $1 AND sent_at IS NULL',
    [userId]
  );
  return rowCount || 0;
}

/**
 * Item 28: record one delivery attempt over queued rows. A success is a
 * no-op here (the caller marks sent_at); a failure increments
 * attempt_count and dead-letters rows that reach DIGEST_MAX_ATTEMPTS
 * consecutive failures. Never marks rows sent.
 */
async function recordDigestDeliveryAttempt(queryable, queueIds, succeeded) {
  if (!queueIds || !queueIds.length || succeeded) return 0;
  const { rowCount } = await queryable.query(
    `UPDATE email_digest_queue
        SET attempt_count = attempt_count + 1,
            dead_lettered_at = CASE WHEN attempt_count + 1 >= $2 THEN NOW() ELSE dead_lettered_at END
      WHERE id = ANY($1) AND sent_at IS NULL AND dead_lettered_at IS NULL`,
    [queueIds, DIGEST_MAX_ATTEMPTS]
  );
  return rowCount || 0;
}

module.exports = {
  DIGEST_MAX_ATTEMPTS,
  DIGEST_DEAD_LETTER_RETENTION_DAYS,
  decideEmailDelivery,
  loadDigestRecipient,
  deliverDigestEmail,
  purgeStaleDigestQueueRows,
  purgeUserDigestQueueRows,
  recordDigestDeliveryAttempt,
};
