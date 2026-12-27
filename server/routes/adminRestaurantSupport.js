'use strict';

const express = require('express');
const router = express.Router();
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const ctrl = require('../controllers/restaurantSupportController');

router.use(requireAdmin, requirePermission('manage_support'), rejectImpersonated);

router.get('/cases', ctrl.adminListCases);
router.get('/cases/:caseId', ctrl.adminGetCase);
router.get('/cases/:caseId/attachments/:attachmentId/download', ctrl.downloadAdminAttachment);
router.post('/cases/:caseId/messages', ctrl.adminAddMessage);
router.post('/cases/:caseId/assign', ctrl.adminAssign);
router.post('/cases/:caseId/escalate', ctrl.adminEscalate);
router.post('/cases/:caseId/deescalate', ctrl.adminDeescalate);
router.post('/cases/:caseId/stepup-challenges/approve-resolution', ctrl.issueApproveResolutionStepupChallenge);
router.post('/cases/:caseId/approve-resolution', ctrl.adminApproveResolution);
router.post('/cases/:caseId/close', ctrl.adminClose);
router.post('/cases/:caseId/reopen', ctrl.adminReopen);
router.get('/metrics', ctrl.adminMetrics);

module.exports = router;
