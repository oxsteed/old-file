'use strict';

// Footer newsletter (D-1775..D-1778): public subscribe and unsubscribe.
// No auth: the footer form is usable by guests, and the unsubscribe link is
// a tokenized URL clicked from an email. Subscribe is rate-limited
// (newsletterLimiter, D-1776); unsubscribe is a single-row token lookup and
// is not limited.

const express = require('express');
const router = express.Router();
const newsletterCtrl = require('../controllers/newsletterController');
const { newsletterLimiter } = require('../middleware/rateLimiter');

router.post('/subscribe', newsletterLimiter, newsletterCtrl.subscribe);
router.get('/unsubscribe', newsletterCtrl.unsubscribe);

module.exports = router;
