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
// Slice 4 (D-1258): setting a hold is fail-closed (manage); clearing it
// is a second-admin decision (approve), same split as tier changes.
router.post('/features/:key/legal-hold', rejectImpersonated, manage, ctrl.setLegalHold);
router.post('/features/:key/legal-hold/clear', rejectImpersonated, manage, ctrl.proposeLegalHoldClear);
router.post('/legal-hold-clears/:id/approve', rejectImpersonated, approve, ctrl.approveLegalHoldClear);
router.post('/legal-hold-clears/:id/reject', rejectImpersonated, approve, ctrl.rejectLegalHoldClear);
router.post('/legal-hold-clears/:id/cancel', rejectImpersonated, manage, ctrl.cancelLegalHoldClear);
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

router.get('/sectors', manage, ctrl.listSectors);
router.post('/sectors/bulk/preview', manage, ctrl.previewSectorBulk);
router.post('/sectors/bulk', rejectImpersonated, manage, ctrl.applySectorBulk);
router.get('/sectors/:key', manage, ctrl.getSector);
router.post('/features-bulk/preview', manage, ctrl.previewFeatureBulk);
router.post('/features-bulk', rejectImpersonated, manage, ctrl.applyFeatureBulk);

router.post('/sector-changes/:id/approve', rejectImpersonated, approve, ctrl.approveSectorChange);
router.post('/sector-changes/:id/reject', rejectImpersonated, approve, ctrl.rejectSectorChange);
router.post('/sector-changes/:id/cancel', rejectImpersonated, manage, ctrl.cancelSectorChange);
router.post('/batches/:id/approve', rejectImpersonated, approve, ctrl.approveBatch);

router.get('/starter', manage, ctrl.getStarter);
router.put('/starter', rejectImpersonated, manage, ctrl.saveStarter);

router.post('/sector-invites/preview', manage, ctrl.previewSectorInvite);
router.post('/sector-invites', rejectImpersonated, manage, ctrl.createSectorInvites);
router.get('/sector-invites', manage, ctrl.listSectorInvites);
router.post('/sector-invites/:id/revoke', rejectImpersonated, manage, ctrl.revokeSectorInvite);
router.post('/sector-grants/:id/revoke', rejectImpersonated, manage, ctrl.revokeSectorGrant);

router.get('/licenses', manage, ctrl.listLicenses);
// Country access (D-1466..D-1469): allowed countries per feature and
// per-person exceptions. Exceptions on money features need a second,
// distinct admin (approve_settings), enforced again in the service.
router.get('/countries', manage, ctrl.listCountryRules);
router.put('/features/:key/countries', rejectImpersonated, manage, ctrl.setCountryRule);
router.get('/country-exceptions', manage, ctrl.listCountryExceptions);
router.post('/country-exceptions', rejectImpersonated, manage, ctrl.createCountryException);
router.post('/country-exceptions/:id/approve', rejectImpersonated, approve, ctrl.approveCountryException);
router.post('/country-exceptions/:id/reject', rejectImpersonated, approve, ctrl.rejectCountryException);
router.post('/country-exceptions/:id/revoke', rejectImpersonated, manage, ctrl.revokeCountryException);
router.get('/audit', manage, ctrl.listAudit);

// Control-state slice 2: minimal-visibility Didit summary + email-age flag
// for the two-admin review UI (slice 5 builds the UI).
router.get('/identity/:userId', manage, ctrl.getIdentitySummary);

module.exports = router;
