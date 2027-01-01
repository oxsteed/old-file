// server/services/pricingService.js
/**
 * Dynamic pricing service for location-based premium tier pricing
 * Handles price lookups, caching, and currency conversion
 */

const pool = require('../db');
const logger = require('../utils/logger');
const crypto = require('crypto');
const { AppError } = require('../middleware/errorHandler');
const { withTransaction } = require('../utils/transaction');
const { normalizeCurrency, isMinorAmount } = require('../validation/money');
const { PRO_PLAN } = require('../validation/pricingPlans');

// Cache pricing data to avoid DB hits
const priceCache = new Map();
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
let cacheTimestamp = 0;

// D-2472: derive the fallback from the shared Pro plan registry source;
// the stale $29 literal disagreed with Pro/Upgrade and the pricing registry.
const DEFAULT_PRICE_CENTS = PRO_PLAN.monthlyMinorUsd;
const DEFAULT_CURRENCY = 'USD';
const DEFAULT_COUNTRY = 'US';

/**
 * Get premium price for a user based on their location
 * Falls back to US pricing if country not found
 * @param {string} countryCode - ISO 3166-1 alpha-2 country code (e.g., 'US', 'GB')
 * @returns {Promise<{price_cents: number, currency_code: string, country_code: string}>}
 */
async function getPremiumPrice(countryCode, { fresh = false } = {}) {
  if (!countryCode) {
    countryCode = DEFAULT_COUNTRY;
  }

  // Check cache first
  if (!fresh && isCacheValid() && priceCache.has(countryCode.toUpperCase())) {
    return priceCache.get(countryCode.toUpperCase());
  }

  try {
    const { rows } = await pool.query(
      `SELECT price_cents, currency_code, country_code, stripe_price_id, updated_at
       FROM pricing_overrides
       WHERE country_code = $1 AND is_active = TRUE`,
      [countryCode.toUpperCase()]
    );

    if (rows.length > 0) {
      const pricing = rows[0];
      setCacheEntry(countryCode, pricing);
      return pricing;
    }

    // Fallback to US pricing if country not found
    logger.warn('Country pricing not found, using default', { countryCode });
    const defaultPricing = await getDefaultPrice({ fresh });
    return defaultPricing;
  } catch (err) {
    logger.error('Error fetching pricing', { err: err.message, countryCode });
    if (fresh) throw err;
    return getDefaultPricing();
  }
}

/**
 * Get pricing for multiple countries (batch lookup)
 * @param {string[]} countryCodes - Array of ISO country codes
 * @returns {Promise<Map<string, Object>>}
 */
async function getPremiumPricesBatch(countryCodes) {
  if (!countryCodes || countryCodes.length === 0) {
    return new Map();
  }

  const results = new Map();

  try {
    const { rows } = await pool.query(
      `SELECT price_cents, currency_code, country_code, stripe_price_id
       FROM pricing_overrides
       WHERE country_code = ANY($1) AND is_active = TRUE`,
      [countryCodes.map(c => c.toUpperCase())]
    );

    rows.forEach(row => {
      results.set(row.country_code, row);
      setCacheEntry(row.country_code, row);
    });

    return results;
  } catch (err) {
    logger.error('Error batch fetching pricing', { err: err.message });
    return results;
  }
}

/**
 * Update pricing for a country
 * Logs all changes for audit trail
 * @param {string} countryCode
 * @param {number} priceCents
 * @param {string} currencyCode
 * @param {string} reason - Change reason for audit log
 * @param {UUID} updatedById - User ID making the change
 * @param {string} [ipHash]
 * @param {Object} [options]
 * @param {Object} [options.stripeClient] - Initialized Stripe SDK client.
 *   When provided and the price/currency actually changed, a new Stripe Price
 *   is created immediately so customers are never charged a stale amount.
 * @param {string} [options.productId] - Stripe Product ID for OxSteed Premium.
 * @returns {Promise<Object>}
 */
function overrideVersion(row) {
  return row ? crypto.createHash('sha256').update(JSON.stringify([
    String(row.id ?? ''), row.country_code ?? '', String(row.price_cents), row.currency_code,
    row.stripe_price_id ?? null, row.is_active ?? true,
    row.updated_at ? new Date(row.updated_at).toISOString() : null,
  ])).digest('hex') : 'absent';
}

function versioned(row) {
  return { ...row, version: overrideVersion(row) };
}

