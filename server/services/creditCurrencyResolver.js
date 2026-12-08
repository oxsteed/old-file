'use strict';

const { AppError } = require('../middleware/errorHandler');
const { normalizeCountry } = require('./access/countryRules');

/**
 * Credit currency resolution (global capabilities batch, slice A).
 *
 * A top-up is always denominated in the currency of the member's VERIFIED
 * country (D-1555: Didit identity document first, then confirmed service
 * area, never IP). The server pins that currency; the client may not choose
 * another one, and nothing here ever falls back to USD.
 *
 * The map below is the explicit country -> currency table. Every value is
 * a currency the Credit ledger already models: it appears in
 * CREDIT_CURRENCY_MINOR_UNITS in services/oxsteedCreditService.js, so the
 * ledger can hold a per-currency balance for it with verified precision.
 * A country whose currency the ledger cannot yet model (its code is absent
 * from that map, e.g. ARS, COP, CRC, PAB, PEN, MYR, IDR) is NOT in this
 * table: currencyForCountry returns null and the caller fails closed.
 * Extending the table is a deliberate, reviewed change, never a guess.
 *
 * Eurozone members (20) plus Andorra, Monaco, San Marino and Vatican City,
 * which use the euro under monetary agreements, map to EUR. Ecuador maps
 * to USD because the US dollar is its official currency.
 */
const COUNTRY_CURRENCIES = Object.freeze({
  // Eurozone (20) + euro-using microstates.
  AT: 'EUR', BE: 'EUR', CY: 'EUR', DE: 'EUR', EE: 'EUR', ES: 'EUR', FI: 'EUR',
  FR: 'EUR', GR: 'EUR', HR: 'EUR', IE: 'EUR', IT: 'EUR', LT: 'EUR', LU: 'EUR',
  LV: 'EUR', MT: 'EUR', NL: 'EUR', PT: 'EUR', SI: 'EUR', SK: 'EUR',
  AD: 'EUR', MC: 'EUR', SM: 'EUR', VA: 'EUR',
  // US dollar (United States + dollarized Ecuador).
  US: 'USD', EC: 'USD',
  // Other mapped countries (one currency each, all in the ledger map).
  CA: 'CAD', GB: 'GBP', AU: 'AUD', NZ: 'NZD', HT: 'HTG', JP: 'JPY',
  KR: 'KRW', IN: 'INR', CH: 'CHF', LI: 'CHF', SE: 'SEK', DK: 'DKK',
  NO: 'NOK', IS: 'ISK', PL: 'PLN', CZ: 'CZK', HU: 'HUF', RO: 'RON',
  BR: 'BRL', MX: 'MXN', CL: 'CLP', DO: 'DOP', HK: 'HKD', SG: 'SGD',
  TH: 'THB', PH: 'PHP', VN: 'VND', EG: 'EGP', IL: 'ILS', SA: 'SAR',
  TR: 'TRY', NG: 'NGN', ZA: 'ZAR',
});

/**
 * The ledger currency for a country code, or null when the country has no
 * mapping. Accepts alpha-2 or alpha-3 codes (countryRules.normalizeCountry
 * handles both, plus the UK -> GB alias). Never defaults to USD.
 */
function currencyForCountry(countryCode) {
  const country = normalizeCountry(countryCode);
  if (!country) return null;
  return COUNTRY_CURRENCIES[country] || null;
}

function failUnresolved(reason, detail) {
  throw new AppError(
    'We could not determine the currency for this top-up. Check that your country is verified and try again.',
    400,
    'credit_currency_unresolved',
    { reason, ...detail },
  );
}

/**
 * Resolve the currency for a new top-up from the member's verified country.
 *
 * @param {object} args
 * @param {object|string|null} args.verifiedCountry - { country, source }
 *   from featureRegistry.verifiedCountry (D-1555), or a bare country code.
 * @param {string} [args.requestedCurrency] - currency the caller asked for,
 *   if any. It must match the resolved currency exactly; anything else is
 *   refused rather than silently charged in a different currency.
 * @returns {{ currencyCode: string, country: string, source: string|null }}
 * @throws {AppError} credit_currency_unresolved when there is no verified
 *   country or no mapping for it; credit_currency_mismatch when the
 *   requested currency differs from the resolved one.
 */
function resolveTopupCurrency({ verifiedCountry, requestedCurrency } = {}) {
  const country = typeof verifiedCountry === 'string'
    ? normalizeCountry(verifiedCountry)
    : normalizeCountry(verifiedCountry?.country);
  const source = verifiedCountry && typeof verifiedCountry === 'object'
    ? verifiedCountry.source || null
    : null;
  if (!country) failUnresolved('country_unknown', {});
  const currencyCode = COUNTRY_CURRENCIES[country] || null;
  if (!currencyCode) failUnresolved('country_unmapped', { country });
  if (requestedCurrency != null && String(requestedCurrency).trim() !== '') {
    const requested = String(requestedCurrency).trim().toUpperCase();
    if (requested !== currencyCode) {
      throw new AppError(
        'This top-up currency does not match your verified country. Refresh and try again.',
        400,
        'credit_currency_mismatch',
        { requestedCurrency: requested, currencyCode, country },
      );
    }
  }
  return { currencyCode, country, source };
}

module.exports = { COUNTRY_CURRENCIES, currencyForCountry, resolveTopupCurrency };
