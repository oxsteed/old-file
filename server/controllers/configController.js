const db = require('../db');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');
const { getPublicCapabilitiesAsync } = require('../services/featureCapabilities');

// Pricing truth is the pricing registry (D-2487). This legacy shape is
// derived from it for compatibility; it is never stored or editable
// here, and the invite-only Pro price is not published.
function registryPricing() {
  const { currentRule } = require('../pricing/pricingRegistry');
  const job = currentRule('job', { currency: 'USD' });
  const rate = ((job.rateBps || 0) / 100).toFixed(2).replace(/\.?0+$/, '');
  return {
    tier1_price: '0',
    tier1_label: 'Free',
    tier2_price: 'invite-only',
    tier2_label: '',
    tier3_price: `${rate}%`,
    tier3_label: 'per transaction',
  };
}

// GET /api/config/pricing - public, no auth needed
exports.getPricing = async (req, res, next) => {
  try {
    const pricingService = require('../pricing/pricingService');
    await pricingService.loadRules(db);
    res.json(registryPricing());
  } catch (err) {
    next(err);
  }
};

// GET /api/config/capabilities - public, contains availability only (no secrets)
exports.getCapabilities = async (req, res) => {
  // Availability is momentary truth (item 13): never let a cache replay a
  // stale claim that AI is available.
  res.set('Cache-Control', 'no-store');
  res.json({ capabilities: await getPublicCapabilitiesAsync() });
};

// PUT /api/config/pricing - retired. Fee changes are pricing registry
// drafts with second-admin approval; writing display prices here used
// to publish rates no charge path honored.
exports.updatePricing = async (req, res, next) => {
  next(new AppError(
    'Pricing is managed in the pricing registry (/admin/super/pricing)',
    410,
    'pricing_registry_required',
  ));
};
