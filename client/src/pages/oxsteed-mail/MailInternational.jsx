import React,{useEffect,useState,useRef} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../api/axios';
import {useAuth} from '../../context/AuthContext';
import MailSettlement,{MailSettlementAdmin} from './MailSettlement';

const BASE='/parcels/mail/international';
const CATEGORIES=['general','clothing','electronics','food_nonperishable','merchant_stock','other'];
const initial={weight:'',value:'',category:'general',insured:false,attested:false};
export default function MailInternational({enabled=true,mode='customer'}){
 const {user}=useAuth();
 if(!user?.id)return null;
 if(mode==='admin')return <MailInternationalAdmin/>;
 return <MailInternationalPanel key={user.id+':'+mode} enabled={enabled} mode={mode}/>;
}
export function MailInternationalCarrier({enabled=true}){return <MailInternational enabled={enabled} mode="carrier"/>;}
function MailInternationalPanel({enabled,mode}){
 const {t}=useTranslation();const tr=(key,params)=>t('mailInternational.'+key,params);
 const [directory,setDirectory]=useState(null),[carriers,setCarriers]=useState([]),[route,setRoute]=useState(''),[form,setForm]=useState(initial),[quote,setQuote]=useState(null),[handoff,setHandoff]=useState(null),[detail,setDetail]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const epoch=useRef(0),requestKey=useRef(null);
 const load=async()=>{
  const n=++epoch.current;setBusy(true);setError('');
  try{
   const [r,c]=await Promise.allSettled([mode==='carrier'?Promise.resolve(null):api.get(BASE), mode==='customer'?Promise.resolve({data:[]}):api.get(BASE+'/carrier/manifests')]);
   if(epoch.current!==n)return;
   if(r.status==='fulfilled'){setDirectory(r.value?.data||null);setRoute(r.value?.data?.assignment?.routeId||'');}else {setDirectory(null);setError(r.reason?.response?.status===404?'boxRequired':'failed');}
   if(c.status==='fulfilled')setCarriers(c.value.data);else setCarriers([]);
  }finally{if(epoch.current===n)setBusy(false);}
 };
 useEffect(()=>{if(enabled)load();return()=>{epoch.current++;};},[enabled,mode]);
 const perform=async(fn,success)=>{if(busy)return;const n=++epoch.current;setBusy(true);setError('');
  try{const {data}=await fn();if(epoch.current===n)success(data);}
  catch(e){if(epoch.current===n)setError(e?.response?.status===409?'changed':'failed');}
  finally{if(epoch.current===n)setBusy(false);}
 };
 const save=()=>perform(()=>api.put(BASE+'/assignment',{routeId:route,revision:directory.assignmentRevision}),d=>{setDirectory(d);setQuote(null);});
 const edit=(key,val)=>{setQuote(null);requestKey.current=null;setForm(old=>({...old,[key]:val}));};
 const valid=/^\d+$/.test(form.weight)&&Number(form.weight)>0&&Number(form.weight)<=500000&&/^\d+(?:\.\d{1,2})?$/.test(form.value)&&Number(form.value)<=1000000&&form.attested;
 const submitQuote=()=>{if(!valid)return;const [whole,fraction='']=form.value.split('.');const declaredMinor=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  if(!requestKey.current)requestKey.current=crypto.randomUUID();
  perform(()=>api.post(BASE+'/quotes',{requestKey:requestKey.current,weightGrams:Number(form.weight),declaredMinor,category:form.category,insured:form.insured,prohibitedAttested:form.attested}),setQuote);};
 const confirm=()=>perform(()=>api.post(BASE+'/manifests/'+quote.id+'/accept',{totalMinor:quote.totalMinor}),q=>{setQuote(q);setDetail(q);requestKey.current=null;setDirectory(old=>({...old,manifests:[q,...old.manifests.filter(m=>m.id!==q.id)]}));});
 const format=v=>new Intl.NumberFormat(undefined,{style:'currency',currency:'USD'}).format(v/100);
 const status=m=>tr('state_'+m.status);
 const show=m=>perform(()=>api.get(BASE+'/manifests/'+m.id),setDetail);
 if(!enabled)return <section><h2>{tr('title')}</h2><p role="status">{tr('unavailable')}</p></section>;
 return <section className="verify-card logistics-panel" aria-labelledby="mail-international-heading">
 <h2 id="mail-international-heading">{tr('title')}</h2><p>{tr('intro')}</p>
 {error&&<div role="alert">{tr(error)} <button disabled={busy} onClick={load}>{tr('retry')}</button></div>}
 {busy&&<p role="status">{t('common.loading')}</p>}
 {directory&&<><label>{tr('route')}<select value={route} onChange={e=>setRoute(e.target.value)} disabled={busy}><option value="">{tr('choose')}</option>{directory.routes.map(r=><option key={r.id} value={r.id}>{r.originCountry} · {r.carrier} · {r.facility}</option>)}</select></label>
 <button disabled={busy||!directory.routes.some(r=>r.id===route)||route===directory.assignment?.routeId} onClick={save}>{tr('assign')}</button>
 {!directory.routes.length&&<p>{tr('noRoutes')}</p>}
 {directory.assignment&&<div data-track-private><h3>{tr('receivingAddress')}</h3><p>{directory.assignment.facilityAddress}</p><strong>{directory.assignment.addressCode}</strong><p>{tr('addressHelp')}</p>
 <h3>{tr('quote')}</h3>
 <label>{tr('weight')}<input type="number" min="1" max="500000" step="1" value={form.weight} onChange={e=>edit('weight',e.target.value)} disabled={busy}/></label>
 <label>{tr('value')}<input type="number" min="0" max="1000000" step=".01" value={form.value} onChange={e=>edit('value',e.target.value)} disabled={busy}/></label>
 <label>{tr('category')}<select value={form.category} onChange={e=>edit('category',e.target.value)} disabled={busy}>{CATEGORIES.map(c=><option key={c} value={c}>{tr('category_'+c)}</option>)}</select></label>
 <label><input type="checkbox" checked={form.insured} onChange={e=>edit('insured',e.target.checked)} disabled={busy}/>{tr('insurance')}</label>
 <label><input type="checkbox" checked={form.attested} onChange={e=>edit('attested',e.target.checked)} disabled={busy}/>{tr('attest')}</label>
 <button disabled={busy||!valid} onClick={submitQuote}>{tr('calculate')}</button>
 {quote&&<div aria-live="polite"><p>{tr('base')}: {format(quote.baseMinor)}</p><p>{tr('weightFee')}: {format(quote.weightFeeMinor)}</p><p>{tr('insurance')}: {format(quote.insuranceMinor)}</p><strong>{tr('total')}: {format(quote.totalMinor)}</strong><p>{tr('notPaid')}</p><p>{status(quote)}</p>
 {quote.status==='quoted'&&<button disabled={busy} onClick={confirm}>{tr('accept')}</button>}</div>}</div>}
 <h3>{tr('manifests')}</h3>{directory.manifests.map(m=><div key={m.id}><span>{status(m)} · {format(m.totalMinor)}</span> <button disabled={busy} onClick={()=>show(m)}>{tr('details')}</button>{m.status==='quoted'&&<button disabled={busy} onClick={()=>setQuote(m)}>{tr('review')}</button>}</div>)}
 </>}
 {carriers.length>0&&<><h3>{tr('carrierManifests')}</h3>{carriers.map(m=><div key={m.id}>{status(m)} <button disabled={busy} onClick={()=>show(m)}>{tr('details')}</button>{m.status==='arrived_entry'&&m.customsStatus==='cleared'&&<button disabled={busy} onClick={()=>perform(()=>api.get(BASE+'/manifests/'+m.id+'/handoff-quote'),q=>setHandoff({id:m.id,q}))}>{tr('handoffQuote')}</button>}</div>)}</>}
 {handoff&&<div><p>{tr('domesticTotal')}: {format(handoff.q.totalMinor)}</p><p>{tr('carrierPay')}</p><button disabled={busy} onClick={()=>perform(()=>api.post(BASE+'/manifests/'+handoff.id+'/handoff',{mailQuoteHash:handoff.q.mailBox?.quoteHash}),m=>{setCarriers(old=>old.map(v=>v.id===m.id?m:v));setHandoff(null);setDetail(m);})}>{tr('fundHandoff')}</button><button disabled={busy} onClick={()=>setHandoff(null)}>{t('common.cancel')}</button></div>}
 {detail&&<div><h3>{tr('details')}</h3><p>{status(detail)} · {tr('customs_'+detail.customsStatus)}</p>{detail.events?.map((v,i)=><p key={i}>{tr('state_'+v.kind)} · {new Date(v.occurred_at).toLocaleString()}</p>)}{detail.shipmentId&&<p>{tr('canonicalParcel')}: <bdi>{detail.shipmentId}</bdi></p>}<MailSettlement manifestId={detail.id} mode={mode} onChanged={state=>{if(state)setDetail(old=>({...old,status:state}));load();}}/><button onClick={()=>setDetail(null)}>{t('common.close')}</button></div>}
 </section>;
}

