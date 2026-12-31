const { userContactRead: contactRead } = require('../security/userContactRead');
const digestEncryption=require('../security/emailDigestSnapshotEncryption');
const notificationEncryption=require('../security/newMessageNotificationEncryption');
const pool = require('../db');
const logger = require('../utils/logger');
const { sendEmail, sendEmailBatch } = require('../utils/email');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const { purgeStaleDigestQueueRows, purgeUserDigestQueueRows, recordDigestDeliveryAttempt, SUPPORT_SLA_TYPES, revalidateSupportSlaDigestRows } = require('../services/digestDelivery');
const { mapBounded } = require('../utils/boundedBatch');
const crypto = require('crypto');
const { maskEmail } = require('../utils/directQuote');
const { absoluteUrl } = require('../utils/publicSiteUrl');
const { generateUnsubscribeToken } = require('../controllers/emailPreferencesController');

const FALLBACK_LANGUAGE = 'en';
const SUPPORTED_LANGUAGES = new Set(['en', 'es', 'fr', 'ht', 'ar']);

const DIGEST_COPY = {
  en: {
    daily: 'daily',
    weekly: 'weekly',
    title: 'Your %{frequency} digest from OxSteed',
    greeting: 'Hi %{name},',
    intro: "Here's your %{frequency} summary of updates:",
    notificationCenter: 'notification center',
    manageSentence: 'Visit your %{notificationCenterLink} to manage your preferences.',
    managePreferences: 'Manage your preferences',
  },
  es: {
    daily: 'diario',
    weekly: 'semanal',
    title: 'Tu resumen %{frequency} de OxSteed',
    greeting: 'Hola %{name},',
    intro: 'Aquí tienes tu resumen %{frequency} de novedades:',
    notificationCenter: 'centro de notificaciones',
    manageSentence: 'Visita tu %{notificationCenterLink} para administrar tus preferencias.',
    managePreferences: 'Administrar tus preferencias',
  },
  fr: {
    daily: 'quotidien',
    weekly: 'hebdomadaire',
    title: 'Votre résumé %{frequency} OxSteed',
    greeting: 'Bonjour %{name},',
    intro: 'Voici votre résumé %{frequency} des mises à jour :',
    notificationCenter: 'centre de notifications',
    manageSentence: 'Consultez votre %{notificationCenterLink} pour gérer vos préférences.',
    managePreferences: 'Gérer vos préférences',
  },
  ht: {
    daily: 'chak jou',
    weekly: 'chak semèn',
    title: 'Rezime %{frequency} OxSteed ou',
    greeting: 'Bonjou %{name},',
    intro: 'Men rezime %{frequency} mizajou ou yo:',
    notificationCenter: 'sant notifikasyon',
    manageSentence: 'Vizite %{notificationCenterLink} ou pou jere preferans ou yo.',
    managePreferences: 'Jere preferans ou yo',
  },
  ar: {
    daily: 'اليومي',
    weekly: 'الأسبوعي',
    title: 'ملخص OxSteed %{frequency} الخاص بك',
    greeting: 'مرحبًا %{name}،',
    intro: 'إليك ملخص التحديثات %{frequency}:',
    notificationCenter: 'مركز الإشعارات',
    manageSentence: 'تفضل بزيارة %{notificationCenterLink} لإدارة تفضيلاتك.',
    managePreferences: 'إدارة تفضيلاتك',
  },
};

// Email digest batch processor
// Runs daily at 8 AM UTC and weekly on Mondays at 8 AM UTC
// Compiles queued notifications into digest emails grouped by user

