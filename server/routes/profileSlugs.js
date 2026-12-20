// server/routes/profileSlugs.js
// Public vanity-slug availability checks: GET /api/profile-slugs/check?slug=&type=

const express = require('express');
const router = express.Router();
const { checkSlugAvailability, resolveSlug } = require('../controllers/profileSlugController');
const { generalLimiter } = require('../middleware/rateLimiter');

router.get('/check', generalLimiter, checkSlugAvailability);
// Root slug resolution for /:slug (D-2361): which public profile owns it.
router.get('/resolve/:slug', generalLimiter, resolveSlug);

module.exports = router;