export function MailInternationalAdmin(){
 const {user}=useAuth();return user?.id?<InternationalAdminDesk key={user.id}/>:null;
}
function InternationalAdminDesk(){
 const {t}=useTranslation();const tr=s=>t('mailInternational.'+s);
 const [data,setData]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(false),[carrier,setCarrier]=useState({code:'',name:'',carrierUserId:''}),[route,setRoute]=useState({carrierId:'',originCountry:'',facilityName:'',facilityAddress:'',entryStationId:'',baseMinor:'',perKgMinor:'',insuranceBps:'',maxWeightGrams:'',maxValueMinor:''}),[refs,setRefs]=useState({}),[paymentDetail,setPaymentDetail]=useState(null);
 const epoch=useRef(0);
 const load=async()=>{const n=++epoch.current;setBusy(true);setError(false);try{const {data}=await api.get(BASE+'/admin');if(n===epoch.current)setData(data);}catch{if(n===epoch.current)setError(true);}finally{if(n===epoch.current)setBusy(false);}};
 useEffect(()=>{load();return()=>{epoch.current++;};},[]);
 const run=async(fn)=>{if(busy)return;const n=++epoch.current;setBusy(true);setError(false);try{await fn();if(n===epoch.current)await load();}catch{if(n===epoch.current)setError(true);}finally{if(n===epoch.current)setBusy(false);}};
 const control=(state,set,key,type='text')=><label key={key}>{tr(key)}<input type={type} value={state[key]} disabled={busy} onChange={e=>set(prev=>({...prev,[key]:e.target.value}))}/></label>;
 const numeric=['baseMinor','perKgMinor','insuranceBps','maxWeightGrams','maxValueMinor'];
 return <section className="verify-card logistics-panel"><h2>{tr('adminTitle')}</h2><p>{tr('adminHelp')}</p>
 {error&&<div role="alert">{tr('failed')} <button onClick={load} disabled={busy}>{tr('retry')}</button></div>}{busy&&<p role="status">{t('common.loading')}</p>}
 {data&&<><MailSettlementAdmin/><h3>{tr('addCarrier')}</h3>{Object.keys(carrier).map(k=>control(carrier,setCarrier,k))}
 <button disabled={busy||Object.values(carrier).some(v=>!v)} onClick={()=>run(()=>api.post(BASE+'/admin/carriers',carrier))}>{tr('addCarrier')}</button>
 {data.carriers.map(c=><p key={c.id}>{c.name} ({c.code}) · {tr('availability_'+c.status)} <button disabled={busy} onClick={()=>run(()=>api.put(BASE+'/admin/carriers/'+c.id+'/status',{active:c.status!=='active'}))}>{tr(c.status==='active'?'pause':'activate')}</button></p>)}
 <h3>{tr('addRoute')}</h3><label>{tr('carrierId')}<select value={route.carrierId} disabled={busy} onChange={e=>setRoute(old=>({...old,carrierId:e.target.value}))}><option value="">{tr('choose')}</option>{data.carriers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
 {Object.keys(route).filter(k=>k!=='carrierId').map(k=>control(route,setRoute,k,numeric.includes(k)?'number':'text'))}
 <button disabled={busy||Object.values(route).some(v=>!v)} onClick={()=>run(()=>api.post(BASE+'/admin/routes',{...route,...Object.fromEntries(numeric.map(k=>[k,Number(route[k])]))}))}>{tr('addRoute')}</button>
 {data.routes.map(r=><p key={r.id}>{r.origin_country} · {r.facility_name} · {tr('availability_'+r.status)} <button disabled={busy} onClick={()=>run(()=>api.put(BASE+'/admin/routes/'+r.id+'/status',{active:r.status!=='active'}))}>{tr(r.status==='active'?'pause':'activate')}</button></p>)}
 <h3>{tr('manifests')}</h3>{data.manifests.map(m=><div key={m.id}><bdi>{m.id}</bdi> · {tr('state_'+m.status)} · {tr('customs_'+m.customsStatus)}
 <button type="button" aria-expanded={paymentDetail===m.id} onClick={()=>setPaymentDetail(old=>old===m.id?null:m.id)}>{tr('details')}</button>{paymentDetail===m.id&&<MailSettlement manifestId={m.id} mode="admin"/>}{m.status==='arrived_entry'&&<div><label>{tr('customsReference')}<input value={refs[m.id]||''} disabled={busy} onChange={e=>setRefs(x=>({...x,[m.id]:e.target.value}))}/></label>
 {['held','cleared'].map(decision=><button key={decision} disabled={busy||!/^[A-Z0-9][A-Z0-9._:-]{2,96}$/.test(refs[m.id]||'')} onClick={()=>run(()=>api.post(BASE+'/admin/manifests/'+m.id+'/customs',{decision,reference:refs[m.id]}))}>{tr('customs_'+decision)}</button>)}</div>}</div>)}
 </>}
 </section>;
}
