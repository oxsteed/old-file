'use strict';

// Quick-create helpers: text → suggested form fields, menu and receipt
// parsing. Nothing here creates records; each flow still posts to its own
// create endpoint with its own validation, gates and holds.
const router = require('express').Router();
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const { authenticate, optionalAuth } = require('../middleware/auth');
const { createStoreOption } = require('../middleware/rateLimiter');
const imageFileFilter = require('../middleware/imageFileFilter');
const ctrl = require('../controllers/quickComposeController');
const { MAX_IMAGE_BYTES } = require('../services/quickComposeService');

const suggestLimiter = rateLimit({
  ...createStoreOption('rl:quick_compose:'),
  windowMs: 60 * 1000,
  max: 30,
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${req.ip}`),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many suggestions. Please wait a moment.', code: 'quick_compose_rate_limited' },
});

const parseLimiter = rateLimit({
  ...createStoreOption('rl:quick_compose_parse:'),
  windowMs: 60 * 60 * 1000,
  max: 40,
  keyGenerator: (req) => `user:${req.user?.id || req.ip}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many imports. Please try again later.', code: 'quick_compose_rate_limited' },
});

const photo = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMAGE_BYTES, files: 1 }, fileFilter: imageFileFilter });

router.get('/config', ctrl.getConfig);
router.post('/suggest', optionalAuth, suggestLimiter, ctrl.suggest);
router.post('/menu/parse', authenticate, parseLimiter, photo.single('photo'), ctrl.parseMenu);
router.post('/receipt/parse', authenticate, parseLimiter, photo.single('photo'), ctrl.parseReceipt);

module.exports = router;
