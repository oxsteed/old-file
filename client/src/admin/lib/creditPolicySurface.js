import { getCreditMinorUnits } from '../../lib/creditCurrency';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../api/authSessionEpoch';
import { formatAdminMinor } from './creditAdminAmounts';
export const creditAdminScopeKey=user=>JSON.stringify([user?.id??null,user?.role??null,currentAuthEpoch()]);
export const creditAdminCurrent=epoch=>isCurrentAuthEpoch(epoch);
export const creditAdminEpoch=currentAuthEpoch;
export const validCurrency=value=>typeof value==='string'&&/^[A-Z]{3}$/.test(value);
const STATION_ZERO=new Set(['BIF','CLP','DJF','GNF','ISK','JPY','KMF','KRW','PYG','RWF','UGX','VND','VUV','XAF','XOF','XPF']);
const STATION_THREE=new Set(['BHD','IQD','JOD','KWD','LYD','OMR','TND']);
export const stationMinorUnits=code=>STATION_ZERO.has(code)?0:STATION_THREE.has(code)?3:2;
export function parseExactMinor(value,currency,{allowZero=false,station=false}={}){
 if(!validCurrency(currency)||!['string','number'].includes(typeof value))return null;
 const text=String(value).trim().replace(',','.');
 const match=/^(?:([0-9]+)(?:\.([0-9]+))?|\.([0-9]+))$/.exec(text);
 if(!match)return null;
 const units=station?stationMinorUnits(currency):getCreditMinorUnits(currency),frac=match[2]??match[3]??'';
 if(frac.length>units)return null;
 const amount=BigInt(match[1]||0)*10n**BigInt(units)+BigInt(frac.padEnd(units,'0')||0);
 return amount>=(allowZero?0n:1n)&&amount<=BigInt(Number.MAX_SAFE_INTEGER)?Number(amount):null;
}
export function parseUnsignedInteger(value,{min=0,max=Number.MAX_SAFE_INTEGER}={}){
 if(!['string','number'].includes(typeof value)||!/^\d+$/.test(String(value).trim()))return null;
 const n=Number(value);
 return Number.isSafeInteger(n)&&n>=min&&n<=max?n:null;
}
export function formatPolicyMoney(value,currency,locale){
 return formatAdminMinor(value,typeof currency==='string'?currency.toUpperCase():currency,locale||document.documentElement.lang||'en');
}
export function formatStationMoney(value,currency,locale='en'){
 if(!validCurrency(currency)||value==null||!/^[-]?\d+$/.test(String(value))||(typeof value==='number'&&!Number.isSafeInteger(value)))return '—';
 try{
  const amount=BigInt(value),units=stationMinorUnits(currency),scale=10n**BigInt(units),abs=amount<0n?-amount:amount,whole=abs/scale;
  const language=locale==='ht'?'fr-HT':locale;
  const fraction=units?new Intl.NumberFormat(language,{useGrouping:false,minimumIntegerDigits:units}).format(Number(abs%scale)):'';
  return new Intl.NumberFormat(language,{style:'currency',currency,currencyDisplay:'code',minimumFractionDigits:units,maximumFractionDigits:units}).formatToParts(amount<0n?(whole===0n?-0:-whole):whole).map(p=>p.type==='fraction'?fraction:p.value).join('');
 }catch{return '—';}
}
export function formatMicros(value){
 if(value==null||!/^\d+$/.test(String(value)))return '—';
 const micros=BigInt(value);return `${micros/1000000n}.${String(micros%1000000n).padStart(6,'0')}`;
}

export function minorInputText(amount,currency){
 const units=getCreditMinorUnits(currency),scale=10n**BigInt(units),n=BigInt(amount);
 return units?String(n/scale)+'.'+String(n%scale).padStart(units,'0'):String(n);
}
