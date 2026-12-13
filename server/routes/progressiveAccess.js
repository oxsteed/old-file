'use strict';

/**
 * Progressive account access routes.
 *   app.use('/api/me', meRouter)                       applicant
 *   app.use('/api/admin/access-requests', adminRouter) reviewers
 */

const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const { authenticate } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const ctrl = require('../controllers/progressiveAccessController');

// D-1040 (Group 17 slice 3, 862): one supporting file per call, held in
// memory only until the service stores it. Multer limit errors map to
// 400 here so a too-large file never reaches the generic 500 handler.
const uploadAttachment = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const multerErrorHandler = (err, req, res, next) => {
  if (err && (err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_UNEXPECTED_FILE')) {
    return res.status(400).json({ error: 'The file is too large or not a single file.', code: 'validation_failed' });
  }
  return next(err);
};

// Per-user write budget for application mutations.
const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: (req) => `access-write:${req.user ? req.user.id : req.ip}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.', code: 'rate_limited' },
  validate: false,
});

const meRouter = express.Router();
meRouter.get('/access', authenticate, ctrl.requireProjectionFlag, ctrl.getAccess);
meRouter.get('/access-grants', authenticate, ctrl.requireProjectionFlag, ctrl.listMyGrants);
meRouter.get('/access-history', authenticate, ctrl.requireProjectionFlag, ctrl.listAccessHistory);
meRouter.get('/access-policies', authenticate, ctrl.requireRequestsFlag, ctrl.listPolicies);
meRouter.get('/access-policies/:capability', authenticate, ctrl.requireRequestsFlag, ctrl.getPolicy);
meRouter.get('/access-requests', authenticate, ctrl.requireRequestsFlag, ctrl.listMine);
meRouter.post('/access-requests', authenticate, ctrl.requireRequestsFlag, rejectImpersonated, writeLimiter, ctrl.create);
meRouter.get('/access-requests/:id', authenticate, ctrl.requireRequestsFlag, ctrl.getMine);
// D-1053 (Group 17 slice 5, 875): the applicant's decision receipt for
// a decided request. Owner-only; no terminal decision yet is a 404.
meRouter.get('/access-requests/:id/receipt', authenticate, ctrl.requireRequestsFlag, ctrl.getReceipt);
meRouter.patch('/access-requests/:id', authenticate, ctrl.requireRequestsFlag, rejectImpersonated, writeLimiter, ctrl.transition('update'));
meRouter.post('/access-requests/:id/attachments', authenticate, ctrl.requireRequestsFlag, rejectImpersonated, writeLimiter, uploadAttachment.single('file'), multerErrorHandler, ctrl.addAttachment);
meRouter.get('/access-requests/:id/attachments', authenticate, ctrl.requireRequestsFlag, ctrl.listMyAttachments);
meRouter.delete('/access-requests/:id/attachments/:attachmentId', authenticate, ctrl.requireRequestsFlag, rejectImpersonated, writeLimiter, ctrl.deleteMyAttachment);
meRouter.post('/access-requests/:id/submit', authenticate, ctrl.requireRequestsFlag, rejectImpersonated, writeLimiter, ctrl.transition('submit'));
meRouter.post('/access-requests/:id/resubmit', authenticate, ctrl.requireRequestsFlag, rejectImpersonated, writeLimiter, ctrl.transition('resubmit'));
meRouter.post('/access-requests/:id/withdraw', authenticate, ctrl.requireRequestsFlag, rejectImpersonated, writeLimiter, ctrl.transition('withdraw'));

// Needs-attention aggregate (D-2093): the account-level counts behind
// the navbar persona-button takeover (orders/requests, payment,
// confirmation). Own-user only, completable states only, read-only.
// Each class fails closed to zero inside the service, so this route
// only 500s when the aggregate itself cannot be built at all; the
// client hides the takeover on any error.
const needsAttention = require('../services/needsAttention');
meRouter.get('/needs-attention', authenticate, async (req, res) => {
  try {
    const payload = await needsAttention.getNeedsAttention(req.user.id);
    res.set('Cache-Control', 'private, no-store');
    return res.json(payload);
  } catch (err) {
    return res.status(500).json({ error: 'Could not load needs-attention counts.', code: 'needs_attention_unavailable' });
  }
});

// Unified My applications inbox: sector applications, team invitations,
// signup resumes, partner provisioning, credit and franchise, with one
// canonical status vocabulary. Read-only; writes stay on existing routes.
const myApplications = require('../services/access/myApplications');
meRouter.get('/applications', authenticate, async (req, res) => {
  try {
    const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
    const payload = await myApplications.listMyApplications(req.user, { filter });
    res.set('Cache-Control', 'private, no-store');
    return res.json(payload);
  } catch (err) {
    return res.status(500).json({ error: 'Could not load applications.', code: 'applications_unavailable' });
  }
});

const adminRouter = express.Router();
adminRouter.use(requireAdmin, ctrl.requireRequestsFlag);
adminRouter.get('/', ctrl.reviewList);
// D-1074..D-1078 (Group 17 slice 10, Track operations): literal report
// paths live above /:id so they are never read as a request id.
adminRouter.get('/reports/queue-age', ctrl.reviewQueueAge);
adminRouter.get('/reports/decision-volume', ctrl.reviewDecisionVolume);
adminRouter.get('/reports/pending-information', ctrl.reviewPendingInformation);
adminRouter.get('/reports/provisioning-delay', ctrl.reviewProvisioningDelay);
adminRouter.post('/reports/quality-samples', rejectImpersonated, ctrl.reviewCreateQualitySample);
adminRouter.get('/reports/quality-samples', ctrl.reviewListQualitySamples);
adminRouter.post('/reports/quality-samples/:sampleId/review', rejectImpersonated, ctrl.reviewQualitySample);
// D-1069..D-1073 (Group 17 slice 9, Manage policy): literal policy paths
// live above /:id so they are never read as a request id.
adminRouter.get('/policy', ctrl.reviewPolicyList);
adminRouter.post('/policy/preview', rejectImpersonated, ctrl.reviewPolicyPreview);
adminRouter.get('/policy/eligibility', ctrl.reviewPolicyEligibility);
adminRouter.post('/policy/versions', rejectImpersonated, ctrl.reviewPolicyRecordVersion);
adminRouter.post('/policy/rollback-plans', rejectImpersonated, ctrl.reviewPolicySaveRollbackPlan);
adminRouter.get('/policy/:capability/versions', ctrl.reviewPolicyVersions);
adminRouter.get('/policy/:capability/applicant-copy', ctrl.reviewPolicyApplicantCopy);
adminRouter.get('/policy/:capability/rollback-plan', ctrl.reviewPolicyRollbackPlan);
adminRouter.get('/policy/:capability/rollback-plans', ctrl.reviewPolicyRollbackPlans);
adminRouter.get('/users/:userId/grants', ctrl.userGrants);
// D-1064..D-1068 (Group 17 slice 8, Review changes): the grant-change
// queue lives above /:id so the literal path is never read as a request
// id; the grant reads live under /grants/:grantId.
adminRouter.get('/grant-changes', ctrl.reviewGrantChanges);
adminRouter.post('/grant-changes/:changeId/followup', rejectImpersonated, ctrl.reviewCompleteFollowup);
adminRouter.get('/grants/:grantId/changes', ctrl.reviewGrantChangeDetail);
adminRouter.get('/grants/:grantId/revocation-preview', ctrl.reviewRevocationPreview);
adminRouter.get('/grants/:grantId/related-access', ctrl.reviewRelatedAccess);
// D-1044 (Group 17 slice 4, 866): templates live above /:id so the
// literal path is never read as a request id.
adminRouter.get('/question-templates', ctrl.reviewQuestionTemplates);
adminRouter.get('/:id/reviewers', ctrl.reviewReviewers);
adminRouter.post('/grants/:grantId', rejectImpersonated, ctrl.grantChange);
// D-1054/D-1055/D-1057/D-1058 (Group 17 slice 6): correct the public
// reason, save the private note, preview the disclosure, and read the
// retention summary. The preview and retention reads sit above /:id so
// the literal paths are never read as request ids.
adminRouter.get('/:id/disclosure-preview', ctrl.reviewDisclosurePreview);
adminRouter.get('/:id/retention', ctrl.reviewRetention);
adminRouter.post('/:id/public-reason', rejectImpersonated, ctrl.reviewEditPublicReason);
adminRouter.put('/:id/private-note', rejectImpersonated, ctrl.reviewSavePrivateNote);
adminRouter.post('/:id/attachments/:attachmentId/restrict', rejectImpersonated, ctrl.reviewSetAttachmentRestricted);
adminRouter.get('/:id', ctrl.reviewGet);
adminRouter.post('/:id/decision', rejectImpersonated, ctrl.reviewDecide);
adminRouter.post('/:id/transfer', rejectImpersonated, ctrl.reviewTransfer);
// D-1047 (Group 17 slice 4, 869): remind the applicant the case waits
// on information.
adminRouter.post('/:id/remind', rejectImpersonated, ctrl.reviewRemind);
// D-1043 (Group 17 slice 3, 865): link this case to one of its duplicates.
adminRouter.post('/:id/link-duplicate', rejectImpersonated, ctrl.reviewLinkDuplicate);
adminRouter.post('/:id/unlink-duplicate', rejectImpersonated, ctrl.reviewUnlinkDuplicate);
// D-1040 (Group 17 slice 3, 862): download one supporting file.
adminRouter.get('/:id/attachments/:attachmentId/download', ctrl.reviewAttachmentDownload);

module.exports = { meRouter, adminRouter };
