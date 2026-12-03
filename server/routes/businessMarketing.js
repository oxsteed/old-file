const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const requirePermission = require('../middleware/requirePermission');
const ctrl = require('../controllers/businessMarketingController');
const promotionCtrl = require('../controllers/promotionAnalyticsController');
const { generalLimiter } = require('../middleware/rateLimiter');

router.get   ('/:businessId/broadcasts',              requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.view'), ctrl.listBroadcasts);
router.post  ('/:businessId/broadcasts',              requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.edit_profile'), ctrl.createBroadcast);
router.get   ('/:businessId/broadcasts/report',       requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.view'), ctrl.getBroadcastReport);
router.get   ('/:businessId/broadcasts/:id/stats',    requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.view'), ctrl.getBroadcastStats);
router.post  ('/:businessId/broadcasts/:id/send',     requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.edit_profile'), ctrl.sendBroadcast);
router.delete('/:businessId/broadcasts/:id',          requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.edit_profile'), ctrl.deleteBroadcast);

router.get   ('/:businessId/promo-codes',             requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('business.view'),     ctrl.listPromoCodes);
router.post  ('/:businessId/promo-codes',             requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.edit_profile'), ctrl.createPromoCode);
router.post  ('/:businessId/promo-codes/:codeId/toggle', requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.edit_profile'), ctrl.togglePromoCode);
router.delete('/:businessId/promo-codes/:codeId',     requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.edit_profile'), ctrl.deletePromoCode);

router.get   ('/:businessId/featured-placement-requests', requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.view'), ctrl.getFeaturedPlacementRequest);
router.post  ('/:businessId/featured-placement-requests', requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.edit_profile'), ctrl.requestFeaturedPlacement);
// Campaign funnel performance (analytics platform, Phase 2, Item 10). Read-only.
router.get   ('/:businessId/campaign-performance',        requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('analytics.view_summary'), ctrl.getCampaignPerformance);
// Growth Center link analytics (share actions and tracked-link visits).
router.post  ('/:businessId/promotion-events/share',      requireAuth, generalLimiter, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.edit_profile'), promotionCtrl.recordBusinessShare);
router.get   ('/:businessId/promotion-performance',       requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('analytics.view_summary'), promotionCtrl.getBusinessPerformance);

module.exports = router;
