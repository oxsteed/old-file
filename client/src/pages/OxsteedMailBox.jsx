import React,{useEffect,useState,useRef} from 'react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import SectionLoadError from '../components/SectionLoadError';

// Scoped to authenticated ParcelWorkspace (remounted on viewer change).
export default function OxsteedMailBox(){
  const {t,i18n}=useTranslation();
  const [data,setData]=useState(null),[station,setStation]=useState(''),[error,setError]=useState(false),[busy,setBusy]=useState(false),[copied,setCopied]=useState(false),[copyFailed,setCopyFailed]=useState(false),[printFailed,setPrintFailed]=useState(false);
  const revision=useRef(0);
  const valid=data=>data&&typeof data.enabled==='boolean'&&Array.isArray(data.stations)&&(!data.box||(typeof data.box.code==='string'&&data.box.station?.id&&Number.isInteger(data.box.revision)));
  const read=async()=>{
    const r=++revision.current;setBusy(true);setError(false);
    try{const res=await api.get('/parcels/mail/box');if(r!==revision.current)return;if(!valid(res.data))throw Error('Invalid mailbox response');setData(res.data);setStation(res.data.box?.station.id||'');}
    catch{if(r===revision.current)setError(true);}
    finally{if(r===revision.current)setBusy(false);}
  };
  useEffect(()=>{read();return()=>{revision.current+=1;};},[]);
  const save=async()=>{
    if(!station||busy)return;
    const r=++revision.current;setBusy(true);setError(false);setCopied(false);setCopyFailed(false);
    try{const res=await api.put('/parcels/mail/box',{stationId:station,revision:data.box?.revision||0});if(r!==revision.current)return;if(!valid(res.data))throw Error('Invalid mailbox response');setData(res.data);setStation(res.data.box?.station.id||'');}
    catch{if(r===revision.current)setError(true);}
    finally{if(r===revision.current)setBusy(false);}
  };
  const box=data?.box;
  return <section id="mail-box" className="verify-card logistics-panel" aria-labelledby="mail-box-heading">
    <h2 id="mail-box-heading" className="logistics-section">{t('oxsteedMail.title')}</h2>
    <p>{t('oxsteedMail.intro')}</p>
    {error&&<SectionLoadError onRetry={read}/>}
    {busy&&<p role="status">{t('common.loading')}</p>}
    {data&&!data.enabled&&<p role="status">{t('oxsteedMail.paused')}</p>}
    {box&&<div className="dpx-mail-address" data-track-private>
      <p><strong>{t('oxsteedMail.address')}: </strong><bdi>{box.code}</bdi></p>
      <p>{box.station.name} {box.station.territory} ({box.station.country_code})</p>
      {!box.available&&<p role="status">{t('oxsteedMail.stationUnavailable')}</p>}
      <button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(box.code);setCopied(true);setCopyFailed(false);}catch{setCopied(false);setCopyFailed(true);}}}>{t('oxsteedMail.copy')}</button>
      <button type="button" onClick={()=>{try{printMailAddress(box.code,t,i18n);setPrintFailed(false);}catch{setPrintFailed(true);}}}>{t('oxsteedMail.print')}</button>
      {printFailed&&<p role="status">{t('oxsteedMail.printFailed')}</p>}
      <p>{t('oxsteedMail.pinWarning')}</p>
      {copied&&<p role="status">{t('oxsteedMail.copied')}</p>}
      {copyFailed&&<p role="status">{t('oxsteedMail.copyFailed')}</p>}
    </div>}
    {data?.enabled&&<div className="verify-form">
      <label>{t('oxsteedMail.pickupStation')}<select aria-label={t('oxsteedMail.pickupStation')} value={station} onChange={e=>setStation(e.target.value)} disabled={busy||error}>
        <option value="">{t('oxsteedParcels.chooseStation')}</option>
        {data.stations.map(s=><option key={s.id} value={s.id}>{s.name} {s.territory} · {t(`oxsteedMail.stationTier_${s.tier}`)}</option>)}
      </select></label>
      {!data.stations.length&&<p role="status">{t('oxsteedMail.noStations')}</p>}
      <p>{t('oxsteedMail.futureOnly')}</p>
      <button type="button" className="logistics-button logistics-button--primary" disabled={busy||error||!data.stations.some(s=>s.id===station)||station===box?.station.id} onClick={save}>{t(box?'oxsteedMail.change':'oxsteedMail.create')}</button>
    </div>}
    <p>{t('oxsteedMail.pilot')}</p>
    <p>{t('oxsteedMail.assisted')}</p>
    <a href="#parcel-mine">{t('oxsteedMail.mailbox')}</a>
  </section>;
}

// A permanent address card only: no current recipient/station/account or
// pickup code, wallet data, tracking details, or workspace DOM is printed.
export function printMailAddress(code,t,i18n){
  if(!/^OXB-[A-F0-9]{32}$/.test(code))throw Error('Invalid public address');
  const frame=document.createElement('iframe');frame.className='dpx-reference-frame';
  frame.title=t('oxsteedMail.title');frame.setAttribute('aria-hidden','true');frame.tabIndex=-1;
  document.body.append(frame);let timeout;
  try{
    const doc=frame.contentDocument;doc.documentElement.lang=i18n.language;doc.documentElement.dir=i18n.dir();doc.title=frame.title;
    const style=doc.createElement('style');style.textContent='body{font:14pt/1.5 system-ui,sans-serif;color:#14233d;margin:0}main{border:1pt solid;padding:8mm;max-width:110mm;break-inside:avoid}strong{display:block;font:bold 16pt monospace;overflow-wrap:anywhere}';doc.head.append(style);
    const card=doc.createElement('main');doc.body.append(card);
    const add=(tag,text)=>{const n=doc.createElement(tag);n.textContent=text;card.append(n);return n;};
    add('h1',t('oxsteedMail.title'));add('p',t('oxsteedMail.address'));add('strong',code).dir='ltr';add('p',t('oxsteedMail.pinWarning'));
    timeout=window.setTimeout(()=>frame.remove(),120000);
    frame.contentWindow.addEventListener('afterprint',()=>{window.clearTimeout(timeout);frame.remove();},{once:true});
    frame.contentWindow.print();
  }catch(err){window.clearTimeout(timeout);frame.remove();throw err;}
}
