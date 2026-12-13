// G11R-A2/B4: format a tool-rental amount in the currency stamped on
// the listing / booking / invoice. No stamped currency (rows priced
// before currency existed) renders as a plain amount with no symbol
// or code claim: never a hardcoded $, never the viewer's preferred
// currency relabeling someone else's price without conversion.

export function normalizeRentalCurrency(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : null;
}

export function formatRentalMoney(amount, currency, options = {}) {
  const value = Number.parseFloat(amount ?? 0);
  const safeValue = Number.isFinite(value) ? value : 0;
  const code = normalizeRentalCurrency(currency);
  const locale = options.locale || undefined;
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

// The one currency an aggregate may claim: exactly one distinct
// stamped currency and no unstamped rows mixed in, else null.
export function singleRentalCurrency(values) {
  const codes = new Set();
  for (const value of values || []) {
    const code = normalizeRentalCurrency(value);
    if (!code) return null;
    codes.add(code);
    if (codes.size > 1) return null;
  }
  return codes.size === 1 ? [...codes][0] : null;
}
