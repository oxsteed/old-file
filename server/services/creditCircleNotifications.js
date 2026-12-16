'use strict';
// Savings circle consent and money notifications (fix round 7
// slice C). Best-effort by design: a notification failure never
// fails or rolls back a consent transition or money movement, so
// every helper catches and reports instead of throwing. Delivery
// keys are deterministic per event so retries replay instead of
// duplicating in-app, push, and email. The circle name rides
// data.params and is interpolated into the localized template.
const db = require('../db');
const logger = require('../utils/logger');
const { sendNotification } = require('./notificationService');
const { formatMinorUnits } = require('../utils/currencyPrecision');

const LOCALES = { en: 'en-US', es: 'es', fr: 'fr', ht: 'fr-HT', ar: 'ar' };

async function formatForRecipient(userId, amountMinor, currencyCode) {
  if (!(Number(amountMinor) > 0) || !currencyCode) return '';
  let lang = 'en';
  try {
    const { rows } = await db.query(
      'SELECT preferred_language FROM users WHERE id = $1', [userId]);
    const code = String((rows[0] && rows[0].preferred_language) || 'en')
      .split(/[-_]/)[0].toLowerCase();
    if (LOCALES[code]) lang = code;
  } catch { /* English fallback below */ }
  return formatMinorUnits(Number(amountMinor), currencyCode, LOCALES[lang]);
}

async function send({ userId, type, title, body, circleId, circleName, idempotencyKey, params = {}, amountMinor = null, currencyCode = null }) {
  if (!userId || !idempotencyKey) return { sent: false, reason: 'missing_recipient_or_key' };
  try {
    const amount = await formatForRecipient(userId, amountMinor, currencyCode);
    const result = await sendNotification({
      userId,
      type,
      // Template title/body win in sendNotification; these are the
      // English fallbacks if a template is ever missing.
      title,
      body,
      data: {
        referenceType: 'savings_circle',
        referenceId: circleId ? String(circleId) : null,
        params: { name: circleName || '', amount, ...params },
      },
      action_url: '/oxsteed-credit/cashback-stations',
      idempotencyKey: String(idempotencyKey).slice(0, 255),
    });
    return { sent: !!(result && result.success), result };
  } catch (err) {
    logger.warn('[CreditCircleNotifications] send failed', { type, userId, error: err.message });
    return { sent: false, reason: 'send_failed', error: err.message };
  }
}

// Invite: one notice per invitee per circle. The invitee must
// accept before any money can move; the terms live behind the link.
async function notifyCircleInvited({ userId, circleId, circleName }) {
  return send({
    userId, type: 'credit_circle_invited', circleId, circleName,
    title: 'Savings circle invitation',
    body: `You were invited to the savings circle ${circleName || ''}. Review the terms before you accept. No money moves until everyone accepts.`,
    idempotencyKey: `credit-circle-invited:${circleId}:${userId}`,
  });
}

// Accept: the creator learns each acceptance as it lands.
async function notifyCircleAccepted({ userId, circleId, circleName, memberUserId }) {
  return send({
    userId, type: 'credit_circle_accepted', circleId, circleName,
    title: 'Savings circle invite accepted',
    body: `A member accepted the savings circle ${circleName || ''}.`,
    idempotencyKey: `credit-circle-accepted:${circleId}:${memberUserId}`,
  });
}

// Decline: a decline blocks activation, so the creator learns at
// once and can cancel the forming circle and re-form it.
async function notifyCircleDeclined({ userId, circleId, circleName, memberUserId }) {
  return send({
    userId, type: 'credit_circle_declined', circleId, circleName,
    title: 'Savings circle invite declined',
    body: `A member declined the savings circle ${circleName || ''}. It cannot start. Cancel it and form a new circle if you still want one.`,
    idempotencyKey: `credit-circle-declined:${circleId}:${memberUserId}`,
  });
}

// Activated: unanimous acceptance started the circle; every member
// learns contributions are now due in roster order.
async function notifyCircleActivated({ userId, circleId, circleName }) {
  return send({
    userId, type: 'credit_circle_activated', circleId, circleName,
    title: 'Savings circle started',
    body: `Everyone accepted the savings circle ${circleName || ''}. It is now active.`,
    idempotencyKey: `credit-circle-activated:${circleId}:${userId}`,
  });
}

// Payout: the recipient learns the pot landed. Amount arrives
// preformatted in the recipient currency.
async function notifyCirclePayout({ userId, circleId, circleName, cycle, amountMinor, currencyCode }) {
  return send({
    userId, type: 'credit_circle_payout', circleId, circleName, amountMinor, currencyCode,
    title: 'Savings circle payout',
    body: `You received a payout from the savings circle ${circleName || ''}.`,
    idempotencyKey: `credit-circle-payout:${circleId}:${cycle}:${userId}`,
  });
}

// Closed: members learn the circle closed; refunded contributors
// see the refund amount in the same notice shape.
async function notifyCircleClosed({ userId, circleId, circleName, amountMinor, currencyCode }) {
  return send({
    userId, type: 'credit_circle_closed', circleId, circleName, amountMinor, currencyCode,
    title: 'Savings circle closed',
    body: Number(amountMinor) > 0
      ? `The savings circle ${circleName || ''} closed and your current-cycle contribution was refunded to you.`
      : `The savings circle ${circleName || ''} closed.`,
    idempotencyKey: `credit-circle-closed:${circleId}:${userId}`,
  });
}

module.exports = {
  notifyCircleInvited, notifyCircleAccepted, notifyCircleDeclined,
  notifyCircleActivated, notifyCirclePayout, notifyCircleClosed,
};
