const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { requireAdmin, requirePermission, requireSuperAdminOrPermission } = require('../middleware/adminAuth');
const { strictLimiter, authLimiter, creditExportLimiter } = require('../middleware/rateLimiter');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { requireFeatureEnabled } = require('../middleware/featureFlags');
const { requireHelperCapability } = require('../middleware/requireAccess');
const { verifyStepupChallenge } = require('../services/stepupChallengeService');
const pool = require('../db');
const { AppError } = require('../middleware/errorHandler');
const { affiliatePayableCents } = require('../utils/affiliatePayableCents');
const affiliatePayoutsController = require('../controllers/affiliatePayoutsController');
const AffiliateAnalyticsController = require('../controllers/AffiliateAnalyticsController');

// Audit fix: affiliate system is gated behind a feature flag (defaults on
// since the all-launch flip, 2026-11-04; explicit AFFILIATE_ENABLED=false
// still 503s). The UI is hidden but the API was fully live.
router.use(requireFeatureEnabled('Affiliate', 'AFFILIATE_ENABLED', true));

// ── Stats (must be before /:programId to avoid route clash) ──────────────
router.get('/stats/all', requireAuth, requireHelperCapability, affiliatePayoutsController.getAffiliateStats);

// ── Payouts ───────────────────────────────────────────────────────────────
router.get('/schedule', requireAuth, requireHelperCapability, affiliatePayoutsController.getPayoutsSchedule);

