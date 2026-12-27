import { formatDate, formatMoney, detectLocale } from '../../../lib/format';
import { formatHubMinor, formatHubMajor } from '../../../utils/businessHubMoney';
import { normalizeCurrency } from '../../../shared/money';

export function validFinancialRows(rows) {
  return Array.isArray(rows) && rows.every(row => row && typeof row === 'object' && !Array.isArray(row));
}
export function hubMinor(amount, currency, t, minorUnits) {
  return formatHubMinor(amount, currency, detectLocale(), minorUnits) ?? t('businessHub.financialAmountUnavailable');
}
export function hubMajor(amount, currency, t, minorUnits) {
  return formatHubMajor(amount, currency, detectLocale(), minorUnits) ?? t('businessHub.financialAmountUnavailable');
}
export function hubInvoicePreview(amount, currency, t) {
  const code = normalizeCurrency(currency);
  return code && Number.isFinite(amount) ? formatMoney(amount, { currency: code }) : t('businessHub.financialAmountUnavailable');
}
export function fmtDate(d) {
  if (!d) return '-';
  const dateOnly = String(d).split('T')[0];
  return formatDate(`${dateOnly}T00:00:00`, { month: 'short', day: 'numeric', year: 'numeric' });
}
