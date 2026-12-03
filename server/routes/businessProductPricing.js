/**
 * Business Product Pricing Routes
 * Mounted at /api/businesses in server/index.js — all paths include :businessId.
 */

const express = require('express');
const router  = express.Router({ mergeParams: true });
const { scopeExempt } = require('../middleware/scopeGates');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const requirePermission = require('../middleware/requirePermission');
const ctrl = require('../controllers/businessProductPricingController');

// Pricing rules
router.get(   '/:businessId/product-pricing/rules',           requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('products.view'),     ctrl.listPricingRules);
router.get(   '/:businessId/product-pricing/rules/:ruleId',   requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('products.view'),     ctrl.getPricingRule);
router.post(  '/:businessId/product-pricing/rules',           requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('products.manage'), ctrl.createPricingRule);
router.put(   '/:businessId/product-pricing/rules/:ruleId',   requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('products.manage'), ctrl.updatePricingRule);
router.delete('/:businessId/product-pricing/rules/:ruleId',   requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('products.manage'), ctrl.deletePricingRule);

// Price calculation (public — used during checkout / product page)
router.post('/:businessId/product-pricing/calculate', optionalAuth, scopeExempt('public-storefront'), ctrl.calculatePrice);

// Bulk pricing tiers
router.get( '/:businessId/products/:productId/bulk-pricing',  scopeExempt('public-storefront'), ctrl.getBulkPricingTiers);
router.post('/:businessId/products/:productId/bulk-pricing',  requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('products.manage'), ctrl.setBulkPricingTiers);

module.exports = router;
