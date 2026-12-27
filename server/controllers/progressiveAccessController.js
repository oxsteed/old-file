'use strict';

/**
 * HTTP layer for progressive account access. Thin: validation, flags and
 * error mapping; all authority lives in services/access/*.
 */

const logger = require('../utils/logger');
const access = require('../services/access/accessService');
const review = require('../services/access/reviewService');
const requestAttachments = require('../services/access/requestAttachments');
const registry = require('../services/access/policyRegistry');
const grantChanges = require('../services/access/grantChanges');
const operationsReports = require('../services/access/operationsReports');
const policyManagement = require('../services/access/policyManagement');
const flags = require('../services/access/flags');
const { notifyInvestorAudienceGranted, notifyInvestorAudienceChanged, notifyInvestorAudienceRemoved, notifyInvestorAudienceSuspended } = require('../services/invest/investNotifications');
const { notifyReviewCaseAssigned } = require('../services/reviewCaseAssignmentNotifications');
const { notifyReviewCaseResponse } = require('../services/reviewCaseResponseNotifications');

function send(res, result) {
  if (result.replay) res.set('Idempotent-Replay', 'true');
  return res.status(result.status).json(result.body);
}

function fail(res, e, ctx) {
  const status = e && (e.statusCode || e.status);
  if (status && status < 500 && e.code) {
    const body = { error: e.message, code: e.code };
    if (e.fields && Object.keys(e.fields).length) body.fields = e.fields;
    if (e.requestId) body.requestId = e.requestId;
    if (e.current) body.current = e.current;
    return res.status(status).json(body);
  }
  logger.error('progressive access request failed', { ctx, error: e && e.message, code: e && e.code });
  return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'internal_error' });
}

const idemKey = (req) => req.get('Idempotency-Key') || null;
const wrap = (ctx, fn) => async (req, res) => {
  try { return await fn(req, res); } catch (e) { return fail(res, e, ctx); }
};

function requireRequestsFlag(req, res, next) {
  if (flags.requestsEnabled(req.user && req.user.id)) return next();
  return res.status(503).json({ error: 'Applications are not available yet.', code: 'feature_disabled' });
}

function requireProjectionFlag(req, res, next) {
  if (flags.projectionEnabled(req.user && req.user.id)) return next();
  return res.status(503).json({ error: 'Not available yet.', code: 'feature_disabled' });
}

// ── applicant ──────────────────────────────────────────────────────────────
const getAccess = wrap('me.access', async (req, res) => {
  const projection = await access.getProjection(req.user.id);
  const signupIntent = require('../services/access/signupIntent');
  const resume = await signupIntent.pendingIntent(req.user.id);
  const resumes = await signupIntent.pendingIntents(req.user.id);
  res.set('Cache-Control', 'private, no-store');
  return res.json({ accountId: String(req.user.id), access: { ...projection, signupResume: resume, signupResumes: resumes }, flags: flags.clientFlags(req.user.id) });
});

const getPolicy = wrap('me.policy', async (req, res) => {
  const p = registry.publicPolicy(req.params.capability);
  if (!p || !p.applicantMayRequest) return res.status(404).json({ error: 'Not found.', code: 'unknown_capability' });
  return res.json({ policy: p });
});

const listPolicies = wrap('me.policies', async (req, res) => {
  const policies = registry.listCapabilities().filter((c) => c.applicantMayRequest).map((c) => registry.publicPolicy(c.key));
  return res.json({ policies });
});

const listMine = wrap('me.requests.list', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await access.listMine(req.user.id, { limit: req.query.limit, before: req.query.before }));
});

const getMine = wrap('me.requests.get', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await access.getMine(req.user.id, req.params.id));
});

// D-1053 (Group 17 slice 5, 875): the applicant's decision receipt for
// a decided request. Owner-only; no terminal decision yet is a 404.
const getReceipt = wrap('me.requests.receipt', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await access.getReceipt(req.user.id, req.params.id));
});

// G-33: the applicant's own grants with their status and reason, so a
// revocation is explained in-app instead of silently vanishing.
const listMyGrants = wrap('me.grants.list', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json({ grants: await access.listOwnGrants(req.user.id) });
});

// G1-B11: one chronological history merging request decisions and grant
// changes, so the applicant sees what happened to their access and when
// without opening each request.
const listAccessHistory = wrap('me.access.history', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await access.listAccessHistory(req.user.id));
});

