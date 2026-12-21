'use strict';

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { requireRestaurantAccess } = require('../middleware/scopeGates');
const runnerWorkspace = require('../controllers/runnerWorkspaceController');
const runnerIndependent = require('../controllers/runnerIndependentController');

const router = express.Router();

router.use(authenticate);
router.get('/workspaces', runnerWorkspace.listWorkspaces);
router.get('/inbox', runnerWorkspace.getUnifiedInbox);

// Phase 4 independent tier (D-2398): self routes key by the caller and
// 404 for non-invitees; manager routes run the canonical restaurant
// gate plus the controller runner.manage check.
router.get('/independent/me', runnerIndependent.getMyIndependentTier);
router.patch('/independent/me/preferences', rejectImpersonated, runnerIndependent.updateMyPreferences);
router.post('/independent/me/appeal', rejectImpersonated, runnerIndependent.appealMyEligibility);
router.get('/independent/stores/:restaurantId', requireRestaurantAccess(), runnerIndependent.getStoreIndependentTier);
router.patch('/independent/stores/:restaurantId/settings', rejectImpersonated, requireRestaurantAccess(), runnerIndependent.updateStoreSettings);
router.post('/independent/stores/:restaurantId/invite', rejectImpersonated, requireRestaurantAccess(), runnerIndependent.inviteIndependentRunner);
router.patch('/independent/stores/:restaurantId/members/:userId', rejectImpersonated, requireRestaurantAccess(), runnerIndependent.updateStoreMember);

module.exports = router;
