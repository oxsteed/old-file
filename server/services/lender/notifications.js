'use strict';

const { sendNotification } = require('../notificationService');
const logger = require('../../utils/logger');

const COPY = {
  lender_funds_confirmed: {
    title: 'Your lender funding is confirmed',
    body: 'Interest accrues from the confirmation date. Review your payout schedule on the Lender dashboard.',
  },
  lender_payout_released: {
    title: 'A lender payout was released',
    body: 'A scheduled payout was released to your linked bank destination after administrator approval.',
  },
  lender_invite_sent: {
    title: 'Your Lender invitation was sent',
    body: 'An administrator approved and sent your OxSteed Lender invitation.',
  },
};

async function notifyLender(userId, type, { context = {} } = {}) {
  if (!userId) return null;
  const text = COPY[type] || { title: 'Lender update', body: 'Something changed on your Lender account.' };
  try {
    return await sendNotification({
      userId: String(userId),
      type,
      body: text.body,
      data: { title: text.title, ...context },
      action_url: context.linkUrl || '/lender/dashboard',
      idempotencyKey: context.idempotencyKey || `${type}:${userId}:${context.commitmentId || context.scheduledPayoutId || Date.now()}`,
    });
  } catch (err) {
    logger.warn('lender notice failed', { userId: String(userId), type, error: err.message });
    return null;
  }
}

module.exports = { notifyLender };