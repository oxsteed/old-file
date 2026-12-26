import { getCreditMinorUnits } from '../../lib/creditCurrency';
export function exactAdminInteger(value){
 if(typeof value==='bigint')return value;
 if(typeof value==='number')return Number.isSafeInteger(value)?BigInt(value):null;
 if(typeof value==='string'&&/^-?\d+$/.test(value))return BigInt(value);
 return null;
}
export function formatAdminMinor(value,currency,locale='en',metadata={}){
 const amount=exactAdminInteger(value);
 if(amount===null||typeof currency!=='string'||!/^[A-Z]{3}$/.test(currency))return '—';
 const digits=getCreditMinorUnits(currency,metadata),scale=10n**BigInt(digits),abs=amount<0n?-amount:amount,whole=abs/scale,frac=abs%scale;
 const fmt=new Intl.NumberFormat(locale,{currency,style:'currency',currencyDisplay:'code',minimumFractionDigits:digits,maximumFractionDigits:digits});
 const decimal=digits?new Intl.NumberFormat(locale,{minimumIntegerDigits:digits,useGrouping:false}).format(Number(frac)):'';
 return fmt.formatToParts(amount<0n?(whole===0n?-0:-whole):whole).map(part=>part.type==='fraction'?decimal:part.value).join('');
}
export function formatReportedInteger(value,locale='en'){
 const integer=exactAdminInteger(value);
 return integer===null?'—':new Intl.NumberFormat(locale).format(integer);
}
