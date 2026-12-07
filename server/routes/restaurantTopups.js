'use strict';

// OxSteed Restaurants — customer top-up routes (mounted at /api/restaurants).
//
// Merchant application for top-up eligibility reuses the payouts mutation
// gate from the restaurantPayouts surface (owner, or an admin holding the
// manage_financials grant; D-1435, R-5): only the restaurant owner can ask
// OxSteed to enable customer top-ups. The application itself is additionally
// gated in the service on the restaurant having payouts connected.
//
// Customer intent creation is open to any signed-in user but is
// fail-closed in the service: the restaurant must be active AND OxSteed's
// eligibility decision must currently be 'approved'. Intent creation is
// per-user rate limited.

const router = require('express').Router();
const { scopeExempt } = require('../middleware/scopeGates');
const { authenticate } = require('../middleware/auth');
const { restaurantTopupIntentLimiter } = require('../middleware/rateLimiter');
const { requirePayoutMutationManager } = require('../controllers/restaurantPayoutController');
const { errorHandler } = require('../middleware/errorHandler');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const ctrl = require('../controllers/restaurantTopupController');

router.post(
  '/:restaurantId/topup-eligibility/apply',
  authenticate,
  requirePayoutMutationManager,
  ctrl.applyForEligibility
);
// Read-only eligibility status (additive): gates the customer Add-money
// button and renders the merchant application state. Any signed-in user may
// read the status; the decision reason stays owner/admin-only in the
// controller.
router.get(
  '/:restaurantId/topup-eligibility',
  authenticate,
  scopeExempt('customer-self-service'), ctrl.getEligibility
);
// #18 (D-1479): owner/manager picks manual, card, or both.
router.put(
  '/:restaurantId/credit-load-policy',
  authenticate,
  rejectImpersonated,
  requirePayoutMutationManager,
  ctrl.setLoadPolicy
);
router.post(
  '/:restaurantId/topups',
  authenticate,
  restaurantTopupIntentLimiter,
  rejectImpersonated,
  scopeExempt('customer-self-service'), ctrl.createTopup
);
router.post(
  '/:restaurantId/topups/stepup-challenges',
  authenticate,
  restaurantTopupIntentLimiter,
  scopeExempt('customer-self-service'), ctrl.issueTopupStepupChallenge
);
router.get(
  '/:restaurantId/topups/:topupId',
  authenticate,
  scopeExempt('customer-self-service'), ctrl.getTopup
);

// Route-local JSON error handler for consistent API responses when this
// router is mounted without the global server error handler (tests,
// serverless, etc.). Same pattern as routes/restaurantPayouts.js.
router.use(errorHandler);

module.exports = router;