// Audit fix (auth finding 15, UI track): admin-only list for the maker
// page. Read-only, so it keeps the view grant; the process route below
// moves money and requires the manage grant instead.
router.get(
  '/payouts',
  requireAdmin,
  rejectImpersonated,
  requirePermission('view_financials'),
  affiliatePayoutsController.listAdminPayouts
);
// Group 15 Slice 6c (D-825): admin queue for referral correction
// requests. Read-only list keeps the view grant; deciding is a mutation
// that rewrites attribution state, so it needs the manage grant (the
// same split as the statement-snapshot approval, D-808).
router.get(
  '/correction-requests',
  requireAdmin,
  rejectImpersonated,
  requirePermission('view_financials'),
  affiliatePayoutsController.listAdminCorrectionRequests
);
router.post(
  '/correction-requests/:requestId/decide',
  requireAdmin,
  rejectImpersonated,
  requireSuperAdminOrPermission('manage_financials'),
  strictLimiter,
  affiliatePayoutsController.decideCorrectionRequest
);
// Group 15 Slice 6d (D-831): admin queue for statement disputes. Same
// grant split as the correction requests (D-825): the read-only list
// keeps the view grant, deciding needs the manage grant. Registered
// here, before /:programId, so "statement-disputes" is never captured
// as a program id.
router.get(
  '/statement-disputes',
  requireAdmin,
  rejectImpersonated,
  requirePermission('view_financials'),
  affiliatePayoutsController.listAdminStatementDisputes
);
router.post(
  '/statement-disputes/:disputeId/decide',
  requireAdmin,
  rejectImpersonated,
  requireSuperAdminOrPermission('manage_financials'),
  strictLimiter,
  affiliatePayoutsController.decideStatementDispute
);
// PART-A2 (D-2322): disputed-commission admin release. Same grant
// split as the other affiliate queues: view grant lists, manage
// grant decides. Registered before /:programId.
router.get(
  '/disputed-commissions',
  requireAdmin,
  rejectImpersonated,
  requirePermission('view_financials'),
  affiliatePayoutsController.listAdminDisputedCommissions
);
router.post(
  '/disputed-commissions/:commissionId/decide',
  requireAdmin,
  rejectImpersonated,
  requireSuperAdminOrPermission('manage_financials'),
  strictLimiter,
  affiliatePayoutsController.decideDisputedCommission
);
// PART-A1 (D-2319): a signed-in existing customer explicitly claims
// the partner whose link brought them. A buyer action, not a helper
// capability: any authenticated customer may claim, impersonated
// sessions may not.
router.post(
  '/referral-attributions/claim',
  strictLimiter,
  requireAuth,
  rejectImpersonated,
  affiliatePayoutsController.claimReferralAttribution
);
// Group 15 Slice 6e (D-837): admin queue for supplier order
// escalations. Same grant split as the statement disputes (D-831):
// the read-only list keeps the view grant, resolving needs the manage
// grant. Registered here, before /:programId, so
// "supplier-order-escalations" is never captured as a program id.
router.get(
  '/supplier-order-escalations',
  requireAdmin,
  rejectImpersonated,
  requirePermission('view_financials'),
  affiliatePayoutsController.listAdminSupplierOrderEscalations
);
router.post(
  '/supplier-order-escalations/:escalationId/resolve',
  requireAdmin,
  rejectImpersonated,
  requireSuperAdminOrPermission('manage_financials'),
  strictLimiter,
  affiliatePayoutsController.resolveSupplierOrderEscalation
);
// Group 15 audit batch (G15-A1, D-898): admin legs for the
// server-set commission rate. Read-only list keeps the view grant;
// setting a rate (per type or per program) is a money move, so it
// needs the manage grant. Registered here, before /:programId, so
// "rate-configs" is never captured as a program id.
router.get(
  '/rate-configs',
  requireAdmin,
  rejectImpersonated,
  requirePermission('view_financials'),
  affiliatePayoutsController.listRateConfigs
);
router.put(
  '/rate-configs/:programType',
  requireAdmin,
  rejectImpersonated,
  requireSuperAdminOrPermission('manage_financials'),
  strictLimiter,
  affiliatePayoutsController.setRateConfig
);
router.patch(
  '/programs/:programId/rate',
  requireAdmin,
  rejectImpersonated,
  requireSuperAdminOrPermission('manage_financials'),
  strictLimiter,
  affiliatePayoutsController.setProgramRate
);
// G15-N2/B14: every owner (non-admin) mutation below carries
// rejectImpersonated, like the admin money routes above. An
// impersonated session must not claim, close, accept terms, or run
// supplier mutations as the owner; owner reads stay open. The kit
// add-to-cart write is included: it is a buyer action, but it creates
// a draft cart, so it is money-adjacent and refused the same way.
router.post('/calculate', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.calculateAndCreatePayout);
// Review P3-787: processing moves real money, so it is an admin action with
// the financials grant, rate-limited and audited.
// ADM-040: processing moves real money; impersonated sessions are blocked.
// Audit fix (item 3): the maker must prove a fresh step-up challenge before
// the controller touches the processor, mirroring the legacy payout route.
// Previously below-threshold payouts on this route moved on a single admin
// session alone; the dual gate only queues at/above threshold.
// Nov 1 audit item 1 (amount binding): load the payout first so verification
// binds to the fresh payable the controller is about to act on, not the
// issue-time figure; the controller re-validates with its own 409
// state-change check. A missing payout 404s before verification, so a
// challenge is never burned on a nonexistent payout.
// 2026-11-02 admin-ops audit item 1: processing moves money, so the
// maker route requires manage_financials (super-admin bypass included),
// not the read-only view_financials grant. A view-only admin must not be
// able to maker-initiate a payout, below threshold or otherwise.
router.post(
  '/:payoutId/process',
  requireAdmin,
  rejectImpersonated,
  requireSuperAdminOrPermission('manage_financials'),
  strictLimiter,
  async (req, res, next) => {
    try {
      const { rows: [payout] } = await pool.query(
        'SELECT * FROM affiliate_payouts WHERE id = $1',
        [req.params.payoutId]
      );
      if (!payout) {
        throw new AppError('Payout not found', 404, 'payout_not_found');
      }
      await verifyStepupChallenge({
        challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
        actorUserId: req.user?.id || null,
        actionType: 'affiliate_payout_process',
        code: req.body?.stepupCode || req.body?.stepup_code,
        expectedAmountCents: affiliatePayableCents(payout),
        // ADMIN-B1: the challenge must name this payout record.
        expectedSubjectType: 'affiliate_payout',
        expectedSubjectId: String(payout.id),
      });
      return affiliatePayoutsController.processPayout(req, res, next);
    } catch (err) {
      return next(err);
    }
  }
);