const create = wrap('me.requests.create', async (req, res) => {
  const b = req.body || {};
  return send(res, await access.createRequest(req.user.id, {
    capability: b.capability, subject: b.subject, answers: b.answers, submit: b.submit === true, source: b.source, returnTo: b.returnTo,
  }, { idemKey: idemKey(req) }));
});

const transition = (action) => wrap(`me.requests.${action}`, async (req, res) => {
  const b = req.body || {};
  const result = await access.applicantTransition(req.user.id, req.params.id, action, {
    expectedVersion: b.expectedVersion, answers: b.answers, idemKey: idemKey(req),
  });
  // D-1048 (Group 17 slice 4, 870): a resubmission returns the case to
  // the reviewer who asked, so that reviewer is told once, after the
  // resubmission commits. The key binds the request and its new
  // version, so an idempotent replay dedupes the notice instead of
  // double-notifying. No owner means nobody to tell.
  const sub = result.body && result.body.resubmission;
  if (action === 'resubmit' && result.status === 200 && sub && sub.ownerId) {
    await notifyReviewCaseResponse({
      caseId: String(req.params.id), caseLabel: result.body.request.capability,
      toReviewerId: sub.ownerId, actorId: req.user.id,
      idempotencyKey: `review-case-response:${req.params.id}:${sub.version}`,
    });
  }
  return send(res, result);
});

// D-1040 (Group 17 slice 3, 862): applicant-side attachment endpoints.
// Thin like the rest of this controller; the service owns authority and
// validation, including the draft/needs-information state check.
const addAttachment = wrap('me.requests.attachments.add', async (req, res) => {
  const file = req.file ? {
    originalname: req.file.originalname, buffer: req.file.buffer,
    size: req.file.size, mimetype: req.file.mimetype,
  } : null;
  return send(res, await requestAttachments.addAttachment(req.user.id, req.params.id, file));
});

const listMyAttachments = wrap('me.requests.attachments.list', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json({ attachments: await requestAttachments.listForApplicant(req.user.id, req.params.id) });
});

const deleteMyAttachment = wrap('me.requests.attachments.delete', async (req, res) => {
  return send(res, await requestAttachments.deleteForApplicant(req.user.id, req.params.id, req.params.attachmentId));
});

// ── reviewer ───────────────────────────────────────────────────────────────
const reviewList = wrap('admin.access.list', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await review.listQueue(req.user, { status: req.query.status || 'submitted', capability: req.query.capability || null, program: req.query.program || null, assigned: req.query.assigned || null, priority: req.query.priority || null, sort: req.query.sort || null, limit: req.query.limit, after: req.query.after }));
});

const reviewReviewers = wrap('admin.access.reviewers', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await review.listEligibleReviewers(req.user, req.params.id));
});

// D-1035/D-1037 (Group 17 slice 2, 857/859): transfer a claimed case to
// another eligible reviewer, then tell the new owner. The notice fires
// after the transfer commits, never inside the transfer transaction, so
// a notice failure can never roll back the transfer and a notice can
// never fire for a transfer that did not commit. The idempotency key
// binds the transfer decision, so an idempotent replay dedupes the
// notice instead of double-notifying.
const reviewTransfer = wrap('admin.access.transfer', async (req, res) => {
  const b = req.body || {};
  const result = await review.transferCase(req.user, req.params.id, {
    toReviewerId: b.toReviewerId, expectedVersion: b.expectedVersion, note: b.note ?? null,
  }, { idemKey: idemKey(req) });
  if (result.status === 200 && result.body && result.body.request && result.body.decisionId) {
    await notifyReviewCaseAssigned({
      kind: 'access', caseId: String(req.params.id), caseLabel: result.body.request.capability,
      toReviewerId: result.body.request.assignedReviewerId, actorId: req.user.id,
      idempotencyKey: `review-case-transfer:${result.body.decisionId}`,
    });
  }
  return send(res, result);
});

// D-1044 (Group 17 slice 4, 866): the question templates for a capability.
const reviewQuestionTemplates = wrap('admin.access.question-templates', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await review.listQuestionTemplates(req.user, req.query.capability || null));
});

// D-1047 (Group 17 slice 4, 869): send the applicant a reminder that
// the case waits on information.
const reviewRemind = wrap('admin.access.remind', async (req, res) => {
  const b = req.body || {};
  return send(res, await review.remind(req.user, req.params.id, {
    expectedVersion: b.expectedVersion,
  }, { idemKey: idemKey(req) }));
});

