'use strict';

// Consulting charge currency (D-1450, Emile's call 2026-12-07).
//
// A consulting session is charged in its assigned consultant's home-country
// currency (the same currency D-1422 labels their prices in), when:
//   1. the currency is one this module can charge through Stripe, and
//   2. an admin has set a price for the package in that currency
//      (consulting_package_prices).
// Otherwise the charge falls back to the package's USD base_price and the
// reason is returned (and stored on the payment) so the client and admins can
// see why. Amounts are never FX-converted: a price exists in a currency only
// because an admin set it.
//
// Amounts are integer ISO 4217 minor units throughout (utils/currencyPrecision).
// For every currency in CHARGEABLE_CURRENCIES, Stripe's smallest-unit amount is
// exactly the ISO minor-unit amount, so the same integer is sent to Stripe,
// stored on consulting_payments.amount_cents, verified on the webhook and sent
// back on refunds. Currencies where Stripe's unit differs from ISO (ISK and UGX
// are zero-decimal in ISO but two-decimal at Stripe; MGA is zero-decimal at
// Stripe but two-decimal in ISO) are deliberately not chargeable and fall
// back to USD, so no conversion factor ever exists in the money path.
//
// OxSteed Credit is not a consulting payment option. If it becomes one, it
// stays closed-loop in its own unit: a Credit-paid session is recorded in
// Credit, never converted to or from a card currency (D-1453).

const {
  normalizeCurrencyCode,
  minorUnitDecimals,
  formatMinorUnits,
} = require('../utils/currencyPrecision');
const countries = require('../utils/countries');

const BASE_CURRENCY = 'USD';

// Stripe card presentment currencies whose smallest unit equals the ISO 4217
// minor unit. Excludes ISK, UGX and MGA (see header).
const CHARGEABLE_CURRENCIES = new Set([
  'USD', 'AED', 'AFN', 'ALL', 'AMD', 'ANG', 'AOA', 'ARS', 'AUD', 'AWG', 'AZN',
  'BAM', 'BBD', 'BDT', 'BGN', 'BHD', 'BIF', 'BMD', 'BND', 'BOB', 'BRL', 'BSD',
  'BWP', 'BYN', 'BZD', 'CAD', 'CDF', 'CHF', 'CLP', 'CNY', 'COP', 'CRC', 'CVE',
  'CZK', 'DJF', 'DKK', 'DOP', 'DZD', 'EGP', 'ETB', 'EUR', 'FJD', 'FKP', 'GBP',
  'GEL', 'GIP', 'GMD', 'GNF', 'GTQ', 'GYD', 'HKD', 'HNL', 'HTG', 'HUF', 'IDR',
  'ILS', 'INR', 'JMD', 'JOD', 'JPY', 'KES', 'KGS', 'KHR', 'KMF', 'KRW', 'KWD',
  'KYD', 'KZT', 'LAK', 'LBP', 'LKR', 'LRD', 'LSL', 'MAD', 'MDL', 'MKD', 'MMK',
  'MNT', 'MOP', 'MUR', 'MVR', 'MWK', 'MXN', 'MYR', 'MZN', 'NAD', 'NGN', 'NIO',
  'NOK', 'NPR', 'NZD', 'OMR', 'PAB', 'PEN', 'PGK', 'PHP', 'PKR', 'PLN', 'PYG',
  'QAR', 'RON', 'RSD', 'RWF', 'SAR', 'SBD', 'SCR', 'SEK', 'SGD', 'SHP', 'SLE',
  'SOS', 'SRD', 'SZL', 'THB', 'TJS', 'TND', 'TOP', 'TRY', 'TTD', 'TWD', 'TZS',
  'UAH', 'UYU', 'UZS', 'VND', 'VUV', 'WST', 'XAF', 'XCD', 'XOF', 'XPF', 'YER',
  'ZAR', 'ZMW',
]);

const FALLBACK_REASONS = Object.freeze({
  CURRENCY_NOT_SUPPORTED: 'currency_not_supported',
  NO_PRICE_IN_CURRENCY: 'no_price_in_currency',
  STRIPE_REJECTED_CURRENCY: 'stripe_rejected_currency',
});

function isChargeableCurrency(code) {
  const normalized = normalizeCurrencyCode(code);
  return Boolean(normalized && CHARGEABLE_CURRENCIES.has(normalized));
}