// Audit fix (auth finding 15, issuance track): the maker step-up on the
// process route needs an issue path. Domain 6 finding 6 (2026-11-13):
// affiliate_payout_process is now a TOTP action (maker-email /
// checker-TOTP asymmetry closed), so this dedicated endpoint issues a
// TOTP challenge with the payout's payable amount; the generic admin
// issue endpoint accepts it too, since ADMIN_STEPUP_ACTION_TYPES is
// derived from the TOTP-only list. Same guards as the process route
// itself; the issued challenge verifies on the single remaining
// process route, and that route binds verification to the payout's fresh
// payable amount, so a challenge issued at one amount cannot authorize
// processing at another.
router.post(
  '/:payoutId/stepup-challenges',
  requireAdmin,
  rejectImpersonated,
  requireSuperAdminOrPermission('manage_financials'),
  strictLimiter,
  affiliatePayoutsController.issueProcessStepupChallenge
);

// ── Enrollment (Group 15 Slice 6a, D-812..D-816) ────────────────────────
// Eligibility is read-only and must sit before /:programId to avoid a
// route clash.
router.get('/eligibility', requireAuth, requireHelperCapability, affiliatePayoutsController.getEligibility);

// The public kit preview sits before /:programId so "kits" can never
// be captured as a program id (same shape as the 6b public referral
// preview above). No auth: a buyer previews a kit the way they browse
// products. Archived kits are 404.
router.get('/kits/:kitId/preview', authLimiter, affiliatePayoutsController.previewSupplierKitPublic);
// G15-B12 (D-938): buying a kit writes a draft cart, so it is an
// authenticated write like the other kit endpoints — never beside the
// public preview above.
router.post('/kits/:kitId/add-to-cart', strictLimiter, requireAuth, rejectImpersonated, affiliatePayoutsController.addKitToCart);

// ── Programs ──────────────────────────────────────────────────────────────
router.post('/', requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.createAffiliateProgram);
router.get('/', requireAuth, requireHelperCapability, affiliatePayoutsController.getAffiliatePrograms);
// ── Referral links (Group 15 Slice 6b, D-817..D-822) ────────────────────
// The public preview sits before the guard below on purpose: the
// guard mount matches ANY first segment, so 'referral-links' would
// bind :programId and the guard's requireAuth would 401 an anonymous
// preview (caught 2026-11-29 by a router probe: the controller-level
// 6b tests never exercise the router). Registered here, the preview
// route answers first and the guard never runs for it. The kit
// preview above the guard is there for the same reason.
router.get('/referral-links/preview', authLimiter, affiliatePayoutsController.previewReferralLinkPublic);

// Group 15 Slice 7b (D-878..D-882): the closed-program write guard.
// Registered here, after the admin queues / payout / enrollment routes
// above (which must never see it: they are handled first) and before
// every owner-scoped /:programId route below. It matches the
// /:programId prefix, skips reads and the close transition itself, and
// leaves the 404 to the handler for unknown or stranger programs.
// Admin backstop legs live outside /:programId and are untouched.
// The capability gate rides here too: the grant test reads the first
// programId block in this file and requires the capability gate there,
// and the guard itself has no business running for a caller without
// the approved helper capability. Every route below keeps its own
// gate as well.
router.use('/:programId', requireAuth, requireHelperCapability, affiliatePayoutsController.rejectClosedProgramWrites);
router.get('/:programId', requireAuth, requireHelperCapability, affiliatePayoutsController.getAffiliateProgram);
router.post('/:programId/terms', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.acceptTerms);
router.post('/:programId/affiliate-id', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.setAffiliateId);

// ── Offboarding (Group 15 Slice 7b, D-878..D-882) ───────────────────────
router.get('/:programId/offboarding', requireAuth, requireHelperCapability, affiliatePayoutsController.getOffboardingChecklist);
router.post('/:programId/close', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.closeAffiliateProgram);

