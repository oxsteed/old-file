import { normalizeCurrency, currencyExponent, formatMoney, fromMinor } from '../shared/money.js';

// Only authoritative, supported currency codes and exact monetary values.
function safeInteger(text) {
  if (typeof text === 'number') return Number.isSafeInteger(text) ? text : null;
  if (typeof text !== 'string' || !/^-?\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
}

export function formatHubMinor(amount, currency, locale) {
  const code = normalizeCurrency(currency);
  const minor = safeInteger(amount);
  if (!code || minor === null) return null;
  // Shared helper uses a number for Intl. Reject any decimal that would
  // lose minor-unit precision when converted to a JS number.
  const major = Number(fromMinor(minor, code));
  if (!Number.isFinite(major) || major.toFixed(currencyExponent(code)) !== fromMinor(minor, code)) return null;
  return formatMoney(minor, code, locale);
}

export function formatHubMajor(amount, currency, locale) {
  const code = normalizeCurrency(currency);
  if (!code || (typeof amount !== 'string' && typeof amount !== 'number')) return null;
  if (typeof amount === 'number' && !Number.isFinite(amount)) return null;
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount));
  if (!match) return null;
  const exp = currencyExponent(code);
  const frac = (match[3] || '').replace(/0+$/, '');
  if (frac.length > exp) return null;
  const minor = safeInteger(match[1] + match[2] + frac.padEnd(exp, '0'));
  return formatHubMinor(minor, code, locale);
}
