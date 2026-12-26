import {useCallback,useEffect,useRef,useState} from 'react';
import {getCreditMinorUnits} from './creditCurrency';
import {moneyMinor} from './moneyExact';

export function accountScope(user){return JSON.stringify([user?.id??null,user?.role??null,user?.email??null]);}
export function useActiveAccount(){
 const active=useRef(false);
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 return active;
}
export function useCreditRead(scope,load,enabled=true){
 const [state,setState]=useState({scope:null,status:'loading',data:null});
 const serial=useRef(0),mounted=useRef(false);
 const refresh=useCallback(async()=>{
  if(!enabled||!mounted.current)return null;
  const version=++serial.current;setState({scope,status:'loading',data:null});
  try{
   const data=await load();
   if(version===serial.current&&mounted.current){setState({scope,status:'ready',data});return data;}
  }catch(error){if(version===serial.current&&mounted.current)setState({scope,status:error?.response?.status===404?'not_found':'error',data:null});}
  return null;
 },[scope,load,enabled]);
 useEffect(()=>{mounted.current=true;if(enabled)refresh();return()=>{mounted.current=false;serial.current++;};},[refresh,enabled]);
 const visible=enabled&&state.scope===scope?state:{status:'loading',data:null};
 return {...visible,refresh};
}
export function currencyCode(value){
 if(typeof value!=='string'||!(/^[A-Za-z]{3}$/.test(value.trim())))return null;
 return value.trim().toUpperCase();
}
export function exactWhole(value){
 if(typeof value==='bigint')return value;
 if(typeof value==='number'&&!Number.isSafeInteger(value))return null;
 if(typeof value!=='string'&&typeof value!=='number')return null;
 if(!/^-?\d+$/.test(String(value))||/[^\d-]/.test(String(value)))return null;
 try{return BigInt(value);}catch{return null;}
}
export function exactDecimal(value){
 if(typeof value!=='string'&&typeof value!=='number')return null;
 if(typeof value==='number'&&(!Number.isFinite(value)||Math.abs(value)>Number.MAX_SAFE_INTEGER))return null;
 const m=/^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value));
 if(!m||m[0]!==String(value)||((m[3]||'').length>15))return null;
 return {negative:m[1]==='-',whole:m[2],fraction:m[3]||''};
}
// Some legacy DTO fields are named "cents" but represent fixed hundredths
// of their major-unit amount, irrespective of currency. Only use this where
// that exact contract is documented; never treat it as native minor units.
export function hundredthsToMajor(value){
 const n=exactWhole(value);if(n===null)return null;
 const a=n<0n?-n:n;return `${n<0n?'-':''}${a/100n}.${String(a%100n).padStart(2,'0')}`;
}
export function majorHundredths(value){
 const d=exactDecimal(value);if(!d||d.fraction.slice(2).replace(/0/g,''))return null;
 const n=BigInt(d.whole)*100n+BigInt(d.fraction.slice(0,2).padEnd(2,'0')||'0');
 return d.negative?-n:n;
}
export function formatMajorExact(value,currency,locale='en'){
 const d=exactDecimal(value);if(!d)return '—';
 const code=currencyCode(currency);
 const fractionText=code?d.fraction.replace(/0+$/,''):d.fraction;
 const units=Math.max(code?getCreditMinorUnits(code):0,fractionText.length);
 try{
  const lang=locale==='ht'?'fr-HT':locale;
  const formatter=new Intl.NumberFormat(lang,{...(code?{style:'currency',currency:code}:{}),minimumFractionDigits:units,maximumFractionDigits:units});
  const whole=BigInt(d.whole);
  const signed=d.negative?(whole===0n?-0:-whole):whole;
  const fraction=units?new Intl.NumberFormat(lang,{useGrouping:false,minimumIntegerDigits:units,maximumFractionDigits:0}).format(Number(fractionText.padEnd(units,'0')||'0')):'';
  return formatter.formatToParts(signed).map(part=>part.type==='fraction'?fraction:part.value).join('');
 }catch{return '—';}
}
export function formatMinorExact(value,currency,locale='en'){
 const n=exactWhole(value),code=currencyCode(currency);
 return n===null||!code?'—':moneyMinor(n,code,locale);
}
export function formatDateExact(value,locale='en'){
 if(!value)return '—';const d=new Date(value);if(!Number.isFinite(d.getTime()))return '—';
 return d.toLocaleDateString(locale==='ht'?'fr-HT':locale,{month:'short',day:'numeric',year:'numeric',...(/^\d{4}-\d{2}-\d{2}$/.test(String(value))?{timeZone:'UTC'}:{})});
}
export function actualTotal(value){const n=exactWhole(value);return n===null||n<0n||n>BigInt(Number.MAX_SAFE_INTEGER)?null:Number(n);}
