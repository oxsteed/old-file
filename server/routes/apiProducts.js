const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const apiProductsController = require('../controllers/apiProductsController');
const { strictLimiter } = require('../middleware/rateLimiter');
const { rejectImpersonated }=require('../middleware/rejectImpersonated');

// Creator routes
router.post('/', requireAuth, rejectImpersonated, apiProductsController.createApiProduct);
router.get('/creator/all', requireAuth, apiProductsController.getCreatorApiProducts);
router.post('/:productId/publish', requireAuth, rejectImpersonated, apiProductsController.publishApiProduct);

// Buyer-owned subscription evidence only, never raw provider identity.
router.get('/orders/:orderId/recurring', strictLimiter, requireAuth, rejectImpersonated, apiProductsController.listRecurringForOrder);

// Public route (no auth needed)
router.get('/:productId', apiProductsController.getApiProduct);

// API keys management
router.post('/:productId/keys/generate', requireAuth, rejectImpersonated, apiProductsController.generateApiKey);
router.get('/:productId/keys', requireAuth, apiProductsController.getApiKeys);
router.post('/:keyId/revoke', requireAuth, apiProductsController.revokeApiKey);

// Usage and analytics
router.get('/:productId/usage', requireAuth, apiProductsController.getApiProductUsage);

// Subscriptions
router.post('/:productId/recurring/reconcile', strictLimiter, requireAuth, rejectImpersonated, apiProductsController.reconcileRecurring);
router.post('/:productId/recurring/cancel', strictLimiter, requireAuth, rejectImpersonated, apiProductsController.cancelRecurring);
router.post('/:productId/subscribe', strictLimiter, requireAuth, rejectImpersonated, apiProductsController.subscribeToApiProduct);

module.exports = router;
