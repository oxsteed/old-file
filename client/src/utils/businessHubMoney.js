import { normalizeCurrency, currencyExponent, formatMoney, fromMinor } from '../shared/money.js';
import { DEFAULT_CREDIT_CURRENCIES, getCreditMinorUnits } from '../lib/creditCurrency.js';

// Only authoritative, supported currency codes and exact monetary values.
function safeInteger(text) {
  if (typeof text === 'number') return Number.isSafeInteger(text) ? text : null;
  if (typeof text !== 'string' || !/^-?\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
}

function resolveCurrency(currency, metadataUnits) {
  const known = normalizeCurrency(currency);
  const code = typeof currency === 'string' ? currency.trim().toUpperCase() : null;
  const explicit = Number.isInteger(metadataUnits) && metadataUnits >= 0 && metadataUnits <= 3;
  if (metadataUnits !== undefined && metadataUnits !== null && !explicit) return null;
  if (known) {
    const exp = currencyExponent(known);
    if (metadataUnits === null || (explicit && metadataUnits !== exp)) return null;
    return { code: known, exp, shared: true };
  }
  // Older shared money catalog omits some verified Credit denominations.
  // Require the server's exact metadata, never guess using Intl defaults.
  if (!code || !explicit || !DEFAULT_CREDIT_CURRENCIES.includes(code)) return null;
  return { code, exp: getCreditMinorUnits(code, { [code]: { minorUnits: metadataUnits } }), shared: false };
}
function decimalMinor(minor, exp) {
  const digits = String(Math.abs(minor)).padStart(exp + 1, '0');
  return (minor < 0 ? '-' : '') + (exp === 0 ? digits : `${digits.slice(0, -exp)}.${digits.slice(-exp)}`);
}
export function formatHubMinor(amount, currency, locale, metadataUnits) {
  const resolved = resolveCurrency(currency, metadataUnits);
  const minor = safeInteger(amount);
  if (!resolved || minor === null) return null;
  const { code, exp, shared } = resolved;
  const decimal = shared ? fromMinor(minor, code) : decimalMinor(minor, exp);
  const major = Number(decimal);
  if (!Number.isFinite(major) || major.toFixed(exp) !== decimal) return null;
  if (shared) return formatMoney(minor, code, locale);
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: code, minimumFractionDigits: exp, maximumFractionDigits: exp }).format(major);
  } catch {
    return `${decimal} ${code}`;
  }
}
export function formatHubMajor(amount, currency, locale, metadataUnits) {
  const resolved = resolveCurrency(currency, metadataUnits);
  if (!resolved || (typeof amount !== 'string' && typeof amount !== 'number')) return null;
  if (typeof amount === 'number' && !Number.isFinite(amount)) return null;
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount));
  if (!match) return null;
  const { exp } = resolved;
  const frac = (match[3] || '').replace(/0+$/, '');
  if (frac.length > exp) return null;
  const minor = safeInteger(match[1] + match[2] + frac.padEnd(exp, '0'));
  return formatHubMinor(minor, currency, locale, metadataUnits);
}
