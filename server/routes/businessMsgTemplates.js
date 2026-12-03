const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const requirePermission = require('../middleware/requirePermission');
const ctrl = require('../controllers/businessMessageTemplatesController');

router.get   ('/:businessId/message-templates',                     requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('templates.view'),     ctrl.listTemplates);
router.post  ('/:businessId/message-templates',                     requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.edit_profile'), ctrl.createTemplate);
router.put   ('/:businessId/message-templates/:templateId',         requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.edit_profile'), ctrl.updateTemplate);
router.delete('/:businessId/message-templates/:templateId',         requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.edit_profile'), ctrl.deleteTemplate);
router.post  ('/:businessId/message-templates/:templateId/use',     requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('templates.apply'),     ctrl.incrementUsage);

module.exports = router;
