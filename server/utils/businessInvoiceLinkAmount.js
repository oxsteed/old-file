'use strict';
const { normalizeCurrency, toMinor } = require('../validation/money');
const { businessHubCurrencyMinorUnits } = require('./businessHubCurrency');

// Canonical business_invoice_payment_links.amount and business_invoices.total
// are NUMERIC(12,2). Preserve that contract without rounding a request or
// inferring missing precision. Decimal strings returned by pg stay exact.
const MAX_LEGACY_CENTS = 999999999999n;
function parseLegacyAmount(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  const text = String(value).trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match || match[1].length > 12 || (match[2] || '').length > 32) return null;
  const fraction = (match[2] || '').replace(/0+$/, '');
  if (fraction.length > 2) return null;
  const cents = BigInt(match[1]) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (cents > MAX_LEGACY_CENTS) return null;
  const decimal = `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
  return { cents, decimal };
}

function invoiceLinkMinor(legacy, currency) {
  const units = businessHubCurrencyMinorUnits(currency);
  if (legacy === null || units === null) return null;
  const numerator = legacy.cents * 10n ** BigInt(units);
  if (numerator % 100n !== 0n) return null;
  const exact = numerator / 100n;
  // Reuse the shared exact parser where its older catalog/amount cap
  // covers this currency. The authoritative platform registry also has
  // additional currencies and NUMERIC(12,2) can hold more in 3-unit
  // denominations; integer scaling above is bounded by the actual schema.
  if (normalizeCurrency(currency)) {
    const shared = toMinor(legacy.decimal, currency);
    if (shared !== null && BigInt(shared) !== exact) return null;
  }
  return exact;
}

function exactStoredCreditMinor(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? BigInt(value) : null;
  if (typeof value !== 'string' || !/^\d{1,19}$/.test(value)) return null;
  const minor = BigInt(value);
  return minor > 0n && minor <= 9223372036854775807n ? minor : null;
}

module.exports = { parseLegacyAmount, invoiceLinkMinor, exactStoredCreditMinor };
