import React from 'react';
import { useTranslation } from 'react-i18next';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';
import { useAuth } from '../../../hooks/useAuth';
import { parseMinorAmount, parseMajorUsd } from '../../../pages/logistics/logisticsFinanceDisplay';
import '../../../styles/logistics/LogisticsHomePage.css';
import '../../../styles/logistics/LogisticsWorkspaces.css';
import '../../../styles/logistics/LogisticsAdminExperience.css';
import '../../../styles/logistics/LogisticsPolicyAdmin.css';

export const rootClass = 'lx-page logistics-experience logistics-operator logistics-admin-experience lx-policy-admin';
export function accountKey(user) { return JSON.stringify([user?.id,user?.role,user?.logistics_role,user?.internal_access_route]); }
export function ScopedAdminPage({ component: Component }) {
  const {user}=useAuth();
  return <Component key={accountKey(user)} user={user}/>;
}
export function expectRecords(rows) {
  if (!Array.isArray(rows)) throw new Error('Records unavailable');
  return rows;
}
export function usePolicyRead(fetchFn, scope = '') {
  const read = useAbortableFetch(async signal => ({scope, value:await fetchFn(signal)}), [scope]);
  const current = read.data?.scope === scope && !read.loading && !read.error;
  return {...read, current, value:current?read.data.value:null, loading:read.loading || (read.data?.scope!==scope && !read.error)};
}
export const knownNumber = v => (typeof v==='number'||typeof v==='string') && String(v).trim()!=='' && Number.isFinite(Number(v)) ? Number(v):null;
export const countValue = v => {const n=knownNumber(v);return Number.isSafeInteger(n)&&n>=0?n:null;};
export const countRows = rows => Array.isArray(rows)&&rows.every(r=>countValue(r.count)!==null)?rows.reduce((s,r)=>s+countValue(r.count),0):null;
export const formatCount = (v,locale) => countValue(v)===null?'—':new Intl.NumberFormat(locale).format(countValue(v));
export const formatPercent = (v,locale) => knownNumber(v)===null?'—':new Intl.NumberFormat(locale,{style:'percent',maximumFractionDigits:4}).format(Number(v));
export function formatUSD(v,locale,minor=false) {
  const cents=minor?parseMinorAmount(v):parseMajorUsd(v);
  if(cents===null)return '—';
  const magnitude=cents<0n?-cents:cents;
  const whole=magnitude/100n;
  const signed=cents<0n?(whole===0n?-0:-whole):whole;
  const fraction=new Intl.NumberFormat(locale,{useGrouping:false,minimumIntegerDigits:2}).format(Number(magnitude%100n));
  return new Intl.NumberFormat(locale,{style:'currency',currency:'USD',currencyDisplay:'code',minimumFractionDigits:2,maximumFractionDigits:2}).formatToParts(signed).map(p=>p.type==='fraction'?fraction:p.value).join('');
}
export function Status({ value, yes, no }) {return <span className="lx-policy-status" data-tone={value===true?'ok':value===false?'warn':'neutral'}>{value===true?yes:value===false?no:'—'}</span>;}
export function ReadState({ read }) {
  const {t}=useTranslation();
  return read.loading?<div className="lx-loading" role="status">{t('common.loading')}</div>:read.error?<AdminErrorState onRetry={read.reload}/>:null;
}
export function Header({ title, subtitle, actions }) {
  return <div className="lx-page-header"><div><h1 className="lx-page-title">{title}</h1><p className="lx-page-sub">{subtitle}</p></div>{actions&&<div className="lx-btn-row">{actions}</div>}</div>;
}
export function RecordTable({ columns, rows, empty, render, rowKey = r=>r.id }) {
  return <div className="lx-table-wrap lx-policy-records"><table className="lx-table" role="table"><thead role="rowgroup"><tr role="row">{columns.map((h,i)=><th key={i} scope="col" role="columnheader">{h}</th>)}</tr></thead><tbody role="rowgroup">
    {rows.map(r=><tr key={rowKey(r)} role="row">{render(r).map((cell,i)=><td key={i} data-label={columns[i]} role="cell">{cell ?? '—'}</td>)}</tr>)}
    {!rows.length&&<tr role="row"><td role="cell" colSpan={columns.length} className="lx-table-empty-cell">{empty}</td></tr>}
  </tbody></table></div>;
}
export function Metric({ label, value, detail }) {return <div className="lx-kpi-card"><div className="lx-kpi-label">{label}</div><div className="lx-kpi-value">{value??'—'}</div>{detail&&<small className="lx-t-muted">{detail}</small>}</div>;}
export function Field({ label, children }) {return <label className="lx-form-group"><span className="lx-label">{label}</span>{children}</label>;}
export function Check({ label, checked, onChange, disabled }) {return <label className="lx-policy-check"><input type="checkbox" checked={checked} onChange={onChange} disabled={disabled} data-track-private/>{label}</label>;}
export function parseRoleArray(raw) {
  if (Array.isArray(raw)) return raw;
  // PostgreSQL custom enum arrays may be represented as simple literal text.
  if (typeof raw==='string'&&/^\{[a-z_,]*\}$/.test(raw)) return raw.length===2?[]:raw.slice(1,-1).split(',');
  return raw==null?[]:null;
}
