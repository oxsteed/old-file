const router          = require('express').Router();
const { requireAdmin, requireSuperAdmin, requirePermission, requireRegionalPermission } = require('../middleware/adminAuth');
const { loadAssignedRegions, requireRegionAccessForUser } = require('../middleware/regionAuth');
const superCtrl       = require('../controllers/superAdminController');
const adminJobEditCtrl = require('../controllers/adminJobEditController');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const investigationCtrl = require('../controllers/investigationController');
const superUserCtrl   = require('../controllers/superAdminUserController');
const regionCtrl      = require('../controllers/adminRegionController');
const auditCtrl       = require('../controllers/auditController');
const adminCtrl       = require('../controllers/adminController');
const supportCtrl     = require('../controllers/supportController');
const supportCallbackCtrl = require('../controllers/supportCallbackController');
const searchCtrl      = require('../controllers/adminSearchController');
const permCtrl        = require('../controllers/adminPermissionController');
const bizModCtrl      = require('../controllers/businessModerationController');
const adminRestaurantCtrl = require('../controllers/adminRestaurantController');
const walletCtrl = require('../controllers/foodWalletController');
const franchiseReports = require('../controllers/restaurantReportsController');
const payrollReports = require('../controllers/restaurantPayrollController');
const { requireRestaurantAccess } = require('../middleware/scopeGates');
const profileVisCtrl  = require('../controllers/profileVisibilityController');
const profileVisApprCtrl = require('../controllers/profileVisibilityApprovalsController');
const pageVisCtrl     = require('../controllers/pageVisibilityController');
const convAdminCtrl   = require('../controllers/conversationsAdminController');
const moderationCtrl  = require('../controllers/moderationController');
const paymentsCtrl    = require('../controllers/paymentsAdminController');
const paymentDisputeAdminCtrl = require('../controllers/paymentDisputeAdminController');
const webhookReceiptAdminCtrl = require('../controllers/webhookReceiptAdminController');
const franchiseRoyaltyAdminCtrl = require('../controllers/franchiseRoyaltyAdminController');
const adminMsgCtrl    = require('../controllers/adminMessageController');
const adminPhoneVerificationCtrl = require('../controllers/adminPhoneVerificationController');
const adminOperationsCtrl = require('../controllers/adminOperationsController');
const logisticsInternalAccessCtrl = require('../controllers/logisticsInternalAccessController');
const restaurantCreditAdminCtrl = require('../controllers/restaurantCreditAdminController');
const oxsteedCreditCtrl = require('../controllers/oxsteedCreditController');
const oxsteedCreditCardCtrl = require('../controllers/oxsteedCreditCardController');
const statementController = require('../controllers/creditStatementController');
const oxsteedCreditWithdrawalService = require('../services/oxsteedCreditWithdrawalService');
// Phase 7 (gap 9): maker-checker wraps payout initiation, withdrawal
// approval, and fee schedule updates.
const { requestPendingAction } = require('../services/oxsteedCreditPendingActionService');
const oxsteedCreditRestaurantConversionService = require('../services/oxsteedCreditRestaurantConversionService');
const oxsteedCreditFeeScheduleService = require('../services/oxsteedCreditFeeScheduleService');
const oxsteedCreditReserveService = require('../services/oxsteedCreditReserveService');
const oxsteedCreditRestaurantConversionPolicyService = require('../services/oxsteedCreditRestaurantConversionPolicyService');
const { verifyStepupChallenge } = require('../services/stepupChallengeService');
const { requireAdminActionStepupIf, issueAdminActionStepup, resolveDisputeAmountCents } = require('../middleware/adminActionStepup');
const { requireFreshAuth } = require('../middleware/requireFreshAuth');
const refundsCtrl = require('../controllers/logisticsRefundsController');
const { AppError } = require('../middleware/errorHandler');
const { creditAdminMutationLimiter, creditExportLimiter, adminPhoneVerificationLimiter, strictLimiter } = require('../middleware/rateLimiter');
const moneyApprovalCtrl = require('../controllers/moneyApprovalController');
// ADM-016: register the dual-approval executors for the five money rails
// (job/marketplace/dispute refunds, restaurant + affiliate payouts) once at
// startup. requestMoneyMovementApproval also self-heals if a rail is reached
// without this wiring, failing closed rather than skipping dual approval.
require('../services/moneyMovementExecutors').registerMoneyMovementExecutors();

function noStoreCreditResponse(_req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  res.set('Pragma', 'no-cache');
  next();
}

// Phase 7 (gap 9): sends a maker-checker result from the inline money
// routes: 202 with the pending receipt when queued, 200 on idempotent
// replay, or the execution result. A replay of a terminal (approved /
// rejected / expired) action returns 409 so clients cannot misread a dead
// intent as a fresh receipt (ADM-081/ADM-116).
function sendPendingActionResult(res, result, executedStatus = 201) {
  if (result.executed) {
    const executedReplayed = Boolean(result.result && result.result.replayed);
    return res.status(executedReplayed ? 200 : executedStatus).json(result.result);
  }
  if (result.replayed && result.terminalReplay) {
    return res.status(409).json({
      error: `This request was already ${result.pendingAction?.status || 'decided'}; queue a new pending action instead of reusing the idempotency key.`,
      code: 'credit_pending_action_terminal_replay',
      pendingAction: result.pendingAction,
      replayed: true,
    });
  }
  return res.status(result.replayed ? 200 : 202).json({
    pendingAction: result.pendingAction,
    replayed: Boolean(result.replayed),
  });
}

// —— Admin live-support availability toggle ——
router.get('/support/availability', requireAdmin, supportCtrl.getMyAvailability);
router.put('/support/availability', requireAdmin, rejectImpersonated, supportCtrl.setMyAvailability);

// ══════════════════════════════════════════════════════════════
// REGULAR ADMIN - both admin and super_admin can access
// ══════════════════════════════════════════════════════════════

// Dashboard
router.get('/dashboard',         requireAdmin, requirePermission('manage_operations'), adminCtrl.getDashboardStats);
// Read-only cross-domain command center. Each section reports its own
// availability and permission state; domain pages remain authoritative.
router.get('/operations/overview', requireAdmin, requirePermission('manage_operations'), adminOperationsCtrl.getOverview);
router.get('/operations/security-audit-log', requireAdmin, requirePermission('view_audit_log'), adminOperationsCtrl.getSecurityAuditLog);
// Domain 8 #30: live fleet worker heartbeat snapshot (in-memory run
// state from scheduledWorkerSchedule); read-only, same permission as
// the operations overview it feeds.
router.get('/operations/fleet-worker-heartbeats', requireAdmin, requirePermission('manage_operations'), adminOperationsCtrl.getFleetWorkerHeartbeats);

// Content moderation
router.get('/reports',           requireAdmin, requirePermission('manage_operations'), adminCtrl.getReports);
router.get('/reports/:reportId', requireAdmin, requirePermission('manage_operations'), adminCtrl.getReport);
router.put('/reports/:reportId', requireAdmin, rejectImpersonated, requirePermission('manage_operations'), adminCtrl.reviewReport);
router.get('/moderation-queue',  requireAdmin, requirePermission('moderate_content'), adminCtrl.getModerationQueue);
// ADM-023: reader for the moderation_queue table where mobile content flags
// land (previously write-only: nothing ever read the table).
router.get('/moderation-flags',               requireAdmin, requirePermission('moderate_content'), moderationCtrl.listContentFlags);
router.post('/moderation-flags/:id/review',   requireAdmin, rejectImpersonated, requirePermission('moderate_content'), moderationCtrl.reviewContentFlag);

// Jobs (read + moderate - all admins)
router.get('/jobs',                    requireAdmin, requirePermission('manage_operations'),      superCtrl.getJobs);
router.get('/jobs/:jobId',             requireAdmin, requirePermission('manage_operations'),      superCtrl.getJobDetail);
// ADM-040: impersonated sessions must not touch money routes. forceJobAction
// can trigger fee/reconciliation logic; deleteJob guards a money trail.
router.post('/jobs/:jobId/action',     requireAdmin, rejectImpersonated, requirePermission('manage_operations'),      superCtrl.forceJobAction);
// Job edit tooling: reason required, revision history, rollback (docs/job-editing.md)
router.patch('/jobs/:jobId',           requireAdmin, requirePermission('manage_operations'), rejectImpersonated, adminJobEditCtrl.editJob);
router.get('/jobs/:jobId/revisions',   requireAdmin, requirePermission('manage_operations'),      adminJobEditCtrl.listRevisions);
router.post('/jobs/:jobId/revisions/:revisionId/rollback', requireAdmin, requirePermission('manage_operations'), rejectImpersonated, adminJobEditCtrl.rollbackRevision);
// Hard delete - delegatable via delete_jobs grant
router.delete('/jobs/:jobId',          requireAdmin, rejectImpersonated, requirePermission('delete_jobs'), superCtrl.deleteJob);

// Content removal - bids and reviews (always logged for super-admin review)
router.get('/content',                         requireAdmin, requirePermission('moderate_content'), adminCtrl.getContent);
router.post('/bids/:bidId/remove',             requireAdmin, rejectImpersonated, requirePermission('moderate_content'), adminCtrl.removeBid);
router.post('/reviews/:reviewId/remove',       requireAdmin, rejectImpersonated, requirePermission('moderate_content'), adminCtrl.removeReview);
router.post('/reviews/:reviewId/restore',      requireAdmin, rejectImpersonated, requirePermission('moderate_content'), adminCtrl.restoreReview);

// ══════════════════════════════════════════════════════════════
// ENTITY MODERATION - admin + super_admin
// ══════════════════════════════════════════════════════════════

// Businesses
router.get('/businesses',                      requireAdmin, requirePermission('manage_users'), bizModCtrl.listBusinesses);
router.get('/businesses/:id',                  requireAdmin, requirePermission('manage_users'), bizModCtrl.getBusinessDetail);
router.get('/businesses/:id/restaurant-pay-runs', requireAdmin, requirePermission('manage_users'), bizModCtrl.listBusinessRestaurantPayRuns);
router.put('/businesses/:id/toggle',           requireAdmin, rejectImpersonated, requirePermission('manage_users'), bizModCtrl.toggleBusiness);
router.put('/businesses/:id/flag',             requireAdmin, rejectImpersonated, requirePermission('manage_users'), bizModCtrl.flagBusiness);
// P2-1-F08: resolve a review flag so flagged businesses can leave the queue.
router.put('/businesses/:id/unflag',           requireAdmin, rejectImpersonated, requirePermission('manage_users'), bizModCtrl.unflagBusiness);
router.put('/businesses/:id/admin-notes',      requireAdmin, rejectImpersonated, requirePermission('manage_users'), bizModCtrl.updateAdminNotes);
router.put('/businesses/:id/delete',           requireAdmin, rejectImpersonated, requirePermission('manage_users'), bizModCtrl.deleteBusiness);

// Track D (finding 20): admin restaurant management for food_restaurants.
router.get('/restaurants',                      requireAdmin, requirePermission('manage_users'), adminRestaurantCtrl.listRestaurants);
router.get('/restaurants/:id',                  requireAdmin, requirePermission('manage_users'), adminRestaurantCtrl.getRestaurant);
router.post('/restaurants/:id/suspend',         requireAdmin, requirePermission('manage_users'), rejectImpersonated, adminRestaurantCtrl.suspendRestaurant);
router.post('/restaurants/:id/restore',         requireAdmin, requirePermission('manage_users'), rejectImpersonated, adminRestaurantCtrl.restoreRestaurant);
router.post('/restaurants/:id/verify',          requireAdmin, requirePermission('manage_users'), rejectImpersonated, adminRestaurantCtrl.verifyRestaurant);

// Track D (finding 53): admin reader over business_audit_log.
router.get('/super/business-audit',             requireAdmin, requirePermission('view_audit_log'), adminRestaurantCtrl.listBusinessAudit);

// Track D (finding 54): admin read-only roll-up over the existing merchant
// report controllers. The scope gate resolves platform-admin access (audited)
// so the merchant handlers run unchanged and return the same numbers a
// merchant sees, which is what lets an admin verify merchant-reported figures.
router.get('/super/restaurants/:restaurantId/reports/sales', requireAdmin, requirePermission('view_financials'), requireRestaurantAccess(), franchiseReports.salesSummary);
router.get('/super/restaurants/:restaurantId/reports/inventory', requireAdmin, requirePermission('view_financials'), requireRestaurantAccess(), franchiseReports.inventorySummary);
router.get('/super/restaurants/:restaurantId/reports/operations', requireAdmin, requirePermission('view_financials'), requireRestaurantAccess(), franchiseReports.operationsSummary);
router.get('/super/restaurants/:restaurantId/reports/loyalty', requireAdmin, requirePermission('view_financials'), requireRestaurantAccess(), franchiseReports.loyaltySummary);
router.get('/super/restaurants/:restaurantId/reports/labor', requireAdmin, requirePermission('view_financials'), requireRestaurantAccess(), payrollReports.laborSummary);

