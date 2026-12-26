// Pooled campaign amounts are USD major-unit decimal values (not cents).
// Do not use a default 0 or default deposit fraction for missing fields.
export function campaignNumber(value) {
  if(value===null||value===undefined||value===''||typeof value==='boolean') return null;
  const n=Number(value);
  return Number.isFinite(n)?n:null;
}
export function campaignUsd(value,language='en'){
  const n=campaignNumber(value);
  if(n===null)return '—';
  try{return new Intl.NumberFormat(language==='ht'?'fr-HT':language,{style:'currency',currency:'USD'}).format(n);}
  catch{return new Intl.NumberFormat('en',{style:'currency',currency:'USD'}).format(n);}
}
export function campaignDepositRate(value){
  const n=campaignNumber(value);
  return n!==null&&n>=0&&n<=1?n:null;
}
export function campaignPercent(value,language='en'){
  const n=campaignNumber(value);
  if(n===null)return '—';
  try{return new Intl.NumberFormat(language==='ht'?'fr-HT':language,{style:'percent',maximumFractionDigits:2}).format(n);}
  catch{return new Intl.NumberFormat('en',{style:'percent',maximumFractionDigits:2}).format(n);}
}
export function campaignProgress(campaign){
  const direct=campaignNumber(campaign?.moq_pct);
  if(direct!==null)return Math.max(0,Math.min(100,Math.round(direct)));
  const target=campaignNumber(campaign?.target_moq),committed=campaignNumber(campaign?.current_committed_qty);
  return target!==null&&target>0&&committed!==null?Math.max(0,Math.min(100,Math.round(committed/target*100))):null;
}
export function campaignDate(value,language='en'){
  if(!value)return '—';
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return '—';
  // Server calendar dates are date-only. Keep that day across timezones.
  const dateOnly=/^\d{4}-\d{2}-\d{2}$/.test(String(value));
  return new Intl.DateTimeFormat(language==='ht'?'fr-HT':language,{dateStyle:'medium',...(dateOnly?{timeZone:'UTC'}:{})}).format(date);
}
