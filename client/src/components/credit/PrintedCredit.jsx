import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import QRCodeStyling from 'qr-code-styling';
import { useAuth } from '../../hooks/useAuth';
import api from '../../api/axios';
import { openOxsteedCreditDispute } from '../../api/oxsteedCredit';
import { printCopy } from './printCopy';
import { parsePrice, terms, loadDraft, saveDraft, portrait } from './printFlow';
import './PrintedCredit.css';

const base='/oxsteed-credit/printed';
const money=(s,lang)=>new Intl.NumberFormat(lang,{style:'currency',currency:s.currencyCode,
  currencyDisplay:'code'}).format(s.amountMinor/100);
const fields=event=>Object.fromEntries(new FormData(event.currentTarget));

function Reauth({t}) {
  return <>
    <label>{t.password}<input name="currentPassword" type="password" autoComplete="current-password" /></label>
    <label>{t.otp}<input name="totpCode" type="password" inputMode="numeric" autoComplete="one-time-code" /></label>
  </>;
}
function Pin({t}) {
  return <label>{t.pin}<input name="pin" type="password" inputMode="numeric" required
    minLength={6} maxLength={8} pattern="[0-9]{6,8}" autoComplete="off" /></label>;
}
function Paper({data:d,t}) {
  const node=useRef(null);
  const [loaded,setLoaded]=useState(false);
  const [photoLoaded,setPhotoLoaded]=useState(false);
  useEffect(()=>{
    const target=node.current;
    setLoaded(false);
    const qr=new QRCodeStyling({width:640,height:640,type:'canvas',margin:50,data:d.token,
      qrOptions:{errorCorrectionLevel:'M'}});
    qr.append(target);
    let live=true;
    qr.getRawData('png').then(blob=>{ if(live && blob) setLoaded(true); }).catch(()=>{});
    return ()=>{ live=false; target.replaceChildren(); };
  },[d.token]);
  const detail=<><bdi>{d.name} •••• {d.last4}</bdi><small>{d.currency} · V{d.version} · {d.expiresAt.slice(0,10)}</small></>;
  return <>
    <p>{t.fold}</p><p>{t.handover} <strong>{d.handover}</strong></p>
    <div className="pc-sheet" dir="ltr">
      <div className="pc-front"><b>OxSteed Credit</b><img alt="" src={d.photo} onLoad={()=>setPhotoLoaded(true)}/>{detail}</div>
      <div className="pc-back"><b>OxSteed</b><span dir="auto">{t.help}</span><hr/></div>
      <div className="pc-code"><div ref={node}/><b dir="auto">{t.open}</b></div>
      <div className="pc-inside">{detail}<span dir="auto">{t.help}</span></div>
    </div>
    <button type="button" disabled={!loaded || !photoLoaded} onClick={()=>window.print()}>{t.print}</button>
  </>;
}
function Camera({read,t}) {
  const video=useRef(null);
  const [running,setRunning]=useState(false);
  const [failed,setFailed]=useState(false);
  const cb=useRef(read);
  useEffect(()=>{cb.current=read;},[read]);
  useEffect(()=>{
    if(!running) return;
    let live=true,stream,timer;
    const stop=()=>stream?.getTracks().forEach(track=>track.stop());
    const fail=()=>{ if(live){setFailed(true);setRunning(false);} };
    async function start() {
      const detector=new window.BarcodeDetector({formats:['qr_code']});
      stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}}});
      if(!live) {stop();return;}
      video.current.srcObject=stream;
      await video.current.play();
      async function detect() {
        if(!live) return;
        const [result]=await detector.detect(video.current);
        if(!live) return;
        if(result?.rawValue) {
          setRunning(false);
          cb.current(result.rawValue);
        } else timer=setTimeout(()=>detect().catch(fail),180);
      }
      await detect();
    }
    start().catch(fail);
    return ()=>{ live=false;clearTimeout(timer);stop(); };
  },[running]);
  return <>
    {running && <video muted playsInline ref={video}/>}
    <button type="button" onClick={()=>setRunning(!running)}>{running?t.cancel:t.scan}</button>
    {failed && <p role="alert">{t.reader}</p>}
  </>;
}

