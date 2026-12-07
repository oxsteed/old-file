const express = require('express');
const router = express.Router();
const consultingPaymentController = require('../controllers/consultingPaymentController');
const { authenticate } = require('../middleware/auth');
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');
const { generalLimiter, strictLimiter } = require('../middleware/rateLimiter');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const checkRestrictions = require('../middleware/checkRestrictions');

// Public packages list - rate-limited to prevent enumeration / DoS.
router.get('/packages', generalLimiter, consultingPaymentController.getPackages);

// D-1450: packages priced in the currency this session would be charged in.
router.get('/sessions/:sessionId/pricing', generalLimiter, authenticate, consultingPaymentController.getSessionPricing);

// Authenticated payment endpoints. Strict rate limit on intent creation to
// prevent payment-intent flooding (each one creates a real Stripe object).
// Review P2-7-F07: consulting payment intent/confirm are checkout surfaces.
router.post('/payment-intent', strictLimiter, authenticate, checkRestrictions('checkout'), consultingPaymentController.createPaymentIntent);
router.post('/confirm-payment', strictLimiter, authenticate, checkRestrictions('checkout'), consultingPaymentController.confirmPayment);
// Group 10 Slice E (G10-39 residual, D-1430): GET /payment/:paymentId/status
// (getPaymentStatus) is deleted — zero UI callers; the only wrapper lived
// in client/src/api/consultingPayment.js.
// T25-F01: consulting refunds require the issue_refunds grant, like all other
// refund paths, not just an admin role.
// ADM-040: impersonated sessions cannot issue refunds.
router.post('/refund', strictLimiter, authenticate, rejectImpersonated, requireAdmin, requirePermission('issue_refunds'), consultingPaymentController.refundPayment);

module.exports = router;
