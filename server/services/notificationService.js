const notificationEncryption=require('../security/newMessageNotificationEncryption');
const digestEncryption=require('../security/emailDigestSnapshotEncryption');
const { userContactRead: contactRead, stripUserContactMetadata } = require('../security/userContactRead');
const db                = require('../db');
const crypto            = require('crypto');
const logger            = require('../utils/logger');
const { broadcastToUser } = require('./socketService');
const { sendEmail }     = require('../utils/email');  // Resend - single email system
const { Expo }          = require('expo-server-sdk');
const escapeHtml        = require('../utils/escapeHtml');
const webPushService    = require('./webPushService');
const mobilePushService = require('./mobilePushService');
const { hashPushToken } = require('../security/usableSecrets');
const { tNotif, tNotifEmail } = require('../utils/i18n');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const { maskEmail } = require('../utils/directQuote');
const { absoluteUrl } = require('../utils/publicSiteUrl');
const { generateUnsubscribeToken } = require('../controllers/emailPreferencesController');
const { classifyNotificationDestination } = require('../validation/notificationDestinations');

const expo = new Expo({ accessToken: process.env.EXPO_ACCESS_TOKEN });

// ─── Preference aliases ─────────────────────────────────────────
// The settings UI exposes friendly toggle names that do not match the
// canonical notification type sent by the backend (e.g. the "New bid on my
// job" toggle is stored as in_app_new_bid/push_new_bid while the event is
// bid_received). Each alias below acts as an ADDITIONAL kill-switch for the
// mapped canonical types: turning the friendly toggle off suppresses the
// channel for that type, same as the canonical pref key.
const PREF_ALIASES = {
  in_app: {
    bid_received: ['in_app_new_bid'],
    subscription_renewed: ['in_app_subscription'],
    subscription_cancelled: ['in_app_subscription'],
    subscription_past_due: ['in_app_subscription'],
    // Background-jobs audit #51: the restaurant alert types below use
    // their canonical key as the UI toggle key (e.g. a manager turns off
    // in_app_staff_time_entry_missing_punch itself), so the in_app entry
    // restates the canonical check. The push/email entries below are the
    // load-bearing half: they let that single toggle gate every channel
    // the alert actually uses (push fires for these types; email does not
    // today, but the alias keeps the toggle effective if email eligibility
    // is ever added).
    staff_time_entry_system_closed: ['in_app_staff_time_entry_system_closed'],
    staff_time_entry_missing_punch: ['in_app_staff_time_entry_missing_punch'],
    // Domain 8 #25: the closeout-failure alert had no toggle at all, so
    // managers could not silence it while it re-alerted every hour.
    staff_time_entry_closeout_failed: ['in_app_staff_time_entry_closeout_failed'],
    restaurant_temperature_breach: ['in_app_restaurant_temperature_breach'],
    restaurant_scheduled_report: ['in_app_restaurant_scheduled_report'],
  },
  push: {
    bid_received: ['push_new_bid'],
    staff_time_entry_system_closed: ['in_app_staff_time_entry_system_closed'],
    staff_time_entry_missing_punch: ['in_app_staff_time_entry_missing_punch'],
    staff_time_entry_closeout_failed: ['in_app_staff_time_entry_closeout_failed'],
    restaurant_temperature_breach: ['in_app_restaurant_temperature_breach'],
    restaurant_scheduled_report: ['in_app_restaurant_scheduled_report'],
  },
  email: {
    subscription_renewed: ['email_subscription'],
    subscription_cancelled: ['email_subscription'],
    subscription_past_due: ['email_subscription'],
    staff_time_entry_system_closed: ['in_app_staff_time_entry_system_closed'],
    staff_time_entry_missing_punch: ['in_app_staff_time_entry_missing_punch'],
    staff_time_entry_closeout_failed: ['in_app_staff_time_entry_closeout_failed'],
    restaurant_temperature_breach: ['in_app_restaurant_temperature_breach'],
    restaurant_scheduled_report: ['in_app_restaurant_scheduled_report'],
  },
};

// A channel is allowed for a type when neither the canonical pref key nor
// any of its UI aliases is explicitly false. Absent columns/keys default to
// allowed (opt-out semantics, matching the existing `!== false` convention).
//
// Item 12 (one gate for every future type): this is the ONLY place that
// decides whether a type may use a channel. Two additions ride it:
//   * the in_app_notifications master toggle gates the whole in-app channel;
//   * a row in notification_type_opt_outs opts the user OUT of that
//     type+channel. The rows ride the prefs query as prefs.type_opt_outs
//     (a json_agg in the same SELECT, so this costs zero extra queries);
//     an explicit typeOptOuts argument overrides for callers that already
//     fetched them. A type with no row is ON: new types default ON, never
//     silently off.
function prefAllows(prefs, channel, type, typeOptOuts) {
  if (channel === 'in_app' && prefs.in_app_notifications === false) return false;
  const key = `${channel}_${String(type).replace(':', '_')}`;
  if (prefs[key] === false) return false;
  const optOuts = typeOptOuts !== undefined ? typeOptOuts : prefs.type_opt_outs;
  if (Array.isArray(optOuts)) {
    for (const row of optOuts) {
      if (row && row.type === String(type) && row.channel === channel) return false;
    }
  } else if (optOuts instanceof Set) {
    if (optOuts.has(`${String(type)}|${channel}`)) return false;
  }
  const aliases = (PREF_ALIASES[channel] || {})[type] || [];
  return aliases.every((alias) => prefs[alias] !== false);
}

function redactPushToken(token) {
  if (!token || typeof token !== 'string') return null;
  if (token.length <= 12) return '[redacted]';
  return `${token.slice(0, 6)}...${token.slice(-4)}`;
}

