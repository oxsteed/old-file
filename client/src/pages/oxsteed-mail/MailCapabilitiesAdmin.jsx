import React,{useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../api/axios';
import SectionLoadError from '../../components/SectionLoadError';
const base='/parcels/mail/capabilities/admin';
export default function MailCapabilitiesAdmin(){
 const {t}=useTranslation(),tr=key=>t('oxsteedMailCapabilities.'+key);
 const [rows,setRows]=useState(null),[master,setMaster]=useState(false),[drafts,setDrafts]=useState({}),[err,setErr]=useState(false),[busy,setBusy]=useState(null),[notice,setNotice]=useState(false);
 const request=useRef(0),locked=useRef(false);
 async function load(){const n=++request.current;setErr(false);try{
   const r=await api.get(base);if(n!==request.current)return;
   if(!Array.isArray(r.data?.capabilities)||typeof r.data?.mailEnabled!=='boolean')throw Error('Invalid capabilities');
   setRows(r.data.capabilities);setMaster(r.data.mailEnabled);setDrafts({});
 }catch{if(n===request.current)setErr(true);}}
 useEffect(()=>{load();return()=>{request.current++;};},[]);
 const alter=(key,patch)=>setDrafts(d=>({...d,[key]:{...(d[key]||{}),...patch}}));
 async function save(row,enabled){
   if(locked.current)return;locked.current=true;setBusy(row.key);setNotice(false);setErr(false);
   const n=++request.current,d=drafts[row.key]||{};
   try{
    const r=await api.put(base+'/'+encodeURIComponent(row.key),{enabled,revision:row.revision,readinessRef:(d.reference||'').trim().toUpperCase(),confirmedRequirements:enabled?Object.keys(d.checks||{}).filter(k=>d.checks[k]):[]});
    if(n!==request.current)return;if(!Array.isArray(r.data?.capabilities))throw Error('Invalid capabilities');
    setRows(r.data.capabilities);setMaster(r.data.mailEnabled);setDrafts({});setNotice(true);
   }catch{if(n===request.current)setErr(true);}
   finally{locked.current=false;if(n===request.current)setBusy(null);}
 }
 return <section className="verify-card logistics-panel" aria-labelledby="mail-cap-admin" data-track-private>
  <h2 id="mail-cap-admin">{tr('adminTitle')}</h2><p>{tr('adminScope')}</p>
  {!master&&rows&&<p role="status">{tr('masterPaused')}</p>}
  {notice&&<p role="status">{tr('saved')}</p>}
  {err&&<SectionLoadError onRetry={load}/>}
  {!rows&&!err&&<p role="status">{t('common.loading')}</p>}
  <div className="mail-activation-grid">
  {rows?.map(row=>{const d=drafts[row.key]||{},checks=d.checks||{},validRef=/^[A-Z0-9][A-Z0-9._:-]{2,96}$/.test((d.reference||'').trim().toUpperCase()),validChecks=(row.requirements||[]).length>0&&(row.requirements||[]).every(k=>checks[k]===true);
  return <article className="verify-card" key={row.key}><h3>{tr('name.'+row.key)}</h3><p>{row.enabled?tr('active'):row.configured?tr('configuredPaused'):tr('pending')}</p>
    {row.readinessRef&&<p>{tr('lastReference')}: <bdi>{row.readinessRef}</bdi></p>}
    <label>{tr('reference')}<input value={d.reference||''} maxLength={97} onChange={e=>alter(row.key,{reference:e.target.value})} disabled={busy!==null} autoComplete="off"/></label>
    {!row.configured&&<fieldset><legend>{tr('requirements')}</legend>{(row.requirements||[]).map(k=><label key={k}><input type="checkbox" checked={checks[k]===true} disabled={busy!==null} onChange={e=>alter(row.key,{checks:{...checks,[k]:e.target.checked}})}/>{tr('requirement.'+k)}</label>)}</fieldset>}
    <label><input type="checkbox" checked={d.confirm===true} disabled={busy!==null} onChange={e=>alter(row.key,{confirm:e.target.checked})}/>{row.configured?tr('confirmPause'):tr('confirmActivate')}</label>
    <button type="button" className="logistics-button" disabled={busy!==null||err||!validRef||!d.confirm||(!row.configured&&!validChecks)} onClick={()=>save(row,!row.configured)}>{row.configured?tr('pause'):tr('activate')}</button>
  </article>;})}
  </div>
 </section>;
}
