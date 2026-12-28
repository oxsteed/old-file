'use strict';
const { normalizeCurrency, currencyExponent } = require('../validation/money');
const { normalizePlatformCurrency, PLATFORM_CURRENCY_MINOR_UNITS } = require('./platformCurrencies');

function normalizeBusinessHubCurrency(value) {
  // Credit's verified platform map is authoritative. The older shared
  // money catalog still describes non-Credit invoice denominations.
  return normalizePlatformCurrency(value) || normalizeCurrency(value);
}
function businessHubCurrencyMinorUnits(value) {
  const code = normalizeBusinessHubCurrency(value);
  return code ? (PLATFORM_CURRENCY_MINOR_UNITS[code] ?? currencyExponent(code)) : null;
}
function creditCurrencyMinorUnits(value) {
  const code = normalizePlatformCurrency(value);
  return code ? PLATFORM_CURRENCY_MINOR_UNITS[code] : null;
}
module.exports = { normalizeBusinessHubCurrency, businessHubCurrencyMinorUnits, creditCurrencyMinorUnits };
