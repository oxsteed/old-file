import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ShieldCheck, KeyRound, Lock, Eye, EyeOff, Check } from 'lucide-react';
import PageLoadingState from '../../components/PageLoadingState';
import SessionRecoveryPanel from '../../components/SessionRecoveryPanel';
import '../../styles/LogisticsExperience.css';
import '../../styles/logistics/OperatorLoginExperience.css';
import api, { clearStoredSession, persistSessionPayload } from '../../api/auth';
import { useAuth } from '../../hooks/useAuth';
import { isLogisticsOperator } from '../../utils/logisticsWorkspaces';

const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

function getLoginMode(pathname, search) {
  const params = new URLSearchParams(search || '');
  const modeParam = params.get('mode');
  if (modeParam === 'compliance' || modeParam === 'admin_control' || modeParam === 'operations') {
    return modeParam;
  }
  // Legacy path-based detection, kept as a fallback.
  if (pathname.startsWith('/logistics/compliance-workspace/login')) return 'compliance';
  if (pathname.startsWith('/logistics/admin-control/login')) return 'admin_control';
  return 'operations';
}

function getSafeNextPath(rawNext, mode) {
  const fallback = mode === 'compliance'
    ? '/logistics/compliance-workspace'
    : mode === 'admin_control'
      ? '/logistics/admin-control'
      : '/logistics/operations';
  if (!rawNext || typeof rawNext !== 'string') return fallback;
  // Only known same-app return paths; prevent traversal, cross-origin
  // navigation and login loops. Delivery operator routes share this guard.
  if (!rawNext.startsWith('/') || rawNext.startsWith('//') || /[\\\u0000-\u001f]/.test(rawNext)) return fallback;
  try {
    const rawPath = rawNext.split(/[?#]/,1)[0];
    if (/%(?:2f|5c|25)/i.test(rawPath) || decodeURIComponent(rawPath).split('/').some(part=>part==='.'||part==='..')) return fallback;
    const url = new URL(rawNext, 'https://oxsteed.invalid');
    const decodedPath = decodeURIComponent(url.pathname);
    if (url.origin !== 'https://oxsteed.invalid' || /[\\\u0000-\u001f]/.test(decodedPath) || decodedPath.split('/').some(part => part === '.' || part === '..')) return fallback;
    const logistics = url.pathname.startsWith('/logistics/') && !/\/login(?:\/|$)/i.test(decodedPath);
    const delivery = mode === 'operations' && /^\/delivery\/operations(?:\/tracking\/[^/]+)?\/?$/.test(url.pathname);
    return logistics || delivery ? url.pathname + url.search + url.hash : fallback;
  } catch { return fallback; }
}

function loginCopy(mode) {
  if (mode === 'compliance') {
    return {
      titleKey: 'logistics.operatorLogin.copy.compliance.title',
      subtitleKey: 'logistics.operatorLogin.copy.compliance.subtitle',
      route: 'compliance',
    };
  }
  if (mode === 'admin_control') {
    return {
      titleKey: 'logistics.operatorLogin.copy.adminControl.title',
      subtitleKey: 'logistics.operatorLogin.copy.adminControl.subtitle',
      route: null,
    };
  }
  return {
    titleKey: 'logistics.operatorLogin.copy.operations.title',
    subtitleKey: 'logistics.operatorLogin.copy.operations.subtitle',
    route: 'operations',
  };
}

export default function LogisticsOperatorLoginPage() {
  const { login, setUser, user, loading: authLoading, verificationUnavailable } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const mode = useMemo(() => getLoginMode(location.pathname, location.search), [location.pathname, location.search]);
  const nextPath = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return getSafeNextPath(params.get('next'), mode);
  }, [location.search, mode]);
  return <OperatorLoginFlow key={mode+':'+nextPath} mode={mode} nextPath={nextPath} navigate={navigate} login={login} setUser={setUser} user={user} authLoading={authLoading} verificationUnavailable={verificationUnavailable}/>;
}