// D-1054 (Group 17 slice 6, 876): correct the public reason on a decided
// application. The applicant is re-notified server-side with the corrected
// reason, so the correction is never silent.
const reviewEditPublicReason = wrap('admin.access.edit-public-reason', async (req, res) => {
  const b = req.body || {};
  return send(res, await review.editPublicReason(req.user, req.params.id, {
    reasonCode: b.reasonCode || null, expectedVersion: b.expectedVersion,
  }, { idemKey: idemKey(req) }));
});

// D-1055 (Group 17 slice 6, 877): save the reviewer-only private note.
// A blank note clears it. No idempotency key: the PUT is idempotent by
// nature and bumps no version.
const reviewSavePrivateNote = wrap('admin.access.save-private-note', async (req, res) => {
  const b = req.body || {};
  return send(res, await review.savePrivateNote(req.user, req.params.id, { note: b.note ?? null, expectedVersion: b.expectedVersion }));
});

// D-1056 (Group 17 slice 6, 878): restrict or unrestrict one supporting
// file. The download gate is server-side; the response carries the
// metadata with the new flag.
const reviewSetAttachmentRestricted = wrap('admin.access.attachment.restrict', async (req, res) => {
  const b = req.body || {};
  return send(res, await review.setAttachmentRestricted(req.user, req.params.id, req.params.attachmentId, {
    restricted: b.restricted,
  }, { idemKey: idemKey(req) }));
});

// D-1057/D-1058 (Group 17 slice 6, 879/880): what the applicant will see,
// and what is kept for how long. Both read-only.
const reviewDisclosurePreview = wrap('admin.access.disclosure-preview', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await review.getDisclosurePreview(req.user, req.params.id));
});

const reviewRetention = wrap('admin.access.retention', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await review.getRetention(req.user, req.params.id));
});

const reviewGet = wrap('admin.access.get', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await review.getForReview(req.user, req.params.id));
});

// D-1043 (Group 17 slice 3, 865): link / unlink a duplicate case.
const reviewLinkDuplicate = wrap('admin.access.link-duplicate', async (req, res) => {
  const b = req.body || {};
  return send(res, await review.linkDuplicate(req.user, req.params.id, {
    duplicateOfId: b.duplicateOfId, expectedVersion: b.expectedVersion, note: b.note ?? null,
  }, { idemKey: idemKey(req) }));
});

const reviewUnlinkDuplicate = wrap('admin.access.unlink-duplicate', async (req, res) => {
  const b = req.body || {};
  return send(res, await review.unlinkDuplicate(req.user, req.params.id, {
    expectedVersion: b.expectedVersion,
  }, { idemKey: idemKey(req) }));
});

