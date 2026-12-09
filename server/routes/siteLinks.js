'use strict';

// Footer site links (D-1799): public read, no auth. Returns only the keys
// whose URL is set, so the footer renders exactly the configured links
// and never a placeholder URL.

const express = require('express');
const router = express.Router();
const siteLinksCtrl = require('../controllers/siteLinksController');

router.get('/', siteLinksCtrl.getPublicLinks);

module.exports = router;