// ─── Item 26: boundary idempotency derivation ────────────────────
// One shared derivation, used by every sendNotification caller: when the
// caller passes no idempotencyKey, the boundary derives a deterministic
// one so a retry replays instead of duplicating in-app, push, and email.
// It must NEVER dedupe genuinely distinct events, so the key is built
// from (type, recipient, entity id, payload hash):
//   * Entity-id path: data carries a stable entity id (booking, order,
//     invoice, ...). The key binds type + recipient + that id + a hash of
//     the payload, so the same event retried with the identical payload
//     replays, while a different payload for the same entity (a genuinely
//     new event, e.g. a second status change) gets a different key.
//   * Payload-only path: no entity id exists. The key binds type +
//     recipient + payload hash + a 15-minute bucket, so an immediate retry
//     replays while an identical-looking event an hour later still
//     delivers. The bucket is the deliberate trade-off: without an entity
//     id there is no way to tell a retry from a repeat, so the window is
//     kept short (retries are normally immediate).
// Actor/recipient ids (userId, customerId, helperId, ...) are NOT entity
// ids: keying on them would collapse distinct events for one person.
// Volatile payload fields (timestamps, nonces, per-request ids) are
// excluded from the hash, or every retry would hash differently.
const ENTITY_ID_FIELDS = [
  'id', 'entityId', 'entity_id',
  'bookingId', 'booking_id', 'subscriptionId', 'subscription_id',
  'orderId', 'order_id', 'invoiceId', 'invoice_id',
  'leadId', 'lead_id', 'quoteId', 'quote_id', 'reviewId', 'review_id',
  'appointmentId', 'appointment_id', 'jobId', 'job_id',
  'messageId', 'message_id', 'conversationId', 'conversation_id',
  'sosEventId', 'sos_event_id', 'ticketId', 'ticket_id',
  'paymentId', 'payment_id', 'disputeId', 'dispute_id',
  'reference_id', 'referenceId', 'profileId', 'profile_id',
  'businessId', 'business_id', 'broadcastId', 'broadcast_id',
];
const ACTOR_ID_FIELDS = new Set([
  'userId', 'user_id', 'recipientId', 'recipient_id',
  'customerId', 'customer_id', 'helperId', 'helper_id',
  'senderId', 'sender_id', 'actorId', 'actor_id', 'adminId', 'admin_id',
]);
const VOLATILE_PAYLOAD_KEYS = new Set([
  'createdAt', 'created_at', 'updatedAt', 'updated_at',
  'timestamp', 'sentAt', 'sent_at', 'nonce', 'requestId', 'request_id',
]);
const PAYLOAD_BUCKET_MS = 15 * 60 * 1000;

function stableStringify(value, seen = new Set()) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (seen.has(value)) return '"[circular]"';
  seen.add(value);
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v, seen)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k], seen)}`).join(',')}}`;
}

function payloadWithoutVolatile(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data || {};
  const out = {};
  for (const [key, value] of Object.entries(data)) {
    if (VOLATILE_PAYLOAD_KEYS.has(key)) continue;
    out[key] = value;
  }
  return out;
}

function findEntityId(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  for (const field of ENTITY_ID_FIELDS) {
    const value = data[field];
    if ((typeof value === 'string' && value.trim()) || typeof value === 'number') {
      return { field, value: String(value) };
    }
  }
  for (const field of Object.keys(data).sort()) {
    if (ACTOR_ID_FIELDS.has(field)) continue;
    if (!/(_id|Id)$/.test(field)) continue;
    const value = data[field];
    if ((typeof value === 'string' && value.trim()) || typeof value === 'number') {
      return { field, value: String(value) };
    }
  }
  return null;
}

function deriveIdempotencyKey({ type, userId, title, body, data, sequence = null, now = Date.now() } = {}) {
  const payloadHash = crypto.createHash('sha256')
    .update(stableStringify({ title: title || '', body: body || '', data: payloadWithoutVolatile(data) }))
    .digest('hex')
    .slice(0, 16);
  const entity = findEntityId(data);
  const base = `auto:${String(type || '')}:${String(userId || '')}`;
  // N5: a caller-supplied per-event sequence distinguishes two
  // otherwise-identical events in the same bucket. It must be stable
  // across retries of the SAME event and distinct per DISTINCT event.
  // It is a dedicated parameter, NOT read from data: data.nonce /
  // data.requestId are per-attempt values, stripped as volatile so a
  // retry still dedupes, and folding a per-attempt value into the key
  // would break exactly that. Callers with no sequence keep the old
  // behaviour (identical content in one bucket still dedupes).
  const seq = sequence == null || String(sequence).trim() === ''
    ? '' : `:${String(sequence).trim().slice(0, 64)}`;
  // N5: the hash sits BEFORE the entity value, so a long entity value
  // can only truncate the value's own tail, never the hash. The old
  // layout (value then hash) sliced the hash off long entity keys, so
  // two events for the same entity with different payloads collapsed
  // to one key and the second was silently deduped away.
  // Item 26: the entity path had no time component, so two distinct
  // events for one entity with identical payloads collapsed forever —
  // the second was silently deduped away no matter how much later it
  // happened. The bucket sits between the hash and the entity value,
  // like the payload-only path, so a retry inside one 15-minute bucket
  // still dedupes while a distinct identical event in a later bucket
  // gets its own key; placing it before the value keeps a long value
  // from truncating it off.
  const bucket = Math.floor(Number(now || Date.now()) / PAYLOAD_BUCKET_MS);
  if (entity) return `${base}:${entity.field}:${payloadHash}:${bucket}${seq}:${entity.value}`.slice(0, 255);
  return `${base}:payload:${payloadHash}:${bucket}${seq}`.slice(0, 255);
}

// ─── N2: push delivery ledger ──────────────────────────────────
// Push was deduped only by the notifications row (is_push_sent),
// which is created only when in-app is enabled. A retry re-fired
// push when in-app was off, because no row existed to carry the
// flag. The notification_push_deliveries ledger records each push
// send by delivery key, independent of the in-app row. Both lookups
// fail open with a warn: the ledger is a dedupe aid, and a ledger
// outage must never block the push itself (a duplicate push on
// retry is annoying; no push at all for everyone is worse).
async function wasPushDelivered(deliveryKey) {
  if (!deliveryKey) return false;
  try {
    const { rows } = await db.query(
      'SELECT 1 FROM notification_push_deliveries WHERE delivery_key = $1 LIMIT 1',
      [deliveryKey]
    );
    return rows.length > 0;
  } catch (err) {
    logger.warn('[Notification] push ledger lookup failed', { error: err.message });
    return false;
  }
}

async function recordPushDelivered(deliveryKey, userId, type) {
  if (!deliveryKey) return;
  try {
    await db.query(
      `INSERT INTO notification_push_deliveries (delivery_key, user_id, notification_type)
       VALUES ($1, $2, $3) ON CONFLICT (delivery_key) DO NOTHING`,
      [deliveryKey, userId, type]
    );
  } catch (err) {
    logger.warn('[Notification] push ledger record failed', { error: err.message });
  }
}