async function processEmailDigest(digestType = 'daily') {
  const startTime = Date.now();

  try {
    logger.info(`Starting ${digestType} email digest batch`, { digestType });

    // Item 28: drop rows that can never deliver again (deleted /
    // unsubscribed users, dead letters past retention) before deriving
    // the watermark, so the backlog stops growing selection work.
    await purgeStaleDigestQueueRows(pool);

    const { rows: [watermark] } = await pool.query('SELECT MAX(id) AS id FROM email_digest_queue');
    if (!watermark?.id) return { processed: 0, failed: 0 };
    let cursor = null, processed = 0, failed = 0;
    while (true) {
      const { rows: users } = await pool.query(`
        SELECT DISTINCT edq.user_id FROM email_digest_queue edq
        JOIN notification_preferences np ON np.user_id=edq.user_id
        -- Item 50: the outer query never joined users, so a soft-deleted
        -- user whose prefs row survived was still selected and emailed.
        JOIN users u ON u.id = edq.user_id AND u.deleted_at IS NULL
        WHERE edq.sent_at IS NULL AND edq.id<=$3
          AND edq.dead_lettered_at IS NULL
          AND np.email_frequency=$1 AND np.unsubscribe_all=FALSE AND np.email_notifications=TRUE
          AND ($2::uuid IS NULL OR edq.user_id>$2)
        ORDER BY edq.user_id LIMIT 100`, [digestType, cursor, watermark.id]);
      if (!users.length) break;
      const prepared = await mapBounded(users, 5, async ({ user_id }) => {
        const item = await processSingleUserDigest(user_id, digestType, { prepareOnly: true, highWater: watermark.id });
        if (item === false) failed++;
        // Item 28(c): a prepare-only `true` is a no-op — the user had no
        // pending notifications, so nothing was prepared and nothing will
        // be sent. It used to count as `processed`, inflating the run's
        // tally with users whose digests never existed. Real prepared
        // digests are counted below, once the batch send succeeds.
        return item;
      });
      const batch = await revalidatePreparedDigests(prepared.filter(item => item && item.message));
      if (batch.length) {
        const identity = crypto.createHash('sha256').update(JSON.stringify(batch.map(item=>item.queueIds))).digest('hex');
        const ids = batch.flatMap(item=>item.queueIds);
        try {
          await sendEmailBatch(batch.map(item=>item.message), { idempotencyKey: `digest:${digestType}:${identity}` });
          await pool.query('UPDATE email_digest_queue SET sent_at=CURRENT_TIMESTAMP WHERE id=ANY($1) AND sent_at IS NULL', [ids]);
          processed += batch.length;
        } catch {
          failed += batch.length;
          // Item 28: an unconfirmed batch outcome is a failed attempt,
          // not a send — count it toward the dead-letter threshold and
          // never mark the rows sent.
          await recordDigestDeliveryAttempt(pool, ids, false);
          logger.warn('Digest batch outcome unconfirmed', { count: batch.length });
        }
      }
      cursor = users[users.length - 1].user_id;
    }

    const duration = Date.now() - startTime;
    logger.info(`${digestType} email digest batch completed`, {
      digestType,
      processed,
      failed,
      duration
    });

    return { processed, failed };
  } catch (error) {
    logger.error('Error in email digest batch', { error, digestType });
    throw error;
  }
}

