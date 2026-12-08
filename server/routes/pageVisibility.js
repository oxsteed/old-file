'use strict';

// Public page-visibility endpoint (D-1760, D-1762): no auth. Returns hidden
// patterns only, never reasons, notes, or actor names, so no admin metadata
// leaks to the public. The client nav/search/palette filters fetch this
// once per session.

const express = require('express');
const router = express.Router();
const pageVisCtrl = require('../controllers/pageVisibilityController');

router.get('/hidden', pageVisCtrl.getHiddenPatterns);

module.exports = router;