// Returns null when amountMinor is a valid charge amount in currency, or an
// error code. Stripe requires three-decimal amounts to end in 0.
function chargeAmountError(amountMinor, currency) {
  const code = normalizeCurrencyCode(currency);
  if (!code || !CHARGEABLE_CURRENCIES.has(code)) return 'currency_not_supported';
  const amount = Number(amountMinor);
  if (!Number.isSafeInteger(amount) || amount <= 0) return 'invalid_amount';
  if (minorUnitDecimals(code) === 3 && amount % 10 !== 0) return 'three_decimal_amount_must_end_in_zero';
  return null;
}

function stripeCurrency(code) {
  return String(normalizeCurrencyCode(code) || BASE_CURRENCY).toLowerCase();
}

function baseCharge(pkg, requestedCurrency = null, fallbackReason = null) {
  return {
    amountMinor: Number(pkg.base_price),
    currency: BASE_CURRENCY,
    requestedCurrency,
    fallbackReason,
  };
}

// The charge for a package on a session with the given consultant.
// Returns { amountMinor, currency, requestedCurrency, fallbackReason }.
async function resolveSessionCharge(queryable, { consultantId, pkg }) {
  if (!consultantId) return baseCharge(pkg);
  const { rows: profileRows } = await queryable.query(
    'SELECT home_country FROM consultant_contractor_profiles WHERE user_id = $1',
    [consultantId]
  );
  const requested = normalizeCurrencyCode(countries.getDefaultCurrency(profileRows[0]?.home_country)) || BASE_CURRENCY;
  if (requested === BASE_CURRENCY) return baseCharge(pkg, requested);
  if (!CHARGEABLE_CURRENCIES.has(requested)) {
    return baseCharge(pkg, requested, FALLBACK_REASONS.CURRENCY_NOT_SUPPORTED);
  }
  const { rows: priceRows } = await queryable.query(
    `SELECT amount_minor FROM consulting_package_prices
      WHERE package_id = $1 AND currency = $2`,
    [pkg.id, requested]
  );
  const amountMinor = priceRows[0] ? Number(priceRows[0].amount_minor) : null;
  if (amountMinor == null || chargeAmountError(amountMinor, requested)) {
    return baseCharge(pkg, requested, FALLBACK_REASONS.NO_PRICE_IN_CURRENCY);
  }
  return { amountMinor, currency: requested, requestedCurrency: requested, fallbackReason: null };
}

// True when a Stripe error says the currency itself cannot be charged on
// this account (so a USD retry is the right handling, not a failure).
function isStripeCurrencyRejection(err) {
  if (!err) return false;
  if (err.param === 'currency') return true;
  return err.type === 'StripeInvalidRequestError' && /currency/i.test(String(err.message || ''));
}

// Validates an admin price map { EUR: 9000, GBP: null } (null removes the
// price). Returns { entries: [{ currency, amountMinor|null }] } or { error }.
// USD is not accepted here: the USD price is the package's base_price.
function parsePriceMap(prices) {
  if (prices == null || typeof prices !== 'object' || Array.isArray(prices)) {
    return { error: 'prices must be an object of currency code to amount in minor units' };
  }
  const entries = [];
  for (const [rawCode, rawAmount] of Object.entries(prices)) {
    const currency = normalizeCurrencyCode(rawCode);
    if (!currency) return { error: `Invalid currency code: ${rawCode}` };
    if (currency === BASE_CURRENCY) return { error: 'Set the USD price with base_price' };
    if (!CHARGEABLE_CURRENCIES.has(currency)) return { error: `${currency} cannot be charged for consulting` };
    if (rawAmount === null) { entries.push({ currency, amountMinor: null }); continue; }
    const err = chargeAmountError(rawAmount, currency);
    if (err) return { error: `Invalid ${currency} amount (${err})` };
    entries.push({ currency, amountMinor: Number(rawAmount) });
  }
  if (entries.length > 50) return { error: 'Too many prices' };
  return { entries };
}

// Locale-aware money text in the amount's own currency and precision.
// `language` is an app language code (en/fr/es/ht/ar); ht renders as fr-HT.
function formatConsultingMoney(amountMinor, currency, language = 'en') {
  const lang = String(language || 'en').toLowerCase();
  const locale = lang === 'ht' ? 'fr-HT' : lang;
  try {
    return formatMinorUnits(amountMinor, currency || BASE_CURRENCY, locale);
  } catch (_err) {
    return formatMinorUnits(amountMinor, currency || BASE_CURRENCY, 'en-US');
  }
}

module.exports = {
  BASE_CURRENCY,
  CHARGEABLE_CURRENCIES,
  FALLBACK_REASONS,
  isChargeableCurrency,
  chargeAmountError,
  parsePriceMap,
  stripeCurrency,
  resolveSessionCharge,
  isStripeCurrencyRejection,
  formatConsultingMoney,
};
