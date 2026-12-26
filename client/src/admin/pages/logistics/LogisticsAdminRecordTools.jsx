import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { knownCount, parseMajorUsd, formatMajorUsd } from '../../../pages/logistics/logisticsFinanceDisplay';
import '../../../styles/logistics/LogisticsAdminRecords.css';
import AdminErrorState from '../../lib/AdminErrorState';

export const recordRoot = 'lx-page logistics-experience logistics-operator logistics-admin-experience lx-admin-records';
export const count = (value, locale) => knownCount(value)?.toLocaleString(locale) ?? '—';
export const money = formatMajorUsd;
const STATUS_ALIAS={in_production:'production',customs_review:'at_customs',cleared:'customs_cleared',warehoused:'at_warehouse'};
export const statusLabel=(t,status)=>t(`logistics.status.${STATUS_ALIAS[status]||status}`,{defaultValue:status?.replace(/_/g,' ')||t('logistics.admin.unknownStatus')});
// Unit prices have four decimals in supplier_quotes; retain precision without
// floating-point rounding before review. Actual order totals remain two decimals.
export function unitMoney(value, locale) {
  const match = /^(\d+)(?:\.(\d{1,4}))?$/.exec(String(value ?? ''));
  if (!match) return '—';
  const formatter = new Intl.NumberFormat(locale, {style:'currency',currency:'USD',minimumFractionDigits:4,maximumFractionDigits:4});
  const decimals = new Intl.NumberFormat(locale,{useGrouping:false,minimumIntegerDigits:4}).format(Number((match[2]||'').padEnd(4,'0')));
  return formatter.formatToParts(BigInt(match[1])).map(part=>part.type==='fraction'?decimals:part.value).join('');
}
export function dateText(value, locale) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.toLocaleDateString(locale) : '—';
}
export function validMoney(value) { return parseMajorUsd(value) !== null; }
export function requireRows(value) {
  if (!Array.isArray(value)) throw new Error('Invalid list response');
  return value;
}
export function useRecordRead(scope, read) {
  const seq = useRef(0);
  const [state,setState] = useState({ scope:null, phase:'loading', data:null });
  const reload = async () => {
    const token = ++seq.current;
    setState({scope,phase:'loading',data:null});
    try {
      const data = await read();
      if (token===seq.current) setState({scope,phase:'ready',data});
    } catch (error) {
      if (token===seq.current) setState({scope,phase:'error',error,data:null});
    }
  };
  useEffect(()=>{reload();return()=>{seq.current+=1;};},[scope]);
  return {...(state.scope===scope?state:{phase:'loading',data:null}),reload};
}
export function useMutationLock() {
  const lock=useRef(false);
  const active=useRef(true);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  const [saving,setSaving]=useState(false);
  const run=async work=>{
    if(lock.current||!active.current)return;
    lock.current=true;setSaving(true);
    try{return await work();}finally{lock.current=false;setSaving(false);}
  };
  return {saving,run,isCurrent:()=>active.current};
}
export function ReadPanel({read, children}) {
  const {t}=useTranslation();
  if(read.phase==='error')return <div role="alert"><AdminErrorState onRetry={read.reload}/></div>;
  if(read.phase==='loading')return <div role="status" className="lx-loading">{t('common.loading')}</div>;
  return children;
}
export function LoadedCount({rows,total}) {
  const {t,i18n}=useTranslation();
  return <p className="lx-record-scope" role="status">{t('logistics.staff.loadedRecords',{count:rows})}{knownCount(total)!==null && <> · {t('logistics.staff.totalRecords',{count:total})}</>}</p>;
}
export function ReviewError({error}) {return error?<p role="alert" className="lx-record-error">{error}</p>:null;}
export function ReviewBody({children}) {return <div className="logistics-experience logistics-operator lx-admin-record-modal">{children}</div>;}
