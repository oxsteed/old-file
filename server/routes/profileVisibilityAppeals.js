'use strict';

// Owner-facing profile-visibility appeal routes (G18-B4, D-1954).
// Admin list/resolve stay on /api/admin/profile-visibility/appeals.

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const ctrl = require('../controllers/profileVisibilityController');

router.get('/my-profiles', requireAuth, ctrl.listMyProfiles);
router.post('/appeals', requireAuth, ctrl.submitAppeal);

module.exports = router;
