const express = require('express');
const router = express.Router();
const adminConsultingController = require('../controllers/adminConsultingController');
const deliverableController = require('../controllers/consultantDeliverableController');
const changeController = require('../controllers/consultantChangeController');
const confidentialityController = require('../controllers/consultantConfidentialityController');
const closeoutController = require('../controllers/consultantCloseoutController');
const { authenticate } = require('../middleware/auth');
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');

const auth = [authenticate, requireAdmin];
// ADM-039: consulting writes mutate schedules, sessions, and assignments.
// They require the manage_operations grant (same grant already used for the
// invoice/package writes below). Reads stay grant-free.
const writeAuth = [...auth, requirePermission('manage_operations')];

// Dashboard & stats
router.get('/dashboard-stats', ...auth, adminConsultingController.getEnhancedDashboardStats);

// Requests management
router.get('/requests', ...auth, adminConsultingController.getConsultingRequests);
router.post('/requests/create', ...writeAuth, adminConsultingController.createSessionManually);
router.patch('/requests/:id/status', ...writeAuth, adminConsultingController.updateRequestStatusById);

// Consultant assignment
router.post('/assign', ...writeAuth, adminConsultingController.assignConsultantToRequest);
router.get('/consultants', ...auth, adminConsultingController.getAvailableConsultants);

// Invoices & packages
// T25-F01: invoice generation creates records (write), so it requires the
// operations write grant, not the read-only view_financials.
router.post('/invoices/generate', ...auth, requirePermission('manage_operations'), adminConsultingController.generateInvoice);
router.post('/invoices/generate-manual', ...auth, requirePermission('manage_operations'), adminConsultingController.generateManualInvoice);
router.post('/invoices/:invoiceId/send', ...auth, rejectImpersonated, requirePermission('manage_operations'), adminConsultingController.sendDraftInvoice);
router.patch('/invoices/:invoiceId/mark-paid', ...auth, requirePermission('manage_operations'), adminConsultingController.markInvoicePaid);
router.post('/invoices/:invoiceId/approve-mark-paid', ...auth, requirePermission('manage_operations'), adminConsultingController.approveMarkPaid);
router.get('/invoices/:invoiceId/download', ...auth, requirePermission('view_financials'), adminConsultingController.downloadInvoice);
router.get('/invoices', ...auth, requirePermission('view_financials'), adminConsultingController.listInvoices);
router.get('/purchases', ...auth, requirePermission('view_financials'), adminConsultingController.listPurchases);
router.get('/payments', ...auth, requirePermission('view_financials'), adminConsultingController.listPayments);
// G10-1 manual settlement leg (D-1449): session payouts are settled only
// by a two-approver mark-paid. Writes need manage_operations and reject
// impersonated sessions (money mutations); the list is a financial read.
router.get('/session-payouts', ...auth, requirePermission('view_financials'), adminConsultingController.listSessionPayouts);
// D-1451: sessions whose payment completed after the session have no payout
// row; an admin lists them and backfills the payable (a money-record write,
// so manage_operations and no impersonation). Settlement is still the
// two-approver mark-paid below.
router.get('/session-payouts/missing', ...auth, requirePermission('view_financials'), adminConsultingController.listMissingSessionPayouts);
router.post('/sessions/:sessionId/payout-backfill', ...auth, rejectImpersonated, requirePermission('manage_operations'), adminConsultingController.backfillSessionPayout);
router.post('/session-payouts/:payoutId/approve-mark-paid', ...auth, rejectImpersonated, requirePermission('manage_operations'), adminConsultingController.approveSessionPayoutMarkPaid);
router.patch('/session-payouts/:payoutId/mark-paid', ...auth, rejectImpersonated, requirePermission('manage_operations'), adminConsultingController.markSessionPayoutPaid);
// D-2066: voiding a pending payable and clearing a refund-review hold
// are money-record writes with the same discipline: manage_operations,
// no impersonation, reason and audit enforced in the controller.
router.post('/session-payouts/:payoutId/void', ...auth, rejectImpersonated, requirePermission('manage_operations'), adminConsultingController.voidSessionPayout);
router.post('/session-payouts/:payoutId/clear-refund-review', ...auth, rejectImpersonated, requirePermission('manage_operations'), adminConsultingController.clearSessionPayoutRefundReview);
// T25-F01: package changes alter what customers pay; require the grant.
router.patch('/packages/:id', ...auth, requirePermission('manage_operations'), adminConsultingController.updatePackage);

