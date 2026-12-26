// Exact read-only scope helpers for the licence operations sections.
import { exactAdminInteger, formatAdminMinor } from '../../../../lib/creditAdminAmounts';

export const isCaseId = value => /^\d{1,18}$/.test(String(value ?? ''));
export const isCountry = value => /^[A-Z]{2}$/.test(String(value ?? ''));
export const isCurrency = value => /^[A-Z]{3}$/.test(String(value ?? ''));
export const safeMinor = value => exactAdminInteger(value) !== null;
export function licenceMoney(value, currency, locale) {
  return formatAdminMinor(value, typeof currency === 'string' ? currency.trim().toUpperCase() : '', locale === 'ht' ? 'fr-HT' : locale || 'en');
}
export function sameRecord(a, b, fields) {
  return !!a && !!b && fields.every(field => String(a[field] ?? '') === String(b[field] ?? ''));
}
export function validResponseFields(body, arrayKeys) {
  return !!body && arrayKeys.every(key => Array.isArray(body[key]));
}
export function dateOnly(value) {
  if (typeof value !== 'string') return '—';
  const match = /^\d{4}-\d{2}-\d{2}/.exec(value);
  return match ? match[0] : '—';
}
