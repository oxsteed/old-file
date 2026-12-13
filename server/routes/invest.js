'use strict';

/**
 * OxSteed Invest routes (Track 2), mounted at /api/invest.
 *
 * Every route is authenticated and gated server-side on INVEST_ENABLED
 * (default on); commitment, close, proceeds, and distribution writes
 * additionally require INVEST_COMMITMENTS_ENABLED (also default on
 * since D-752, the live commitment gate; see
 * server/services/invest/flags.js). No live commitment is possible
 * while either gate is turned off (env var or access registry),
 * regardless of UI state.
 *
 * Reviewer routes use the platform pattern (requireAdmin + requirePermission)
 * with a separate permission per authority, so no single grant authorizes
 * both closing and proceeds release, and the publish reviewer pool is
 * distinct from the participation reviewer pool:
 *   review_invest_participation        participation applications
 *   review_invest_opportunity_publish  publish
 *   review_invest_close                closing conditions + approvals + close
 *   review_invest_release_proceeds     proceeds release + distributions
 * Self-approval is additionally refused inside the services (the reviewer
 * cannot be the applicant, the entity representative, or the other closing
 * approver).
 *
 * Money routes also reject impersonated sessions (ADM-040).
 */

const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { requireInvestorParticipationCapability } = require('../middleware/requireAccess');
const { errorHandler } = require('../middleware/errorHandler');
const ctrl = require('../controllers/investController');

const invest = ctrl.requireInvestEnabledMw;
const commitments = ctrl.requireInvestCommitmentsEnabledMw;
const suspended = ctrl.investSuspensionGuard;

// Directory and detail: neutral sort only, no recommendation score.
router.get('/opportunities', authenticate, invest, suspended, ctrl.listOpportunities);
router.post('/opportunities', authenticate, invest, suspended, ctrl.createOpportunity);
router.get('/opportunities/:id', authenticate, invest, suspended, ctrl.getOpportunityDetail);
router.put('/opportunities/:id', authenticate, invest, suspended, ctrl.updateOpportunity);
router.post('/opportunities/:id/submit-for-review', authenticate, invest, suspended, ctrl.submitOpportunity);
router.get('/opportunities/:id/preview', authenticate, invest, suspended, ctrl.getOpportunityPreview);
router.post('/opportunities/:id/agreement-versions', authenticate, invest, suspended, ctrl.createAgreementVersion);
router.get('/opportunities/:id/agreement-versions', authenticate, invest, suspended, ctrl.listAgreementVersions);

// Reviewer: opportunity review and publish (separate authorities).
router.post('/opportunities/:id/review', authenticate, invest, requireAdmin, requirePermission('review_invest_opportunity_publish'), ctrl.reviewOpportunity);
router.post('/opportunities/:id/publish', authenticate, invest, requireAdmin, requirePermission('review_invest_opportunity_publish'), ctrl.publishOpportunity);

// Commit flow: Idempotency-Key required; eligibility rechecked at commit
// inside the settlement service transaction.
router.post('/opportunities/:id/commitments', authenticate, invest, requireInvestorParticipationCapability, commitments, suspended, rejectImpersonated, ctrl.createCommitment);
router.post('/commitments/:id/cancel', authenticate, invest, requireInvestorParticipationCapability, suspended, rejectImpersonated, ctrl.cancelCommitment);
router.get('/commitments/:id', authenticate, invest, requireInvestorParticipationCapability, suspended, ctrl.getCommitment);

// Participation applications.
// Opportunity discovery and participation applications remain customer-safe
// admission flows. They do not grant participation: the commitment routes
// below re-check the explicit investor.participate grant before any protected
// investment action. Keeping the application lifecycle available lets a
// customer express interest without turning a public route into investor
// access or blocking existing customer-first workflows.
router.post('/applications', authenticate, invest, suspended, ctrl.createApplication);
router.get('/applications', authenticate, invest, suspended, ctrl.listApplications);
router.get('/applications/:id', authenticate, invest, suspended, ctrl.getApplication);
router.patch('/applications/:id', authenticate, invest, suspended, ctrl.updateApplication);
router.post('/applications/:id/submit', authenticate, invest, suspended, ctrl.submitApplication);
router.post('/applications/:id/withdraw', authenticate, invest, suspended, ctrl.withdrawApplication);
router.post('/applications/:id/accept-agreement', authenticate, invest, suspended, ctrl.acceptAgreement);
router.post('/applications/:id/review', authenticate, invest, requireAdmin, requirePermission('review_invest_participation'), ctrl.reviewApplication);

