'use strict';
// OxSteed Credit cashback notifications (Bonus Credit).
// Best-effort by design: a notification failure never fails or rolls
// back a money movement, so every helper catches and reports instead
// of throwing. Delivery keys are deterministic per event so retries
// replay instead of duplicating in-app, push, and email.
// Amounts are formatted exponent-correct per currency (JPY 0dp,
// KWD 3dp) in the recipient language and passed via data.params,
// which sendNotification interpolates into the localized template.
const db = require('../db');
const logger = require('../utils/logger');
const { sendNotification } = require('./notificationService');
const { formatMinorUnits } = require('../utils/currencyPrecision');

const LOCALES = { en: 'en-US', es: 'es', fr: 'fr', ht: 'fr-HT', ar: 'ar' };

function formatBonusAmount(amountMinor, currencyCode, lang = 'en') {
  return formatMinorUnits(Number(amountMinor) || 0, currencyCode, LOCALES[lang] || 'en-US');
}

async function recipientLang(userId) {
  try {
    const { rows } = await db.query(
      'SELECT preferred_language FROM users WHERE id=$1', [userId]);
    const lang = String((rows[0] && rows[0].preferred_language) || 'en')
      .split(/[-_]/)[0].toLowerCase();
    return LOCALES[lang] ? lang : 'en';
  } catch {
    return 'en';
  }
}

async function notify({ userId, type, amountMinor, currencyCode, idempotencyKey, data = {}, params = {} }) {
  if (!userId || !idempotencyKey) return { sent: false, reason: 'missing_recipient_or_key' };
  if (!(Number(amountMinor) > 0)) return { sent: false, reason: 'zero_amount' };
  try {
    const lang = await recipientLang(userId);
    const amount = formatBonusAmount(amountMinor, currencyCode, lang);
    const result = await sendNotification({
      userId,
      type,
      // Template title/body win in sendNotification; these are the
      // English fallbacks if a template is ever missing.
      title: 'OxSteed Credit Bonus',
      body: `${amount} in Bonus Credit.`,
      data: { ...data, params: { amount, ...params } },
      action_url: '/oxsteed-credit/cashback-stations',
      idempotencyKey: String(idempotencyKey).slice(0, 255),
    });
    return { sent: !!(result && result.success), result };
  } catch (err) {
    logger.warn('[CreditBonusNotifications] send failed', { type, userId, error: err.message });
    return { sent: false, reason: 'send_failed', error: err.message };
  }
}

// Earn: one notice per earn event, total (platform + merchant).
// Callers pass the earn idempotency key so a replayed earn replays
// the notice instead of duplicating it.
async function notifyEarn({ userId, currencyCode, amountMinor, totalMinor, idempotencyKey, referenceType, referenceId }) {
  return notify({
    userId, type: 'credit_bonus_earned', currencyCode,
    amountMinor: totalMinor != null ? totalMinor : amountMinor,
    idempotencyKey: `credit-bonus-earned:${idempotencyKey}`,
    data: { referenceType: referenceType || null, referenceId: referenceId ? String(referenceId) : null },
  });
}

// Vest: vestDue lots [{ userId, currencyCode, amountMinor, lotId,
// source }]. amountMinor is already the post-offset spendable
// increment; zero lots are skipped inside notify.
async function notifyVest(lots) {
  const results = [];
  for (const lot of lots || []) {
    results.push(await notify({
      userId: lot.userId, type: 'credit_bonus_vested',
      currencyCode: lot.currencyCode, amountMinor: lot.amountMinor,
      idempotencyKey: `credit-bonus-vested:${lot.lotId}`,
      data: { lotId: String(lot.lotId), source: lot.source || null },
    }));
  }
  return results;
}

// Expiry warnings: expirySweep warnings [{ userId, currencyCode,
// daysLeft, warnDay, expiryAt, balanceMinor, spendableMinor }]. The
// key binds user, currency, warnDay, and expiry date so each warning
// step sends once per activity cycle even if the sweep reruns.
async function notifyExpiryWarnings(warnings) {
  const results = [];
  for (const w of warnings || []) {
    const expiryKey = w.expiryAt ? new Date(w.expiryAt).toISOString().slice(0, 10) : 'unknown';
    results.push(await notify({
      userId: w.userId, type: 'credit_bonus_expiring',
      currencyCode: w.currencyCode,
      amountMinor: w.spendableMinor != null ? w.spendableMinor : w.balanceMinor,
      idempotencyKey: `credit-bonus-expiring:${w.userId}:${w.currencyCode}:${w.warnDay}:${expiryKey}`,
      data: { warnDay: w.warnDay, daysLeft: w.daysLeft },
      params: { days: w.daysLeft },
    }));
  }
  return results;
}

// Clawback: amount is clawed + offset (what the customer lost or
// owes against future bonus). Callers aggregate adjustForRefund
// details per user/currency and pass a stable key per refund event
// (for example the refund idempotency key plus fraction).
async function notifyClawback({ userId, currencyCode, amountMinor, idempotencyKey, referenceType, referenceId }) {
  return notify({
    userId, type: 'credit_bonus_clawed', currencyCode, amountMinor,
    idempotencyKey: `credit-bonus-clawed:${idempotencyKey}`,
    data: { referenceType: referenceType || null, referenceId: referenceId ? String(referenceId) : null },
  });
}

module.exports = {
  formatBonusAmount, notifyEarn, notifyVest, notifyExpiryWarnings, notifyClawback,
};
