// QR Code Generator Routes
// Endpoints for creating, retrieving, updating, and deleting QR codes

const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { generalLimiter } = require('../middleware/rateLimiter');
const checkRestrictions = require('../middleware/checkRestrictions');
const { hasProAccess } = require('../utils/trial');
const { requireHelperCapability } = require('../middleware/requireAccess');
const {
  createQRCode,
  getQRCodes,
  getQRCode,
  updateQRCode,
  deleteQRCode,
  downloadQRCode,
  quoteQrExportCheckout,
  createQrExportCheckout,
  verifyQrExportCheckout,
} = require('../controllers/qrCodesController');

// QR generation is a Pro feature. Any authenticated account with a current
// Pro membership or first-year Pro trial can use it, regardless of mode.
const requireProTier = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  if (!hasProAccess(req.user)) {
    return res.status(403).json({
      error: 'Pro tier required',
      code: 'QR_PRO_REQUIRED',
      message: 'This feature is available with Pro access'
    });
  }
  next();
};

// All QR code routes require authentication and Pro tier
router.use(authenticate);
router.use(requireProTier);
router.use(generalLimiter);

// One-time watermark removal purchase for a QR export. These routes must be
// registered before /:id so "export-checkout" is not treated as a QR id.
// Review P2-7-F07: creating a Stripe checkout session is a checkout surface.
router.post('/export-checkout/quote', rejectImpersonated, requireHelperCapability, quoteQrExportCheckout);
router.post('/export-checkout', rejectImpersonated, checkRestrictions('checkout'), requireHelperCapability, createQrExportCheckout);
router.post('/export-checkout/verify', rejectImpersonated, verifyQrExportCheckout);

// Create new QR code
router.post('/', requireHelperCapability, createQRCode);

// Get all QR codes for user
router.get('/', requireHelperCapability, getQRCodes);

// Get single QR code
router.get('/:id', requireHelperCapability, getQRCode);

// Update QR code
router.put('/:id', requireHelperCapability, updateQRCode);

// Delete QR code
router.delete('/:id', requireHelperCapability, deleteQRCode);

// Download QR code (with analytics tracking)
router.post('/:id/download', requireHelperCapability, downloadQRCode);

module.exports = router;
