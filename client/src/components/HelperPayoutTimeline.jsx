import {useCallback,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../api/axios';
import SectionLoadError from './SectionLoadError';
import {toMinor,normalizeCurrency} from '../shared/money.js';
import {useCreditRead,useActiveAccount,formatMinorExact,formatDateExact,currencyCode,exactWhole} from '../lib/creditCustomerRead';
import './HelperPayoutTimeline.css';

// Main-app payout requests are not a payment rail. Keep the existing
// amount/currency idempotency key and authoritative settlement status.
export default function HelperPayoutTimeline({scope}){
 const {t,i18n}=useTranslation();const c=(key,opts)=>t('helperG4.payoutTimeline.'+key,opts);
 const locale=i18n.resolvedLanguage||i18n.language;
 const active=useActiveAccount();
 const [amount,setAmount]=useState(''),[currency,setCurrency]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState(false),[requestError,setRequestError]=useState('');
 const lock=useRef(false),attemptRef=useRef({key:null,signature:''});
 const query=useCallback(async()=>{
   const {data}=await api.get('/main-app/payouts/summary');
   if(!data?.summary||!Array.isArray(data.balances)||!Array.isArray(data.requests))throw Error('Invalid payout summary');
   return data;
 },[]);
 const read=useCreditRead(scope||'timeline',query);
 const data=read.data,cur=currencyCode(data?.summary?.currencyCode);
 const balances=(data?.balances||[]).filter(b=>currencyCode(b.currencyCode??b.currency_code));
 const code=currency||cur||'';
 const selected=balances.find(b=>currencyCode(b.currencyCode??b.currency_code)===code);
 const selectedAvailable=exactWhole(selected?.availableCents??selected?.available_cents);
 const parsed=normalizeCurrency(code)?toMinor(amount,code):null;
 const minimum=exactWhole(data?.summary?.minimumWithdrawalCents);
 const valid=read.status==='ready'&&!!selected&&parsed!=null&&parsed>0&&selectedAvailable!=null&&BigInt(parsed)<=selectedAvailable&&(minimum===null||BigInt(parsed)>=minimum);
 const money=(v,code)=>formatMinorExact(v,currencyCode(code),locale);
 async function submitRequest(e){
   e.preventDefault();if(lock.current||busy||!valid){setRequestError('requestFailed');return;}
   const signature=`${code}:${parsed}`;
   if(attemptRef.current.signature!==signature||!attemptRef.current.key)attemptRef.current={key:globalThis.crypto?.randomUUID?.()||null,signature};
   if(!attemptRef.current.key){setRequestError('requestFailed');return;}
   lock.current=true;setBusy(true);setNotice(false);setRequestError('');
   try{
     const result=await api.post('/main-app/payouts',{amountCents:parsed,currencyCode:code,idempotencyKey:attemptRef.current.key},{headers:{'Idempotency-Key':attemptRef.current.key}});
     if(!active.current)return;
     if(!result.data?.request?.id)throw Error('Unknown request response');
     attemptRef.current={key:null,signature:''};setAmount('');setNotice(true);
     await read.refresh();
   }catch(err){
     if(!active.current)return;
     const errCode=err?.response?.data?.code||err?.response?.data?.error?.code;
     const known=['payout_currency_mismatch','payout_currency_required','payout_currency_unknown','payout_currency_invalid','payout_user_not_found'];
     setRequestError(known.includes(errCode)?`errorCodes.${errCode}`:'requestFailed');
   }finally{lock.current=false;if(active.current)setBusy(false);}
 }
 return <section className="helper-payout-timeline credit-experience-card credit-records-stack" aria-labelledby="helper-payout-timeline-title" aria-busy={read.status==='loading'}>
  <h2 className="credit-experience-section-title" id="helper-payout-timeline-title">{c('title')}</h2>
  {read.status==='loading'&&<p role="status" className="credit-experience-loading">{c('loading')}</p>}
  {['error','not_found'].includes(read.status)&&<SectionLoadError onRetry={read.refresh}/>}
  {notice&&<p role="status" className="credit-experience-success">{c('requested')}</p>}
  {read.status==='ready'&&data&&<>
   {cur&&<><h3>{t('creditRecords.payoutPrimaryCurrency',{currency:cur})}</h3><dl className="credit-records-metrics">{[['available',data.summary.availableCents],['pending',data.summary.pendingCents],['paid',data.summary.paidCents]].map(([key,value])=><div className="credit-experience-card credit-records-metric" key={key}><dt className="credit-experience-muted">{c(key)}</dt><dd className="credit-experience-amount">{money(value,cur)}</dd></div>)}</dl></>}
   <p className="credit-experience-muted">{c('settlementNote')}</p>
   {Array.isArray(data.balances)&&data.balances.length>0?<><h3 className="credit-experience-section-title">{c('balancesTitle')}</h3><ul className="credit-records-list">{data.balances.map((b,i)=>{
    const currency=currencyCode(b.currencyCode??b.currency_code);
    return <li className="credit-experience-card credit-records-stack" key={currency||i}><strong>{currency||t('creditRecords.currencyUnavailable')}</strong><dl className="credit-records-fields"><div><dt>{c('available')}</dt><dd>{money(b.availableCents??b.available_cents,currency)}</dd></div><div><dt>{c('pending')}</dt><dd>{money(b.pendingCents??b.pending_cents,currency)}</dd></div><div><dt>{c('paid')}</dt><dd>{money(b.paidCents??b.paid_cents,currency)}</dd></div></dl></li>;
   })}</ul></>:<p className="credit-records-empty">{t('creditRecords.noCurrencyBalances')}</p>}
   <form onSubmit={submitRequest} className="credit-records-filter" data-track-private>
    <h3 className="credit-experience-section-title">{c('requestTitle')}</h3><label className="credit-experience-label">{c('currency')}<select aria-label={c('currency')} value={code} onChange={e=>setCurrency(e.target.value)} disabled={busy||!balances.length}><option value="">—</option>{balances.map(b=><option key={currencyCode(b.currencyCode??b.currency_code)} value={currencyCode(b.currencyCode??b.currency_code)}>{currencyCode(b.currencyCode??b.currency_code)}</option>)}</select></label>
    <label className="credit-experience-label">{c('amount')}<input aria-label={c('amount')} inputMode="decimal" value={amount} disabled={busy||!selected} onChange={e=>setAmount(e.target.value)}/></label>
    <button type="submit" disabled={busy||!valid} className="credit-experience-primary" data-track-private>{busy?c('submitting'):c('submit')}</button>
   </form>
   {selected&&<p className="credit-experience-muted">{c('available')}: {money(selectedAvailable,code)}{minimum!==null?` · ${t('creditRecords.minimumPayout',{amount:money(minimum,code)})}`:''}</p>}
   {requestError&&<p role="alert" className="credit-experience-error">{c(requestError)}</p>}
   <h3 className="credit-experience-section-title">{t('creditRecords.recentPayoutRequests')}</h3>
   {data.requests.length===0?<p className="credit-records-empty">{c('empty')}</p>:<ol className="credit-records-list">{data.requests.map(r=><li className="credit-experience-card credit-records-stack" key={r.id}><div className="credit-records-section-head"><strong className="credit-experience-amount">{money(r.amountCents,r.currencyCode)}</strong><span className="credit-records-status" data-status={r.status}>{['pending','processing','completed','paid','failed','cancelled'].includes(r.status)?c(`status.${r.status}`):r.status}</span></div><dl className="credit-records-fields"><div><dt>{c('requested')}</dt><dd>{formatDateExact(r.requestedAt,locale)}</dd></div>{r.processedAt&&<div><dt>{c('processed')}</dt><dd>{formatDateExact(r.processedAt,locale)}</dd></div>}{r.cancelledAt&&<div><dt>{c('cancelled')}</dt><dd>{formatDateExact(r.cancelledAt,locale)}</dd></div>}</dl></li>)}</ol>}
  </>}
 </section>;
}
