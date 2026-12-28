'use strict';

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const ctrl = require('../controllers/adminLenderController');

const router = express.Router();

router.get('/commitments/:commitmentId/proof', authenticate, requireAdmin, requirePermission('review_lender_participation'), require('../services/lender/proofDownloadService').downloadProof);
router.get('/oversight', authenticate, requireAdmin, requirePermission('review_lender_participation'), ctrl.getOversight);
router.get('/audit', authenticate, requireAdmin, requirePermission('review_lender_participation'), ctrl.listAudit);
router.get('/payout-sweep-failures', authenticate, requireAdmin, requirePermission('review_lender_participation'), ctrl.listPayoutSweepFailures);
router.get('/lenders', authenticate, requireAdmin, requirePermission('review_lender_participation'), ctrl.listLenders);

router.post('/invites', authenticate, requireAdmin, requirePermission('review_lender_participation'), rejectImpersonated, ctrl.proposeInvite);
router.post('/invites/:id/approve-send', authenticate, requireAdmin, requirePermission('review_lender_participation'), rejectImpersonated, ctrl.approveInviteSend);
router.post('/invites/:id/revoke', authenticate, requireAdmin, requirePermission('review_lender_participation'), rejectImpersonated, ctrl.revokeInvite);

router.post('/raises', authenticate, requireAdmin, requirePermission('review_lender_raises'), rejectImpersonated, ctrl.createRaise);
router.post('/raises/:id/submit-open', authenticate, requireAdmin, requirePermission('review_lender_raises'), rejectImpersonated, ctrl.submitRaiseOpen);
router.post('/raises/:id/approve-open', authenticate, requireAdmin, requirePermission('review_lender_raises'), rejectImpersonated, ctrl.approveRaiseOpen);
router.post('/raises/:id/close', authenticate, requireAdmin, requirePermission('review_lender_raises'), rejectImpersonated, ctrl.closeRaise);

router.post('/commitments/:commitmentId/confirm-proof', authenticate, requireAdmin, requirePermission('review_lender_funding'), rejectImpersonated, ctrl.confirmProofFunding);
router.post('/payouts/:scheduledPayoutId/queue-release', authenticate, requireAdmin, requirePermission('review_lender_payouts'), rejectImpersonated, ctrl.queuePayout);
router.post('/payout-releases/:releaseId/approve', authenticate, requireAdmin, requirePermission('review_lender_payouts'), rejectImpersonated, ctrl.approvePayout);

router.post('/withdrawals/:withdrawalId/approve', authenticate, requireAdmin, requirePermission('review_lender_withdrawals'), rejectImpersonated, ctrl.approveWithdrawal);
router.post('/commitments/:commitmentId/reject-proof', authenticate, requireAdmin, requirePermission('review_lender_funding'), rejectImpersonated, ctrl.rejectProofFunding);
router.post('/payout-releases/:releaseId/reject', authenticate, requireAdmin, requirePermission('review_lender_payouts'), rejectImpersonated, ctrl.rejectPayout);
router.post('/withdrawals/:withdrawalId/reject', authenticate, requireAdmin, requirePermission('review_lender_withdrawals'), rejectImpersonated, ctrl.rejectWithdrawal);

module.exports = router;