// D-1040 (Group 17 slice 3, 862): mint a signed download URL for one
// supporting file. The URL is short-lived and single-file; the storage
// key never reaches the client.
const reviewAttachmentDownload = wrap('admin.access.attachment.download', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const result=await review.attachmentDownload(req.user, req.params.id, req.params.attachmentId, {content:req.query?.content==='1'});
  if(!result.stream)return res.json(result);
  const {stream,fileName,mimeType,sizeBytes}=result;
  res.set({'Content-Type':mimeType,'Content-Length':String(sizeBytes),
    'Content-Disposition':`attachment; filename="${String(fileName).replace(/[^A-Za-z0-9._-]/g,'_')}"`,
    'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"});
  if(req.aborted||res.destroyed){stream.destroy();return;}
  try {await require('node:stream/promises').pipeline(stream,res);} catch {res.destroy();} finally {stream.destroy();}
});

const reviewDecide = wrap('admin.access.decide', async (req, res) => {
  const b = req.body || {};
  const result = await review.decide(req.user, req.params.id, {
    action: b.decision, expectedVersion: b.expectedVersion, reasonCode: b.reasonCode || null,
    note: b.note ?? null, informationRequest: b.informationRequest ?? null, evidenceRevision: b.evidenceRevision ?? null,
    retainedScope: b.retainedScope ?? null,
    // D-1044/D-1046 (Group 17 slice 4, 866/868): template key and due
    // date ride the information request; other decisions ignore them.
    templateKey: b.templateKey ?? null, dueDate: b.dueDate ?? null,
  }, { idemKey: idemKey(req) });
  // D-772 (729): the audience notice fires after decide() commits, never
  // inside the decision transaction, so a notice failure can never roll
  // back the decision and a notice can never fire for a decision that did
  // not commit. The idempotency key is stable per decision, so an
  // idempotent replay of the decision dedupes the notice.
  const change = result.body && result.body.audienceChange;
  if (change && change.kind === 'granted') {
    await notifyInvestorAudienceGranted({ userId: change.userId, datasets: change.datasets, entityCount: (change.entityIds || []).length, idempotencyKey: `invest-audience:${change.decisionId}:granted` });
  } else if (change && change.kind === 'changed') {
    await notifyInvestorAudienceChanged({ userId: change.userId, changeAction: 'approve', datasets: change.datasets, entityCount: (change.entityIds || []).length, idempotencyKey: `invest-audience:${change.decisionId}:changed` });
  }
  return send(res, result);
});

const grantChange = wrap('admin.access.grant', async (req, res) => {
  const b = req.body || {};
  const result = await review.changeGrant(req.user, req.params.grantId, {
    action: b.action, expectedVersion: b.expectedVersion, reasonCode: b.reasonCode,
  }, { idemKey: idemKey(req) });
  // D-772 (729): a suspend / reinstate of an investor.reporting grant
  // changes the holder's audience, so the holder is told — after
  // changeGrant() commits. The grant version is stable per transition,
  // so an idempotent replay dedupes the notice.
  // D-780 (737): a revoke is a removal, not a change — it sends the
  // removal notice, which points at Settings to re-apply instead of at
  // the dashboard the removed holder can no longer open.
  // G14-B2 (D-849): a suspend is its own type for the same reason — the
  // suspended holder fails the gate, so the notice names the suspension
  // and points at Settings. A reinstate still sends the changed notice
  // at the dashboard: the holder can open it again.
  const grant = result.body && result.body.grant;
  if (result.status === 200 && grant && grant.capability === 'investor.reporting' && ['suspend', 'reinstate', 'revoke'].includes(b.action)) {
    if (b.action === 'revoke') {
      await notifyInvestorAudienceRemoved({ userId: grant.user_id, reasonCode: b.reasonCode || null, idempotencyKey: `invest-audience-grant:${grant.id}:${grant.version}:removed` });
    } else if (b.action === 'suspend') {
      await notifyInvestorAudienceSuspended({ userId: grant.user_id, reasonCode: b.reasonCode || null, idempotencyKey: `invest-audience-grant:${grant.id}:${grant.version}:suspended` });
    } else {
      await notifyInvestorAudienceChanged({ userId: grant.user_id, changeAction: b.action, reasonCode: b.reasonCode || null, idempotencyKey: `invest-audience-grant:${grant.id}:${grant.version}` });
    }
  }
  return send(res, result);
});

const userGrants = wrap('admin.access.userGrants', async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(String(req.params.userId))) return res.status(404).json({ error: 'Not found.', code: 'not_found' });
  return res.json({ grants: await review.listUserGrants(req.user, req.params.userId) });
});

// D-1064..D-1068 (Group 17 slice 8, Review changes): the grant-change
// queue and its review reads. Thin like the rest of this file; authority
// lives in services/access/grantChanges.js.
const reviewGrantChanges = wrap('admin.access.grantChanges', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await grantChanges.listChangeQueue(req.user, {
    kind: req.query.kind || 'suspended', limit: req.query.limit, after: req.query.after,
  }));
});

const reviewGrantChangeDetail = wrap('admin.access.grantChangeDetail', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await grantChanges.listGrantChanges(req.user, req.params.grantId));
});

const reviewRevocationPreview = wrap('admin.access.revocationPreview', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await grantChanges.getRevocationPreview(req.user, req.params.grantId));
});

const reviewRelatedAccess = wrap('admin.access.relatedAccess', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await grantChanges.getRelatedAccess(req.user, req.params.grantId));
});

const reviewCompleteFollowup = wrap('admin.access.completeFollowup', async (req, res) => {
  const b = req.body || {};
  return send(res, await grantChanges.completeFollowup(req.user, req.params.changeId, { note: b.note }));
});

// D-1069..D-1073 (Group 17 slice 9, Manage policy): the policy reads and
// records live under /policy, above /:id so the literal path is never read
// as a request id. All of them are reviewer-scoped in policyManagement.js.
const reviewPolicyList = wrap('admin.access.policy.list', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await policyManagement.listPolicies(req.user));
});

