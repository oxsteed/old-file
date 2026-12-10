const express = require('express');
const { authenticate } = require('../middleware/auth');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const requirePermission = require('../middleware/requirePermission');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const controller = require('../controllers/propertyOperationsController');

const router = express.Router();
const { scopeExempt } = require('../middleware/scopeGates');

router.get('/public/:businessId', scopeExempt('public-storefront'), controller.getPublicWorkspace);

// G6-R46 (D-1826): BT-1 gates on the legacy property-operations router —
// the workspace read takes business.view, and every write takes
// business.edit_profile with impersonated sessions rejected first.
router.get('/business/:businessId', authenticate, requireBusinessAccess.member(), requirePermission('business.view'), controller.getBusinessWorkspace);
router.put('/business/:businessId/settings', authenticate, rejectImpersonated, requireBusinessAccess.manager(), requirePermission('business.edit_profile'), controller.updateSettings);

router.post('/business/:businessId/units', authenticate, rejectImpersonated, requireBusinessAccess.manager(), requirePermission('business.edit_profile'), controller.createUnit);
router.put('/business/:businessId/units/:unitId', authenticate, rejectImpersonated, requireBusinessAccess.manager(), requirePermission('business.edit_profile'), controller.updateUnit);
router.delete('/business/:businessId/units/:unitId', authenticate, rejectImpersonated, requireBusinessAccess.manager(), requirePermission('business.edit_profile'), controller.deleteUnit);

router.post('/business/:businessId/packages', authenticate, rejectImpersonated, requireBusinessAccess.manager(), requirePermission('business.edit_profile'), controller.createPackage);
router.put('/business/:businessId/packages/:packageId', authenticate, rejectImpersonated, requireBusinessAccess.manager(), requirePermission('business.edit_profile'), controller.updatePackage);
router.delete('/business/:businessId/packages/:packageId', authenticate, rejectImpersonated, requireBusinessAccess.manager(), requirePermission('business.edit_profile'), controller.deletePackage);

router.post('/business/:businessId/compliance-records', authenticate, rejectImpersonated, requireBusinessAccess.manager(), requirePermission('business.edit_profile'), controller.createComplianceRecord);
router.put('/business/:businessId/compliance-records/:recordId', authenticate, rejectImpersonated, requireBusinessAccess.manager(), requirePermission('business.edit_profile'), controller.updateComplianceRecord);
router.delete('/business/:businessId/compliance-records/:recordId', authenticate, rejectImpersonated, requireBusinessAccess.manager(), requirePermission('business.edit_profile'), controller.deleteComplianceRecord);

module.exports = router;
