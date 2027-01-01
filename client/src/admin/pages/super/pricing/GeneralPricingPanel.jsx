import React, { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../../../api/axios';
import { useTranslation } from 'react-i18next';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../../../../api/authSessionEpoch';
import {generalPricingText} from './generalPricingText';
import { collectAdminActionStepup } from '../../../lib/adminActionStepup';
const base='/pricing/admin';
const fieldClass='w-full rounded border border-gray-300 dark:border-gray-700 bg-transparent px-3 py-2';
const actionClass='rounded bg-solid-orange hover:bg-solid-orange-hover text-on-solid px-4 py-2 font-medium disabled:opacity-85';
const scopeOf=r=>[r.country,r.currency].filter(Boolean).join(' / ');
const scoped=r=>Boolean(r.country||r.currency);
const readableDate=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString():'—';
function stateOf(r,now){return r.effectiveFrom&&Date.parse(r.effectiveFrom)>now?'scheduled':r.effectiveTo&&Date.parse(r.effectiveTo)<=now?'historical':'current';}
const numericFields=[
 ['rateBps','rateBps','Rate (basis points)',10000],
 ['maxRateBps','maxRate','Maximum rate (basis points)',10000],
 ['flatMinorUsd','flatMinorDenom','Flat price (minor units)',100000000],
 ['minMinorUsd','minMinorDenom','Minimum fee (minor units)',100000000],
 ['maxMinorUsd','maxMinorDenom','Maximum fee (minor units)',100000000],
];
const workingFields=r=>r?.feeType==='flat'?numericFields.slice(2,3):r?.feeType==='band'?numericFields.slice(1,2):numericFields.filter((_,i)=>i!==2);
function statusError(err,t,a){
 const c=err?.response?.data?.code;
 if(c==='pricing_scope_charge_parity_pending')return a('scopeFence');
 if(c==='pricing_schedule_conflict')return a('conflicts');
 if(c==='pricing_invalid_draft')return t('pricingPage.admin.noChanges');
 return t('pricingPage.admin.loadError');
}
export default function GeneralPricingPanel(){
 const {t,i18n}=useTranslation(),a=k=>generalPricingText(i18n.language,k)||t('pricingPage.admin.'+k),p=k=>t('pricingPage.'+k);
 const [rules,setRules]=useState([]),[drafts,setDrafts]=useState([]),[audit,setAudit]=useState([]);
 const [channel,setChannel]=useState('job'),[planning,setPlanning]=useState(false),[country,setCountry]=useState(''),[currency,setCurrency]=useState('');
 const [fields,setFields]=useState({}),[clear,setClear]=useState({}),[effectiveFrom,setEffectiveFrom]=useState('');
 const [impact,setImpact]=useState(null),[message,setMessage]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[loaded,setLoaded]=useState(false);
 const [amount,setAmount]=useState('10000'),[quoteCountry,setQuoteCountry]=useState('HT'),[quoteCurrency,setQuoteCurrency]=useState('HTG'),[method,setMethod]=useState('card');
 const [quote,setQuote]=useState(null),[quoteBusy,setQuoteBusy]=useState(false),[quoteError,setQuoteError]=useState('');
 const quoteEpoch=useRef(0),mutationLock=useRef(false),loadEpoch=useRef(0),active=useRef(true),authEpoch=useRef(currentAuthEpoch()).current;
 const current=()=>active.current&&isCurrentAuthEpoch(authEpoch);
 const scopedApi={post:(url,body,options={})=>api.post(url,body,{...options,_authEpoch:authEpoch})};
 const load=useCallback(async()=>{
  const gen=++loadEpoch.current;setLoading(true);setLoaded(false);
  try{
   const [book,pending,log]=await Promise.all([api.get(base+'/rules',{_authEpoch:authEpoch}),api.get(base+'/rules',{params:{status:'draft'},_authEpoch:authEpoch}),api.get(base+'/audit',{_authEpoch:authEpoch})]);
   if(gen!==loadEpoch.current||!current())return false;
   if(!Array.isArray(book.data.rules)||!Array.isArray(pending.data.rules)||!Array.isArray(log.data.audit))throw Error('invalid');
   setRules(book.data.rules);setDrafts(pending.data.rules);setAudit(log.data.audit);setLoaded(true);return true;
  }catch{if(gen===loadEpoch.current&&current())setError(t('pricingPage.admin.loadError'));return false;}
  finally{if(gen===loadEpoch.current&&current())setLoading(false);}
 },[t,authEpoch]);
 useEffect(()=>{active.current=true;load();return()=>{active.current=false;++loadEpoch.current;++quoteEpoch.current;};},[load]);
 const now=Date.now(),channels=[...new Set(rules.map(r=>r.channel))],activeRule=rules.find(r=>r.channel===channel&&!scoped(r)&&stateOf(r,now)==='current');
 const selectedRule=planning?rules.find(r=>r.channel===channel&&(r.country||'')===country&&(r.currency||'')===currency&&stateOf(r,now)==='current')||activeRule:activeRule;
 const reset=()=>{setFields({});setClear({});setImpact(null);setQuote(null);setQuoteError('');++quoteEpoch.current;setQuoteBusy(false);};
 const changeChannel=v=>{setChannel(v);reset();};
 const mutate=async(fn)=>{
  if(mutationLock.current||loading||!loaded||!current())return;mutationLock.current=true;setBusy(true);setError('');setMessage('');
  try{const stepup=await collectAdminActionStepup(scopedApi,base+'/stepup-challenges',t);if(!current())return;const confirmation=await fn(stepup);if(!current())return;
   const refreshed=await load();if(refreshed&&current())setMessage(confirmation);
  }catch(err){if(current())setError(statusError(err,t,a));}
  finally{mutationLock.current=false;if(current())setBusy(false);}
 };
 const create=e=>{
  e.preventDefault();
  const changes={};
  for(const [key,,,max] of workingFields(selectedRule)){
   if(clear[key])changes[key]=null;else if(fields[key]!==undefined&&fields[key]!==''){
    if(!/^\d+$/.test(fields[key])||!Number.isSafeInteger(Number(fields[key]))||Number(fields[key])>max){setError(a('noChanges'));return;}
    changes[key]=Number(fields[key]);
   }
  }
  if(planning){
   if(!country&&!currency||country&&!/^[A-Z]{2}$/.test(country)||currency&&!/^[A-Z]{3}$/.test(currency)){setError(a('noChanges'));return;}
   changes.country=country||null;changes.currency=currency||null;
   // A denomination change must explicitly price or remove every applicable
   // money bound, not copy a USD number into a different currency.
   if(currency&&currency!=='USD'&&selectedRule?.currency!==currency){
    for(const [key] of workingFields(selectedRule).filter(([k])=>k.endsWith('Usd'))){
     if(selectedRule?.[key]!=null&&!(key in changes)){setError(a('explicitDenomination','Enter or clear inherited monetary values in the new currency.'));return;}
    }
   }
  }
  if(!Object.keys(changes).length){setError(a('noChanges'));return;}
  mutate(async stepup=>{const {data}=await scopedApi.post(base+'/drafts',{channel,changes,effectiveFrom:effectiveFrom?new Date(effectiveFrom).toISOString():undefined,...stepup});
   if(!current())return; if(!data?.draft?.id)throw Error('invalid');setImpact(Array.isArray(data.impact)?data.impact:null);
   return planning?a('planningDraftCreated','Planning proposal saved. Publication remains disabled.'):a('draftCreated');
  });
 };
 const approve=draft=>{if(scoped(draft))return;mutate(async stepup=>{
  const {data}=await scopedApi.post(base+'/drafts/'+draft.id+'/approve',stepup);
  if(data?.rule?.status!=='active')throw Error('invalid');
  return Date.parse(data.rule.effectiveFrom)>Date.now()?a('approvedScheduled','Draft approved for its displayed future effective date.'):a('approved');
 });};
 const rollback=()=>mutate(async stepup=>{const {data}=await scopedApi.post(base+'/rollback',{channel,...stepup});if(!data?.draft?.id)throw Error('invalid');return a('rollbackDrafted');});
 const changeQuote=(setter,v)=>{++quoteEpoch.current;setQuote(null);setQuoteBusy(false);setQuoteError('');setter(v);};
 const simulate=async e=>{
  e.preventDefault();const gen=++quoteEpoch.current;setQuote(null);setQuoteError('');setQuoteBusy(true);
  try{if(!/^\d+$/.test(amount)||!Number.isSafeInteger(Number(amount))||Number(amount)<=0)throw Error('invalid');
   const {data}=await scopedApi.post('/pricing/quote',{channel,amountMinor:amount,currency:quoteCurrency,country:quoteCountry||null,paymentMethod:method});
   if(gen!==quoteEpoch.current||!current())return;
   if(data?.currency!==quoteCurrency||data.channel!==channel||!['feeMinor','customerPaysMinor','sellerReceivesMinor','cashbackMinor'].every(k=>Number.isSafeInteger(data[k])&&data[k]>=0))throw Error('invalid');
   setQuote(data);
  }catch{if(gen===quoteEpoch.current&&current())setQuoteError(p('quoteUnavailable'));}
  finally{if(gen===quoteEpoch.current&&current())setQuoteBusy(false);}
 };
 const labelRule=r=><>{r.channel} · {scopeOf(r)||a('scopeGlobal','Global')} · v{r.version}</>;
 const moneyLabel=r=>r.currency||'USD';
 const renderValue=r=><span className="tabular-nums">{workingFields(r).map(([key,k,fallback])=><span className="block" key={key}>{a(k,fallback)}: {r[key]??'—'}{key.endsWith('Usd')&&r[key]!=null?' '+moneyLabel(r):''}</span>)}</span>;
 return <section className="space-y-6" aria-label={a('title')}>
  <header><h2 className="text-xl font-semibold">{a('title')}</h2><p>{a('subtitle')}</p></header>
  {error&&<p role="alert" className="text-fg-red-muted">{error}</p>}{message&&<p role="status" className="text-green-600">{message}</p>}
  {loading&&<p role="status">{p('loading')}</p>}
  <button type="button" className="underline" disabled={busy||loading} onClick={()=>{setError('');load();}}>{a('refresh')}</button>
  <h3 className="font-semibold">{a('publishedRules','Published and scheduled rules')}</h3>
  <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left">
   <th>{p('channel')}</th><th>{p('country')} / {p('currency')}</th><th>{a('value')}</th><th>{a('taxCode')}</th><th>{a('version')}</th><th>{a('effectiveFrom')}</th><th>{a('effectiveTo','Effective until (exclusive)')}</th>
  </tr></thead><tbody>{rules.map(r=><tr key={r.id||[r.channel,r.version,r.country,r.currency].join(':')} className="border-t border-gray-200 dark:border-gray-700 align-top">
   <td className="py-2">{r.channel}<br/>{a(stateOf(r,now),stateOf(r,now)==='scheduled'?'Scheduled':stateOf(r,now)==='historical'?'Historical':'Current')}</td><td>{scopeOf(r)||a('scopeGlobal','Global')} · {moneyLabel(r)}</td><td>{renderValue(r)}</td><td>{r.stripeTaxCode}</td><td>{r.version}</td><td>{readableDate(r.effectiveFrom)}</td><td>{readableDate(r.effectiveTo)}</td>
  </tr>)}</tbody></table></div>
  <form onSubmit={create} data-track-private className="space-y-3">
   <h3 className="font-semibold">{a('newDraft')}</h3>
   <fieldset disabled={busy||loading||!loaded||!channels.length} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
    <label>{p('channel')}<select className={fieldClass} value={channel} onChange={e=>changeChannel(e.target.value)}>{channels.map(ch=><option key={ch}>{ch}</option>)}</select></label>
    <label>{p('country')} / {p('currency')}<select className={fieldClass} value={planning?'planning':'global'} onChange={e=>{setPlanning(e.target.value==='planning');reset();}}><option value="global">{a('scopeGlobal','Global')}</option><option value="planning">{a('scopePlanning','Country/currency proposal (planning only)')}</option></select></label>
    {planning&&<><p role="status" className="sm:col-span-2">{a('scopeFence','Scoped proposals cannot be published until charge-path parity is verified.')}</p>
     <label>{p('country')}<input autoComplete="off" className={fieldClass} maxLength={2} value={country} onChange={e=>{setCountry(e.target.value.toUpperCase());reset();}}/></label>
     <label>{p('currency')}<input autoComplete="off" className={fieldClass} maxLength={3} value={currency} onChange={e=>{setCurrency(e.target.value.toUpperCase());reset();}}/></label></>}
    {workingFields(selectedRule).map(([key,k,fallback,max])=><div key={key}>
     <label>{a(k,fallback)}{key.endsWith('Usd')?' · '+(planning&&currency?currency:'USD'):''}<input className={fieldClass} type="number" min="0" max={max} step="1" value={fields[key]??''} placeholder={selectedRule?.[key]!=null?String(selectedRule[key]):'—'} disabled={clear[key]} onChange={e=>setFields(old=>({...old,[key]:e.target.value}))}/></label>
     {key!=='rateBps'&&!(key==='flatMinorUsd'&&selectedRule?.channel!=='featured_placement')&&!(key==='maxRateBps'&&selectedRule?.feeType==='band')&&<label className="block text-sm"><input type="checkbox" checked={Boolean(clear[key])} onChange={e=>setClear(old=>({...old,[key]:e.target.checked}))}/> {a('clearValue','Clear optional value')}</label>}
    </div>)}
    <label>{a('effectiveFrom')}<input className={fieldClass} type="datetime-local" value={effectiveFrom} onChange={e=>setEffectiveFrom(e.target.value)}/></label>
    <p className="sm:col-span-2 text-sm">{a('unchanged','Leave blank to keep prior value')}</p>
    <button className={actionClass} type="submit" disabled={!selectedRule}>{a('createDraft')}</button>
    {!planning&&<button type="button" className="rounded border px-4 py-2" onClick={rollback}>{a('rollback')}</button>}
   </fieldset>
  </form>
  {impact&&<div><h3>{a('impact')}</h3><ul>{impact.map((r,i)=><li key={i}>{r.channel} {r.country||''} {r.currency} · {a('amountMinor','Amount (minor units)')}: {r.amountMinor} · {r.beforeFeeMinor??'—'} → {r.afterFeeMinor??'—'}</li>)}</ul></div>}
  <form onSubmit={simulate} className="space-y-3">
   <h3 className="font-semibold">{p('calculator')}</h3><p>{p('calculatorNote')}</p>
   <fieldset disabled={!channels.length} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
    <label>{p('channel')}<select className={fieldClass} value={channel} onChange={e=>changeChannel(e.target.value)}>{channels.map(ch=><option key={ch}>{ch}</option>)}</select></label>
    <label>{a('amountMinor','Amount (minor units)')}<input className={fieldClass} type="number" min="1" step="1" value={amount} onChange={e=>changeQuote(setAmount,e.target.value)}/></label>
    <label>{p('country')}<input className={fieldClass} maxLength={2} value={quoteCountry} onChange={e=>changeQuote(setQuoteCountry,e.target.value.toUpperCase())}/></label>
    <label>{p('currency')}<input className={fieldClass} maxLength={3} value={quoteCurrency} onChange={e=>changeQuote(setQuoteCurrency,e.target.value.toUpperCase())}/></label>
    <label>{p('payment')}<select className={fieldClass} value={method} onChange={e=>changeQuote(setMethod,e.target.value)}><option value="card">{p('payCard')}</option><option value="oxsteed_credit">{p('payCredit')}</option><option value="cash">{p('payCash')}</option></select></label>
    <button type="submit" className={actionClass} disabled={quoteBusy}>{a('simulate','Calculate published estimate')}</button>
   </fieldset>
   {quoteBusy&&<p role="status">{p('quoteLoading')}</p>}{quoteError&&<p role="alert">{quoteError}</p>}
   {quote&&<dl aria-live="polite" className="grid grid-cols-2 gap-2">{[['customerPaysMinor','customerPays'],['feeMinor','oxsteedFee'],['sellerReceivesMinor','sellerReceives'],['cashbackMinor','cashbackEstimate']].map(([key,k])=><div key={key}><dt>{p(k)}</dt><dd>{quote[key]} {quote.currency}</dd></div>)}<div><dt>{a('version')}</dt><dd>{quote.ruleVersion}</dd></div></dl>}
  </form>
  <h3 className="font-semibold">{a('pendingDrafts')}</h3>
  {!drafts.length&&!loading&&<p>{a('noDrafts')}</p>}
  <ul>{drafts.map(d=><li key={d.id} className="border-t py-3 space-y-2"><p>{labelRule(d)} · {readableDate(d.effectiveFrom)}</p>{renderValue(d)}{scoped(d)?<p>{a('scopeFence','Scoped proposals cannot be published until charge-path parity is verified.')}</p>:<button type="button" disabled={busy||loading||!loaded} onClick={()=>approve(d)} className={actionClass}>{a('approve')}</button>}</li>)}</ul>
  <h3 className="font-semibold">{a('audit')}</h3><ul>{audit.map(row=><li key={row.id}>{row.action} · {readableDate(row.created_at)}</li>)}</ul>
 </section>;
}