// ─── MASTER SEND FUNCTION ─────────────────────────────────────
exports.sendNotification = async ({
  userId,
  type,
  title,
  body,
  data       = {},
  action_url: rawActionUrl = null,
  pushToken  = null,
  idempotencyKey = null,
  // N5: per-event sequence, forwarded to deriveIdempotencyKey. Stable
  // across retries of the same event, distinct per distinct event;
  // lets a caller distinguish two otherwise-identical sends in one
  // 15-minute bucket that would otherwise share a derived key.
  sequence = null,
  promotional = false,
  // Item 9: lets a caller suppress realtime email for this send while still
  // delivering in-app (e.g. the admin opted out of email for metric alerts).
  // Defaults to true: no behavior change for existing callers.
  emailChannel = true,
  inAppChannel = true,
  pushChannel = true,
  // Optional live eligibility gate, intentionally limited to SLA alerts.
  beforeDispatch = null,
}) => {
  // D-2740/D-2741: one destination contract at the send boundary.
  // Absolute OxSteed URLs reduce to their in-app path (the bell used
  // to refuse them, so the click marked read and went nowhere), dead
  // legacy paths rewrite to their living replacement, and external or
  // malformed destinations are dropped with a warning instead of
  // being stored as a future 404 / open redirect. The notification
  // itself still delivers; only the unusable link is removed.
  const destination = classifyNotificationDestination(rawActionUrl);
  if (rawActionUrl != null && !destination) {
    logger.warn('[Notification] dropping unusable action_url', { type, userId });
  }
  const action_url = destination ? destination.path : null;
  let notifId = null;
  let notificationRow = null;
  let pushDelivered = false;
  let emailDelivered = false;
  let emailQueued = false;
  let guardFailed = false;
  const dispatchGuard = typeof beforeDispatch === 'function'
    && ['support_sla_breach', 'support_conversation_sla_breach'].includes(type)
    ? async () => {
      try {
        return (await beforeDispatch()) === true;
      } catch (err) {
        guardFailed = true;
        logger.warn('[Notification] SLA eligibility check failed', { type, userId, error: err.message });
        return false;
      }
    } : null;
  const suppressed = () => ({
    success: false, suppressed: true,
    reason: guardFailed ? 'dispatch_guard_error' : 'stale_sla_alert',
    notificationId: notifId,
    delivered: { inApp: notificationRow != null, push: pushDelivered, email: emailDelivered, emailQueued },
  });
  try {
    // ── Promo frequency governor: at most 2 promotional pushes per user
    // per rolling 7 days. Transactional notifications (bids, orders,
    // payouts, recovery) are exempt — pass promotional: true only for
    // marketing content.
    if (promotional) {
      const { rows: promoRows } = await db.query(
        `SELECT COUNT(*)::int AS n
           FROM notifications
          WHERE user_id = $1
            AND is_promotional = TRUE
            AND created_at >= NOW() - INTERVAL '7 days'`,
        [userId]
      );
      if ((promoRows[0]?.n || 0) >= 2) {
        return { success: false, reason: 'promo_cap', delivered: { inApp: false, push: false, email: false, emailQueued: false } };
      }
    }
    // Get user prefs
    const { rows: prefRows } = await db.query(`
      SELECT np.*, ${contactRead.project(['email'], 'u')}, u.first_name, u.is_banned,
             u.preferred_language,
             -- Item 12: per-type opt-outs ride this same query (json_agg), so
             -- prefAllows checks them with zero extra round-trips.
             (SELECT COALESCE(json_agg(json_build_object('type', notification_type, 'channel', channel)), '[]'::json)
                FROM notification_type_opt_outs WHERE user_id = u.id) AS type_opt_outs
      FROM users u
      LEFT JOIN notification_preferences np ON np.user_id = u.id
      WHERE u.id = $1
        AND u.deleted_at IS NULL
    `, [userId]);
    if (!prefRows.length) return { success: false, reason: 'user_not_found', delivered: { inApp: false, push: false, email: false, emailQueued: false } };

    const prefs     = stripUserContactMetadata(prefRows[0]);
    let userEmail = contactRead.encrypted ? null : prefs.email;
    const firstName = prefs.first_name;
    const isBanned  = !!prefs.is_banned;
    // Native tokens are delivered by mobilePushService from mobile_push_tokens.
    // Keep pushToken for legacy Expo callers, but do not read token data from
    // helper_profiles, whose schema no longer owns device registrations.
    const token     = pushToken;
    const language  = prefs.preferred_language || 'en';
    // S-19: staff types carry render params in data.params; the recipient's
    // language resolves the localized template with interpolation. A raw
    // role code in params becomes the localized display name.
    let renderParams = (data && typeof data === 'object' && data.params) || null;
    if (renderParams && (renderParams.role || renderParams.decision || renderParams.outcome)) {
      renderParams = { ...renderParams };
      try {
        const { staffRoleName, staffDecisionName, returnOutcomeName } = require('../utils/staffNotificationTemplates');
        if (renderParams.role) renderParams.role = staffRoleName(renderParams.role, language);
        if (renderParams.decision) renderParams.decision = staffDecisionName(renderParams.decision, language);
        if (renderParams.outcome) renderParams.outcome = returnOutcomeName(renderParams.outcome, language);
      } catch { /* keep the raw code */ }
    }
    const notificationText = tNotif(type, language, renderParams);
    const emailTranslations = tNotifEmail(type, language);
    // D-1887 (supersedes D-1883): the template title wins over a caller
    // title. The template is the curated, localized source of truth: a
    // Spanish recipient gets the Spanish title, never the caller's
    // English one (staffNotificationLocalization pins this). D-1883
    // flipped this to caller-first to save the cash-out subjects, but
    // that broke localization for every staff type. The cash-out
    // subjects are fixed at the source instead: the S-C2 templates for
    // credit_cashout_paid/failed now carry the specific wording.
    const finalTitle = notificationText.title || title;
    const translationBody = notificationText.body || '';
    // S-19: a structured (params) notification whose localized template
    // interpolates those params uses the template alone; appending the caller's English body would
    // put English text into push and email for every other language.
    // D-2745: never print the same sentence twice. When the caller
    // body already contains the template body (or the reverse), the
    // longer text alone is the body; only genuinely distinct parts
    // are joined.
    const callerBody = typeof body === 'string' ? body.trim() : body;
    const finalBody = translationBody
      ? (renderParams && /\{\w+\}/.test(tNotif(type, language, null).body || '')
        ? translationBody
        : (!callerBody || callerBody === translationBody
          ? translationBody
          : callerBody.includes(translationBody)
            ? callerBody
            : translationBody.includes(callerBody)
              ? translationBody
              : [translationBody, callerBody].join(' ')))
      : (callerBody || translationBody);
    const deliveryKey = idempotencyKey
      ? String(idempotencyKey).trim().slice(0, 255)
      // Item 26: keyless callers used to insert a fresh row (and re-fire
      // push/email) on every retry. Derive a deterministic key at the
      // boundary instead; see deriveIdempotencyKey above.
      : deriveIdempotencyKey({ type, userId, title: finalTitle, body: finalBody, data, sequence });

    // ── Quiet-hours gate (blocks push only, in-app and email still proceed) ──
    // quiet_hours_start / quiet_hours_end are stored as Postgres TIME (HH:MM:SS).
    // Safety SOS always bypasses quiet hours regardless of user setting.
    const isSOSType = type === 'safety_sos';
    const inQuietHours = !isSOSType && isWithinQuietHours(
      prefs.quiet_hours_start,
      prefs.quiet_hours_end,
      prefs.quiet_hours_enabled,
      prefs.timezone
    );

    // ── 1. Save to DB (in-app) ────────────────────────────────
    const inAppEnabled = inAppChannel && prefAllows(prefs, 'in_app', type);
    if (inAppEnabled) {
      if (dispatchGuard && !await dispatchGuard()) return suppressed();
      const { rows } = await notificationEncryption.insertNotification(db, [userId, type, finalTitle, finalBody, JSON.stringify(data), action_url, deliveryKey, promotional]);
      notificationRow = rows[0] || null;
      if (!notificationRow && deliveryKey) {
        const { rows: existingRows } = await db.query(
          `SELECT id, is_push_sent, is_email_sent
             FROM notifications
            WHERE delivery_key = $1 AND user_id = $2 AND type = $3
            LIMIT 1`,
          [deliveryKey, userId, type]
        );
        notificationRow = existingRows[0] || null;
      }
      if (!notificationRow) {
        throw new Error('Notification row could not be resolved');
      }
      notifId = notificationRow.id;
      pushDelivered = !!notificationRow.is_push_sent;
      emailDelivered = !!notificationRow.is_email_sent;

      // ── 2. Real-time via Socket.IO ──────────────────────────
      if (rows[0]) {
        if (dispatchGuard && !await dispatchGuard()) return suppressed();
        broadcastToUser(userId, 'notification:new', {
          id: notifId, type, title: finalTitle, body: finalBody, data, action_url,
          created_at: new Date().toISOString()
        });
      }
    }

    // ── 3. Push notification (Expo - native mobile) ───────────
    // The push_notifications master toggle gates every push channel
    // (Expo, Web Push, native APNs/FCM): it is checked here because the
    // Web Push and native mobile blocks below both build on pushEnabled.
    const pushEnabled = pushChannel && prefs.push_notifications !== false
      && prefAllows(prefs, 'push', type)
      && !inQuietHours;
    // Tracks delivery across channels in this call. notificationRow is the
    // INSERT..RETURNING snapshot and never sees the UPDATEs below, so checking
    // it alone let Expo, Web Push and native push all fire for one event.
    pushDelivered = !!notificationRow?.is_push_sent;
    // N2: the row flag only exists when in-app is enabled. When it is
    // not set, consult the push ledger so a retry does not re-fire push
    // for a user with in-app off. Only when a push leg could actually
    // run, so the common no-device path costs no extra query.
    if (!pushDelivered && pushEnabled
      && ((token && Expo.isExpoPushToken(token)) || webPushService.isConfigured() || mobilePushService.isConfigured())) {
      pushDelivered = await wasPushDelivered(deliveryKey);
    }
    if (token && pushEnabled && !pushDelivered && Expo.isExpoPushToken(token)) {
      if (dispatchGuard && !await dispatchGuard()) return suppressed();
      const expoOk = await sendPushNotification(token, finalTitle, finalBody, data, notifId);
      if (expoOk) pushDelivered = true;
      if (expoOk) await recordPushDelivered(deliveryKey, userId, type);
      if (expoOk && notifId) {
        await db.query(
          `UPDATE notifications SET is_push_sent = true WHERE id = $1`,
          [notifId]
        );
      }
    }

    // ── 3b. Web Push (browser, VAPID) ─────────────────────────
    // Master toggle (web_push_enabled) + per-event `push_*` pref.
    const webPushEnabled = prefs.web_push_enabled !== false
      && prefs.push_notifications !== false
      && !inQuietHours;
    if (pushEnabled && webPushEnabled && !pushDelivered && webPushService.isConfigured()) {
      if (dispatchGuard && !await dispatchGuard()) return suppressed();
      try {
        const result = await webPushService.sendToUser(userId, {
          id: notifId,
          type,
          title: finalTitle,
          body: finalBody,
          data,
          action_url,
        }, ...(dispatchGuard ? [{ beforeDispatch: dispatchGuard }] : []));
        if (result.sent > 0) pushDelivered = true;
        if (result.sent > 0) await recordPushDelivered(deliveryKey, userId, type);
        if (result.sent > 0 && notifId) {
          await db.query(
            `UPDATE notifications SET is_push_sent = true WHERE id = $1`,
            [notifId]
          );
        }
        if (result.suppressed) return suppressed();
      } catch (err) {
        logger.warn('[Notification] Web push fan-out failed', {
          userId, type, error: err.message
        });
      }
    }

    // ── 3c. Native Mobile Push (APNs / FCM) ───────────────────
    if (pushEnabled && !inQuietHours && !pushDelivered && mobilePushService.isConfigured()) {
      if (dispatchGuard && !await dispatchGuard()) return suppressed();
      try {
        const result = await mobilePushService.sendToUser(userId, {
          notifId,
          type,
          title: finalTitle,
          body: finalBody,
          data,
          action_url,
        }, ...(dispatchGuard ? [{ beforeDispatch: dispatchGuard }] : []));
        if (result.sent > 0) pushDelivered = true;
        if (result.sent > 0) await recordPushDelivered(deliveryKey, userId, type);
        if (result.sent > 0 && notifId) {
          await db.query(
            `UPDATE notifications SET is_push_sent = true WHERE id = $1`,
            [notifId]
          );
        }
        if (result.suppressed) return suppressed();
      } catch (err) {
        logger.warn('[Notification] Mobile push fan-out failed', {
          userId, type, error: err.message
        });
      }
    }

    // ── 4. Email notification (via Resend) ────────────────────
    const emailPrefOff = !prefAllows(prefs, 'email', type);
    // Respect global unsubscribe: if user opted out of all, skip non-transactional.
    const unsubscribedAll = !!prefs.unsubscribe_all;
    const emailTypes = [
      // Affiliate payouts (notifications audit item 54): the affiliate
      // learns a payout was processed or voided by a refund.
      'affiliate_payout_processed', 'affiliate_payout_voided',
      // Slice 6e (D-834): the buyer learns a supplier accepted or
      // declined their marketplace order.
      'supplier_order_accepted', 'supplier_order_declined',
      // G15-B4 (D-905): the buyer learns by email when the supplier
      // ships the order or flags a delay, the same way as accept/decline.
      'supplier_order_shipped', 'supplier_order_ready', 'supplier_order_delayed',
      // G15-B3 (D-906): the supplier learns by email when the buyer ships
      // an approved return back, and the buyer is nudged by email when an
      // approved return sits unshipped for a week.
      'supplier_return_shipped_back', 'supplier_return_ship_reminder',
      // Slice 6e (D-837): the operations admins learn a supplier
      // escalated a stuck order.
      'supplier_order_escalated',
      // G15-A7 (D-904): the requester learns an admin decided their
      // correction request, statement dispute, or escalation.
      'affiliate_correction_request_created', 'affiliate_statement_dispute_created',
      'affiliate_correction_request_decided', 'affiliate_statement_dispute_decided',
      'affiliate_disputed_commission_decided',
      'supplier_order_escalation_resolved',
      // Slice 6h (790, D-870): a resolved return emails the buyer the
      // same way as the order decision notices — one event, outcome
      // named in the body, link to the order.
      'supplier_return_resolved',
      // Slice 7b (800, D-882): the closure notice emails the partner
      // the same way — one event, link to the affiliate dashboard.
      'affiliate_program_closed',
      'bid_accepted', 'payment_released', 'payment_receipt', 'food_order_ready', 'subscription_renewed',
      'subscription_cancelled', 'subscription_past_due',
      'dispute_update', 'dispute_opened', 'dispute_opened_against', 'dispute_under_review', 'dispute_resolved',
      // Slice C item 27: appeal notices email like the other dispute
      // notices, so offline parties and admins learn the outcome.
      // dispute_reopened was missing from this list (G18-A8): an
      // offline party never learned a dispute reopened.
      'dispute_reopened', 'dispute_appeal_filed', 'dispute_appeal_decided', 'dispute_evidence_submitted',
      // Slice C items 29/30/33: callback, escalation, and queue notices
      // email like the support alerts, so an offline agent or requester
      // learns without reopening the app.
      'support_callback_requested', 'support_callback_contacted',
      'support_escalation_assigned', 'support_escalation_step_due',
      'queue_item_escalated',
      // Chat messages: gated by the user's email_new_message preference
      // toggle (previously the toggle existed in settings but the type was
      // never attempted, so the toggle was dead).
      'new_message',
      'payout_deposited', 'payout_requested', 'payout_approved', 'payout_rejected', 'account_banned',
      // G7-13: a manager draft is a payout request in waiting; it emails
      // like its siblings (non-transactional: respects the email toggle).
      'payout_draft_created',
      'oxsteed_credit_transaction', 'oxsteed_credit_card_security',
      // Notifications audit item 20: cash-out settlement mail (paid/failed)
      // never sent because neither type was in this allow-list.
      'credit_cashout_failed', 'credit_cashout_paid',
      // Cashback wiring: vested Bonus Credit is spendable money and an
      // expiry warning is the last chance to use it, so both email
      // (non-transactional: respects the email toggle). Earned and
      // clawed stay in-app/push only to avoid mail on every order.
      'credit_bonus_vested', 'credit_bonus_expiring',
      // Savings circles: an invite needs an answer and payout/close
      // move money, so they email (non-transactional: respects the
      // email toggle). Accept/decline/activated stay in-app/push.
      'credit_circle_invited', 'credit_circle_payout', 'credit_circle_closed',
      // Slice C item 14 (RC-21, D-1178): settlement approve/pay mail the
      // partner the same way as the cash-out settlements — in-app always,
      // email when the recipient allows it (non-transactional: respects
      // the email toggle). Reversal and payout failure are transactional
      // (MONEY_CRITICAL_EMAIL_TYPES / pattern) and bypass the toggle.
      'oxsteed_credit_settlement_approved', 'oxsteed_credit_settlement_paid',
      // N15 (D-744): Invest money events email like the cash-out
      // settlements — in-app always, email when the recipient allows it
      // (non-transactional: respects the email toggle).
      'invest_distribution_paid', 'invest_proceeds_released', 'invest_raise_closed',
      'invest_commitment_excluded', 'invest_amendment_reconfirmation_requested',
      // 729 (D-772): Invest reporting-audience changes email the same way.
      'invest_reporting_audience_granted', 'invest_reporting_audience_changed',
      // 737 (D-780): removal emails the same way as the other audience notices.
      'invest_reporting_audience_removed',
      // G14-B2 (D-849): suspension emails the same way as the other audience notices.
      'invest_reporting_audience_suspended',
      // 745 (D-788): the audit-review completion notice emails the same
      // way as the audience notices, so an offline requester or auditor
      // learns the review is done without reopening the app.
      'audit_review_completed',
      // G14-A2 (D-847): a grant and a receipt are single events, so they
      // email like the completion notice. A message does not: thread
      // traffic would email on every reply.
      'audit_share_granted', 'audit_receipt_recorded',
      'credit_identity_verification_requested', 'credit_identity_verification_approved',
      'credit_identity_verification_rejected', 'credit_sanctions_review_required',
      'credit_sanctions_cleared', 'credit_sanctions_confirmed',
      'credit_identity_verification_expired', 'credit_identity_verification_expiring',
      'credit_identity_verification_appeal_submitted', 'credit_identity_verification_appeal_approved',
      'credit_identity_verification_appeal_rejected',
      // Customer 360 attention alerts (notifications audit item 39):
      // the per-tick overflow digest and per-anomaly notices are admin
      // notices, not marketing, so they email when the admin allows it.
      'customer360_attention',
      // Monthly statement issuance: generic authenticated-link email, no
      // amounts or attachments. Respects the user's email preference toggle.
      'statement_ready',
      // Statement amendment publication: same shape as statement_ready.
      'statement_amended',
      // G14-B12 (D-857): a snapshot decision is a single event, so it
      // emails like audit_share_granted.
      'statement_snapshot_decided',
      // Account integrity / admin actions — user should receive email by default
      'account_restored', 'account_suspended', 'account_restricted',
      'account_deletion_scheduled', 'admin_warning',
      // ADMIN-A3 (D-1969): super-admin lifecycle notices (D-1028) must
      // reach email, not only the in-app row, so an offline super-admin
      // learns another was created, promoted, demoted, or disabled.
      'super_admin_lifecycle',
      // P3-1-F12: payout destination changes are security notices; the user
      // must hear about them even if they turned off marketing emails.
      'payout_destination_changed',
      // Direct booking notifications
      'booking_request_new', 'booking_accepted', 'booking_declined',
      'booking_cancelled', 'booking_auto_released', 'booking_transferred', 'booking_dispatched',
      // Consulting: the assigned consultant learns a session was scheduled.
      'consulting_session_scheduled',
      // Agreement/job lifecycle notices respect the participant's email choices.
      'warranty_claim_filed', 'warranty_claim_updated', 'job_started',
      // Weekly helper summary: gated by the email_weekly_summary toggle
      // (prefAllows) and the job's own COALESCE(np.email_weekly_summary, true).
      'weekly_summary',
      'learn_video_review_received', 'learn_video_review_overdue',
      // Slice B (D-1295/D-1296/D-1298): Learn mentor and exit notices
      // email like the video-review notices, so an offline mentor or
      // assessor learns about the change without reopening the app.
      'learn_mentor_reassigned', 'learn_mentor_checkin_requested',
      'learn_program_exit_mentor', 'learn_program_exit_assessor',
      // G16-A1 (slice 2): the remaining Learn notices email the same
      // way, so an offline learner, mentor, or assessor learns about
      // the session, assessment, appeal, reminder, announcement,
      // handoff, or approval decision without reopening the app.
      'learn_session_booked', 'learn_session_cancelled',
      'learn_feedback_received',
      'learn_assessment_requested', 'learn_assessment_decided',
      'learn_assessment_declined',
      'learn_appeal_filed', 'learn_appeal_decided',
      'learn_reminder_due', 'learn_cohort_announcement',
      'learn_handoff_created', 'learn_result_link_created',
      'learn_mentor_approved', 'learn_mentor_rejected',
      // G16-A8 (slice 5): a reassignment stranded an in-flight
      // assessment; the assessor learns it can no longer be decided.
      'learn_assessment_stranded',
      // Logistics campaign review decisions: the organizer learns about
      // Operations approve / request-revisions / reject by email too
      // (non-transactional: respects their email frequency/prefs).
      'logistics_campaign_approved', 'logistics_campaign_revisions_requested',
      'logistics_campaign_rejected',
      'logistics_payment_succeeded','logistics_payment_failed','logistics:quote_published','logistics:quote_accepted',
      'logistics:refund_proposed','logistics:refund_approved','logistics:refund_pending','logistics:refund_rejected','logistics:refund_processed','logistics:refund_failed','logistics:refund_expired',
      // Analytics platform, Phase 2 Item 9: metric threshold alerts for
      // admins. Non-transactional: respects the recipient's email toggles
      // (the job additionally gates on admin_notification_prefs).
      'metric_threshold_alert',
      'restaurant_loyalty_campaign',
      // Support SLA breach and follow-up-due alerts (item 21): offline
      // agents only learn about these by email.
      'support_follow_up_due',
      'support_sla_breach',
      'support_conversation_sla_breach',
      // G1-B6 (D-673): the return-request notice emails like the
      // support alerts, so an offline helper or admin learns about the
      // request without reopening the app.
      'marketplace_return_requested',
      // Wave 3 (589, D-572/D-569): rental escalation open/resolve notices
      // email like the support alerts, so an offline counterparty or admin
      // learns about the thread without reopening the app.
      'tool_rental_escalation_opened',
      'tool_rental_escalation_resolved',
      // G11-B13 (D-620): the ack/dispute notices email like the
      // open/resolve ones, so an offline counterparty or admin learns
      // about the response without reopening the app.
      'tool_rental_escalation_acknowledged',
      'tool_rental_escalation_disputed',
      // Batch H (322, 330): the occupant's repair-status notice and the
      // missed-maintenance SLA-breach alert email like the support alerts.
      'property_request_status',
      'property_sla_breach',
      'property_sla_breach_realert',
    ];
    // Transactional: always attempt email when we have an address (cannot opt out of
    // security-relevant account notices via marketing-style toggles).
    const transactionalEmailTypes = new Set([
      'account_banned',
      'account_restored',
      'account_suspended',
      'account_restricted',
      'account_deletion_scheduled',
      'admin_warning',
      // ADMIN-A3 (D-1969): security notice, no opt-out.
      'super_admin_lifecycle',
      'payout_destination_changed',
      'oxsteed_credit_transaction', 'oxsteed_credit_card_security',
      'credit_identity_verification_requested', 'credit_identity_verification_approved',
      'credit_identity_verification_rejected', 'credit_sanctions_review_required',
      'credit_sanctions_cleared', 'credit_sanctions_confirmed',
      'credit_identity_verification_expired', 'credit_identity_verification_expiring',
      'credit_identity_verification_appeal_submitted', 'credit_identity_verification_appeal_approved',
      'credit_identity_verification_appeal_rejected',
    ]);
    // Review P3-845: money failures (and the ops alerts about them) must
    // reach email too; they were missing from the allow-list, so they only
    // ever produced an in-app row.
    if (isMoneyCriticalEmailType(type)) {
      if (!emailTypes.includes(type)) emailTypes.push(type);
      transactionalEmailTypes.add(type);
    }
    const emailEligible = emailChannel && emailTypes.includes(type)
      && (transactionalEmailTypes.has(type)
        ? true
        : !emailPrefOff && prefs.email_notifications !== false)
      && !(unsubscribedAll && !transactionalEmailTypes.has(type));
    if (contactRead.encrypted && emailEligible && !notificationRow?.is_email_sent && (transactionalEmailTypes.has(type) || String(prefs.email_frequency || 'real-time') !== 'off')) {
      try {
        userEmail = contactRead.hydrate(prefRows[0], ['email'], { rowId: userId }).email;
      } catch (err) {
        // In-app/push are already independently persisted. Do not mark
        // the outbox email sent or pretend an eligible recipient opted out.
        return { success: false, error: err.message, notificationId: notifId,
          delivered: { inApp: notificationRow != null, push: pushDelivered, email: false, emailQueued: false } };
      }
    }
    const emailAllowed = emailEligible && userEmail;
    // P2-8-F04: honor the user's email_frequency. The digest batch was the
    // only reader, so 'off' did not stop realtime mail and 'daily'/'weekly'
    // never received anything (nothing populated the digest queue).
    // Transactional mail always goes out immediately. For everything else:
    // 'off' drops realtime mail, 'daily'/'weekly' queues it for the digest
    // batch instead of sending it now.
    const isTransactionalEmail = transactionalEmailTypes.has(type);
    const emailFrequency = String(prefs.email_frequency || 'real-time');
    let sendRealtimeEmail = emailAllowed;
    emailDelivered = !!notificationRow?.is_email_sent;
    if (emailAllowed && !isTransactionalEmail) {
      if (emailFrequency === 'off') {
        logger.debug('[Notification] realtime email suppressed: frequency=off', { userId, type });
        sendRealtimeEmail = false;
      } else if ((emailFrequency === 'daily' || emailFrequency === 'weekly') && !notifId) {
        // An email-only caller must not create a visible in-app row, so the
        // digest entry carries its own localized payload (migration 898). A
        // delivery key is required so a retry cannot queue it twice; without
        // one, fall back to realtime email rather than dropping it.
        if (deliveryKey) {
          if (dispatchGuard && !await dispatchGuard()) return suppressed();
          try {
            await digestEncryption.insertSnapshot(db,
              [userId, emailFrequency, type, finalTitle || type, finalBody || '', deliveryKey]
            );
            emailQueued = true;
            sendRealtimeEmail = false;
            logger.debug('[Notification] email-only entry queued for digest', { userId, type, emailFrequency });
          } catch (queueErr) {
            if (digestEncryption.STAGE_EMAIL_DIGEST_SNAPSHOTS) throw new Error('Email digest snapshot is unavailable');
            logger.warn('[Notification] email-only digest queue insert failed; sending realtime', {
              userId, type, error: queueErr.message,
            });
          }
        }
      } else if ((emailFrequency === 'daily' || emailFrequency === 'weekly') && notifId) {
        if (dispatchGuard && !await dispatchGuard()) return suppressed();
        try {
          await db.query(
            `INSERT INTO email_digest_queue (user_id, notification_id, digest_type)
             VALUES ($1, $2, $3)
             ON CONFLICT (notification_id) DO NOTHING`,
            [userId, notifId, emailFrequency]
          );
          emailQueued = true;
          logger.debug('[Notification] queued for email digest', { userId, type, emailFrequency });
          sendRealtimeEmail = false;
        } catch (queueErr) {
          // Fail open on the queue write: the user still gets the email, just
          // immediately instead of in the digest. Never drop it silently.
          logger.warn('[Notification] digest queue insert failed; sending realtime', {
            userId, type, error: queueErr.message,
          });
        }
      }
    }
    if (sendRealtimeEmail && !notificationRow?.is_email_sent) {
      if (dispatchGuard && !await dispatchGuard()) return suppressed();
      // Banned users get the notification email but with no account link
      const safeActionUrl = isBanned ? null : action_url;
      const delivery = await sendEmailNotification({
        to: userEmail,
        userId,
        firstName,
        type,
        title: finalTitle,
        body: finalBody,
        action_url: safeActionUrl,
        isBanned,
        language,
        fallbackTranslations: emailTranslations,
        idempotencyKey: deliveryKey,
        ...(dispatchGuard ? { beforeDispatch: dispatchGuard } : {}),
      });
      if (delivery?.suppressed) return suppressed();
      emailDelivered = delivery?.success === true;
      if (type === 'oxsteed_credit_card_security' && delivery?.success !== true) {
        throw new Error('Card security email delivery unavailable');
      }
      // Only mark as sent if delivery was confirmed.
      if (notifId && delivery?.success === true) {
        await db.query(
          `UPDATE notifications SET is_email_sent = true WHERE id = $1`,
          [notifId]
        );
      }
      // P3-3-F13: an attempted realtime email that failed must not be
      // reported as delivered. Outbox workers mark the row sent on
      // success:true, so swallowing the failure here loses the email
      // (e.g. a template-render exception inside sendEmailNotification).
      // Propagate it so the row is retried instead of marked sent. The
      // in-app row is already persisted and the delivery key dedupes the
      // retry, so push/email resume without duplicating. A missing provider
      // outside production is an expected dev condition, not a failure.
      const emailFailed = delivery?.success !== true
        && !(delivery?.code === 'email_not_configured' && process.env.NODE_ENV !== 'production');
      if (emailFailed) {
        return { success: false, error: delivery?.error || 'Email delivery failed', notificationId: notifId,
          delivered: { inApp: notifId != null, push: pushDelivered, email: false, emailQueued } };
      }
    }
    // Item 19: `success` historically meant "the call did not throw" — it
    // was true even when no row existed (in-app opted out) and push/email
    // never fired. Keep `success` as the accepted/persisted signal so
    // outbox retry loops do not spin on opted-out users, and report the
    // actual reach in `delivered` so callers can count real delivery.
    // inApp is true when a row was inserted or an existing deduped row was
    // resolved; push/email are true only on a provider acknowledgement.
    if (dispatchGuard && !await dispatchGuard()) return suppressed();
    return { success: true, notificationId: notifId,
      delivered: { inApp: notificationRow != null, push: pushDelivered, email: emailDelivered, emailQueued } };
  } catch (err) {
    logger.error('Send notification failed', { userId, type, error: err.message });
    // Never throw - notification failure should never block business logic
    return { success: false, error: err.message, delivered: { inApp: false, push: false, email: false, emailQueued: false } };
  }
};