// ── Public profile visibility (admin override) ─────────────────────────────
// Sticky hide/restore for helper, business, and restaurant public profiles.
// The override survives owner self-toggles of is_listed/discovery_status.
router.get('/profile-visibility/search', requireAdmin, requirePermission('manage_profile_visibility'), profileVisCtrl.searchProfiles);
router.get('/profile-visibility/export', requireAdmin, requirePermission('manage_profile_visibility'), profileVisCtrl.exportAllProfiles);
router.get('/profile-visibility/scheduled', requireAdmin, requirePermission('manage_profile_visibility'), profileVisCtrl.listScheduledActions);
router.post('/profile-visibility/schedule', requireAdmin, rejectImpersonated, requirePermission('manage_profile_visibility'), profileVisCtrl.scheduleVisibilityAction);
router.delete('/profile-visibility/scheduled/:id', requireAdmin, rejectImpersonated, requirePermission('manage_profile_visibility'), profileVisCtrl.cancelScheduledAction);
router.post('/profile-visibility/bulk', requireAdmin, rejectImpersonated, requirePermission('manage_profile_visibility'), profileVisCtrl.bulkUpdateVisibility);
router.get('/profile-visibility/bulk-operations/stale', requireAdmin, requirePermission('manage_profile_visibility'), profileVisCtrl.listStaleBulkOperations);
router.post('/profile-visibility/bulk-operations/:idempotencyKey/reclaim', requireAdmin, rejectImpersonated, requirePermission('manage_profile_visibility'), profileVisCtrl.reclaimStaleBulkOperation);
router.post('/profile-visibility/approvals/request', requireAdmin, rejectImpersonated, requirePermission('manage_profile_visibility'), profileVisApprCtrl.requestApprovalCtrl);
router.post('/profile-visibility/approvals/:id/review', requireAdmin, rejectImpersonated, requirePermission('manage_profile_visibility'), profileVisApprCtrl.reviewApprovalCtrl);
router.get('/profile-visibility/approvals', requireAdmin, requirePermission('manage_profile_visibility'), profileVisApprCtrl.listApprovals);
router.get('/profile-visibility/stale', requireAdmin, requirePermission('manage_profile_visibility'), profileVisCtrl.listStaleHides);
router.get('/profile-visibility/appeals', requireAdmin, requirePermission('manage_profile_visibility'), profileVisCtrl.listAppeals);
router.post('/profile-visibility/appeals/:id/resolve', requireAdmin, rejectImpersonated, requirePermission('manage_profile_visibility'), profileVisCtrl.resolveAppeal);
router.get('/profile-visibility/:type/:id/history', requireAdmin, requirePermission('manage_profile_visibility'), profileVisCtrl.getProfileHistory);
router.get('/profile-visibility/:type/:id/timeline', requireAdmin, requirePermission('manage_profile_visibility'), profileVisCtrl.getVisibilityTimeline);
router.get('/profile-visibility/:type/:id/impact', requireAdmin, requirePermission('manage_profile_visibility'), profileVisCtrl.getImpactPreview);
router.get('/profile-visibility/:type/:id/restore-checklist', requireAdmin, requirePermission('manage_profile_visibility'), profileVisCtrl.getRestoreChecklist);
router.get('/profile-visibility/:type/:id/notifications', requireAdmin, requirePermission('manage_profile_visibility'), profileVisApprCtrl.listOwnerNotifications);
router.get('/profile-visibility/:type/:id/active-work', requireAdmin, requirePermission('manage_profile_visibility'), profileVisCtrl.getProfileActiveWork);
router.get('/profile-visibility/:type/:id/preview', requireAdmin, requirePermission('manage_profile_visibility'), profileVisCtrl.getProfilePreview);
router.get('/profile-visibility/:type/:id/preview-content', requireAdmin, requirePermission('manage_profile_visibility'), profileVisCtrl.getProfilePreviewContent);
router.post('/profile-visibility/:type/:id/undo', requireAdmin, rejectImpersonated, requirePermission('manage_profile_visibility'), profileVisCtrl.undoVisibilityChange);
router.put('/profile-visibility',        requireAdmin, rejectImpersonated, requirePermission('manage_profile_visibility'), profileVisCtrl.setProfileVisibility);

// ── Page visibility (admin override) ────────────────────────────────────────
// Hide/restore public routes (exact) or whole sections (/x/*). Single admin
// with a required reason (D-1757); grant manage_page_visibility (D-1758).
// Banner resolution is read-only for any admin (no grant, D-1973): the
// banner shows on hidden pages for every admin, and can_restore in the
// payload gates the Restore control. Hide/restore/search stay grant-gated.
router.get('/page-visibility/banner', requireAdmin, pageVisCtrl.getBannerRule);
router.get('/page-visibility/search', requireAdmin, requirePermission('manage_page_visibility'), pageVisCtrl.searchRoutes);
router.get('/page-visibility/counts', requireAdmin, requirePermission('manage_page_visibility'), pageVisCtrl.getCounts);
router.get('/page-visibility/audit', requireAdmin, requirePermission('manage_page_visibility'), pageVisCtrl.listAudit);
router.post('/page-visibility/hide', requireAdmin, rejectImpersonated, requirePermission('manage_page_visibility'), pageVisCtrl.hideRoute);
router.post('/page-visibility/restore', requireAdmin, rejectImpersonated, requirePermission('manage_page_visibility'), pageVisCtrl.restoreRoute);

// ── Footer site links ───────────────────────────────────────────────────────
// Social icons and app-store badges shown in the footer (D-1797..D-1802).
// Narrow grant manage_site_links (D-1798), catalogued in
// adminPermissionController so createGrant can mint it (D-1010 lesson:
// a route-enforced grant missing from the catalogue can never be held).
const siteLinksCtrl = require('../controllers/siteLinksController');
router.get('/site-links', requireAdmin, requirePermission('manage_site_links'), siteLinksCtrl.getAdminLinks);
router.put('/site-links', requireAdmin, rejectImpersonated, requirePermission('manage_site_links'), siteLinksCtrl.updateAdminLinks);

// Tool Rentals
router.get('/tool-rentals',             requireAdmin, requirePermission('manage_operations'), bizModCtrl.listToolRentals);
router.put('/tool-rentals/:id/toggle',  requireAdmin, rejectImpersonated, requirePermission('manage_operations'), bizModCtrl.toggleToolRental);

// Planned Needs
router.get('/planned-needs',                         requireAdmin, requirePermission('manage_operations'), bizModCtrl.listPlannedNeeds);
router.post('/planned-needs/:id/cancel-autopublish', requireAdmin, rejectImpersonated, requirePermission('manage_operations'), bizModCtrl.cancelAutopublish);
router.post('/planned-needs/:id/force-cancel',       requireAdmin, rejectImpersonated, requirePermission('manage_operations'), bizModCtrl.forceCancel);
router.post('/planned-needs/:id/:action',            requireAdmin, rejectImpersonated, requirePermission('manage_operations'), (req, res, next) => {
  if (req.params.action === 'cancel-autopublish') return bizModCtrl.cancelAutopublish(req, res, next);
  if (req.params.action === 'force-cancel') return bizModCtrl.forceCancel(req, res, next);
  return res.status(404).json({ error: 'Unknown planned need action.' });
});

// Payments list (read-only)
router.get('/payments', requireAdmin, requirePermission('view_financials'), paymentsCtrl.listPayments);
// Review P3-821: main-app refund/payment disputes get an admin lifecycle.
router.get('/payment-disputes', requireAdmin, requirePermission('manage_disputes'), paymentDisputeAdminCtrl.listPaymentDisputes);
// Domain 7 #1: closing a dispute (approved/resolved) records a pasted
// refund reference, so it needs a fresh step-up challenge bound to the
// requested refund amount, plus impersonation rejection and a limiter.
// The issue endpoint shares the decision route's auth (requireAdmin +
// manage_disputes) rather than the super-admin credit endpoint, so any
// admin who can decide can also prove the challenge. Non-closing moves
// (under_review, denied) need no fresh proof.
router.post('/payment-disputes/stepup-challenges', requireAdmin, rejectImpersonated, requirePermission('manage_disputes'), strictLimiter, issueAdminActionStepup('payment_dispute_decision', resolveDisputeAmountCents));
router.post('/payment-disputes/:id/decision', requireAdmin, rejectImpersonated, requirePermission('manage_disputes'), strictLimiter, requireAdminActionStepupIf(
  (req) => req.body?.status === 'approved' || req.body?.status === 'resolved',
  'payment_dispute_decision',
  resolveDisputeAmountCents,
), paymentDisputeAdminCtrl.decidePaymentDispute);

// Users - read + write actions (ban/unban logged; admins cannot ban other admins)
router.get('/users',            requireAdmin, requirePermission('manage_users'), superCtrl.getUsers);
router.get('/users/:userId',    requireAdmin, requirePermission('manage_users'), superCtrl.getUserDetail);
// Group 4 item 184: private Trust & Safety log of a helper's job hand-backs (never public, never in ratings).
router.get('/users/:userId/handbacks', requireAdmin, requirePermission('manage_users'), async (req, res, next) => {
  try { res.json(await require('../services/helperHandbackOversightService').forHelper(req.params.userId)); } catch (e) { next(e); }
});

// Groups 5-6 item 201: directory listing claim review (links a listing only).
router.get('/business-listing-claims', requireAdmin, requirePermission('manage_operations'), async (req, res, next) => {
  try { res.json(await require('../services/businessOwner/listingClaimService').queue({ status: req.query.status || 'pending' })); } catch (e) { next(e); }
});
router.post('/business-listing-claims/:claimId/decision', requireAdmin, rejectImpersonated, requirePermission('manage_operations'), async (req, res, next) => {
  try {
    const result = await require('../services/businessOwner/listingClaimService').decide(req.user.id, req.params.claimId, req.body);
    // BO-5: an approval queues for a second admin (202); a rejection is direct.
    res.status(result && result.queued ? 202 : 200).json(result);
  } catch (e) { next(e); }
});

// Groups 5-6 item 241: ownership transfers of businesses with a payout account.
router.get('/business-ownership-transfers', requireAdmin, requirePermission('manage_operations'), async (req, res, next) => {
  try { res.json(await require('../services/businessOwner/continuityService').adminQueue()); } catch (e) { next(e); }
});
router.post('/business-ownership-transfers/:transferId/decision', requireAdmin, rejectImpersonated, requirePermission('manage_operations'), async (req, res, next) => {
  try { res.json(await require('../services/businessOwner/continuityService').adminDecide(req.user.id, req.params.transferId, req.body)); } catch (e) { next(e); }
});

// ── E13: controlled investigation access ─────────────────────────────────
// Purpose-limited, approver-tied elevated reads. Every served read is
// written to the admin audit log with purpose + approver; without an
// active grant (and not super-admin) the read fails closed with 403.
router.post('/investigations/access',                 requireAdmin, rejectImpersonated, requirePermission('manage_users'), investigationCtrl.requestAccess);
router.post('/investigations/access/:id/approve',     requireAdmin, rejectImpersonated, requirePermission('manage_users'), investigationCtrl.approveAccess);
// B5 (D-1012): the revoke route was the only E13 endpoint without the
// manage_users middleware grant its siblings carry. The service still
// enforces approver/requester/super as the second check.
router.post('/investigations/access/:id/revoke',      requireAdmin, rejectImpersonated, requirePermission('manage_users'), investigationCtrl.revokeAccess);
router.get('/investigations/access',                  requireAdmin, requirePermission('manage_users'), investigationCtrl.listAccess);
router.get('/investigations/users/:userId/profile',   requireAdmin, requirePermission('manage_users'), investigationCtrl.readInvestigationProfile);
router.put('/users/:userId/name',  requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, superCtrl.updateUserName);
router.put('/users/:userId/didit-enforcement', requireAdmin, rejectImpersonated, requirePermission('verify_users'), strictLimiter, superCtrl.setUserDiditEnforcement);
// G4R-A2: stalled Didit verifications queue (pending/in_review past the
// threshold, verdict/match summary only). Same verify_users grant as the
// per-user enforcement toggle above.
router.get('/didit-stalled', requireAdmin, requirePermission('verify_users'), require('../controllers/adminDiditStalledController').listStalled);
router.post('/users/bulk-ban',    requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, superCtrl.bulkToggleUserBan);
router.post('/users/:userId/ban',  requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, superCtrl.toggleUserBan);
router.post(
  '/users/:userId/phone-verification-code',
  requireAdmin, rejectImpersonated,
  requirePermission('verify_users'),
  adminPhoneVerificationLimiter,
  adminPhoneVerificationCtrl.sendCode,
);

// Market / Zip Code management
router.get('/regions',                       requireAdmin, requirePermission('manage_operations'), regionCtrl.listRegions);
router.get('/markets',                        requireAdmin, requirePermission('manage_operations'), adminCtrl.getMarkets);
router.post('/markets/:marketId/zip-codes',   requireAdmin, rejectImpersonated, requirePermission('manage_operations'), adminCtrl.addZipCodes);
router.delete('/markets/:marketId/zip-codes', requireAdmin, rejectImpersonated, requirePermission('manage_operations'), adminCtrl.removeZipCodes);

// ══════════════════════════════════════════════════════════════
// SUPER ADMIN ONLY
// ══════════════════════════════════════════════════════════════

