const express = require('express');
const router = express.Router();
const consultingAnalyticsController = require('../controllers/consultingAnalyticsController');
const { authenticate } = require('../middleware/auth');
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');

// All consulting analytics routes are admin-only.
// Business intelligence (consultant performance, revenue, conversion funnels,
// feedback trends, service tier analytics) must not leak to unauthenticated users.
// Group 10 Slice E (G10-39 residual, D-1430): the dead legs are deleted —
// /consultants, /consultants/:id/performance, /consultants/:id/revenue, and
// /service-tiers had zero UI callers.
router.use(authenticate, requireAdmin, requirePermission('manage_operations'));

router.get('/platform-stats', consultingAnalyticsController.getPlatformStats);
router.get('/consultants/top', consultingAnalyticsController.getTopConsultants);
router.get('/consultants/:consultantId/revenue', requirePermission('view_financials'), consultingAnalyticsController.getConsultantRevenue);
router.get('/conversion-funnel', consultingAnalyticsController.getConversionFunnel);
router.get('/feedback-trends', consultingAnalyticsController.getFeedbackTrends);

module.exports = router;
