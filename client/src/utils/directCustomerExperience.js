import { DEFAULT_CREDIT_CURRENCIES, getCreditMinorUnits } from '../lib/creditCurrency.js';

// Direct stores explicit *_cents, not generic currency minor units. The
// existing controller and quote contracts divide cents by 100 regardless of
// currency. Keep that unit and two-decimal precision without rounding to
// a whole dollar or inventing a currency when a record lacks one.
export function formatDirectCents(value, currency, locale) {
  if (value == null || value === '' || !Number.isSafeInteger(Number(value)) || !/^[A-Z]{3}$/i.test(currency || '')) return '—';
  try {
    return new Intl.NumberFormat(locale || undefined, {
      style: 'currency', currency: currency.toUpperCase(), minimumFractionDigits: 2, maximumFractionDigits: 2,
    }).format(Number(value) / 100);
  } catch { return '—'; }
}

export function normalizedCatalogOffset(value) {
  if (value == null || !/^\d+$/.test(value)) return 0;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 100000 ? parsed : 0;
}

export function supportsDirectCreditCurrency(currency) {
  return DEFAULT_CREDIT_CURRENCIES.includes(currency) && getCreditMinorUnits(currency)===2;
}
