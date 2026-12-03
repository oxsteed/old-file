'use strict';

/**
 * Access control center admin API, mounted at /api/admin/access-control.
 * Reads and proposals need manage_settings; the second-admin decision on a
 * licensed feature opening needs approve_settings (separation of duties is
 * also enforced in the service with assertDistinctAdmins). Decisions and
 * writes never run under an impersonated session.
 */

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const ctrl = require('../controllers/accessControlController');

const router = express.Router();
const manage = requirePermission('manage_settings');
const approve = requirePermission('approve_settings');

router.use(authenticate, requireAdmin);

router.get('/features', manage, ctrl.listFeatures);
router.get('/features/:key', manage, ctrl.getFeature);
router.post('/features/:key/level', rejectImpersonated, manage, ctrl.setLevel);
router.put('/features/:key/license', rejectImpersonated, manage, ctrl.recordLicense);
router.delete('/features/:key/license', rejectImpersonated, manage, ctrl.removeLicense);
router.post('/features/:key/requires-license', rejectImpersonated, manage, ctrl.markRequiresLicense);
router.post('/features/:key/invites', rejectImpersonated, manage, ctrl.createInvites);

router.post('/changes/:id/approve', rejectImpersonated, approve, ctrl.approveChange);
router.post('/changes/:id/reject', rejectImpersonated, approve, ctrl.rejectChange);
router.post('/changes/:id/cancel', rejectImpersonated, manage, ctrl.cancelChange);

router.get('/invites', manage, ctrl.listInvites);
router.post('/invites/:id/revoke', rejectImpersonated, manage, ctrl.revokeInvite);
router.post('/grants/:id/revoke', rejectImpersonated, manage, ctrl.revokeGrant);

router.get('/requests', manage, ctrl.listRequests);
router.post('/requests/:id/approve', rejectImpersonated, manage, ctrl.approveRequest);
router.post('/requests/:id/deny', rejectImpersonated, manage, ctrl.denyRequest);

router.get('/licenses', manage, ctrl.listLicenses);
router.get('/audit', manage, ctrl.listAudit);

module.exports = router;