// Review P3-845: notification types that report failed or reversed money
// movement. They are transactional: the recipient cannot opt out by email
// toggle, because each one asks them (or an operator) to act.
const MONEY_CRITICAL_EMAIL_TYPES = new Set([
  'payment_failed',
  'payout_failed',
  // G7-13: a reversed payout is reversed money, same class as a failed
  // payout. Transactional: the owner cannot opt out by email toggle,
  // because the reversal asks them (or an operator) to act.
  'payout_reversed',
  'refund',
  'refund_failed',
  'oxsteed_credit_withdrawal_failed',
  'oxsteed_credit_withdrawal_paid_then_failed',
  'oxsteed_credit_settlement_payout_failed',
  // Slice C item 14 (RC-21, D-1178): a reversed settlement is reversed
  // money, same class as a reversed payout. Transactional: the partner
  // cannot opt out by email toggle, because the reversal asks them (or
  // an operator) to act.
  'oxsteed_credit_settlement_reversed',
  'oxsteed_credit_chargeback_unlinked',
  'oxsteed_credit_chargeback_terminal_conflict',
  'restaurant_credit_failed_pos_payments',
  'webhook_delivery_failed',
]);
const MONEY_CRITICAL_PATTERN = /^(oxsteed_credit|restaurant_credit|admin_audit)_[a-z_]*(failed|failure)$/;
function isMoneyCriticalEmailType(type) {
  const value = String(type || '');
  return MONEY_CRITICAL_EMAIL_TYPES.has(value) || MONEY_CRITICAL_PATTERN.test(value);
}

