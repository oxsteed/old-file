'use strict';
const { userContactRead:contactRead }=require('../../security/userContactRead');


const { sendNotification } = require('../notificationService');
const { sendEmail } = require('../../utils/email');
const { renderLenderLifecycleEmail } = require('../../utils/lenderEmailTemplates');
const { getLifecycleCopy } = require('../../utils/lenderEmailI18n');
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
  const title = getLifecycleCopy(type, language).title || 'Lender update';
  try {
    const notif = await sendNotification({
      userId: String(userId),
      type,
      title,
      body: rendered.text,
      data: { title, html: rendered.html, ...context },
      action_url: context.linkUrl || '/lender/dashboard',
      idempotencyKey: context.idempotencyKey || `${type}:${userId}:${context.commitmentId || context.scheduledPayoutId || Date.now()}`,
    });
    const { rows } = await pool.query(`SELECT ${contactRead.project(['email'])} FROM users WHERE id = $1${contactRead.encrypted?' AND is_active=TRUE AND deleted_at IS NULL':''}`, [userId]);
    const email = contactRead.hydrate(rows[0],['email'],{rowId:userId})?.email;
    if (email) {
      await sendEmail({
        to: email,
        subject: title,
        text: rendered.text,
        html: rendered.html,
        idempotencyKey: `lender-email:${type}:${userId}:${context.commitmentId || context.withdrawalId || context.scheduledPayoutId || ''}`,
      });
    }
    return notif;
  } catch (err) {
    logger.warn('lender notice failed', { userId: String(userId), type, error: err.message });
    return null;
  }
}

module.exports = { notifyLender };