// Sessions management
router.get('/sessions', ...auth, adminConsultingController.listSessions);
router.post('/sessions/create', ...writeAuth, adminConsultingController.createSessionManually);
router.get('/sessions/:id', ...auth, adminConsultingController.getSessionDetail);
router.patch('/sessions/:id', ...writeAuth, adminConsultingController.updateSessionDetails);
// F9/D-2066: cancellation is a dedicated endpoint (mirror, notices,
// payable void, audit). The generic status PATCH refuses 'cancelled'.
router.post('/sessions/:id/cancel', ...auth, rejectImpersonated, requirePermission('manage_operations'), adminConsultingController.cancelSession);
router.patch('/sessions/:sessionId/complete', ...writeAuth, adminConsultingController.completeSession);
router.patch('/sessions/:sessionId/no-show', ...writeAuth, adminConsultingController.markNoShow);
// Group 10 Slice E (526-530): admin read of the milestone board.
router.get('/sessions/:sessionId/deliverables', ...auth, deliverableController.listDeliverables);
// Group 10 Slice F (531-535): admin read of change requests and history,
// and admin pause/resume (deciding stays with the parties; an admin
// decides only when the client is the decider).
router.get('/sessions/:sessionId/change-requests', ...auth, changeController.listChangeRequests);
router.post('/sessions/:sessionId/change-requests/:requestId/approve', ...writeAuth, changeController.decideChangeRequest('approved'));
router.post('/sessions/:sessionId/change-requests/:requestId/reject', ...writeAuth, changeController.decideChangeRequest('rejected'));
router.post('/sessions/:sessionId/change-requests/:requestId/withdraw', ...writeAuth, changeController.withdrawChangeRequest);
router.get('/sessions/:sessionId/history', ...auth, changeController.getEngagementHistory);
router.post('/sessions/:sessionId/pause', ...writeAuth, changeController.pauseEngagement);
router.post('/sessions/:sessionId/resume', ...writeAuth, changeController.resumeEngagement);
// Group 10 Slice G (536-540): admin read of participants and
// confidentiality status, admin participant management, document
// sharing changes, and the record export.
router.get('/sessions/:sessionId/participants', ...auth, confidentialityController.listParticipants);
router.post('/sessions/:sessionId/participants', ...writeAuth, confidentialityController.addParticipant);
router.delete('/sessions/:sessionId/participants/:participantId', ...writeAuth, confidentialityController.removeParticipant);
router.get('/sessions/:sessionId/confidentiality', ...auth, confidentialityController.getAcknowledgmentStatus);
router.patch('/sessions/:sessionId/deliverables/:deliverableId/documents/:documentId', ...writeAuth, confidentialityController.updateDocumentSharing);
router.get('/sessions/:sessionId/export', ...auth, confidentialityController.exportEngagementRecord);

// Group 10 Slice H (541-545): close the engagement. The admin reads
// the closeout, confirms on the client's behalf only (the D-115 rule),
// and archives or unarchives a closed engagement.
router.get('/sessions/:sessionId/closeout', ...auth, closeoutController.getCloseout);
router.post('/sessions/:sessionId/closeout/confirm', ...writeAuth, closeoutController.confirmCloseout);
router.post('/sessions/:sessionId/archive', ...writeAuth, closeoutController.archiveEngagement);
router.post('/sessions/:sessionId/unarchive', ...writeAuth, closeoutController.unarchiveEngagement);
router.post('/sessions/:id/send-reminder', ...writeAuth, adminConsultingController.sendSessionReminder);
router.post('/sessions/:id/send-followup', ...writeAuth, adminConsultingController.sendSessionFollowUp);
router.post('/sessions/:id/send-invite', ...writeAuth, adminConsultingController.sendSessionReminder);

module.exports = router;