function OperatorLoginFlow({mode,nextPath,navigate,login,setUser,user,authLoading,verificationUnavailable}) {
  const {t,i18n}=useTranslation();
  const copy=loginCopy(mode);
  const requiresInternalKey = mode === 'operations' || mode === 'compliance';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [internalName, setInternalName] = useState('');
  const [securityKey, setSecurityKey] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [lockedUntil, setLockedUntil] = useState(null);
  const [requires2FA, setRequires2FA] = useState(false);
  const [twoFACode, setTwoFACode] = useState('');
  const [mfaToken, setMfaToken] = useState(null);
  const [internalAccessToken, setInternalAccessToken] = useState(null);
  const [approvedIdentity, setApprovedIdentity] = useState(null);
  const [clock,setClock]=useState(Date.now);
  const [backupInput,setBackupInput]=useState(false);
  const [showPassword,setShowPassword]=useState(false);
  const [recoveryOpen,setRecoveryOpen]=useState(false);
  const [recoveryEmail,setRecoveryEmail]=useState('');
  const [recoverySuccess,setRecoverySuccess]=useState('');
  const [recoveryError,setRecoveryError]=useState('');
  const [recoveryBusy,setRecoveryBusy]=useState(false);
  const submitLock=useRef(false);
  const recoveryLock=useRef(false);
  const redirecting=useRef(false);
  const active=useRef(true);
  const stepHeading=useRef(null);
  const previousStep=useRef(null);

  const isLocked = Boolean(lockedUntil && clock < lockedUntil);
  const step=requires2FA?'mfa':requiresInternalKey&&!approvedIdentity?'identity':'password';
  useEffect(()=>{
    active.current=true;
    return()=>{active.current=false;};
  },[]);
  useEffect(()=>{
    setClock(Date.now());
    if(!lockedUntil)return;
    const timer=window.setInterval(()=>{
      const now=Date.now();
      setClock(now);
      if(now>=lockedUntil){setLockedUntil(null);setAttempts(0);setError('');setRecoveryOpen(false);}
    },1000);
    return()=>window.clearInterval(timer);
  },[lockedUntil]);
  useEffect(()=>{
    if(previousStep.current&&previousStep.current!==step)stepHeading.current?.focus();
    previousStep.current=step;
  },[step]);

  useEffect(() => {
    if (!redirecting.current && !submitLock.current && !authLoading && user && isLogisticsOperator(user,mode)) {
      navigate(nextPath, { replace: true });
    }
  }, [authLoading, user, mode, nextPath, navigate]);

  const resetToFirstStep = () => {
    setPassword('');
    setSecurityKey('');
    setShowPassword(false);
    setBackupInput(false);
    setRecoveryOpen(false);
    setError('');
    setRequires2FA(false);
    setTwoFACode('');
    setMfaToken(null);
    setInternalAccessToken(null);
    setApprovedIdentity(null);
  };

  async function handleInternalAccessSubmit(e) {
    e.preventDefault();
    if(submitLock.current||authLoading||recoveryLock.current)return;
    setError('');

    if (isLocked) {
      const mins = Math.ceil((lockedUntil - Date.now()) / 60000);
      setError(t('logistics.operatorLogin.errors.tooManyAttempts', { minutes: mins }));
      return;
    }

    if (!internalName.trim() || !securityKey.trim()) {
      setError(t('logistics.operatorLogin.errors.internalNameAndKeyRequired'));
      return;
    }

    submitLock.current=true;
    setLoading(true);
    try {
      const { data } = await api.post('/auth/internal-access/verify', {
        route: copy.route,
        internal_name: internalName.trim(),
        security_key: securityKey,
      });
      if(!active.current)return;
      if(!data?.internalAccessToken||!data?.user)throw new Error('Invalid identity response');
      setSecurityKey('');
      setInternalAccessToken(data.internalAccessToken);
      setApprovedIdentity(data.user);
      setAttempts(0);
      setLockedUntil(null);
      setError('');
    } catch (err) {
      const status = err.response?.status;
      const payload = err.response?.data || {};
      if (status === 423 && payload.lockedUntil) {
        setLockedUntil(new Date(payload.lockedUntil).getTime());
        setError(t('logistics.operatorLogin.errors.lockedRecovery'));
      } else if (status === 401 && payload.lockedUntil) {
        setLockedUntil(new Date(payload.lockedUntil).getTime());
        setError(t('logistics.operatorLogin.errors.tooManyAttemptsLocked'));
      } else if (status === 401 && typeof payload.attemptsLeft === 'number') {
        setAttempts(MAX_ATTEMPTS - payload.attemptsLeft);
        setError(t('logistics.operatorLogin.errors.invalidCredentialsRemaining', {
          attemptsLeft: payload.attemptsLeft,
        }));
      } else {
        const newAttempts = attempts + 1;
        setAttempts(newAttempts);
        setError(payload.error || t('logistics.operatorLogin.errors.internalAccessFailed'));
      }
    } finally {
      submitLock.current=false;
      setLoading(false);
    }
  }

  async function handleRequestRecovery(e) {
    e.preventDefault();
    if(recoveryLock.current||submitLock.current||!isLocked)return;
    setRecoveryError('');setRecoverySuccess('');
    if(!recoveryEmail.trim())return;
    recoveryLock.current=true;setRecoveryBusy(true);
    try {
      await api.post('/auth/internal-access/recovery/request', {
        email: recoveryEmail.trim(),
        internal_name: internalName.trim() || undefined,
      });
      if(!active.current)return;
      setRecoverySuccess(t('logistics.operatorLogin.errors.recoveryEmailSent'));
      setRecoveryEmail('');
    } catch (err) {
      setRecoveryError(err.response?.data?.error || t('logistics.operatorLogin.errors.recoveryEmailFailed'));
    } finally {
      recoveryLock.current=false;setRecoveryBusy(false);
    }
  }
  function finishSession(data, persist) {
    if(!active.current)return;
    if(!isLogisticsOperator(data?.user,mode)){
      setError(t('logistics.operatorLogin.errors.operatorPrivilegesRequired'));
      clearStoredSession();setUser(null);
      return;
    }
    redirecting.current=true;
    if(persist){persistSessionPayload(data);setUser(data.user);}
    setAttempts(0);setPassword('');setTwoFACode('');setMfaToken(null);setInternalAccessToken(null);
    navigate(data.requiresTwoFactorSetup?'/admin/2fa-setup':nextPath,{replace:true});
  }
  function startMfa(data) {
    if(!active.current)return;
    if(!data.mfaToken)throw new Error('Missing MFA token');
    setPassword('');setShowPassword(false);setBackupInput(false);setTwoFACode('');
    setRequires2FA(true);setMfaToken(data.mfaToken);
  }

  async function handlePasswordSubmit(e) {
    e.preventDefault();
    if(submitLock.current||authLoading||recoveryLock.current)return;
    setError('');

    if (isLocked) {
      const mins = Math.ceil((lockedUntil - Date.now()) / 60000);
      setError(t('logistics.operatorLogin.errors.tooManyAttempts', { minutes: mins }));
      return;
    }

    if (requiresInternalKey) {
      if (!internalAccessToken || !approvedIdentity) {
        setError(t('logistics.operatorLogin.errors.internalAccessRequired'));
        return;
      }
      if (!password) {
        setError(t('logistics.operatorLogin.errors.passwordRequired'));
        return;
      }

      submitLock.current=true;
      setLoading(true);
      try {
        const { data } = await api.post('/auth/internal-access/login', {
          internalAccessToken,
          password,
        });

        if(data.requiresTwoFactor){startMfa(data);return;}
        finishSession(data,true);
      } catch (err) {
        const newAttempts = attempts + 1;
        setAttempts(newAttempts);
        if (newAttempts >= MAX_ATTEMPTS) {
          const lockTime = Date.now() + LOCKOUT_MS;
          setLockedUntil(lockTime);
          setError(t('logistics.operatorLogin.errors.passwordLocked'));
        } else {
          setError(err.response?.data?.error || t('logistics.operatorLogin.errors.passwordFailed'));
        }
      } finally {
        submitLock.current=false;
        setLoading(false);
      }
      return;
    }

    if (!email || !password) {
      setError(t('logistics.operatorLogin.errors.emailAndPasswordRequired'));
      return;
    }

    submitLock.current=true;
    setLoading(true);
    try {
      const data = await login({ email: email.trim().toLowerCase(), password });

      if(data.requiresTwoFactor){startMfa(data);return;}
      finishSession(data,false);
    } catch (err) {
      const newAttempts = attempts + 1;
      setAttempts(newAttempts);
      if (newAttempts >= MAX_ATTEMPTS) {
        const lockTime = Date.now() + LOCKOUT_MS;
        setLockedUntil(lockTime);
        setError(t('logistics.operatorLogin.errors.accountLocked'));
      } else {
        setError(err.response?.data?.error || t('logistics.operatorLogin.errors.credentialsFailed'));
      }
    } finally {
      submitLock.current=false;
      setLoading(false);
    }
  }

  async function handle2FASubmit(e) {
    e.preventDefault();
    if(submitLock.current||authLoading||recoveryLock.current)return;
    setError('');

    if (!twoFACode || !mfaToken) {
      setError(!mfaToken ? t('logistics.operatorLogin.errors.twoFaExpired') : t('logistics.operatorLogin.errors.twoFaCodeRequired'));
      return;
    }

    submitLock.current=true;
    setLoading(true);
    try {
      const { data } = await api.post('/auth/login/2fa', {
        mfaToken,
        token: twoFACode,
        isBackupCode: twoFACode.length > 6,
      });

      finishSession(data,true);
    } catch (err) {
      setError(err.response?.data?.error || t('logistics.operatorLogin.errors.invalid2Fa'));
    } finally {
      submitLock.current=false;
      setLoading(false);
    }
  }

  const text=(key,opts)=>t('logistics.operatorLogin.'+key,opts);
  const extra=(key,opts)=>t('logisticsOperatorExperience.'+key,opts);
  const busy=loading||authLoading||recoveryBusy;
  const authBlocked=authLoading||(!user&&verificationUnavailable);
  const stepLabel=step==='mfa'?text('twoFaTitle'):step==='identity'?extra('verifyIdentity'):extra('enterPassword');
  const steps=requiresInternalKey?['identity','password','mfa']:['password','mfa'];
  const stepName=k=>k==='identity'?extra('verifyIdentity'):k==='password'?extra('enterPassword'):extra('additionalVerification');
  const lockMins=isLocked?Math.max(1,Math.ceil((lockedUntil-clock)/60000)):0;
  const passwordToggle=()=>setShowPassword(v=>!v);

  return <main className="logistics-experience lx-operator-login" dir={i18n.dir()}>
    <div className="lx-operator-login-layout">
      <section className="lx-operator-login-intro" aria-labelledby="operator-login-heading">
        <div className="lx-operator-login-brand"><ShieldCheck aria-hidden="true" size={22}/><span>OxSteed Logistics</span></div>
        <h1 id="operator-login-heading">{t(copy.titleKey)}</h1>
        <p>{t(copy.subtitleKey)}</p>
        <div className="lx-operator-login-guidance"><Lock aria-hidden="true" size={22}/><p>{requiresInternalKey?text('footer.internalKeyRequired'):text('footer.adminOnly')}</p></div>
        <Link className="lx-operator-login-link" to="/login">{text('footer.standardSignIn')}</Link>
      </section>
      <section className="lx-operator-login-card" aria-labelledby={authBlocked?undefined:'operator-step-heading'}>
        {authBlocked ? (
          authLoading ? <PageLoadingState/> : <SessionRecoveryPanel/>
        ) : <>
          <ol className="lx-operator-login-steps" aria-label={extra('steps')}>
            {steps.map((k,index)=>{
              const current=step===k;const done=steps.indexOf(step)>index;
              return <li key={k} data-current={current} data-done={done} aria-current={current?'step':undefined}><span className="lx-operator-step-number" aria-hidden="true">{done?<Check size={15}/>:index+1}</span><span>{stepName(k)}</span></li>;
            })}
          </ol>
          <header className="lx-operator-login-step-heading">
            <span className="lx-operator-login-icon" aria-hidden="true">{step==='identity'?<KeyRound size={24}/>:step==='mfa'?<ShieldCheck size={24}/>:<Lock size={24}/>}</span>
            <h2 id="operator-step-heading" ref={stepHeading} tabIndex={-1}>{stepLabel}</h2>
            <p id="operator-step-description">{step==='mfa'?text('twoFaPrompt'):step==='identity'?extra('identityPrompt'):extra('passwordPrompt')}</p>
          </header>
          {error&&<div id="operator-login-error" className="lx-operator-login-notice" role="alert">{error}</div>}
          {isLocked&&<p className="lx-operator-login-notice" role="status">{text('errors.tooManyAttempts',{minutes:lockMins})}</p>}

          {step==='mfa' ? <form onSubmit={handle2FASubmit} className="lx-operator-login-form" data-track-private aria-busy={loading}>
            <label htmlFor="operator-mfa">{text('labels.twoFaCode')}</label>
            <input id="operator-mfa" name="one-time-code" aria-describedby="operator-step-description" className="lx-operator-otp" type="text" value={twoFACode}
              onChange={e=>setTwoFACode(e.target.value.replace(/[^a-zA-Z0-9]/g,''))} placeholder={backupInput?undefined:'000000'} maxLength={20} autoComplete="one-time-code" inputMode={backupInput?'text':'numeric'} autoCapitalize="none" spellCheck={false} dir="ltr" required disabled={busy}/>
            <button className="lx-operator-login-secondary" type="button" disabled={busy} onClick={()=>setBackupInput(v=>!v)}>{backupInput?extra('useAuthenticator'):extra('useBackup')}</button>
            <button className="lx-operator-login-primary" type="submit" disabled={busy}>{loading?text('verifying'):text('verify')}</button>
            <button type="button" className="lx-operator-login-tertiary" disabled={busy} onClick={()=>{setRequires2FA(false);setTwoFACode('');setMfaToken(null);setBackupInput(false);setError('');}}>{t('common.back')}</button>
          </form> : step==='identity' ? <>
            <form onSubmit={handleInternalAccessSubmit} className="lx-operator-login-form" data-track-private aria-busy={loading}>
              <label htmlFor="operator-internal-name">{text('labels.internalName')}</label>
              <input id="operator-internal-name" name="username" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} value={internalName} onChange={e=>setInternalName(e.target.value)} placeholder={text('placeholders.internalName')} disabled={busy||isLocked} required/>
              <label htmlFor="operator-key">{text('labels.securityKey')}</label>
              <input id="operator-key" name="security-key" type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} value={securityKey} onChange={e=>setSecurityKey(e.target.value)} placeholder={text('placeholders.securityKey')} disabled={busy||isLocked} required/>
              <button className="lx-operator-login-primary" type="submit" disabled={busy||isLocked}>{loading?text('checking'):isLocked?text('locked'):text('continue')}</button>
            </form>
            {isLocked&&<div className="lx-operator-login-recovery">
              <button type="button" className="lx-operator-login-secondary" aria-expanded={recoveryOpen} aria-controls="operator-recovery-form" disabled={busy} onClick={()=>setRecoveryOpen(v=>!v)}>{text('requestRecoveryEmail')}</button>
              {recoveryOpen&&<form id="operator-recovery-form" className="lx-operator-login-form" onSubmit={handleRequestRecovery} aria-busy={recoveryBusy}>
                <label htmlFor="operator-recovery-email">{text('recoveryPrompt')}</label>
                <input id="operator-recovery-email" name="recovery-email" type="email" autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} value={recoveryEmail} onChange={e=>setRecoveryEmail(e.target.value)} required disabled={busy}/>
                <button type="submit" className="lx-operator-login-primary" disabled={busy}>{recoveryBusy?text('checking'):text('requestRecoveryEmail')}</button>
                {recoverySuccess&&<p className="lx-operator-login-notice lx-operator-login-success" role="status">{recoverySuccess}</p>}
                {recoveryError&&<p className="lx-operator-login-notice" role="alert">{recoveryError}</p>}
              </form>}
            </div>}
          </> : <form onSubmit={handlePasswordSubmit} className="lx-operator-login-form" data-track-private aria-busy={loading}>
            {requiresInternalKey?<div className="lx-operator-login-identity">
              <p>{text('approvedAccountLabel')}</p><strong dir="auto">{approvedIdentity?.email_masked||approvedIdentity?.email}</strong>
              <p>{text('approvedAccountNote')} {approvedIdentity?.internal_name&&<strong dir="auto">{approvedIdentity.internal_name}</strong>}</p>
              <input type="hidden" name="username" autoComplete="username" value={approvedIdentity?.email||''}/>
              </div>:<>
                <label htmlFor="operator-email">{text('labels.email')}</label>
                <input id="operator-email" name="username" type="email" autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false} dir="ltr" value={email} onChange={e=>setEmail(e.target.value)} placeholder={text('placeholders.email')} disabled={busy||isLocked} required/>
              </>}
            <label htmlFor="operator-password">{text('labels.password')}</label>
            <div className="lx-operator-login-secret">
              <input id="operator-password" name="password" type={showPassword?'text':'password'} autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} placeholder={text('placeholders.password')} disabled={busy||isLocked} spellCheck={false} autoCapitalize="none" required/>
              <button type="button" className="lx-operator-login-reveal" data-track-private onClick={passwordToggle} disabled={busy||isLocked} aria-label={t(showPassword?'login.hidePassword':'login.showPassword')} aria-pressed={showPassword}>{showPassword?<EyeOff aria-hidden="true" size={20}/>:<Eye aria-hidden="true" size={20}/>}</button>
            </div>
            <button className="lx-operator-login-primary" type="submit" disabled={busy||isLocked}>{loading?text('signingIn'):isLocked?text('locked'):text('signIn')}</button>
            {requiresInternalKey&&<button type="button" className="lx-operator-login-tertiary" disabled={busy} onClick={resetToFirstStep}>{text('resetIdentity')}</button>}
          </form>}
        </>}
      </section>
    </div>
  </main>;
}
