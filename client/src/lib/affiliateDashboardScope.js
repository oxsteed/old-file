import { formatAdminMinor, exactAdminInteger, formatReportedInteger } from '../admin/lib/creditAdminAmounts';
import { detectLocale } from './format';

export function affiliateMinor(value, currency = 'USD') {
  const code = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
  return formatAdminMinor(value, code, detectLocale());
}
export function affiliateNumber(value) { return formatReportedInteger(value, detectLocale()); }
export function affiliateSum(values) {
  let total = 0n;
  for (const value of values) {
    const n = exactAdminInteger(value);
    if (n === null) return null;
    total += n;
  }
  return total;
}
export function usdMajorToMinor(value) {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? ''));
  if (!match) return null;
  const [, sign, whole, fraction = ''] = match;
  const n = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0') || '0');
  return sign ? -n : n;
}
export function kitEstimate(items, reported) {
  if (!Array.isArray(items) || !items.length) return '—';
  const available = items.filter(line => (line.effectiveAvailable ?? line.available));
  if (!available.length) return '—';
  const distinct = new Set(available.map(line => line.effectiveCurrency || line.currency));
  if (distinct.size !== 1 || [...distinct].some(code => !/^[A-Z]{3}$/i.test(String(code || '')))) return '—';
  return affiliateMinor(reported, [...distinct][0]);
}
export function payoutClaimPeriod(month, claimAll, now = new Date()) {
  if (!Number.isFinite(now.getTime())) return null;
  if (claimAll) return { periodStart: '2000-01-01T00:00:00.000Z', periodEnd: now.toISOString() };
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month || '')) return null;
  const start = new Date(month + '-01T00:00:00.000Z');
  if (!Number.isFinite(start.getTime()) || start >= now) return null;
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  return { periodStart: start.toISOString(), periodEnd: new Date(Math.min(end.getTime(), now.getTime())).toISOString() };
}
export function createAffiliateReadScope() {
  const sequences = new Map();
  return {
    begin(key) {
      const seq = (sequences.get(key) || 0) + 1;
      sequences.set(key, seq);
      return () => sequences.get(key) === seq;
    },
    invalidate(key) { sequences.set(key, (sequences.get(key) || 0) + 1); },
    invalidateAll(except = []) { for (const key of sequences.keys()) if (!except.includes(key)) this.invalidate(key); },
  };
}
