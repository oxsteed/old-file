import { ensureFullHomepageLocales } from '../i18n/homepageLocaleAccess.mjs';
import { useState, useEffect, useRef, useLayoutEffect } from 'react';
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Eye, EyeOff, ArrowRight, ShieldCheck, KeyRound, Lock } from 'lucide-react';
import { startAuthentication } from '@simplewebauthn/browser';
import { userPasskeyAPI } from '../api/twoFactor';
import { persistSessionPayload } from '../api/auth';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import Footer from '../components/Footer';
import AuthNavbar from '../components/AuthNavbar';
import AuthBrandPanel from '../components/AuthBrandPanel';
import PageMeta from '../components/PageMeta';
import { resolveAuthReturnPath } from '../utils/authReturnPath';
import { diditGateSatisfied } from '../utils/diditGate';
import { isValidSignatureName, loginPrerequisites } from '../shared/loginPrerequisites.js';
import { cleanMfa, validMfa, hasPendingTeamHandoff } from '../utils/accountAuthExperience';
import '../styles/AccountExperience.css';
import '../styles/AccountAuthExperience.css';

const PRIMARY='ox-account-action ox-account-action--primary account-action-full';
const SECONDARY='ox-account-action ox-account-action--secondary account-action-full';

function errorKey(err,method){
  const status=err?.response?.status;
  const code=err?.response?.data?.code;
  if(code==='signature_name_mismatch')return 'login.signatureNameMismatch';
  if(status===429)return 'login.tryLater';
  if(status===423)return 'login.accountLocked';
  if(status===403)return 'login.accountUnavailable';
  if(method==='mfa'){
    if(err?.response?.data?.error==='Invalid or expired MFA token')return 'login.twoFactorSessionExpired';
    return 'login.twoFactorInvalid';
  }
  if(method==='passkey')return 'login.passkeyFailed';
  if(status===401)return 'login.invalidCredentials';
  return 'errors.loginFailed';
}

