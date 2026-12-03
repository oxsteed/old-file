const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const requirePermission = require('../middleware/requirePermission');
const ctrl = require('../controllers/businessRecurringBillingController');

router.get(
  '/:businessId/recurring-billing',
  requireAuth,
  requireBusinessAccess({ minRole: 'manager' }), requirePermission('invoices.view'),
  ctrl.listRecurring
);
router.post(
  '/:businessId/recurring-billing',
  requireAuth,
  requireBusinessAccess({ minRole: 'manager' }), requirePermission('invoices.create'),
  ctrl.createRecurring
);
router.put(
  '/:businessId/recurring-billing/:id',
  requireAuth,
  requireBusinessAccess({ minRole: 'manager' }), requirePermission('invoices.create'),
  ctrl.updateRecurring
);
router.patch(
  '/:businessId/recurring-billing/:id/toggle',
  requireAuth,
  requireBusinessAccess({ minRole: 'manager' }), requirePermission('invoices.create'),
  ctrl.toggleStatus
);
router.delete(
  '/:businessId/recurring-billing/:id',
  requireAuth,
  requireBusinessAccess({ minRole: 'manager' }), requirePermission('invoices.create'),
  ctrl.deleteRecurring
);
router.post(
  '/:businessId/recurring-billing/:id/generate-invoice',
  requireAuth,
  requireBusinessAccess({ minRole: 'manager' }), requirePermission('invoices.create'),
  ctrl.generateInvoice
);

module.exports = router;
