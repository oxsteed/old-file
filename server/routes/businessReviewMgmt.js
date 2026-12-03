const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const requirePermission = require('../middleware/requirePermission');
const ctrl = require('../controllers/businessReviewManagementController');

router.get ('/:businessId/reviews-manage',                         requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('business.view'),     ctrl.listReviews);
router.post('/:businessId/reviews-manage/:reviewId/reply',         requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('support.manage'),     ctrl.replyToReview);
router.delete('/:businessId/reviews-manage/:reviewId/reply',       requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('support.manage'),     ctrl.deleteReply);
router.post('/:businessId/review-requests',                        requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('support.manage'),     ctrl.sendReviewRequest);
router.get ('/:businessId/review-requests',                        requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('business.view'),     ctrl.listReviewRequests);

module.exports = router;
