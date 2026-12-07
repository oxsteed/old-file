const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const controller = require('../controllers/consultantNetworkController');
const screeningController = require('../controllers/consultantScreeningController');
const schedulingController = require('../controllers/consultantSchedulingController');
const proposalController = require('../controllers/consultantProposalController');
const deliverableController = require('../controllers/consultantDeliverableController');
const changeController = require('../controllers/consultantChangeController');
const confidentialityController = require('../controllers/consultantConfidentialityController');
const closeoutController = require('../controllers/consultantCloseoutController');
const practiceController = require('../controllers/consultantPracticeController');
const upload = require('../middleware/upload');
const validateFileUpload = require('../middleware/validateFileUpload');

router.get('/profile', authenticate, controller.getMyConsultantProfile);
router.put('/profile', authenticate, rejectImpersonated, controller.upsertMyConsultantProfile);
router.get('/dashboard', authenticate, controller.getMyConsultantDashboard);
router.patch('/referrals/:requestId', authenticate, rejectImpersonated, controller.updateMyReferral);

// Group 10 Slice A (501-510). Group 10 Slice E (G10-39 residual,
// D-1430): the standalone /readiness and /pricing-summary endpoints are
// deleted — zero UI callers; the dashboard payload already embeds both
// (readiness + pricingSummary), and the tests now assert them there.
router.get('/portfolio', authenticate, controller.listMyPortfolio);
router.post('/portfolio', authenticate, rejectImpersonated, controller.createPortfolioItem);
router.put('/portfolio/:itemId', authenticate, rejectImpersonated, controller.updatePortfolioItem);
router.delete('/portfolio/:itemId', authenticate, rejectImpersonated, controller.deletePortfolioItem);
// Group 10 Slice B (511-515): screen inquiries. Screening attaches to
// the business-launch referral (consulting_requests), the inquiry the
// consultant actually receives.
router.get('/inquiry-templates', authenticate, screeningController.listInquiryTemplates);
router.get('/referrals/:requestId/screen', authenticate, screeningController.getReferralScreen);
router.post('/referrals/:requestId/fit', authenticate, rejectImpersonated, screeningController.upsertFitAssessment);
router.post('/referrals/:requestId/conflict', authenticate, rejectImpersonated, screeningController.upsertConflictDeclaration);
router.post('/referrals/:requestId/reply', authenticate, rejectImpersonated, screeningController.replyToReferral);
// Group 10 Slice C (518/520): the consultant's own appointments, with
// open reschedule proposals and attendance, for the dashboard sessions
// section.
router.get('/sessions', authenticate, schedulingController.listMyConsultantSessions);
// Group 10 Slice D (521-525): agree on work. Engagement proposals on the
// referral: the assigned consultant drafts, edits, sends, and withdraws;
// the client reads and decides through the business-launch routes.
router.get('/referrals/:requestId/proposals', authenticate, proposalController.listProposals);
router.post('/referrals/:requestId/proposals', authenticate, rejectImpersonated, proposalController.createProposal);
router.get('/referrals/:requestId/proposals/:proposalId', authenticate, proposalController.getProposal);
router.put('/referrals/:requestId/proposals/:proposalId', authenticate, rejectImpersonated, proposalController.updateProposal);
router.post('/referrals/:requestId/proposals/:proposalId/send', authenticate, rejectImpersonated, proposalController.sendProposal);
router.post('/referrals/:requestId/proposals/:proposalId/withdraw', authenticate, rejectImpersonated, proposalController.withdrawProposal);
// Group 10 Slice E (526-530): deliver work. The milestone board runs on
// consulting_deliverables: start-engagement seeds it from the approved
// proposal, the consultant moves milestones and delivers drafts, and
// documents exchange on a milestone with visibility + signed URLs.
router.post('/referrals/:requestId/start-engagement', authenticate, rejectImpersonated, deliverableController.startEngagement);
router.get('/engagements', authenticate, deliverableController.listMyEngagements);
router.get('/sessions/:sessionId/deliverables', authenticate, deliverableController.listDeliverables);
// Group 10 audit cycle, slice D (G10-C1, item 17): the consultant adds
// a milestone mid-engagement; the board is no longer seed-only.
router.post('/sessions/:sessionId/deliverables', authenticate, rejectImpersonated, deliverableController.addDeliverable);
router.patch('/sessions/:sessionId/deliverables/:deliverableId/status', authenticate, rejectImpersonated, deliverableController.updateDeliverableStatus);
router.post('/sessions/:sessionId/deliverables/:deliverableId/deliver-draft', authenticate, rejectImpersonated, deliverableController.deliverDraft);
router.post('/sessions/:sessionId/deliverables/:deliverableId/documents', authenticate, rejectImpersonated, upload.single('file'), validateFileUpload, deliverableController.attachDocument);
router.get('/sessions/:sessionId/deliverables/:deliverableId/documents', authenticate, deliverableController.listDocuments);
router.get('/documents/:documentId/download', authenticate, deliverableController.downloadDocument);
// Group 10 Slice F (531-535): handle changes. Change requests (scope,
// deadline, fee) with approval and history, plus engagement pause/resume.
router.post('/sessions/:sessionId/change-requests', authenticate, rejectImpersonated, changeController.createChangeRequest);
router.get('/sessions/:sessionId/change-requests', authenticate, changeController.listChangeRequests);
router.post('/sessions/:sessionId/change-requests/:requestId/approve', authenticate, rejectImpersonated, changeController.decideChangeRequest('approved'));
router.post('/sessions/:sessionId/change-requests/:requestId/reject', authenticate, rejectImpersonated, changeController.decideChangeRequest('rejected'));
router.post('/sessions/:sessionId/change-requests/:requestId/withdraw', authenticate, rejectImpersonated, changeController.withdrawChangeRequest);
router.get('/sessions/:sessionId/history', authenticate, changeController.getEngagementHistory);
router.post('/sessions/:sessionId/pause', authenticate, rejectImpersonated, changeController.pauseEngagement);
router.post('/sessions/:sessionId/resume', authenticate, rejectImpersonated, changeController.resumeEngagement);
// Group 10 Slice G (536-540): maintain confidentiality. Participants,
// confidentiality acknowledgment, document sharing, and the record
// export on the engagement session.
router.get('/sessions/:sessionId/participants', authenticate, confidentialityController.listParticipants);
router.post('/sessions/:sessionId/participants', authenticate, rejectImpersonated, confidentialityController.addParticipant);
router.delete('/sessions/:sessionId/participants/:participantId', authenticate, rejectImpersonated, confidentialityController.removeParticipant);
router.get('/sessions/:sessionId/confidentiality', authenticate, confidentialityController.getAcknowledgmentStatus);
router.post('/sessions/:sessionId/confidentiality/acknowledge', authenticate, rejectImpersonated, confidentialityController.acknowledgeConfidentiality);
router.patch('/sessions/:sessionId/deliverables/:deliverableId/documents/:documentId', authenticate, rejectImpersonated, confidentialityController.updateDocumentSharing);
router.get('/sessions/:sessionId/export', authenticate, confidentialityController.exportEngagementRecord);
// Group 10 Slice H (541-545): close the engagement. The final
// deliverable checklist, closeout confirmation, follow-up schedule,
// client feedback request, and archive live here for the consultant.
router.get('/follow-ups', authenticate, closeoutController.listMyFollowUps);
router.get('/sessions/:sessionId/closeout', authenticate, closeoutController.getCloseout);
router.post('/sessions/:sessionId/closeout/confirm', authenticate, rejectImpersonated, closeoutController.confirmCloseout);
router.post('/sessions/:sessionId/follow-ups', authenticate, rejectImpersonated, closeoutController.createFollowUp);
router.patch('/sessions/:sessionId/follow-ups/:followUpId', authenticate, rejectImpersonated, closeoutController.updateFollowUp);
router.post('/sessions/:sessionId/feedback-request', authenticate, rejectImpersonated, closeoutController.requestFeedback);
router.post('/sessions/:sessionId/archive', authenticate, rejectImpersonated, closeoutController.archiveEngagement);
router.post('/sessions/:sessionId/unarchive', authenticate, rejectImpersonated, closeoutController.unarchiveEngagement);