const reviewPolicyPreview = wrap('admin.access.policy.preview', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await policyManagement.previewChange(req.user, req.body || {}));
});

const reviewPolicyEligibility = wrap('admin.access.policy.eligibility', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await policyManagement.auditEligibility(req.user));
});

const reviewPolicyRecordVersion = wrap('admin.access.policy.recordVersion', async (req, res) => {
  const b = req.body || {};
  return res.json(await policyManagement.recordVersion(req.user, { capability: b.capability, note: b.note ?? null }));
});

const reviewPolicyVersions = wrap('admin.access.policy.versions', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await policyManagement.listVersions(req.user, req.params.capability));
});

const reviewPolicyApplicantCopy = wrap('admin.access.policy.applicantCopy', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await policyManagement.getApplicantCopy(req.user, req.params.capability));
});

const reviewPolicyRollbackPlan = wrap('admin.access.policy.rollbackPlan', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await policyManagement.computeRollbackPlan(req.user, req.params.capability, req.query.targetVersion));
});

const reviewPolicySaveRollbackPlan = wrap('admin.access.policy.saveRollbackPlan', async (req, res) => {
  const b = req.body || {};
  return res.json(await policyManagement.saveRollbackPlan(req.user, { capability: b.capability, targetVersion: b.targetVersion, note: b.note ?? null }));
});

const reviewPolicyRollbackPlans = wrap('admin.access.policy.rollbackPlans', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await policyManagement.listRollbackPlans(req.user, req.params.capability));
});

// D-1074..D-1078 (Group 17 slice 10, Track operations): the operations
// reports live under /reports, above /:id so the literal path is never
// read as a request id. All of them are reviewer-scoped in
// operationsReports.js; they change no request status and no grant state.
const reviewQueueAge = wrap('admin.access.reports.queueAge', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await operationsReports.queueAgeReport(req.user, { limit: req.query.limit }));
});

const reviewDecisionVolume = wrap('admin.access.reports.decisionVolume', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await operationsReports.decisionVolumeReport(req.user, { days: req.query.days }));
});

const reviewPendingInformation = wrap('admin.access.reports.pendingInformation', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await operationsReports.pendingInformationSummary(req.user, { limit: req.query.limit }));
});

const reviewProvisioningDelay = wrap('admin.access.reports.provisioningDelay', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await operationsReports.provisioningDelayReport(req.user, { limit: req.query.limit }));
});

const reviewCreateQualitySample = wrap('admin.access.reports.qualitySample.create', async (req, res) => {
  const b = req.body || {};
  return res.json(await operationsReports.createQualitySample(req.user, { periodDays: b.periodDays, perCapability: b.perCapability }));
});

const reviewListQualitySamples = wrap('admin.access.reports.qualitySample.list', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await operationsReports.listQualitySamples(req.user, { runId: req.query.runId, limit: req.query.limit }));
});

const reviewQualitySample = wrap('admin.access.reports.qualitySample.review', async (req, res) => {
  const b = req.body || {};
  return res.json(await operationsReports.reviewQualitySample(req.user, req.params.sampleId, { outcome: b.outcome, note: b.note ?? null }));
});

module.exports = {
  requireRequestsFlag, requireProjectionFlag,
  getAccess, getPolicy, listPolicies, listMine, getMine, getReceipt, create, transition,
  addAttachment, listMyAttachments, deleteMyAttachment,
  listMyGrants, listAccessHistory,
  reviewList, reviewGet, reviewDecide, reviewTransfer, reviewReviewers, reviewLinkDuplicate, reviewUnlinkDuplicate, reviewAttachmentDownload, reviewQuestionTemplates, reviewRemind, grantChange, userGrants,
  reviewGrantChanges, reviewGrantChangeDetail, reviewRevocationPreview, reviewRelatedAccess, reviewCompleteFollowup,
  reviewEditPublicReason, reviewSavePrivateNote, reviewSetAttachmentRestricted, reviewDisclosurePreview, reviewRetention,
  reviewPolicyList, reviewPolicyPreview, reviewPolicyEligibility, reviewPolicyRecordVersion, reviewPolicyVersions,
  reviewPolicyApplicantCopy, reviewPolicyRollbackPlan, reviewPolicySaveRollbackPlan, reviewPolicyRollbackPlans,
  reviewQueueAge, reviewDecisionVolume, reviewPendingInformation, reviewProvisioningDelay,
  reviewCreateQualitySample, reviewListQualitySamples, reviewQualitySample,
};
