'use strict';

// OxSteed Restaurants — merchant payout routes (mounted at /api/restaurants).
//
// Mirrors the helper Stripe Connect surface in routes/payments.js, but scoped
// per restaurant: the restaurant owner (or an admin with the 'view_financials'
// grant) creates a Stripe Express account for the restaurant, resumes
// onboarding, reads payout status, or disconnects. All routes sit behind the
// Payments feature flag and the connect-account rate limiter, like the
// helper flow.

const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const { connectAccountLimiter, strictLimiter } = require('../middleware/rateLimiter');
const { requireFeatureEnabled } = require('../middleware/featureFlags');
const { errorHandler } = require('../middleware/errorHandler');
const {
  requirePayoutManager,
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
  connectAccountLimiter,
  requirePayoutManager,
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
  connectAccountLimiter,
  requirePayoutManager,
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
  requirePayoutReader,
  walletPayoutCtrl.requestPayout
);
// G-18: owner confirmation of a manager-drafted payout (draft -> requested).
router.post(
  '/:restaurantId/wallet-payouts/:payoutId/confirm',
  strictLimiter,
  authenticate,
  requirePayoutManager,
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
