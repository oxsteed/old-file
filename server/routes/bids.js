const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const requireEmailVerified = require('../middleware/requireEmailVerified');
const requireTermsAcceptance = require('../middleware/requireTermsAcceptance');
const { generalLimiter } = require('../middleware/rateLimiter');
const { requireOnboardingStep, requireHelperWorkEligible } = require('../middleware/helperOnboardingMiddleware');
const checkRestrictions = require('../middleware/checkRestrictions');
const { errorHandler } = require('../middleware/errorHandler');
const { createBid, getBid, getJobBids, getMyBids, updateBid, reconfirmBid, withdrawBid, getRecentBids } = require('../controllers/bidController');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { requireHelperCapability } = require('../middleware/requireAccess');

// C-13: the recent-bids feed names helpers, amounts and job locations, so it
// is for signed-in users only (no client calls it anonymously).
router.get('/recent', authenticate, generalLimiter, getRecentBids);

// Any authenticated user can view bids
router.get('/me', authenticate, getMyBids);
router.get('/job/:jobId', authenticate, getJobBids);
router.get('/:id', authenticate, getBid);
router.put('/:id', authenticate, rejectImpersonated, requireHelperCapability, checkRestrictions('bidding'), updateBid);
router.post('/:id/withdraw', authenticate, rejectImpersonated, requireHelperCapability, checkRestrictions('bidding'), withdrawBid);
router.post('/:id/reconfirm', authenticate, rejectImpersonated, requireHelperCapability, checkRestrictions('bidding'), reconfirmBid);

// Launch bidding is available to fully onboarded helpers without a paid tier.
// checkRestrictions('bidding') blocks helpers with active bidding restrictions
// Review P2-7-F08: server-side terms gate (was client-side only).
// Review P2-7-F01: requireHelperWorkEligible re-derives onboarding from DB
// facts (verified identity), so a customer who self-selected helper mode
// cannot bid until helper onboarding is actually complete.
router.post('/', authenticate, rejectImpersonated, requireEmailVerified, requireTermsAcceptance, requireOnboardingStep('active'), requireHelperCapability, requireHelperWorkEligible, checkRestrictions('bidding'), createBid);

// Route-local JSON error handler for consistent API responses when this router
// is mounted without the global server error handler (tests, serverless, etc.).
router.use(errorHandler);

module.exports = router;