async function processSingleUserDigest(userId, digestType, { prepareOnly = false, highWater = null } = {}) {
  try {
    // Get user email
    const userResult = await pool.query(
      `SELECT ${contactRead.encrypted ? 'id, ' : ''}${contactRead.project(['email'])}, first_name, preferred_language FROM users WHERE id = $1 AND deleted_at IS NULL`,
      [userId]
    );

    if (!userResult.rows.length) {
      logger.warn('User not found for digest', { userId });
      // Item 50: a deleted (or missing) user must not leave rows queued
      // forever. Purge them — do NOT mark them sent, nothing was
      // delivered (fail closed).
      await purgeUserDigestQueueRows(pool, userId);
      return false;
    }

    const { email, first_name, preferred_language } = contactRead.hydrate(userResult.rows[0], ['email']);
    const language = normalizeLanguage(preferred_language);

    // Get queued notifications
    const notificationsResult = await pool.query(`
      SELECT edq.id,
             CASE WHEN edq.notification_id IS NULL THEN edq.notification_type ELSE n.type END AS type,
             ${digestEncryption.contentProjection()},
             COALESCE(n.created_at, edq.queued_at) AS created_at
      FROM email_digest_queue edq
      JOIN users u ON u.id = edq.user_id AND u.deleted_at IS NULL
      JOIN notification_preferences np ON np.user_id = edq.user_id
      LEFT JOIN notifications n ON n.id = edq.notification_id AND n.user_id = edq.user_id
      WHERE edq.user_id = $1
        AND edq.sent_at IS NULL
        AND edq.dead_lettered_at IS NULL
        AND np.email_frequency = $3 AND np.unsubscribe_all = FALSE AND np.email_notifications = TRUE
        AND ($2::bigint IS NULL OR edq.id <= $2)
        AND (n.id IS NOT NULL OR edq.notification_id IS NULL)
        AND NOT EXISTS (
          SELECT 1 FROM notification_type_opt_outs o
           WHERE o.user_id = edq.user_id AND o.channel = 'email'
             AND (o.notification_type = edq.notification_type OR o.notification_type = n.type)
        )
      ORDER BY edq.id ASC
      LIMIT 50
    `, [userId, highWater, digestType]);

    if (!notificationsResult.rows.length) {
      logger.debug('No pending notifications for user', { userId });
      return true;
    }

    const notifications = [];
    const selected = await filterCurrentSlaRows(notificationsResult.rows);
    for (const row of selected) {
      try {
        notifications.push(notificationEncryption.presentLinkedDigest(digestEncryption.present(row,userId),row,userId));
      } catch {
        // Strict snapshot failures never deliver a partial or plaintext
        // digest. Only the exact scoped broken row counts toward the
        // existing retry/dead-letter budget.
        await recordDigestDeliveryAttempt(pool,[row.id],false);
        return false;
      }
    }

    if (!notifications.length) return true;

    // Build and deliver through the shared Resend path. The key is stable for
    // one user/frequency/window, so a scheduler retry cannot duplicate it.
    const frequencyText = digestType === 'daily' ? DIGEST_COPY[language].daily : DIGEST_COPY[language].weekly;
    const subject = interpolate(DIGEST_COPY[language].title, { frequency: frequencyText });
    const window = getDigestWindowKey(new Date(), digestType);
    // Dec 2 audit batch (A12, P1-5): RFC 8058 one-click unsubscribe, same
    // pattern as broadcasts/reengagement. Best-effort: a token failure
    // sends the digest without the headers rather than dropping it.
    let unsubscribeHeaders = null;
    let unsubscribeUrl = null;
    try {
      const token = await generateUnsubscribeToken(userId, 'bulk');
      if (token) {
        const oneClickUrl = absoluteUrl(`/api/notifications/email/unsubscribe-one-click?token=${token}`);
        unsubscribeUrl = oneClickUrl;
        unsubscribeHeaders = {
          'List-Unsubscribe': `<${oneClickUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        };
      }
    } catch (err) {
      logger.warn('Digest unsubscribe token mint failed; sending without List-Unsubscribe', { userId, error: err.message });
    }
    const message = {
      to: email,
      subject,
      idempotencyKey: `email-digest:${digestType}:${userId}:${window}`,
      language,
      ...(unsubscribeUrl ? { unsubscribeUrl } : {}),
      ...(unsubscribeHeaders ? { headers: unsubscribeHeaders } : {}),
    };
    const prepared = { message, notifications, firstName: first_name, digestType, language };
    if (prepareOnly) {
      const { idempotencyKey, ...batchMessage } = message;
      return renderPreparedDigest({ ...prepared, message: batchMessage });
    }
    const [current] = await revalidatePreparedDigests([renderPreparedDigest(prepared)]);
    if (!current) return true;
    const queueIds = current.queueIds;
    const delivery = await sendEmail(current.message);
    if (!delivery?.success) {
      logger.warn('Email digest delivery failed', { userId, digestType, error: delivery?.error || 'provider unavailable' });
      // Item 28: count the failed attempt toward the dead-letter
      // threshold; the rows stay unsent for retry.
      await recordDigestDeliveryAttempt(pool, queueIds, false);
      return false;
    }

    logger.info('Email digest compiled and ready to send', {
      userId,
      email: maskEmail(email),
      notificationCount: queueIds.length,
      digestType,
      language
    });

    // Mark as sent
    if (queueIds.length > 0) {
      await pool.query(`
        UPDATE email_digest_queue
        SET sent_at = CURRENT_TIMESTAMP
        WHERE id = ANY($1)
      `, [queueIds]);
    }

    return true;
  } catch (error) {
    logger.error('Error processing single user digest', { error, userId });
    return false;
  }
}

// A failed freshness query never authorizes an SLA email; leave its queue
// row for retry, but don't suppress unrelated notifications in the digest.
async function currentSlaIds(rows) {
  const ids = rows.filter(row => SUPPORT_SLA_TYPES.has(row.type)).map(row => row.id);
  if (!ids.length) return null;
  try {
    return await revalidateSupportSlaDigestRows(pool, ids);
  } catch {
    logger.warn('Could not revalidate queued support SLA notices; omitting for retry', { count: ids.length });
    return new Set();
  }
}
async function filterCurrentSlaRows(rows) {
  const eligible = await currentSlaIds(rows);
  return eligible === null ? rows : rows.filter(row => !SUPPORT_SLA_TYPES.has(row.type) || eligible.has(String(row.id)));
}
function renderPreparedDigest(prepared) {
  const { notifications, firstName, digestType, language, message } = prepared;
  return {
    ...prepared,
    queueIds: notifications.map(n => n.id),
    message: {
      ...message,
      html: buildDigestEmailHtml(firstName, notifications, digestType, language),
      text: notifications.map(n => `${n.title}\n${n.body}\n${new Date(n.created_at).toLocaleString(language)}`).join('\n\n'),
    },
  };
}
// Recheck after the potentially long per-user preparation / unsubscribe
// token work, immediately before dispatch. Rebuild only affected digests,
// retaining both content and sent-at IDs for all unaffected notices.
async function revalidatePreparedDigests(prepared) {
  const rows = prepared.flatMap(item => item.notifications);
  const eligible = await currentSlaIds(rows);
  if (eligible === null) return prepared;
  return prepared.flatMap(item => {
    const notifications = item.notifications.filter(row => !SUPPORT_SLA_TYPES.has(row.type) || eligible.has(String(row.id)));
    if (!notifications.length) return [];
    return [notifications.length === item.notifications.length ? item : renderPreparedDigest({ ...item, notifications })];
  });
}

function buildDigestEmailHtml(firstName, notifications, digestType, language = FALLBACK_LANGUAGE) {
  const lang = normalizeLanguage(language);
  const copy = DIGEST_COPY[lang] || DIGEST_COPY[FALLBACK_LANGUAGE];
  const frequencyText = digestType === 'daily' ? copy.daily : copy.weekly;
  const safeName = firstName || 'there';
  const dateFormatter = new Intl.DateTimeFormat(lang, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  // D-2722: notification cards ride inside the shared branded layout
  // (brand orange, dark-mode callout classes) instead of the digest's
  // own blue document skin.
  const notificationsHtml = notifications.map(n => `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="email-callout email-callout-neutral" style="margin:0 0 12px;border:1px solid #e2e8f0;border-inline-start:4px solid #f97316;border-radius:12px;background:#f8fafc;"><tr><td style="padding:14px 16px;">
      <p class="email-callout-title" style="margin:0;font-size:15px;font-weight:700;color:#0f172a;">${escapeHtml(n.title)}</p>
      <p class="email-callout-body" style="margin:5px 0 0;font-size:14px;line-height:1.55;color:#475569;">${escapeHtml(n.body || n.message || '')}</p>
      <p class="email-muted" style="margin:5px 0 0;font-size:12px;color:#64748b;">${dateFormatter.format(new Date(n.created_at))}</p>
    </td></tr></table>
  `).join('');
  const manageSentence = interpolate(escapeHtml(copy.manageSentence), {
    notificationCenterLink: `<a href="${absoluteUrl('/settings/notifications')}" style="color:#c2410c;">${escapeHtml(copy.notificationCenter)}</a>`,
  });

  return renderOxSteedEmail({
    language: lang,
    title: interpolate(copy.title, { frequency: frequencyText }),
    intro: `${interpolate(copy.greeting, { name: safeName })}\n\n${interpolate(copy.intro, { frequency: frequencyText })}`,
    bodyHtml: `${notificationsHtml}<p class="email-paragraph" style="margin:16px 0 0;font-size:15px;line-height:1.6;">${manageSentence}</p>`,
    footerLinks: [{ label: copy.managePreferences, url: '/settings/notifications' }],
  }).html;
}

function getDigestWindowKey(date, digestType) {
  if (digestType === 'daily') return date.toISOString().slice(0, 10);
  const value = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = value.getUTCDay() || 7;
  value.setUTCDate(value.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(value.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((value - yearStart) / 86400000) + 1) / 7);
  return `${value.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function normalizeLanguage(language) {
  const normalized = String(language || FALLBACK_LANGUAGE)
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  return SUPPORTED_LANGUAGES.has(normalized) ? normalized : FALLBACK_LANGUAGE;
}

function interpolate(template, values) {
  return String(template).replace(/%\{(\w+)\}/g, (_, key) => values[key] ?? '');
}

function escapeHtml(text) {
  const map = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  };
  return String(text || '').replace(/[&<>"']/g, m => map[m]);
}

module.exports = {
  processEmailDigest,
  processSingleUserDigest,
  buildDigestEmailHtml
};
