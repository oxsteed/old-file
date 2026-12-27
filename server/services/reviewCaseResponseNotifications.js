'use strict';

// Group 17 slice 4 (D-1048; 870 Same-case resubmission): when an
// applicant resubmits on a case, the reviewer who asked for the
// information is told the response arrived, once, after the
// resubmission commits and never inside the resubmission transaction,
// so a notification failure can never roll back the resubmission and a
// notice can never fire for a resubmission that did not commit.
// Delivery rides notificationService.sendNotification (in-app + email
// by default), mirroring the assignment notice in
// reviewCaseAssignmentNotifications.js. If the case has no owner,
// nobody is notified.
const { userContactRead: contactRead } = require('../security/userContactRead');
const db = require('../db');
const logger = require('../utils/logger');
const { sendNotification } = require('./notificationService');

const TYPE = 'review_case_response';
const QUEUE_URL = '/admin/access-requests';

// The localized copy lives in server/utils/i18n.js (T.review_case_response,
// all five locales); the English title/body here are the fallback the
// send path uses when the localized template is missing. data.params
// carries the interpolation values for the localized template.
async function notifyReviewCaseResponse({ caseId, caseLabel, toReviewerId, actorId, idempotencyKey }) {
  try {
    const { rows: actorRows } = await db.query(`SELECT ${contactRead.encrypted ? 'id, ' : ''}${contactRead.project(['email'])} FROM users WHERE id = $1${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`, [actorId]);
    const actor = contactRead.hydrate(actorRows[0], ['email'])?.email || 'the applicant';
    const result = await sendNotification({
      userId: toReviewerId,
      type: TYPE,
      title: 'Applicant responded to your case',
      body: `The applicant responded to access case ${caseId} (${caseLabel}).`,
      data: {
        params: { caseId: String(caseId), caseLabel, actor },
        caseId: String(caseId),
        caseLabel,
        actorId,
      },
      action_url: QUEUE_URL,
      idempotencyKey,
    });
    return { notified: result && result.success !== false ? 1 : 0 };
  } catch (err) {
    logger.warn('review_case_response notification failed', { err, caseId, toReviewerId });
    return { notified: 0, reason: 'failed' };
  }
}

module.exports = { TYPE, QUEUE_URL, notifyReviewCaseResponse };
