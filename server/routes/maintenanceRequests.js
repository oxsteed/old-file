const express = require('express');
const router = express.Router();
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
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
  upload.array('photos', 5),
  validateFileUpload,
  scopeExempt('public-intake'), controller.createRequest
);

router.get('/my', authenticate, controller.listMyRequests);
router.get('/assigned', authenticate, controller.listAssignedRequests);
// G-17: canonical properties for a business (label + address).
router.get('/business/:businessId/properties', authenticate, requireBusinessAccess({ minRole: 'any', resolvePermissions: false }), controller.listProperties);
router.post('/business/:businessId/properties', authenticate, requireBusinessAccess({ minRole: 'manager', resolvePermissions: false }), controller.createProperty);
router.get('/business/:businessId', authenticate, requireBusinessAccess({ minRole: 'any', resolvePermissions: false }), controller.listBusinessRequests);
router.get('/:id', authenticate, controller.getRequest);
router.patch('/:id', authenticate, controller.updateRequest);
// Review P2-9-F10: converting a maintenance request to a job posts a public
// job, so it goes through the same guards as POST /api/jobs (verified email,
// current terms, job-posting restrictions). G6-R1: impersonated sessions
// cannot convert either — the check runs first, before the email/terms
// guards, so an impersonated convert fails on impersonation, not on them.
router.post('/:id/convert-to-job', authenticate, rejectImpersonated, requireEmailVerified, requireTermsAcceptance, checkRestrictions('job_posting'), controller.convertToJob);

module.exports = router;
