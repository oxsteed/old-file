import { useEffect,useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { moneyMajor } from '../../lib/moneyExact';
import '../../styles/BusinessAnalyticsTab.css';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const rows = value => Array.isArray(value) && value.every(record);
const overviewShape = data => record(data) && ['mtd','ytd','invoices','jobs'].every(key => record(data[key])) && rows(data.monthly);
const invoiceShape = data => record(data) && record(data.summary) && rows(data.monthly) && rows(data.invoices) &&
  Array.isArray(data.accounts) && data.accounts.every(code => typeof code === 'string') &&
  (data.currency_code == null || typeof data.currency_code === 'string');


export function BusinessAnalyticsTab({businessId,onInvoices,viewerId}) {
  const {t}=useTranslation();
  const [view,setView]=useState('overview');
  return <section className="bat-container" aria-label={t('businessAnalytics.title')}>
    <h2 className="bat-title">{t('businessAnalytics.title')}</h2>
    <nav className="bat-switch" aria-label={t('businessAnalytics.title')}>
      <button type="button" onClick={()=>setView('overview')} aria-pressed={view==='overview'} data-track="ui.36f9c6e03c.10">{t('businessAnalytics.overview')}</button>
      <button type="button" onClick={()=>setView('invoice-revenue')} aria-pressed={view==='invoice-revenue'} data-track="ui.36f9c6e03c.11">{t('businessAnalytics.invoiceRevenue')}</button>
    </nav>
    {view==='overview'
      ? <BusinessOverview key={`${viewerId || ''}:${businessId}`} businessId={businessId}/>
      : <BusinessInvoiceRevenue key={`${viewerId || ''}:${businessId}`} businessId={businessId} onInvoices={onInvoices}/>}
  </section>;
}

function BusinessOverview({businessId}) {
  const {t,i18n}=useTranslation();
  const [retry,setRetry]=useState(0);
  const key=`${businessId}:${retry}`;
  const [state,setState]=useState({key:null,data:null,error:false});
  useEffect(()=>{
    const controller=new AbortController();
    api.get(`/businesses/${businessId}/analytics`,{signal:controller.signal})
      .then(response=>{if(!controller.signal.aborted)setState(overviewShape(response.data)?{key,data:response.data,error:false}:{key,data:null,error:true});})
      .catch(()=>{if(!controller.signal.aborted)setState({key,data:null,error:true});});
    return()=>controller.abort();
  },[businessId,retry,key]);
  const data=state.key===key?state.data:null,error=state.key===key&&state.error;
  const num=value=>{
    if (typeof value !== 'number' && (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(value))) return '—';
    const number=Number(value);
    if (!Number.isFinite(number)) return '—';
    // Do not turn an unavailable value into zero or round an exact large
    // decimal through an unsafe JS numeric conversion. No currency inferred.
    if (Math.abs(number)>Number.MAX_SAFE_INTEGER/100) return typeof value==='string'?value:'—';
    return new Intl.NumberFormat(i18n.language==='ht'?'fr-HT':i18n.language,{minimumFractionDigits:2,maximumFractionDigits:2}).format(number);
  };
  return <section className="bat-view" aria-busy={!data&&!error}>
    <h3>{t('businessAnalytics.overview')}</h3>
    {!data&&!error&&<p className="bat-state" role="status">{t('businessAnalytics.loading')}</p>}
    {error&&<div className="bat-state" role="alert"><p>{t('businessAnalytics.toastLoadFailed')}</p><button type="button" onClick={()=>setRetry(n=>n+1)} data-track="ui.36f9c6e03c.12">{t('queryBuilder.retry')}</button></div>}
    {data&&<>
      <dl className="bat-stats-grid">
        <div className="bat-stat-card"><dt>{t('businessAnalytics.mtdRevenue')}</dt><dd>{num(data.mtd?.revenue)}</dd></div>
        <div className="bat-stat-card"><dt>{t('businessAnalytics.mtdExpenses')}</dt><dd>{num(data.mtd?.expenses)}</dd></div>
        <div className="bat-stat-card"><dt>{t('businessAnalytics.mtdProfit')}</dt><dd>{num(data.mtd?.profit)}</dd></div>
        <div className="bat-stat-card"><dt>{t('businessAnalytics.ytdRevenue')}</dt><dd>{num(data.ytd?.revenue)}</dd></div>
        <div className="bat-stat-card"><dt>{t('businessAnalytics.outstandingInvoices')}</dt><dd>{num(data.invoices?.outstanding_total)}</dd></div>
        <div className="bat-stat-card"><dt>{t('businessAnalytics.overdueInvoices')}</dt><dd>{num(data.invoices?.overdue_total)}</dd></div>
        <div className="bat-stat-card"><dt>{t('businessAnalytics.jobsCompleted')}</dt><dd>{data.jobs?.completed_6m ?? '—'}</dd></div>
        <div className="bat-stat-card"><dt>{t('businessAnalytics.avgJobValue')}</dt><dd>{num(data.jobs?.avg_value)}</dd></div>
      </dl>
      <div className="bat-records" role="region" tabIndex={0} aria-label={t('businessAnalytics.revenueTrend')}><table><caption>{t('businessAnalytics.revenueTrend')}</caption>
        <thead><tr><th>{t('businessAnalytics.month')}</th><th>{t('businessAnalytics.totalRevenue')}</th><th>{t('businessAnalytics.expenses')}</th><th>{t('businessAnalytics.profit')}</th></tr></thead>
        <tbody>{data.monthly.map(row=><tr key={row.month}><td>{row.month}</td><td>{num(row.revenue)}</td><td>{num(row.expenses)}</td><td>{num(row.profit)}</td></tr>)}</tbody>
      </table>{data.monthly.length===0&&<p className="bat-state">{t('businessAnalytics.noData')}</p>}</div>
    </>}
  </section>;
}

function BusinessInvoiceRevenue({businessId,onInvoices}) {
  const {t,i18n}=useTranslation();
  const [period,setPeriod]=useState('30d'),[currency,setCurrency]=useState(''),[offset,setOffset]=useState(0),[retry,setRetry]=useState(0);
  const key=`${businessId}:${period}:${currency}:${offset}:${retry}`;
  const [state,setState]=useState({key:null,data:null,error:false});
  useEffect(()=>{
    const controller=new AbortController();
    api.get(`/businesses/${businessId}/analytics`,{signal:controller.signal,params:{view:'invoice-revenue',period,currencyCode:currency||undefined,offset}})
      .then(response=>{if(!controller.signal.aborted)setState(invoiceShape(response.data)?{key,data:response.data,error:false}:{key,data:null,error:true});})
      .catch(()=>{if(!controller.signal.aborted)setState({key,data:null,error:true});});
    return()=>controller.abort();
  },[businessId,period,currency,offset,retry,key]);
  const data=state.key===key?state.data:null,error=state.key===key&&state.error;
  const money=value=>moneyMajor(value,data?.currency_code,i18n.language);
  return <section className="bat-view" aria-busy={!data&&!error}>
    <h3>{t('analyticsCompletion.businessRevenue')}</h3><p>{t('analyticsCompletion.businessRevenueNote')}</p>
    <label>{t('queryBuilder.periodLabel')} <select aria-label={t('queryBuilder.periodLabel')} value={period} onChange={e=>{setPeriod(e.target.value);setOffset(0);}}>
      {['7d','30d','90d','1y'].map(p=><option key={p} value={p}>{t(`businessAnalytics.dateRange.${p}`)}</option>)}
    </select></label>
    {!data&&!error&&<p className="bat-state" role="status">{t('businessAnalytics.loading')}</p>}
    {error&&<div className="bat-state" role="alert"><p>{t('businessAnalytics.toastLoadFailed')}</p><button type="button" onClick={()=>setRetry(n=>n+1)} data-track="ui.36f9c6e03c.1">{t('queryBuilder.retry')}</button></div>}
    {data&&<>
      <label>{t('helperEarningsV2.currency')} <select aria-label={t('helperEarningsV2.currency')} value={data.currency_code||''} onChange={e=>{setCurrency(e.target.value);setOffset(0);}}>
        {(data.accounts.length?data.accounts:[data.currency_code]).map(code=><option key={code||'none'} value={code||''}>{code||'—'}</option>)}
      </select></label>
      <dl className="bat-stats-grid"><div className="bat-stat-card"><dt>{t('analyticsCompletion.businessRevenue')}</dt><dd>{money(data.summary.revenue)}</dd></div>
        <div className="bat-stat-card"><dt>{t('analyticsCompletion.paidInvoices')}</dt><dd>{data.summary.paid_invoices ?? '—'}</dd></div></dl>
      <div className="bat-records" role="region" tabIndex={0} aria-label={t('businessAnalytics.revenueTrend')}><table><caption>{t('businessAnalytics.revenueTrend')}</caption>
        <thead><tr><th>{t('analyticsCompletion.month')}</th><th>{t('analyticsCompletion.paidInvoices')}</th><th>{t('analyticsCompletion.businessRevenue')}</th></tr></thead>
        <tbody>{data.monthly.map(row=><tr key={row.month}><td>{row.month}</td><td>{row.paid_invoices ?? '—'}</td><td>{money(row.revenue)}</td></tr>)}</tbody>
      </table>{data.monthly.length===0&&<p className="bat-state">{t('businessAnalytics.noData')}</p>}</div>
      <h3>{t('analyticsCompletion.records')}</h3>
      {!data.invoices.length&&<p>{t('businessAnalytics.noData')}</p>}
      <ul className="bat-invoice-list">{data.invoices.map(row=><li key={row.id}><button type="button" onClick={onInvoices} data-track="ui.36f9c6e03c.2">{row.invoice_number}</button> · {money(row.revenue)}</li>)}</ul>
      <nav aria-label={t('analyticsCompletion.paidInvoices')}>
        <button type="button" disabled={!offset} onClick={()=>setOffset(Math.max(0,offset-20))} data-track="ui.36f9c6e03c.3">{t('helperEarningsV2.previous')}</button>
        <button type="button" disabled={!data.hasMore} onClick={()=>setOffset(offset+20)} data-track="ui.36f9c6e03c.4">{t('helperEarningsV2.next')}</button>
      </nav>
    </>}
  </section>;
}
