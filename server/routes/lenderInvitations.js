'use strict';

const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/lenderInvitationController');
const { authenticate, optionalAuth } = require('../middleware/auth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { strictLimiter } = require('../middleware/rateLimiter');

// SWEEP-11 (2026-12-10 audit auto-fix loop): all three POSTs are
// mutations — /verify writes proof_hash — so all three carry
// rejectImpersonated, including the unauthenticated /verify (the guard
// inspects the presented token itself, no auth middleware needed).
router.post('/verify', rejectImpersonated, strictLimiter, ctrl.verify);
router.post('/accept', optionalAuth, rejectImpersonated, strictLimiter, ctrl.accept);
router.post('/accept-existing', authenticate, rejectImpersonated, strictLimiter, ctrl.acceptExisting);

module.exports = router;