function priceMatches(price, { amount, currency, interval, productId }) {
  return !!price && price.active === true && price.unit_amount === Number(amount)
    && String(price.currency).toUpperCase() === String(currency).toUpperCase()
    && price.type === 'recurring' && price.recurring?.interval === interval
    && price.recurring?.interval_count === 1
    && (!productId || (typeof price.product === 'object' ? price.product.id : price.product) === productId);
}

async function updatePremiumPrice(
  countryCode,
  priceCents,
  currencyCode,
  reason,
  updatedById,
  ipHash,
  options = {}
) {
  const normalizedCode = (countryCode || '').toUpperCase();
  const normalizedCurrency = (currencyCode || '').toUpperCase();

  if (!/^[A-Z]{2}$/.test(normalizedCode)) {
    throw new Error('Invalid country code');
  }

  if (!isMinorAmount(priceCents)) {
    throw new Error('Invalid price');
  }

  if (!normalizeCurrency(normalizedCurrency)) {
    throw new Error('Invalid currency code');
  }

  const { stripeClient = null, productId = process.env.STRIPE_PREMIUM_PRODUCT_ID || null } = options;

  try {
    const updated = await withTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`regional-pricing:${normalizedCode}`]);
    // Get old price for audit log
    const { rows: oldRows } = await client.query(
      `SELECT id, country_code, price_cents, currency_code, stripe_price_id, is_active, updated_at
         FROM pricing_overrides
        WHERE country_code = $1 FOR UPDATE`,
      [normalizedCode]
    );

    const oldRow = oldRows.length > 0 ? oldRows[0] : null;
    if (options.expectedVersion !== overrideVersion(oldRow)) {
      throw new AppError('Regional price changed; reload before saving', 409, 'pricing_version_changed');
    }
    const oldPrice = oldRow ? oldRow.price_cents : null;

    // Log the change
    await client.query(
      `INSERT INTO pricing_override_log
        (country_code, old_price_cents, new_price_cents, currency_code, changed_by, reason, ip_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [normalizedCode, oldPrice, priceCents, normalizedCurrency, updatedById, reason || null, ipHash || null]
    );

    // If the charged amount or currency changed, the previously synced Stripe
    // Price is stale: charging with it would bill customers the old price while
    // the admin dashboard shows the new one. Create a replacement immediately
    // when a Stripe client is available, otherwise clear the id so the sync
    // job recreates it on the next run.
    const priceChanged = Boolean(
      oldRow &&
      (Number(oldRow.price_cents) !== Number(priceCents) ||
        String(oldRow.currency_code).toUpperCase() !== normalizedCurrency)
    );

    let stripePriceId = oldRow ? oldRow.stripe_price_id : null;
    let refreshStripePriceId = false;

    if (priceChanged && oldRow.stripe_price_id) {
      refreshStripePriceId = true;
      if (stripeClient && productId) {
        try {
          const price = await createRegionalStripePrice({
            stripeClient,
            productId,
            countryCode: normalizedCode,
            amountCents: priceCents,
            currencyCode: normalizedCurrency,
            overrideId: oldRow.id,
          });
          stripePriceId = priceMatches(price, { amount: priceCents, currency: normalizedCurrency, interval: 'month', productId }) ? price.id : null;
          logger.info('Stripe regional price linkage checked after pricing override change', {
            countryCode: normalizedCode,
            stripePriceId,
          });
        } catch (err) {
          // Fail open toward the sync job: clear the stale id rather than
          // leaving a price id that no longer matches the displayed price.
          logger.error('Failed to recreate Stripe price; clearing id for re-sync', {
            err: err.message,
            countryCode: normalizedCode,
          });
          stripePriceId = null;
        }
      } else {
        stripePriceId = null;
        logger.warn('Pricing override changed without Stripe client; cleared stripe_price_id for re-sync', {
          countryCode: normalizedCode,
        });
      }
    }

    // Update or insert pricing
    const { rows } = await client.query(
      `INSERT INTO pricing_overrides
        (country_code, price_cents, currency_code, updated_by, updated_at, is_active, stripe_price_id)
       VALUES ($1, $2, $3, $4, NOW(), TRUE, $5)
       ON CONFLICT (country_code)
       DO UPDATE SET
         price_cents = $2,
         currency_code = $3,
         updated_by = $4,
         updated_at = NOW(),
         is_active = TRUE,
         stripe_price_id = CASE WHEN $6 THEN $5 ELSE pricing_overrides.stripe_price_id END
       RETURNING *`,
      [normalizedCode, priceCents, normalizedCurrency, updatedById, stripePriceId, refreshStripePriceId]
    );


    logger.info('Premium price updated', {
      countryCode: normalizedCode,
      oldPrice,
      newPrice: priceCents,
      currency: normalizedCurrency,
      updatedBy: updatedById,
      stripePriceIdRefreshed: refreshStripePriceId
    });

    return versioned(rows[0]);
    }, 'regional_pricing_update');
    invalidateCache();
    return updated;
  } catch (err) {
    logger.error('Error updating premium price', { err: err.message });
    throw err;
  }
}

async function getPricingOverride(countryCode) {
  const { rows } = await pool.query('SELECT * FROM pricing_overrides WHERE country_code = $1', [String(countryCode).toUpperCase()]);
  return rows[0] ? versioned(rows[0]) : null;
}

/**
 * Get all active pricing overrides
 * Used by admin dashboard
 * @returns {Promise<Array>}
 */
async function getAllPricingOverrides() {
  try {
    const { rows } = await pool.query(
      `SELECT * FROM pricing_overrides
       WHERE is_active = TRUE
       ORDER BY country_code`
    );
    return rows.map(versioned);
  } catch (err) {
    logger.error('Error fetching all pricing overrides', { err: err.message });
    throw err;
  }
}

/**
 * Get pricing history for a country
 * @param {string} countryCode
 * @returns {Promise<Array>}
 */
async function getPricingHistory(countryCode, limit = 50) {
  try {
    const { rows } = await pool.query(
      `SELECT * FROM pricing_override_log
       WHERE country_code = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [countryCode.toUpperCase(), limit]
    );
    return rows;
  } catch (err) {
    logger.error('Error fetching pricing history', { err: err.message });
    return [];
  }
}

