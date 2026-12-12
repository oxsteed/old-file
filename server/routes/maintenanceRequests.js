const express = require('express');
const router = express.Router();
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const requirePermission = require('../middleware/requirePermission');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { scopeExempt } = require('../middleware/scopeGates');
const { authenticate } = require('../middleware/auth');
const requireEmailVerified = require('../middleware/requireEmailVerified');
const requireTermsAcceptance = require('../middleware/requireTermsAcceptance');
const checkRestrictions = require('../middleware/checkRestrictions');
const upload = require('../middleware/upload');
const validateFileUpload = require('../middleware/validateFileUpload');
const controller = require('../controllers/maintenanceRequestController');

router.get('/public/:businessId', scopeExempt('public-storefront'), controller.getPublicBusiness);
router.post(
  '/public/:businessId',
  authenticate,
  rejectImpersonated,
  upload.array('photos', 5),
  validateFileUpload,
  scopeExempt('public-intake'), controller.createRequest
);

router.get('/my', authenticate, controller.listMyRequests);
router.get('/assigned', authenticate, controller.listAssignedRequests);
// G-17: canonical properties for a business (label + address).
// G6-R46 (D-1826): BT-1 gates on the legacy business routes — the access
// middleware now resolves the permission set (resolvePermissions was
// false), and each route takes its code: reads business.view, property
// creation business.edit_profile. Single-request GET/PATCH carry no
// business id in the path, so their gates live in the controller
// (D-1827); PATCH still rejects impersonated sessions at the route.
router.get('/business/:businessId/properties', authenticate, requireBusinessAccess({ minRole: 'any' }), requirePermission('business.view'), controller.listProperties);
router.post('/business/:businessId/properties', authenticate, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.edit_profile'), controller.createProperty);
router.get('/business/:businessId', authenticate, requireBusinessAccess({ minRole: 'any' }), requirePermission('business.view'), controller.listBusinessRequests);
router.get('/:id', authenticate, controller.getRequest);
router.patch('/:id', authenticate, rejectImpersonated, controller.updateRequest);
// Review P2-9-F10: converting a maintenance request to a job posts a public
// job, so it goes through the same guards as POST /api/jobs (verified email,
// current terms, job-posting restrictions). G6-R1: impersonated sessions
// cannot convert either — the check runs first, before the email/terms
// guards, so an impersonated convert fails on impersonation, not on them.
router.post('/:id/convert-to-job', authenticate, rejectImpersonated, requireEmailVerified, requireTermsAcceptance, checkRestrictions('job_posting'), controller.convertToJob);

module.exports = router;
