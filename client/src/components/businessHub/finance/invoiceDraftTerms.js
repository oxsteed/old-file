import {DEFAULT_CREDIT_CURRENCIES,getCreditMinorUnits} from '../../../lib/creditCurrency';
import {normalizeCurrency,currencyExponent} from '../../../shared/money';
function businessHubCurrencyMinorUnits(v){const c=typeof v==='string'?v.trim().toUpperCase():null;return DEFAULT_CREDIT_CURRENCIES.includes(c)?getCreditMinorUnits(c):normalizeCurrency(c)?currencyExponent(c):null;}
function invalid(){throw Object.assign(Error('Invoice amounts must be valid, exact amounts in the selected currency'),{status:400,code:'invoice_terms_invalid'});}
function decimal(value,precision,{blank=false,max=999999999999n}={}){
 if(blank&&(value===''||value==null))return 0n;
 if(!['string','number'].includes(typeof value))invalid();
 const raw=String(value).trim().replace(',','.');
 if(!/^\d+(?:\.\d+)?$/.test(raw))invalid();
 const [whole,fraction='']=raw.split('.'),trimmed=fraction.replace(/0+$/,'');
 if(trimmed.length>precision||whole.length>12)invalid();
 const n=BigInt(whole)*10n**BigInt(precision)+BigInt(trimmed.padEnd(precision,'0')||'0');if(n>max)invalid();return n;
}
function round(n,d){return (n+d/2n)/d;}
function major(n,units){const scale=10n**BigInt(units);return Number(n)/Number(scale);}
function buildInvoiceDraftAmounts(rows,tax,currency){
 const units=businessHubCurrencyMinorUnits(currency);
 if(!Number.isInteger(units)||!Array.isArray(rows)||!rows.length||rows.length>100)invalid();
 const taxBps=decimal(tax,2,{blank:true,max:10000n});
 const scale=10n**BigInt(units);
 let item=0n,discount=0n,fee=0n;
 const line_items=rows.map(r=>{
  const description=typeof r?.description==='string'?r.description.trim():'';
  if(!description||description.length>500)invalid();
  const type=r.type??'item';if(!['item','discount','fee'].includes(type))invalid();
  const qty=decimal(r.quantity,6,{max:1000000000000n}),price=decimal(r.unit_price,units,{max:1000000000000n});
  // The legacy invoice columns persist at two major decimal places. Keep
  // exact supported native precision; refuse amounts that cannot be stored.
  if(units===3&&price%10n!==0n)invalid();
  const line=round(qty*price,1000000n);
  if(units===3&&line%10n!==0n)invalid();
  if(type==='item')item+=line;else if(type==='discount')discount+=line;else fee+=line;
  return {description,type,quantity:Number(qty)/1000000,unit_price:major(price,units)};
 });
 if(discount>item)invalid();
 const subtotal=item-discount,taxAmt=round(subtotal*taxBps,10000n),total=subtotal+taxAmt+fee;
 if(units===3&&(taxAmt%10n!==0n||total%10n!==0n))invalid();
 if(total*100n>999999999999n*scale)invalid();
 return {line_items,invoice_tax_rate:Number(taxBps)/100,subtotal:major(subtotal,units),taxAmt:major(taxAmt,units),total:major(total,units),discountTotal:major(discount,units),feeTotal:major(fee,units)};
}
export {buildInvoiceDraftAmounts};
