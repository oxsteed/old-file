import React,{useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Link} from 'react-router-dom';
import api from '../../../../api/axios';
import {currentAuthEpoch,assertCurrentAuthEpoch,isCurrentAuthEpoch} from '../../../../api/authSessionEpoch';
import {useAuth} from '../../../../context/AuthContext';
import {collectAdminActionStepup} from '../../../lib/adminActionStepup';
import {mailPricingLabels} from './mailPricingLabels';

const BASE='/pricing/admin/mail-rates';
const shared=['base_minor_usd','per_km_minor_usd','per_kg_minor_usd','urgent_multiplier_bps','handling_fee_minor_usd','insurance_rate_bps','storage_free_days','storage_fee_per_day_minor_usd','storage_hold_days'];
const pilot=['letter_minor_htg','local_base_minor_htg','additional_kg_minor_htg','intercity_from_minor_htg','home_min_minor_htg','home_max_minor_htg','express_min_bps','express_max_bps','holding_free_days','holding_daily_minor_htg','holding_cap_minor_htg','forward_markup_min_bps','forward_markup_max_bps','forward_flat_minor_usd'];
const optional=new Set(['holding_cap_minor_htg','forward_flat_minor_usd','forward_markup_min_bps','forward_markup_max_bps']);
const copy=(obj,keys)=>Object.fromEntries(keys.map(k=>[k,obj[k]==null?'':String(obj[k])]));
const parse=(values,keys)=>Object.fromEntries(keys.map(k=>{const v=values[k];if(optional.has(k)&&v==='')return [k,null];if(!/^\d+$/.test(v||'')||!Number.isSafeInteger(Number(v)))throw Error('invalid');return [k,Number(v)];}));
export default function MailPricingPanel(){
 const {user}=useAuth(),{t,i18n}=useTranslation();
 return user?.id?<MailDesk key={JSON.stringify([user.id,user.role,currentAuthEpoch()])} actor={user.id} labels={mailPricingLabels(i18n.resolvedLanguage||i18n.language)} translate={t}/>:null;
}
function MailDesk({actor,labels:l,translate:t}){
 const [data,setData]=useState(null),[kind,setKind]=useState('shared_usd'),[forwardMode,setForwardMode]=useState('markup'),[draft,setDraft]=useState({}),[busy,setBusy]=useState(false),[error,setError]=useState(false),[confirmed,setConfirmed]=useState(false),[saved,setSaved]=useState(false);
 const epoch=useRef(0),lock=useRef(false),attempt=useRef(null),approvals=useRef(new Map()),alive=useRef(true);
 const keys=kind==='shared_usd'?shared:pilot;
 const flatChosen=forwardMode==='flat';
 const read=async(selected=kind)=>{
  const n=++epoch.current,authEpoch=currentAuthEpoch();setBusy(true);setError(false);setConfirmed(false);
  try{assertCurrentAuthEpoch(authEpoch);const result=await api.get(BASE,{_authEpoch:authEpoch});if(!alive.current||epoch.current!==n||!isCurrentAuthEpoch(authEpoch))return;const value=result.data?.data;if(!value?.current||!value?.pilotDefaults||!Array.isArray(value.records)||!Array.isArray(value.delivery)||!Array.isArray(value.forwarding))throw Error('response');setData(value);setForwardMode('markup');setDraft(copy(selected==='shared_usd'?value.current:value.pilotDefaults,selected==='shared_usd'?shared:pilot));}
  catch{if(alive.current&&epoch.current===n&&isCurrentAuthEpoch(authEpoch)){setError(true);setData(null);}}
  finally{if(alive.current&&epoch.current===n&&isCurrentAuthEpoch(authEpoch))setBusy(false);}
 };
 useEffect(()=>{alive.current=true;read();return()=>{alive.current=false;epoch.current++;lock.current=false;};},[actor]);
 const switchKind=k=>{setKind(k);setForwardMode('markup');setDraft(copy(k==='shared_usd'?data.current:data.pilotDefaults,k==='shared_usd'?shared:pilot));setConfirmed(false);setSaved(false);attempt.current=null;};
 const mutate=async(path,payload)=>{
  if(lock.current||busy||!alive.current)return;
  lock.current=true;const n=++epoch.current,authEpoch=currentAuthEpoch();setBusy(true);setSaved(false);setError(false);
  try{
   assertCurrentAuthEpoch(authEpoch);const step=await collectAdminActionStepup(api,'/pricing/admin/stepup-challenges',t);
   if(!alive.current||epoch.current!==n)return;assertCurrentAuthEpoch(authEpoch);
   await api.post(BASE+path,{...payload,...step},{_authEpoch:authEpoch});
   if(!alive.current||epoch.current!==n||!isCurrentAuthEpoch(authEpoch))return;
   setSaved(true);attempt.current=null;setConfirmed(false);await read();
  }catch(err){if(alive.current&&epoch.current===n&&isCurrentAuthEpoch(authEpoch)){setError(err?.response?.data?.code==='mail_pricing_outstanding_storage'?'outstanding':true);setConfirmed(false);}}
  finally{lock.current=false;if(alive.current&&epoch.current===n&&isCurrentAuthEpoch(authEpoch))setBusy(false);}
 };
 const create=()=>{
  if(!confirmed||!data)return;
  try{const values=parse(draft,keys),baseline=kind==='shared_usd'?data.baseline:null,fingerprint=JSON.stringify([kind,baseline,values]);
   if(attempt.current?.fingerprint!==fingerprint)attempt.current={fingerprint,requestId:crypto.randomUUID()};
   mutate('/drafts',{kind,values,baseline,requestId:attempt.current.requestId});
  }catch{setError(true);}
 };
 const approve=r=>{if(r.createdBy===actor||r.stage!=='draft')return;let requestId=approvals.current.get(r.id);if(!requestId){requestId=crypto.randomUUID();approvals.current.set(r.id,requestId);}mutate('/drafts/'+r.id+'/approve',{requestId});};
 const unit=k=>k.endsWith('_bps')?'bps':k.endsWith('_days')?l.days:k.endsWith('_htg')?'HTG '+l.minor:'USD '+l.minor;
 const fields=(values,fieldKeys)=><dl className="grid grid-cols-2 gap-2">{fieldKeys.map(k=><React.Fragment key={k}><dt>{l.fields[k]}</dt><dd>{values[k]??l.unset} {unit(k)}</dd></React.Fragment>)}</dl>;
 return <section className="rounded-xl border border-border p-4 mb-8" aria-label={l.title}>
  <h2 className="font-semibold text-xl mb-2">{l.title}</h2><p>{l.intro}</p>
  <p className="text-sm mb-2">{l.freeBox}</p>
  <button type="button" className="lx-btn-secondary" disabled={busy} onClick={()=>read()}>{l.refresh}</button>
  {error&&<p role="alert" className="text-fg-red-muted">{error==='outstanding'?l.outstandingStorage:l.error}</p>}{busy&&<p role="status">{l.loading}</p>}{saved&&<p role="status">{l.saved}</p>}
  {data&&<>
   <h3 className="font-semibold mt-4">{l.current}</h3>{fields(data.current,shared)}
   <p>{l.latest}: {data.latestApprovedVersion??l.unset}</p>
   <label className="block mt-4">{l.reviewType}<select className="block w-full border border-border rounded p-2" value={kind} disabled={busy} onChange={e=>switchKind(e.target.value)}><option value="shared_usd">{l.shared}</option><option value="haiti_pilot">{l.pilot}</option></select></label>
   <p className="text-sm mb-3">{kind==='shared_usd'?l.sharedHelp:l.pilotHelp}</p>
   {kind==='haiti_pilot'&&<label className="block mb-2">{l.forwardMode}<select value={flatChosen?'flat':'markup'} disabled={busy} onChange={e=>{const flat=e.target.value==='flat';setForwardMode(e.target.value);setDraft(old=>({...old,forward_markup_min_bps:flat?'':String(data.pilotDefaults.forward_markup_min_bps),forward_markup_max_bps:flat?'':String(data.pilotDefaults.forward_markup_max_bps),forward_flat_minor_usd:flat?'0':''}));setConfirmed(false);}}><option value="markup">{l.forwardMarkup}</option><option value="flat">{l.forwardFlat}</option></select></label>}
   <div className="grid sm:grid-cols-2 gap-3">
    {keys.filter(k=>kind==='shared_usd'||(flatChosen?!['forward_markup_min_bps','forward_markup_max_bps'].includes(k):k!=='forward_flat_minor_usd')).map(k=><label key={k}>{l.fields[k]} ({unit(k)})<input className="block w-full border border-border rounded p-2" inputMode="numeric" value={draft[k]??''} disabled={busy} onChange={e=>{setDraft(old=>({...old,[k]:e.target.value}));setConfirmed(false);}}/></label>)}
   </div>
   <label className="block mt-3"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> {kind==='shared_usd'?l.confirmShared:l.confirmPilot}</label>
   <button type="button" className="lx-btn-secondary mt-2" disabled={busy||!confirmed||error} onClick={create}>{l.create}</button>
   <h3 className="font-semibold mt-6">{l.history}</h3>
   {data.records.map(r=><article key={r.id} className="border border-border rounded p-3 mb-3"><h4>{r.kind==='shared_usd'?l.shared:l.pilot} · {l[r.stage]||r.stage}</h4><p>{r.version??l.unset} · {new Date(r.createdAt).toLocaleString()}</p>{fields(r.values,r.kind==='shared_usd'?shared:pilot)}
     {r.stage==='draft'&&<button type="button" className="lx-btn-secondary" disabled={busy||error||r.createdBy===actor} onClick={()=>approve(r)}>{r.kind==='shared_usd'?l.approve:l.review}</button>}
    </article>)}
   <h3 className="font-semibold mt-6">{l.routes}</h3><p>{l.routesHelp}</p><Link to="/admin/oxsteed-logistics" className="underline">{l.operations}</Link>
   {data.delivery.map(r=><p key={r.id}>{r.mode} · {r.status} · {r.fee_usd_minor} USD {l.minor} · {new Date(r.starts_at).toLocaleString()}</p>)}
   {data.forwarding.map(r=><p key={r.id}>{r.origin_country} · {r.status} · {r.base_minor} USD {l.minor} + {r.per_kg_minor} / kg · {r.insurance_bps} bps</p>)}
  </>}
 </section>;
}
