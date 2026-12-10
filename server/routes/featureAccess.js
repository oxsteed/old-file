'use strict';

/**
 * Person-facing early-access API, mounted at /api/feature-access.
 * GET routes use the identity parseAuthIdentity already attached (guests
 * welcome); redeem and request need a signed-in account.
 */

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { strictLimiter } = require('../middleware/rateLimiter');
const ctrl = require('../controllers/accessControlController');

const router = express.Router();

router.get('/', ctrl.myAccess);
// Sector and area routes come before '/:key' so they are never read as a feature.
router.get('/areas', ctrl.accessAreas);
// SWEEP-10 (2026-12-10 audit auto-fix loop): the redeem/request
// mutations carry rejectImpersonated, same class as SWEEP-7/8/9.
router.post('/sectors/redeem', authenticate, rejectImpersonated, strictLimiter, ctrl.redeemSector);
router.get('/sectors/:key', ctrl.sectorStatus);
router.get('/:key', ctrl.featureStatus);
router.post('/:key/redeem', authenticate, rejectImpersonated, strictLimiter, ctrl.redeem);
router.post('/:key/request', authenticate, rejectImpersonated, strictLimiter, ctrl.requestInvite);

module.exports = router;
