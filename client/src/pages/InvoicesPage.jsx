import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import toast from 'react-hot-toast';
import {CreditCard,Eye,FileText,Mail,RefreshCw,Wrench,X,Briefcase,Sparkles,PackageSearch} from 'lucide-react';
import SectionLoadError from '../components/SectionLoadError';
import PageLoadingState from '../components/PageLoadingState';
import HelperWorkNotice from '../components/HelperWorkNotice';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import {useAuth} from '../hooks/useAuth';
import invoicesApi from '../api/invoices';
import InvoiceOxsteedCreditPay from '../components/invoices/InvoiceOxsteedCreditPay';
import InvoiceStripeCardPay from '../components/invoices/InvoiceStripeCardPay';
import HelperStripeConnectBanner from '../components/invoices/HelperStripeConnectBanner';
import {accountScope,useCreditRead,useActiveAccount,currencyCode,formatMajorExact,hundredthsToMajor,majorHundredths,formatDateExact,actualTotal} from '../lib/creditCustomerRead';
import './InvoicesPage.css';
import '../styles/CreditCustomerExperience.css';
import '../styles/CreditRecordsExperience.css';

const VIEWS=['all','issued','received'];
const LIMIT=50;
const DUE=['issued','sent','overdue','partial'];
const invoiceAmount=invoice=>invoice.total??hundredthsToMajor(invoice.amount_cents);
const invoiceCurrency=invoice=>currencyCode(invoice.currency_code??invoice.currency);
function legacyBalance(invoice){
 const total=majorHundredths(invoiceAmount(invoice)),paid=majorHundredths(invoice.amount_paid);
 if(total===null||paid===null)return null;
 const amount=total-paid;
 return amount>0n?amount:0n;
}
function invoiceStatus(s,t){
 if(!s)return '—';
 const status=String(s).toLowerCase();
 const labels={draft:'statusDraft',sent:'statusSent',issued:'statusIssued',paid:'statusPaid',overdue:'statusOverdue',cancelled:'statusCancelled',partial:'statusPartial',outstanding:'statusOutstanding'};
 return labels[status]?t('invoices.'+labels[status]):status.replace(/_/g,' ');
}
const invoiceDate=i=>i.issued_at??i.issue_date??i.created_at;
const dueDate=i=>i.due_at??i.due_date;
const payable=i=>i.perspective==='received'&&i.invoice_kind==='business'&&DUE.includes(i.status);
const canResend=i=>i.perspective==='issued'&&i.invoice_kind==='business'&&i.status!=='cancelled'&&!!i.client_email;
const invoiceRef=(i,t)=>i.invoice_number||t('invoices.invoiceIdFallback',{id:i.id});
const safeToolHref=i=>typeof i.detail_href==='string'&&/^\/tool-rentals\?rentalInvoiceId=\d+$/.test(i.detail_href)?i.detail_href:null;
function displayAmount(invoice,language){
 return formatMajorExact(invoiceAmount(invoice),invoiceCurrency(invoice),language);
}

function summarized(rows){
 const groups=new Map();let unknown=0;
 for(const row of rows){
   const code=invoiceCurrency(row);
   if(!code){unknown++;continue;}
   const group=groups.get(code)||{total:0n,paid:0n,due:0n,totalKnown:true,paidKnown:true,dueKnown:true};
   const total=majorHundredths(invoiceAmount(row));
   if(total===null)group.totalKnown=false;else group.total+=total;
   if(row.status==='paid'){if(total===null)group.paidKnown=false;else group.paid+=total;}
   if(DUE.includes(row.status)){const balance=legacyBalance(row);if(balance===null)group.dueKnown=false;else group.due+=balance;}
   groups.set(code,group);
 }
 return {groups:[...groups],unknown};
}

