'use strict';

/**
 * Person-facing early-access API, mounted at /api/feature-access.
 * GET routes use the identity parseAuthIdentity already attached (guests
 * welcome); redeem and request need a signed-in account.
 */

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { strictLimiter } = require('../middleware/rateLimiter');
const ctrl = require('../controllers/accessControlController');

const router = express.Router();

router.get('/', ctrl.myAccess);
router.get('/:key', ctrl.featureStatus);
router.post('/:key/redeem', authenticate, strictLimiter, ctrl.redeem);
router.post('/:key/request', authenticate, strictLimiter, ctrl.requestInvite);

module.exports = router;