// Full dashboard + charts
router.get('/super/dashboard',          requireSuperAdmin, superCtrl.getDashboardStats);
// Review P3-891: failed webhook receipts — list, replay from Stripe, resolve.
router.get('/super/webhook-receipts', requireSuperAdmin, webhookReceiptAdminCtrl.list);
router.post('/super/webhook-receipts/:id/replay', requireSuperAdmin, rejectImpersonated, webhookReceiptAdminCtrl.replay);
router.post('/super/webhook-receipts/:id/resolve', requireSuperAdmin, rejectImpersonated, webhookReceiptAdminCtrl.resolve);
// Domain 8 #13: failed franchise royalty accruals — list open,
// parked, and resolved outbox rows for operator review.
router.get('/super/franchise-royalty-failures', requireSuperAdmin, franchiseRoyaltyAdminCtrl.listRoyaltyFailures);
router.get('/super/marketplace-franchise-royalty-reconciliation', requireSuperAdmin, franchiseRoyaltyAdminCtrl.listMarketplaceReviews);
router.get('/super/chargebacks', requireSuperAdmin, async (req, res, next) => {
  try {
    const svc = require('../services/chargebackEvidenceService');
    res.json(await svc.listChargebacks({ open: req.query.all !== 'true', limit: req.query.limit, offset: req.query.offset }));
  } catch (err) { next(err); }
});
router.post('/super/chargebacks/:id/submit', requireSuperAdmin, rejectImpersonated, creditAdminMutationLimiter, async (req, res, next) => {
  try {
    const svc = require('../services/chargebackEvidenceService');
    const { logAdminAction } = require('../services/auditService');
    const row = await svc.submitEvidence(req.params.id, { actorId: req.user?.id || null, note: req.body?.note });
    await logAdminAction({
      adminId: req.user?.id || null, action: 'chargeback.evidence_submit', targetType: 'stripe_chargeback',
      targetId: String(row.id), description: `Submitted evidence for ${row.stripe_dispute_id}`, req,
    });
    res.json({ chargeback: row });
  } catch (err) { next(err); }
});
router.get('/super/subscriptions/:id', requireSuperAdmin, require('../controllers/subscriptionController').getAdminSubscription);
router.post('/super/subscriptions/stepup-challenges', requireSuperAdmin, rejectImpersonated, strictLimiter, require('../controllers/subscriptionController').issueAdminCancelStepupChallenge);
router.post('/super/subscriptions/:id/cancel', requireSuperAdmin, rejectImpersonated, require('../controllers/subscriptionController').adminCancelSubscription);
router.get('/super/revenue-chart',      requireSuperAdmin, superCtrl.getRevenueChart);
router.get('/super/dashboard/activity', requireSuperAdmin, superCtrl.getDashboardActivity);
router.get('/super/dashboard/geo',      requireSuperAdmin, superCtrl.getDashboardGeo);

// Restaurant credit oversight - global, super-admin-only read and control plane.
router.use('/super/restaurant-credit', noStoreCreditResponse);
router.get('/super/restaurant-credit/overview', requireSuperAdmin, restaurantCreditAdminCtrl.getOverview);
router.get('/super/restaurant-credit/wallets/:accountId', requireSuperAdmin, restaurantCreditAdminCtrl.getWalletDetail);
// M28: restaurant-credit admin mutations carry the same limiter as their
// OxSteed Credit siblings.
// Domain 7 #2 (2026-11-11 admin-ops audit): these mutations unlock customer
// funds (hold release, load approve), suspend/reactivate a wallet, or deny a
// payout (load decline), so each requires rejectImpersonated plus a fresh
// admin step-up, following the settlement-payout / withdrawal-approve
// pattern. The money-moving actions bind the step-up to the row's amount.
async function readRestaurantCreditStepupAmountCents(sql, params, label) {
  try {
    const { rows } = await require('../db').query(sql, params);
    if (!rows.length) return null;
    const n = Number(rows[0].amount_cents);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  } catch (preReadError) {
    // Domain 7 #19: a failed amount pre-read fails closed instead of
    // proceeding with an unbound challenge.
    require('../utils/logger').warn('admin.restaurant-credit stepup pre-read failed, failing closed', { label, error: preReadError.message });
    throw new AppError(`Could not read the ${label} amount for step-up binding; retry the action`, 503, 'credit_stepup_amount_preread_failed');
  }
}
function restaurantCreditStepupFields(req) {
  return {
    challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
    actorUserId: req.user?.id || null,
    code: req.body?.stepupCode || req.body?.stepup_code,
  };
}
router.post('/super/restaurant-credit/wallets/:accountId/status', requireSuperAdmin, rejectImpersonated, creditAdminMutationLimiter, async (req, res, next) => {
  try {
    // Domain 6 finding 4 (2026-11-17): suspending/reactivating a wallet
    // locks or unlocks the customer's funds, so the challenge binds to the
    // wallet's balance at verify time (the issue side carries the balance
    // shown on screen). A balance that moves between issue and verify
    // fails closed with an amount mismatch and the admin retries; a
    // zero balance binds to the unbound-equivalent 1 via the client's
    // amountCents fallback, matching the verify-side skip below.
    const expectedAmount = await readRestaurantCreditStepupAmountCents(
      'SELECT balance_cents AS amount_cents FROM food_customer_wallet_accounts WHERE id = $1',
      [req.params.accountId],
      'wallet',
    );
    await verifyStepupChallenge({
      ...restaurantCreditStepupFields(req),
      actionType: 'restaurant_credit_wallet_status_update',
      ...(expectedAmount !== null ? { expectedAmountCents: expectedAmount } : {}),
    });
    return restaurantCreditAdminCtrl.updateWalletStatus(req, res, next);
  } catch (err) { next(err); }
});
router.post('/super/restaurant-credit/holds/:holdId/release', requireSuperAdmin, rejectImpersonated, creditAdminMutationLimiter, async (req, res, next) => {
  try {
    const expectedAmount = await readRestaurantCreditStepupAmountCents(
      'SELECT amount_cents FROM food_customer_wallet_holds WHERE id = $1',
      [req.params.holdId],
      'hold',
    );
    await verifyStepupChallenge({
      ...restaurantCreditStepupFields(req),
      actionType: 'restaurant_credit_hold_release',
      ...(expectedAmount !== null ? { expectedAmountCents: expectedAmount } : {}),
    });
    return restaurantCreditAdminCtrl.releaseHold(req, res, next);
  } catch (err) { next(err); }
});
router.post('/super/restaurant-credit/load-requests/:requestId/approve', requireSuperAdmin, rejectImpersonated, creditAdminMutationLimiter, async (req, res, next) => {
  try {
    const expectedAmount = await readRestaurantCreditStepupAmountCents(
      'SELECT amount_cents FROM food_customer_wallet_load_requests WHERE id = $1',
      [req.params.requestId],
      'load request',
    );
    await verifyStepupChallenge({
      ...restaurantCreditStepupFields(req),
      actionType: 'restaurant_credit_load_approve',
      ...(expectedAmount !== null ? { expectedAmountCents: expectedAmount } : {}),
    });
    return restaurantCreditAdminCtrl.approveLoadRequest(req, res, next);
  } catch (err) { next(err); }
});
router.post('/super/restaurant-credit/load-requests/:requestId/decline', requireSuperAdmin, rejectImpersonated, creditAdminMutationLimiter, async (req, res, next) => {
  try {
    // Domain 6 finding 4 (2026-11-17): declining denies a payout of the
    // load request's amount, so it binds exactly like approve does above
    // (same row, same helper); the issue side already carries the amount
    // shown on screen.
    const expectedAmount = await readRestaurantCreditStepupAmountCents(
      'SELECT amount_cents FROM food_customer_wallet_load_requests WHERE id = $1',
      [req.params.requestId],
      'load request',
    );
    await verifyStepupChallenge({
      ...restaurantCreditStepupFields(req),
      actionType: 'restaurant_credit_load_decline',
      ...(expectedAmount !== null ? { expectedAmountCents: expectedAmount } : {}),
    });
    return restaurantCreditAdminCtrl.declineLoadRequest(req, res, next);
  } catch (err) { next(err); }
});

// OxSteed Credit holds are captured only by an authorized operator. Customer
// clients can create and release their own reservations, but never capture value.
router.post('/super/oxsteed-credit/holds/:holdId/capture', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), noStoreCreditResponse, creditAdminMutationLimiter, oxsteedCreditCtrl.adminCaptureHold);

// User management (privileged write)
// Dec 1 audit batch (A2, decision 2): POST /users/:userId/verify is
// REMOVED. The manual Verify action is gone; the Didit webhook is the
// only writer of didit_status='verified'.
// B6 (D-1013): role changes on staff accounts (promote/demote) need fresh
// step-up. A2's two-person request flow still governs admin creation; the
// middleware passes genuine promotions through to the handler's inline check.
const { requireStaffChangeStepUp } = require('../middleware/requireFreshAuth');
router.put('/users/:userId/role',    requireSuperAdmin, rejectImpersonated, strictLimiter, requireStaffChangeStepUp, superCtrl.updateUserRole);
router.delete('/users/:userId',      requireSuperAdmin, rejectImpersonated, strictLimiter, superCtrl.deleteUser);
router.post('/users/:userId/cancel-pending-deletion', requireSuperAdmin, rejectImpersonated, strictLimiter, superCtrl.cancelPendingDeletion);
router.post('/users/:userId/restore', requireSuperAdmin, rejectImpersonated, strictLimiter, superCtrl.restoreUser);
router.post('/super/force-logout/:userId', requireSuperAdmin, rejectImpersonated, strictLimiter, superCtrl.forceLogout);
router.get('/super/users/:userId/sessions', requireSuperAdmin, superCtrl.listUserSessions);
// Audit finding 1 (2026-10-31): setting another user's password revokes the
// victim's tokens, sessions, passkeys, and TOTP, then sets a caller-chosen
// password, so it requires a FRESH TOTP proof like impersonation start, not
// merely an enrolled one. The admin first calls POST /super/stepup/verify
// with their current TOTP code and purpose 'super_admin_password_set',
// which records a 15-minute fresh-auth event; this route then requires it.
const requirePasswordSetStepUp = requireFreshAuth('super_admin_password_set');
router.post('/users/:userId/password', requireSuperAdmin, rejectImpersonated, strictLimiter, requirePasswordSetStepUp, superCtrl.setUserPasswordBySuperAdmin);

// Impersonation (super-admin only)
// Audit finding 9: starting an impersonation mints a 30-minute token that
// acts as the victim across the product, so it requires a FRESH TOTP proof,
// not merely an enrolled one. The admin first calls POST /super/stepup/verify
// with their current TOTP code and purpose 'impersonation_start', which
// records a 15-minute fresh-auth event; the impersonate route then requires
// that event.
const requireImpersonationStepUp = requireFreshAuth('impersonation_start');
router.post('/super/stepup/verify', requireSuperAdmin, rejectImpersonated, strictLimiter, refundsCtrl.verifyStepUp);
router.post('/users/:userId/impersonate',     requireSuperAdmin, requireImpersonationStepUp, superCtrl.impersonateUser);
router.post('/users/impersonate/exchange', requireSuperAdmin, superCtrl.exchangeImpersonationCode);
router.post('/users/:userId/impersonate/end', requireSuperAdmin, superCtrl.endImpersonation);

// Activity log & admin notes (all admins can read; super-admin can delete any note)
router.get('/users/:userId/activity',               requireAdmin, requirePermission('manage_users'), superCtrl.getUserActivityLog);
router.get('/users/:userId/notes',                  requireAdmin, requirePermission('manage_users'), superCtrl.getUserNotes);
router.post('/users/:userId/notes',                 requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, superCtrl.addUserNote);
router.put('/users/:userId/notes/:noteId',          requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, superCtrl.updateUserNote);
router.delete('/users/:userId/notes/:noteId',       requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, superCtrl.deleteUserNote);