// My investments: never a live portfolio market value.
router.get('/me', authenticate, invest, suspended, ctrl.getMyInvestments);

// Reviewer queue (capability-scoped inside the service).
router.get('/review-queue', authenticate, invest, requireAdmin, ctrl.getReviewQueue);

// Closing and proceeds: separate review + execution approvals, and a
// separate authority for proceeds release. The service blocks proceeds
// until closing conditions are approved.
router.post('/opportunities/:id/closing-conditions/approve', authenticate, invest, requireAdmin, requirePermission('review_invest_close'), ctrl.approveClosingConditions);
router.post('/opportunities/:id/closing-approvals', authenticate, invest, requireAdmin, requirePermission('review_invest_close'), ctrl.recordClosingApproval);
router.post('/opportunities/:id/close', authenticate, invest, commitments, requireAdmin, requirePermission('review_invest_close'), rejectImpersonated, ctrl.closeOpportunity);
// Fail-close: the unsuccessful-closing path. A reviewer decision under
// the close-review authority; never the entity representative, never
// self-approval (enforced in the service). It releases holds rather
// than creating positions, so it is deliberately not behind the live
// commitment gate.
router.post('/opportunities/:id/fail-close', authenticate, invest, requireAdmin, requirePermission('review_invest_close'), rejectImpersonated, ctrl.failCloseOpportunity);
// Escrow confirmation: explicit partner input only, under the
// settlement/proceeds authority. Nothing calls this yet; there is no
// partner integration behind it.
router.post('/commitments/:id/escrow-confirmation', authenticate, invest, requireAdmin, requirePermission('review_invest_release_proceeds'), rejectImpersonated, ctrl.recordPartnerEscrowConfirmation);
router.post('/opportunities/:id/release-proceeds', authenticate, invest, commitments, requireAdmin, requirePermission('review_invest_release_proceeds'), rejectImpersonated, ctrl.releaseProceeds);
router.post('/opportunities/:id/distributions', authenticate, invest, commitments, requireAdmin, requirePermission('review_invest_release_proceeds'), rejectImpersonated, ctrl.recordDistribution);

// Q and A, updates, amendments, documents.
router.post('/opportunities/:id/questions', authenticate, invest, suspended, ctrl.askQuestion);
router.get('/opportunities/:id/questions', authenticate, invest, suspended, ctrl.listQuestions);
router.post('/opportunities/:id/questions/:questionId/answer', authenticate, invest, suspended, ctrl.answerQuestion);
router.post('/opportunities/:id/updates', authenticate, invest, suspended, ctrl.createUpdate);
router.get('/opportunities/:id/updates', authenticate, invest, suspended, ctrl.listUpdates);
router.post('/opportunities/:id/updates/:updateId/publish', authenticate, invest, suspended, ctrl.publishUpdate);
router.post('/opportunities/:id/amendments', authenticate, invest, suspended, ctrl.createAmendment);
router.get('/opportunities/:id/amendments', authenticate, invest, suspended, ctrl.listAmendments);
router.post('/opportunities/:id/amendments/:amendmentId/propose', authenticate, invest, suspended, ctrl.proposeAmendment);
router.post('/opportunities/:id/amendments/:amendmentId/reconfirm', authenticate, invest, suspended, ctrl.reconfirmAmendment);
// Amendment review: the ONLY path to `effective`. A reviewer under the
// opportunity-review authority; never the entity representative, never
// self-approval (enforced in the service).
router.post('/amendments/:id/effective', authenticate, invest, requireAdmin, requirePermission('review_invest_opportunity_publish'), ctrl.reviewAmendment('effective'));
router.post('/amendments/:id/reject', authenticate, invest, requireAdmin, requirePermission('review_invest_opportunity_publish'), ctrl.reviewAmendment('rejected'));
router.post('/opportunities/:id/documents', authenticate, invest, suspended, ctrl.createDocument);
router.get('/opportunities/:id/documents', authenticate, invest, suspended, ctrl.listDocuments);
router.get('/documents/:id', authenticate, invest, suspended, ctrl.getDocument);

// Support tied to an investment or opportunity (same support_tickets
// surface as POST /api/support-reports, linked by metadata).
router.post('/support-requests', authenticate, invest, suspended, ctrl.createSupportRequest);
router.get('/support-requests', authenticate, invest, suspended, ctrl.listSupportRequests);

// Route-local JSON error handler for consistent API responses when this
// router is mounted without the global server error handler (tests).
router.use(errorHandler);

module.exports = router;
