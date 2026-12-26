import { normalizeCurrency, currencyExponent } from '../shared/money';
import { MAX_BUDGET_CENTS } from '../shared/jobSchema';
import { getDefaultCurrency } from '../lib/countries';

// The existing job edit/budget mirror contract still stores hundredths.
// Never publish a priced job in a different exponent until that contract
// is upgraded. Open-to-bids does not contain a monetary amount.
export function jobBudgetCurrency(user) {
  const raw = user?.preferred_currency || (user?.country ? getDefaultCurrency(user.country) : 'USD');
  const code = String(raw || '').trim().toUpperCase();
  return normalizeCurrency(code);
}
export function supportsPricedJob(currency) {
  return Boolean(normalizeCurrency(currency)) && currencyExponent(currency) === 2;
}
export function exactJobBudgetMinor(value, currency) {
  if (!supportsPricedJob(currency)) return null;
  const input = String(value ?? '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(input)) return null;
  const [whole, fraction=''] = input.split('.');
  const minor = BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0')||'0');
  return minor > 0n && minor <= BigInt(MAX_BUDGET_CENTS) ? Number(minor) : null;
}
export function appendJobBudget(fd, type, value, currency) {
  if (!normalizeCurrency(currency)) return false;
  if (type === 'open') { fd.append('currency_code',currency);fd.append('budget_type','open');return true; }
  if (!['fixed','hourly'].includes(type)) return false;
  const exact = exactJobBudgetMinor(value, currency);
  if (exact === null) return false;
  fd.append('currency_code', currency);
  fd.append('budget_type', type);
  fd.append('budget_min_cents', String(exact));
  if(type==='fixed')fd.append('budget_max_cents',String(exact));
  return true;
}