// Customer 360 second wave (all read/write behind manage_users)
const c360Ctrl = require('../controllers/customer360Controller');
const c360Workspace = require('../controllers/customer360WorkspaceController');
router.get('/users/:userId/workspace', requireAdmin, requirePermission('manage_users'), c360Workspace.get);
router.post('/users/:userId/workspace/tasks', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Workspace.createTask);
router.patch('/users/:userId/workspace/tasks/:taskId', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Workspace.updateTask);
router.post('/users/:userId/workspace/export', requireAdmin, rejectImpersonated, requirePermission('manage_users'), creditExportLimiter, c360Workspace.export);
router.get('/users/:userId/workspace/alerts', requireAdmin, requirePermission('manage_users'), c360Workspace.alertRules);
router.put('/users/:userId/workspace/alerts', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Workspace.saveAlertRule);
router.post('/users/:userId/workspace/sessions/:sessionId/revoke', requireSuperAdmin, rejectImpersonated, strictLimiter, c360Workspace.revokeSession);
router.post('/users/:userId/workspace/assistant', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Workspace.assistant);
const c360Upgrades = require('../controllers/customer360UpgradesController');
router.get('/users/:userId/workspace/events', requireAdmin, requirePermission('manage_users'), c360Upgrades.events);
router.get('/users/:userId/workspace/events/replay', requireAdmin, requirePermission('manage_users'), c360Upgrades.replay);
router.get('/users/:userId/workspace/events/verify', requireSuperAdmin, c360Upgrades.verifyEvents);
router.get('/users/:userId/workspace/health', requireAdmin, requirePermission('manage_users'), c360Upgrades.health);
router.post('/users/:userId/workspace/health/recompute', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Upgrades.recomputeHealth);
router.get('/users/:userId/workspace/anomalies', requireAdmin, requirePermission('manage_users'), c360Upgrades.anomalies);
router.post('/users/:userId/workspace/anomalies/:anomalyId/:action(snooze|unsnooze|acknowledge|resolve)', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Upgrades.anomalyAction);
router.get('/customer360/anomalies', requireAdmin, requirePermission('manage_users'), c360Upgrades.anomalyQueue);
router.get('/customer360/anomaly-watches', requireAdmin, requirePermission('manage_users'), c360Upgrades.anomalyWatches);
router.put('/customer360/anomaly-watches', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Upgrades.saveAnomalyWatch);
router.get('/users/:userId/workspace/links', requireAdmin, requirePermission('manage_users'), c360Upgrades.links);
router.get('/users/:userId/workspace/lifecycle', requireAdmin, requirePermission('manage_users'), c360Upgrades.lifecycle);
router.get('/users/:userId/workspace/inbox', requireAdmin, requirePermission('manage_users'), c360Upgrades.inbox);
router.get('/users/:userId/workspace/inbox/templates/:templateKey', requireAdmin, requirePermission('message_users'), c360Upgrades.inboxTemplate);
router.post('/users/:userId/workspace/inbox/support/:ticketId/reply', requireAdmin, rejectImpersonated, requirePermission('manage_users'), requirePermission('message_users'), strictLimiter, c360Upgrades.inboxSupportReply);
router.post('/users/:userId/workspace/inbox/send', requireAdmin, rejectImpersonated, requirePermission('manage_users'), requirePermission('message_users'), strictLimiter, c360Upgrades.inboxSend);
router.get('/users/:userId/workspace/playbooks', requireAdmin, requirePermission('manage_users'), c360Upgrades.playbooks);
router.post('/users/:userId/workspace/playbooks/:playbookKey/run', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Upgrades.startPlaybook);
router.post('/users/:userId/workspace/playbook-runs/:runId/steps/:stepKey/complete', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Upgrades.completePlaybookStep);
router.post('/users/:userId/workspace/playbook-runs/:runId/cancel', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Upgrades.cancelPlaybook);
router.get('/customer360/queues', requireAdmin, requirePermission('manage_users'), c360Upgrades.queueBoard);
router.post('/customer360/queues', requireSuperAdmin, rejectImpersonated, strictLimiter, c360Upgrades.createQueue);
router.patch('/customer360/queues/:queueId', requireSuperAdmin, rejectImpersonated, strictLimiter, c360Upgrades.updateQueue);
router.post('/customer360/queue-items/:itemId/:action(claim|release|resolve)', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Upgrades.queueItemAction);
router.get('/customer360/saved-views', requireAdmin, requirePermission('manage_users'), c360Upgrades.savedViews);
router.post('/customer360/saved-views', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Upgrades.createSavedView);
router.put('/customer360/saved-views/:viewId', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Upgrades.updateSavedView);
router.delete('/customer360/saved-views/:viewId', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Upgrades.deleteSavedView);
router.get('/users/:userId/workspace/queues', requireAdmin, requirePermission('manage_users'), c360Upgrades.customerQueues);
router.post('/users/:userId/workspace/queue-items', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Upgrades.addToQueue);
router.get('/users/:userId/workspace/summary', requireAdmin, requirePermission('manage_users'), c360Upgrades.summary);
router.get('/customer360/summaries/health', requireAdmin, requirePermission('manage_users'), c360Upgrades.summaryHealth);
router.post('/users/:userId/workspace/summary/recompute', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Upgrades.recomputeSummary);
router.get('/customer360/cohorts', requireAdmin, requirePermission('manage_users'), c360Upgrades.cohortComparison);
router.post('/users/:userId/workspace/links/:otherUserId/review', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Upgrades.openLinkReview);
router.post('/users/:userId/workspace/link-reviews/:reviewId/:action(checklist|duplicate|confirm|reject|distinct|dismiss)', requireAdmin, rejectImpersonated, requirePermission('manage_users'), strictLimiter, c360Upgrades.decideLinkReview);
router.get('/users/:userId/duplicates',             requireAdmin, requirePermission('manage_users'), c360Ctrl.getDuplicates);
router.get('/users/:userId/linked-entities',        requireAdmin, requirePermission('manage_users'), c360Ctrl.getLinkedEntities);
router.get('/users/:userId/login-history',          requireAdmin, requirePermission('manage_users'), c360Ctrl.getLoginHistory);
router.get('/users/:userId/health',                 requireAdmin, requirePermission('manage_users'), c360Ctrl.getHealth);
router.get('/users/:userId/related-search',         requireAdmin, requirePermission('manage_users'), c360Ctrl.relatedSearch);
router.get('/users/:userId/watch',                  requireAdmin, requirePermission('manage_users'), c360Ctrl.getWatchStatus);
router.post('/users/:userId/watch',                 requireAdmin, rejectImpersonated, requirePermission('manage_users'), c360Ctrl.addWatch);
router.delete('/users/:userId/watch',               requireAdmin, rejectImpersonated, requirePermission('manage_users'), c360Ctrl.removeWatch);
router.patch('/users/:userId/notes/:noteId/pin',    requireAdmin, rejectImpersonated, requirePermission('manage_users'), c360Ctrl.toggleNotePin);
router.get('/users/:userId/case-owner',             requireAdmin, requirePermission('manage_users'), c360Ctrl.getCaseOwner);
router.put('/users/:userId/case-owner',             requireAdmin, rejectImpersonated, requirePermission('manage_users'), c360Ctrl.setCaseOwner);
router.delete('/users/:userId/case-owner',          requireAdmin, rejectImpersonated, requirePermission('manage_users'), c360Ctrl.clearCaseOwner);

// Granular status controls (super-admin only)
router.post('/users/:userId/suspend',    requireSuperAdmin, rejectImpersonated, strictLimiter, superCtrl.suspendUser);
router.post('/users/:userId/restrict',   requireSuperAdmin, rejectImpersonated, strictLimiter, superCtrl.restrictUser);
router.post('/users/:userId/warn',       requireSuperAdmin, rejectImpersonated, strictLimiter, superCtrl.warnUser);
router.post('/users/:userId/reactivate', requireSuperAdmin, rejectImpersonated, strictLimiter, superCtrl.reactivateUser);

// Extended profile editing (super-admin only)
router.put('/users/:userId/profile', requireSuperAdmin, rejectImpersonated, strictLimiter, superCtrl.updateUserProfile);

// Support tickets for a user (all admins) - E05: region-scoped detail.
router.get('/users/:userId/support-tickets', requireAdmin, requirePermission('manage_support'), loadAssignedRegions, requireRegionAccessForUser('userId'), superCtrl.getUserSupportTickets);

// Conversations (super-admin only - every read is audited)
// ADM-124: reading a full private thread requires the
// investigate_conversations grant, same as the break-glass POST.
// Dec 1 audit batch (A15, D-1131): the list and the guest-inquiry read
// carry the same grant (super-admins pass unconditionally today, so this
// binds if either route is ever widened to non-super-admins).
router.get('/super/conversations',              requireSuperAdmin, requirePermission('investigate_conversations'), convAdminCtrl.listConversations);
router.get('/super/conversations/:id',          requireSuperAdmin, requirePermission('investigate_conversations'), convAdminCtrl.getThread);
router.post('/super/conversations/:id/break-glass', requireSuperAdmin, rejectImpersonated, requirePermission('investigate_conversations'), convAdminCtrl.breakGlass);
router.put('/super/conversations/:id/status', requireSuperAdmin, rejectImpersonated, convAdminCtrl.setConversationStatus);
router.post('/super/conversations/:id/status', requireSuperAdmin, rejectImpersonated, convAdminCtrl.setConversationStatus);
router.get('/super/guest-inquiries/:id',        requireSuperAdmin, requirePermission('investigate_conversations'), convAdminCtrl.getGuestInquiry);

// Admin account management - delegatable via manage_admin_accounts grant
// Email-audit batch A2 (D-1001): creating, enabling, restoring, or
// promoting an admin / super-admin account is a two-person action. The
// maker files a request with fresh step-up; a second super-admin approves
// it with their own fresh step-up. While only one active super-admin
// exists, the lone super-admin may self-approve, audit-marked.
const requireAdminAccountRequestStepUp = requireFreshAuth('admin_account_request');
const requireAdminAccountApproveStepUp = requireFreshAuth('admin_account_approve');
router.get('/super/admin-accounts',             requireAdmin, requirePermission('manage_admin_accounts'), superCtrl.getAdminAccounts);
router.get('/super/internal-staff',             requireSuperAdmin, superCtrl.getInternalStaffAccounts);
router.post('/super/admin-accounts',            requireAdmin, rejectImpersonated, requirePermission('manage_admin_accounts'), requireAdminAccountRequestStepUp, superCtrl.requestAdminAccountCreate);
router.post('/super/admin-accounts/:id/enable', requireAdmin, rejectImpersonated, requirePermission('manage_admin_accounts'), requireAdminAccountRequestStepUp, superCtrl.requestAdminAccountEnable);
// Dec 1 audit batch (D-1113): disabling a super-admin needs a second
// super-admin approval. The maker files a disable request here; the PUT
// /status toggle refuses super-admin targets and stays direct for plain
// admins. Both paths still need fresh step-up (B6, D-1013).
router.post('/super/admin-accounts/:id/disable', requireAdmin, rejectImpersonated, requirePermission('manage_admin_accounts'), requireAdminAccountRequestStepUp, superCtrl.requestAdminAccountDisable);
router.put('/super/admin-accounts/:id/status',  requireAdmin, rejectImpersonated, requirePermission('manage_admin_accounts'), requireFreshAuth('admin_account_change'), superCtrl.toggleAdminAccountStatus);
router.get('/super/admin-activity/:adminId',    requireAdmin, requirePermission('manage_admin_accounts'), superCtrl.getAdminActivity);
router.get('/super/admin-accounts/requests',    requireSuperAdmin, superCtrl.listAdminAccountRequests);
router.post('/super/admin-accounts/requests/:id/approve', requireSuperAdmin, rejectImpersonated, requireAdminAccountApproveStepUp, superCtrl.approveAdminAccountRequest);
router.post('/super/admin-accounts/requests/:id/break-glass/seal', requireSuperAdmin, rejectImpersonated, requireAdminAccountApproveStepUp, superCtrl.sealAdminAccountBreakGlass);
router.post('/super/admin-accounts/requests/:id/break-glass/unlock', requireSuperAdmin, rejectImpersonated, requireAdminAccountApproveStepUp, superCtrl.unlockAdminAccountBreakGlass);
router.post('/super/admin-accounts/requests/:id/reject',  requireSuperAdmin, rejectImpersonated, superCtrl.rejectAdminAccountRequest);
router.post('/super/admin-accounts/requests/:id/cancel',  requireAdmin, rejectImpersonated, requirePermission('manage_admin_accounts'), superCtrl.cancelAdminAccountRequest);
// Step-up verify for makers who are not super-admins: the shared
// /super/stepup/verify route is requireSuperAdmin, but an admin with the
// manage_admin_accounts grant may file a create/enable request, so they
// need a step-up path too. Same handler, same TOTP check.
router.post('/super/admin-accounts/stepup/verify', requireAdmin, requirePermission('manage_admin_accounts'), rejectImpersonated, strictLimiter, refundsCtrl.verifyStepUp);
// B6 (D-1013): optional per-admin session allow-list (IP/CIDR/device).
// Super-admins manage any admin's list; an admin manages their own.
const allowlistCtrl = require('../controllers/adminSessionAllowlistController');
router.get('/super/admin-accounts/:id/session-allowlist', requireAdmin, requirePermission('manage_admin_accounts'), allowlistCtrl.listAllowlist);
router.post('/super/admin-accounts/:id/session-allowlist', requireAdmin, rejectImpersonated, requirePermission('manage_admin_accounts'), allowlistCtrl.addAllowlistEntryForStaff);
router.delete('/super/admin-accounts/:id/session-allowlist/:entryId', requireAdmin, rejectImpersonated, requirePermission('manage_admin_accounts'), allowlistCtrl.removeAllowlistEntryForStaff);
router.get('/admin/session-allowlist', requireAdmin, allowlistCtrl.listOwnAllowlist);
router.post('/admin/session-allowlist', requireAdmin, rejectImpersonated, allowlistCtrl.addOwnAllowlistEntry);
router.delete('/admin/session-allowlist/:entryId', requireAdmin, rejectImpersonated, allowlistCtrl.removeOwnAllowlistEntry);

// Logistics internal access bootstrap (super-admin self-setup)
router.get('/super/logistics-internal-access/me', requireSuperAdmin, logisticsInternalAccessCtrl.getMyInternalAccess);
router.put('/super/logistics-internal-access/me', requireSuperAdmin, rejectImpersonated, logisticsInternalAccessCtrl.upsertMyInternalAccess);
router.get('/super/logistics-internal-access', requireSuperAdmin, logisticsInternalAccessCtrl.listInternalAccessRecords);
router.put('/super/logistics-internal-access/:userId', requireSuperAdmin, rejectImpersonated, logisticsInternalAccessCtrl.upsertInternalAccessForUser);

// Access gate rate-limit / lockout management (super-admin only)
router.get('/super/access-gate/lockouts',           requireSuperAdmin, logisticsInternalAccessCtrl.listLockouts);
router.post('/super/access-gate/lockouts/:id/lift', requireSuperAdmin, rejectImpersonated, logisticsInternalAccessCtrl.liftLockoutById);
router.get('/super/access-gate/attempts',           requireSuperAdmin, logisticsInternalAccessCtrl.listAttempts);

// Financials - super-admin direct, or admin with view_financials grant
router.get('/financials',            requireAdmin, requirePermission('view_financials'), superCtrl.getFinancials);
router.get('/payouts',               requireAdmin, requirePermission('view_financials'), superCtrl.getPayouts);
// ADM-015/ADM-042 (removed): POST /super/payouts/:id/retry reset failed
// payments to 'pending' claiming "the payout pipeline picks it up again".
// No such pipeline exists: the only writers of payments.status='failed' are
// the failed-PaymentIntent webhooks (failed customer CHARGES, not helper
// payouts), and nothing consumes status='pending'. The endpoint returned a
// misleading {retried:true} while creating zombie rows. A real helper-payout
// retry pipeline is a product decision; until then there is no retry affordance.
router.get('/super/money',           requireAdmin, requirePermission('view_financials'), superCtrl.getMoneyOverview);
router.get('/super/revenue',         requireAdmin, requirePermission('view_financials'), superCtrl.getRevenueSummary);
router.get('/super/revenue/export',  requireAdmin, requirePermission('view_financials'), superCtrl.getRevenueExport);
// ADM-040: job refunds move money via Stripe; impersonated sessions are blocked.
router.post('/jobs/:jobId/refund',   strictLimiter, requireAdmin, rejectImpersonated, requirePermission('issue_refunds'),   superCtrl.issueManualRefund);
// ADM-112: step-up challenge issuance for manual refunds, scoped to the
// issue_refunds grant (the super-admin challenge route is not reachable by
// non-super-admin refunders).
router.post('/stepup-challenges/manual-refund', strictLimiter, requireAdmin, rejectImpersonated, requirePermission('issue_refunds'), superCtrl.issueRefundStepupChallenge);

