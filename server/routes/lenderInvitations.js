'use strict';

const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/lenderInvitationController');
const { authenticate, optionalAuth } = require('../middleware/auth');
const { strictLimiter } = require('../middleware/rateLimiter');

router.post('/verify', strictLimiter, ctrl.verify);
router.post('/accept', optionalAuth, strictLimiter, ctrl.accept);
router.post('/accept-existing', authenticate, strictLimiter, ctrl.acceptExisting);

module.exports = router;