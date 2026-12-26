// Display stored money in its native currency. Historical *_cents field
// names carry integer minor units; never infer currency or invent zeros.
import { getCreditMinorUnits } from '../../../lib/creditCurrency';
import { moneyMinor } from '../../../lib/moneyExact';

export function adminCurrency(value) {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(code)) return null;
  try {
    if (Intl.supportedValuesOf && !Intl.supportedValuesOf('currency').includes(code)) return null;
    new Intl.NumberFormat(undefined, { style: 'currency', currency: code });
    return code;
  } catch { return null; }
}

function exactMinor(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  if (typeof value !== 'number' && typeof value !== 'string' && typeof value !== 'bigint') return null;
  if (!/^-?\d+$/.test(String(value))) return null;
  try { return BigInt(value); } catch { return null; }
}

export function adminMoney(value, currency) {
  const code = adminCurrency(currency);
  const amount = exactMinor(value);
  return code && amount !== null ? moneyMinor(amount, code, undefined) : '—';
}

// Used for existing translation strings that interpolate amount and ISO
// code separately; the decimal representation is exact and never rounded.
export function adminMajorText(value, currency) {
  const code = adminCurrency(currency);
  const amount = exactMinor(value);
  if (!code || amount === null) return '—';
  const digits = getCreditMinorUnits(code);
  const raw = String(amount < 0n ? -amount : amount).padStart(digits + 1, '0');
  return (amount < 0n ? '-' : '') + (digits ? `${raw.slice(0,-digits)}.${raw.slice(-digits)}` : raw);
}

export function adminStatusTone(status) {
  if (['completed','approved','paid','active','succeeded','posted'].includes(status)) return 'ok';
  if (['failed','rejected','revoked','clawed_back','closed','voided'].includes(status)) return 'error';
  if (['requested','pending','processing','finalized','suspended'].includes(status)) return 'pending';
  return 'info';
}
