'use strict';

// Slice C item 33 (Q11): queue oversight routes.
//
// Mounted at /api/admin/queues (see server/index.js). Every route
// requires an authenticated admin with the manage_operations grant.
// Compliance closes additionally require a super-admin actor plus a
// fresh step-up challenge (enforced in the controller/service,
// mirroring the dedicated compliance route under ADM-020).

const express = require('express');
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');
const queueClosureController = require('../controllers/queueClosureController');

const router = express.Router();

router.use(requireAdmin, requirePermission('manage_operations'));

router.get('/:queue', queueClosureController.listQueue);
router.get('/:queue/:id/checklist', queueClosureController.getChecklist);
router.post('/:queue/:id/close', queueClosureController.closeItem);
router.post('/:queue/:id/reopen', queueClosureController.reopenItem);
router.post('/:queue/:id/reassign', queueClosureController.reassignItem);
router.post('/:queue/:id/escalate', queueClosureController.escalateItem);
router.post('/:queue/:id/verify', queueClosureController.verifyIncident);

module.exports = router;
