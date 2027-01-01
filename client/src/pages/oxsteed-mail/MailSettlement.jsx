import React,{useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {useAuth} from '../../context/AuthContext';
import api from '../../api/axios';
import {settlementLabels} from './mailSettlementText';
const base='/parcels/mail/international';
const price=n=>new Intl.NumberFormat(undefined,{style:'currency',currency:'USD'}).format(n/100);
const valid=p=>p&&['quote_only','credit','external_signed'].includes(p.mode)&&typeof p.state==='string'&&Number.isSafeInteger(p.amountMinor)&&p.amountMinor>=0&&p.currency==='USD';
function safeLink(raw){try{const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}}
export default function MailSettlement({manifestId,mode='customer',onChanged}){
  const {user}=useAuth(),{i18n}=useTranslation();
  return user?.id&&manifestId?<Status key={user.id+':'+manifestId+':'+mode} {...{manifestId,mode,onChanged}} t={settlementLabels(i18n.resolvedLanguage||i18n.language)}/>:null;
}
function Status({manifestId,mode,onChanged,t}){
  const [data,setData]=useState(null),[error,setError]=useState(false),[busy,setBusy]=useState(false),[confirmPay,setConfirmPay]=useState(false),[confirmCancel,setConfirmCancel]=useState(false),[link,setLink]=useState(null);
  const epoch=useRef(0),locked=useRef(false);
  const path=base+(mode==='admin'?'/admin':'')+'/manifests/'+manifestId;
  const read=async()=>{
    const n=++epoch.current;setBusy(true);setError(false);setLink(null);setConfirmPay(false);setConfirmCancel(false);
    try{const r=await api.get(path+'/payment');if(n!==epoch.current)return;if(!valid(r.data))throw Error('bad payment');setData(r.data);}
    catch{if(n===epoch.current){setData(null);setError(true);}}
    finally{if(n===epoch.current)setBusy(false);}
  };
  useEffect(()=>{read();return()=>{epoch.current+=1;locked.current=false;};},[path]);
  const act=async(kind)=>{
    if(locked.current||busy||!data||error)return;
    locked.current=true;const n=++epoch.current;setBusy(true);setError(false);setLink(null);
    try{
      const out=await api.post(path+'/'+kind,kind==='pay'?{totalMinor:data.amountMinor,currency:'USD',confirmed:true}:{confirmed:true});
      if(n!==epoch.current)return;const next=kind==='cancel'?out.data?.payment:out.data;
      if(!valid(next))throw Error('bad response');setData(next);
      if(next.checkoutUrl){const url=safeLink(next.checkoutUrl);if(!url)throw Error('bad checkout');setLink(url);}
      setConfirmPay(false);setConfirmCancel(false);onChanged?.(out.data?.manifestStatus);
    }catch{if(n===epoch.current){setError(true);setLink(null);}}
    finally{locked.current=false;if(n===epoch.current)setBusy(false);}
  };
  return <section className="verify-card logistics-panel" data-track-private aria-label={t.title}>
    <h4>{t.title}</h4><button type="button" disabled={busy} onClick={read}>{t.refresh}</button>
    {error&&<p role="alert">{t.error}</p>}{busy&&<p role="status">{t.loading}</p>}
    {data&&<><p>{t[data.state]||t.review} · {price(data.amountMinor)}</p>
      {data.mode==='quote_only'?<p>{t.quoteHelp}</p>:<p>{t.modeHelp}</p>}
      {data.purchaseId&&['customer','admin'].includes(mode)&&<p>{t.journal}: <bdi>{data.purchaseId}</bdi></p>}
      {data.refundId&&['customer','admin'].includes(mode)&&<p>{t.refundJournal}: <bdi>{data.refundId}</bdi></p>}
      {mode==='admin'&&data.events?.map(e=><p key={e.event_key}><bdi>{e.event_key}</bdi> · {t['event_'+e.kind]||t.review} · {e.amount_minor} {e.currency_code} ({t.minorUnits}) · {new Date(e.occurred_at).toLocaleString()}</p>)}
      {mode==='customer'&&data.canPay&&!error&&!link&&<div>
        <p>{data.mode==='credit'?t.creditHelp:data.amountMinor===0?t.freeHelp:t.externalHelp}</p>
        <label><input type="checkbox" checked={confirmPay} disabled={busy} onChange={e=>setConfirmPay(e.target.checked)}/>{t.confirmPay} {price(data.amountMinor)}</label>
        <button type="button" disabled={busy||!confirmPay} onClick={()=>act('pay')}>{data.amountMinor===0?t.confirmFree:data.mode==='credit'?t.payCredit:t.prepareCheckout}</button>
      </div>}
      {link&&<div><p>{t.externalHelp}</p><a href={link} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{t.openCheckout}</a><p>{t.returnRefresh}</p></div>}
      {mode==='customer'&&data.canCancel&&!error&&<div>
        <label><input type="checkbox" checked={confirmCancel} disabled={busy} onChange={e=>setConfirmCancel(e.target.checked)}/>{t.confirmCancel}</label>
        <button type="button" disabled={busy||!confirmCancel} onClick={()=>act('cancel')}>{t.cancel}</button>
      </div>}
    </>}
  </section>;
}
export function MailSettlementAdmin(){
  const {i18n}=useTranslation(),{user}=useAuth();const t=settlementLabels(i18n.resolvedLanguage||i18n.language);
  return user?.id?<PolicyDesk key={user.id} t={t}/>:null;
}
function PolicyDesk({t}){
  const [rows,setRows]=useState(null),[drafts,setDrafts]=useState({}),[error,setError]=useState(false),[busy,setBusy]=useState(false);
  const epoch=useRef(0),locked=useRef(false);
  const read=async()=>{const n=++epoch.current;setBusy(true);setError(false);
    try{const r=await api.get(base+'/admin/settlement');if(n!==epoch.current)return;if(!Array.isArray(r.data?.carriers))throw Error('invalid');setRows(r.data.carriers);setDrafts({});}
    catch{if(n===epoch.current){setRows(null);setError(true);}}finally{if(n===epoch.current)setBusy(false);}};
  useEffect(()=>{read();return()=>{epoch.current++;locked.current=false;};},[]);
  const edit=(id,key,val)=>setDrafts(old=>({...old,[id]:{...old[id],[key]:val}}));
  const submit=async(row,d,enabled)=>{
    if(locked.current||busy)return;locked.current=true;setBusy(true);setError(false);const n=++epoch.current;
    try{await api.put(base+'/admin/settlement/'+row.id,{revision:row.revision,enabled,mode:enabled?d.mode:row.mode,payeeBusinessId:enabled&&d.mode==='credit'?Number(d.business):null,readinessRef:d.reference,confirmed:true});if(n===epoch.current)await read();}
    catch{if(n===epoch.current)setError(true);}finally{locked.current=false;if(n===epoch.current)setBusy(false);}
  };
  return <section className="verify-card logistics-panel" aria-label={t.adminTitle} data-track-private><h3>{t.adminTitle}</h3><p>{t.adminHelp}</p>
    <button type="button" disabled={busy} onClick={read}>{t.refresh}</button>
    {error&&<p role="alert">{t.error}</p>}{busy&&<p role="status">{t.loading}</p>}
    {rows?.map(row=>{const d={mode:row.mode||'credit',business:String(row.payeeBusinessId||''),reference:'',confirmed:false,...drafts[row.id]},validRef=/^[A-Z0-9][A-Z0-9._:-]{2,96}$/.test(d.reference),validBusiness=/^[1-9][0-9]{0,9}$/.test(d.business)&&Number(d.business)<=2147483647;
      return <article key={row.id}><h4>{row.name} · {row.code}</h4>
        <p>{row.enabled?t.enabled:t.paused} · {row.revision} · {row.mode||'—'}</p>
        <p>{t.providerConfigured}: {row.providerConfigured?t.yes:t.no} · {t.providerMatches}: {row.providerMatchesApproval?t.yes:t.no} · {t.creditReady}: {row.creditReady?t.yes:t.no}</p>
        <label>{t.paymentMode}<select value={d.mode} disabled={busy} onChange={e=>edit(row.id,'mode',e.target.value)}><option value="credit">{t.credit}</option><option value="external_signed">{t.external_signed}</option></select></label>
        {d.mode==='credit'&&<label>{t.payee}<input inputMode="numeric" value={d.business} disabled={busy} onChange={e=>edit(row.id,'business',e.target.value)}/></label>}
        <label>{t.readiness}<input autoComplete="off" maxLength={97} value={d.reference} disabled={busy} onChange={e=>edit(row.id,'reference',e.target.value.toUpperCase())}/></label>
        <label><input type="checkbox" checked={d.confirmed} disabled={busy} onChange={e=>edit(row.id,'confirmed',e.target.checked)}/>{t.approval}</label>
        <button type="button" disabled={busy||error||!d.confirmed||!validRef||(d.mode==='credit'?!validBusiness:!row.providerConfigured)} onClick={()=>submit(row,d,true)}>{t.approve}</button>
        {row.enabled&&<button type="button" disabled={busy||error||!d.confirmed||!validRef} onClick={()=>submit(row,d,false)}>{t.pause}</button>}
      </article>;
    })}
  </section>;
}
