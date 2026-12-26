import React,{useCallback,useMemo,useState} from 'react';
import {Link} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import {Receipt} from 'lucide-react';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import SectionLoadError from '../components/SectionLoadError';
import {useAuth} from '../hooks/useAuth';
import {receiptsApi} from '../api/receipts';
import {accountScope,useCreditRead,currencyCode,formatMajorExact,formatMinorExact,formatDateExact,actualTotal} from '../lib/creditCustomerRead';
import '../styles/CreditCustomerExperience.css';
import '../styles/CreditRecordsExperience.css';

interface ReceiptRow {
 kind:'tool_rental'|'helper_job';id:string;bookingId?:string|null;jobId?:string|null;paymentId?:string|null;
 title:string;amount:number|null;currency:string|null;status:string;paidAt:string|null;invoiceNumber?:string|null;
}
interface RefundAttempt {
 id:string;amount_cents:number;reason:string|null;status:string;stripe_refund_id:string|null;last_error:string|null;
 actor:string|null;created_at:string;settled_at:string|null;
}
interface RefundHistory {
 payment:{id:string;amount:number;currency:string|null;status:string;refunded_amount:number|null};
 attempts:RefundAttempt[];
}

export default function ReceiptsPage(){
 const {user}=useAuth();
 return <ReceiptWorkspace key={accountScope(user)} scope={accountScope(user)} signedIn={!!user}/>;
}
function ReceiptWorkspace({scope,signedIn}:{scope:string;signedIn:boolean}){
 const {t,i18n}=useTranslation();const locale=i18n.resolvedLanguage||i18n.language||'en';
 const limit=50;
 const [offset,setOffset]=useState(0);
 const [year,setYear]=useState(''),[month,setMonth]=useState(''),[kind,setKind]=useState(''),[searchInput,setSearchInput]=useState(''),[q,setQ]=useState('');
 const [expandedPaymentId,setExpandedPaymentId]=useState<string|null>(null);
 const query=useCallback(async()=>{
   const page=await receiptsApi.listReceipts({ year, month, kind, q, limit, offset });
   if(!Array.isArray(page.receipts))throw Error('Invalid receipt response');
   if(kind&&page.receipts.some((r:ReceiptRow)=>r.kind!==kind))throw Error('Receipt kind mismatch');
   return {rows:page.receipts as ReceiptRow[],total:actualTotal(page.total)};
 },[year,month,kind,q,limit,offset]);
 const filterKey=JSON.stringify([scope,year,month,kind,q,offset]);
 const read=useCreditRead(filterKey,query,signedIn);
 const receipts:ReceiptRow[]=read.status==='ready'?read.data?.rows||[]:[];
 const total:number|null=read.status==='ready'?read.data?.total??null:null;
 const yearOptions=useMemo(()=>Array.from({length:Math.max(1,new Date().getUTCFullYear()-2020+1)},(_,i)=>new Date().getUTCFullYear()-i),[]);
 const monthOptions=useMemo(()=>Array.from({length:12},(_,i)=>({value:String(i+1),label:new Date(Date.UTC(2026,i,1)).toLocaleDateString(locale==='ht'?'fr-HT':locale,{month:'long',timeZone:'UTC'})})),[locale]);
 const resetPage=()=>{setOffset(0);setExpandedPaymentId(null);};
 const toggleRefundHistory=(paymentId:string)=>setExpandedPaymentId(current=>current===paymentId?null:paymentId);
 const filtered=Boolean(year||month||kind||q);
 return <PageShell>
   <PageMeta title={t('receipts.title')} description={t('receipts.subtitle')}/>
   <main className="credit-customer-experience credit-records-page" dir={i18n.dir()}>
    <header className="credit-records-header"><div><h1 className="credit-experience-heading">{t('receipts.title')}</h1><p className="credit-experience-muted">{t('receipts.subtitle')}</p></div><Link to="/my-bookings" className="credit-experience-secondary">{t('receipts.backToBookings')}</Link></header>
    <form className="receipts-filters credit-records-filter credit-experience-card" onSubmit={e=>{e.preventDefault();resetPage();setQ(searchInput.trim());}}>
     <label className="credit-experience-label">{t('receipts.filterYear')}<select aria-label={t('receipts.filterYear')} value={year} onChange={e=>{setYear(e.target.value);setMonth('');resetPage();}}><option value="">{t('receipts.filterAllYears')}</option>{yearOptions.map(y=><option key={y} value={y}>{y}</option>)}</select></label>
     <label className="credit-experience-label">{t('receipts.filterMonth')}<select aria-label={t('receipts.filterMonth')} value={month} disabled={!year} onChange={e=>{setMonth(e.target.value);resetPage();}}><option value="">{t('receipts.filterAllMonths')}</option>{monthOptions.map(m=><option key={m.value} value={m.value}>{m.label}</option>)}</select></label>
     <label className="credit-experience-label">{t('receipts.filterKind')}<select aria-label={t('receipts.filterKind')} value={kind} onChange={e=>{setKind(e.target.value);resetPage();}}><option value="">{t('receipts.filterAllKinds')}</option><option value="tool_rental">{t('receipts.kindToolRental')}</option><option value="helper_job">{t('receipts.kindHelperJob')}</option></select></label>
     <label className="credit-experience-label">{t('receipts.filterSearch')}<input type="search" aria-label={t('receipts.filterSearch')} maxLength={100} value={searchInput} onChange={e=>setSearchInput(e.target.value)} placeholder={t('receipts.filterSearchPlaceholder')}/></label>
     <div className="credit-records-actions"><button type="submit" className="credit-experience-primary">{t('receipts.filterApply')}</button>{(filtered||searchInput)&&<button type="button" className="credit-experience-secondary" onClick={()=>{setYear('');setMonth('');setKind('');setQ('');setSearchInput('');resetPage();}}>{t('receipts.filterClear')}</button>}</div>
    </form>
    {read.status==='loading'&&<div className="credit-experience-loading" role="status">{t('common.loading')}</div>}
    {['error','not_found'].includes(read.status)&&<SectionLoadError onRetry={read.refresh}/>}
    {read.status==='ready'&&<>
     <div className="credit-records-section-head"><h2 className="credit-experience-section-title">{t('receipts.title')}</h2>{total!==null&&<p className="credit-experience-muted">{t('receipts.count',{count:total})}</p>}</div>
     {receipts.length===0?<div className="credit-records-empty"><Receipt size={30} aria-hidden="true"/><h3>{filtered?t('receipts.noMatchesTitle'):t('receipts.emptyTitle')}</h3><p>{filtered?t('receipts.noMatchesBody'):t('receipts.emptyBody')}</p></div>:
      <ul className="credit-records-list">{receipts.map(r=><li key={r.id} className="credit-experience-card credit-records-row" data-testid={`receipt-${r.id}`}>
        <div><p className="credit-experience-kicker">{r.kind==='tool_rental'?t('receipts.kindToolRental'):t('receipts.kindHelperJob')}</p><h3>{r.title}</h3><p className="credit-experience-muted">{t('receipts.paidOn')}: {formatDateExact(r.paidAt,locale)}</p>{r.invoiceNumber&&<p className="credit-experience-muted">{t('receipts.invoice')}: {r.invoiceNumber}</p>}</div>
        <div><span className="credit-experience-amount">{formatMajorExact(r.amount,currencyCode(r.currency),locale)}</span>{!currencyCode(r.currency)&&<p className="credit-records-currency-note">{t('creditRecords.currencyUnavailable')}</p>}</div>
        <div className="credit-records-actions">
         {r.jobId&&<Link className="credit-experience-secondary" to={`/jobs/${encodeURIComponent(r.jobId)}`}>{t('receipts.viewJob')}</Link>}
         {r.kind==='tool_rental'&&r.bookingId&&<Link className="credit-experience-secondary" to={`/my-bookings?bookingId=${encodeURIComponent(r.bookingId)}`}>{t('creditRecords.openBooking')}</Link>}
         {r.kind==='helper_job'&&r.paymentId&&<button className="credit-experience-secondary" type="button" aria-expanded={expandedPaymentId===r.paymentId} onClick={()=>toggleRefundHistory(r.paymentId as string)}>{expandedPaymentId===r.paymentId?t('receipts.refundHistoryHide'):t('receipts.refundHistoryShow')}</button>}
        </div>
        {r.kind==='helper_job'&&r.paymentId&&expandedPaymentId===r.paymentId&&<RefundDisclosure key={filterKey+':'+r.paymentId} paymentId={r.paymentId} scope={filterKey} locale={locale}/>}
       </li>)}</ul>}
     {(offset>0||(total!==null&&offset+limit<total))&&<div className="receipts-pagination credit-records-pager"><button type="button" className="credit-experience-secondary" disabled={offset===0} onClick={()=>{setExpandedPaymentId(null);setOffset(Math.max(0,offset-limit));}}>{t('receipts.prevPage')}</button>{total!==null&&<span>{t('receipts.pageOf',{page:Math.floor(offset/limit)+1,pages:Math.ceil(total/limit)})}</span>}<button type="button" className="credit-experience-secondary" disabled={total===null||offset+limit>=total} onClick={()=>{setExpandedPaymentId(null);setOffset(offset+limit);}}>{t('receipts.nextPage')}</button></div>}
    </>}
   </main>
 </PageShell>;
}
function RefundDisclosure({paymentId,scope,locale}:{paymentId:string;scope:string;locale:string}){
 const {t}=useTranslation();
 const query=useCallback(async()=>{
   const data:RefundHistory=await receiptsApi.getPaymentRefundHistory(paymentId);
   if(String(data?.payment?.id)!==String(paymentId)||!Array.isArray(data.attempts))throw Error('Refund history scope mismatch');
   return data;
 },[paymentId]);
 const read=useCreditRead(scope+':'+paymentId,query);
 const data:RefundHistory|null=read.data||null;
 const label=(status:string)=>status?t(`receipts.refundStatus${status[0].toUpperCase()}${status.slice(1)}`,{defaultValue:status.replace(/_/g,' ')}):'—';
 return <section className="credit-records-refund" aria-label={t('receipts.refundHistory')}>
  <h3>{t('receipts.refundHistory')}</h3>
  {read.status==='loading'&&<p role="status">{t('common.loading')}</p>}
  {['error','not_found'].includes(read.status)&&<div className="credit-experience-error" role="alert"><p>{t('receipts.refundHistoryLoadFailed')}</p><button type="button" className="credit-experience-secondary" onClick={read.refresh}>{t('common.retry')}</button></div>}
  {read.status==='ready'&&data&&<>
   <p>{t('receipts.refundHistoryRefunded',{amount:formatMajorExact(data.payment.refunded_amount,data.payment.currency,locale)})}</p>
   {!currencyCode(data.payment.currency)&&<p className="credit-records-currency-note">{t('creditRecords.currencyUnavailable')}</p>}
   {data.attempts.length===0?<p>{t('receipts.refundHistoryEmpty')}</p>:<ul className="credit-records-list">{data.attempts.map(a=><li key={a.id}><div className="credit-records-section-head"><strong className="credit-experience-amount">{formatMinorExact(a.amount_cents,data.payment.currency,locale)}</strong><span className="credit-records-status" data-status={a.status}>{label(a.status)}</span></div>
    <p className="credit-experience-muted">{a.reason||''}{a.actor?` · ${t('receipts.refundHistoryBy',{name:a.actor})}`:''}</p><p>{formatDateExact(a.created_at,locale)}{a.settled_at?` · ${t('receipts.refundHistorySettled',{date:formatDateExact(a.settled_at,locale)})}`:''}</p>{a.stripe_refund_id&&<p className="credit-records-currency-note">{a.stripe_refund_id}</p>}{a.last_error&&<p className="credit-records-currency-note">{t('receipts.refundHistoryError',{error:a.last_error})}</p>}</li>)}</ul>}
  </>}
 </section>;
}
