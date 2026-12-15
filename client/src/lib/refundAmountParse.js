import { getCreditMinorUnits } from './creditCurrency';

// NEW-C1 (D-2200): the refund modal takes a major-unit amount ("5.00")
// and must send minor units. parseInt("5.00") gave 5, so a 5.00 refund
// became 5 cents. This parses exactly, using the currency's own exponent,
// and fails closed: anything ambiguous returns null and nothing is sent.
// Returns { empty: true } for a blank input (full refund, as before),
// { minor } for a valid positive amount, or null when invalid.
export function parseRefundAmountMinor(input, currencyCode) {
  const raw = String(input ?? '').trim();
  if (!raw) return { empty: true };
  const code = typeof currencyCode === 'string' ? currencyCode.trim().toUpperCase() : '';
  // Money fails closed: without a known currency the exponent is unknown.
  if (!/^[A-Z]{3}$/.test(code)) return null;
  const units = getCreditMinorUnits(code);
  // Accept a plain decimal with '.' and, for locales that type it, a
  // single ',' only when it cannot be a thousands separator.
  let text = raw;
  if (/^\d+,\d+$/.test(text)) text = text.replace(',', '.');
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!m) return null;
  const fraction = m[2] || '';
  if (fraction.length > units) return null;
  const minor = Number(m[1]) * 10 ** units + Number(fraction.padEnd(units, '0') || '0');
  if (!Number.isSafeInteger(minor) || minor <= 0) return null;
  return { minor };
}
