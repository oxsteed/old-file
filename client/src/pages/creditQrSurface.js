import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch.js';

// Match server/utils/currencyPrecision.js for Stations, not locale-derived
// rounding (CLDR and the device locale can disagree on currency precision).
const ZERO = new Set(['BIF','CLP','DJF','GNF','ISK','JPY','KMF','KRW','PYG','RWF','UGX','VND','VUV','XAF','XOF','XPF']);
const THREE = new Set(['BHD','IQD','JOD','KWD','LYD','OMR','TND']);
export const currencyCode = value => typeof value==='string'&&/^[A-Z]{3}$/i.test(value.trim())?value.trim().toUpperCase():null;
export const currencyUnits = code => ZERO.has(code)?0:THREE.has(code)?3:2;
export function exactMajorToMinor(value, currency) {
 const code=currencyCode(currency);
 if(!code||typeof value!=='string'&&typeof value!=='number')return null;
 const normalized=String(value).trim().replace(',','.');
 const parts=/^(?:([0-9]+)(?:\.([0-9]+))?|\.([0-9]+))$/.exec(normalized);
 if(!parts)return null;
 const units=currencyUnits(code), fraction=parts[2]??parts[3]??'';
 if(fraction.length>units)return null;
 const minor=BigInt(parts[1]||'0')*10n**BigInt(units)+BigInt(fraction.padEnd(units,'0')||'0');
 return minor>0n&&minor<=BigInt(Number.MAX_SAFE_INTEGER)?Number(minor):null;
}
export function exactMinorMoney(value,currency,locale='en'){
 const code=currencyCode(currency);
 if(!code||value==null||typeof value==='number'&&!Number.isSafeInteger(value)||!/^[-]?\d+$/.test(String(value)))return '—';
 try{
  const minor=BigInt(String(value)), units=currencyUnits(code),scale=10n**BigInt(units),abs=minor<0n?-minor:minor,whole=abs/scale;
  const language=locale==='ht'?'fr-HT':locale;
  const fraction=units?new Intl.NumberFormat(language,{useGrouping:false,minimumIntegerDigits:units}).format(Number(abs%scale)):'';
  return new Intl.NumberFormat(language,{style:'currency',currency:code,minimumFractionDigits:units,maximumFractionDigits:units}).formatToParts(minor<0n?(whole===0n?-0:-whole):whole).map(p=>p.type==='fraction'?fraction:p.value).join('');
 }catch{return '—';}
}
export const scopedCreditKey=user=>JSON.stringify([user?.id??null,user?.role??null,currentAuthEpoch()]);
export function sessionCurrent(epoch){return isCurrentAuthEpoch(epoch);}