// ADM-016: dual-approval queue for above-threshold money movements. The
// checker needs one of the money grants (manage_financials or
// issue_refunds); super-admins bypass the grant check. Impersonated
// sessions are blocked. A checker must differ from the requesting admin
// (enforced in the service, not just here).
const requireMoneyApprovalGrant = async (req, res, next) => {
  try {
    if (req.isSuper) return next();
    const { hasGlobalGrant } = require('../middleware/adminAuth');
    const adminId = req.user?.id;
    if (!adminId) return res.status(401).json({ error: 'Unauthorized.' });
    if (await hasGlobalGrant(adminId, 'manage_financials')) return next();
    if (await hasGlobalGrant(adminId, 'issue_refunds')) return next();
    return res.status(403).json({ error: 'A financial grant is required.', code: 'grant_required' });
  } catch (err) {
    return next(err);
  }
};
router.get('/money-approvals', requireAdmin, requireMoneyApprovalGrant, moneyApprovalCtrl.list);
router.post('/money-approvals/:id/approve', strictLimiter, requireAdmin, rejectImpersonated, requireMoneyApprovalGrant, moneyApprovalCtrl.approve);
router.post('/money-approvals/:id/reject', strictLimiter, requireAdmin, rejectImpersonated, requireMoneyApprovalGrant, moneyApprovalCtrl.reject);
router.post('/stepup-challenges/money-approval', strictLimiter, requireAdmin, rejectImpersonated, requireMoneyApprovalGrant, moneyApprovalCtrl.issueApproveStepupChallenge);

// Platform settings - super-admin direct, or admin with manage_settings grant
router.get('/settings',              requireAdmin, requirePermission('manage_settings'), superCtrl.getSettings);
const selfSettingsCtrl = require('../controllers/adminSelfSettingsController');
router.put('/settings/me', requireAdmin, rejectImpersonated, selfSettingsCtrl.updateMyProfile);
router.put('/settings/:key',         requireAdmin, rejectImpersonated, requirePermission('manage_settings'), superCtrl.updateSetting);
router.post('/settings/:key/rollback', requireAdmin, rejectImpersonated, requirePermission('manage_settings'), superCtrl.rollbackSetting);
router.put('/feature-flags/:key',    requireAdmin, rejectImpersonated, requirePermission('manage_settings'), superCtrl.updateFeatureFlag);
router.post('/feature-flags/:key/rollback', requireAdmin, rejectImpersonated, requirePermission('manage_settings'), superCtrl.rollbackFeatureFlag);

// Audit log + export
router.get('/audit-log',             requireAdmin, requirePermission('view_audit_log'), superCtrl.getAuditLog);
// P3-11-F15: readers for the domain audit logs that previously had writers
// but zero readers.
router.get('/audit-log/booking-requests', requireAdmin, requirePermission('view_audit_log'), auditCtrl.listBookingRequestAuditLog);
router.get('/audit-log/invoices',         requireAdmin, requirePermission('view_audit_log'), auditCtrl.listInvoiceAuditLog);
router.get('/audit-log/calendar',         requireAdmin, requirePermission('view_audit_log'), auditCtrl.listCalendarAuditLog);
router.get('/export/:type',          requireAdmin, requirePermission('export_data'), strictLimiter, superCtrl.exportData);

// ══════════════════════════════════════════════════════════════
// SUPPORT TICKETS (admin + super_admin)
// ══════════════════════════════════════════════════════════════

router.get('/support/stats',                          requireAdmin, requirePermission('manage_support'), loadAssignedRegions, supportCtrl.getStats);
// AI support chat quality: deflection, handoff and thumbs-down rates by page
// and locale (aggregates only; no user data).
router.get('/support/ai-chat-metrics',                requireAdmin, requirePermission('manage_support'), require('../controllers/chatController').supportChatMetrics);
// G-36: read-only booking detail for support. GET /api/bookings/:id stays
// customer/provider only; this is the support path, payment internals
// redacted in the controller. ADMIN-B6: these two reads are the safe,
// tested place to admit regional manage_support grants: the controller
// region-checks the booking customer and audits fail-closed, so the
// gate is requireRegionalPermission plus loadAssignedRegions.
router.get('/support/bookings/:bookingId',             requireAdmin, requireRegionalPermission('manage_support'), loadAssignedRegions, supportCtrl.getSupportBooking);
// G1-D14 / D-1900: read-only tool-rental booking detail for support.
router.get('/support/tool-bookings/:toolBookingId',     requireAdmin, requireRegionalPermission('manage_support'), loadAssignedRegions, supportCtrl.getSupportToolBooking);
// Slice C item 29 (G18-A6): callback-request agent queue. Same grant as
// the ticket queue; region scoping does not apply (requests carry no
// region anchor), so the queue is global to manage_support admins.
router.get('/support/callbacks',                       requireAdmin, requirePermission('manage_support'), supportCallbackCtrl.listCallbacks);
router.patch('/support/callbacks/:id',                 requireAdmin, rejectImpersonated, requirePermission('manage_support'), supportCallbackCtrl.updateCallback);

// ══════════════════════════════════════════════════════════════
// SEARCH ENGINE (admin + super_admin)
// ══════════════════════════════════════════════════════════════

// Global search - all admins (results logged automatically)
router.get('/search',                  requireAdmin, requirePermission('view_search_logs'), searchCtrl.search);

// Search audit log - super-admin or admins with view_search_logs permission
router.get('/super/search-logs',       requireSuperAdmin, searchCtrl.getSearchLogs);
router.get('/super/search-stats',      requireSuperAdmin, searchCtrl.getSearchStats);

// ══════════════════════════════════════════════════════════════
// PERMISSION GRANTS (super-admin manages; admins view own)
// ══════════════════════════════════════════════════════════════

// Self-lookup for the signed-in admin's own grants (no grant required: the
// response only ever contains the caller's own grants). The admin app's
// GrantGuard uses this to decide which grant-gated pages the admin may see.
// Super-admins hold every permission implicitly, so the client skips this call.
router.get('/permission-grants/me',    requireAdmin,      permCtrl.listMyGrants);

// Listing all grants or the full permission-scope catalogue exposes the
// permission model beyond the caller's own access, so it requires the
// grant used for managing admin accounts/permissions.
router.get('/permission-grants',          requireAdmin, requirePermission('manage_admin_accounts'), permCtrl.listGrants);
router.get('/permission-scopes',          requireAdmin, requirePermission('manage_admin_accounts'), permCtrl.getScopes);
router.post('/super/permission-grants',   requireSuperAdmin, rejectImpersonated, permCtrl.createGrant);
router.delete('/super/permission-grants/:id', requireSuperAdmin, rejectImpersonated, permCtrl.revokeGrant);

// Create regular user - super-admin, or admin with create_users grant.
// B3 (D-1010): the route was requireSuperAdmin-only while its comment
// (and the catalog) promised the grant path. requirePermission
// short-circuits for super-admins, so this admits both.
router.post('/super/users', requireAdmin, rejectImpersonated, requirePermission('create_users'), superCtrl.createUser);

// ══════════════════════════════════════════════════════════════
// SUPER-ADMIN / REGIONAL-ADMIN - FULL USER MANAGEMENT
// ══════════════════════════════════════════════════════════════
// Full user create + edit, regional scoping, region CRUD, structured
// per-field audit log. Regional admins are gated by `loadAssignedRegions`
// + `requireRegionAccessForUser`. Super-admins always pass through.

// Full account creation (super-admin only)
router.post(
  '/super/users/create-full',
  requireSuperAdmin, rejectImpersonated,
  superUserCtrl.createUserFull
);

// Region-scoped users list (admin or super-admin)
router.get(
  '/super/users/in-region',
  requireAdmin, requirePermission('manage_users'),
  loadAssignedRegions,
  superUserCtrl.getUsersInRegion
);

// Full account edit (super-admin or regional admin with region access)
router.put(
  '/super/users/:userId/edit-full',
  requireAdmin, rejectImpersonated, requirePermission('manage_users'),
  loadAssignedRegions,
  requireRegionAccessForUser('userId'),
  superUserCtrl.editUserFull
);

// Region CRUD - super-admin only
router.get(   '/super/regions',             requireSuperAdmin, regionCtrl.listRegions);
router.post(  '/super/regions',             requireSuperAdmin, rejectImpersonated, regionCtrl.createRegion);
router.put(   '/super/regions/:regionId',   requireSuperAdmin, rejectImpersonated, regionCtrl.updateRegion);
router.delete('/super/regions/:regionId',   requireSuperAdmin, rejectImpersonated, regionCtrl.deleteRegion);

