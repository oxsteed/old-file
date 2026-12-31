import React,{useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import {useAuth} from '../../hooks/useAuth';
import api from '../../api/axios';
import {assistedCopy} from './printAssistedCopy';

const base='/oxsteed-credit/printed/assisted';
const valid=result=>typeof result?.enabled==='boolean'&&Array.isArray(result.stations)&&Array.isArray(result.sessions)&&Array.isArray(result.editions);
const fields=form=>Object.fromEntries(new FormData(form));
function Reauth({t}){
  return <>
    <label>{t.password}<input name="currentPassword" type="password" autoComplete="current-password" maxLength={1024}/></label>
    <label>{t.otp}<input name="totpCode" type="password" inputMode="numeric" autoComplete="one-time-code" maxLength={8}/></label>
  </>;
}
export default function PrintedCreditAssisted({initial='holder',onEditionChanged}){
  const {user,logout}=useAuth(),{i18n}=useTranslation();
  return user?.id&&initial!=='merchant'?<Assistance key={user.id+':'+initial} {...{initial,logout,onEditionChanged}} t={assistedCopy(i18n.language)}/>:null;
}
function Assistance({initial,logout,onEditionChanged,t}){
  const operator=initial==='station';
  const [data,setData]=useState(null),[hidden,setHidden]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(false),[message,setMessage]=useState(''),
    [station,setStation]=useState(''),[purpose,setPurpose]=useState('enrollment'),[code,setCode]=useState(''),
    [review,setReview]=useState(null),[invitation,setInvitation]=useState(null),[selected,setSelected]=useState({});
  const epoch=useRef(0),locked=useRef(false);
  const read=async()=>{
    if(locked.current)return;
    const n=++epoch.current;setBusy(true);setError(false);setInvitation(null);setReview(null);
    try{
      const res=await api.get(base);if(n!==epoch.current)return;
      if(!valid(res.data))throw Error('invalid response');
      setData(res.data);setStation(old=>res.data.stations.some(s=>s.id===old)?old:res.data.stations[0]?.id||'');
    }catch(e){if(n===epoch.current){if(e?.response?.status===404)setHidden(true);else setError(true);}}
    finally{if(n===epoch.current)setBusy(false);}
  };
  useEffect(()=>{read();return()=>{epoch.current+=1;locked.current=false;};},[]);
  const mutate=async(path,body,form)=>{
    if(locked.current||busy||error)return;
    const n=++epoch.current;locked.current=true;setBusy(true);setMessage('');setInvitation(null);
    // Credentials exist only in form submission and transient request;
    // never in persistent browser storage or an operator's session.
    for(const name of ['currentPassword','totpCode'])if(form?.elements.namedItem(name))form.elements.namedItem(name).value='';
    try {
      const res=await api.post(base+path,body);
      if(n!==epoch.current)return;
      if(path==='/review'){
        if(!res.data?.review?.id||typeof res.data.review.station!=='string'||!['enrollment','lost_card'].includes(res.data.review.purpose))throw Error('invalid response');
        setReview(res.data.review);return;
      }
      if(!res.data?.session?.id)throw Error('invalid response');
      if(path==='/start'){
        if(!/^[A-F0-9]{8}(?:-[A-F0-9]{8}){3}$/.test(res.data?.code||''))throw Error('invalid response');
        setInvitation({code:res.data.code,expiresAt:res.data.session.expiresAt});
      }
      if(path==='/claim'){setReview(null);setCode('');}
      if(path==='/retire-lost'){setMessage(t.retiredNotice);onEditionChanged?.();}
      const fresh=await api.get(base);if(n!==epoch.current)return;
      if(!valid(fresh.data))throw Error('invalid response');
      setData(fresh.data);
    }catch(e){if(n===epoch.current)setMessage({
      credit_print_assisted_identity:t.identity,credit_print_eligibility:t.identity,
      credit_print_assisted_activation_required:t.activationRequired,credit_print_assisted_retire_first:t.retireFirst,
      credit_print_assisted_unavailable:t.unavailable,credit_print_assisted_station:t.stationUnavailable,
      credit_print_assisted_review:t.reviewRequired,reauth_invalid:t.reauthInvalid,
      reauth_password_required:t.password,reauth_totp_required:t.otp,reauth_unavailable:t.reauthUnavailable,
    }[e?.response?.data?.code]||t.error);}
    finally{if(n===epoch.current){locked.current=false;setBusy(false);}}
  };
  if(hidden||(!error&&data&&!data.enabled&&!data.sessions.length))return null;
  const role=operator?'operator':'holder';
  const sessions=data?.sessions.filter(s=>s.role===role)||[];
  const current=data?.enabled&&!error;
  return <section className="pc" aria-label={t.title} data-track-private>
    <h2>{t.title}</h2>
    <p>{t.intro}</p>
    {error&&<p role="alert">{t.error}</p>}
    {message&&<p role="status">{message}</p>}
    {busy&&<p role="status">{t.loading}</p>}
    <button type="button" disabled={busy} onClick={read}>{t.reload}</button>
    {data&&!data.enabled&&<p>{t.paused}</p>}
    {current&&operator&&data.stations.length>0&&<>
      <form onSubmit={e=>{e.preventDefault();mutate('/start',{...fields(e.currentTarget),stationId:station,purpose},e.currentTarget);}}>
        <h3>{t.operator}</h3><p>{t.operatorHelp}</p>
        <label>{t.station}<select aria-label={t.station} value={station} onChange={e=>setStation(e.target.value)} disabled={busy} required>
          {data.stations.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}</select></label>
        <label>{t.purpose}<select aria-label={t.purpose} value={purpose} onChange={e=>setPurpose(e.target.value)} disabled={busy}>
          <option value="enrollment">{t.enrollment}</option><option value="lost_card">{t.lost_card}</option></select></label>
        <Reauth t={t}/><button disabled={busy||!station}>{t.invite}</button>
      </form>
      {invitation&&<div role="status"><p>{t.inviteHelp}</p><strong><bdi>{invitation.code}</bdi></strong>
        <p>{t.expires} {new Date(invitation.expiresAt).toLocaleTimeString()}</p>
        <button type="button" onClick={()=>setInvitation(null)}>{t.hide}</button></div>}
    </>}
    {current&&!operator&&<>
      <form onSubmit={e=>{e.preventDefault();const f=e.currentTarget,x=fields(f);
        review?mutate('/claim',{...x,code,reviewId:review.id,consent:x.consent==='on'},f):mutate('/review',{code},f);}}>
        <h3>{t.holder}</h3><p>{t.privateHelp} <Link to="/verify">{t.verify}</Link></p>
        <p>{t.accountRecovery} <Link to="/login">{t.signIn}</Link> <Link to="/join">{t.join}</Link></p>
        <label>{t.code}<input name="code" value={code} onChange={e=>{setCode(e.target.value);setReview(null);}} maxLength={35} dir="ltr" spellCheck={false} autoComplete="off" required disabled={busy}/></label>
        {review&&<>
          <p role="status">{t.station}: <bdi>{review.station}</bdi> · {t[review.purpose]}</p>
          <label><input key={review.id} type="checkbox" name="consent" required disabled={busy}/> {t.consent}</label>
          <Reauth t={t}/>
        </>}
        <button disabled={busy||!code.trim()}>{review?t.accept:t.review}</button>
      </form>
    </>}
    {!!data&&<div><h3>{t.sessions}</h3>
      {!sessions.length&&<p>{t.empty}</p>}
      {sessions.map(s=>{
        const choices=data.editions.filter(e=>s.state==='claimed'&&s.purpose==='lost_card'||(e.station_id===s.stationId&&e.state==='active'));
        const edition=selected[s.id]||'';
        const retire=s.purpose==='lost_card'&&s.state==='claimed';
        const action=current&&!operator&&['claimed','retired'].includes(s.state);
        return <article key={s.id}>
          <p><strong>{t[s.purpose]}</strong> · {t[s.state]} {s.stationName&&<> · <bdi>{s.stationName}</bdi></>}</p>
          <p>{t.expires} {new Date(s.expiresAt).toLocaleTimeString()}</p>
          {action&&<>
            <p>{retire?t.lostHelp:t.completeHelp}</p>
            {!retire&&<Link to="/oxsteed-credit/cards">{t.cards}</Link>}
            {choices.length>0&&<form onSubmit={e=>{e.preventDefault();const f=e.currentTarget,x=fields(f);
              mutate(retire?'/retire-lost':'/complete',{...x,id:s.id,editionId:edition,confirmLost:x.confirmLost==='on'},f);}}>
              <label>{t.chooseEdition}<select aria-label={t.chooseEdition} required value={edition} onChange={e=>setSelected(prev=>({...prev,[s.id]:e.target.value}))} disabled={busy}>
                <option value="">—</option>{choices.map(e=><option key={e.id} value={e.id}>•••• {e.last4} · V{e.version}</option>)}</select></label>
              {retire&&<><label><input type="checkbox" name="confirmLost" required disabled={busy}/> {t.confirmLost}</label><Reauth t={t}/></>}
              <button disabled={busy||!choices.some(e=>e.id===edition)}>{retire?t.revokeCard:t.complete}</button>
            </form>}
          </>}
          {operator&&s.state==='claimed'&&<p>{t.operatorPending}</p>}
          {!error&&['pending','claimed','retired','completed'].includes(s.state)&&<button disabled={busy} type="button" onClick={()=>mutate('/revoke',{id:s.id})}>{t.revoke}</button>}
        </article>;
      })}
    </div>}
    {current&&<><p>{t.logoutHelp}</p><button disabled={busy} type="button" onClick={async()=>{setCode('');setReview(null);setInvitation(null);await logout?.();}}>{t.logout}</button></>}
  </section>;
}
