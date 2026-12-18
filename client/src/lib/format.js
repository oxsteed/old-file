/**
 * Locale & currency-aware formatting helpers.
 *
 * `formatMoney` is the international replacement for the various ad-hoc
 * `'$' + n.toLocaleString(...)` patterns sprinkled across the client. It pulls
 * the user's locale from the selected app language first, then the browser
 * (with optional override), and the currency from the user object, defaulting
 * to USD for backwards compatibility.
 *
 * Pair with `getDefaultCurrency(country)` from `lib/countries.js` to derive a
 * sensible currency when the user record doesn't have `preferred_currency`.
 */

import { getDefaultCurrency } from './countries.js';

const DEFAULT_CURRENCY = 'USD';
const MAX_FRACTION_DIGITS = 20;
const LANGUAGE_STORAGE_KEY = 'oxs:language';
const APP_LANGUAGE_LOCALES = {
  en: 'en-US',
  es: 'es-US',
  fr: 'fr-FR',
  ht: 'ht-HT',
  ar: 'ar',
};

function normalizeLanguageCode(code) {
  return String(code || '')
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
}

function getStoredAppLocale() {
  if (typeof localStorage === 'undefined') return null;
  const languageCode = normalizeLanguageCode(localStorage.getItem(LANGUAGE_STORAGE_KEY));
  return APP_LANGUAGE_LOCALES[languageCode] || null;
}

function cleanIntlOptions(options) {
  return Object.fromEntries(
    Object.entries(options).filter(([, value]) => value !== undefined)
  );
}

function toSafeFractionDigits(value, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(MAX_FRACTION_DIGITS, Math.max(0, Math.trunc(parsed)));
}

/**
 * Best-effort detection of the visitor's locale (e.g. 'en-US', 'fr-FR').
 * Prefers the language selected inside OxSteed so formatting follows the UI.
 * Falls back to the browser, then 'en-US' if the runtime can't tell us.
 */
export function detectLocale() {
  const storedLocale = getStoredAppLocale();
  if (storedLocale) return storedLocale;
  if (typeof navigator !== 'undefined') {
    return navigator.languages?.[0] || navigator.language || 'en-US';
  }
  return 'en-US';
}

/**
 * Format a money value with the appropriate currency symbol and locale.
 *
 *   formatMoney(1234.5)                          // '$1,234.50' (US locale)
 *   formatMoney(1234.5, { currency: 'EUR' })     // '€1,234.50' (US locale)
 *   formatMoney(1234.5, { currency: 'EUR', locale: 'fr-FR' })  // '1 234,50 €'
 *   formatMoney(null)                            // '-'
 *
 * Options:
 *   currency           – ISO-4217 code. Default 'USD'.
 *   country            – ISO-2 code (used to derive currency if not set).
 *   locale             – BCP 47 tag. Default = detectLocale().
 *   minimumFractionDigits / maximumFractionDigits – override decimals.
 *     When neither is given, the currency's own fraction digits apply
 *     (JPY 0, USD/EUR 2, BHD 3) instead of a forced 2: a forced 2 prints
 *     '¥500.00' and truncates a 3-decimal currency to 2. (Slice 5j, 749.)
 *   fallback           – string returned for null/undefined/NaN. Default '-'.
 */
