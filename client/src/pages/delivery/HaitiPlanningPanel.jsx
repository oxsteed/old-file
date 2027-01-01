import { useEffect, useRef, useState } from 'react';
import {getHaitiDeliveryPlanningStatus,estimateHaitiDelivery} from '../../api/delivery';
import { haitiPlanningText } from './haitiPlanningText';

export default function HaitiPlanningPanel({language,t}){
 const [title,warning,disabled,pickup,dropoff,weight,calculate,fare,expiry,errorMessage]=haitiPlanningText(language);
 const [open,setOpen]=useState(false),[availability,setAvailability]=useState('idle'),[busy,setBusy]=useState(false);
 const [form,setForm]=useState({originAddress:'',destinationAddress:'',weightGrams:''}),[estimate,setEstimate]=useState(null),[error,setError]=useState(false);
 const generation=useRef(0);
 useEffect(()=>{
  if(!open)return undefined;
  const request=new AbortController();setAvailability('loading');
  getHaitiDeliveryPlanningStatus(request.signal).then(data=>{
   if(!request.signal.aborted)setAvailability(data?.success&&data?.planningAvailable===true&&data?.currency==='HTG'&&data?.bookable===false?'available':'unavailable');
  }).catch(()=>{if(!request.signal.aborted)setAvailability('unavailable');});
  return ()=>{request.abort();generation.current++;setBusy(false);setEstimate(null);};
 },[open]);
 const edit=(key,value)=>{generation.current++;setForm(f=>({...f,[key]:value}));setEstimate(null);setError(false);setBusy(false);};
 async function submit(event){
  event.preventDefault();if(busy||availability!=='available')return;
  const token=++generation.current;setBusy(true);setError(false);setEstimate(null);
  try{
   const data=await estimateHaitiDelivery({originAddress:form.originAddress.trim(),destinationAddress:form.destinationAddress.trim(),weightGrams:Number(form.weightGrams)});
   const q=data?.estimate;
   if(!data?.success||q?.currency!=='HTG'||q?.bookable!==false||q?.mode!=='planning_only'||q?.finalAmountMinor!==null||!Number.isSafeInteger(q?.planningFareMinor)||q.planningFareMinor<=0
       ||!Number.isFinite(Date.parse(q?.expiresAt))||Date.parse(q.expiresAt)<=Date.now())throw Error();
   if(generation.current===token)setEstimate(q);
  }catch{if(generation.current===token)setError(true);}
  finally{if(generation.current===token)setBusy(false);}
 }
 useEffect(()=>{
  if(!estimate)return undefined;
  const timer=setTimeout(()=>{setEstimate(null);},Math.max(0,Date.parse(estimate.expiresAt)-Date.now()));
  return ()=>clearTimeout(timer);
 },[estimate]);
 return <details className="delivery-panel" data-track-private open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>{title}</summary>
  <p>{warning}</p>
  {availability==='loading'&&<p role="status">{t('common.loading')}</p>}
  {availability==='unavailable'&&<p role="status">{disabled}</p>}
  {open&&availability==='available'&&<form onSubmit={submit} className="delivery-form">
   <label>{pickup}<input required maxLength={250} minLength={4} value={form.originAddress} onChange={e=>edit('originAddress',e.target.value)} autoComplete="off"/></label>
   <label>{dropoff}<input required maxLength={250} minLength={4} value={form.destinationAddress} onChange={e=>edit('destinationAddress',e.target.value)} autoComplete="off"/></label>
   <label>{weight}<input type="number" min="1" max="25000" step="1" required value={form.weightGrams} onChange={e=>edit('weightGrams',e.target.value)}/></label>
   <button type="submit" disabled={busy} className="delivery-button">{busy?t('common.loading'):calculate}</button>
  </form>}
  {error&&<p role="alert">{errorMessage}</p>}
  {estimate&&<div role="status"><p>{fare}: <strong>{new Intl.NumberFormat(language,{style:'currency',currency:'HTG'}).format(estimate.planningFareMinor/100)}</strong></p><p>{expiry}: <time dateTime={estimate.expiresAt}>{new Date(estimate.expiresAt).toLocaleString(language)}</time></p></div>}
 </details>;
}
