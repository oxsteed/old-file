'use strict';

// G11R-A2/B4: one place that knows what currency a tool-rental amount
// is in. The listing carries the currency (stamped at create from the
// owner, owner-editable), the booking freezes it, the invoice freezes
// it again. Nothing here converts money and nothing guesses: a NULL
// currency (every row priced before the column existed) formats as a
// plain amount with no symbol or code claim, never as the viewer's
// preferred currency and never as a default USD.

const { normalizeCurrencyCode } = require('./currencyPrecision');
const { COUNTRY_META } = require('./countries');

// An owner-supplied currency from a request body. Blank means "not
// supplied" (create stamps from the owner; update clears). A supplied
// value must be a 3-letter ISO 4217 shaped code.
function parseExplicitCurrency(value) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return { value: null, supplied: false, error: null };
  }
  const code = normalizeCurrencyCode(String(value));
  if (!code) {
    return { value: null, supplied: true, error: 'currency must be a 3-letter ISO 4217 code' };
  }
  return { value: code, supplied: true, error: null };
}

// Currency for a new listing: the owner's explicit choice wins, then
// the owner's preferred_currency (set from their country at signup),
// then the currency of the owner's country. Null when none is known:
// the listing stays honestly unlabeled rather than defaulting to USD.
function resolveListingCurrency({ explicit = null, owner = null } = {}) {
  return normalizeCurrencyCode(explicit)
    || normalizeCurrencyCode(owner?.preferred_currency)
    || normalizeCurrencyCode(COUNTRY_META[String(owner?.country || '').toUpperCase()]?.currency)
    || null;
}

// Format a major-unit rental amount in its own stamped currency.
// Without a stamped currency the amount renders plain (grouped, two
// decimals by default) with no symbol: the number is real, its unit
// is not on record, and the render must not claim one.
function formatRentalMoney(amount, currency, locale = 'en-US', options = {}) {
  const value = Number.parseFloat(amount ?? 0);
  const safeValue = Number.isFinite(value) ? value : 0;
  const code = normalizeCurrencyCode(currency);
  const fractionDigits = options.fractionDigits;
  const plain = () => {
    const digits = fractionDigits ?? 2;
    try {
      return new Intl.NumberFormat(locale, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }).format(safeValue);
    } catch {
      return safeValue.toFixed(digits);
    }
  };
  if (!code) return plain();
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      ...(fractionDigits == null
        ? {}
        : { minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits }),
    }).format(safeValue);
  } catch {
    return `${plain()} ${code}`;
  }
}

// The one currency an aggregate (earnings total, monthly revenue) may
// claim: exactly one distinct stamped currency across the rows and no
// unstamped rows mixed in. Anything else is null (plain amount),
// because summing across currencies must not wear one currency's label.
function singleAggregateCurrency(values) {
  const codes = new Set();
  for (const value of values || []) {
    const code = normalizeCurrencyCode(value);
    if (!code) return null;
    codes.add(code);
    if (codes.size > 1) return null;
  }
  return codes.size === 1 ? [...codes][0] : null;
}

module.exports = {
  parseExplicitCurrency,
  resolveListingCurrency,
  formatRentalMoney,
  singleAggregateCurrency,
};
