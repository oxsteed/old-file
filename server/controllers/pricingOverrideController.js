// server/controllers/pricingOverrideController.js
/**
 * Admin controller for managing location-based pricing overrides
 */

const pricingService = require('../services/pricingService');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');
const crypto = require('crypto');
const { normalizeCurrency, isMinorAmount } = require('../validation/money');
const { getStripeClient } = require('../practice/stripeClient.js');

/**
 * Build the Stripe options for pricing updates when the server is configured
 * for Stripe. updatePremiumPrice then creates a replacement Stripe Price
 * immediately; without this the changed override is cleared and the sync job
 * recreates it on the next run.
 */
function buildStripeOptions() {
  if (!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_PREMIUM_PRODUCT_ID) {
    return {};
  }
  return {
    stripeClient: getStripeClient(),
    productId: process.env.STRIPE_PREMIUM_PRODUCT_ID,
  };
}

/**
 * GET /api/admin/pricing-overrides
 * Get all pricing overrides
 */
exports.getAllPricingOverrides = async (req, res, next) => {
  try {
    const overrides = await pricingService.getAllPricingOverrides();
    res.json({ overrides, count: overrides.length });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/admin/pricing-overrides/:countryCode
 * Get pricing for a specific country
 */
exports.getPricingOverride = async (req, res, next) => {
  try {
    const { countryCode } = req.params;
    const pricing = await pricingService.getPricingOverride(countryCode);
    res.json({ pricing, version: pricing?.version ?? 'absent' });
  } catch (err) {
    next(err);
  }
};

/**
 * PUT /api/admin/pricing-overrides/:countryCode
 * Update pricing for a country
 */
exports.updatePricingOverride = async (req, res, next) => {
  try {
    const { countryCode } = req.params;
    const { price_cents, currency_code, reason, expectedVersion } = req.body;

    // Validation
    // ADM-206: a zero price (free tier) is valid; only null/negative are rejected.
    const errors = {};
    if (!isMinorAmount(price_cents)) {
      errors.price_cents = 'Price must be a non-negative number';
    }
    if (!normalizeCurrency(currency_code)) {
      errors.currency_code = 'Currency code must be 3 characters (e.g., USD)';
    }
    if (!/^(absent|[a-f0-9]{64})$/.test(expectedVersion || '')) errors.expectedVersion = 'Current pricing version required';
    if (typeof reason !== 'string' || !reason.trim()) errors.reason = 'Change reason required';
    if (Object.keys(errors).length > 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', errors);
    }

    const ipHash = req.ip
      ? crypto.createHash('sha256').update(req.ip).digest('hex').slice(0, 16)
      : null;

    const updated = await pricingService.updatePremiumPrice(
      countryCode,
      price_cents,
      currency_code.toUpperCase(),
      reason,
      req.user.id,
      ipHash,
      { ...buildStripeOptions(), expectedVersion }
    );

    logger.info('Pricing override updated', {
      countryCode,
      price_cents,
      currency_code,
      adminId: req.user.id
    });

    res.json({
      success: true,
      pricing: updated,
      message: `Updated pricing for ${countryCode.toUpperCase()}`
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/admin/pricing-overrides/:countryCode/history
 * Get pricing change history for a country
 */
exports.getPricingHistory = async (req, res, next) => {
  try {
    const { countryCode } = req.params;
    const { limit } = req.query;
    const history = await pricingService.getPricingHistory(
      countryCode,
      parseInt(limit) || 50
    );
    res.json({ history, count: history.length });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/admin/pricing-overrides/batch
 * Update multiple countries at once
 */
exports.batchUpdatePricing = async (req, res, next) => {
  try {
    const { updates, reason } = req.body;

    if (!Array.isArray(updates) || updates.length === 0) {
      throw new AppError('updates must be a non-empty array', 400, 'validation_failed');
    }
    // ADM-165: bound the batch. Each entry can trigger DB writes and outbound
    // Stripe calls; an unbounded array risks rate limits, long requests, and
    // partial application inside a single HTTP request.
    const MAX_BATCH_UPDATES = 100;
    if (updates.length > MAX_BATCH_UPDATES) {
      throw new AppError(
        `updates must contain at most ${MAX_BATCH_UPDATES} entries`,
        400,
        'validation_failed',
        { max: MAX_BATCH_UPDATES, received: updates.length }
      );
    }

    const results = [];
    const errors = [];

    for (const update of updates) {
      try {
        const { country_code, price_cents, currency_code, expectedVersion } = update;

        // ADM-206: price_cents=0 (free tier) is valid; only null/negative are rejected.
        if (!country_code || !isMinorAmount(price_cents) || !normalizeCurrency(currency_code) || !/^(absent|[a-f0-9]{64})$/.test(expectedVersion || '') || typeof reason !== 'string' || !reason.trim()) {
          errors.push({
            country_code,
            error: 'Missing required fields (country_code, price_cents, currency_code); price_cents must be non-negative'
          });
          continue;
        }

        const ipHash = req.ip
          ? crypto.createHash('sha256').update(req.ip).digest('hex').slice(0, 16)
          : null;

        const updated = await pricingService.updatePremiumPrice(
          country_code,
          price_cents,
          currency_code.toUpperCase(),
          reason,
          req.user.id,
          ipHash,
          { ...buildStripeOptions(), expectedVersion }
        );

        results.push({ country_code, success: true, pricing: updated });
      } catch (err) {
        errors.push({
          country_code: update.country_code,
          error: err.message
        });
      }
    }

    logger.info('Batch pricing update completed', {
      successful: results.length,
      failed: errors.length,
      adminId: req.user.id
    });

    res.json({
      success: errors.length === 0,
      results,
      errors: errors.length > 0 ? errors : null,
      message: `Updated ${results.length} countries${errors.length > 0 ? `, ${errors.length} failed` : ''}`
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/admin/pricing-overrides/sync-stripe
 * Sync pricing overrides with Stripe prices
 * Creates new Stripe prices if needed
 */
exports.syncPricesToStripe = async (req, res, next) => {
  try {
    if (!process.env.STRIPE_SECRET_KEY) {
      throw new AppError('Stripe secret key is not configured', 503, 'configuration_error');
    }
    if (!process.env.STRIPE_PREMIUM_PRODUCT_ID) {
      throw new AppError('STRIPE_PREMIUM_PRODUCT_ID is required to sync regional prices', 503, 'configuration_error');
    }

    const stripe = getStripeClient();
    const result = await pricingService.syncRegionalPricesToStripe({
      stripeClient: stripe,
      productId: process.env.STRIPE_PREMIUM_PRODUCT_ID,
    });

    logger.info('Regional pricing synced to Stripe', {
      adminId: req.user.id,
      synced: result.synced,
      skipped: result.skipped,
      failed: result.failed,
    });

    res.json({
      success: result.failed === 0,
      message: `Stripe sync completed: ${result.synced} created, ${result.skipped} already synced, ${result.failed} failed.`,
      ...result,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/admin/pricing-overrides/comparison
 * Compare pricing across regions
 */
exports.getPricingComparison = async (req, res, next) => {
  try {
    const overrides = await pricingService.getAllPricingOverrides();

    // Group by currency
    const byCurrency = {};
    overrides.forEach(o => {
      if (!byCurrency[o.currency_code]) {
        byCurrency[o.currency_code] = [];
      }
      byCurrency[o.currency_code].push({
        country: o.country_code,
        price: Number(o.price_cents),
        stripe_price_id: o.stripe_price_id
      });
    });

    // Find min/max prices per currency
    const stats = {};
    Object.entries(byCurrency).forEach(([currency, prices]) => {
      const priceValues = prices.map(p => p.price);
      stats[currency] = {
        count: prices.length,
        min_price: Math.min(...priceValues),
        max_price: Math.max(...priceValues),
        avg_price: Math.round(priceValues.reduce((a, b) => a + b, 0) / priceValues.length),
        countries: prices
      };
    });

    res.json({
      total_countries: overrides.length,
      by_currency: stats
    });
  } catch (err) {
    next(err);
  }
};
