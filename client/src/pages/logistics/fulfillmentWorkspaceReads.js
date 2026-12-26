import { useEffect, useRef, useState, useCallback } from 'react';

// Only the currently selected tab and account can publish records. A retry
// or paging request hides the prior page, including on access denial.
export function useFulfillmentList(reader, offset = 0) {
  const [state,setState] = useState({offset,loading:true, records:null, total:null, error:null});
  const [reload,setReload] = useState(0);
  const revision = useRef(0);
  useEffect(() => {
    const v = ++revision.current;
    setState({offset,loading:true, records:null, total:null, error:null});
    Promise.resolve().then(() => reader(offset)).then(result => {
      if (revision.current !== v) return;
      if (!Array.isArray(result?.records)) throw new Error('Unavailable list');
      const total = numberOrNull(result.total);
      setState({offset,loading:false, records:result.records,total:total != null && Number.isSafeInteger(total) && total >= (result.records.length ? offset+result.records.length : 0) ? total : null,error:null});
    }).catch(err => {
      if (revision.current !== v) return;
      setState({offset,loading:false,records:null,total:null,error:err?.response?.status === 403 ? 'forbidden' : 'unavailable'});
    });
    return () => { revision.current += 1; };
  },[reader,offset,reload]);
  const retry = useCallback(() => { revision.current += 1; setState({offset,loading:true,records:null,total:null,error:null}); setReload(n=>n+1); },[offset]);
  return state.offset===offset?{...state,retry}:{offset,loading:true,records:null,total:null,error:null,retry};
}
export function numberOrNull(raw) {
  if (raw == null || (typeof raw === 'string' && raw.trim() === '') || (typeof raw !== 'string' && typeof raw !== 'number')) return null;
  const n=Number(raw);
  return Number.isFinite(n) ? n : null;
}
export function listPayload(response, key='data') {
  return {records:response?.[key],total:response?.total};
}
export function localNumber(value,locale) {
  const number=numberOrNull(value);
  return number === null ? '—' : new Intl.NumberFormat(locale,{maximumFractionDigits:4}).format(number);
}
export function localDate(value,locale) {
  if (!value) return '—';
  const date=new Date(value);
  return Number.isNaN(date.getTime())?'—':new Intl.DateTimeFormat(locale,{dateStyle:'medium'}).format(date);
}
