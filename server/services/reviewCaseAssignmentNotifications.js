'use strict';

// Group 17 slice 2 (D-1037; 859 Assignment notifications): when a review
// case is transferred, the new owner is told once, after the transfer
// commits and never inside the transfer transaction, so a notification
// failure can never roll back the transfer and a notice can never fire
// for a transfer that did not commit. Delivery rides
// notificationService.sendNotification (in-app + email by default).
// Claim notifies nobody (the actor is the assignee) and escalation
// notifies nobody (the case returns to the pool with no single
// recipient).
const { userContactRead: contactRead } = require('../security/userContactRead');
const db = require('../db');
const logger = require('../utils/logger');
const { sendNotification } = require('./notificationService');

const TYPE = 'review_case_assigned';
const QUEUE_URL = '/admin/access-requests';

// The localized copy lives in server/utils/i18n.js (T.review_case_assigned,
// all five locales); the English title/body here are the fallback the
// send path uses when the localized template is missing. data.params
// carries the interpolation values for the localized template.
async function notifyReviewCaseAssigned({ kind, caseId, caseLabel, toReviewerId, actorId, idempotencyKey }) {
  try {
    const { rows: actorRows } = await db.query(`SELECT ${contactRead.encrypted ? 'id, ' : ''}${contactRead.project(['email'])} FROM users WHERE id = $1${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`, [actorId]);
    const actor = contactRead.hydrate(actorRows[0], ['email'])?.email || 'a reviewer';
    const caseKind = kind === 'provisioning' ? 'Provisioning' : 'Access';
    const result = await sendNotification({
      userId: toReviewerId,
      type: TYPE,
      title: 'Case assigned to you',
      body: `${caseKind} case ${caseId} (${caseLabel}) was assigned to you by ${actor}.`,
      data: {
        params: { caseKind, caseId: String(caseId), caseLabel, actor },
        kind,
        caseId: String(caseId),
        caseLabel,
        actorId,
      },
      action_url: QUEUE_URL,
      idempotencyKey,
    });
    return { notified: result && result.success !== false ? 1 : 0 };
  } catch (err) {
    logger.warn('review_case_assigned notification failed', { err, caseId, toReviewerId });
    return { notified: 0, reason: 'failed' };
  }
}

module.exports = { TYPE, QUEUE_URL, notifyReviewCaseAssigned };
