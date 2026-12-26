import { getCreditMinorUnits } from '../../lib/creditCurrency';
import { formatAdminMinor } from './creditAdminAmounts';

export function reportCurrency(value) {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return /^[A-Z]{3}$/.test(code) ? code : '';
}

export function reportMinor(value, currency, locale) {
  return formatAdminMinor(value, reportCurrency(currency), locale);
}

// payments.amount/helper_payout and their aggregate sums are SQL NUMERIC
// major-unit decimals. Parse reported decimal strings exactly; never invent
// the currency, round excess precision, or convert through Number.
export function reportMajor(value, currency, locale) {
  const code = reportCurrency(currency);
  if (!code || (typeof value !== 'number' && typeof value !== 'string')) return '—';
  if (typeof value === 'number' && (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)) return '—';
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value));
  if (!match) return '—';
  const [, sign, whole, fraction = ''] = match;
  const digits = getCreditMinorUnits(code);
  if (fraction.slice(digits).replace(/0/g, '') !== '') return `${code} ${sign}${whole}.${fraction}`;
  const amount = BigInt(whole) * 10n ** BigInt(digits) + BigInt(fraction.slice(0, digits).padEnd(digits, '0') || '0');
  return reportMinor(sign === '-' ? -amount : amount, code, locale);
}

export function reportCount(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (!/^\d+$/.test(String(value))) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

export function recordScope(row, fields) {
  return row ? JSON.stringify(fields.map(field => row[field] ?? null)) : '';
}

export function statusTone(status) {
  if (['completed', 'released', 'resolved', 'captured', 'paid'].includes(status)) return 'ok';
  if (['failed', 'dead_letter', 'denied', 'reversed', 'disputed', 'cancelled'].includes(status)) return 'error';
  if (['pending', 'processing', 'authorized', 'under_review', 'open'].includes(status)) return 'pending';
  return 'info';
}
