import React,{useEffect,useRef,useState} from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import { useHasGrant } from '../lib/GrantGuard';
import { exactAdminInteger,formatAdminMinor,formatReportedInteger } from '../lib/creditAdminAmounts';
import { useConsultingCurrent,useConsultingScopeKey } from '../lib/ConsultingAdminScope';
import '../../styles/ConsultingExperience.css';
import './ConsultingAnalyticsDashboard.css';

// PostgreSQL date-only values are calendar dates, not UTC instants.
function parseLocalDate(value){
 if(!value)return null;const parsed=/^\d{4}-\d{2}-\d{2}$/.test(value)?new Date(value+'T12:00:00'):new Date(value);
 return Number.isNaN(parsed.getTime())?null:parsed;
}
const validArray=value=>{if(!Array.isArray(value))throw Error('Invalid analytics rows');return value;};
const validObject=value=>{if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid analytics record');return value;};
const currencyValid=value=>typeof value==='string'&&/^[A-Z]{3}$/.test(value);
const numeric=value=>value!==null&&value!==undefined&&String(value).trim()!==''&&Number.isFinite(Number(value))?Number(value):null;
const rating=value=>{const n=numeric(value);return n!==null&&n>=0&&n<=5?n.toFixed(2):'—';};
const percent=value=>{const n=numeric(value);return n!==null?n.toFixed(1)+'%':'—';};

function AnalyticsRead({read,empty,children}){
 const {t}=useTranslation();
 if(read.loading)return <div className="co-state" role="status">{t('common.loading')}</div>;
 if(read.error)return <div className="co-state"><AdminErrorState onRetry={read.reload}/></div>;
 if(empty)return <div className="co-state">{t('consultingUx.noRecords')}</div>;
 return children;
}

function AnalyticsTable({columns,rows,rowKey,actions,actionLabel}){
 return <div className="co-table-wrap co-table-mobile"><table className="co-table" role="table"><thead><tr>
 {columns.map(c=><th key={c.key} scope="col">{c.label}</th>)}{actions&&<th scope="col">{actionLabel}</th>}
 </tr></thead><tbody>{rows.map((row,index)=><tr key={rowKey(row,index)}>
 {columns.map(c=><td key={c.key} data-label={c.label}><span>{c.render?c.render(row):row[c.key]??'—'}</span></td>)}
 {actions&&<td data-label={actionLabel}><span>{actions(row)}</span></td>}
 </tr>)}</tbody></table></div>;
}

export default function ConsultingAnalyticsDashboard(){const scope=useConsultingScopeKey();return <AnalyticsBody key={scope}/>;}
function AnalyticsBody(){
 const {t,i18n}=useTranslation();
 const locale=i18n.resolvedLanguage||i18n.language||'en';
 const operations=useHasGrant('manage_operations'),finance=useHasGrant('view_financials');
 const canRevenue=operations.allowed&&!operations.loading&&finance.allowed&&!finance.loading;
 const current=useConsultingCurrent(canRevenue),seq=useRef(0);
 const [activeTab,setActiveTab]=useState('overview');
 const [revenueConsultant,setRevenueConsultant]=useState(null),[revenue,setRevenue]=useState(null),[revenueLoading,setRevenueLoading]=useState(false),[revenueError,setRevenueError]=useState('');
 const enabled=operations.allowed&&!operations.loading;
 const get=(url,params,validate)=>(signal)=>enabled?api.get(url,{signal,params}).then(r=>validate(r.data)):Promise.reject(Error('Analytics access unavailable'));
 // Each read settles separately so one unavailable report cannot masquerade
 // as an empty dashboard or hide unrelated successful read results.
 const platform=useAbortableFetch(get('/consulting/analytics/platform-stats',undefined,validObject),[enabled]);
 const top=useAbortableFetch(get('/consulting/analytics/consultants/top',{limit:10,minSessions:5},validArray),[enabled]);
 const funnel=useAbortableFetch(get('/consulting/analytics/conversion-funnel',{days:30},validArray),[enabled]);
 const feedback=useAbortableFetch(get('/consulting/analytics/feedback-trends',{weeks:12},validArray),[enabled]);
 const formatRevenueCents=(value,currency)=>currencyValid(currency)?formatAdminMinor(value,currency,locale):'—';
 const count=value=>formatReportedInteger(value,locale);
 const loadConsultantRevenue=async(consultant)=>{
  if(!current()||!consultant?.consultant_id)return;
  const id=String(consultant.consultant_id),mine=++seq.current;
  setRevenueConsultant(consultant);setRevenue(null);setRevenueError('');setRevenueLoading(true);
  try{
   const {data}=await api.get('/consulting/analytics/consultants/'+encodeURIComponent(id)+'/revenue');
   if(!current()||seq.current!==mine)return;
   if(String(data?.consultant_id)!==id||!data?.totals)throw Error('Invalid consultant revenue response');
   setRevenue(data);
  }catch{if(current()&&seq.current===mine)setRevenueError(t('analytics.consultantRevenue.loadError'));}
  finally{if(current()&&seq.current===mine)setRevenueLoading(false);}
 };
 useEffect(()=>{if(!canRevenue){seq.current++;setRevenueConsultant(null);setRevenue(null);setRevenueError('');setRevenueLoading(false);}},[canRevenue]);
 const tabs=['overview','consultants','conversion','feedback'];
 const columns=[
  {key:'name',label:t('analytics.name'),render:r=>[r.first_name,r.last_name].filter(Boolean).join(' ')||'—'},
  {key:'total_sessions',label:t('analytics.sessions'),render:r=>count(r.total_sessions)},
  {key:'completed_sessions',label:t('analytics.completedSessions'),render:r=>count(r.completed_sessions)},
  {key:'avg_rating',label:t('analytics.rating'),render:r=>rating(r.avg_rating)},
  {key:'feedback_count',label:t('analytics.feedback'),render:r=>count(r.feedback_count)},
  {key:'completion_rate',label:t('analytics.completionRate'),render:r=>percent(r.completion_rate)},
 ];
 const date=value=>parseLocalDate(value)?.toLocaleDateString(locale)||'—';
 const stats=platform.data;
 const statCards=[
  ['totalIntakeForms',stats?.allTime?.total_intake_forms],['scheduledForms',stats?.allTime?.scheduled_forms],['completedForms',stats?.allTime?.completed_forms],['avgRating',stats?.ratings?.platform_avg_rating],
  ['thisMonthIntake',stats?.thisMonth?.intake_forms],['thisMonthScheduled',stats?.thisMonth?.scheduled_sessions],['thisMonthCompleted',stats?.thisMonth?.completed_sessions],['totalFeedback',stats?.ratings?.total_feedback],
 ];
 const grouped=Array.isArray(revenue?.by_currency)?revenue.by_currency.filter(r=>currencyValid(r.currency)):null;
 // Old DTO's currency was derived solely from completed rows. It cannot
 // safely label pending/refunded sums or mixed/unknown aggregate amounts.
 const revenueRows=grouped??[];
 const unknown=revenue?.unknown_currency_counts;
 const unknownCount=unknown&&Object.values(unknown).some(v=>(exactAdminInteger(v)??0n)>0n);
 if(operations.loading)return <div className="consulting-experience"><div className="co-state" role="status">{t('common.loading')}</div></div>;
 if(!enabled)return <div className="consulting-experience"><div className="co-state" role="alert">{t('consultingUx.permissionRequired')}</div></div>;
 return <main className="consulting-experience"><div className="co-shell">
 <header className="co-header"><div><h1>{t('analytics.consultingAnalytics')}</h1><p>{t('consultingUx.analyticsIntro')}</p></div><button className="co-secondary" type="button" onClick={()=>{seq.current++;setRevenueConsultant(null);setRevenue(null);setRevenueLoading(false);setRevenueError('');platform.reload();top.reload();funnel.reload();feedback.reload();}}>{t('common.refresh')}</button></header>
 <div className="co-tabs" role="tablist" aria-label={t('analytics.consultingAnalytics')} onKeyDown={e=>{
   const index=tabs.indexOf(activeTab),rtl=getComputedStyle(e.currentTarget).direction==='rtl',delta=e.key==='ArrowRight'?(rtl?-1:1):e.key==='ArrowLeft'?(rtl?1:-1):0;const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:delta?(index+delta+tabs.length)%tabs.length:-1;
   if(next>=0){e.preventDefault();setActiveTab(tabs[next]);e.currentTarget.querySelectorAll('[role=tab]')[next]?.focus();}
 }}>
 {tabs.map(tab=><button key={tab} className="co-secondary" role="tab" id={'co-analytics-'+tab} aria-selected={activeTab===tab} aria-controls={'co-analytics-panel-'+tab} tabIndex={activeTab===tab?0:-1} onClick={()=>setActiveTab(tab)}>{t('analytics.'+tab)}</button>)}
 </div>
 <div role="tabpanel" id={'co-analytics-panel-'+activeTab} aria-labelledby={'co-analytics-'+activeTab} className="co-stack">
 {activeTab==='overview'&&<AnalyticsRead read={platform}>
  <div className="co-grid co-analytics-kpis">{statCards.map(([key,value])=><article className="co-card" key={key}><p className="co-muted">{t('analytics.'+key)}</p><strong className="co-analytics-number">{key==='avgRating'?(rating(value)==='—'?'—':rating(value)+' / 5'):count(value)}</strong></article>)}</div>
 </AnalyticsRead>}
 {activeTab==='consultants'&&<><h2 className="co-section-title">{t('analytics.topConsultants')}</h2><AnalyticsRead read={top} empty={top.data?.length===0}>
   <AnalyticsTable columns={columns} rows={top.data||[]} rowKey={r=>r.consultant_id} actionLabel={t('analytics.consultantRevenue.viewRevenue')} actions={canRevenue?consultant=><button type="button" className="co-secondary" onClick={()=>loadConsultantRevenue(consultant)} disabled={revenueLoading&&revenueConsultant?.consultant_id===consultant.consultant_id} data-track="ui.consulting-analytics.1">{t('analytics.consultantRevenue.viewRevenue')}</button>:undefined}/>
 </AnalyticsRead>
 {canRevenue&&revenueConsultant&&<section className="co-card co-stack">
   <div className="co-actions"><h2>{t('analytics.consultantRevenue.title',{name:[revenueConsultant.first_name,revenueConsultant.last_name].filter(Boolean).join(' ')})}</h2><button className="co-secondary" type="button" onClick={()=>{seq.current++;setRevenueConsultant(null);setRevenue(null);setRevenueLoading(false);setRevenueError('');}}>{t('common.close')}</button></div>
   {revenueLoading&&<div role="status">{t('common.loading')}</div>}
   {revenueError&&<div className="co-state" role="alert"><p>{revenueError}</p><button className="co-secondary" type="button" onClick={()=>loadConsultantRevenue(revenueConsultant)}>{t('consultingUx.retry')}</button></div>}
   {revenue&&<><div className="co-grid">{[['completedPayments','completed_payments'],['pendingPayments','pending_payments'],['refundedPayments','refunded_payments']].map(([label,key])=><div key={key} className="co-panel"><p>{t('analytics.consultantRevenue.'+label,{count:revenue.totals[key]??'—'})}</p></div>)}</div>
   {grouped===null&&<p className="co-muted">{t('consultingUx.revenueLegacyScope')}</p>}
   {revenueRows.length>0?<AnalyticsTable rows={revenueRows} rowKey={r=>r.currency} columns={[
    {key:'currency',label:t('consultingUx.currency')},
    {key:'total_revenue_cents',label:t('analytics.consultantRevenue.totalRevenue'),render:r=><><bdi className="co-amount">{formatRevenueCents(r.total_revenue_cents,r.currency)}</bdi><p className="co-muted">{t('analytics.consultantRevenue.completedPayments',{count:r.completed_payments??'—'})}</p></>},
    {key:'pending_revenue_cents',label:t('analytics.consultantRevenue.pendingRevenue'),render:r=><><bdi className="co-amount">{formatRevenueCents(r.pending_revenue_cents,r.currency)}</bdi><p className="co-muted">{t('analytics.consultantRevenue.pendingPayments',{count:r.pending_payments??'—'})}</p></>},
    {key:'refunded_revenue_cents',label:t('analytics.consultantRevenue.refundedRevenue'),render:r=><><bdi className="co-amount">{formatRevenueCents(r.refunded_revenue_cents,r.currency)}</bdi><p className="co-muted">{t('analytics.consultantRevenue.refundedPayments',{count:r.refunded_payments??'—'})}</p></>},
   ]}/>:<p className="co-muted">{t('consultingUx.revenueNoCurrency')}</p>}
   {unknownCount&&<div className="co-state"><p>{t('consultingUx.revenueUnknownCurrency')}</p><p>{t('analytics.consultantRevenue.completedPayments',{count:unknown.completed_payments??'—'})} · {t('analytics.consultantRevenue.pendingPayments',{count:unknown.pending_payments??'—'})} · {t('analytics.consultantRevenue.refundedPayments',{count:unknown.refunded_payments??'—'})}</p></div>}
   </>}
 </section>}</>}
 {activeTab==='conversion'&&<><h2 className="co-section-title">{t('analytics.conversionFunnel')}</h2><p className="co-muted">{t('consultingUx.conversionPeriod')}</p><AnalyticsRead read={funnel} empty={funnel.data?.length===0}><AnalyticsTable rows={funnel.data||[]} rowKey={(r,i)=>r.date||i} columns={[
  {key:'date',label:t('analytics.date'),render:r=>date(r.date)},
  {key:'intake_forms',label:t('analytics.intakes'),render:r=>count(r.intake_forms)},
  {key:'scheduled_sessions',label:t('analytics.scheduled'),render:r=>count(r.scheduled_sessions)},
  {key:'completed_sessions',label:t('analytics.completed'),render:r=>count(r.completed_sessions)},
  {key:'scheduling_rate',label:t('analytics.schedulingRate'),render:r=>percent(r.scheduling_rate)},
  {key:'completion_rate',label:t('analytics.completionRate'),render:r=>percent(r.completion_rate)},
 ]}/></AnalyticsRead></>}
 {activeTab==='feedback'&&<><h2 className="co-section-title">{t('analytics.feedbackTrends')}</h2><p className="co-muted">{t('consultingUx.feedbackPeriod')}</p><AnalyticsRead read={feedback} empty={feedback.data?.length===0}><AnalyticsTable rows={feedback.data||[]} rowKey={(r,i)=>r.week_start||i} columns={[
  {key:'week_start',label:t('analytics.week'),render:r=>date(r.week_start)},
  {key:'total_feedback',label:t('analytics.feedbackCount'),render:r=>count(r.total_feedback)},
  {key:'avg_rating',label:t('analytics.avgRating'),render:r=>rating(r.avg_rating)},
  {key:'positive_count',label:t('analytics.positive'),render:r=>count(r.positive_count)},
  {key:'negative_count',label:t('analytics.negative'),render:r=>count(r.negative_count)},
 ]}/></AnalyticsRead></>}
 </div></div></main>;
}