/**
 * Create a Stripe recurring Price for one regional override.
 * Shared by the sync job and by pricing updates that change the charged amount.
 *
 * @param {Object} params
 * @param {Object} params.stripeClient - Initialized Stripe SDK client.
 * @param {string} params.productId - Stripe Product ID for OxSteed Premium.
 * @param {string} params.countryCode - ISO 3166-1 alpha-2 country code.
 * @param {number} params.amountCents
 * @param {string} params.currencyCode - ISO 4217 currency code.
 * @param {string|number} [params.overrideId] - pricing_overrides.id for metadata.
 * @returns {Promise<Object>} The created Stripe Price.
 */
async function createRegionalStripePrice({ stripeClient, productId, countryCode, amountCents, currencyCode, overrideId }) {
  if (!stripeClient || !stripeClient.prices || typeof stripeClient.prices.create !== 'function') {
    throw new Error('Stripe client is not configured');
  }
  if (!productId || typeof productId !== 'string' || !productId.trim()) {
    throw new Error('STRIPE_PREMIUM_PRODUCT_ID is required to create regional prices');
  }

  return stripeClient.prices.create({
    product: productId,
    unit_amount: Number(amountCents),
    currency: String(currencyCode).toLowerCase(),
    recurring: { interval: 'month' },
    nickname: `OxSteed Premium ${String(countryCode).toUpperCase()}`,
    metadata: {
      country_code: String(countryCode).toUpperCase(),
      pricing_override_id: String(overrideId),
    },
  });
}

/**
 * Sync active regional prices to Stripe recurring Price objects.
 * Existing stripe_price_id values are verified against the provider before
 * skipping; changed rows cannot accept a stale provider result.
 *
 * NOTE: an override whose price/currency changed has its stripe_price_id
 * cleared by updatePremiumPrice (or replaced with a fresh price), so the
 * "already synced" skip only ever applies to prices that still match.
 *
 * @param {Object} deps
 * @param {Object} deps.stripeClient - Initialized Stripe SDK client.
 * @param {string} deps.productId - Stripe Product ID for OxSteed Premium.
 * @returns {Promise<{synced:number, skipped:number, results:Array}>}
 */