export default function Login({ embedded = false, returnTo, staticPreview = false } = {}) {
  useLayoutEffect(() => { if (!embedded) window.__oxFinishPreview?.(); }, [embedded]);
  const [email,setEmail]=useState('');
  const [password,setPassword]=useState('');
  const [showPassword,setShowPassword]=useState(false);
  const [termsAgreed,setTermsAgreed]=useState(false);
  const [signatureName,setSignatureName]=useState('');
  const [rememberMe,setRememberMe]=useState(false);
  const [mfaToken,setMfaToken]=useState(null);
  const [mfaMethod,setMfaMethod]=useState('totp');
  const [twoFactorCode,setTwoFactorCode]=useState('');
  const [busy,setBusy]=useState('');
  const [notice,setNotice]=useState(null);
  const [deferFooter,setDeferFooter]=useState(false);
  const navigating=useRef(false);
  const lock=useRef(false);
  const mounted=useRef(false);
  const emailRef=useRef(null);
  const mfaRef=useRef(null);
  const noticeRef=useRef(null);
  const mfaEpoch=useRef(null);
  const { login, completeTwoFactor, setUser } = useAuth();
  const navigate=useNavigate();
  const location=useLocation();
  const [searchParams]=useSearchParams();
  const {t}=useTranslation();
  const from=resolveAuthReturnPath(returnTo || location.state?.from || searchParams.get('next'));
  const Layout=embedded?'div':'main';

  useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{
    try{
      if(window.sessionStorage.getItem('oxsteed:idle-signout')==='1'){
        window.sessionStorage.removeItem('oxsteed:idle-signout');
        setNotice({kind:'status',key:'login.idleSignout'});
      }
    }catch{/* Optional storage */}
  },[]);
  useEffect(()=>{if(mfaToken)mfaRef.current?.focus();},[mfaToken,mfaMethod]);
  useEffect(()=>{if(notice?.kind==='error')noticeRef.current?.focus();},[notice]);

  const kitchenPairHref=(()=>{
    const rawFrom=location.state?.from;
    const raw=typeof rawFrom==='string'?rawFrom:rawFrom?.pathname;
    const pathname=typeof raw==='string'?raw.split(/[?#]/)[0]:'';
    return pathname.startsWith('/')&&!pathname.startsWith('//')&&pathname.includes('/kitchen/')?`${pathname.replace(/\/+$/,'')}/pair`:null;
  })();

  const canSubmit=loginPrerequisites({ email, password, requirePassword: true, termsAgreed, signatureName }).ok;
  const canPasskey=loginPrerequisites({ email, termsAgreed, signatureName }).ok;
  const passkeySupported=typeof window!=='undefined'&&Boolean(window.PublicKeyCredential);
  const fail=(key)=>{if(mounted.current)setNotice({kind:'error',key});};
  const start=(method)=>{
    if(lock.current||!mounted.current)return false;
    lock.current=true;setBusy(method);setNotice(null);setDeferFooter(hasPendingTeamHandoff());return true;
  };
  const end=()=>{lock.current=false;if(mounted.current){setBusy('');if(!navigating.current)setDeferFooter(false);}};
  const resetTwoFactor=()=>{
    if(lock.current)return;
    setMfaToken(null);mfaEpoch.current=null;setTwoFactorCode('');setMfaMethod('totp');setNotice(null);setPassword('');
  };
  const changeMfaMethod=method=>{
    if(lock.current)return;
    setMfaMethod(method);setTwoFactorCode('');setNotice(null);
  };
  const finishLogin=(result,{hydrate=false}={})=>{
    if(!mounted.current)return;
    if(result?.requiresTwoFactor&&result?.mfaToken){
      setMfaToken(result.mfaToken);mfaEpoch.current=currentAuthEpoch();setTwoFactorCode('');setMfaMethod('totp');setPassword('');return;
    }
    const loggedInUser=result?.user;
    if(!loggedInUser?.id)throw new Error('Missing authenticated session');
    // Password/MFA already hydrated the canonical session in AuthContext;
    // only the direct passkey API needs this explicit trusted handoff.
    if(hydrate){persistSessionPayload(result);setUser(loggedInUser);}
    navigating.current=true;
    setPassword('');setSignatureName('');setTwoFactorCode('');setMfaToken(null);
    const legacyHelperAccount=['helper','helper_pro','broker'].includes(loggedInUser.role);
    if(legacyHelperAccount&&loggedInUser.email_verified&&!diditGateSatisfied(loggedInUser)){
      toast.success(t('login.verifyIdentityToast'));
      navigate(`/verify-identity?returnTo=${encodeURIComponent(from)}`,{replace:true});return;
    }
    toast.success(t('login.welcomeBackToast'));navigate(from, { replace: true });
  };

  const handlePasskeySignIn=async()=>{
    if(!canPasskey||!passkeySupported||mfaToken||!emailRef.current?.reportValidity()||!start('passkey'))return;
    const epoch=currentAuthEpoch();
    try{
      const {data}=await userPasskeyAPI.authenticationOptions(email.trim());
      if(!mounted.current||!isCurrentAuthEpoch(epoch))return;
      if(!data?.token||!data?.options)throw new Error('Passkey challenge unavailable');
      const response=await startAuthentication({optionsJSON:data.options});
      if(!mounted.current||!isCurrentAuthEpoch(epoch))return;
      await ensureFullHomepageLocales();
      if(!mounted.current||!isCurrentAuthEpoch(epoch))return;
      const result=await userPasskeyAPI.verifyAuthentication(data.token,response,{termsAgreed:true,agreementName:signatureName.trim()});
      if(!mounted.current||(result?.config?._authEpoch!=null&&!isCurrentAuthEpoch(result.config._authEpoch)))return;
      finishLogin(result?.data||result,{hydrate:true});
    }catch(err){
      if(err?.name==='NotAllowedError'){if(mounted.current)setNotice({kind:'status',key:'login.passkeyCancelled'});}
      else fail(errorKey(err,'passkey'));
    }finally{end();}
  };
  const handleSubmit=async(event)=>{
    event.preventDefault();
    if(!canSubmit||mfaToken||!start('password'))return;
    const epoch=currentAuthEpoch();
    try{
      await ensureFullHomepageLocales();
      if(!mounted.current||!isCurrentAuthEpoch(epoch))return;
      const result=await login({email:email.trim(),password,termsAgreed:true,agreementName:signatureName.trim(),rememberMe});
      if(mounted.current)finishLogin(result);
    }catch(err){fail(errorKey(err,'password'));}
    finally{end();}
  };
  const handleTwoFactorSubmit=async(event)=>{
    event.preventDefault();
    if(!mfaToken||!isCurrentAuthEpoch(mfaEpoch.current)){
      resetTwoFactor();fail('login.twoFactorSessionExpired');return;
    }
    if(!validMfa(twoFactorCode,mfaMethod)||!start('mfa'))return;
    try{
      await ensureFullHomepageLocales();
      if(!mounted.current||!isCurrentAuthEpoch(mfaEpoch.current))return;
      const result=await completeTwoFactor({mfaToken,token:twoFactorCode,isBackupCode:mfaMethod==='backup'});
      if(mounted.current)finishLogin(result);
    }catch(err){
      if(mounted.current){
        // The credential endpoint legitimately advances the transport
        // epoch; retry the same challenge only after its completed error,
        // never an unrelated challenge carried into a new session.
        if(err?.response?.data?.error==='Invalid or expired MFA token'||err?.code==='AUTH_SESSION_CHANGED'||(err?.config?._authEpoch!=null&&!isCurrentAuthEpoch(err.config._authEpoch))){
          setMfaToken(null);mfaEpoch.current=null;setPassword('');
          fail('login.twoFactorSessionExpired');
        }else{
          mfaEpoch.current=currentAuthEpoch();fail(errorKey(err,'mfa'));
        }
        setTwoFactorCode('');
      }
    }finally{end();}
  };
  const edited=setter=>event=>{setter(event.target.value);setNotice(null);};
  return <div className={`account-login-page ${embedded?'media-auth-content':'min-h-screen'}`}>
    {!embedded&&<PageMeta title={t('login.title')} description={t('login.subtitle')} url="https://oxsteed.com/login"/>}
    <AuthNavbar cta={{to:'/join',label:t('login.joinOxSteed')}}/>
    <Layout className="account-login-layout">
      <AuthBrandPanel/>
      <div className="auth-form-panel account-login-form-panel">
        <section className="account-login-card w-full max-w-[520px]" aria-labelledby="account-login-title">
          <header className="account-login-heading">
            <h1 id="account-login-title" className="ox-account-heading">{mfaToken?t('login.twoFactorTitle'):t('login.title')}</h1>
            <p className="ox-account-lead">{mfaToken?t('login.twoFactorSubtitle'):t('login.subtitle')}</p>
          </header>
          {notice&&<p ref={noticeRef} tabIndex={notice.kind==='error'?-1:undefined} role={notice.kind==='error'?'alert':'status'} className={`account-auth-notice ${notice.kind==='error'?'account-auth-error':''}`}>{t(notice.key)}</p>}
          <form onSubmit={mfaToken?handleTwoFactorSubmit:handleSubmit} className="account-login-form" aria-busy={Boolean(busy)} data-track-private>
            <fieldset disabled={Boolean(busy)} className="account-login-fields">
              {mfaToken?<>
                <div className="account-auth-help-panel"><ShieldCheck size={20} aria-hidden="true"/><p>{t('login.twoFactorHint')}</p></div>
                <div className="account-mfa-choice" role="group" aria-label={t('login.twoFactorCodeLabel')}>
                  <button type="button" className="ox-account-action ox-account-action--secondary" aria-pressed={mfaMethod==='totp'} onClick={()=>changeMfaMethod('totp')} data-track-private>{t('login.authenticatorCode')}</button>
                  <button type="button" className="ox-account-action ox-account-action--secondary" aria-pressed={mfaMethod==='backup'} onClick={()=>changeMfaMethod('backup')} data-track-private>{t('login.backupCode')}</button>
                </div>
                <label htmlFor="two-factor-code" className="account-auth-field">{t(mfaMethod==='backup'?'login.backupCode':'login.twoFactorCodeLabel')}
                  <input ref={mfaRef} id="two-factor-code" type="text" required value={twoFactorCode} dir="ltr"
                    onChange={event=>{setTwoFactorCode(cleanMfa(event.target.value,mfaMethod));setNotice(null);}}
                    className="ox-account-control account-code-input" placeholder={t(mfaMethod==='backup'?'login.backupCodePlaceholder':'login.authenticatorPlaceholder')}
                    autoComplete={mfaMethod==='backup'?'off':'one-time-code'} inputMode={mfaMethod==='backup'?'text':'numeric'}
                    autoCapitalize="none" spellCheck={false} maxLength={mfaMethod==='backup'?8:6}/>
                </label>
                <button type="submit" disabled={Boolean(busy)||!validMfa(twoFactorCode,mfaMethod)} className={PRIMARY} data-track-private>{t(busy==='mfa'?'common.loading':'login.twoFactorSubmit')}</button>
                <button type="button" onClick={resetTwoFactor} className={SECONDARY} data-track-private>{t('login.twoFactorBack')}</button>
              </>:<>
                <label className="account-auth-field" htmlFor="email">{t('auth.email')}
                  <input ref={emailRef} id="email" name="email" type="email" required value={email} onChange={edited(setEmail)}
                    className="ox-account-control" placeholder={t('login.emailPlaceholder')} autoComplete="email" autoCapitalize="none" dir="ltr"/>
                </label>
                <div className="account-auth-field">
                  <div className="account-field-heading"><label htmlFor="password">{t('auth.password')}</label><Link className="account-inline-link" to="/forgot-password">{t('auth.forgotPassword')}</Link></div>
                  <div className="account-password-wrap">
                    <input id="password" name="password" type={showPassword?'text':'password'} required value={password} onChange={edited(setPassword)}
                      className="ox-account-control" placeholder={t('login.passwordPlaceholder')} autoComplete="current-password" dir="auto"/>
                    <button type="button" className="account-password-toggle" onClick={()=>setShowPassword(value=>!value)} aria-label={t(showPassword?'login.hidePassword':'login.showPassword')} data-track-private>
                      {showPassword?<EyeOff size={18}/>:<Eye size={18}/>}
                    </button>
                  </div>
                </div>
                <div className="account-agreement-panel" role="group" aria-label={t('login.agreementHeading')}>
                  <h2><Lock size={16} aria-hidden="true"/>{t('login.agreementHeading')}</h2>
                  <label className="account-consent-row" htmlFor="terms-agree">
                    <input id="terms-agree" type="checkbox" checked={termsAgreed} onChange={e=>{setTermsAgreed(e.target.checked);setNotice(null);}} aria-required="true" data-track-private/>
                    <span>{t('login.termsAgreeLabel')}{' '}
                      <Link to="/terms" target="_blank" rel="noopener noreferrer" onClick={e=>e.stopPropagation()}>{t('login.termsLink')}</Link>
                      {' '}{t('login.termsAgreeAnd')}{' '}
                      <Link to="/privacy" target="_blank" rel="noopener noreferrer" onClick={e=>e.stopPropagation()}>{t('login.privacyLink')}</Link>
                    </span>
                  </label>
                  <label htmlFor="signature-name" className="account-auth-field">{t('login.signatureLabel')}
                    <input id="signature-name" type="text" value={signatureName} onChange={edited(setSignatureName)} className="ox-account-control"
                      placeholder={t('login.signaturePlaceholder')} autoComplete="off" spellCheck={false} dir="auto"
                      aria-required="true" aria-invalid={Boolean(signatureName.trim()&&!isValidSignatureName(signatureName))} aria-describedby="signature-hint"/>
                  </label>
                  <p id="signature-hint" className={signatureName.trim()&&!isValidSignatureName(signatureName)?'account-auth-error-text':'account-auth-help'}>
                    {t(signatureName.trim()&&!isValidSignatureName(signatureName)?'login.signatureFullNameRequired':'login.signatureHint')}
                  </p>
                </div>
                <label htmlFor="remember-me" className="account-consent-row account-remember-row">
                  <input id="remember-me" type="checkbox" checked={rememberMe} onChange={e=>setRememberMe(e.target.checked)} data-track-private/>
                  <span>{t('login.rememberMe')}<small>{t('login.rememberPasswordOnly')}</small></span>
                </label>
                <button type="submit" disabled={Boolean(busy)||!canSubmit} className={PRIMARY} data-track-private>{t(busy==='password'?'common.loading':'login.signIn')}<ArrowRight className="account-directional" size={18} aria-hidden="true"/></button>
                <button type="button" onClick={handlePasskeySignIn} disabled={Boolean(busy)||!canPasskey||!passkeySupported} className={SECONDARY} data-track-private>
                  <KeyRound size={18} aria-hidden="true"/>{t(busy==='passkey'?'login.passkeyWorking':'login.signInWithPasskey')}
                </button>
                {!staticPreview&&!passkeySupported&&<p className="account-auth-help">{t('login.passkeyUnsupported')}</p>}
              </>}
            </fieldset>
          </form>
          {kitchenPairHref&&<Link to={kitchenPairHref} className={SECONDARY}>{t('login.pairKitchenDisplayInstead')}</Link>}
          {!mfaToken&&<p className="account-login-join">{t('login.newHere')} <Link className="account-inline-link" to="/join">{t('login.joinOxSteed')}</Link></p>}
        </section>
      </div>
    </Layout>
    {!embedded&&!deferFooter&&<Footer/>}
  </div>;
}
