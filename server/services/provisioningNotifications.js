'use strict';

// Group 19 second half, G19-A9 (D-1396): provisioning lifecycle
// notices. A handoff, an issuance report, an owner acknowledgment, a
// verification, and the final reviewer acknowledgment each tell the
// party waiting on the next step, so a case never stalls silently.
// Best-effort and never throws: every function contains its own
// failures, and the routes call them after the service call returns,
// so a notification failure can never fail or roll back the mutation.
// The literal `type:` keeps the notification catalog sync test able
// to see each send site. The idempotency key binds the send to one
// mutation (request + resulting version), so a retry dedupes instead
// of notifying twice. The localized copy lives in server/utils/i18n.js
// (T.provisioning_*, all five locales); the English title/body here
// are the fallback the send path uses when the localized template is
// missing. data.params carries the interpolation values.

const pool = require('../db');
const logger = require('../utils/logger');
const notificationService = require('./notificationService');
const { hasGlobalGrant } = require('../middleware/adminAuth');
const triage = require('./access/triage');

const QUEUE_URL = '/admin/access-requests';
// G19R2-A1: /settings/applications is retired (it only redirects);
// notices deep-link the live Access surface directly. No query params
// were carried before, so none are invented here.
const APPLICANT_URL = '/settings/access';

async function send({ userId, type, title, body, params, actionUrl, idempotencyKey }) {
  try {
    if (!userId) return { sent: false, reason: 'no_recipient' };
    await notificationService.sendNotification({
      userId,
      type,
      title,
      body,
      data: { params, caseId: params.caseId, caseLabel: params.caseLabel },
      action_url: actionUrl,
      idempotencyKey,
    });
    return { sent: true };
  } catch (error) {
    logger.warn('provisioning notification failed', { type, userId, error: error.message });
    return { sent: false, reason: 'error' };
  }
}

// The reviewers who can see this provisioning kind: the owning team
// as the system knows it. Mirrors listEligibleReviewers in
// signupProvisioningService, minus the transfer's assigned/applicant
// exclusions, and never throws (an empty list just notifies nobody).
async function listKindReviewers({ kind, excludeId = null, db = pool }) {
  try {
    const { rows: users } = await db.query(
      `SELECT id, role FROM users
        WHERE role IN ('admin', 'super_admin') AND is_active = TRUE AND deleted_at IS NULL
          AND (is_banned IS NULL OR is_banned = FALSE)`,
    );
    // visibleProvisioningKinds turns on exactly two facts: super_admin
    // sees every kind; an admin sees the reviewer kinds only with a
    // global review_access_requests grant. Resolve only that grant
    // (hasGlobalGrant mirrors loadReviewer's semantics) with bounded
    // concurrency: resolving every review permission for every admin
    // sequentially made the handoff route wait 33s against a
    // fixture-heavy database.
    const candidates = users.filter((u) => !(excludeId && String(u.id) === String(excludeId)));
    const visible = new Array(candidates.length).fill(false);
    let next = 0;
    async function worker() {
      while (next < candidates.length) {
        const index = next;
        next += 1;
        const u = candidates[index];
        if (u.role === 'super_admin') {
          visible[index] = triage.PROVISIONING_KINDS.includes(kind);
        } else if (triage.REVIEWER_PROVISIONING_KINDS.includes(kind)) {
          visible[index] = await hasGlobalGrant(u.id, 'review_access_requests');
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(20, candidates.length) }, worker));
    return candidates.filter((u, index) => visible[index]).map((u) => String(u.id));
  } catch (error) {
    logger.warn('provisioning kind reviewers lookup failed', { kind, error: error.message });
    return [];
  }
}

// The reviewer who owns the case for the owner-ready notice: the
// assigned reviewer, else the reviewer who handed it off, else the
// reviewer who decided it. The applicant never gets this one.
async function ownerReadyRecipient({ requestId, actorId = null, db = pool }) {
  try {
    const { rows: [row] } = await db.query(
      `SELECT assigned_reviewer_id, handoff_by, decided_by FROM signup_provisioning_requests WHERE id = $1`,
      [requestId],
    );
    if (!row) return null;
    const recipient = row.assigned_reviewer_id || row.handoff_by || row.decided_by;
    if (!recipient || (actorId && String(recipient) === String(actorId))) return null;
    return String(recipient);
  } catch (error) {
    logger.warn('provisioning owner-ready recipient lookup failed', { requestId, error: error.message });
    return null;
  }
}