// OxSteed Credit is a separate globally scoped stored-value rail. Keep
// issuance and oversight behind the existing Super Admin authentication gate.
router.use('/super/oxsteed-credit', noStoreCreditResponse);
router.use('/super/oxsteed-credit/printed-terminals',require('./creditPrintTerminalAdmin'));
router.post('/super/oxsteed-credit/cards/issue-virtual', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCardCtrl.adminIssueVirtualCard);
router.post('/super/oxsteed-credit/cards/issue-physical', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCardCtrl.adminIssuePhysicalCard);
router.get('/super/oxsteed-credit/cards', requireAdmin, rejectImpersonated, requirePermission('view_financials'), oxsteedCreditCardCtrl.listAdminCards);
router.get('/super/oxsteed-credit/cards/:cardId/history', requireAdmin, rejectImpersonated, requirePermission('view_financials'), oxsteedCreditCardCtrl.adminCardHistory);
router.post('/super/oxsteed-credit/cards/:cardId/replacement/retry', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCardCtrl.retryAdminReplacement);
router.post('/super/oxsteed-credit/cards/:cardId/fulfillment', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCardCtrl.updateAdminCardFulfillment);
router.post('/super/oxsteed-credit/cards/:cardId/revoke', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCardCtrl.revokeAdminCard);
router.post('/super/oxsteed-credit/cards/:cardId/freeze', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCardCtrl.freezeAdminCard);
router.get('/super/oxsteed-credit/rail', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.getAdminCreditRail);
router.post('/super/oxsteed-credit/rail', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.updateAdminCreditRail);
// Operator freeze on money initiation (external reconciliation, migration
// 637). Independent of the rail enabled/suspended toggle above.
router.post('/super/oxsteed-credit/rail/freeze', requireSuperAdmin, rejectImpersonated, creditAdminMutationLimiter, oxsteedCreditCtrl.freezeAdminCreditRail);
// Auth audit item 8: unfreeze lifts the fraud emergency stop. Freeze stays
// unilateral by design; unfreeze additionally rejects impersonated sessions
// and requires a fresh step-up challenge in the controller.
router.post('/super/oxsteed-credit/rail/unfreeze', requireSuperAdmin, rejectImpersonated, creditAdminMutationLimiter, oxsteedCreditCtrl.unfreezeAdminCreditRail);
// #76 (D-1566): partial kill switches, one money direction at a time.
router.get('/super/oxsteed-credit/rail/directions', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.getAdminCreditDirections);
router.post('/super/oxsteed-credit/rail/directions/:direction/freeze', requireSuperAdmin, rejectImpersonated, creditAdminMutationLimiter, oxsteedCreditCtrl.freezeAdminCreditDirection);
router.post('/super/oxsteed-credit/rail/directions/:direction/unfreeze', requireSuperAdmin, rejectImpersonated, creditAdminMutationLimiter, oxsteedCreditCtrl.unfreezeAdminCreditDirection);
// External reconciliation vs Stripe (Phase 4): run history and manual
// triggers. Manual periods are capped at 31 days by the service.
router.get('/super/oxsteed-credit/external-reconciliation', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.listAdminCreditExternalReconciliationRuns);
router.post('/super/oxsteed-credit/external-reconciliation', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.runAdminCreditExternalReconciliation);
router.get('/super/oxsteed-credit/overview', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.getAdminOverview);
router.post('/super/oxsteed-credit/notifications/:notificationId/retry', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.retryAdminCreditNotification);
router.get('/super/oxsteed-credit/accounts', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.listAdminCustomerAccounts);
router.get('/super/oxsteed-credit/accounts.csv', requireAdmin, requirePermission('view_financials'), creditExportLimiter, oxsteedCreditCtrl.downloadAdminCustomerAccounts);
router.get('/super/oxsteed-credit/accounts/:customerId/eligible-partners', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.getAdminCustomerEligiblePartners);
router.get('/super/oxsteed-credit/accounts/:customerId/statement.csv', requireAdmin, requirePermission('view_financials'), creditExportLimiter, oxsteedCreditCtrl.downloadAdminCustomerStatement);
router.get('/super/oxsteed-credit/accounts/:customerId/documents', requireAdmin, requirePermission('view_financials'), creditExportLimiter, statementController.handler('oxsteed', 'json', true));
router.get('/super/oxsteed-credit/accounts/:customerId/documents.pdf', requireAdmin, requirePermission('view_financials'), creditExportLimiter, statementController.handler('oxsteed', 'pdf', true));
router.get('/super/oxsteed-credit/accounts/:customerId/documents.csv', requireAdmin, requirePermission('view_financials'), creditExportLimiter, statementController.handler('oxsteed', 'csv', true));
router.get('/super/restaurant-credit/accounts/:customerId/:restaurantId/statements.pdf', requireSuperAdmin, noStoreCreditResponse, creditExportLimiter, statementController.handler('restaurant', 'pdf', true));
// Track D (finding 27): CSV statement alongside the PDF-only admin route,
// reusing the same statement handler the OxSteed-credit CSV route uses.
router.get('/super/restaurant-credit/accounts/:customerId/:restaurantId/statements.csv', requireSuperAdmin, noStoreCreditResponse, creditExportLimiter, statementController.handler('restaurant', 'csv', true));
// Track D (finding 27): admin integrity/reconciliation reads reusing the
// existing merchant handlers. The scope gate resolves platform-admin access
// (audited) so the handlers run unchanged for an admin caller.
router.get('/super/restaurant-credit/restaurants/:restaurantId/integrity', requireSuperAdmin, requireRestaurantAccess(), walletCtrl.verifyCustomerWalletIntegrity);
router.get('/super/restaurant-credit/restaurants/:restaurantId/reconciliation', requireSuperAdmin, requireRestaurantAccess(), walletCtrl.getCustomerWalletReconciliation);
router.get('/super/oxsteed-credit/accounts/:customerId', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.getAdminCustomerAccount);
router.get('/super/oxsteed-credit/transactions', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.listAdminTransactions);
router.get('/super/oxsteed-credit/transactions.csv', requireAdmin, requirePermission('view_financials'), creditExportLimiter, oxsteedCreditCtrl.downloadAdminTransactions);
router.get('/super/oxsteed-credit/transactions/:transactionId', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.getAdminTransaction);
// ADM-040: credit fund-movement routes also reject impersonated sessions.
router.post('/super/oxsteed-credit/transactions/:transactionId/refund', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.refundAdminCredit);
router.get('/super/oxsteed-credit/partners', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.listAdminPartners);
router.get('/super/oxsteed-credit/partners/directory', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.listAdminPartnerDirectory);
router.get('/super/oxsteed-credit/partners.csv', requireAdmin, requirePermission('view_financials'), creditExportLimiter, oxsteedCreditCtrl.downloadAdminPartners);
router.get('/super/oxsteed-credit/partners/:partnerId/ledger', requireAdmin, requirePermission('view_financials'), noStoreCreditResponse, oxsteedCreditCtrl.getAdminPartnerLedger);
router.post('/super/oxsteed-credit/partners/:partnerId/funding', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.recordAdminPartnerFunding);
router.post('/super/oxsteed-credit/currency-quotes', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.createAdminCurrencyQuote);
router.get('/super/oxsteed-credit/currency-quotes/:quoteId', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.getAdminCurrencyQuote);
router.get('/super/oxsteed-credit/agreements', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.listAdminAgreements);
router.get('/super/oxsteed-credit/agreements.csv', requireAdmin, requirePermission('view_financials'), creditExportLimiter, oxsteedCreditCtrl.downloadAdminAgreements);
router.get('/super/oxsteed-credit/entitlements', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.listAdminEntitlements);
router.post('/super/oxsteed-credit/entitlements/bulk', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.bulkUpsertAdminEntitlements);
router.post('/super/oxsteed-credit/partners', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.registerAdminPartner);
router.post('/super/oxsteed-credit/partners/:partnerId/transition', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.transitionAdminPartner);
router.post('/super/oxsteed-credit/partners/:partnerId/activation', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.requestAdminPartnerActivation);
router.get('/super/oxsteed-credit/participants', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.listAdminParticipants);
router.post('/super/oxsteed-credit/participants', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.enrollAdminParticipant);
router.get('/super/oxsteed-credit/participants/:participantId', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.getAdminParticipant);
router.post('/super/oxsteed-credit/participants/:participantId/activation', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.requestAdminParticipantActivation);
router.post('/super/oxsteed-credit/partners/:partnerId/agreements', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.createAdminAgreement);
router.post('/super/oxsteed-credit/agreements/:agreementId/transition', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.transitionAdminAgreement);
router.post('/super/oxsteed-credit/agreements/:agreementId/entitlements', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.upsertAdminEntitlement);
router.get('/super/oxsteed-credit/entitlements.csv', requireAdmin, requirePermission('view_financials'), creditExportLimiter, oxsteedCreditCtrl.downloadAdminEntitlements);
// Domain 7 #11: admin-side customer name lookup for the FX quote page.
// The customer-role transfer-recipient lookup (GET /oxsteed-credit/
// transfer-recipients/:customerId) requires the customer role and is not
// callable from an admin session, so the same read-only resolver is wired
// here behind requireSuperAdmin. It returns only the display name.
router.get('/super/oxsteed-credit/customers/:customerId', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.lookupTransferRecipient);
router.post('/super/oxsteed-credit/customers/:customerId/loads', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.adminLoadCredit);
router.post('/super/oxsteed-credit/customers/:customerId/adjustments', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.adminAdjustCredit);
router.post('/super/oxsteed-credit/customers/:customerId/status', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.adminUpdateCreditAccountStatus);
router.get('/super/oxsteed-credit/disputes', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.listAdminDisputes);
router.get('/super/oxsteed-credit/disputes.csv', requireAdmin, requirePermission('view_financials'), creditExportLimiter, oxsteedCreditCtrl.downloadAdminCreditDisputes);
// Group 13, item 674 (D-374): the agent working the case reads the
// customer's evidence — same signed-URL downloads as the customer view.
router.get('/super/oxsteed-credit/disputes/:disputeId/evidence', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.listAdminDisputeEvidence);
router.get('/super/oxsteed-credit/disputes/:disputeId/evidence/:evidenceId/download', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.downloadAdminDisputeEvidence);
router.post('/super/oxsteed-credit/disputes/:disputeId/resolve', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.resolveAdminDispute);
router.post('/super/oxsteed-credit/disputes/:disputeId/resend-results-notice', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.resendAdminDisputeResultsNotice);
router.post('/super/oxsteed-credit/cashout-disputes/:cashoutDisputeId/resend-results-notice', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.resendAdminCashoutDisputeResultsNotice);
router.post('/super/oxsteed-credit/disputes/:disputeId/provisional-credit', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.issueAdminProvisionalCredit);
router.get('/super/oxsteed-credit/audit-events', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.listAdminCreditAuditEvents);
router.get('/super/oxsteed-credit/audit-events.csv', requireAdmin, requirePermission('view_financials'), creditExportLimiter, oxsteedCreditCtrl.downloadAdminCreditAuditEvents);
router.get('/super/oxsteed-credit/settlements', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.listAdminSettlements);
router.get('/super/oxsteed-credit/settlements.csv', requireAdmin, requirePermission('view_financials'), creditExportLimiter, oxsteedCreditCtrl.downloadAdminSettlements);
router.get('/super/oxsteed-credit/reconciliation', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.listAdminCreditReconciliationRuns);
router.get('/super/oxsteed-credit/reconciliation.csv', requireAdmin, requirePermission('view_financials'), creditExportLimiter, oxsteedCreditCtrl.downloadAdminCreditReconciliationRuns);
router.post('/super/oxsteed-credit/settlements', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.createAdminSettlement);
router.post('/super/oxsteed-credit/settlements/:settlementId/status', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.transitionAdminSettlement);
router.post('/super/oxsteed-credit/settlements/:settlementId/reversal', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.reverseAdminSettlement);
// Verified Stripe payout for an approved settlement. The manual mark-paid path
// above stays untouched as the fallback for non-Stripe payouts.
//
// Phase 7 (gap 9): the maker still proves a fresh step-up challenge here
// (intent), but the payout now queues as a pending action for a second
// admin to decide instead of executing immediately.
router.post('/super/oxsteed-credit/settlements/:settlementId/payout', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, async (req, res, next) => {
  try {
    // Finding 38: duplicate-queue pre-check BEFORE the step-up is
    // verified, so a second queue attempt neither burns a code nor queues
    // a doomed second approval. The service re-checks inside
    // requestPendingAction as defense in depth.
    {
      const { rows: dupRows } = await require('../db').query(
        `SELECT id FROM oxsteed_credit_pending_actions
          WHERE action_type = 'credit_settlement_payout' AND status = 'pending'
            AND payload->>'settlementId' = $1
          LIMIT 1`,
        [String(req.params.settlementId)]
      );
      if (dupRows[0]) {
        return next(new (require('../middleware/errorHandler').AppError)(
          'A settlement payout is already queued for this settlement', 409, 'credit_settlement_payout_already_queued'
        ));
      }
    }
    // Phase 5: payout initiation always requires a fresh step-up challenge
    // for the acting admin, verified before any money moves. Auth audit
    // item 6: bind it to the settlement's net_cents (the same figure the
    // checker path binds); a missing settlement skips binding and the
    // queued action reports it downstream.
    let settlementExpectedAmount = null;
    try {
      const { rows: settlementRows } = await require('../db').query(
        'SELECT net_cents FROM oxsteed_credit_settlements WHERE id = $1',
        [req.params.settlementId]
      );
      if (settlementRows.length) {
        const n = Number(settlementRows[0].net_cents);
        if (Number.isSafeInteger(n) && n > 0) settlementExpectedAmount = n;
      }
    } catch (preReadError) {
      // Domain 7 #19: a failed amount pre-read fails closed instead of
      // verifying the step-up unbound; the operator retries the payout.
      require('../utils/logger').warn('admin.settlement payout stepup pre-read failed, failing closed', { settlementId: req.params.settlementId, error: preReadError.message });
      throw new AppError('Could not read the settlement amount for step-up binding; retry the payout', 503, 'credit_stepup_amount_preread_failed');
    }
    await verifyStepupChallenge({
      challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
      actorUserId: req.user?.id || null,
      actionType: 'settlement_payout',
      code: req.body?.stepupCode || req.body?.stepup_code,
      ...(settlementExpectedAmount !== null ? { expectedAmountCents: settlementExpectedAmount } : {}),
    });
    const result = await requestPendingAction({
      actionType: 'credit_settlement_payout',
      payload: { settlementId: req.params.settlementId },
      requestedBy: req.user?.id || null,
      idempotencyKey: req.get('Idempotency-Key') || req.body?.idempotencyKey || req.body?.idempotency_key,
      requestIp: req.ip || null,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
    });
    sendPendingActionResult(res, result, 201);
  } catch (err) {
    next(err);
  }
});
// Licence readiness: oversight (two-admin), sanctions lists, safeguarding,
// SARs, KYC, limits, bank payout rail, FX reference rates.
router.use('/super/credit-licence', requireAdmin, rejectImpersonated,
  (req, res, next) => (req.method === 'GET'
    ? requirePermission('view_financials')(req, res, next)
    : requirePermission('manage_financials')(req, res, next)),
  (req, res, next) => (req.method === 'GET' ? next() : creditAdminMutationLimiter(req, res, next)),
  require('./creditLicenceAdmin'));
