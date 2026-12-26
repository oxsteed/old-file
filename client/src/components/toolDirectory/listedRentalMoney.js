import {formatMajorExact,currencyCode} from '../../lib/creditCustomerRead';
import {CURRENCY_EXPONENTS} from '../../shared/money';
export function actualRentalAmount(value){
 if(typeof value!=='number'&&typeof value!=='string')return false;
 return /^\d+(?:\.\d+)?$/.test(String(value))&&Number.isFinite(Number(value));
}
export function knownRentalCurrency(value){
 const code=currencyCode(value);
 if(!code)return null;
 try{if(Intl.supportedValuesOf('currency').includes(code))return code;}catch{}
 return Object.prototype.hasOwnProperty.call(CURRENCY_EXPONENTS,code)?code:null;
}
export function listedRentalMoney(amount,currency,locale,unknown='—',currencyUnknown=''){
 if(!actualRentalAmount(amount))return unknown;
 const code=knownRentalCurrency(currency);
 const result=formatMajorExact(amount,code,locale);
 return !code&&currencyUnknown?result+' · '+currencyUnknown:result;
}
/** Match the existing tool booking service: positive daily major rate ×
 * inclusive calendar days, stored to 2 decimal major digits. No FX. */
export function rentalEstimate(rate,start,end){
 if(!actualRentalAmount(rate)||Number(rate)<=0||!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end))return null;
 const a=new Date(start),b=new Date(end);
 if(!Number.isFinite(a.getTime())||!Number.isFinite(b.getTime())||a.toISOString().slice(0,10)!==start||b.toISOString().slice(0,10)!==end||b<=a)return null;
 const days=(b.getTime()-a.getTime())/86400000+1;
 const parts=String(rate).split('.');
 // Existing listing parser stores two decimal major digits; do not
 // reinterpret more precise unsupported legacy data.
 if(parts[1]?.length>2&&/[1-9]/.test(parts[1].slice(2)))return null;
 const cents=BigInt(parts[0])*100n+BigInt((parts[1]||'').slice(0,2).padEnd(2,'0')||'0');
 const total=cents*BigInt(days);
 if(total>BigInt(Number.MAX_SAFE_INTEGER)||total<=0n)return null;
 const decimal=String(total).padStart(3,'0');
 return {days,amount:decimal.slice(0,-2)+'.'+decimal.slice(-2),wire:Number(total)/100};
}
