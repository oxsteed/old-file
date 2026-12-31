import React,{useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Link} from 'react-router-dom';
import api from '../../api/axios';
import {useAuth} from '../../context/AuthContext';
import SectionLoadError from '../../components/SectionLoadError';

const ROOT='/parcels/mail/assisted';
const valid=data=>typeof data?.enabled==='boolean'&&Array.isArray(data.stations)&&Array.isArray(data.sessions);
const validCode=code=>typeof code==='string'&&/^[0-9A-F]{8}(?:-[0-9A-F]{8}){3}$/.test(code);
export default function MailAssisted(){
  const {user,logout}=useAuth();
  return <Assistance key={user?.id||'anonymous'} logout={logout}/>;
}
function Assistance({logout}){
  const {t}=useTranslation(), tx=(key,args)=>t('oxsteedMailAssisted.'+key,args);
  const [data,setData]=useState(null),[error,setError]=useState(false),[actionError,setActionError]=useState(''),
    [busy,setBusy]=useState(false),[station,setStation]=useState(''),[purpose,setPurpose]=useState('enrollment'),
    [trackingCode,setTracking]=useState(''),[claimCode,setClaim]=useState(''),[consent,setConsent]=useState(false),
    [password,setPassword]=useState(''),[totp,setTotp]=useState(''),[invitation,setInvitation]=useState(null),
    [pin,setPin]=useState(null),[review,setReview]=useState(null);
  const epoch=useRef(0),inFlight=useRef(false);
  async function read(){
    const seq=++epoch.current;
    setBusy(true);setError(false);setInvitation(null);setPin(null);setReview(null);setConsent(false);
    try{const res=await api.get(ROOT);if(seq!==epoch.current)return;
      if(!valid(res.data))throw Error('Invalid response');
      setData(res.data);
      setStation(s=>res.data.stations.some(row=>row.id===s)?s:(res.data.stations[0]?.id||''));
    }catch{if(seq===epoch.current)setError(true);}
    finally{if(seq===epoch.current)setBusy(false);}
  }
  useEffect(()=>{read();return()=>{epoch.current+=1;inFlight.current=false;};},[]);
  const act=async(path,body,kind)=>{
    if(inFlight.current||busy||error)return;
    inFlight.current=true;const seq=++epoch.current;
    setBusy(true);setActionError('');setInvitation(null);setPin(null);
    setPassword('');setTotp('');
    try{
      const res=await api.post(ROOT+path,body);
      if(seq!==epoch.current)return;
      if(kind==='start'){
        if(!validCode(res.data?.claimCode))throw Error('Invalid response');
        setInvitation({code:res.data.claimCode,expiry:res.data.session?.expiresAt});
        setTracking('');
      }else if(kind==='review'){
        if(!res.data?.review?.id||typeof res.data.review.stationName!=='string'||!['pickup','enrollment'].includes(res.data.review.purpose))throw Error('Invalid response');
        setReview(res.data.review);setConsent(false);
        return;
      }else if(kind==='pin'){
        if(!/^\d{6}$/.test(String(res.data?.pickupCode||'')))throw Error('Invalid response');
        setPin({code:String(res.data.pickupCode),trackingCode:res.data.trackingCode});
      }else if(!res.data?.session?.id){throw Error('Invalid response');}
      if(kind==='claim'){setClaim('');setConsent(false);setReview(null);}
      const fresh=await api.get(ROOT);
      if(seq!==epoch.current)return;
      if(!valid(fresh.data))throw Error('Invalid response');
      setData(fresh.data);
    }catch(e){if(seq!==epoch.current)return;
      const code=e?.response?.data?.code;
      setActionError({
        mail_assisted_verification_required:'verifyRequired',mail_assisted_box_required:'boxRequired',
        mail_assisted_unavailable:'unavailable',mail_assisted_consent_required:'consentRequired',mail_assisted_review_required:'reviewRequired',
        mail_capability_unavailable:'paused',reauth_password_required:'passwordRequired',
        reauth_totp_required:'totpRequired',reauth_invalid:'reauthInvalid',reauth_unavailable:'reauthUnavailable',
      }[code]||'actionFailed');
    }finally{if(seq===epoch.current){inFlight.current=false;setBusy(false);}}
  };
  return <section id="mail-assisted" className="verify-card logistics-panel" aria-labelledby="mail-assisted-heading" data-track-private>
    <h2 id="mail-assisted-heading" className="logistics-section">{tx('title')}</h2>
    <p>{tx('intro')}</p>
    {error&&<SectionLoadError onRetry={read}/>}
    {data&&!data.enabled&&<p role="status">{tx('paused')}</p>}
    {actionError&&<p role="alert">{tx(actionError)}</p>}
    {busy&&<p role="status">{t('common.loading')}</p>}
    {data?.enabled&&!error&&<>
      {data.stations.length>0&&<form className="verify-form" onSubmit={e=>{e.preventDefault();act('/sessions',{stationId:station,purpose,...(purpose==='pickup'?{trackingCode}: {})},'start');}}>
        <h3>{tx('stationHeading')}</h3>
        <p>{tx('stationInstructions')}</p>
        <label>{tx('station')}<select aria-label={tx('station')} disabled={busy} required value={station} onChange={e=>setStation(e.target.value)}>
          {data.stations.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>{tx('purpose')}<select aria-label={tx('purpose')} disabled={busy} value={purpose} onChange={e=>{setPurpose(e.target.value);setTracking('');}}>
          <option value="enrollment">{tx('enrollment')}</option><option value="pickup">{tx('pickup')}</option>
        </select></label>
        {purpose==='pickup'&&<label>{tx('trackingCode')}<input required maxLength={24} autoComplete="off" dir="ltr" disabled={busy} value={trackingCode} onChange={e=>setTracking(e.target.value)}/></label>}
        <button disabled={busy||!station||(purpose==='pickup'&&!trackingCode.trim())} type="submit">{tx('start')}</button>
      </form>}
      {invitation&&<div role="status" data-track-private>
        <p>{tx('invitationInstructions')}</p><p><strong><bdi>{invitation.code}</bdi></strong></p>
        <p>{tx('expiry',{date:new Date(invitation.expiry).toLocaleTimeString()})}</p>
        <button type="button" onClick={()=>setInvitation(null)}>{tx('hideCode')}</button>
      </div>}
      <form className="verify-form" onSubmit={e=>{e.preventDefault();review?act('/claim',{claimCode,reviewId:review.id,consent,currentPassword:password,totpCode:totp},'claim'):act('/review',{claimCode},'review');}}>
        <h3>{tx('recipientHeading')}</h3>
        <p>{tx('privateDevice')} <Link to="/verify">{tx('verifyLink')}</Link></p>
        <label>{tx('claimCode')}<input dir="ltr" autoComplete="off" maxLength={35} required value={claimCode} spellCheck={false} disabled={busy} onChange={e=>{setClaim(e.target.value);setReview(null);setConsent(false);setPassword('');setTotp('');}}/></label>
        {review&&<>
        <p role="status">{tx('reviewInvitation',{station:review.stationName,purpose:tx(review.purpose)})}</p>
        <label><input type="checkbox" checked={consent} required disabled={busy} onChange={e=>setConsent(e.target.checked)}/>{tx('consent')}</label>
        <label>{tx('password')}<input type="password" autoComplete="current-password" maxLength={1024} value={password} disabled={busy} onChange={e=>setPassword(e.target.value)}/></label>
        <label>{tx('totp')}<input type="password" autoComplete="one-time-code" inputMode="numeric" maxLength={8} value={totp} disabled={busy} onChange={e=>setTotp(e.target.value)}/></label>
        </>}
        <button disabled={busy||!claimCode.trim()||(!!review&&!consent)} type="submit">{tx(review?'claim':'review')}</button>
      </form>
    </>}
    {data&&<div>
      <h3>{tx('sessions')}</h3>
      <button type="button" disabled={busy} onClick={read}>{t('common.refresh')}</button>
      {!data.sessions.length&&<p>{tx('noSessions')}</p>}
      <ul className="verify-list">
        {data.sessions.map(s=><li key={s.id}>
          <p>{tx(s.purpose)} · {tx(s.role)} · {tx('status_'+s.status)}</p>
          <p>{tx('expiry',{date:new Date(s.expiresAt).toLocaleTimeString()})}</p>
          {data.enabled&&!error&&s.status==='claimed'&&s.role==='recipient'&&s.purpose==='enrollment'&&<>
            <p>{tx('boxInstructions')} <a href="#mail-box">{tx('boxLink')}</a></p>
            <button type="button" disabled={busy} onClick={()=>act('/sessions/'+s.id+'/complete-enrollment',{},'complete')}>{tx('complete')}</button>
          </>}
          {data.enabled&&!error&&s.status==='claimed'&&s.role==='recipient'&&s.purpose==='pickup'&&<>
            <p>{tx('pickupInstructions')} <a href="#parcel-mine">{tx('parcelLink')}</a></p>
            <button type="button" disabled={busy} onClick={()=>act('/sessions/'+s.id+'/pickup-code',{},'pin')}>{tx('issuePin')}</button>
          </>}
          {s.role==='operator'&&s.status==='claimed'&&s.purpose==='pickup'&&<p>{tx('operatorPickup')} <a href="#parcel-mine">{tx('parcelLink')}</a></p>}
          {!error&&['pending','claimed','completed'].includes(s.status)&&<button type="button" disabled={busy} onClick={()=>act('/sessions/'+s.id+'/revoke',{},'revoke')}>{tx('revoke')}</button>}
        </li>)}
      </ul>
      {pin&&<div role="status" data-track-private>
        <p>{tx('privatePin')} <strong><bdi>{pin.code}</bdi></strong></p>
        <p><bdi>{pin.trackingCode}</bdi></p>
        <button type="button" onClick={()=>setPin(null)}>{tx('hideCode')}</button>
      </div>}
    </div>}
    <p>{tx('endSession')}</p>
    <button type="button" disabled={busy} onClick={async()=>{setPassword('');setTotp('');setClaim('');setReview(null);setInvitation(null);setPin(null);await logout();}}>{tx('signOut')}</button>
  </section>;
}
