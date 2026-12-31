import React,{useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import adminApi from '../../../lib/adminApi';
import {creditAdminEpoch,creditAdminCurrent} from '../../lib/creditPolicySurface';
const endpoint='/admin/super/oxsteed-credit/printed-terminals';
const initial={id:'',name:'',cashierId:'',participantId:'',refund:false,HTGticket:'',HTGday:'',USDticket:'',USDday:''};
export default function CreditPrintTerminals(){
  const {t}=useTranslation('credit');const tr=k=>t('printTerminalAdmin.'+k);
  const epoch=useRef(creditAdminEpoch()).current,alive=useRef(true),seq=useRef(0),lock=useRef(false);
  const current=()=>alive.current&&creditAdminCurrent(epoch);
  const [rows,setRows]=useState(null),[cursor,setCursor]=useState(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [form,setForm]=useState(initial),[action,setAction]=useState(null),[digest,setDigest]=useState(''),[password,setPassword]=useState(''),[totp,setTotp]=useState('');
  async function load(after=null){
    if(!current())return;
    const token=++seq.current;setLoading(true);setError('');
    try{
      const {data}=await adminApi.get(endpoint,{params:{after}});
      if(!current()||token!==seq.current)return;
      if(!Array.isArray(data.terminals))throw Error('invalid response');
      setRows(prev=>after?[...(prev||[]),...data.terminals.filter(r=>!prev?.some(x=>x.id===r.id))]:data.terminals);setCursor(data.nextCursor||null);
    }catch{if(current()&&token===seq.current){setRows(null);setError(tr('loadFailed'));}}
    finally{if(current()&&token===seq.current)setLoading(false);}
  }
  useEffect(()=>{alive.current=true;load();return()=>{alive.current=false;seq.current++;};},[]);
  const field=(name,value)=>setForm(f=>({...f,[name]:value}));
  function begin(input){if(!current()||busy||loading)return;setAction(input);setDigest('');setPassword('');setTotp('');setNotice('');setError('');}
  function register(e){
    e.preventDefault();const reserve={};
    for(const currency of ['HTG','USD']){
      const ticket=form[currency+'ticket'],day=form[currency+'day'];
      if(ticket||day){
        if(!/^\d+$/.test(ticket)||!/^\d+$/.test(day)||!Number.isSafeInteger(Number(ticket))||!Number.isSafeInteger(Number(day))||Number(ticket)<1||Number(ticket)>2147483647||Number(day)<Number(ticket)){setError(tr('invalidCaps'));return;}
        reserve[currency]={ticket:Number(ticket),day:Number(day)};
      }
    }
    begin({action:'register',id:form.id.trim(),revision:0,name:form.name.trim(),cashierId:form.cashierId.trim(),participantId:form.participantId.trim(),refund:form.refund,reserve});
  }
  async function submit(e){
    e.preventDefault();if(!action||!current()||lock.current||!/^\d{6,8}$/.test(totp)||action.action==='pair'&&!/^[a-f0-9]{64}$/.test(digest))return;
    lock.current=true;setBusy(true);setError('');setNotice('');
    const pending=action,body={...pending,...(pending.action==='pair'?{padHash:digest}:{}),currentPassword:password,totpCode:totp};
    setPassword('');setTotp('');setDigest('');
    try{
      const {data}=await adminApi.post(endpoint,body);
      if(!current())return;
      if(!data?.terminal||data.terminal.id!==pending.id)throw Error('unconfirmed');
      setAction(null);setNotice(tr('saved'));if(pending.action==='register')setForm(initial);
      await load();
    }catch{if(current()){setAction(null);setError(tr('mutationFailed'));await load();setError(tr('mutationFailed'));}}
    finally{delete body.padHash;delete body.currentPassword;delete body.totpCode;lock.current=false;if(current())setBusy(false);}
  }
  if(!current())return null;
  return <section className="ca-card mt-5 rounded-xl border border-gray-200 dark:border-gray-700 p-4 space-y-4" aria-label={tr('title')} data-track-private>
    <h3 className="text-lg font-semibold">{tr('title')}</h3><p>{tr('intro')}</p>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    <button type="button" className="ca-secondary" disabled={busy||loading} onClick={()=>load()}>{tr('refresh')}</button>
    {loading&&<p role="status">{tr('loading')}</p>}
    {rows&&<><form onSubmit={register} className="space-y-2"><h4>{tr('register')}</h4>
      {['id','name','cashierId','participantId'].map(k=><label key={k} className="block">{tr(k)}<input required className="ca-field block w-full" value={form[k]} maxLength={k==='name'?80:k==='id'?48:36} pattern={k==='id'?'[A-Za-z0-9_-]{1,48}':k==='name'?undefined:'[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}'} onChange={e=>field(k,e.target.value)} disabled={busy||Boolean(action)}/></label>)}
      <label className="block"><input type="checkbox" checked={form.refund} onChange={e=>field('refund',e.target.checked)} disabled={busy||Boolean(action)}/>{tr('refund')}</label>
      <p>{tr('reserveHelp')}</p>
      {['HTG','USD'].map(currency=><fieldset key={currency} className="space-y-1"><legend>{currency}</legend>{['ticket','day'].map(k=><label key={k} className="block">{tr(k)}<input inputMode="numeric" pattern="[0-9]*" className="ca-field block w-full" value={form[currency+k]} onChange={e=>field(currency+k,e.target.value)} disabled={busy||Boolean(action)}/></label>)}</fieldset>)}
      <button type="submit" className="ca-primary" disabled={busy||loading||Boolean(action)}>{tr('register')}</button>
    </form>
    <h4>{tr('registered')}</h4>{rows.length===0&&<p>{tr('none')}</p>}
    {rows.map(r=><article key={r.id} className="rounded-lg border border-gray-200 dark:border-gray-700 p-3 break-words space-y-1">
      <p><strong>{r.name}</strong> · {r.id} · {tr(r.state)} · {tr(r.source)}</p>
      <p>{tr('cashierId')}: {r.cashierId}</p><p>{tr('participantId')}: {r.participantId}</p>
      <p>{tr(r.paired?'paired':'unpaired')} · {tr(r.refund?'refundEnabled':'refundDisabled')}</p>
      {Object.entries(r.reserve||{}).map(([c,v])=><p key={c}>{c} · {tr('ticket')}: {v.ticket} · {tr('day')}: {v.day}</p>)}
      {r.pendingReservations>0&&<p role="status">{tr('pendingReservations')}: {r.pendingReservations}</p>}
      {r.state==='active'&&<div className="flex flex-wrap gap-2">
        {(r.source==='environment'?['adopt','revoke']:['pair',...(r.paired?['unpair']:[]),'revoke']).map(a=><button type="button" key={a} className="ca-secondary" disabled={loading||busy||Boolean(action)} onClick={()=>begin({action:a,id:r.id,revision:r.revision})}>{tr(a)}</button>)}
      </div>}
    </article>)}
    {cursor&&<button type="button" className="ca-secondary" disabled={busy||loading||Boolean(action)} onClick={()=>load(cursor)}>{tr('more')}</button>}
    </>}
    {action&&<form className="rounded-lg border p-3 space-y-2" onSubmit={submit} aria-label={tr('confirm')}>
      <h4>{tr('confirm')}: {tr(action.action)} · {action.id}</h4>
      {action.action==='revoke'&&<p role="alert">{tr('revokeWarning')}</p>}
      {action.action==='pair'&&<><p>{tr('pairHelp')}</p><label className="block">{tr('hash')}<input className="ca-field block w-full" type="password" autoComplete="off" required pattern="[a-f0-9]{64}" maxLength={64} value={digest} onChange={e=>setDigest(e.target.value)} data-track-private/></label></>}
      <label className="block">{tr('password')}<input className="ca-field block w-full" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} data-track-private/></label>
      <label className="block">{tr('totp')}<input className="ca-field block w-full" inputMode="numeric" type="password" autoComplete="one-time-code" required pattern="[0-9]{6,8}" maxLength={8} value={totp} onChange={e=>setTotp(e.target.value)} data-track-private/></label>
      <button type="submit" className="ca-primary" disabled={busy}>{tr('confirm')}</button>
      <button type="button" className="ca-secondary" disabled={busy} onClick={()=>{setAction(null);setPassword('');setTotp('');setDigest('');}}>{tr('cancel')}</button>
    </form>}
  </section>;
}