// Group 10 Slice I (546-550): operate the practice. The inquiry
// pipeline report, availability utilization, outstanding deliverables
// view, permitted earnings report, and practice support intake live
// here for the consultant.
router.get('/practice/inquiry-pipeline', authenticate, practiceController.getInquiryPipeline);
router.get('/practice/utilization', authenticate, practiceController.getUtilization);
router.get('/practice/deliverables/outstanding', authenticate, practiceController.getOutstandingDeliverables);
router.get('/practice/earnings', authenticate, practiceController.getEarnings);
router.post('/practice/support', authenticate, rejectImpersonated, practiceController.createSupportIntake);
router.get('/practice/support', authenticate, practiceController.listSupportIntakes);

// Public specialty profile (506). No auth: only approved, active profiles
// are ever returned; anything else 404s.
// Group 10 audit cycle, slice D (G10-40, item 22): the public directory
// the consulting intake page links from. Same gate, same fields as the
// single profile, minus the per-profile portfolio.
router.get('/public', controller.listPublicConsultants);
router.get('/public/:userId', controller.getPublicConsultantProfile);
// Admin profile approval workflow (504). G10-19 (Dec 6 Group 10 audit):
// deciding a profile is a review action, so it needs the
// review_access_requests grant on top of admin (D-1406).
router.get('/admin/profiles', authenticate, requireAdmin, controller.listConsultantProfilesForReview);
router.post('/admin/profiles/:userId/decision', authenticate, requireAdmin, rejectImpersonated, requirePermission('review_access_requests'), controller.decideConsultantProfileApproval);
// G10-8 (D-938, D-963): admin queue for below-floor cut requests.
// G10-A1 (Dec 6 Group 10 audit): deciding a cut is a money decision, so
// it needs the manage_operations grant (D-1408).
router.get('/admin/cut-requests', authenticate, requireAdmin, controller.listPendingCutRequests);
router.post('/admin/cut-requests/:requestId/decision', authenticate, requireAdmin, rejectImpersonated, requirePermission('manage_operations'), controller.decideCutRequest);

module.exports = router;