async function syncRegionalPricesToStripe({ stripeClient, productId }) {
  if (!stripeClient || !stripeClient.prices || typeof stripeClient.prices.create !== 'function') {
    throw new Error('Stripe client is not configured');
  }
  if (!productId || typeof productId !== 'string' || !productId.trim()) {
    throw new Error('STRIPE_PREMIUM_PRODUCT_ID is required to sync regional prices');
  }

  const overrides = await getAllPricingOverrides();
  const results = [];

  for (const override of overrides) {
    const countryCode = String(override.country_code || '').toUpperCase();
    const currency = String(override.currency_code || '').toLowerCase();
    const amount = Number(override.price_cents);

    try {
      if (!isMinorAmount(amount) || !normalizeCurrency(currency) || !countryCode) {
        throw new Error('invalid_pricing');
      }
      if (override.stripe_price_id) {
        const existing = await stripeClient.prices.retrieve(override.stripe_price_id);
        if (priceMatches(existing, { amount, currency, interval: 'month', productId })) {
          results.push({ country_code: countryCode, status: 'skipped', reason: 'already_synced', stripe_price_id: existing.id });
          continue;
        }
      }
      const price = await createRegionalStripePrice({ stripeClient, productId, countryCode, amountCents: amount, currencyCode: currency, overrideId: override.id });
      if (!priceMatches(price, { amount, currency, interval: 'month', productId })) throw new Error('provider_price_mismatch');
      // Never attach a provider price to terms that changed while the provider call was in flight.
      const { rowCount } = await pool.query(
        `UPDATE pricing_overrides SET stripe_price_id = $1, updated_at = NOW()
           WHERE id = $2 AND price_cents = $3 AND currency_code = $4
             AND stripe_price_id IS NOT DISTINCT FROM $5 AND updated_at = $6 AND is_active = TRUE`,
        [price.id, override.id, override.price_cents, override.currency_code, override.stripe_price_id, override.updated_at]
      );
      results.push({ country_code: countryCode, status: rowCount === 1 ? 'synced' : 'failed', reason: rowCount === 1 ? undefined : 'pricing_version_changed', stripe_price_id: rowCount === 1 ? price.id : undefined });
    } catch (err) {
      logger.warn('Regional provider price not synced', { countryCode, error: err.message });
      results.push({ country_code: countryCode, status: 'failed', reason: 'provider_price_unavailable' });
    }
  }

  invalidateCache();

  return {
    synced: results.filter(r => r.status === 'synced').length,
    skipped: results.filter(r => r.status === 'skipped').length,
    failed: results.filter(r => r.status === 'failed').length,
    results,
  };
}

/**
 * Get default US pricing (fallback)
 * @returns {Object}
 */
function getDefaultPricing() {
  return {
    country_code: DEFAULT_COUNTRY,
    price_cents: DEFAULT_PRICE_CENTS,
    currency_code: DEFAULT_CURRENCY,
    stripe_price_id: null
  };
}

/**
 * Get default price from DB or fallback
 * @returns {Promise<Object>}
 */
async function getDefaultPrice({ fresh = false } = {}) {
  try {
    const { rows } = await pool.query(
      `SELECT price_cents, currency_code, country_code, stripe_price_id, updated_at
       FROM pricing_overrides
       WHERE country_code = 'US' AND is_active = TRUE`
    );
    return rows[0] || getDefaultPricing();
  } catch (err) {
    if (fresh) throw err;
    return getDefaultPricing();
  }
}

/**
 * Cache management functions
 */
function isCacheValid() {
  return Date.now() - cacheTimestamp < CACHE_TTL_MS;
}

function setCacheEntry(countryCode, data) {
  priceCache.set(countryCode.toUpperCase(), data);
  cacheTimestamp = Date.now();
}

function invalidateCache() {
  priceCache.clear();
  cacheTimestamp = 0;
}

/**
 * Get pricing for user object
 * @param {Object} user - User object with country property
 * @returns {Promise<Object>}
 */
async function getPricingForUser(user) {
  if (!user || !user.country) {
    return getDefaultPricing();
  }
  return getPremiumPrice(user.country);
}

module.exports = {
  getPremiumPrice,
  getPricingOverride,
  overrideVersion,
  priceMatches,
  getPremiumPricesBatch,
  updatePremiumPrice,
  getAllPricingOverrides,
  getPricingHistory,
  syncRegionalPricesToStripe,
  getPricingForUser,
  getDefaultPricing,
  invalidateCache,
  DEFAULT_PRICE_CENTS,
  DEFAULT_CURRENCY,
  DEFAULT_COUNTRY
};
