'use strict';

const express = require('express');
const router = express.Router();
const { scopeExempt } = require('../middleware/scopeGates');
const { requireAuth } = require('../middleware/auth');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const ctrl = require('../controllers/businessIntegrationsController');
// WP-056: integration status, Stripe account ids and webhook URLs are
// sensitive settings, not public brand data — reading them needs
// settings.integrations (the hub tab's gate), not just membership.
const requirePermission = require('../middleware/requirePermission');

// GET /:businessId/integrations — members with settings.integrations
router.get(
  '/:businessId/integrations',
  requireAuth,
  requireBusinessAccess({ minRole: 'any' }),
  requirePermission('settings.integrations'),
  ctrl.getIntegrations
);

// GET /:businessId/webhooks — members with settings.integrations
router.get(
  '/:businessId/webhooks',
  requireAuth,
  requireBusinessAccess({ minRole: 'any' }),
  requirePermission('settings.integrations'),
  ctrl.listWebhooks
);

// GET /:businessId/webhooks/deliveries — owner delivery history (971) + failed view (972)
router.get(
  '/:businessId/webhooks/deliveries',
  requireAuth,
  requireBusinessAccess({ minRole: 'any' }),
  requirePermission('settings.integrations'),
  ctrl.listDeliveries
);

// GET /:businessId/webhooks/deliveries/:deliveryId — per-delivery receipt (975)
router.get(
  '/:businessId/webhooks/deliveries/:deliveryId',
  requireAuth,
  requireBusinessAccess({ minRole: 'any' }),
  requirePermission('settings.integrations'),
  ctrl.getDeliveryReceipt
);

// POST /:businessId/webhooks/deliveries/:deliveryId/replay — owner replay (973)
router.post(
  '/:businessId/webhooks/deliveries/:deliveryId/replay',
  requireAuth,
  rejectImpersonated,
  requireBusinessAccess({ minRole: 'owner' }), requirePermission('settings.integrations'),
  ctrl.replayDelivery
);

// POST /:businessId/webhooks — manager+
router.post(
  '/:businessId/webhooks',
  requireAuth,
  rejectImpersonated,
  requireBusinessAccess({ minRole: 'manager' }), requirePermission('settings.integrations'),
  ctrl.createWebhook
);

// DELETE /:businessId/webhooks/:webhookId — manager+
router.delete(
  '/:businessId/webhooks/:webhookId',
  requireAuth,
  rejectImpersonated,
  requireBusinessAccess({ minRole: 'manager' }), requirePermission('settings.integrations'),
  ctrl.deleteWebhook
);

// POST /:businessId/webhooks/:webhookId/rotate — owner only (G19-A4 secret rotation)
router.post(
  '/:businessId/webhooks/:webhookId/rotate',
  requireAuth,
  rejectImpersonated,
  requireBusinessAccess({ minRole: 'owner' }), requirePermission('settings.integrations'),
  ctrl.rotateWebhookSecret
);

// POST /:businessId/webhooks/:webhookId/test — owner only (G19-A1 test-send)
router.post(
  '/:businessId/webhooks/:webhookId/test',
  requireAuth,
  rejectImpersonated,
  requireBusinessAccess({ minRole: 'owner' }), requirePermission('settings.integrations'),
  ctrl.testWebhook
);

// POST /:businessId/integrations/api-key/regenerate — owner only
router.post(
  '/:businessId/integrations/api-key/regenerate',
  requireAuth,
  rejectImpersonated,
  requireBusinessAccess({ minRole: 'owner' }), requirePermission('settings.integrations'),
  ctrl.regenerateApiKey
);

// PATCH /:businessId/integrations/:integrationType — manager+
router.patch(
  '/:businessId/integrations/:integrationType',
  requireAuth,
  rejectImpersonated,
  requireBusinessAccess({ minRole: 'manager' }), requirePermission('settings.integrations'),
  ctrl.updateIntegration
);

// GET /:businessId/integrations/:integrationType/config/versions — members with settings.integrations (968)
router.get(
  '/:businessId/integrations/:integrationType/config/versions',
  requireAuth,
  requireBusinessAccess({ minRole: 'any' }),
  requirePermission('settings.integrations'),
  ctrl.listConfigVersions
);

// GET /:businessId/integrations/:integrationType/config/compare — members with settings.integrations (968)
router.get(
  '/:businessId/integrations/:integrationType/config/compare',
  requireAuth,
  requireBusinessAccess({ minRole: 'any' }),
  requirePermission('settings.integrations'),
  ctrl.compareConfig
);

// GET /:businessId/integrations/:integrationType/promote/checklist — owner only (969)
router.get(
  '/:businessId/integrations/:integrationType/promote/checklist',
  requireAuth,
  rejectImpersonated,
  requireBusinessAccess({ minRole: 'owner' }), requirePermission('settings.integrations'),
  ctrl.getPromotionChecklist
);

// POST /:businessId/integrations/:integrationType/promote — owner only (969)
router.post(
  '/:businessId/integrations/:integrationType/promote',
  requireAuth,
  rejectImpersonated,
  requireBusinessAccess({ minRole: 'owner' }), requirePermission('settings.integrations'),
  ctrl.promoteIntegration
);

// POST /:businessId/integrations/:integrationType/production-owner — owner only (967)
router.post(
  '/:businessId/integrations/:integrationType/production-owner',
  requireAuth,
  rejectImpersonated,
  requireBusinessAccess({ minRole: 'owner' }), requirePermission('settings.integrations'),
  ctrl.setProductionOwner
);

// POST /:businessId/integrations/stripe/auth — owner only
router.post(
  '/:businessId/integrations/stripe/auth',
  requireAuth,
  rejectImpersonated,
  requireBusinessAccess({ minRole: 'owner' }), requirePermission('settings.integrations'),
  ctrl.stripeAuthUrl
);

// GET /:businessId/integrations/stripe/callback — Stripe redirect target
// One registered redirect for every business; the verified state resolves its id.
router.get('/integrations/stripe/callback', ctrl.stripeCallback);
router.get(
  '/:businessId/integrations/stripe/callback',
  scopeExempt('signed-callback'), ctrl.stripeCallback
);

router.post(
  '/:businessId/integrations/stripe/continue-setup',
  requireAuth,
  rejectImpersonated,
  requireBusinessAccess({ minRole: 'owner' }), requirePermission('settings.integrations'),
  ctrl.stripeContinueSetup
);

// POST /:businessId/integrations/stripe/disconnect — owner only
router.post(
  '/:businessId/integrations/stripe/disconnect',
  requireAuth,
  rejectImpersonated,
  requireBusinessAccess({ minRole: 'owner' }), requirePermission('settings.integrations'),
  ctrl.disconnectStripe
);

module.exports = router;
