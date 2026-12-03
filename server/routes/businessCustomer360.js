'use strict';

// Customer 360 upgrade 6: business-scoped, read-only, audited.
const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const ctrl = require('../controllers/businessCustomer360Controller');

// Slice A item 5 follow-up (D-1194): no requirePermission gate here. The
// service is the scoped gate: scopeFor resolves customers.view_all to the
// full list, customers.view_assigned to the assigned-only list, and throws
// 403 business_customer360_forbidden when the caller holds neither, so a
// route-level requirePermission('customers.view_all') 403d assigned-only
// staff before the service could scope them, and would have masked the
// domain deny code the tests pin. An actor with neither code still gets
// 403, from the service.
router.get('/:businessId/customer360/customers', requireAuth, requireBusinessAccess({ minRole: 'any' }), ctrl.list);
router.get('/:businessId/customer360/customers/:customerKey', requireAuth, requireBusinessAccess({ minRole: 'any' }), ctrl.profile);

module.exports = router;
