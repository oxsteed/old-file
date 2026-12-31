import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { FileText, Download, ShieldCheck, Upload, Trash2 } from 'lucide-react';

const ROOT='/parcels/mail/digital';
const MAX=10*1024*1024;
const ext={'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png'};
const endpoint=mode=>mode==='admin'?'/admin/review':mode==='station'?'/station':'/mine';
const css={
  card:'rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3',
  button:'inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm font-semibold min-h-11 disabled:opacity-50',
  primary:'inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--color-action)] text-[var(--color-on-action)] px-3 py-2 text-sm font-semibold min-h-11 disabled:opacity-50',
};
export default function MailDigital({mode='recipient'}){
  const {t,i18n}=useTranslation('common');
  const tr=(key,options)=>t(`mailDigital.${key}`,options);
  const [data,setData]=useState(null),[error,setError]=useState(false),[pending,setPending]=useState(false);
  const [quote,setQuote]=useState(null),[accepted,setAccepted]=useState(false),[file,setFile]=useState(null);
  const [uploadId,setUploadId]=useState(null),[revokeId,setRevokeId]=useState(null),[audit,setAudit]=useState(null),[notice,setNotice]=useState('');
  const version=useRef(0),inFlight=useRef(false),mounted=useRef(true);
  const date=value=>value?new Date(value).toLocaleString(i18n.language):'—';
  const load=async(epoch=version.current)=>{
    try{
      const result=await api.get(ROOT+endpoint(mode));
      if(mounted.current&&epoch===version.current){setData(result.data);setError(false);}
    }catch{if(mounted.current&&epoch===version.current)setError(true);}
  };
  useEffect(()=>{
    mounted.current=true;const epoch=++version.current;
    setData(null);setNotice('');setError(false);setQuote(null);setAccepted(false);setFile(null);setUploadId(null);setRevokeId(null);setAudit(null);
    inFlight.current=false;setPending(false);void load(epoch);
    return()=>{mounted.current=false;version.current++;};
    // New scope is completely reloaded; no stale response may change it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[mode]);
  async function act(fn){
    if(inFlight.current)return;
    const epoch=version.current;inFlight.current=true;setPending(true);setNotice('');setError(false);
    const current=()=>mounted.current&&epoch===version.current;
    try{await fn(current);if(current())await load(epoch);}
    catch{if(current())setError(true);}
    finally{if(current()){inFlight.current=false;setPending(false);}}
  }
  const requestQuote=shipment=>act(async current=>{
    const {data:result}=await api.get(`${ROOT}/shipments/${shipment.shipmentId}/quote`);
    if(current()){setQuote(result);setAccepted(false);}
  });
  const confirmConsent=()=>act(async current=>{
    if(!quote||!accepted)return;
    await api.post(`${ROOT}/shipments/${quote.shipmentId}/consent`,{accepted:true,revision:quote.revision,amountMinor:quote.amountMinor,currency:quote.currency,consentVersion:quote.consentVersion});
    if(current()){setQuote(null);setAccepted(false);setNotice(tr('consentSaved'));}
  });
  const submitScan=()=>act(async current=>{
    if(!file||!uploadId||file.size>MAX)return;
    const form=new FormData();form.append('scan',file);
    await api.post(`${ROOT}/scans/${uploadId}/upload`,form);
    if(current()){setUploadId(null);setFile(null);setNotice(tr('scanSaved'));}
  });
  const download=scan=>act(async current=>{
    const {data:ticket}=await api.post(`${ROOT}/scans/${scan.id}/ticket`);
    if(!current())return;
    const {data:blob}=await api.post(`${ROOT}/scans/${scan.id}/download`,{token:ticket.token},{responseType:'blob'});
    if(!current())return;
    const url=URL.createObjectURL(blob);const a=document.createElement('a');
    a.href=url;a.download=`oxsteed-mail-scan.${ext[scan.mimeType]||'pdf'}`;a.rel='noopener';
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    setNotice(tr('downloadStarted'));
  });
  const revoke=()=>act(async current=>{
    if(!revokeId)return;
    await api.post(`${ROOT}/scans/${revokeId}/revoke`);
    if(current()){setRevokeId(null);setNotice(tr('revoked'));}
  });
  const viewAudit=scan=>act(async current=>{
    const path=mode==='admin'?`/admin/review/${scan.id}/audit`:`/scans/${scan.id}/audit`;
    const {data:result}=await api.get(ROOT+path);
    if(current())setAudit({id:scan.id,events:result.events||[]});
  });
  const review=(scan,decision)=>act(async current=>{
    await api.post(`${ROOT}/admin/review/${scan.id}`,{decision});
    if(current())setNotice(tr('reviewSaved'));
  });
  return (
    <section className="space-y-4" aria-label={tr('title')}>
      <header className="space-y-1"><h2 className="flex gap-2 items-center text-xl font-bold"><FileText size={22} aria-hidden="true"/>{tr('title')}</h2><p className="text-sm text-[var(--color-text-muted)]">{tr(mode==='station'?'stationDescription':mode==='admin'?'adminDescription':'description')}</p></header>
      {!data&&!error&&<p role="status">{tr('loading')}</p>}
      {error&&<div role="alert" className={css.card}><p>{tr('error')}</p><button type="button" className={css.button} onClick={()=>void load()} disabled={pending} data-track-private>{tr('retry')}</button></div>}
      {notice&&<p role="status" className="text-sm font-semibold">{notice}</p>}
      {data&&mode!=='admin'&&!data.enabled&&<p className={css.card}>{tr('paused')}</p>}
      {mode==='recipient'&&data?.enabled&&data.eligible?.length>0&&(
        <div className="space-y-2"><h3 className="font-semibold">{tr('eligible')}</h3>{data.eligible.map(piece=><div key={piece.shipmentId} className={css.card}><p className="font-semibold">{piece.trackingCode}</p><p>{piece.stationName}</p><button type="button" className={css.primary} disabled={pending} onClick={()=>requestQuote(piece)} data-track-private>{tr('quote')}</button></div>)}</div>
      )}
      {quote&&mode==='recipient'&&<div className={css.card} role="region" aria-label={tr('quote')}>
        <h3 className="font-bold">{tr('quote')}</h3><p className="font-semibold">{quote.trackingCode} · {quote.stationName}</p>
        <p>{tr('price',{price:new Intl.NumberFormat(i18n.language,{style:'currency',currency:quote.currency}).format(0)})}</p>
        <p>{tr('terms',{days:quote.retentionDays,hours:quote.consentExpiresHours})}</p>
        <label className="flex items-start gap-2"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)} disabled={pending} /><span>{tr('consentCheckbox')}</span></label>
        <div className="flex flex-wrap gap-2"><button type="button" className={css.primary} disabled={!accepted||pending} onClick={confirmConsent} data-track-private>{tr('acceptConsent')}</button><button type="button" className={css.button} disabled={pending} onClick={()=>{setQuote(null);setAccepted(false);}} data-track-private>{tr('cancel')}</button></div>
      </div>}
      {data&&<div className="space-y-2">
        <h3 className="font-semibold">{tr(mode==='station'?'stationQueue':mode==='admin'?'reviewQueue':'myScans')}</h3>
        {!data.scans?.length&&<p className="text-sm">{tr('empty')}</p>}
        {data.scans?.map(scan=><article key={scan.id} className={css.card}>
          <div className="flex flex-wrap justify-between gap-2"><p className="font-semibold">{scan.trackingCode}</p><span className="text-sm">{tr(`state.${scan.state}`)}</span></div>
          <p className="text-sm">{scan.stationName}</p>
          <p className="text-sm">{tr('consentDate',{date:date(scan.consentAt)})}</p>
          {scan.retainUntil&&<p className="text-sm">{tr('retainedUntil',{date:date(scan.retainUntil)})}</p>}
          {scan.reviewState==='held'&&<p role="status">{tr('held')}</p>}
          {scan.deletionConfirmedAt&&<p>{tr('deletionConfirmed',{date:date(scan.deletionConfirmedAt)})}</p>}
          {!scan.deletionConfirmedAt&&['revoked','expired'].includes(scan.state)&&scan.uploadedAt&&<p>{tr('deletionPending')}</p>}
          {mode==='recipient'&&<div className="flex flex-wrap gap-2">
            {scan.downloadable&&<button type="button" disabled={pending} className={css.primary} onClick={()=>download(scan)} data-track-private><Download size={16}/>{tr('download')}</button>}
            {scan.state!=='revoked'&&<button type="button" className={css.button} disabled={pending} onClick={()=>setRevokeId(scan.id)} data-track-private><Trash2 size={16}/>{tr('revoke')}</button>}
            <button type="button" disabled={pending} className={css.button} onClick={()=>viewAudit(scan)} data-track-private>{tr('audit')}</button>
          </div>}
          {mode==='station'&&data.enabled&&<div>
            {uploadId===scan.id?<div className="space-y-2"><p>{tr('uploadTerms')}</p><label className="block text-sm">{tr('selectFile')}<input type="file" accept="application/pdf,image/jpeg,image/png" className="block max-w-full mt-1" disabled={pending} onChange={e=>{const f=e.target.files?.[0];if(f&&f.size<=MAX)setFile(f);else{setFile(null);setError(true);}}} data-track-private/></label><button type="button" disabled={!file||pending} className={css.primary} onClick={submitScan} data-track-private><Upload size={16}/>{tr('upload')}</button><button type="button" className={css.button} disabled={pending} onClick={()=>{setUploadId(null);setFile(null);}} data-track-private>{tr('cancel')}</button></div>:<button type="button" disabled={pending} className={css.primary} onClick={()=>{setUploadId(scan.id);setFile(null);}} data-track-private>{tr('upload')}</button>}
          </div>}
          {mode==='admin'&&<div className="flex flex-wrap gap-2">
            <span className="text-sm">{tr(`reviewState.${scan.reviewState}`)}</span>
            <button type="button" disabled={pending||scan.reviewState==='reviewed'} className={css.button} onClick={()=>review(scan,'reviewed')} data-track-private><ShieldCheck size={16}/>{tr('markReviewed')}</button>
            <button type="button" disabled={pending||scan.reviewState==='held'} className={css.button} onClick={()=>review(scan,'held')} data-track-private>{tr('hold')}</button>
            <button type="button" disabled={pending} className={css.button} onClick={()=>viewAudit(scan)} data-track-private>{tr('audit')}</button>
          </div>}
        </article>)}
      </div>}
      {revokeId&&<div role="region" aria-label={tr('revoke')} className={css.card}><p>{tr('revokeConfirm')}</p><div className="flex flex-wrap gap-2"><button type="button" disabled={pending} className={css.primary} onClick={revoke} data-track-private>{tr('confirmRevoke')}</button><button type="button" disabled={pending} className={css.button} onClick={()=>setRevokeId(null)} data-track-private>{tr('cancel')}</button></div></div>}
      {audit&&<div className={css.card} role="region" aria-label={tr('audit')}><h3 className="font-semibold">{tr('audit')}</h3><ul className="space-y-1">{audit.events.map((ev,index)=><li key={index} className="text-sm">{tr(`event.${ev.action}`)} · {date(ev.created_at)}{mode==='admin'&&ev.actor_id? ` · ${ev.actor_id}`:''}</li>)}</ul><button type="button" className={css.button} onClick={()=>setAudit(null)} data-track-private>{tr('close')}</button></div>}
    </section>
  );
}
