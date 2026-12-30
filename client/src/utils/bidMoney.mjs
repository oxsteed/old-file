import { normalizeCurrency, isMinorAmount, toMinor, formatMoney } from '../shared/money.js';

export function bidPrice(bid) {
  const currency = normalizeCurrency(bid?.currency_code);
  if (!currency) return null;
  const raw = bid?.amount_cents;
  const major = bid?.amount;
  const amount = raw == null
    ? (major == null || String(major).trim() === '' || !/^\d+(?:\.\d+)?$/.test(String(major)) ? null : toMinor(String(major), currency))
    : (String(raw).trim() === '' ? null : Number(raw));
  return isMinorAmount(amount) ? { currency, amount } : null;
}
export function bidPriceLabel(bid, locale, unavailable = '—') {
  const price = bidPrice(bid);
  return price ? formatMoney(price.amount, price.currency, locale) : unavailable;
}
