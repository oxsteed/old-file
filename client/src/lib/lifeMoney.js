/**
 * Life dashboard money formatting (Franchise Tier 1, Slice A — HL-02).
 *
 * The Life APIs return DOLLARS (NUMERIC(12,2) sums), not cents. The old
 * LifeDashboard fmtCurrency divided every value by 100, so $1,250 of income
 * rendered as $13. These helpers keep the units straight:
 *
 *   formatLifeDollars — for dollar-denominated API values (summary totals,
 *     monthly net). Never divides.
 *   formatLifeCents   — for values that really are cents (amounts the page
 *     multiplies by 100 first, and the projection total_cents field).
 *
 * Global-first rules (D-1618, D-1619):
 *   - Locale comes from the language the user selected in-app
 *     (i18n.language), mapped to a BCP 47 tag. It never falls back to the
 *     browser/OS locale. An unrecognized code falls back to the app's
 *     default language (en-US).
 *   - Currency is the user's preferred_currency, else the currency of
 *     their country. There is no USD default: when no currency is known
 *     the amount renders as a plain localized number with no symbol
 *     rather than inventing dollars.
 */

import { getCountryCurrency } from './countries.js';

export const LIFE_MONEY_LOCALES = {
  en: 'en-US',
  es: 'es-US',
  fr: 'fr-FR',
  ht: 'ht-HT',
  ar: 'ar',
};

export const LIFE_MONEY_DEFAULT_LOCALE = 'en-US';

/** Map a selected app language (e.g. 'fr', 'fr-FR') to a BCP 47 locale. */
export function appLocale(language) {
  const base = String(language || '').trim().toLowerCase().split(/[-_]/)[0];
  return LIFE_MONEY_LOCALES[base] || LIFE_MONEY_DEFAULT_LOCALE;
}

/**
 * The currency a Life amount is denominated in, from the user record.
 * The expenses table stores dollar amounts with no per-row currency, so
 * the user's own currency is the only signal available. Returns null
 * when neither preferred_currency nor a known country currency exists —
 * callers must not substitute USD for that null (D-1619).
 */
export function lifeCurrencyForUser(user) {
  const preferred = String(user?.preferred_currency || '').trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(preferred)) return preferred;
  const fromCountry = getCountryCurrency(String(user?.country || '').trim().toUpperCase());
  return fromCountry || null;
}

function formatNumber(value, { currency, locale }) {
  if (value == null || value === '') return '—';
  const n = typeof value === 'number' ? value : parseFloat(value);
  if (!Number.isFinite(n)) return '—';
  const loc = locale || LIFE_MONEY_DEFAULT_LOCALE;
  if (currency) {
    try {
      return new Intl.NumberFormat(loc, {
        style: 'currency', currency, maximumFractionDigits: 0,
      }).format(n);
    } catch (_err) {
      // Unknown currency code: fall through to the plain-number rendering
      // rather than inventing a different currency.
    }
  }
  return new Intl.NumberFormat(loc, { maximumFractionDigits: 0 }).format(n);
}

/** Format a dollar-denominated value as money. Never divides by 100. */
export function formatLifeDollars(dollars, { currency, locale } = {}) {
  return formatNumber(dollars, { currency, locale });
}

/** Format a cents-denominated value as money. Divides by 100. */
export function formatLifeCents(cents, { currency, locale } = {}) {
  if (cents == null || cents === '') return '—';
  const n = typeof cents === 'number' ? cents : parseFloat(cents);
  if (!Number.isFinite(n)) return '—';
  return formatNumber(n / 100, { currency, locale });
}