export default function InvoicesPage(){
 const {user,hasHelperAccess}=useAuth();
 return <InvoiceWorkspace key={accountScope(user)} user={user} isHelper={hasHelperAccess||user?.role==='business'}/>;
}
function InvoiceWorkspace({user,isHelper}){
 const {t,i18n}=useTranslation();const language=i18n.resolvedLanguage||i18n.language;
 const [params,setParams]=useSearchParams();
 const rawView=params.get('view');const view=VIEWS.includes(rawView)?rawView:'all';
 const selectedId=params.get('invoiceId');
 const [page,setPage]=useState(0);
 const [resendingEmail,setResendingEmail]=useState(null);
 const resendLock=useRef(false);
 const active=useActiveAccount();
 const query=useCallback(async()=>{
   const r=await invoicesApi.listInvoices(LIMIT,page*LIMIT,view);
   if(r.data?.success===false||!Array.isArray(r.data?.invoices))throw Error('Invalid invoice response');
   if(view!=='all'&&r.data.invoices.some(i=>i.perspective!==view))throw Error('Invoice view mismatch');
   return {rows:r.data.invoices,total:actualTotal(r.data.total)};
 },[view,page]);
 const read=useCreditRead(JSON.stringify([accountScope(user),view,page]),query,!!user);
 const rows=read.data?.rows||[];
 const stats=useMemo(()=>summarized(rows),[rows]);
 const close=()=>{const next=new URLSearchParams(params);next.delete('invoiceId');setParams(next,{replace:true});};
 const open=id=>{const next=new URLSearchParams(params);next.set('invoiceId',String(id));setParams(next,{replace:true});};
 const changeView=v=>{const next=new URLSearchParams(params);next.set('view',v);next.delete('invoiceId');setPage(0);setParams(next,{replace:true});};
 const resend=async invoice=>{
   if(!canResend(invoice)||resendLock.current)return;
   resendLock.current=true;setResendingEmail(String(invoice.id));
   try{const result=await invoicesApi.resendInvoiceEmail(invoice.id);if(result.data?.success!==true)throw Error('Invoice email not confirmed');if(active.current){toast.success(t('invoices.emailResent'));await read.refresh();}}
   catch{if(active.current)toast.error(t('invoices.emailError'));}
   finally{resendLock.current=false;if(active.current)setResendingEmail(null);}
 };
 return <PageShell>
  <HelperWorkNotice/><PageMeta title={t('invoices.metaTitle')} description={t('invoices.metaDescription')}/>
  <main className="credit-customer-experience credit-records-page" dir={i18n.dir()}>
   <header className="credit-records-header"><div><p className="credit-experience-kicker">{t('invoices.kicker')}</p><h1 className="credit-experience-heading">{t('invoices.title')}</h1><p className="credit-experience-muted">{t('invoices.heroDescription')}</p></div><div className="credit-records-actions"><Link to="/dashboard?tab=money" className="credit-experience-primary"><CreditCard size={16} aria-hidden="true"/>{t('invoices.moneyDashboard')}</Link><button type="button" className="credit-experience-secondary" disabled={read.status==='loading'} onClick={read.refresh} data-track-private><RefreshCw size={16} aria-hidden="true"/>{t('invoices.refresh')}</button></div></header>
   <div className="credit-experience-tabs" role="group" aria-label={t('invoices.viewTabsAria')}>
    {VIEWS.map(v=><button type="button" key={v} aria-pressed={view===v} className="credit-experience-chip" onClick={()=>changeView(v)} data-track-private>{t('invoices.'+({all:'viewAll',issued:'viewIssued',received:'viewReceived'})[v])}</button>)}
   </div>
   {isHelper&&view==='issued'&&<HelperStripeConnectBanner className="invoices-stripe-issuer-banner"/>}
   {read.status==='loading'&&<PageLoadingState/>}
   {['error','not_found'].includes(read.status)&&<SectionLoadError onRetry={read.refresh}/>}
   {read.status==='ready'&&<>
    {rows.length>0?<>
     <section className="credit-experience-card credit-records-stack" aria-label={t('invoices.summaryAriaLabel')}>
      <div className="credit-records-section-head"><div><h2 className="credit-experience-section-title">{t('creditRecords.loadedInvoiceTotals')}</h2><p className="credit-experience-muted">{t('creditRecords.pageAmountsNote')}</p></div><strong>{t('invoices.recordCount',{count:rows.length})}</strong></div>
      {stats.groups.map(([code,g])=><section key={code} className="credit-invoice-currency"><h3>{code}</h3><div className="credit-invoice-metrics">
       {[[t('invoices.totalInvoiceValue'),g.totalKnown?g.total:null],[t('invoices.statusPaid'),g.paidKnown?g.paid:null],[t('invoices.statusOutstanding'),g.dueKnown?g.due:null]].map(([label,val])=><article key={label} className="credit-experience-card credit-records-metric"><span className="credit-experience-muted">{label}</span><strong>{formatMajorExact(hundredthsToMajor(val),code,language)}</strong></article>)}
      </div></section>)}
      {stats.unknown>0&&<p className="credit-records-currency-note">{t('creditRecords.unknownInvoiceCurrency',{count:stats.unknown})}</p>}
      <p className="credit-experience-muted">{t('creditRecords.overdueOnPage',{count:rows.filter(r=>r.status==='overdue').length})}</p>
     </section>
     <section className="credit-records-stack" aria-label={t('invoices.listAriaLabel')}><div className="credit-records-section-head"><div><h2 className="credit-experience-section-title">{t('invoices.activityTitle')}</h2><p className="credit-experience-muted">{t('invoices.activityDescription')}</p></div><p className="credit-experience-muted">{read.data.total===null?t('invoices.recordCount',{count:rows.length}):t('creditRecords.showingRecords',{shown:rows.length,total:read.data.total})}</p></div>
      {rows.map(i=><article key={i.id} className="credit-experience-card credit-records-row">
       <div><span className="credit-experience-kicker">{i.perspective==='received'?t('invoices.viewReceived'):t('invoices.viewIssued')}</span><h3>{invoiceRef(i,t)}</h3><p className="credit-experience-muted">{i.perspective==='received'?(i.counterparty_name||i.business_name||t('invoices.fromBusinessFallback')):(i.client_name||i.customer_name||t('invoices.customerFallback'))}</p></div>
       <dl className="credit-records-fields"><div><dt>{t('invoices.amount')}</dt><dd>{displayAmount(i,language)}</dd>{!invoiceCurrency(i)&&<p className="credit-records-currency-note">{t('creditRecords.currencyUnavailable')}</p>}</div><div><dt>{t('invoices.date')}</dt><dd>{formatDateExact(invoiceDate(i),language)}</dd></div><div><dt>{t('invoices.due')}</dt><dd>{formatDateExact(dueDate(i),language)}</dd></div><div><dt>{t('invoices.status')}</dt><dd><span className="credit-records-status" data-status={i.status}>{invoiceStatus(i.status,t)}</span></dd></div></dl>
       <div className="credit-records-actions">
        <button type="button" className="credit-experience-secondary" aria-label={t('invoices.viewAriaLabel',{invoice:invoiceRef(i,t)})} onClick={()=>open(i.id)} data-track-private><Eye size={16} aria-hidden="true"/>{t('invoices.view')}</button>
        {i.perspective==='received'&&i.invoice_kind==='tool_rental'&&safeToolHref(i)&&<Link to={safeToolHref(i)} className="credit-experience-secondary"><Wrench size={16} aria-hidden="true"/>{t('invoices.openToolRentalInvoice')}</Link>}
        {payable(i)&&(!invoiceCurrency(i)||invoiceCurrency(i)==='USD')&&<button type="button" className="credit-experience-primary" onClick={()=>open(i.id)} data-track-private><CreditCard size={16} aria-hidden="true"/>{t('invoices.viewAndPay')}</button>}
        {canResend(i)&&<button type="button" className="credit-experience-secondary" disabled={resendingEmail!==null} onClick={()=>resend(i)} data-track-private><Mail size={16} aria-hidden="true"/>{resendingEmail===String(i.id)?t('invoices.sending'):t('invoices.resendEmail')}</button>}
       </div>
      </article>)}
     </section>
    </>:<EmptyInvoices isHelper={isHelper}/>}
    {(page>0||(read.data.total!==null&&(page+1)*LIMIT<read.data.total))&&<div className="credit-records-pager"><button type="button" className="credit-experience-secondary" disabled={page===0} onClick={()=>{close();setPage(p=>p-1);}} data-track-private>{t('receipts.prevPage')}</button><button type="button" className="credit-experience-secondary" disabled={read.data.total===null||(page+1)*LIMIT>=read.data.total} onClick={()=>{close();setPage(p=>p+1);}} data-track-private>{t('receipts.nextPage')}</button></div>}
   </>}
   <section className="credit-experience-card credit-records-stack" aria-label={t('invoices.guideAriaLabel')}><h2 className="credit-experience-section-title">{t('invoices.guideTitle')}</h2><p className="credit-experience-muted">{t('invoices.guideDescription')}</p><div className="credit-records-metrics">{[[Briefcase,'Service'],[Wrench,'Tool'],[Sparkles,'Consulting'],[PackageSearch,'Business']].map(([Icon,key])=><article className="credit-experience-card credit-records-stack" key={key}><Icon size={20} aria-hidden="true"/><h3>{t('invoices.guide'+key+'Title')}</h3><p className="credit-experience-muted">{t('invoices.guide'+key+'Text')}</p></article>)}</div></section>
   {selectedId&&<InvoiceDetail key={selectedId} id={selectedId} viewer={accountScope(user)} rows={rows} user={user} language={language} onClose={close} onResend={resend} resending={resendingEmail!==null} refreshList={read.refresh}/>}
  </main>
 </PageShell>;
}

