// Read-only formatting of the legacy sourcing/PO major-unit USD fields.
// Checkout uses the server quote's integer minor units instead.
export function knownNumber(value) {
  if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) return null;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
export function displayUsd(value, language) {
  const number = knownNumber(value);
  return number === null ? '—' : new Intl.NumberFormat(language || 'en', { style: 'currency', currency: 'USD' }).format(number);
}
export function displayDate(value, language) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(language || 'en', {
    dateStyle: 'medium', ...(/^\d{4}-\d{2}-\d{2}$/.test(value) ? { timeZone: 'UTC' } : {}),
  }).format(date) : '—';
}
export function outstandingUsd(due, paid) {
  const dueValue = knownNumber(due), paidValue = knownNumber(paid);
  return dueValue === null || paidValue === null ? null : Math.max(0, dueValue - paidValue);
}