// Phase 7 (gap 9): maker-checker queue endpoints.
router.post('/super/oxsteed-credit/pending-actions', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.requestAdminPendingAction);
router.get('/super/oxsteed-credit/pending-actions', requireAdmin, rejectImpersonated, requirePermission('view_financials'), oxsteedCreditCtrl.listAdminPendingActions);
router.post('/super/oxsteed-credit/pending-actions/:id/decision', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.decideAdminPendingAction);
// Review P1-249: parked dual-posting backfill queue (list + requeue).
router.get('/super/oxsteed-credit/backfill/parked', requireAdmin, requirePermission('view_financials'), async (req, res, next) => {
  try {
    const { listParkedDualPostingBackfill } = require('../services/oxsteedCreditSubBankService');
    res.json(await listParkedDualPostingBackfill(require('../db'), { limit: req.query.limit, offset: req.query.offset }));
  } catch (err) { next(err); }
});
router.post('/super/oxsteed-credit/backfill/requeue', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, async (req, res, next) => {
  try {
    const { requeueParkedDualPostingBackfill } = require('../services/oxsteedCreditSubBankService');
    // Domain 7 #17: requeue-everything requires an explicit all: true; an
    // absent id list no longer defaults to the whole parked queue.
    const all = req.body?.all === true;
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : null;
    const result = await requeueParkedDualPostingBackfill(require('../db'), { ids, all });
    // Nov 3 audit item 5: resetting parked money-ledger rows is an
    // operator action that must leave an audit trail naming the actor,
    // the scope (ids or all), and the count actually requeued.
    const scope = all ? 'all' : ids.map(String).join(', ');
    const { logAdminAction } = require('../services/auditService');
    await logAdminAction({
      adminId: req.user?.id || null,
      action: 'oxsteed_credit.backfill.requeue',
      targetType: 'credit_dual_posting_backfill',
      targetKey: scope,
      description: `Requeued ${result.requeued} parked dual-posting backfill row(s) (${scope})`,
      req,
    });
    res.json(result);
  } catch (err) { next(err); }
});
router.post('/super/oxsteed-credit/reconciliation', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.reconcileAdminCredit);
// Phase 5 compliance queue: identity verifications, sanctions hits, cases.
router.get('/super/oxsteed-credit/compliance-queue', requireAdmin, requirePermission('view_financials'), oxsteedCreditCtrl.getAdminComplianceQueue);
router.post('/super/oxsteed-credit/compliance/verifications/:id/decision', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.decideAdminComplianceVerification);
router.post('/super/oxsteed-credit/compliance/verifications/:id/appeal-decision', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.decideAdminComplianceIdentityAppeal);
router.post('/super/oxsteed-credit/compliance/sanctions/:id/decision', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.decideAdminComplianceSanction);
router.post('/super/oxsteed-credit/compliance/cases/:id/transition', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.transitionAdminComplianceCase);
router.post('/super/oxsteed-credit/stepup-challenges', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, oxsteedCreditCtrl.issueAdminStepupChallenge);
// Phase 6 money-out: customer withdrawal queue. Approval moves money, so it
// requires a fresh admin step-up challenge, verified before any side effect.
router.get('/super/oxsteed-credit/withdrawals', requireAdmin, requirePermission('view_financials'), async (req, res, next) => {
  try {
    const withdrawals = await oxsteedCreditWithdrawalService.listWithdrawals({
      customerId: req.query.customerId || req.query.customer_id || null,
      status: req.query.status || null,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ withdrawals });
  } catch (err) { next(err); }
});
router.post('/super/oxsteed-credit/withdrawals/:id/approve', requireSuperAdmin, rejectImpersonated, creditAdminMutationLimiter, async (req, res, next) => {
  // Email-audit batch, decision 1: customer withdraw-to-bank is removed.
  // No approval can move money through this path, including an approval
  // queued before the removal. Already-requested withdrawals can only be
  // rejected (which releases the reservation) or cancelled by the customer.
  return res.status(410).json({ error: 'Customer withdraw to bank is no longer available', code: 'credit_withdrawal_removed' });
});
router.post('/super/oxsteed-credit/withdrawals/:id/reject', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, async (req, res, next) => {
  try {
    // Domain 7 #18: reject finally denies a customer payout, so it carries
    // the same bar as approve on this page: rejectImpersonated plus an
    // amount-bound maker step-up.
    let withdrawalExpectedAmount = null;
    try {
      const { rows: withdrawalRows } = await require('../db').query(
        'SELECT amount_cents FROM oxsteed_credit_withdrawals WHERE id = $1',
        [req.params.id]
      );
      if (withdrawalRows.length) {
        const n = Number(withdrawalRows[0].amount_cents);
        if (Number.isSafeInteger(n) && n > 0) withdrawalExpectedAmount = n;
      }
    } catch (preReadError) {
      // Domain 7 #19: a failed amount pre-read fails closed instead of
      // proceeding with an unbound challenge.
      require('../utils/logger').warn('admin.withdrawal reject stepup pre-read failed, failing closed', { withdrawalId: req.params.id, error: preReadError.message });
      throw new AppError('Could not read the withdrawal amount for step-up binding; retry the rejection', 503, 'credit_stepup_amount_preread_failed');
    }
    await verifyStepupChallenge({
      challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
      actorUserId: req.user?.id || null,
      actionType: 'withdrawal',
      code: req.body?.stepupCode || req.body?.stepup_code,
      ...(withdrawalExpectedAmount !== null ? { expectedAmountCents: withdrawalExpectedAmount } : {}),
    });
    const withdrawal = await oxsteedCreditWithdrawalService.rejectWithdrawal({
      withdrawalId: req.params.id,
      actorUserId: req.user?.id || null,
      reason: req.body?.reason || null,
      requestIp: req.ip || null,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
    });
    res.json({ withdrawal });
  } catch (err) { next(err); }
});
// Phase 6: restaurant conversion history.
router.get('/super/oxsteed-credit/restaurant-conversions', requireAdmin, requirePermission('view_financials'), async (req, res, next) => {
  try {
    const conversions = await oxsteedCreditRestaurantConversionService.listRestaurantConversions({
      customerId: req.query.customerId || req.query.customer_id || null,
      restaurantId: req.query.restaurantId || req.query.restaurant_id || null,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ conversions });
  } catch (err) { next(err); }
});
// Phase 6: fee schedule (gap 12). Reads are plain; updates are audited.
router.get('/super/oxsteed-credit/fee-schedule', requireAdmin, requirePermission('view_financials'), async (req, res, next) => {
  try {
    const schedule = await oxsteedCreditFeeScheduleService.listFeeSchedule();
    res.set('Cache-Control','private, no-store');
    res.json({ schedule:schedule.map(oxsteedCreditFeeScheduleService.publicFeeRow),creatableCurrencies:oxsteedCreditFeeScheduleService.creatableFeeCurrencies(schedule) });
  } catch (err) { next(err); }
});
// Quote the effective canonical schedule, not the draft or dormant fees.
router.get('/super/oxsteed-credit/fee-schedule/quote',requireAdmin,rejectImpersonated,requirePermission('view_financials'),async(req,res,next)=>{
  try{res.set('Cache-Control','private, no-store');const operationType=String(req.query.operationType||'');
    if(operationType!=='transfer')throw new AppError('This schedule is not connected to this operation',400,'credit_fee_operation_invalid');
    const quote=await oxsteedCreditFeeScheduleService.quoteFee({operationType,currencyCode:String(req.query.currencyCode||''),amountCents:req.query.amountCents});
    res.json({quote});
  }catch(err){next(err);}
});
// A preview is read-only. A missing supported currency creates no rate
// until a distinct checker approves the exact submitted draft.
router.post('/super/oxsteed-credit/fee-schedule/draft-preview',requireAdmin,rejectImpersonated,requirePermission('manage_financials'),creditAdminMutationLimiter,async(req,res,next)=>{
  try{res.set('Cache-Control','private, no-store');res.json(await oxsteedCreditFeeScheduleService.previewNewFeeChange(pool,req.body||{}));}catch(err){next(err);}
});
router.post('/super/oxsteed-credit/fee-schedule/drafts',requireAdmin,rejectImpersonated,requirePermission('manage_financials'),creditAdminMutationLimiter,async(req,res,next)=>{
  try{
    const change=await oxsteedCreditFeeScheduleService.prepareNewFeeChange(pool,req.body||{});
    const reason=typeof req.body?.reason==='string'?req.body.reason.trim():'';
    if(!reason||reason.length>500)throw new AppError('Pricing change reason is required',400,'credit_fee_terms_invalid');
    await verifyStepupChallenge({challengeId:req.body?.stepupChallengeId,actorUserId:req.user?.id||null,actionType:'pending_action_request',code:req.body?.stepupCode});
    const result=await requestPendingAction({actionType:'credit_fee_schedule_update',payload:{...change,reason},requestedBy:req.user?.id||null,idempotencyKey:req.get('Idempotency-Key'),requestIp:req.ip||null,correlationId:req.correlationId||req.get('X-Request-ID')||null});
    sendPendingActionResult(res,result,200);
  }catch(err){next(err);}
});
// Phase 6: fee schedule (gap 12). Reads are plain; updates are audited.
// Phase 7 (gap 9): updates queue as pending actions for checker approval;
// fee schedule changes have no amount, so they always need dual approval.
router.put('/super/oxsteed-credit/fee-schedule/:id', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, async (req, res, next) => {
  try {
    // Fast 404 for the maker when the row does not exist.
    const schedule = await oxsteedCreditFeeScheduleService.listFeeSchedule();
    const row=schedule.find(row=>String(row.id)===String(req.params.id));
    if (!row) {
      throw new AppError('Fee schedule row was not found', 404, 'credit_fee_schedule_not_found');
    }
    const change=oxsteedCreditFeeScheduleService.prepareFeeChange(row,{
      fixedCents:req.body?.fixedCents??req.body?.fixed_cents,
      percentageBps:req.body?.percentageBps??req.body?.percentage_bps,
      minFeeCents:req.body?.minFeeCents??req.body?.min_fee_cents,
      maxFeeCents:req.body?.maxFeeCents!==undefined?req.body.maxFeeCents:req.body?.max_fee_cents,
      isActive:req.body?.isActive??req.body?.is_active,
      expectedVersion:req.body?.expectedVersion,
    });
    // Domain 6 finding 5 (2026-11-13): this dedicated maker route called
    // requestPendingAction directly, bypassing the maker step-up choke
    // point. Verify a fresh pending_action_request step-up first. Fee
    // schedule changes carry no single amount, so the challenge is
    // unbound (the documented agent_job_cancel exception); the checker
    // half still requires a distinct second admin's TOTP.
    await verifyStepupChallenge({
      challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
      actorUserId: req.user?.id || null,
      actionType: 'pending_action_request',
      code: req.body?.stepupCode || req.body?.stepup_code,
    });
    const result = await requestPendingAction({
      actionType: 'credit_fee_schedule_update',
      payload: {
        id: req.params.id,
        ...change,
        reason: req.body?.reason || 'Fee schedule updated',
      },
      requestedBy: req.user?.id || null,
      idempotencyKey: req.get('Idempotency-Key') || req.body?.idempotencyKey || req.body?.idempotency_key,
      requestIp: req.ip || null,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
    });
    sendPendingActionResult(res, result, 200);
  } catch (err) { next(err); }
});

// Phase 8: reserve policies (gap 2). Reads are plain; updates queue as
// pending actions for checker approval (amount-less, so always dual).
router.get('/super/oxsteed-credit/reserve-policies', requireAdmin, requirePermission('view_financials'), async (req, res, next) => {
  try {
    const policies = await oxsteedCreditReserveService.listReservePolicies(pool, {
      currencyCode: req.query.currencyCode || req.query.currency_code || null,
      partnerId: req.query.partnerId || req.query.partner_id || null,
    });
    res.json({ policies });
  } catch (err) { next(err); }
});
router.put('/super/oxsteed-credit/reserve-policies', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, async (req, res, next) => {
  try {
    // Reject bad input with 400 before queueing: the checker must only ever
    // see a valid payload. The executor re-validates at execution time.
    const normalized = oxsteedCreditReserveService.validateReservePolicyInput({
      partnerId: req.body?.partnerId ?? req.body?.partner_id ?? null,
      currencyCode: req.body?.currencyCode ?? req.body?.currency_code,
      ratioBps: req.body?.ratioBps ?? req.body?.ratio_bps,
      floorCents: req.body?.floorCents ?? req.body?.floor_cents,
    });
    // Domain 6 finding 5 (2026-11-13): maker step-up, as on the
    // fee-schedule route above. Reserve policy changes carry no single
    // amount, so the pending_action_request challenge is unbound (the
    // documented agent_job_cancel exception).
    await verifyStepupChallenge({
      challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
      actorUserId: req.user?.id || null,
      actionType: 'pending_action_request',
      code: req.body?.stepupCode || req.body?.stepup_code,
    });
    const result = await requestPendingAction({
      actionType: 'credit_reserve_policy_update',
      payload: {
        partnerId: normalized.partnerId,
        currencyCode: normalized.currencyCode,
        ratioBps: normalized.ratioBps,
        floorCents: normalized.floorCents,
        reason: req.body?.reason || 'Reserve policy updated',
      },
      requestedBy: req.user?.id || null,
      idempotencyKey: req.get('Idempotency-Key') || req.body?.idempotencyKey || req.body?.idempotency_key,
      requestIp: req.ip || null,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
    });
    sendPendingActionResult(res, result, 200);
  } catch (err) { next(err); }
});

// Restaurant conversion allowlist (from_restaurant direction). Reads are
// plain; updates queue as pending actions for checker approval
// (amount-less, so always dual). The to_restaurant direction is gated on an
// active credit-partner row via the existing partner-status transition.
router.get('/super/oxsteed-credit/restaurant-conversion-policies', requireAdmin, requirePermission('view_financials'), async (req, res, next) => {
  try {
    const policies = await oxsteedCreditRestaurantConversionPolicyService.listConversionPolicies(pool, {
      restaurantId: req.query.restaurantId || req.query.restaurant_id || null,
    });
    res.json({ policies });
  } catch (err) { next(err); }
});
router.put('/super/oxsteed-credit/restaurant-conversion-policies', requireAdmin, rejectImpersonated, requirePermission('manage_financials'), creditAdminMutationLimiter, async (req, res, next) => {
  try {
    // Reject bad input with 400 before queueing: the checker must only ever
    // see a valid payload. The executor re-validates at execution time.
    const normalized = oxsteedCreditRestaurantConversionPolicyService.validateConversionPolicyInput({
      restaurantId: req.body?.restaurantId ?? req.body?.restaurant_id,
      allowRestaurantToOxsteed: req.body?.allowRestaurantToOxsteed ?? req.body?.allow_restaurant_to_oxsteed,
    });
    // Domain 6 finding 5 (2026-11-13): maker step-up, as on the
    // fee-schedule route above. Conversion policy changes carry no single
    // amount, so the pending_action_request challenge is unbound (the
    // documented agent_job_cancel exception).
    await verifyStepupChallenge({
      challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
      actorUserId: req.user?.id || null,
      actionType: 'pending_action_request',
      code: req.body?.stepupCode || req.body?.stepup_code,
    });
    const result = await requestPendingAction({
      actionType: 'credit_restaurant_conversion_policy_update',
      payload: {
        restaurantId: normalized.restaurantId,
        allowRestaurantToOxsteed: normalized.allowRestaurantToOxsteed,
        reason: req.body?.reason || 'Restaurant conversion policy updated',
      },
      requestedBy: req.user?.id || null,
      idempotencyKey: req.get('Idempotency-Key') || req.body?.idempotencyKey || req.body?.idempotency_key,
      requestIp: req.ip || null,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
    });
    sendPendingActionResult(res, result, 200);
  } catch (err) { next(err); }
});

// User-action audit log - super-admin or admins with view_audit_log grant.
// E05: region-scoped server-side (fail closed) via loadAssignedRegions.
router.get(
  '/super/audit-log/user-actions',
  requireAdmin,
  requirePermission('view_audit_log'),
  loadAssignedRegions,
  auditCtrl.listUserActions
);
router.get(
  '/super/audit-log/user-actions/export',
  requireAdmin,
  requirePermission('view_audit_log'),
  strictLimiter,
  loadAssignedRegions,
  auditCtrl.exportUserActions
);

// ══════════════════════════════════════════════════════════════
// ADMIN → USER LIVE MESSAGING (super-admin only)
// ══════════════════════════════════════════════════════════════