function Counter({t,data,run,lang,storageKey,view,setView,setMessage}) {
  const [draft,setDraft]=useState(()=>loadDraft(storageKey));
  const form=useRef(null);
  const devices=data.terminals;
  if(!devices.length) return <p>{t.empty}</p>;
  const save=d=>{saveDraft(storageKey,d);setDraft(d);};
  const pending=draft && data.sales.find(s=>s.id===draft.id);
  const focused=pending?.state==='photo' && view?.state==='photo' && view.id===draft?.id && view.photo?view:pending;
  function begin(token) {
    if(!form.current.reportValidity()) return;
    const input=fields({currentTarget:form.current});
    const d=draft || {id:crypto.randomUUID(),terminal:input.terminal,currencyCode:input.currencyCode,
      amountMinor:parsePrice(input.price)};
    if(!d.amountMinor) {setMessage(t.amount);return;}
    try {save(d);} catch {setMessage(t.error);return;}
    form.current.elements.reader.value='';
    if(!token || !navigator.onLine || data.offline) {setMessage(t.draft);return;}
    run('scan',{...d,token});
  }
  if(focused && (focused.photo || focused.state!=='photo')) return <>
    <Receipt {...{t,run,lang,devices}} item={focused} showCode/>
    {focused.photo && <>
      <p>{t.compare}</p><img className="pc-photo" alt={focused.name} src={focused.photo}/>
      <strong>{focused.name}</strong>
      {['match','mismatch'].map(action=><button key={action}
        onClick={()=>run('decision',{...terms(focused),action})}>{t[action]}</button>)}
    </>}
    {['cancelled','mismatch','paid','refunded','expired','reserved'].includes(focused.state) &&
      <button onClick={()=>{save(null);setView(null);}}>{t.close}</button>}
  </>;
  return <form ref={form} key={draft?.id || 'new'} onSubmit={e=>{e.preventDefault();begin(fields(e).reader?.trim());}}>
    <label>{t.merchant}<select disabled={!!draft} name="terminal" defaultValue={draft?.terminal}>
      {devices.map(d=><option key={d.id} value={d.id}>{d.name} · {d.id}</option>)}</select></label>
    <label>{t.amount}<select name="currencyCode" disabled={!!draft} defaultValue={draft?.currencyCode || 'HTG'}>
      <option>HTG</option><option>USD</option></select>
      <input name="price" required inputMode="decimal" defaultValue={draft?(draft.amountMinor/100).toFixed(2):''} readOnly={!!draft}/></label>
    {!data.offline && <Camera read={begin} t={t}/>}
    <label>{t.reader}<input type="password" disabled={data.offline} autoComplete="off" name="reader" maxLength={1024}/></label>
    <button type="submit" disabled={data.offline}>{t.reader}</button>
    {!draft && <button type="button" onClick={()=>begin(null)}>{t.save}</button>}
    {draft && !pending && <><bdi>{draft.id}</bdi>
      <button type="button" onClick={()=>save(null)}>{t.cancel}</button></>}
    {pending && <button type="button" onClick={()=>run('decision',{...terms(pending),action:'cancel'})}>{t.cancel}</button>}
  </form>;
}

