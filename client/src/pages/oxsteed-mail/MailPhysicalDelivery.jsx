import React,{useState,useEffect,useRef} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../api/axios';
import SectionLoadError from '../../components/SectionLoadError';
const base='/parcels/mail/delivery';
const blank={latitude:'',longitude:'',landmark:''};
const strDate=(value,locale)=>new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short',timeZone:'America/Port-au-Prince'}).format(new Date(value));
const usd=(n,locale)=>new Intl.NumberFormat(locale,{style:'currency',currency:'USD'}).format(n/100);
function PointFields({value,onChange,t}){
 return <fieldset data-track-private><legend>{t('oxsteedMail.destinationDetails')}</legend>
   {['latitude','longitude'].map(key=><label key={key}>{t(`oxsteedMail.${key}`)}<input aria-label={t(`oxsteedMail.${key}`)} type="number" step="any" value={value[key]} onChange={e=>onChange({...value,[key]:e.target.value})}/></label>)}
   <label>{t('oxsteedMail.landmark')}<textarea aria-label={t('oxsteedMail.landmark')} maxLength={500} value={value.landmark} onChange={e=>onChange({...value,landmark:e.target.value})}/></label>
 </fieldset>;
}
export default function MailPhysicalDelivery({enabled}){
 const {t,i18n}=useTranslation();
 const [data,setData]=useState(null),[routes,setRoutes]=useState([]),[routeId,setRouteId]=useState(''),[point,setPoint]=useState(blank),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(false),[notice,setNotice]=useState(false),[noBox,setNoBox]=useState(false);
 const rev=useRef(0),lock=useRef(false);
 const chosen=routes.find(r=>r.id===routeId);
 async function load(){const n=++rev.current;setBusy(true);setError(false);setNoBox(false);
  try{const [p,r]=await Promise.all([api.get(base+'/preference'),api.get(base+'/routes')]);if(n!==rev.current)return;
   if(!Array.isArray(r.data.routes)||!Number.isInteger(p.data.revision))throw Error('Invalid delivery data');
   setData(p.data);setRoutes(r.data.routes);setRouteId(p.data.preference?.routeId||'');setPoint(p.data.preference?.destination||blank);setConsent(false);
  }catch(err){if(n===rev.current){if(err?.response?.status===404)setNoBox(true);else setError(true);}}
  finally{if(n===rev.current)setBusy(false);}
 }
 useEffect(()=>{if(enabled)load();return()=>{rev.current++;};},[enabled]);
 async function save(clear=false){if(lock.current||!data)return;lock.current=true;setBusy(true);setError(false);setNotice(false);
  try{await api.put(base+'/preference',{revision:data.revision,routeId:clear?null:chosen.id,feeUsdMinor:chosen?.feeUsdMinor,consent:clear?false:consent,destination:chosen?.mode==='home'?point:undefined});setNotice(true);await load();}
  catch{setError(true);}finally{lock.current=false;setBusy(false);}
 }
 if(!enabled)return null;
 return <section className="verify-card logistics-panel" aria-labelledby="mail-delivery-pref" data-track-private>
  <h2 id="mail-delivery-pref">{t('oxsteedMail.deliveryPreference')}</h2><p>{t('oxsteedMail.deliveryPreferenceHelp')}</p>
  {busy&&<p role="status">{t('common.loading')}</p>}{error&&<SectionLoadError onRetry={load}/>}
  {noBox&&<><p>{t('oxsteedMail.create')}</p><button type="button" onClick={load}>{t('common.refresh')}</button></>}
  {notice&&<p role="status">{t('oxsteedParcels.success')}</p>}
  {data&&<><label>{t('oxsteedMail.deliveryWindow')}<select aria-label={t('oxsteedMail.deliveryWindow')} value={routeId} onChange={e=>{setRouteId(e.target.value);setConsent(false);setPoint(blank);}} disabled={busy||error}>
   <option value="">{t('oxsteedMail.deliveryStation')}</option>{routes.map(r=><option key={r.id} value={r.id}>{t(`oxsteedMail.delivery_${r.mode}`)} · {strDate(r.startsAt,i18n.language)} · {usd(r.feeUsdMinor,i18n.language)}</option>)}
  </select></label>
  {!routes.length&&<p>{t('oxsteedMail.noDeliveryRoutes')}</p>}
  {chosen&&<><p>{strDate(chosen.startsAt,i18n.language)} – {strDate(chosen.endsAt,i18n.language)} (HT)</p><p>{t('oxsteedMail.routeFee')}: {usd(chosen.feeUsdMinor,i18n.language)} · {t('oxsteedMail.routeWeight')}: {chosen.maxWeightGrams/1000} kg</p>
   {chosen.mode==='home'?<PointFields value={point} onChange={v=>{setPoint(v);setConsent(false);}} t={t}/>:<p>{chosen.communityPoint?.landmark}</p>}
   <label><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)} disabled={busy||error}/>{t('oxsteedMail.deliveryConsent')}</label>
   <button type="button" disabled={busy||error||!consent} onClick={()=>save()}>{t('oxsteedMail.saveDelivery')}</button></>}
   {data.preference&&<button type="button" disabled={busy||error} onClick={()=>save(true)}>{t('oxsteedMail.clearDelivery')}</button>}
  </>}
 </section>;
}
export function MailDeliveryAdmin(){
 const {t,i18n}=useTranslation();const [routes,setRoutes]=useState([]),[stations,setStations]=useState([]),[caps,setCaps]=useState(null),[form,setForm]=useState({stationId:'',mode:'home',startsAt:'',endsAt:'',bookingClosesAt:'',feeUsdMinor:'',maxWeightGrams:'',capacity:'',radiusMeters:''}),[point,setPoint]=useState(blank),[busy,setBusy]=useState(false),[error,setError]=useState(false),[confirmation,setConfirmation]=useState(null);
 const lock=useRef(false);
 const load=async()=>{setBusy(true);setError(false);try{const [r,s,c]=await Promise.all([api.get(base+'/admin/routes'),api.get('/parcels/stations',{params:{country:'HT'}}),api.get('/parcels/mail/capabilities/admin')]);if(!Array.isArray(r.data.routes)||!Array.isArray(s.data.stations)||!Array.isArray(c.data.capabilities))throw Error('Invalid routes');setRoutes(r.data.routes);setStations(s.data.stations);setCaps(c.data.capabilities);}catch{setError(true);}finally{setBusy(false);}};
 useEffect(()=>{load();},[]);
 const enabled=key=>caps?.some(c=>c.key===key&&c.enabled===true);
 const update=key=>e=>setForm(f=>({...f,[key]:e.target.value}));
 async function mutate(){if(lock.current||!confirmation)return;lock.current=true;setBusy(true);setError(false);
  try{if(confirmation.id)await api.post(base+'/admin/routes/'+confirmation.id+'/close',{});else {const d=confirmation.draft;await api.post(base+'/admin/routes',{...d,startsAt:new Date(d.startsAt).toISOString(),endsAt:new Date(d.endsAt).toISOString(),bookingClosesAt:new Date(d.bookingClosesAt).toISOString(),feeUsdMinor:Number(d.feeUsdMinor),maxWeightGrams:Number(d.maxWeightGrams),capacity:Number(d.capacity),radiusMeters:Number(d.radiusMeters),communityPoint:d.mode==='community'?confirmation.point:undefined});}setConfirmation(null);await load();}
  catch{setConfirmation(null);setError(true);}finally{lock.current=false;setBusy(false);}
 }
 return <section className="verify-card" data-track-private><h2>{t('oxsteedMail.deliveryAdmin')}</h2><p>{t('oxsteedMail.deliveryAdminHelp')}</p>
 {error&&<SectionLoadError onRetry={load}/>}
 {busy&&<p role="status">{t('common.loading')}</p>}
 {caps&&<form className="verify-form" onSubmit={e=>{e.preventDefault();setConfirmation({draft:{...form},point:{...point}});}}><fieldset disabled={busy||Boolean(confirmation)}>
  <label>{t('oxsteedMail.pickupStation')}<select required value={form.stationId} onChange={update('stationId')}><option value="">{t('oxsteedParcels.chooseStation')}</option>{stations.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
  <label>{t('oxsteedMail.deliveryMode')}<select value={form.mode} onChange={update('mode')}><option value="home" disabled={!enabled('home')}>{t('oxsteedMail.delivery_home')}</option><option value="community" disabled={!enabled('community')}>{t('oxsteedMail.delivery_community')}</option></select></label>
  {['bookingClosesAt','startsAt','endsAt'].map(k=><label key={k}>{t(`oxsteedMail.${k}`)}<input type="datetime-local" required value={form[k]} onChange={update(k)}/></label>)}
  {['feeUsdMinor','maxWeightGrams','capacity','radiusMeters'].map(k=><label key={k}>{t(`oxsteedMail.${k}`)}<input type="number" required min="1" step="1" value={form[k]} onChange={update(k)}/></label>)}
  {form.mode==='community'&&<PointFields value={point} onChange={setPoint} t={t}/>}
  <button type="submit" disabled={busy||error||!enabled(form.mode)}>{t('oxsteedMail.createDeliveryRoute')}</button>
 </fieldset></form>}
 <ul className="verify-list">{routes.map(r=><li key={r.id}>{t(`oxsteedMail.delivery_${r.mode}`)} · {strDate(r.startsAt,i18n.language)} – {strDate(r.endsAt,i18n.language)} (HT) · {usd(r.feeUsdMinor,i18n.language)} · {r.capacity}
  {r.status==='open'&&<button type="button" disabled={busy||error} onClick={()=>setConfirmation({id:r.id})}>{t('oxsteedMail.closeDeliveryRoute')}</button>}</li>)}</ul>
 {confirmation&&<div role="alert"><p>{t('oxsteedMail.confirmDeliveryRoute')}</p>{confirmation.draft&&<p>{t(`oxsteedMail.delivery_${confirmation.draft.mode}`)} · {strDate(new Date(confirmation.draft.startsAt),i18n.language)} – {strDate(new Date(confirmation.draft.endsAt),i18n.language)} (HT) · {usd(Number(confirmation.draft.feeUsdMinor),i18n.language)} · {confirmation.draft.capacity}</p>}<button type="button" disabled={busy} onClick={mutate}>{t('common.confirm')}</button><button type="button" onClick={()=>setConfirmation(null)}>{t('common.cancel')}</button></div>}
 </section>;
}