// ─── PUSH NOTIFICATION (Expo) ─────────────────────────────────
async function sendPushNotification(token, title, body, data, notifId) {
  try {
    const message = {
      to: token,
      sound: 'default',
      title,
      body,
      data: { ...data, notifId },
      badge: 1
    };
    const chunks  = expo.chunkPushNotifications([message]);
    const tickets = [];
    for (const chunk of chunks) {
      const batch = await expo.sendPushNotificationsAsync(chunk);
      tickets.push(...batch);
    }
    for (const ticket of tickets) {
      if (ticket.status === 'error') {
        logger.error('Push notification error', { token: redactPushToken(token), error: ticket.message });
        if (ticket.details?.error === 'DeviceNotRegistered' && !require('../security/mobilePushTokenActivation').strict) {
          await db.query(
            `UPDATE mobile_push_tokens
                SET enabled = FALSE, disabled_at = NOW(), updated_at = NOW()
              WHERE token_hash = $1 OR token = $2`,
            [hashPushToken(token), token]
          );
        }
      }
    }
    return tickets.some((ticket) => ticket.status === 'ok');
  } catch (err) {
    logger.error('Send push notification failed', { token: redactPushToken(token), error: err.message });
    return false;
  }
}

// ─── EMAIL NOTIFICATION (Resend via utils/email.js) ───────────
async function sendEmailNotification({
  to,
  userId = null,
  firstName,
  type,
  title,
  body,
  action_url,
  isBanned,
  language = 'en',
  fallbackTranslations = null,
  idempotencyKey = null,
  beforeDispatch = null,
}) {
  // P3-3-F13: keep template rendering separate from provider delivery so a
  // render failure is identifiable (and retryable) instead of being lumped
  // in with provider errors.
  const translations = fallbackTranslations || tNotifEmail(type, language);
  const buttonText = translations.buttonText
    || tNotifEmail('default', language).buttonText
    || 'View Dashboard';

  // Dec 2 audit batch (A12, P1-6): RFC 8058 one-click unsubscribe, same
  // pattern as broadcasts/reengagement. Best-effort: a token failure
  // omits the headers (and the footer Unsubscribe link) rather than
  // dropping the notification.
  let unsubscribeUrl = null;
  if (userId && !isBanned) {
    try {
      const token = await generateUnsubscribeToken(userId, 'bulk');
      if (token) unsubscribeUrl = absoluteUrl(`/api/notifications/email/unsubscribe-one-click?token=${token}`);
    } catch (err) {
      logger.warn('Unsubscribe token mint failed; sending without List-Unsubscribe', { userId, error: err.message });
    }
  }

  let rendered;
  try {
    rendered = buildEmailTemplate({
      firstName: firstName || 'there',
      title,
      body,
      action_url,
      buttonText,
      isBanned,
      type,
      unsubscribeUrl,
      footerPrefix: translations.footerPrefix,
      manageNotificationsText: translations.manageNotificationsText,
      unsubscribeText: translations.unsubscribeText,
      footerFallbackText: translations.footerFallbackText,
      language,
    });
  } catch (err) {
    logger.error('Email template render failed', { type, error: err.message });
    return { success: false, error: err.message, code: 'template_render_failed' };
  }

  try {
    if (beforeDispatch && !await beforeDispatch()) return { success: false, suppressed: true };
    return await sendEmail({
      to,
      subject: title,
      html: rendered.html,
      text: rendered.text,
      idempotencyKey: idempotencyKey || undefined,
      ...(unsubscribeUrl ? {
        headers: {
          'List-Unsubscribe': `<${unsubscribeUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      } : {}),
    });
  } catch (err) {
    // Review P3-852: mask the recipient address in logs (PII).
    logger.error('Send email notification failed', { to: maskEmail(to), type, error: err.message });
    return { success: false, error: err.message };
  }
}



// ─── EMAIL TEMPLATE BUILDER ───────────────────────────────────
function buildEmailTemplate({
  firstName,
  title,
  body,
  action_url,
  buttonText,
  isBanned,
  unsubscribeUrl = null,
  type = '',
  footerPrefix = 'You are receiving this because you have an OxSteed account.',
  manageNotificationsText = 'Manage notifications',
  unsubscribeText = 'Unsubscribe',
  footerFallbackText = 'You received this notification from OxSteed.',
  language = 'en',
}) {
  // action_url must be a relative path starting with '/' to prevent open
  // redirect. Dec 2 audit batch (A12, P1-6): an already-absolute
  // same-origin URL (e.g. the signed-in "order ready" trackUrl) is
  // accepted too, reduced to its path; anything cross-origin is dropped.
  // D-2740: the shared destination contract decides, same as the
  // in-app click; no second open-redirect rule to drift.
  const safeActionUrl = classifyNotificationDestination(action_url)?.path || null;

  const lockedOut = isBanned || ['account_deletion_scheduled', 'account_suspended'].includes(type);
  // Dec 2 audit batch (A12, P1-7): never build links from raw
  // process.env.CLIENT_URL (undefined when the var is unset); the helper
  // falls back to the public site URL.
  const settingsUrl = lockedOut ? null : absoluteUrl('/settings/notifications');

  return renderOxSteedEmail({
    language,
    preheader: title,
    eyebrow: type.replace(/_/g, ' ').toUpperCase() || 'OXSTEED',
    title,
    intro: `Hi ${firstName || 'there'},`,
    bodyText: body,
    bodyHtml: `<p style="margin:0 0 16px;color:#334155;font-size:16px;line-height:1.65;">${escapeHtml(body)}</p>`,
    cta: safeActionUrl ? { label: buttonText, url: safeActionUrl } : null,
    footerText: `${footerPrefix} ${settingsUrl ? `${manageNotificationsText} · ${unsubscribeText}` : footerFallbackText}`,
    // Dec 2 audit batch (A12, P1-6): the footer words are real links now
    // (footerText is escaped and can never carry one). Unsubscribe goes
    // to the one-click endpoint when a token was minted, else to the
    // preferences page like Manage notifications.
    footerLinks: settingsUrl ? [
      { label: manageNotificationsText, url: '/settings/notifications' },
      { label: unsubscribeText, url: unsubscribeUrl || '/settings/notifications' },
    ] : [],
  });
}

// ─── BULK NOTIFICATION (e.g. platform announcements) ──────────
exports.sendBulkNotification = async ({ userIds, type, title, body, data = {}, idempotencyKey = null }) => {
  // Audit fix: cap bulk notifications at 1000 recipients to prevent abuse.
  const MAX_BULK_RECIPIENTS = 1000;
  if (!Array.isArray(userIds) || userIds.length === 0) {
    throw new Error('userIds must be a non-empty array');
  }
  if (userIds.length > MAX_BULK_RECIPIENTS) {
    throw new Error(`Bulk notification limited to ${MAX_BULK_RECIPIENTS} recipients`);
  }
  // Notifications audit: without a per-recipient delivery key, a retried
  // bulk send (crash mid-fan-out, caller retry) inserts duplicate in-app
  // rows and re-fires push/email for everyone already notified. When the
  // caller supplies idempotencyKey, each recipient gets a deterministic
  // key so a repeat of the same bulk replays instead of duplicating.
  const bulkKey = idempotencyKey ? String(idempotencyKey).trim().slice(0, 200) : null;
  const results = await Promise.allSettled(
    userIds.map(userId =>
      exports.sendNotification({
        userId, type, title, body, data,
        ...(bulkKey ? { idempotencyKey: `${bulkKey}:${userId}` } : {}),
      })
    )
  );
  const failedIds = results
    .map((r, i) => r.status === 'rejected' ? userIds[i] : null)
    .filter(Boolean);

  if (failedIds.length > 0) {
    logger.error('[Notification] Bulk send partial failure', {
      type,
      total: userIds.length,
      failed: failedIds.length,
      failedUserIds: failedIds,
    });
  } else {
    logger.info('[Notification] Bulk send complete', { type, sent: userIds.length });
  }
  return { sent: userIds.length - failedIds.length, failed: failedIds.length };
};

// ─── QUIET HOURS HELPER ───────────────────────────────────────────────────────
// quiet_hours_start / quiet_hours_end come from Postgres as strings like "22:00:00".
// Returns true (suppress push) when the current UTC time falls inside the window.
// Wraps across midnight: e.g. start=22:00, end=07:00 suppresses 22–07.
function isWithinQuietHours(startTime, endTime, enabled, timezone = 'UTC') {
  if (!enabled || !startTime || !endTime) return false;

  const toMinutes = (timeStr) => {
    const parts = String(timeStr).split(':').map(Number);
    return (parts[0] || 0) * 60 + (parts[1] || 0);
  };

  // Audit fix: evaluate in the user's timezone, not UTC.
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const hour = parseInt(parts.find(p => p.type === 'hour').value, 10);
  const minute = parseInt(parts.find(p => p.type === 'minute').value, 10);
  const nowMins = hour * 60 + minute;
  const startMin = toMinutes(startTime);
  const endMin   = toMinutes(endTime);

  if (startMin <= endMin) {
    // Same-day window e.g. 09:00–17:00
    return nowMins >= startMin && nowMins < endMin;
  } else {
    // Overnight window e.g. 22:00–07:00
    return nowMins >= startMin || nowMins < endMin;
  }
}
exports.isMoneyCriticalEmailType = isMoneyCriticalEmailType;
exports.deriveIdempotencyKey = deriveIdempotencyKey;
exports.prefAllows = prefAllows;