export function formatMoney(value, opts = {}) {
  const {
    currency,
    country,
    locale = detectLocale(),
    minimumFractionDigits,
    maximumFractionDigits,
    fallback = '-',
  } = opts;

  if (value === null || value === undefined || value === '') return fallback;
  const n = typeof value === 'number' ? value : parseFloat(value);
  if (!Number.isFinite(n)) return fallback;

  const ccy = currency
    || (country ? getDefaultCurrency(country) : null)
    || DEFAULT_CURRENCY;

  // Intl.NumberFormat throws if minimumFractionDigits > maximumFractionDigits.
  // Keep the formatter resilient even when callers only override one side.
  // When neither side is overridden, pass no fraction options at all so
  // Intl uses the currency's own digits; the old forced-2 default printed
  // zero-decimal currencies with decimals and truncated 3-decimal ones.
  const intlOptions = { style: 'currency', currency: ccy };
  if (minimumFractionDigits !== undefined || maximumFractionDigits !== undefined) {
    const requestedMinimumFractionDigits = toSafeFractionDigits(minimumFractionDigits, 2);
    const requestedMaximumFractionDigits = toSafeFractionDigits(
      maximumFractionDigits,
      requestedMinimumFractionDigits,
    );
    const safeMinimumFractionDigits = Math.min(requestedMinimumFractionDigits, requestedMaximumFractionDigits);
    const safeMaximumFractionDigits = Math.max(safeMinimumFractionDigits, requestedMaximumFractionDigits);
    intlOptions.minimumFractionDigits = safeMinimumFractionDigits;
    intlOptions.maximumFractionDigits = safeMaximumFractionDigits;
  }

  try {
    return new Intl.NumberFormat(locale, intlOptions).format(n);
  } catch (_err) {
    // BOOK17: an invalid currency code must never silently relabel the
    // amount as USD. Show the raw number with its original code.
    try {
      const raw = new Intl.NumberFormat(locale, {
        minimumFractionDigits: intlOptions.minimumFractionDigits ?? 2,
        maximumFractionDigits: intlOptions.maximumFractionDigits ?? 2,
      }).format(n);
      return `${raw} ${String(ccy).toUpperCase()}`;
    } catch (_e2) {
      return `${n} ${String(ccy).toUpperCase()}`;
    }
  }
}

/**
 * Convenience wrapper that infers currency from a user object.
 * Reads `user.preferred_currency` first, then derives from `user.country`,
 * then defaults to USD.
 */
export function formatMoneyForUser(value, user, opts = {}) {
  const currency = user?.preferred_currency
    || (user?.country ? getDefaultCurrency(user.country) : null)
    || DEFAULT_CURRENCY;
  return formatMoney(value, { currency, ...opts });
}

export function formatCents(value, opts = {}) {
  const cents = Number(value || 0);
  return formatMoney((Number.isFinite(cents) ? cents : 0) / 100, opts);
}

/**
 * Format a plain number with locale separators (no currency).
 */
export function formatNumber(value, opts = {}) {
  const {
    locale = detectLocale(),
    minimumFractionDigits = 0,
    maximumFractionDigits = 0,
    fallback = '-',
    ...numberOptions
  } = opts;
  if (value === null || value === undefined || value === '') return fallback;
  const n = typeof value === 'number' ? value : parseFloat(value);
  if (!Number.isFinite(n)) return fallback;
  const requestedMinimumFractionDigits = toSafeFractionDigits(minimumFractionDigits, 0);
  const requestedMaximumFractionDigits = toSafeFractionDigits(maximumFractionDigits, requestedMinimumFractionDigits);
  const safeMinimumFractionDigits = Math.min(requestedMinimumFractionDigits, requestedMaximumFractionDigits);
  const safeMaximumFractionDigits = Math.max(safeMinimumFractionDigits, requestedMaximumFractionDigits);
  try {
    return new Intl.NumberFormat(locale, cleanIntlOptions({
      minimumFractionDigits: safeMinimumFractionDigits,
      maximumFractionDigits: safeMaximumFractionDigits,
      ...numberOptions,
    })).format(n);
  } catch (_err) {
    return new Intl.NumberFormat('en-US', cleanIntlOptions({
      minimumFractionDigits: safeMinimumFractionDigits,
      maximumFractionDigits: safeMaximumFractionDigits,
      ...numberOptions,
    })).format(n);
  }
}

export function formatDate(value, opts = {}) {
  const {
    locale = detectLocale(),
    fallback = '-',
    ...formatOptions
  } = opts;
  if (!value) return fallback;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return new Intl.DateTimeFormat(locale, cleanIntlOptions({
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...formatOptions,
  })).format(date);
}

export function formatDateTime(value, opts = {}) {
  return formatDate(value, {
    hour: '2-digit',
    minute: '2-digit',
    ...opts,
  });
}
