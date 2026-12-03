const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const requirePermission = require('../middleware/requirePermission');
const { sendError } = require('../utils/apiError');
const ctrl = require('../controllers/businessMessageTemplatesController');

// Slice A item 5 follow-up (D-1193): template reads are open to the scoped
// message access as well as the template code. A plain requirePermission
// gate 403d the representatives and employees who read and apply templates
// through the message queue (their role defaults hold
// messages.view_assigned / messages.reply, not templates.view /
// templates.apply), and managers in fixtures that resolve no permission
// set. Pass when the caller holds the template code, holds the scoped
// message access for the action, or is a manager or the owner (managers
// administer templates). An actor with none of the three still gets 403.
function requireTemplateAccess(codes) {
  const wanted = [...codes];
  const gate = (req, res, next) => {
    const has = (code) => req.permissions?.has(code) === true;
    if (
      wanted.some(has)
      || req.businessRole === 'manager'
      || req.businessRole === 'owner'
    ) return next();
    return sendError(res, 403, 'You do not have permission to perform this action.', 'permission_denied', {
      required: wanted,
      mode: 'any',
    });
  };
  Object.defineProperty(gate, 'templateAccessGate', { value: Object.freeze({ codes: Object.freeze(wanted), mode: 'any' }) });
  return gate;
}

router.get   ('/:businessId/message-templates',                     requireAuth, requireBusinessAccess({ minRole: 'any' }), requireTemplateAccess(['templates.view', 'messages.view_all', 'messages.view_assigned']),     ctrl.listTemplates);
router.post  ('/:businessId/message-templates',                     requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.edit_profile'), ctrl.createTemplate);
router.put   ('/:businessId/message-templates/:templateId',         requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.edit_profile'), ctrl.updateTemplate);
router.delete('/:businessId/message-templates/:templateId',         requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.edit_profile'), ctrl.deleteTemplate);
router.post  ('/:businessId/message-templates/:templateId/use',     requireAuth, requireBusinessAccess({ minRole: 'any' }), requireTemplateAccess(['templates.apply', 'messages.reply', 'messages.view_all']),     ctrl.incrementUsage);

module.exports = router;
