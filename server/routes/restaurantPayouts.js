'use strict';

// OxSteed Restaurants — merchant payout routes (mounted at /api/restaurants).
//
// Mirrors the helper Stripe Connect surface in routes/payments.js, but scoped
// per restaurant: the restaurant owner creates a Stripe Express account for
// the restaurant, resumes onboarding, reads payout status, or disconnects.
// R-5: an admin (manage_financials, real session only) can only QUEUE a
// connect/disconnect for a second admin's approval in Money Approvals; owners
// act on their own account. D-1435: the wallet-payout request/confirm
// mutations use the same write grant for admins (owners and, for requests,
// managers pass on the membership path); reads stay on view_financials.
// All routes sit behind the Payments feature flag
// and the connect-account rate limiter, like the helper flow.

const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const { connectAccountLimiter, strictLimiter } = require('../middleware/rateLimiter');
const { requireFeatureEnabled } = require('../middleware/featureFlags');
const { errorHandler } = require('../middleware/errorHandler');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const {
  requirePayoutMutationManager,
  requirePayoutRequestManager,
  requirePayoutConnectionManager,
  requirePayoutReader,
  createConnectRestaurantAccount,
  getRestaurantConnectStatus,
  disconnectConnectRestaurantAccount,
} = require('../controllers/restaurantPayoutController');
const walletPayoutCtrl = require('../controllers/restaurantWalletPayoutController');

const requirePaymentsEnabled = requireFeatureEnabled('Payments', 'FEATURE_PAYMENTS_ENABLED');

router.post(
  '/:restaurantId/payouts/connect',
  authenticate,
  requirePaymentsEnabled,
  rejectImpersonated,
  connectAccountLimiter,
  requirePayoutConnectionManager,
  createConnectRestaurantAccount
);
router.get(
  '/:restaurantId/payouts/status',
  authenticate,
  requirePaymentsEnabled,
  requirePayoutReader,
  getRestaurantConnectStatus
);
router.post(
  '/:restaurantId/payouts/disconnect',
  authenticate,
  requirePaymentsEnabled,
  rejectImpersonated,
  connectAccountLimiter,
  requirePayoutConnectionManager,
  disconnectConnectRestaurantAccount
);

// Wallet-earnings payouts: the restaurant owner requests payouts of the
// wallet/credit balances OxSteed holds in restaurant_sub_bank. An admin
// approves; the service executes a Stripe Transfer to the Connect account.
router.get(
  '/:restaurantId/wallet-payouts/balance',
  authenticate,
  requirePayoutReader,
  walletPayoutCtrl.getPayoutBalance
);
router.post(
  '/:restaurantId/wallet-payouts',
  strictLimiter,
  authenticate,
  requirePayoutRequestManager,
  walletPayoutCtrl.requestPayout
);
// G-18: owner confirmation of a manager-drafted payout (draft -> requested).
router.post(
  '/:restaurantId/wallet-payouts/:payoutId/confirm',
  strictLimiter,
  authenticate,
  requirePayoutMutationManager,
  walletPayoutCtrl.confirmDraftPayout
);
router.get(
  '/:restaurantId/wallet-payouts',
  authenticate,
  requirePayoutReader,
  walletPayoutCtrl.listPayouts
);
// G14-B6: one payout, full row. Registered after /balance and the list:
// Express matches in order, so 'balance' still reaches the balance route
// instead of being read as a payout id.
router.get(
  '/:restaurantId/wallet-payouts/:payoutId',
  authenticate,
  requirePayoutReader,
  walletPayoutCtrl.getPayout
);

// Route-local JSON error handler for consistent API responses when this
// router is mounted without the global server error handler (tests,
// serverless, etc.). Same pattern as routes/payments.js.
router.use(errorHandler);

module.exports = router;