// ── Referral links (Group 15 Slice 6b, D-817..D-822) ────────────────────
// (The public preview lives above the /:programId guard so the guard
// never 401s an anonymous preview; see the note there.)
router.get('/:programId/referral-links', requireAuth, requireHelperCapability, affiliatePayoutsController.listReferralLinks);
router.post('/:programId/referral-links', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.createReferralLink);
router.patch('/:programId/referral-links/:linkId', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.renameReferralLink);
router.post('/:programId/referral-links/:linkId/archive', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.archiveReferralLink);
router.post('/:programId/referral-links/:linkId/restore', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.restoreReferralLink);
router.get('/:programId/referral-links/:linkId/preview', requireAuth, requireHelperCapability, affiliatePayoutsController.previewReferralLink);
router.get('/:programId/referral-attributions', requireAuth, requireHelperCapability, affiliatePayoutsController.listReferralAttributions);
router.get('/:programId/referral-links/:linkId/outcomes', requireAuth, requireHelperCapability, affiliatePayoutsController.getReferralLinkOutcomes);
router.get('/:programId/referral-performance', requireAuth, requireHelperCapability, affiliatePayoutsController.getReferralPerformance);
router.post('/:programId/referral-attributions/:attributionId/reverse', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.reverseReferralAttribution);
router.post('/:programId/referral-attributions/:attributionId/correction-requests', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.createCorrectionRequest);
router.post('/:programId/referral-correction-requests/:requestId/withdraw', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.withdrawCorrectionRequest);
router.get('/:programId/referral-correction-requests', requireAuth, requireHelperCapability, affiliatePayoutsController.listCorrectionRequests);

// ── Statements (Group 15 Slice 6d, D-828/D-829) ─────────────────────────
router.get('/:programId/statements', requireAuth, requireHelperCapability, affiliatePayoutsController.listStatements);
router.get('/:programId/statements/:payoutId', requireAuth, requireHelperCapability, affiliatePayoutsController.getStatementDetail);
router.get('/:programId/earnings-adjustments', requireAuth, requireHelperCapability, affiliatePayoutsController.listAdjustments);

// ── Statement disputes + approved earnings export (Slice 6d, D-831/D-832) ─
router.post('/:programId/statements/:payoutId/disputes', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.createStatementDispute);
router.post('/:programId/statement-disputes/:disputeId/withdraw', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.withdrawStatementDispute);
router.get('/:programId/statement-disputes', requireAuth, requireHelperCapability, affiliatePayoutsController.listStatementDisputes);
router.get('/:programId/earnings-export.csv', requireAuth, rejectImpersonated, requireHelperCapability, creditExportLimiter, affiliatePayoutsController.exportApprovedEarnings);

// ── Supplier orders (Group 15 Slice 6e, D-833/D-835) ────────────────────
router.get('/:programId/supplier-orders', requireAuth, requireHelperCapability, affiliatePayoutsController.listSupplierOrders);
router.get('/:programId/supplier-orders/:orderId', requireAuth, requireHelperCapability, affiliatePayoutsController.getSupplierOrderDetail);
router.post('/:programId/supplier-orders/:orderId/accept', requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.acceptSupplierOrder);
router.post('/:programId/supplier-orders/:orderId/decline', requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.declineSupplierOrder);
router.post('/:programId/supplier-orders/:orderId/ship', requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.shipSupplierOrder);
router.post('/:programId/supplier-orders/:orderId/fulfill', requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.fulfillSupplierOrderLines);
router.post('/:programId/supplier-orders/:orderId/delays', requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.raiseSupplierOrderDelay);
router.post('/:programId/supplier-orders/:orderId/delays/:delayId/resolve', requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.resolveSupplierOrderDelay);
router.post('/:programId/supplier-orders/:orderId/escalations', requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.createSupplierOrderEscalation);
router.get('/:programId/supplier-order-escalations', requireAuth, requireHelperCapability, affiliatePayoutsController.listSupplierOrderEscalations);

// ── Supplier returns (Group 15 Slice 6h, D-867/D-869) ─────────────────
// Review, tracking, and replacement for returns on the program's
// orders. The decide leg mirrors the 6e accept/decline pair: separate
// approve/decline endpoints, first decision wins, the decision row is
// the audit record (here the return row + its event).
router.get('/:programId/supplier-returns', requireAuth, requireHelperCapability, affiliatePayoutsController.listSupplierReturns);
router.get('/:programId/supplier-returns/:returnId', requireAuth, requireHelperCapability, affiliatePayoutsController.getSupplierReturnDetail);
router.post('/:programId/supplier-returns/:returnId/approve', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.approveSupplierReturn);
router.post('/:programId/supplier-returns/:returnId/decline', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.declineSupplierReturn);
router.post('/:programId/supplier-returns/:returnId/receive', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.receiveSupplierReturn);
router.post('/:programId/supplier-returns/:returnId/replacements', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.recordSupplierReturnReplacement);
router.post('/:programId/supplier-returns/:returnId/replacements/:replacementId/ship', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.shipSupplierReturnReplacement);
router.post('/:programId/supplier-returns/:returnId/replacements/:replacementId/deliver', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.deliverSupplierReturnReplacement);

