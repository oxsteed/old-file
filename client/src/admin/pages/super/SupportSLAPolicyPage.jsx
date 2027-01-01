import {useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import {useAuth} from '../../../hooks/useAuth';
import api from '../../../lib/adminApi';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../../../api/authSessionEpoch';
import {adminRoute} from '../../adminRouteManifest';
import BusinessSlaPolicyPanel from './BusinessSlaPolicyPanel';
import {supportSlaPolicyText} from './supportSlaPolicyText';

const base='/support/platform-sla-policy';
const fields=['claimMinutes','firstResponseMinutes','resolutionHours'];
const aliases={jobs_bookings:'jobs',account_verification:'account_verify',logistics_stations:'logistics_station',other:'general'};
const input='w-full rounded-lg border border-line-gray-600 bg-surf-gray-700 px-3 py-2 text-fg-white';
function Workspace(){
 const {t,i18n}=useTranslation(),w=supportSlaPolicyText(i18n.resolvedLanguage||i18n.language);
 const epoch=useRef(currentAuthEpoch()).current,alive=useRef(true),request=useRef(0),lock=useRef(false);
 const [data,setData]=useState(null),[area,setArea]=useState(''),[priority,setPriority]=useState(''),[values,setValues]=useState({}),[confirmed,setConfirmed]=useState(false);
 const [password,setPassword]=useState(''),[totp,setTotp]=useState(''),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(false),[message,setMessage]=useState(false);
 const current=()=>alive.current&&isCurrentAuthEpoch(epoch);
 function select(row){if(!row)return;setArea(row.area);setPriority(row.priority);setValues(Object.fromEntries(fields.map(k=>[k,String(row.override?.[k]??row.effective[k])])));
  setConfirmed(false);setPassword('');setTotp('');}
 async function load(a=area,p=priority){const mine=++request.current;setReady(false);setError(false);setData(null);
  try{const {data:x}=await api.get(base,{_authEpoch:epoch});if(!current()||mine!==request.current)return;
   if(!Array.isArray(x?.policies)||!x.policies.length||x.clock!=='elapsed'||fields.some(k=>!Array.isArray(x.bounds?.[k]))||x.policies.some(r=>fields.some(k=>!Number.isSafeInteger(r.effective?.[k])||!Number.isSafeInteger(r.baseline?.[k]))))throw Error('Invalid policy response');
   setData(x);select(x.policies.find(r=>r.area===a&&r.priority===p)||x.policies[0]);setReady(true);
  }catch{if(current()&&mine===request.current)setError(true);}
 }
 useEffect(()=>{alive.current=true;load();return()=>{alive.current=false;request.current++;};},[]);
 const row=data?.policies.find(r=>r.area===area&&r.priority===priority);
 const areaLabel=id=>t('support.hub.areas.'+(aliases[id]||id));
 const priorityLabel=id=>t('support.hub.priorityLevels.'+id);
 const numeric=Object.fromEntries(fields.map(k=>[k,/^\d+$/.test(values[k]||'')?Number(values[k]):NaN]));
 const valid=Boolean(row&&fields.every(k=>Number.isSafeInteger(numeric[k])&&numeric[k]>=data.bounds[k][0]&&numeric[k]<=data.bounds[k][1])&&numeric.firstResponseMinutes<=row.baseline.firstResponseMinutes&&numeric.claimMinutes<=numeric.firstResponseMinutes&&numeric.firstResponseMinutes<=numeric.resolutionHours*60&&(area!=='safety'||(numeric.claimMinutes<=120&&(priority!=='urgent'||numeric.firstResponseMinutes<=60)&&(priority!=='high'||numeric.firstResponseMinutes<=120))));
 async function save(reset){
  if(!ready||!row||!confirmed||!current()||lock.current||!/^\d{6,8}$/.test(totp)||(!reset&&!valid)||(reset&&!row.version))return;
  lock.current=true;setBusy(true);setError(false);setMessage(false);
  const body={confirm:true,expectedVersion:row.version,...(reset?{reset:true,expectedBaseline:row.baseline}:numeric),currentPassword:password,totpCode:totp};
  setTotp('');setPassword('');setConfirmed(false);
  try{const response=await api.put(base+'/'+row.area+'/'+row.priority,body,{_authEpoch:epoch});if(!current())return;
   if(response.data?.saved?.area!==row.area||response.data?.saved?.priority!==row.priority)throw Error('Unconfirmed save');
   setMessage(true);await load(row.area,row.priority);
  }catch{if(current()){setError(true);setReady(false);}}
  finally{lock.current=false;if(current())setBusy(false);}
 }
 return <main className="p-4 sm:p-6 max-w-5xl mx-auto space-y-5" data-track-private>
   <Link className="underline text-fg-orange-muted" to={adminRoute('supportSettings').path}>{w[22]}</Link>
   <h1 className="text-2xl font-bold text-fg-white">{w[0]}</h1><p className="text-fg-gray-muted">{w[1]}</p>
   <section className="rounded-xl border border-line-gray-700 p-4 bg-surf-gray-800 space-y-2"><p>{w[20]}</p><p>{w[21]}</p></section>
   {error&&<p role="alert">{w[17]}</p>}{message&&<p role="status">{w[16]}</p>}
   <button type="button" disabled={busy} className="px-4 py-2 rounded border" onClick={()=>load()}>{w[18]}</button>
   {!data&&!error&&<p role="status">{w[19]}</p>}{!data&&error&&<p>{w[23]}</p>}
   {row&&<fieldset disabled={!ready||busy} className="space-y-4">
     <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
       <label>{w[2]}<select className={input} value={area} onChange={e=>select(data.policies.find(r=>r.area===e.target.value&&r.priority===priority))}>{[...new Set(data.policies.map(r=>r.area))].map(a=><option key={a} value={a}>{areaLabel(a)}</option>)}</select></label>
       <label>{w[3]}<select className={input} value={priority} onChange={e=>select(data.policies.find(r=>r.area===area&&r.priority===e.target.value))}>{data.policies.filter(r=>r.area===area).map(r=><option key={r.priority} value={r.priority}>{priorityLabel(r.priority)}</option>)}</select></label>
     </div>
     <div className="rounded-xl border p-4"><h2 className="text-lg font-semibold">{w[7]} • {row.source==='override'?w[9]:w[8]}</h2>
       <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3">{fields.map((k,i)=><div key={k}><dt>{w[4+i]}</dt><dd className="text-lg font-semibold">{row.effective[k]}</dd></div>)}</dl></div>
     {row.version&&<div className="rounded-xl border p-4"><h2 className="text-lg font-semibold">{w[8]} · {w[12]}</h2><dl className="grid grid-cols-1 sm:grid-cols-3 gap-3">{fields.map((k,i)=><div key={k}><dt>{w[4+i]}</dt><dd>{row.baseline[k]}</dd></div>)}</dl></div>}
     <h2 className="font-semibold">{w[10]}</h2>
     <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">{fields.map((k,i)=><label key={k}>{w[4+i]}<input className={input} type="number" aria-label={w[4+i]} aria-describedby={k==='firstResponseMinutes'?'sla-first-response-baseline':undefined} min={data.bounds[k][0]} max={k==='firstResponseMinutes'?Math.min(data.bounds[k][1],row.baseline.firstResponseMinutes):data.bounds[k][1]} step={1} value={values[k]} onChange={e=>{setValues(v=>({...v,[k]:e.target.value}));setConfirmed(false);}}/>{k==='firstResponseMinutes'&&<small id="sla-first-response-baseline" className="block text-fg-gray-muted">{w[8]}: ≤ {row.baseline.firstResponseMinutes}</small>}</label>)}</div>
     <label className="flex gap-2 items-start"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{w[13]}</label>
     <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
       <label>{w[14]}<input className={input} type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} data-track-private/></label>
       <label>{w[15]}<input className={input} type="password" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={totp} onChange={e=>setTotp(e.target.value)} data-track-private/></label>
     </div>
     <div className="flex flex-wrap gap-3"><button type="button" className="rounded bg-solid-orange hover:bg-solid-orange-hover px-4 py-2 text-on-solid disabled:opacity-85" disabled={!confirmed||!valid||busy||!/^\d{6,8}$/.test(totp)} onClick={()=>save(false)}>{w[11]}</button>
     <button type="button" className="rounded border px-4 py-2 disabled:opacity-85" disabled={!confirmed||!row.version||busy||!/^\d{6,8}$/.test(totp)} onClick={()=>save(true)}>{w[12]}</button></div>
   </fieldset>}
   <BusinessSlaPolicyPanel/>
 </main>;
}
export default function SupportSLAPolicyPage(){const {user,loading,verificationUnavailable}=useAuth();if(loading||verificationUnavailable||!user?.id||user.role!=='super_admin')return null;return <Workspace key={JSON.stringify([user.id,user.role,currentAuthEpoch()])}/>;}
