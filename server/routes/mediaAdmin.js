'use strict';

const router = require('express').Router();
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const ctrl = require('../controllers/mediaAdminController');
const verificationCtrl = require('../controllers/mediaVerificationAdminController');
const workCtrl = require('../controllers/mediaCreatorWorkAdminController');

router.use(requireAdmin);

// Creator payments use the shared Credit dispute rail. Keep the Media queue
// scoped to creator references while preserving the existing staff grants.
router.get('/creator-work-reviews', requirePermission('manage_disputes'), workCtrl.listWorkReviews);
router.post('/creator-work-reviews/:reviewId/resolve', rejectImpersonated, requirePermission('issue_refunds'), workCtrl.resolveWorkReview);

router.get('/creator-disputes', requirePermission('manage_disputes'), ctrl.listCreatorDisputes);
router.post('/creator-disputes/:disputeId/review', rejectImpersonated, requirePermission('manage_disputes'), ctrl.reviewCreatorDispute);
router.post('/creator-disputes/:disputeId/resolve', rejectImpersonated, requirePermission('issue_refunds'), ctrl.resolveCreatorDispute);

router.get('/flags', requirePermission('moderate_content'), ctrl.listFlags);
router.get('/community-suggestions', requirePermission('moderate_content'), ctrl.listCommunitySuggestions);
router.post('/community-suggestions/:id/review', rejectImpersonated, requirePermission('moderate_content'), ctrl.reviewCommunitySuggestion);
router.get('/flags/:id/evidence', requirePermission('moderate_content'), ctrl.getFlagEvidence);
router.get('/posts/pending', requirePermission('moderate_content'), ctrl.listPendingPosts);
router.post('/flags/:id/review', rejectImpersonated, requirePermission('moderate_content'), ctrl.reviewFlag);
router.post('/posts/:id/restore', rejectImpersonated, requirePermission('moderate_content'), ctrl.restorePost);
router.post('/posts/:id/counter-notices', rejectImpersonated, requirePermission('moderate_content'), ctrl.recordCounterNotice);
router.get('/posts/:id/counter-notices', requirePermission('moderate_content'), ctrl.listCounterNotices);
router.post('/posts/:id/approve', rejectImpersonated, requirePermission('moderate_content'), ctrl.approvePost);
router.post('/takedowns/by-url', rejectImpersonated, requirePermission('moderate_content'), ctrl.takedownByPublicUrl);
router.get('/verification-requests', requirePermission('verify_users'), verificationCtrl.listVerificationRequests);
router.post('/verification-requests/:id/review', rejectImpersonated, requirePermission('verify_users'), verificationCtrl.reviewVerificationRequest);

module.exports = router;
