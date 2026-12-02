'use strict';

const { sendNotification } = require('../notificationService');
const { sendEmail } = require('../../utils/email');
const { renderLenderLifecycleEmail, LIFECYCLE } = require('../../utils/lenderEmailTemplates');
const logger = require('../../utils/logger');
const pool = require('../../db');

async function lenderUserLocale(userId) {
  const { rows } = await pool.query(
    'SELECT COALESCE(preferred_language, language, \'en\') AS lang FROM users WHERE id = $1',
    [userId],
  );
  return rows[0]?.lang || 'en';
}

async function notifyLender(userId, type, { context = {}, details = [] } = {}) {
  if (!userId) return null;
  const language = await lenderUserLocale(userId);
  const rendered = renderLenderLifecycleEmail(type, {
    language,
    details,
    ctaPath: context.linkUrl || '/lender/dashboard',
  });
  try {
    const notif = await sendNotification({
      userId: String(userId),
      type,
      body: rendered.text,
      data: { title: LIFECYCLE[type]?.title || 'Lender update', html: rendered.html, ...context },
      action_url: context.linkUrl || '/lender/dashboard',
      idempotencyKey: context.idempotencyKey || `${type}:${userId}:${context.commitmentId || context.scheduledPayoutId || Date.now()}`,
    });
    const { rows } = await pool.query('SELECT email FROM users WHERE id = $1', [userId]);
    const email = rows[0]?.email;
    if (email) {
      await sendEmail({
        to: email,
        subject: LIFECYCLE[type]?.title || 'Lender update',
        text: rendered.text,
        html: rendered.html,
        idempotencyKey: `lender-email:${type}:${userId}:${context.commitmentId || context.withdrawalId || ''}`,
      });
    }
    return notif;
  } catch (err) {
    logger.warn('lender notice failed', { userId: String(userId), type, error: err.message });
    return null;
  }
}

module.exports = { notifyLender };