// G17-A2: the decide notice D-1396 explicitly deferred to the Group 17
// decide surface. The applicant is told the outcome after the decision
// commits; a decline carries the reviewer's reason (required by D-1050)
// and the next step, an approval says the case moves to its owning team
// next. Key binds request + resulting version, so a retried decide
// (G17-A5 replay) never notifies twice.
async function notifyProvisioningDecided({ requestId, applicantId, kind, decision, note = null, version }) {
  const approved = decision === 'approved';
  const params = { caseId: String(requestId), caseLabel: kind, reason: note || '' };
  // Literal type: at each send site, per the catalog sync test.
  const result = approved
    ? await send({
      userId: applicantId,
      type: 'provisioning_approved',
      title: 'Your provisioning request was approved',
      body: `Your ${kind} provisioning request was approved. It will be handed off to the owning team next, and you will be told when your credential is issued.`,
      params,
      actionUrl: APPLICANT_URL,
      idempotencyKey: `provisioning-decided:${requestId}:v${version}`,
    })
    : await send({
      userId: applicantId,
      type: 'provisioning_declined',
      title: 'Your provisioning request was declined',
      body: `Your ${kind} provisioning request was declined. Reason: ${note || ''} You can review the decision on your access page and contact support if you believe it was made in error.`,
      params,
      actionUrl: APPLICANT_URL,
      idempotencyKey: `provisioning-decided:${requestId}:v${version}`,
    });
  return { notified: result.sent ? 1 : 0 };
}

async function notifyProvisioningHandedOff({ requestId, applicantId, kind, team, actorId, version }) {
  const params = { caseId: String(requestId), caseLabel: kind, team: team || '' };
  const results = [];
  results.push(await send({
    userId: applicantId,
    type: 'provisioning_handed_off',
    title: 'Your provisioning request was handed off',
    body: `Your ${kind} provisioning request was handed off to the ${team || 'owning'} team.`,
    params,
    actionUrl: APPLICANT_URL,
    idempotencyKey: `provisioning-handed-off:${requestId}:v${version}`,
  }));
  const reviewers = await listKindReviewers({ kind, excludeId: actorId });
  for (const reviewerId of reviewers) {
    results.push(await send({
      userId: reviewerId,
      type: 'provisioning_team_handoff',
      title: 'Provisioning case handed off',
      body: `A ${kind} provisioning request was handed off to the ${team || 'owning'} team.`,
      params,
      actionUrl: QUEUE_URL,
      idempotencyKey: `provisioning-team-handoff:${requestId}:${reviewerId}:v${version}`,
    }));
  }
  return { notified: results.filter((r) => r.sent).length };
}

async function notifyProvisioningIssued({ requestId, applicantId, kind, version }) {
  const params = { caseId: String(requestId), caseLabel: kind };
  const result = await send({
    userId: applicantId,
    type: 'provisioning_issued',
    title: 'Your credential was issued',
    body: `Your ${kind} credential was issued. Please acknowledge receipt and confirm it works.`,
    params,
    actionUrl: APPLICANT_URL,
    idempotencyKey: `provisioning-issued:${requestId}:v${version}`,
  });
  return { notified: result.sent ? 1 : 0 };
}

async function notifyProvisioningIssuanceFailed({ requestId, applicantId, kind, version }) {
  const params = { caseId: String(requestId), caseLabel: kind };
  const result = await send({
    userId: applicantId,
    type: 'provisioning_issuance_failed',
    title: 'Your credential could not be issued',
    body: `Issuance of your ${kind} credential failed. The owning team will follow up.`,
    params,
    actionUrl: APPLICANT_URL,
    idempotencyKey: `provisioning-issuance-failed:${requestId}:v${version}`,
  });
  return { notified: result.sent ? 1 : 0 };
}

async function notifyProvisioningOwnerReady({ requestId, kind, actorId, version }) {
  const recipient = await ownerReadyRecipient({ requestId, actorId });
  if (!recipient) return { notified: 0, reason: 'no_recipient' };
  const params = { caseId: String(requestId), caseLabel: kind };
  const result = await send({
    userId: recipient,
    type: 'provisioning_owner_ready',
    title: 'Provisioning case ready for final acknowledgment',
    body: `The applicant acknowledged receipt and activation was verified for the ${kind} provisioning request. It is ready for final acknowledgment.`,
    params,
    actionUrl: QUEUE_URL,
    idempotencyKey: `provisioning-owner-ready:${requestId}:v${version}`,
  });
  return { notified: result.sent ? 1 : 0 };
}

async function notifyProvisioningComplete({ requestId, applicantId, kind, version }) {
  const params = { caseId: String(requestId), caseLabel: kind };
  const result = await send({
    userId: applicantId,
    type: 'provisioning_complete',
    title: 'Your provisioning is complete',
    body: `Your ${kind} provisioning request is complete.`,
    params,
    actionUrl: APPLICANT_URL,
    idempotencyKey: `provisioning-complete:${requestId}:v${version}`,
  });
  return { notified: result.sent ? 1 : 0 };
}

module.exports = {
  QUEUE_URL,
  APPLICANT_URL,
  listKindReviewers,
  notifyProvisioningDecided,
  notifyProvisioningHandedOff,
  notifyProvisioningIssued,
  notifyProvisioningIssuanceFailed,
  notifyProvisioningOwnerReady,
  notifyProvisioningComplete,
};
