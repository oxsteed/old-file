const express = require('express');
const router = express.Router();
const { authenticate, optionalAuth } = require('../middleware/auth');
const { generalLimiter } = require('../middleware/rateLimiter');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const sharedCartsController = require('../controllers/sharedCartsController');

router.use(generalLimiter);

// Share a cart (auth required - helper only)
router.post('/', authenticate, sharedCartsController.shareCart);

// List carts shared directly with the logged-in customer
router.get('/my', authenticate, sharedCartsController.listMySharedCarts);
router.get('/material-orders/:jobId', authenticate, rejectImpersonated, sharedCartsController.jobMaterialsCheckout);
router.get('/by-id/:sharedCartId/checkout', authenticate, rejectImpersonated, sharedCartsController.materialCheckoutStatus);
router.post('/by-id/:sharedCartId/checkout', authenticate, rejectImpersonated, sharedCartsController.prepareMaterialCheckout);

// Authenticated by-id access (D-2821): conversation cards and the
// customer list carry only the share id, never a usable token.
router.get('/by-id/:sharedCartId', authenticate, sharedCartsController.viewSharedCart);
router.put('/by-id/:sharedCartId/items/:itemId', authenticate, sharedCartsController.modifySharedCart);
router.post('/by-id/:sharedCartId/items', authenticate, sharedCartsController.addItemToSharedCart);
router.delete('/by-id/:sharedCartId/items/:itemId', authenticate, sharedCartsController.removeItemFromSharedCart);
router.post('/by-id/:sharedCartId/approve', authenticate, sharedCartsController.approveCart);

// View shared cart (public - no auth required)
router.get('/:shareToken', optionalAuth, sharedCartsController.viewSharedCart);

// Modify items in shared cart (public if permitted)
router.put('/:shareToken/items/:itemId', optionalAuth, sharedCartsController.modifySharedCart);

// Add item to shared cart (public if permitted)
router.post('/:shareToken/items', optionalAuth, sharedCartsController.addItemToSharedCart);

// Remove item from shared cart (public if permitted)
router.delete('/:shareToken/items/:itemId', optionalAuth, sharedCartsController.removeItemFromSharedCart);

// Approve cart (auth required - customer)
router.post('/:shareToken/approve', authenticate, sharedCartsController.approveCart);

// Get analytics (auth required - cart owner only)
router.get('/:sharedCartId/stats', authenticate, sharedCartsController.getShareAnalytics);

// Revoke share link (auth required - cart owner only)
router.delete('/:sharedCartId', authenticate, sharedCartsController.revokeShare);

module.exports = router;
