// Legacy business service prices are stored in fixed 1/100 major-unit
// integers. Match the server platform registry's verified two-decimal
// currencies (parity tested); never infer USD when absent.
export const BUSINESS_SERVICE_CENT_CURRENCIES=Object.freeze([
  'AED','AUD','BRL','CAD','CHF','CNY','CZK','DOP','EGP','EUR','GBP','HKD','HTG','HUF','ILS','INR',
  'MAD','MXN','NGN','NOK','NZD','PHP','PLN','RON','SAR','SEK','SGD','THB','TRY','USD','ZAR'
]);
export function businessServiceCurrency(code) {
  if(typeof code!=='string'||!BUSINESS_SERVICE_CENT_CURRENCIES.includes(code))return null;
  return code;
}
export function businessServicePrice(service) {
  if(!service)return null;
  const currency=businessServiceCurrency(service.currency_code===undefined?service.currency:service.currency_code);
  if(!currency)return null;
  const raw=service.base_price_cents;
  if(raw===null||raw===undefined||raw==='')return null;
  const amountMinor=Number(raw);
  if(!Number.isSafeInteger(amountMinor)||amountMinor<0)return null;
  return {currency,amountMinor};
}
