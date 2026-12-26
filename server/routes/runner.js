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

// Bond / payout / fairness remainder (D-2680..D-2685): money writes
// reject impersonated sessions; self reads 404 for non-invitees.
router.get('/independent/me/bond', runnerIndependent.getMyBondDetail);
router.get('/independent/me/reconciliation', runnerIndependent.getMyReconciliation);
router.get('/independent/me/fairness', runnerIndependent.getMyFairness);
router.get('/independent/stores/:restaurantId/bond', requireRestaurantAccess(), runnerIndependent.getStoreBondDetail);
router.post('/independent/stores/:restaurantId/members/:userId/bond-movements', rejectImpersonated, requireRestaurantAccess(), runnerIndependent.recordMemberBondMovement);
router.post('/independent/stores/:restaurantId/bond-slash-requests', rejectImpersonated, requireRestaurantAccess(), runnerIndependent.requestBondSlash);
router.post('/independent/stores/:restaurantId/bond-slash-requests/:requestId/decide', rejectImpersonated, requireRestaurantAccess(), runnerIndependent.decideBondSlash);
router.get('/independent/stores/:restaurantId/reconciliation', requireRestaurantAccess(), runnerIndependent.getStoreReconciliation);
router.get('/independent/stores/:restaurantId/fairness-audit', requireRestaurantAccess(), runnerIndependent.getStoreFairnessAudit);

module.exports = router;