// Legacy single-send endpoint (kept for UserDetail.jsx compatibility)
router.post('/super/users/:userId/message', requireAdmin, rejectImpersonated, requirePermission('message_users'), superCtrl.sendAdminMessage);

// Full messaging inbox (all admins with message_users permission, super bypasses)
router.get('/messages/recipients',                requireAdmin, requirePermission('message_users'), adminMsgCtrl.searchRecipients);
router.get('/messages/conversations',             requireAdmin, requirePermission('message_users'), adminMsgCtrl.listConversations);
router.get('/messages/conversations/:userId',     requireAdmin, requirePermission('message_users'), adminMsgCtrl.getThread);
router.post('/messages/conversations/:userId/send', requireAdmin, rejectImpersonated, requirePermission('message_users'), adminMsgCtrl.send);

// ══════════════════════════════════════════════════════════════
// SKILLS & CATEGORIES LOOKUP MANAGEMENT (admin + super_admin)
// ══════════════════════════════════════════════════════════════
const pool = require('../db');
const { logAdminAction } = require('../services/auditService');

// GET /api/admin/skills-lookup?q=&category=&limit=50&offset=0
router.get('/skills-lookup', requireAdmin, requirePermission('manage_operations'), async (req, res) => {
  try {
    const { q = '', category = '', limit = 50, offset = 0 } = req.query;
    const limitN  = Math.min(Math.max(1, parseInt(limit)  || 50), 200);
    const offsetN = Math.min(1_000_000, Math.max(0, parseInt(offset, 10) || 0));
    const result = await pool.query(
      `SELECT id, name, category, is_active
         FROM skills_lookup
        WHERE ($1 = '' OR name ILIKE $2)
          AND ($3 = '' OR category ILIKE $4)
        ORDER BY category, name
        LIMIT $5 OFFSET $6`,
      [q, `%${q}%`, category, `%${category}%`, limitN, offsetN]
    );
    const countRes = await pool.query(
      `SELECT COUNT(*) FROM skills_lookup
        WHERE ($1 = '' OR name ILIKE $2) AND ($3 = '' OR category ILIKE $4)`,
      [q, `%${q}%`, category, `%${category}%`]
    );
    res.json({ skills: result.rows, total: parseInt(countRes.rows[0].count) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch skills lookup' });
  }
});

// GET /api/admin/skills-lookup/categories
router.get('/skills-lookup/categories', requireAdmin, requirePermission('manage_operations'), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT DISTINCT category FROM skills_lookup
        WHERE category IS NOT NULL ORDER BY category`
    );
    res.json({ categories: result.rows.map(r => r.category) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch categories' });
  }
});

// POST /api/admin/skills-lookup
router.post('/skills-lookup', requireAdmin, rejectImpersonated, requirePermission('manage_operations'), async (req, res) => {
  try {
    const { name, category, is_active = true } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'name is required' });
    const result = await pool.query(
      `INSERT INTO skills_lookup (name, category, is_active)
       VALUES ($1, $2, $3)
       ON CONFLICT (name) DO UPDATE SET category = $2, is_active = $3, updated_at = NOW()
       RETURNING *`,
      [name.trim(), category?.trim() || null, is_active]
    ).catch(async () => {
      // updated_at may not exist - try without it
      return pool.query(
        `INSERT INTO skills_lookup (name, category, is_active)
         VALUES ($1, $2, $3)
         ON CONFLICT (name) DO UPDATE SET category = $2, is_active = $3
         RETURNING *`,
        [name.trim(), category?.trim() || null, is_active]
      );
    });
    res.status(201).json({ skill: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: 'Failed to create skill' });
  }
});

// PUT /api/admin/skills-lookup/:id
router.put('/skills-lookup/:id', requireAdmin, rejectImpersonated, requirePermission('manage_operations'), async (req, res) => {
  try {
    const { name, category, is_active } = req.body;
    const result = await pool.query(
      `UPDATE skills_lookup
          SET name      = COALESCE($1, name),
              category  = COALESCE($2, category),
              is_active = COALESCE($3, is_active)
        WHERE id = $4
        RETURNING *`,
      [name?.trim() || null, category?.trim() || null, is_active ?? null, req.params.id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Skill not found' });
    res.json({ skill: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update skill' });
  }
});

// DELETE /api/admin/skills-lookup/:id  - soft delete (sets is_active=false)
// ?hard=true is a permanent hard delete - super-admin only
router.delete('/skills-lookup/:id', requireAdmin, rejectImpersonated, requirePermission('manage_operations'), async (req, res) => {
  try {
    const { hard } = req.query;
    let result;
    if (hard === 'true') {
      if (!req.isSuper) {
        return res.status(403).json({ error: 'Hard delete requires super-admin access.' });
      }
      result = await pool.query(
        `DELETE FROM skills_lookup WHERE id = $1 RETURNING id`, [req.params.id]
      );
    } else {
      result = await pool.query(
        `UPDATE skills_lookup SET is_active = false WHERE id = $1 RETURNING id`, [req.params.id]
      );
    }
    if (!result.rows.length) return res.status(404).json({ error: 'Skill not found' });
    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete skill' });
  }
});


// ─── Licenses Lookup CRUD ─────────────────────────────────────────────────
// Mirrors the skills-lookup block exactly for licenses_lookup table.

// GET /api/admin/licenses-lookup?q=&category=&limit=50&offset=0
router.get('/licenses-lookup', requireAdmin, requirePermission('manage_operations'), async (req, res) => {
  try {
    const { q = '', category = '', limit = 50, offset = 0 } = req.query;
    const limitN  = Math.min(Math.max(1, parseInt(limit)  || 50), 200);
    const offsetN = Math.min(1_000_000, Math.max(0, parseInt(offset, 10) || 0));
    const result = await pool.query(
      `SELECT id, name, category, is_active
         FROM licenses_lookup
        WHERE ($1 = '' OR name ILIKE $2)
          AND ($3 = '' OR category = $3)
        ORDER BY name
        LIMIT $4 OFFSET $5`,
      [q, `%${q}%`, category, limitN, offsetN]
    );
    const count = await pool.query(
      `SELECT COUNT(*) FROM licenses_lookup
        WHERE ($1 = '' OR name ILIKE $2)
          AND ($3 = '' OR category = $3)`,
      [q, `%${q}%`, category]
    );
    res.json({ licenses: result.rows, total: parseInt(count.rows[0].count) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch licenses' });
  }
});

// GET /api/admin/licenses-lookup/categories
router.get('/licenses-lookup/categories', requireAdmin, requirePermission('manage_operations'), async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT DISTINCT category FROM licenses_lookup
        WHERE category IS NOT NULL
        ORDER BY category`
    );
    res.json({ categories: rows.map(r => r.category) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch license categories' });
  }
});

// POST /api/admin/licenses-lookup
router.post('/licenses-lookup', requireAdmin, rejectImpersonated, requirePermission('manage_operations'), async (req, res) => {
  try {
    const { name, category, is_active = true } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'name is required' });
    let result;
    try {
      result = await pool.query(
        `INSERT INTO licenses_lookup (name, category, is_active)
         VALUES ($1, $2, $3) RETURNING *`,
        [name.trim(), category?.trim() || null, is_active]
      );
    } catch (e) {
      if (e.code === '23505') return res.status(409).json({ error: 'License name already exists' });
      throw e;
    }
    // ADM-211: license mutations are audited.
    await logAdminAction({
      adminId: req.user?.id,
      action: 'license_create',
      targetType: 'license',
      targetKey: String(result.rows[0].id),
      description: `Created license "${result.rows[0].name}"`,
      after: result.rows[0],
      req,
    });
    res.status(201).json({ license: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: 'Failed to create license' });
  }
});

// PUT /api/admin/licenses-lookup/:id
router.put('/licenses-lookup/:id', requireAdmin, rejectImpersonated, requirePermission('manage_operations'), async (req, res) => {
  try {
    const { name, category, is_active } = req.body;
    // ADM-211: capture the before-state for the audit entry.
    const beforeResult = await pool.query(
      `SELECT id, name, category, is_active FROM licenses_lookup WHERE id = $1`,
      [req.params.id]
    );
    if (!beforeResult.rows.length) return res.status(404).json({ error: 'License not found' });
    const result = await pool.query(
      `UPDATE licenses_lookup
          SET name      = COALESCE($1, name),
              category  = COALESCE($2, category),
              is_active = COALESCE($3, is_active)
        WHERE id = $4
        RETURNING *`,
      [name?.trim() || null, category?.trim() || null, is_active ?? null, req.params.id]
    );
    // ADM-211: license mutations are audited.
    await logAdminAction({
      adminId: req.user?.id,
      action: 'license_update',
      targetType: 'license',
      targetKey: String(req.params.id),
      description: `Updated license "${result.rows[0].name}"`,
      before: beforeResult.rows[0],
      after: result.rows[0],
      req,
    });
    res.json({ license: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update license' });
  }
});

// DELETE /api/admin/licenses-lookup/:id  - soft delete (sets is_active=false)
// ?hard=true is a permanent hard delete - super-admin only
router.delete('/licenses-lookup/:id', requireAdmin, rejectImpersonated, requirePermission('manage_operations'), async (req, res) => {
  try {
    const { hard } = req.query;
    // ADM-211: capture the before-state for the audit entry.
    const beforeResult = await pool.query(
      `SELECT id, name, category, is_active FROM licenses_lookup WHERE id = $1`,
      [req.params.id]
    );
    if (!beforeResult.rows.length) return res.status(404).json({ error: 'License not found' });
    let result;
    if (hard === 'true') {
      if (!req.isSuper) {
        return res.status(403).json({ error: 'Hard delete requires super-admin access.' });
      }
      result = await pool.query(
        `DELETE FROM licenses_lookup WHERE id = $1 RETURNING id`, [req.params.id]
      );
    } else {
      result = await pool.query(
        `UPDATE licenses_lookup SET is_active = false WHERE id = $1 RETURNING id`, [req.params.id]
      );
    }
    if (!result.rows.length) return res.status(404).json({ error: 'License not found' });
    // ADM-211: license mutations are audited.
    await logAdminAction({
      adminId: req.user?.id,
      action: hard === 'true' ? 'license_hard_delete' : 'license_soft_delete',
      targetType: 'license',
      targetKey: String(req.params.id),
      description: `${hard === 'true' ? 'Hard-deleted' : 'Soft-deleted'} license "${beforeResult.rows[0].name}"`,
      before: beforeResult.rows[0],
      after: hard === 'true' ? { deleted: true } : { is_active: false },
      req,
    });
    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete license' });
  }
});

// ── Admin self-service settings ("My Settings" page) ────────────────────────
router.get('/settings/me', requireAdmin, selfSettingsCtrl.getMyProfile);
router.get('/settings/me/sessions', requireAdmin, selfSettingsCtrl.listMySessions);
router.delete('/settings/me/sessions/:sessionId', requireAdmin, rejectImpersonated, selfSettingsCtrl.revokeMySession);
router.get('/settings/me/notifications', requireAdmin, selfSettingsCtrl.getMyNotificationPrefs);
router.put('/settings/me/notifications', requireAdmin, rejectImpersonated, selfSettingsCtrl.updateMyNotificationPrefs);
// Analytics platform, Phase 2 Item 9: per-admin metric threshold alert rules.
router.get('/settings/me/metric-alert-rules', requireAdmin, selfSettingsCtrl.listMetricAlertRules);
router.get('/settings/me/metric-alert-rules/:ruleId/history', requireAdmin, selfSettingsCtrl.getMetricAlertHistory);
router.post('/settings/me/metric-alert-rules', requireAdmin, rejectImpersonated, selfSettingsCtrl.createMetricAlertRule);
router.put('/settings/me/metric-alert-rules/:ruleId', requireAdmin, rejectImpersonated, selfSettingsCtrl.updateMetricAlertRule);
router.delete('/settings/me/metric-alert-rules/:ruleId', requireAdmin, rejectImpersonated, selfSettingsCtrl.deleteMetricAlertRule);
// Analytics platform, Phase 3 Item 11: structured query builder over the
// governed metrics registry (read-only; every execution is audit-logged).
const analyticsQueryCtrl = require('../controllers/analyticsQueryController');
router.get('/analytics/query-builder/meta', requireAdmin, analyticsQueryCtrl.getMeta);
router.get('/analytics/governed-kpis', requireAdmin, analyticsQueryCtrl.getGovernedKpis);
router.get('/analytics/query-builder/history', requireAdmin, analyticsQueryCtrl.getHistory);
router.post('/analytics/query-builder/run', requireAdmin, rejectImpersonated, analyticsQueryCtrl.runQuery);
router.post('/analytics/query-builder/nl-parse', requireAdmin, rejectImpersonated, analyticsQueryCtrl.parseNl);
router.get('/analytics/query-builder/trend', requireAdmin, analyticsQueryCtrl.getTrend);
router.get('/analytics/snapshots/runs', requireSuperAdmin, analyticsQueryCtrl.listSnapshotRuns);
router.post('/analytics/snapshots/backfill', requireSuperAdmin, rejectImpersonated, analyticsQueryCtrl.startSnapshotBackfill);
router.get('/settings/me/api-keys', requireAdmin, selfSettingsCtrl.listMyApiKeys);
router.post('/settings/me/api-keys', requireAdmin, rejectImpersonated, selfSettingsCtrl.createMyApiKey);
router.delete('/settings/me/api-keys/:keyId', requireAdmin, rejectImpersonated, selfSettingsCtrl.revokeMyApiKey);
router.get('/settings/me/tabs', requireAdmin, selfSettingsCtrl.getMyTabPrefs);
router.put('/settings/me/tabs', requireAdmin, rejectImpersonated, selfSettingsCtrl.updateMyTabPrefs);

module.exports = router;
