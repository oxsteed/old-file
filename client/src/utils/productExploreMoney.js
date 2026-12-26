import { normalizeCurrency, formatMoney, toMinor } from '../shared/money.js';

export const MAX_PRODUCT_MINOR = 2147483647;
export function exactProductMinor(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) return null;
  const minor=Number(value);
  return Number.isSafeInteger(minor) && minor >= 0 && minor <= MAX_PRODUCT_MINOR ? minor : null;
}
export function productPrice(product) {
  const currency=normalizeCurrency(product?.currency ?? product?.currency_code);
  const minor=exactProductMinor(product?.price_cents);
  return currency&&minor!==null ? {currency,minor} : null;
}
export function productPriceLabel(product,locale) {
  const amount=productPrice(product);
  return amount?formatMoney(amount.minor,amount.currency,locale):null;
}
export function productAvailable(product) {
  return product?.is_available===true;
}
export function productQuantity(value) {
  if (typeof value !== 'number' && !(typeof value==='string'&&/^\d+$/.test(value))) return null;
  const n=Number(value);return Number.isInteger(n)&&n>=1&&n<=999?n:null;
}
export function productPriceFilter(value,currency) {
  if(value==='')return null;
  if(!normalizeCurrency(currency)||typeof value!=='string'||!/^\d+(?:\.\d*)?$/.test(value))return undefined;
  const minor=toMinor(value,currency);
  return minor!==null&&minor<=MAX_PRODUCT_MINOR?minor:undefined;
}
export function matchingProductPrice(first,second) {
  const a=productPrice(first),b=productPrice(second);
  return !!a&&!!b&&a.currency===b.currency&&a.minor===b.minor;
}
