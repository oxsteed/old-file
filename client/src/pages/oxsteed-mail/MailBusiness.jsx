import React,{useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../api/axios';
import {useAuth} from '../../context/AuthContext';
import SectionLoadError from '../../components/SectionLoadError';
import './MailBusiness.css';
const base='/parcels/mail/business';
const empty=()=>({mailBoxCode:'',originStationId:'',weightGrams:'',declaredValueMinor:'0',currency:'USD',contentsCategory:'general',urgency:'standard'});
const asDraft=d=>({...d,weightGrams:Number(d.weightGrams),declaredValueMinor:Number(d.declaredValueMinor)});
const today=()=>new Date().toISOString().slice(0,10);
const money=(n,c)=>new Intl.NumberFormat(undefined,{style:'currency',currency:c}).format(n/100);
export default function MailBusiness(){
 const {user}=useAuth();return <Business key={user?.id||'none'}/>;
}
function Business(){
 const {t}=useTranslation();const tr=(k,o)=>t('mailBusiness.'+k,o);
 const [businesses,setBusinesses]=useState(null),[selected,setSelected]=useState(''),[error,setError]=useState(false);
 async function load(){try{const {data}=await api.get(base);setBusinesses(data.businesses);setError(false);}catch{setError(true);}}
 useEffect(()=>{load();},[]);
 return <section className="parcel-panel mail-business-panel" aria-label={tr('title')}>
 <h2>{tr('title')}</h2><p>{tr('intro')}</p>
 {error&&<SectionLoadError onRetry={load}/>}
 {businesses===null&&!error&&<p>{t('common.loading')}</p>}
 {businesses?.length===0&&<p>{tr('noBusinesses')}</p>}
 {businesses?.length>0&&<label>{tr('business')}<select aria-label={tr('business')} value={selected} onChange={e=>setSelected(e.target.value)}><option value="">{tr('chooseBusiness')}</option>{businesses.map(b=><option key={b.id} value={b.id}>{b.business_name}</option>)}</select></label>}
 {selected&&<Workspace key={selected} id={selected}/>}
 </section>;
}
function Workspace({id}){
 const {t}=useTranslation(),tr=(k,o)=>t('mailBusiness.'+k,o);
 const [box,setBox]=useState(null),[batches,setBatches]=useState([]),[stations,setStations]=useState([]),[error,setError]=useState(false);
 const [station,setStation]=useState(''),[recipient,setRecipient]=useState(''),[mode,setMode]=useState('bulk'),[drafts,setDrafts]=useState([empty()]),[start,setStart]=useState(today),[interval,setInterval]=useState('7'),[count,setCount]=useState('4'),[planConfirmed,setPlanConfirmed]=useState(false);
 const [selectedItems,setSelectedItems]=useState({}),[attested,setAttested]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[results,setResults]=useState([]);
 const request=useRef(null),mounted=useRef(true),running=useRef(false);
 const url=base+'/'+id;
 async function load(){
 try{
 const {data}=await api.get(url+'/box');
 const manager=['owner','manager'].includes(data.role);
 const [batchData,stationData]=await Promise.all([manager?api.get(url+'/batches'):null,manager?api.get('/parcels/mail/box'):null]);
 if(!mounted.current)return;
 setBox(data);setStation(data.box?.stationId||'');setRecipient(data.box?.recipientUserId||'');
 setBatches(batchData?.data?.batches||[]);setStations(stationData?.data?.stations||[]);setError(false);
 }catch{if(mounted.current)setError(true);}
 }
 useEffect(()=>{mounted.current=true;load();return()=>{mounted.current=false;};},[id]);
 async function run(fn){if(running.current)return;running.current=true;setBusy(true);setNotice('');try{await fn();if(mounted.current)await load();}catch(e){if(mounted.current)setNotice(tr('failed'));}finally{running.current=false;if(mounted.current)setBusy(false);}}
 function change(f){request.current=null;setPlanConfirmed(false);f();}
 const edit=(i,k,v)=>change(()=>setDrafts(prev=>prev.map((d,j)=>j===i?{...d,[k]:v}:d)));
 function newBatch(){return run(async()=>{
 const recurring=mode==='recurring';
 const payload=recurring?{kind:'recurring',confirmed:planConfirmed,plan:{draft:asDraft(drafts[0]),start,intervalDays:Number(interval),count:Number(count)}}:{kind:'bulk',items:drafts.map(asDraft)};
 if(!request.current)request.current=crypto.randomUUID();
 await api.post(url+'/batches',{...payload,requestId:request.current});request.current=null;
 if(mounted.current){setDrafts([empty()]);setPlanConfirmed(false);setNotice(tr('draftsCreated'));}
 });}
 function submit(){return run(async()=>{
 const approvals=batches.flatMap(b=>b.items).filter(i=>selectedItems[i.id]===i.quote?.mailBox?.quoteHash&&i.quote&&!i.completed_at&&(!i.scheduled_on||i.scheduled_on<=today())).map(i=>({itemId:i.id,confirmed:true,prohibitedAttested:attested,totalMinor:i.quote.totalMinor,currency:i.quote.currency,quoteHash:i.quote.mailBox.quoteHash}));
 if(!approvals.length||!attested)return;
 const {data}=await api.post(url+'/submit',{approvals});
 if(mounted.current){setResults(data.results);setSelectedItems({});setAttested(false);setNotice(tr('submissionResults'));}
 });}
 const owner=box?.role==='owner',manager=owner||box?.role==='manager';
 const eligible=batches.flatMap(b=>b.items).filter(i=>selectedItems[i.id]===i.quote?.mailBox?.quoteHash&&i.quote&&!i.completed_at&&(!i.scheduled_on||i.scheduled_on<=today()));
 const totals=eligible.reduce((acc,i)=>({...acc,[i.quote.currency]:(acc[i.quote.currency]||0)+i.quote.totalMinor}),{});
 return <>
 {error&&<SectionLoadError onRetry={load}/>}
 {notice&&<p role="status">{notice}</p>}
 {!box&&!error&&<p>{t('common.loading')}</p>}
 {box&&<>
 <h3>{tr('address')}</h3>
 {box.box?<><p><strong>{box.box.code}</strong> · {box.box.accepted?tr('accepted'):tr('pendingRecipient')}</p>
 {box.box.canAccept&&<button disabled={busy} onClick={()=>run(async()=>{await api.post(url+'/box/accept',{revision:box.box.revision});setNotice(tr('accepted'));})}>{tr('acceptRecipient')}</button>}</>:<p>{tr('noAddress')}</p>}
 {owner&&<form onSubmit={e=>{e.preventDefault();run(async()=>{await api.put(url+'/box',{stationId:station,recipientUserId:recipient,revision:box.box?.revision||0});setNotice(tr('saved'));});}}>
 <label>{tr('station')}<select aria-label={tr('station')} required disabled={busy} value={station} onChange={e=>setStation(e.target.value)}><option value="">{tr('chooseStation')}</option>{box.stations.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
 <label>{tr('recipient')}<select aria-label={tr('recipient')} required disabled={busy} value={recipient} onChange={e=>setRecipient(e.target.value)}><option value="">{tr('chooseRecipient')}</option>{box.recipients.map(r=><option value={r.id} key={r.id}>{r.name||r.id}{r.isOwner?' ('+tr('you')+')':''}</option>)}</select></label>
 <p>{tr('recipientNote')}</p><button disabled={busy}>{tr('saveAddress')}</button></form>}
 {manager&&<>
 <h3>{tr('incoming')}</h3>{box.inbound?.length?<ul>{box.inbound.map(i=><li key={i.id}>{i.tracking_code} · {t('oxsteedParcels.status_'+i.status,{defaultValue:i.status})}</li>)}</ul>:<p>{tr('noIncoming')}</p>}
 <h3>{tr('shippingDrafts')}</h3><p>{tr('draftNote')}</p>
 {owner&&<label>{tr('shippingMode')}<select disabled={busy} value={mode} onChange={e=>change(()=>{setMode(e.target.value);setDrafts([empty()]);})}><option value="bulk">{tr('bulk')}</option><option value="recurring">{tr('recurring')}</option></select></label>}
 <form onSubmit={e=>{e.preventDefault();newBatch();}}>
 {drafts.map((d,i)=><fieldset key={i} disabled={busy}>
 <legend>{tr('parcelNumber',{number:i+1})}</legend>
 <label>{tr('destination')}<input required value={d.mailBoxCode} onChange={e=>edit(i,'mailBoxCode',e.target.value)} placeholder="OXB-…"/></label>
 <label>{tr('origin')}<select aria-label={tr('origin')} required value={d.originStationId} onChange={e=>edit(i,'originStationId',e.target.value)}><option value="">{tr('chooseStation')}</option>{stations.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}</select></label>
 <label>{tr('weight')}<input type="number" min="1" max="500000" step="1" required value={d.weightGrams} onChange={e=>edit(i,'weightGrams',e.target.value)}/></label>
 <label>{tr('currency')}<select value={d.currency} onChange={e=>edit(i,'currency',e.target.value)}><option>USD</option><option>HTG</option></select></label>
 <label>{tr('declared')}<input type="number" min="0" max="1000000000" step="1" required value={d.declaredValueMinor} onChange={e=>edit(i,'declaredValueMinor',e.target.value)}/></label>
 <label>{tr('category')}<select value={d.contentsCategory} onChange={e=>edit(i,'contentsCategory',e.target.value)}>{['general','clothing','electronics','food_nonperishable','merchant_stock','other'].map(c=><option key={c} value={c}>{t('oxsteedParcels.category_'+c)}</option>)}</select></label>
 <label>{tr('urgency')}<select value={d.urgency} onChange={e=>edit(i,'urgency',e.target.value)}><option value="standard">{t('oxsteedParcels.urgencyStandard')}</option><option value="urgent">{t('oxsteedParcels.urgencyUrgent')}</option></select></label>
 {drafts.length>1&&<button type="button" onClick={()=>change(()=>setDrafts(prev=>prev.filter((_,j)=>i!==j)))}>{tr('remove')}</button>}
 </fieldset>)}
 {mode==='bulk'&&drafts.length<50&&<button type="button" disabled={busy} onClick={()=>change(()=>setDrafts(prev=>[...prev,empty()]))}>{tr('addParcel')}</button>}
 {mode==='recurring'&&<fieldset disabled={busy}>
 <legend>{tr('plan')}</legend><label>{tr('startDate')}<input required type="date" min={today()} value={start} onChange={e=>change(()=>setStart(e.target.value))}/></label>
 <label>{tr('interval')}<input required type="number" min="1" max="90" value={interval} onChange={e=>change(()=>setInterval(e.target.value))}/></label>
 <label>{tr('occurrences')}<input required type="number" min="2" max="12" value={count} onChange={e=>change(()=>setCount(e.target.value))}/></label>
 <label><input required type="checkbox" checked={planConfirmed} onChange={e=>setPlanConfirmed(e.target.checked)}/>{tr('confirmPlan')}</label></fieldset>}
 <button disabled={busy}>{tr('saveDrafts')}</button></form>
 <h3>{tr('savedBatches')}</h3>
 {batches.length===0&&<p>{tr('noBatches')}</p>}
 {batches.map(b=><section key={b.id}><h4>{tr(b.kind)} · {new Date(b.created_at).toLocaleDateString()}</h4>
 {b.items.map(i=><fieldset key={i.id} disabled={busy}>
 <legend>{tr('parcelNumber',{number:i.ordinal})}{i.scheduled_on?' · '+i.scheduled_on:''}</legend><p>{i.draft.mailBoxCode} · {i.draft.weightGrams} g</p>
 {i.completed_at?<p>{tr('submitted')} · {i.tracking_code}</p>:<>
 {i.quote&&<p>{money(i.quote.totalMinor,i.quote.currency)} · {i.quote.mailBox.station.name}</p>}
 {i.last_error&&<p role="status">{tr('retryNote')} ({i.last_error})</p>}
 {!i.approval&&<button type="button" onClick={()=>run(async()=>{setSelectedItems(old=>({...old,[i.id]:false}));setAttested(false);await api.post(url+'/items/'+i.id+'/quote');})}>{tr('quote')}</button>}
 {owner&&i.quote&&(!i.scheduled_on||i.scheduled_on<=today())&&<label><input type="checkbox" checked={selectedItems[i.id]===i.quote.mailBox.quoteHash} onChange={e=>{setSelectedItems(old=>({...old,[i.id]:e.target.checked?i.quote.mailBox.quoteHash:null}));setAttested(false);}}/>{tr('approveItem')}</label>}
 {i.scheduled_on&&i.scheduled_on>today()&&<p>{tr('notDue')}</p>}
 </>}
 </fieldset>)}</section>)}
 {owner&&eligible.length>0&&<div><h4>{tr('confirmCharges')}</h4>
 {Object.entries(totals).map(([c,n])=><p key={c}>{money(n,c)}</p>)}
 <p>{tr('chargeNote')}</p><label><input type="checkbox" disabled={busy} checked={attested} onChange={e=>setAttested(e.target.checked)}/>{tr('attest')}</label>
 <button disabled={busy||!attested} onClick={submit}>{tr('submitSelected',{number:eligible.length})}</button></div>}
 {results.length>0&&<ul aria-live="polite">{results.map(r=><li key={r.id}>{tr(r.status)}{r.code?' ('+r.code+')':''}</li>)}</ul>}
 </>}
 </>}
 </>;
}
