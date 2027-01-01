const router = require('express').Router();
const { requireSuperAdmin } = require('../middleware/adminAuth');
const ctrl = require('../controllers/pricingOverrideController');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { strictLimiter } = require('../middleware/rateLimiter');

// All pricing override routes require super-admin access
router.get('/', requireSuperAdmin, ctrl.getAllPricingOverrides);
router.get('/comparison', requireSuperAdmin, ctrl.getPricingComparison);
router.get('/:countryCode', requireSuperAdmin, ctrl.getPricingOverride);
router.get('/:countryCode/history', requireSuperAdmin, ctrl.getPricingHistory);
router.put('/:countryCode', requireSuperAdmin, rejectImpersonated, strictLimiter, ctrl.updatePricingOverride);
router.post('/batch', requireSuperAdmin, rejectImpersonated, strictLimiter, ctrl.batchUpdatePricing);
router.post('/sync-stripe', requireSuperAdmin, rejectImpersonated, strictLimiter, ctrl.syncPricesToStripe);

module.exports = router;
