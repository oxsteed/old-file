'use strict';

// 745 (D-788) + G14-A2 (D-847): the notice leg for the audit workflow.
// Closing a request notifies the requester and every auditor holding an
// active grant; a grant notifies the auditor, a message notifies the
// other participants, a receipt notifies the requester — all through the
// shared sendNotification path (in-app row + email leg when the type is
// in the email allow-list), AFTER the write commits, so a notice can
// never fire for a change that did not land, and a notice failure can
// never roll back the change. Failures are warn-logged and recorded as
// deduped medium incidents (the N6 shape), never thrown.
//
// The body stays generic (the T entry); the request title rides in
// data, never interpolated into the body.

const { sendNotification } = require('./notificationService');
const logger = require('../utils/logger');

async function recordAuditReviewNoticeIncident({ userId, type, idempotencyKey, error }) {
  try {
    await require('./incidentStore').recordIncident({
      type: 'audit_review_notice_failed',
      severity: 'medium',
      message: `Audit review notice ${type} failed for user ${userId}`,
      dedupeKey: `audit-review-notify:${type}:${idempotencyKey}`,
      details: { userId: String(userId), type, error },
    });
  } catch (incidentError) {
    logger.warn('audit review notice incident failed', { userId: String(userId), type, error: incidentError.message });
  }
}

async function notifyAuditReviewCompleted({ userId, auditRequestId, title }) {
  return sendAuditNotice({
    userId, type: 'audit_review_completed', auditRequestId, title,
    idempotencyKey: `audit-review-completed:${auditRequestId}:${userId}`,
  });
}

// G14-A2 (D-847): the mid-flight notices share the completion shape —
// after-commit, warn-logged + deduped medium incident on failure, never
// thrown. The idempotency key names the event that fired the notice, so
// a re-grant, a second message, or a second receipt is a new notice,
// never a swallowed replay.
async function sendAuditNotice({ userId, type, idempotencyKey, auditRequestId, title }) {
  if (!userId) return null;
  try {
    const result = await sendNotification({
      userId: String(userId),
      type,
      data: { auditRequestId: String(auditRequestId), title: title || null, path: '/statements/audit-requests' },
      action_url: '/statements/audit-requests',
      idempotencyKey,
    });
    if (result && result.success !== true) {
      logger.warn('audit review notice failed', { userId: String(userId), type, error: result.error || 'send_failed' });
      await recordAuditReviewNoticeIncident({ userId, type, idempotencyKey, error: result.error || 'send_failed' });
    }
    return result;
  } catch (err) {
    logger.warn('audit review notice failed', { userId: String(userId), type, error: err.message });
    await recordAuditReviewNoticeIncident({ userId, type, idempotencyKey, error: err.message });
    return null;
  }
}

// The auditor learns a grant exists; without this they would only find
// out by opening the request.
async function notifyAuditShareGranted({ userId, auditRequestId, shareId, title }) {
  return sendAuditNotice({
    userId, type: 'audit_share_granted', auditRequestId, title,
    idempotencyKey: `audit-share-granted:${shareId}:${userId}`,
  });
}

// A new thread message reaches the other participants (requester and
// auditors holding an active grant), never the author.
async function notifyAuditMessageReceived({ userId, auditRequestId, messageId, title }) {
  return sendAuditNotice({
    userId, type: 'audit_message_received', auditRequestId, title,
    idempotencyKey: `audit-message:${messageId}:${userId}`,
  });
}

// The requester learns the auditor confirmed receipt of the package.
async function notifyAuditReceiptRecorded({ userId, auditRequestId, receiptId, title }) {
  return sendAuditNotice({
    userId, type: 'audit_receipt_recorded', auditRequestId, title,
    idempotencyKey: `audit-receipt:${receiptId}:${userId}`,
  });
}

module.exports = {
  notifyAuditReviewCompleted,
  notifyAuditShareGranted,
  notifyAuditMessageReceived,
  notifyAuditReceiptRecorded,
};
