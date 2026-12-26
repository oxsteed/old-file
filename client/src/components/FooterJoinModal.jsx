// Lazy-loaded by Footer. Shared footer markup/launch behavior stays intact.
import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, X, Clock3 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { redeemVortexToken } from '../api/businesses';
import { previewVortexCode, redeemVortexCode } from '../api/vortex';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { stashJoinTeamAfterLogin, joinTeamLoginHref } from '../utils/joinTeam';
import { stashPendingTeamCode, consumePendingTeamCode } from '../utils/accountAuthExperience';
import '../styles/AccountExperience.css';
import '../styles/AccountAuthExperience.css';

const PRIMARY='ox-account-action ox-account-action--primary';
const SECONDARY='ox-account-action ox-account-action--secondary';
const KNOWN_ROLES=['owner','manager','representative','employee','support_agent'];
const validToken=value=>/^[a-f0-9]{64}$/i.test(value.trim());

export default function VortexModal({onClose,initialToken=''}) {
  const {user}=useAuth();
  // A preview or success belongs only to this signed-in actor and token flow.
  return <TeamCodeDialog key={JSON.stringify([user?.id??null,initialToken])} user={user} onClose={onClose} initialToken={initialToken}/>;
}

function TeamCodeDialog({user,onClose,initialToken}) {
  const {t}=useTranslation();
  const navigate=useNavigate();
  const [tab,setTab]=useState(initialToken?'token':'code');
  const [token,setToken]=useState(initialToken);
  const [code,setCode]=useState('');
  const prefillRead=useRef(false);
  useEffect(()=>{if(user&&!initialToken&&!prefillRead.current){prefillRead.current=true;const pending=consumePendingTeamCode();if(pending)setCode(pending);}},[user,initialToken]);
  const [preview,setPreview]=useState(null);
  const [result,setResult]=useState(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState('');
  const lock=useRef('');
  const mounted=useRef(false);
  const dialog=useRef(null);
  const overlay=useRef(null);
  const codeTab=useRef(null);
  const tokenTab=useRef(null);
  const closeRef=useRef(onClose);
  closeRef.current=onClose;

  const close=()=>{
    // A committed membership request must finish its short network action
    // before dismissing. Checking a code is read-only and can be dismissed.
    if(lock.current==='redeem')return;
    closeRef.current();
  };

  useLayoutEffect(()=>{
    mounted.current=true;
    const previous=document.activeElement;
    const overflow=document.body.style.overflow;
    document.body.style.overflow='hidden';
    dialog.current?.focus();
    const visual=window.visualViewport;
    const update=()=>{
      if(!overlay.current)return;
      overlay.current.style.setProperty('--account-dialog-height',visual?`${visual.height}px`:'100dvh');
      overlay.current.style.setProperty('--account-dialog-top',visual?`${visual.offsetTop}px`:'0px');
    };
    update();visual?.addEventListener('resize',update);visual?.addEventListener('scroll',update);
    const keydown=event=>{
      if(event.key==='Escape'){event.preventDefault();close();return;}
      if(event.key!=='Tab')return;
      const items=Array.from(dialog.current?.querySelectorAll('input:not(:disabled),button:not(:disabled),a[href],[tabindex="0"]')||[])
        .filter(element=>element.tabIndex>=0&&element.getClientRects().length);
      const first=items[0],last=items.at(-1);
      if(!first){event.preventDefault();return;}
      if(event.shiftKey&&(document.activeElement===first||document.activeElement===dialog.current||!dialog.current?.contains(document.activeElement))){event.preventDefault();last.focus();}
      else if(!event.shiftKey&&(document.activeElement===last||!dialog.current?.contains(document.activeElement))){event.preventDefault();first.focus();}
    };
    document.addEventListener('keydown',keydown);
    return()=>{
      mounted.current=false;
      visual?.removeEventListener('resize',update);visual?.removeEventListener('scroll',update);
      document.removeEventListener('keydown',keydown);document.body.style.overflow=overflow;
      if(previous?.isConnected)previous.focus();
    };
  },[]);
  useEffect(()=>{if(result||preview)dialog.current?.focus();},[result,preview]);

  const roleLabel=role=>KNOWN_ROLES.includes(role)?t(`vortex.roles.${role}`):t('footer.vortexRoleUnavailable');
  const chooseTab=next=>{
    if(lock.current)return;
    setTab(next);setError('');setPreview(null);
  };
  const tabKey=event=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)||lock.current)return;
    event.preventDefault();
    const next=event.key==='Home'?'code':event.key==='End'?'token':tab==='code'?'token':'code';
    chooseTab(next);(next==='code'?codeTab:tokenTab).current?.focus();
  };
  function goToLogin(){
    if(lock.current)return;
    if(tab==='token'&&validToken(token)){
      try{sessionStorage.setItem('oxs:vortexToken',token.trim());}catch{/* Optional */}
    }else if(tab==='code'&&code.trim())stashPendingTeamCode(code.trim());
    // Existing Footer consumes this flag after auth and reopens this modal.
    // Short code storage is consumed only here; the old token contract stays.
    stashJoinTeamAfterLogin();
    onClose();navigate(joinTeamLoginHref('/'));
  }
  const perform=async(method)=>{
    if(lock.current||!mounted.current)return;
    if(!user){goToLogin();return;}
    const actorEpoch=currentAuthEpoch();
    const current=()=>mounted.current&&isCurrentAuthEpoch(actorEpoch);
    const raw=tab==='token'?token.trim():code.trim().toUpperCase();
    if(tab==='token'&&!validToken(raw)){setError(t('footer.vortexTokenError'));return;}
    if(tab==='code'&&!raw){setError(t('footer.vortexCodeError'));return;}
    if(method==='redeem'&&tab==='code'&&(!preview||preview.code!==raw)){setPreview(null);setError(t('vortex.previewFailed'));return;}
    lock.current=method;setBusy(method);setError('');
    try{
      if(method==='preview'){
        const data=await previewVortexCode(raw);
        if(!current())return;
        if(!data||typeof data.business_name!=='string'||!data.business_name.trim()||!KNOWN_ROLES.includes(data.role))throw new Error('Preview unavailable');
        setPreview({...data,code:raw});
      }else if(tab==='code'){
        const data=await redeemVortexCode(raw);
        if(!current())return;
        if(!data||!['active','pending'].includes(data.status))throw new Error('Membership state unconfirmed');
        setResult({kind:'code',status:data.status,name:data.business_name||preview.business_name});
        setCode('');setPreview(null);
      }else{
        const data=await redeemVortexToken(raw);
        if(!current())return;
        if(!data||typeof data.business_name!=='string')throw new Error('Membership state unconfirmed');
        setResult({kind:'token',name:data.business_name,role:data.role});
        setToken('');
      }
    }catch(err){
      if(current()){
        // Invalid/revoked/exhausted codes share the server's generic
        // unavailable outcome. Do not expose raw server text or reason.
        setError(t(method==='preview'?'vortex.previewFailed':tab==='code'?'vortex.redeemFailed':'footer.vortexRedeemFailed'));
      }
    }finally{lock.current='';if(current())setBusy('');}
  };
  const submit=event=>{event.preventDefault();perform(tab==='token'?'redeem':'preview');};
  return <div ref={overlay} className="account-team-overlay" onClick={event=>{if(event.target===event.currentTarget)close();}}>
    <section ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="account-team-title" aria-busy={Boolean(busy)} className="ox-account-panel account-team-dialog" data-track-private>
      <header className="account-team-header">
        <h2 id="account-team-title" className="ox-account-section-title">{t('footer.vortexTitle')}</h2>
        <button type="button" className={SECONDARY} disabled={busy==='redeem'} onClick={close} aria-label={t('common.close')}><X size={20} aria-hidden="true"/></button>
      </header>
      {!result&&<>
        <div className="account-team-tabs" role="tablist" aria-label={t('footer.vortexTitle')}>
          <button ref={codeTab} type="button" id="account-team-code-tab" role="tab" aria-selected={tab==='code'} aria-controls="account-team-tabpanel" tabIndex={tab==='code'?0:-1} disabled={Boolean(busy)}
            onKeyDown={tabKey} onClick={()=>chooseTab('code')} className={SECONDARY} data-track="ui.618acf1427.4">{t('footer.vortexTabCode')}</button>
          <button ref={tokenTab} type="button" id="account-team-token-tab" role="tab" aria-selected={tab==='token'} aria-controls="account-team-tabpanel" tabIndex={tab==='token'?0:-1} disabled={Boolean(busy)}
            onKeyDown={tabKey} onClick={()=>chooseTab('token')} className={SECONDARY} data-track="ui.618acf1427.5">{t('footer.vortexTabToken')}</button>
        </div>
        {!user&&<p className="account-auth-help-panel">{t('footer.vortexSignInHint')}</p>}
        <div id="account-team-tabpanel" role="tabpanel" aria-labelledby={tab==='code'?'account-team-code-tab':'account-team-token-tab'} className="account-team-body">
          {tab==='code'&&preview?<>
            <section className="account-team-preview">
              <p className="account-auth-help">{t('vortex.previewLabel')}</p>
              <h3 dir="auto">{preview.business_name}</h3>
              <p>{t('footer.vortexRole',{role:roleLabel(preview.role)})}</p>
              {preview.requires_approval&&<p className="account-auth-help">{t('vortex.previewRequiresApproval')}</p>}
            </section>
            {error&&<p role="alert" className="account-auth-notice account-auth-error">{error}</p>}
            <div className="ox-account-actions account-team-actions">
              <button type="button" className={SECONDARY} disabled={Boolean(busy)} onClick={()=>{setPreview(null);setError('');}} data-track="ui.618acf1427.10">{t('footer.vortexCancel')}</button>
              <button type="button" className={PRIMARY} disabled={Boolean(busy)} onClick={()=>perform('redeem')} data-track="ui.618acf1427.11">{t(busy?'footer.vortexJoining':'vortex.confirmJoin')}</button>
            </div>
          </>:<form onSubmit={submit} data-track={tab==='code'?'ui.618acf1427.7':undefined}>
            <p className="account-auth-help">{t(tab==='code'?'footer.vortexCodeDesc':'footer.vortexTokenDesc')}</p>
            <label className="account-auth-field">{t(tab==='code'?'footer.vortexTabCode':'footer.vortexTabToken')}
              <input type="text" value={tab==='code'?code:token} onChange={event=>{
                if(tab==='code'){setCode(event.target.value.toUpperCase());setPreview(null);}else setToken(event.target.value);
                setError('');
              }} aria-label={t(tab==='code'?'footer.vortexTabCode':'footer.vortexTabToken')} placeholder={t(tab==='code'?'footer.vortexCodePlaceholder':'footer.vortexPlaceholder')}
                maxLength={tab==='code'?32:64} disabled={Boolean(busy)} className="ox-account-control account-team-input" dir="ltr" autoComplete="off" spellCheck={false} autoCapitalize={tab==='code'?'characters':'none'}/>
            </label>
            {tab==='token'&&<p className="account-auth-help">{t('footer.vortexChars',{count:token.length})}</p>}
            {error&&<p role="alert" className="account-auth-notice account-auth-error">{error}</p>}
            <div className="ox-account-actions account-team-actions">
              {tab==='code'?<button type="button" className={SECONDARY} onClick={close} data-track="ui.618acf1427.8">{t('footer.vortexCancel')}</button>
                :<button type="button" className={SECONDARY} disabled={busy==='redeem'} onClick={close} data-track="ui.618acf1427.12">{t('footer.vortexCancel')}</button>}
              {tab==='code'?<button type="submit" className={PRIMARY} disabled={Boolean(busy)||!code.trim()} data-track="ui.618acf1427.9">
                {t(busy?'vortex.checking':user?'vortex.checkCode':'footer.vortexContinueToLogin')}</button>
              :<button type="submit" className={PRIMARY} disabled={Boolean(busy)||!validToken(token)} data-track="ui.618acf1427.13">
                {t(busy?'footer.vortexJoining':user?'footer.vortexJoin':'footer.vortexContinueToLogin')}</button>}
            </div>
          </form>}
        </div>
      </>}
      {result&&<div role="status" className="account-team-result">
        {result.status==='pending'?<Clock3 size={38} aria-hidden="true"/>:<CheckCircle2 size={38} aria-hidden="true"/>}
        <h3>{result.kind==='token'?t('footer.vortexSuccess',{name:result.name}):result.status==='active'?t('footer.vortexCodeRedeemed',{name:result.name}):t('footer.vortexCodePending')}</h3>
        {result.kind==='token'&&<p>{t('footer.vortexRole',{role:roleLabel(result.role)})}</p>}
        {result.kind==='code'?<button type="button" className={PRIMARY} onClick={close} data-track="ui.618acf1427.6">{t('footer.vortexContinue')}</button>
          :<button type="button" className={PRIMARY} onClick={close} data-track="ui.618acf1427.14">{t('footer.vortexContinue')}</button>}
      </div>}
    </section>
  </div>;
}