function SaleCode({id,label}) {
  const target=useRef(null);
  useEffect(()=>{
    const node=target.current;
    const qr=new QRCodeStyling({width:210,height:210,type:'canvas',margin:24,data:id});
    qr.append(node);
    return ()=>node.replaceChildren();
  },[id]);
  return <figure><div ref={target}/><figcaption>{label}</figcaption></figure>;
}
function Receipt({item:s,t,run,lang,devices,showCode=false}) {
  const canRefund=!s.mine && s.state==='paid' && devices.some(d=>d.id===s.terminal && d.refund);
  return <article className="pc-receipt">
    <div className="pc-slip">
      <strong>{s.merchant} · {money(s,lang)}</strong>
      <b>{t[s.state]}</b>
      <small>{s.terminal} · •••• {s.last4} · {new Date(s.paidAt || s.createdAt).toLocaleString(lang)}</small>
      <bdi>{s.id}</bdi>
      {s.transactionId && <small>#{s.transactionId} {s.refundId && ' / #'+s.refundId}</small>}
    </div>
    {s.state==='confirm' && <p>{t.private}</p>}
    {showCode && !s.mine && s.state==='confirm' && <SaleCode id={s.id} label={t.pad}/>}
    {s.state==='confirm' && s.mine && <form onSubmit={e=>{
      e.preventDefault();const {pin}=fields(e);e.currentTarget.reset();run('approve',{...terms(s),pin});
    }}><Pin t={t}/><button>{t.pay} · {money(s,lang)}</button></form>}
    {['photo','confirm','reserved'].includes(s.state) &&
      <button onClick={()=>run('decision',{...terms(s),action:'cancel'})}>{t.cancel}</button>}
    {s.transactionId && <button onClick={e=>{
      const slip=e.currentTarget.parentElement.querySelector('.pc-slip');
      slip.classList.add('pc-print');
      try {window.print();} finally {slip.classList.remove('pc-print');}
    }}>{t.print}</button>}
    {(canRefund || (s.mine && s.state==='paid')) && <details><summary>{s.mine?t.dispute:t.refund}</summary>
      <form onSubmit={e=>{e.preventDefault();const values=fields(e);e.currentTarget.reset();
        run(s.mine?'dispute':'refund',{...terms(s),...values,transactionId:s.transactionId});}}>
        <label>{t.reason}<input required name="reason" minLength={3} maxLength={300}/></label>
        {!s.mine && <Reauth t={t}/>}
        <button>{s.mine?t.dispute:t.refund}</button>
      </form></details>}
  </article>;
}

function Issuance({t,data,tab,cards,run,view}) {
  const station=tab==='station';
  const available=cards.filter(c=>c.status==='active' && !data.mine.some(m=>m.cardId===c.id));
  const rows=station?data.jobs:data.mine;
  return <>
    {!station && <p>{t.guide}</p>}
    {!station && !!available.length && <form onSubmit={e=>{
      e.preventDefault(); const body=fields(e);
      run('request',{...body,id:crypto.randomUUID(),consent:body.consent==='on',stationPrint:body.stationPrint==='on'},e.currentTarget);
    }}>
      <label>{t.holder}<select name="cardId" required>{available.map(c=>
        <option key={c.id} value={c.id}>{c.currencyCode} · •••• {c.credentialLast4}</option>)}</select></label>
      <label>{t.station}<select name="stationId" required><option value="">—</option>
        {data.stations.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>{t.name}<input name="firstName" maxLength={40} required/></label>
      <label>{t.photoFile}<input name="photo" type="file" required accept="image/jpeg,image/png,image/webp"/></label>
      <label><input type="checkbox" name="consent" required/> {t.consent}</label>
      <label><input type="checkbox" name="stationPrint" defaultChecked/> {t.printThere}</label>
      <Reauth t={t}/><button>{t.apply}</button>
    </form>}
    {station && !rows.length && <p>{t.empty}</p>}
    {rows.map(e=><article key={e.id}>
      <strong>•••• {e.last4} · V{e.version} · {t[e.state]}</strong>
      {station && e.state==='review' && (view?.id===e.id && view.photo?
        <form onSubmit={ev=>{ev.preventDefault();run('manage',{...fields(ev),id:e.id,action:'approve',inPerson:true},ev.currentTarget);}}>
          <img className="pc-photo" src={view.photo} alt={view.name}/><b>{view.name}</b>
          <label><input type="checkbox" required/> {t.verify}</label><Reauth t={t}/>
          <button>{t.approve}</button>
          <button type="button" onClick={()=>run('manage',{id:e.id,action:'reject'})}>{t.reject}</button>
        </form>:
        <button onClick={()=>run('manage',{id:e.id,action:'review'})}>{t.review}</button>)}
      {e.state==='ready' && e.stationPrint===station &&
        <form onSubmit={ev=>{ev.preventDefault();run('manage',{...fields(ev),id:e.id,action:'print'},ev.currentTarget);}}>
          <Reauth t={t}/><button>{t.print}</button>
        </form>}
      {!station && e.state==='ready' && e.printed &&
        <form onSubmit={ev=>{ev.preventDefault();run('manage',{...fields(ev),id:e.id,action:'activate',received:true},ev.currentTarget);}}>
          <label>{t.handover}<input type="password" autoComplete="off" name="handover" required pattern="[0-9]{8}"/></label>
          <Pin t={t}/><Reauth t={t}/><button>{t.activate}</button>
        </form>}
      {!station && <button onClick={()=>{if(window.confirm(t.retire+'?'))run('manage',{id:e.id,action:'retire'});}}>{t.retire}</button>}
    </article>)}
  </>;
}

function Desk({initial,cards,actor,lang}) {
  const t=printCopy(lang);
  const [tab,setTab]=useState(initial);
  const [data,setData]=useState(null);
  const [view,setView]=useState(null);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [hidden,setHidden]=useState(false);
  const [open,setOpen]=useState(false);
  const active=useRef(false), lock=useRef(false), sequence=useRef(0);
  const storageKey='credit-print:'+actor;
  const load=React.useCallback(async()=>{
    const id=++sequence.current;
    try {
      const result=(await api.get(base+'/')).data;
      if(!active.current || sequence.current!==id) return;
      if(!['sales','terminals','mine','jobs','stations'].every(k=>Array.isArray(result[k]))) throw Error();
      const draft=loadDraft(storageKey);
      // A reconnect can occur after a busy shift has filled the history.
      if(draft && result.terminals.some(d=>d.id===draft.terminal) && !result.sales.some(s=>s.id===draft.id)) {
        try {
          const {data:receipt}=await api.post(base+'/receipt',{id:draft.id});
          if(receipt?.found?.id===draft.id) result.sales.unshift(receipt.found);
        } catch(err) {
          if(err.response?.status!==404) throw err;
        }
        if(!active.current || sequence.current!==id) return;
      }
      setData(result);
    } catch(err) {
      if(!active.current || sequence.current!==id) return;
      if([403,404].includes(err.response?.status)) setHidden(true);
      setData(previous=>!err.response && previous?.terminals.length
        ? {terminals:previous.terminals,mine:[],jobs:[],stations:[],sales:[],offline:true} : null);
      setView(null);
      setMessage(t.error);
    }
  },[t,storageKey]);
  useEffect(()=>{
    active.current=true;
    load();
    return ()=>{active.current=false;sequence.current++;};
  },[load]);
  useEffect(()=>{
    if(!open) return;
    const refresh=()=>{if(!document.hidden && !lock.current) load();};
    const clear=()=>{if(document.hidden) {setView(null);setOpen(false);}};
    const interval=setInterval(refresh,12000);
    window.addEventListener('online',refresh);
    document.addEventListener('visibilitychange',clear);
    return ()=>{clearInterval(interval);window.removeEventListener('online',refresh);
      document.removeEventListener('visibilitychange',clear);};
  },[open,load]);
  useEffect(()=>{
    if(!view?.photo) return;
    const id=setTimeout(()=>setView(null),90000);
    return ()=>clearTimeout(id);
  },[view]);
  async function run(action,body,form) {
    if(lock.current) return;
    lock.current=true;setBusy(true);setMessage('');sequence.current++;
    setView(null);
    try {
      form?.reset();
      if(action==='request') body.photo=await portrait(body.photo);
      const result=action==='dispute'
        ? await openOxsteedCreditDispute({transactionId:body.transactionId,reasonCode:'other',description:body.reason},
          'print-dispute-'+body.id)
        : (await api.post(base+'/'+action,body,{timeout:25000})).data;
      if(!active.current) return;
      if((result?.photo || result?.totals || result?.found) && !document.hidden) setView(result);
      if(action==='dispute') setMessage('✓ '+t.dispute);
      await load();
    } catch(err) {
      if(!active.current) return;
      const code=err.response?.data?.code;
      setMessage(['credit_print_pin_refused','credit_print_locked'].includes(code)?t.decline:
        (!err.response && ['scan','approve','refund'].includes(action)?t.unknown:t.error));
    } finally { lock.current=false;if(active.current) setBusy(false); }
  }
  if(hidden) return null;
  return <section className="pc" data-track-private aria-busy={busy}>
    <button type="button" aria-expanded={open} onClick={()=>{setOpen(!open);setView(null);if(!open) load();}}>
      {t.title} {open?'−':'+'}
    </button>
    {open && <fieldset disabled={busy}>
      <nav>{['holder','station','merchant','sales'].filter(key=>
        key===initial || key==='sales' || (key==='merchant' && data?.terminals.length)
        || (key==='station' && data?.jobs.length)).map(key=>
          <button key={key} aria-pressed={tab===key} onClick={()=>{setTab(key);setView(null);setMessage('');}}>{t[key]}</button>)}
        <button onClick={()=>{setMessage('');load();}}>{t.refresh}</button>
      </nav>
      {message && <p role="status">{message}</p>}
      {view?.token?<><Paper data={view} t={t}/><button onClick={()=>setView(null)}>{t.close}</button></>:
        data && <>
          {data.offline && <p role="alert">{t.offline}</p>}
          {!data.offline && ['holder','station'].includes(tab) && <Issuance {...{t,data,tab,cards,run,view}}/>}
          {tab==='merchant' && <Counter {...{t,data,run,lang,storageKey,view,setView,setMessage}}/>}
          {tab==='sales' && !data.offline && <form onSubmit={event=>{
            event.preventDefault();
            run('receipt',{id:fields(event).id.trim()});
          }}>
            <label>{t.ref}<input required name="id" maxLength={36} dir="ltr" autoComplete="off"/></label>
            <button>{t.lookup}</button>
          </form>}
          {tab==='sales' && !data.offline && !!data.terminals.length &&
            <details><summary>{t.closeout}</summary>
              <form onSubmit={event=>{
                event.preventDefault();
                const values=fields(event);
                run('closeout',{terminal:values.terminal,from:new Date(values.from).toISOString(),to:new Date(values.to).toISOString()});
              }}>
                <select name="terminal" aria-label={t.cashier}>{data.terminals.map(d=><option key={d.id} value={d.id}>{d.name} · {d.id}</option>)}</select>
                <label>{t.from}<input type="datetime-local" name="from" required/></label>
                <label>{t.to}<input type="datetime-local" name="to" required/></label>
                <button>{t.closeout}</button>
              </form>
              {view?.totals?.length===0 && <p>{t.empty}</p>}
              {view?.totals?.map(row=><article key={row.currency}>
                {['gross','refunds','net'].map(k=><b key={k}>{k==='refunds'?t.returns:t[k]} · {money({currencyCode:row.currency,amountMinor:Number(row[k])},lang)}</b>)}
              </article>)}
            </details>}
          {tab==='sales' && view?.found && <><Receipt {...{t,run,lang}} item={data.sales.find(s=>s.id===view.found.id)||view.found}
            devices={data.terminals}/><button onClick={()=>setView(null)}>{t.close}</button></>}
          {tab==='sales' && !view?.found && (!data.sales.length?<p>{t.empty}</p>:data.sales.map(item=>
            <Receipt key={item.id} {...{item,t,run,lang}} devices={data.terminals}/>))}
        </>}
    </fieldset>}
  </section>;
}

export default function PrintedCredit({initial='holder',cards=[]}) {
  const {user}=useAuth();
  const {i18n}=useTranslation();
  return user?.id?<Desk key={user.id} actor={user.id} lang={i18n.language} {...{initial,cards}}/>:null;
}