// ── Supplier kits (Group 15 Slice 6g, D-860) ───────────────────────────
router.post('/:programId/kits', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.createSupplierKit);
router.get('/:programId/kits', requireAuth, requireHelperCapability, affiliatePayoutsController.listSupplierKits);
router.get('/:programId/kits/:kitId', requireAuth, requireHelperCapability, affiliatePayoutsController.getSupplierKitDetail);
router.patch('/:programId/kits/:kitId', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.updateSupplierKit);
router.post('/:programId/kits/:kitId/archive', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.archiveSupplierKit);
router.post('/:programId/kits/:kitId/restore', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.restoreSupplierKit);
router.post('/:programId/kits/:kitId/items', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.addSupplierKitItem);
router.patch('/:programId/kits/:kitId/items/:itemId', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.updateSupplierKitItem);
router.delete('/:programId/kits/:kitId/items/:itemId', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.removeSupplierKitItem);
router.post('/:programId/kits/:kitId/items/:itemId/substitutions', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.recordSupplierKitSubstitution);
router.post('/:programId/kits/:kitId/items/:itemId/substitutions/:substitutionId/supersede', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.supersedeSupplierKitSubstitution);
router.get('/:programId/kits/:kitId/inventory', requireAuth, requireHelperCapability, affiliatePayoutsController.getSupplierKitInventory);

// ── Supplier catalog (Group 15 Slice 7a, D-872) ────────────────────────
router.get('/:programId/catalog/quality', requireAuth, requireHelperCapability, affiliatePayoutsController.getSupplierCatalogQuality);
router.get('/:programId/catalog/items', requireAuth, requireHelperCapability, affiliatePayoutsController.listSupplierCatalogItems);
router.get('/:programId/catalog/items/:productId', requireAuth, requireHelperCapability, affiliatePayoutsController.getSupplierCatalogItemProfile);
router.post('/:programId/catalog/items/:productId/stock', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.setSupplierCatalogItemStock);
router.post('/:programId/catalog/items/:productId/lead-time', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.setSupplierCatalogItemLeadTime);
router.post('/:programId/catalog/items/:productId/pause', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.pauseSupplierCatalogItem);
router.post('/:programId/catalog/items/:productId/resume', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.resumeSupplierCatalogItem);
router.post('/:programId/kits/:kitId/pause', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.pauseSupplierKit);
router.post('/:programId/kits/:kitId/resume', strictLimiter, requireAuth, rejectImpersonated, requireHelperCapability, affiliatePayoutsController.resumeSupplierKit);

// ── Commissions ───────────────────────────────────────────────────────────
router.get('/:programId/commissions', requireAuth, requireHelperCapability, affiliatePayoutsController.getAffiliateCommissions);

// ── Analytics ─────────────────────────────────────────────────────────────
router.get('/:program_id/analytics/metrics',  requireAuth, requireHelperCapability, AffiliateAnalyticsController.getMetricsTimeSeries);
router.get('/:program_id/analytics/funnel',   requireAuth, requireHelperCapability, AffiliateAnalyticsController.getConversionFunnel);
router.get('/:program_id/analytics/products', requireAuth, requireHelperCapability, AffiliateAnalyticsController.getTopProducts);
router.get('/:program_id/analytics/visitors', requireAuth, requireHelperCapability, AffiliateAnalyticsController.getVisitorFunnel);
router.get('/:program_id/analytics/sources',  requireAuth, requireHelperCapability, AffiliateAnalyticsController.getSourceBreakdown);
router.get('/:program_id/analytics/product/:product_id', requireAuth, requireHelperCapability, AffiliateAnalyticsController.getProductAnalytics);

module.exports = router;
