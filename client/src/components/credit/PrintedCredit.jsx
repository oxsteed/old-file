import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import QRCodeStyling from 'qr-code-styling';
import { useAuth } from '../../hooks/useAuth';
import api from '../../api/axios';
import { openOxsteedCreditDispute } from '../../api/oxsteedCredit';
import { printCopy } from './printCopy';
import { parsePrice, terms, loadDraft, saveDraft, portrait, newPrintId, issuanceIntent, clearConfirmedIssuance } from './printFlow';
import PrintedCreditScanner from './PrintedCreditScanner';
import { decodeLocalFrame, plausibleEditionToken } from './printedQrScanner';
import './PrintedCredit.css';
const PrintedCreditCalibration=React.lazy(()=>import('./PrintedCreditCalibration'));
const PrintedCreditAssisted=React.lazy(()=>import('./PrintedCreditAssisted'));

const base='/oxsteed-credit/printed';
const money=(s,lang)=>new Intl.NumberFormat(lang,{style:'currency',currency:s.currencyCode,
  currencyDisplay:'code'}).format(s.amountMinor/100);
const fields=event=>Object.fromEntries(new FormData(event.currentTarget));
const clearSecrets=form=>{
  if(!form)return;
  for(const input of form.querySelectorAll('input[type="password"]'))input.value='';
};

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
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const target=node.current;
    setLoaded(false);setFailed(false);
    const qr=new QRCodeStyling({width:640,height:640,type:'canvas',margin:50,data:d.token,
      qrOptions:{errorCorrectionLevel:'M'},dotsOptions:{color:'#000000'},backgroundOptions:{color:'#ffffff'}});
    qr.append(target);
    let live=true;
    qr.getRawData('png').then(async blob=>{
      if(!live)return;
      if(!blob)throw Error('qr_not_readable');
      const canvas=target.querySelector('canvas');
      if(!canvas || await decodeLocalFrame(canvas)!==d.token)throw Error('qr_not_readable');
      if(live)setLoaded(true);
    }).catch(()=>{if(live)setFailed(true);});
    return ()=>{ live=false; target.replaceChildren(); };
  },[d.token]);
  const detail=<><bdi>{d.name} •••• {d.last4}</bdi><small>{d.currency} · V{d.version} · {d.expiresAt.slice(0,10)}</small></>;
  return <>
    <p>{t.fold}</p><p>{t.handover} <strong>{d.handover}</strong></p>
    <div className="pc-sheet" dir="ltr">
      <div className="pc-front"><b>OxSteed Credit</b><img alt="" src={d.photo} onLoad={()=>setPhotoLoaded(true)} onError={()=>{setPhotoLoaded(false);setFailed(true);}}/>{detail}</div>
      <div className="pc-back"><b>OxSteed</b><span dir="auto">{t.help}</span><hr/></div>
      <div className="pc-code"><div ref={node}/><b dir="auto">{t.open}</b></div>
      <div className="pc-inside">{detail}<span dir="auto">{t.help}</span></div>
    </div>
    {failed&&<p role="alert">{t.printFailed}</p>}
    <button type="button" disabled={failed||!loaded||!photoLoaded} onClick={()=>window.print()}>{t.print}</button>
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
  function canStart(){
    if(!form.current?.reportValidity())return false;
    if(!(draft?.amountMinor||parsePrice(form.current.elements.price.value))){setMessage(t.amount);return false;}
    return true;
  }
  function begin(token) {
    if(!canStart())return;
    // A camera/photo/reader never navigates to the scanned value and never
    // submits arbitrary QR data. The API still verifies the signature and terms.
    if(token&&!plausibleEditionToken(token)){setMessage(t.scanInvalid);return;}
    const input=fields({currentTarget:form.current});
    const d=draft || {id:newPrintId(),terminal:input.terminal,currencyCode:input.currencyCode,
      amountMinor:parsePrice(input.price)};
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
    {['cancelled','mismatch','paid','partially_refunded','refunded','expired','reserved'].includes(focused.state) &&
      <button onClick={()=>{save(null);setView(null);}}>{t.close}</button>}
  </>;
  return <form ref={form} key={draft?.id || 'new'} onSubmit={e=>{e.preventDefault();begin(fields(e).reader?.trim());}}>
    <label>{t.merchant}<select disabled={!!draft} name="terminal" defaultValue={draft?.terminal}>
      {devices.map(d=><option key={d.id} value={d.id}>{d.name} · {d.id}</option>)}</select></label>
    <label>{t.amount}<select name="currencyCode" disabled={!!draft} defaultValue={draft?.currencyCode || 'HTG'}>
      <option>HTG</option><option>USD</option></select>
      <input name="price" required inputMode="decimal" defaultValue={draft?(draft.amountMinor/100).toFixed(2):''} readOnly={!!draft}/></label>
    {!data.offline && <PrintedCreditScanner read={begin} t={t} canStart={canStart}/>}
    <label>{t.reader}<input type="password" disabled={data.offline} autoComplete="off" name="reader" maxLength={1024} dir="ltr"/></label>
    <button type="submit" disabled={data.offline}>{t.reader}</button>
    {!draft && <button type="button" onClick={()=>begin(null)}>{t.save}</button>}
    {draft && !pending && <><bdi>{draft.id}</bdi>
      <button type="button" disabled={data.offline} onClick={()=>save(null)}>{t.cancel}</button></>}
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
const safeMoney=(amountMinor,currencyCode,lang)=>{
  if(amountMinor===null||amountMinor===undefined||!Number.isSafeInteger(Number(amountMinor))||!['HTG','USD'].includes(currencyCode))return null;
  return money({amountMinor:Number(amountMinor),currencyCode},lang);
};
function AdjustmentLine({label,value,currencyCode,lang}) {
  const amount=safeMoney(value,currencyCode,lang);
  return amount===null?null:<p>{label} · <bdi>{amount}</bdi></p>;
}
function Receipt({item:s,t,run,lang,devices,showCode=false}) {
  const reconcile=s.reconciliationRequired===true||s.state==='reconciliation_required';
  const status=reconcile?'reconciliation_required':s.state;
  const canRefund=!!s.transactionId&&!reconcile&&!s.mine && status==='paid' && !(Number(s.totalRefundMinor)>0) && devices.some(d=>d.id===s.terminal && d.refund);
  const canDispute=!!s.transactionId&&!reconcile&&s.mine&&!s.disputeStatus&&['paid','partially_refunded'].includes(status);
  const adjustments=s.transactionId&&s.totalRefundMinor!==undefined&&!reconcile;
  const disputeStatus=['open','in_review','resolved','rejected','resolved_customer','resolved_merchant'].includes(s.disputeStatus)?t['dispute_'+s.disputeStatus]:null;

  return <article className="pc-receipt">
    <div className="pc-slip">
      <strong>{s.merchant} · {s.transactionId?t.originalPurchase+' · ':''}{money(s,lang)}</strong>
      <b>{t[status]}</b>
      <small>{s.terminal} · •••• {s.last4} · {new Date(s.paidAt || s.createdAt).toLocaleString(lang)}</small>
      <bdi>{s.id}</bdi>
      {s.transactionId && <small>#{s.transactionId} {s.refundId && ' / #'+s.refundId}</small>}
      {reconcile&&<p role="alert">{t.reconciliationWarning}</p>}
      {adjustments&&<div className="pc-adjustments">
        <AdjustmentLine label={t.totalRefunds} value={s.totalRefundMinor} currencyCode={s.currencyCode} lang={lang}/>
        {Number(s.externalRefundMinor)>0&&<AdjustmentLine label={t.externalRefunds} value={s.externalRefundMinor} currencyCode={s.currencyCode} lang={lang}/>}
        <AdjustmentLine label={t.merchantNet} value={s.merchantNetMinor} currencyCode={s.currencyCode} lang={lang}/>
        {Number(s.disputeCreditMinor)!==0&&s.disputeCreditMinor!==undefined&&
          <AdjustmentLine label={t.platformDisputeCredit} value={s.disputeCreditMinor} currencyCode={s.currencyCode} lang={lang}/>}
        {disputeStatus&&<p>{t.disputeStatus} · {disputeStatus}</p>}
      </div>}
    </div>
    {status==='confirm' && <p>{t.private}</p>}
    {showCode && !s.mine && status==='confirm' && <SaleCode id={s.id} label={t.pad}/>}
    {status==='confirm' && s.mine && <form onSubmit={e=>{
      e.preventDefault();const {pin}=fields(e);e.currentTarget.reset();run('approve',{...terms(s),pin});
    }}><Pin t={t}/><button>{t.pay} · {money(s,lang)}</button></form>}
    {['photo','confirm','reserved'].includes(status) &&
      <button onClick={()=>run('decision',{...terms(s),action:'cancel'})}>{t.cancel}</button>}
    {s.transactionId && <button onClick={e=>{
      const slip=e.currentTarget.parentElement.querySelector('.pc-slip');
      slip.classList.add('pc-print');
      try {window.print();} finally {slip.classList.remove('pc-print');}
    }}>{t.print}</button>}
    {(canRefund || canDispute) && <details><summary>{s.mine?t.dispute:t.refund}</summary>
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
      run('request',{...body,consent:body.consent==='on',stationPrint:body.stationPrint==='on'},e.currentTarget);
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
    {rows.map(e=>{const expired=Date.parse(e.expiresAt)<=Date.now();return <article key={e.id}>
      <strong>•••• {e.last4} · V{e.version} · {expired?t.expired:t[e.state]}</strong>
      {!expired && station && e.state==='review' && (view?.id===e.id && view.photo?
        <form onSubmit={ev=>{ev.preventDefault();run('manage',{...fields(ev),id:e.id,action:'approve',inPerson:true},ev.currentTarget);}}>
          <img className="pc-photo" src={view.photo} alt={view.name}/><b>{view.name}</b>
          <label><input type="checkbox" required/> {t.verify}</label><Reauth t={t}/>
          <button>{t.approve}</button>
          <button type="button" onClick={()=>run('manage',{id:e.id,action:'reject'})}>{t.reject}</button>
        </form>:
        <button onClick={()=>run('manage',{id:e.id,action:'review'})}>{t.review}</button>)}
      {!expired && e.state==='ready' && e.stationPrint===station &&
        <form onSubmit={ev=>{ev.preventDefault();run('manage',{...fields(ev),id:e.id,action:'print'},ev.currentTarget);}}>
          <Reauth t={t}/><button>{t.print}</button>
        </form>}
      {!expired && !station && e.state==='ready' && e.printed &&
        <form onSubmit={ev=>{ev.preventDefault();run('manage',{...fields(ev),id:e.id,action:'activate',received:true},ev.currentTarget);}}>
          <label>{t.handover}<input type="password" autoComplete="off" name="handover" required pattern="[0-9]{8}"/></label>
          <Pin t={t}/><Reauth t={t}/><button>{t.activate}</button>
        </form>}
      {!station && <button onClick={()=>{if(window.confirm(t.retire+'?'))run('manage',{id:e.id,action:'retire'});}}>{t.retire}</button>}
    </article>})}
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
  const [calibrating,setCalibrating]=useState(false);
  const active=useRef(false), lock=useRef(false), sequence=useRef(0);
  const privateEpoch=useRef(0), visible=useRef(false);
  const clearPrivate=()=>{privateEpoch.current++;setView(null);setCalibrating(false);};
  const storageKey='credit-print:'+actor;
  const load=React.useCallback(async({preserveMessage=false}={})=>{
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
      clearConfirmedIssuance(storageKey,result.mine);
      setData(result);
      return true;
    } catch(err) {
      if(!active.current || sequence.current!==id) return;
      if([403,404].includes(err.response?.status)) setHidden(true);
      setData(previous=>!err.response && previous?.terminals.length
        ? {terminals:previous.terminals,mine:[],jobs:[],stations:[],sales:[],offline:true} : null);
      setView(null);
      if(!preserveMessage)setMessage(t.error);
      return false;
    }
  },[t,storageKey]);
  useEffect(()=>{
    active.current=true;visible.current=open;
    load();
    return ()=>{active.current=false;visible.current=false;privateEpoch.current++;sequence.current++;};
  },[load]);
  useEffect(()=>{
    if(!open) return;
    const refresh=()=>{if(!document.hidden && !lock.current) load();};
    const clear=()=>{if(document.hidden){visible.current=false;clearPrivate();setOpen(false);}};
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
    clearPrivate();const epoch=privateEpoch.current;
    let submitted=false;
    try {
      // Clear credentials immediately, but keep the chosen card/Station and
      // local file until authoritative issuance succeeds. A close/hide
      // unmounts the form, destroying the local photo selection as well.
      if(action==='request') {
        clearSecrets(form);
        body.id=issuanceIntent(storageKey,body.cardId);
        body.photo=await portrait(body.photo);
      } else form?.reset();
      if(!active.current || privateEpoch.current!==epoch || !visible.current || document.hidden)return;
      submitted=true;
      const result=action==='dispute'
        ? await openOxsteedCreditDispute({transactionId:body.transactionId,reasonCode:'other',description:body.reason},
          'print-dispute-'+body.id)
        : (await api.post(base+'/'+action,body,{timeout:25000})).data;
      if(!active.current) return;
      if(action==='request') form?.reset();
      if(privateEpoch.current===epoch && visible.current && !document.hidden
        && (result?.photo || result?.totals || result?.found)) setView(result);
      if(action==='dispute') setMessage('✓ '+t.dispute);
      await load();
    } catch(err) {
      if(!active.current) return;
      const code=err.response?.data?.code;
      const uncertain=submitted&&(!err.response||Number(err.response.status)>=500);
      const uncertainIssue=action==='request'&&uncertain;
      setMessage(uncertainIssue?t.issueUnknown:['credit_print_pin_refused','credit_print_locked'].includes(code)?t.decline:
        (uncertain && ['scan','approve','refund'].includes(action)?t.unknown:t.error));
      // A lost HTTP response may have created the edition. Refresh before
      // offering further attempts; reuse its durable opaque ID if absent.
      if(submitted&&['request','scan','approve','refund','dispute'].includes(action))await load({preserveMessage:true});
    } finally { lock.current=false;if(active.current) setBusy(false); }
  }
  if(hidden) return null;
  return <section className="pc" data-track-private aria-busy={busy}>
    <button type="button" aria-expanded={open} onClick={()=>{visible.current=!open;clearPrivate();setOpen(!open);if(!open)load();}}>
      {t.title} {open?'−':'+'}
    </button>
    {open && <fieldset disabled={busy}>
      <nav>{['holder','station','merchant','sales'].filter(key=>
        key===initial || key==='sales' || (key==='merchant' && data?.terminals.length)
        || (key==='station' && data?.jobs.length)).map(key=>
          <button key={key} aria-pressed={tab===key} onClick={()=>{clearPrivate();setTab(key);setMessage('');}}>{t[key]}</button>)}
        <button onClick={()=>{setMessage('');load();}}>{t.refresh}</button>
      </nav>
      {message && <p role="status">{message}</p>}
      {view?.token?<><Paper key={view.token} data={view} t={t}/><button onClick={clearPrivate}>{t.close}</button></>:
        data && <>
          {data.offline && <p role="alert">{t.offline}</p>}
          {!calibrating && !data.offline && ['holder','station'].includes(tab) && <Issuance {...{t,data,tab,cards,run,view}}/>}
          {['holder','station','merchant'].includes(tab) && <React.Suspense fallback={null}>
            <PrintedCreditCalibration key={tab} lang={lang} t={t} onOpenChange={value=>{if(value){privateEpoch.current++;setView(null);}setCalibrating(value);}}/>
          </React.Suspense>}
          {!calibrating && tab==='merchant' && <Counter {...{t,data,run,lang,storageKey,view,setView,setMessage}}/>}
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
              {Number(view?.reconciliationRequiredCount)>0&&<p role="alert">{t.closeoutReconciliation} · {view.reconciliationRequiredCount}</p>}
              {view?.totals?.length===0 && !(Number(view?.reconciliationRequiredCount)>0) && <p>{t.empty}</p>}
              {view?.totals?.map(row=><article key={row.currency}>
                {[['gross',t.gross],['refunds',t.totalRefunds],['externalRefunds',t.externalRefunds],['net',t.merchantNet],['disputeCredits',t.platformDisputeCredit]].map(([k,label])=>
                  <AdjustmentLine key={k} {...{label,lang}} value={row[k]} currencyCode={row.currency}/>)}
              </article>)}
            </details>}
          {tab==='sales' && view?.found && <><Receipt {...{t,run,lang}} item={data.sales.find(s=>s.id===view.found.id)||view.found}
            devices={data.terminals}/><button onClick={clearPrivate}>{t.close}</button></>}
          {tab==='sales' && !view?.found && (!data.sales.length?<p>{t.empty}</p>:data.sales.map(item=>
            <Receipt key={item.id} {...{item,t,run,lang}} devices={data.terminals}/>))}
        </>}
    </fieldset>}
    {open&&!hidden&&!calibrating&&['holder','station'].includes(tab)&&['holder','station'].includes(initial)&&
      <React.Suspense fallback={null}><PrintedCreditAssisted initial={tab} onEditionChanged={()=>load()}/></React.Suspense>}
  </section>;
}

export default function PrintedCredit({initial='holder',cards=[]}) {
  const {user}=useAuth();
  const {i18n}=useTranslation();
  return user?.id?<Desk key={user.id} actor={user.id} lang={i18n.language} {...{initial,cards}}/>:null;
}