function EmptyInvoices({isHelper}){
 const {t}=useTranslation();
 return <section className="credit-records-empty credit-records-stack"><FileText size={32} aria-hidden="true"/><h2 className="credit-experience-section-title">{t('invoices.emptyTitle')}</h2><p>{t('invoices.emptyDescription')}</p><div className="credit-records-actions"><Link className="credit-experience-primary" to={isHelper?'/dashboard?tab=invoices':'/consulting-intake'}>{isHelper?t('invoices.createInvoice'):t('invoices.exploreConsulting')}</Link><Link className="credit-experience-secondary" to="/tool-rentals">{t('invoices.browseToolRentals')}</Link><Link className="credit-experience-secondary" to="/features#payments">{t('invoices.learnPayments')}</Link></div><h3>{t('invoices.emptySideTitle')}</h3><ul>{[1,2,3,4].map(i=><li key={i}>{t('invoices.emptyBullet'+i)}</li>)}</ul></section>;
}

function InvoiceDetail({id,viewer,user,rows,language,onClose,onResend,resending,refreshList}){
 const {t}=useTranslation();const dialog=useRef(null);
 const query=useCallback(async()=>{
   if(!/^(?:tr-)?\d+$/.test(id))throw Error('Invalid invoice ID');
   const r=await invoicesApi.getInvoice(id);const invoice=r.data?.invoice;
   if(!invoice||String(invoice.id)!==String(id))throw Error('Invoice identity mismatch');
   return invoice;
 },[id]);
 const read=useCreditRead(JSON.stringify([viewer,id]),query,!!user);
 const listMatch=rows.find(i=>String(i.id)===id);
 const invoice=read.data;
 const resendRecord=invoice&&invoice.invoice_kind==='business'&&invoice.status!=='cancelled'&&invoice.perspective!=='received'?{...invoice,perspective:listMatch?.perspective==='issued'?'issued':invoice.perspective}:null;
 useEffect(()=>{const el=dialog.current;if(el&&!el.open)el.showModal();return()=>{if(el?.open)el.close();};},[]);
 const paid=()=>{read.refresh();refreshList();};
 const resend=async()=>{if(!resendRecord||!canResend(resendRecord))return;await onResend(resendRecord);read.refresh();};
 const balance=invoice?legacyBalance(invoice):null;
 const balanceCents=balance!==null&&balance<=BigInt(Number.MAX_SAFE_INTEGER)?Number(balance):undefined;
 const paymentVisible=invoice&&payable(invoice)&&(!invoiceCurrency(invoice)||invoiceCurrency(invoice)==='USD')&&(balance===null||balance>0n);
 return <dialog ref={dialog} className="credit-records-dialog" aria-labelledby="credit-invoice-title" onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===dialog.current)onClose();}}>
  <div className="credit-records-stack">
   <div className="credit-records-section-head"><h2 id="credit-invoice-title">{invoice?invoiceRef(invoice,t):t('invoices.detailsTitle')}</h2><button type="button" className="credit-experience-secondary" aria-label={t('invoices.closeDetails')} onClick={onClose} data-track-private><X aria-hidden="true" size={20}/></button></div>
   {read.status==='loading'&&<PageLoadingState/>}
   {read.status==='not_found'&&<p role="alert" className="credit-experience-error">{t('creditRecords.invoiceNotFound')}</p>}
   {read.status==='error'&&<SectionLoadError onRetry={read.refresh}/>}
   {read.status==='ready'&&invoice&&<>
    <article className="credit-experience-card credit-records-stack"><span className="credit-experience-muted">{t('invoices.amount')}</span><strong className="credit-experience-amount">{displayAmount(invoice,language)}</strong>{!invoiceCurrency(invoice)&&<p className="credit-records-currency-note">{t('creditRecords.currencyUnavailable')}</p>}<span className="credit-records-status" data-status={invoice.status}>{invoiceStatus(invoice.status,t)}</span>
      <dl className="credit-records-fields"><div><dt>{t('invoices.issuedDate')}</dt><dd>{formatDateExact(invoiceDate(invoice),language)}</dd></div><div><dt>{t('invoices.dueDate')}</dt><dd>{formatDateExact(dueDate(invoice),language)}</dd></div><div><dt>{t('invoices.paidDate')}</dt><dd>{formatDateExact(invoice.paid_at,language)}</dd></div><div><dt>{t('invoices.statusPaid')}</dt><dd>{formatMajorExact(invoice.amount_paid,invoiceCurrency(invoice),language)}</dd></div>{DUE.includes(invoice.status)&&<div><dt>{t('invoices.statusOutstanding')}</dt><dd>{formatMajorExact(hundredthsToMajor(balance),invoiceCurrency(invoice),language)}</dd></div>}<div><dt>{t('invoices.customerName')}</dt><dd>{invoice.client_name||invoice.customer_name||t('invoices.notListed')}</dd></div></dl>
    </article>
    {paymentVisible&&<><InvoiceStripeCardPay invoiceId={String(invoice.source_id??invoice.id)} balanceCents={balanceCents} onPaid={paid} className="invoices-modal-stripe-pay"/><InvoiceOxsteedCreditPay invoiceId={String(invoice.source_id??invoice.id)} balanceCents={balanceCents} onPaid={paid} className="invoices-modal-credit-pay"/></>}
    {invoice.invoice_kind==='tool_rental'&&safeToolHref(invoice)&&<Link className="credit-experience-secondary" to={safeToolHref(invoice)}>{t('invoices.openToolRentalInvoice')}</Link>}
    {resendRecord&&canResend(resendRecord)&&<button type="button" className="credit-experience-secondary" disabled={resending} onClick={resend} data-track-private><Mail size={16} aria-hidden="true"/>{resending?t('invoices.sending'):t('invoices.resendEmail')}</button>}
   </>}
   <button className="credit-experience-secondary" type="button" onClick={onClose} data-track-private>{t('common.close')}</button>
  </div>
 </dialog>;
}
