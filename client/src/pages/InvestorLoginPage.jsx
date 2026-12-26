import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LockKeyhole, TrendingUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import { loginPrerequisites } from '../shared/loginPrerequisites';
import '../styles/InvestorExperience.css';

export default function InvestorLoginPage() {
  const { t } = useTranslation();
  const { login, completeTwoFactor } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [agreementName, setAgreementName] = useState('');
  const [termsAgreed, setTermsAgreed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [mfaToken, setMfaToken] = useState('');
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const running = useRef(false);
  const canSubmit = loginPrerequisites({email,password,termsAgreed,signatureName:agreementName,requirePassword:true}).ok;

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (running.current || !(mfaToken ? twoFactorCode.trim() : canSubmit)) return;
    running.current = true; setLoading(true); setError('');
    try {
      const code=twoFactorCode.trim();
      const result = mfaToken
        ? await completeTwoFactor({mfaToken,token:code,isBackupCode:!/^\d{6}$/.test(code.replace(/[\s-]/g,''))})
        : await login({email:email.trim(),password,termsAgreed:true,agreementName:agreementName.trim()});
      if (result?.requiresTwoFactor) {
        if (!result.mfaToken) {setError(t('login.twoFactorSessionExpired'));return;}
        setMfaToken(result.mfaToken);setPassword('');setTwoFactorCode('');return;
      }
      if (!result?.user) {setError(t('investorLogin.toast.signInFailed'));return;}
      navigate(result.requiresTwoFactorSetup?'/admin/2fa-setup':'/investor/dashboard',{replace:true});
    } catch (err) {
      setError(err?.response?.data?.code==='signature_name_mismatch'?t('login.signatureNameMismatch'):mfaToken?t('login.twoFactorInvalid'):t('investorLogin.toast.signInFailed'));
    } finally {running.current=false;setLoading(false);}
  };

  return (
    <main className="investor-experience investor-auth">
      <section className="investor-auth-card">
        <div className="investor-auth-brand"><Link to="/" aria-label="OxSteed"><img src="/icons/icon.svg" alt="" width="36" height="36" /> <span>OxSteed</span></Link><span className="investor-auth-mark"><TrendingUp size={22} aria-hidden="true" /></span></div>
        <header><p className="investor-eyebrow">{t('investorLogin.subtitle')}</p><h1>{mfaToken?t('login.twoFactorTitle'):t('investorLogin.title')}</h1>{mfaToken&&<p>{t('login.twoFactorSubtitle')}</p>}</header>
        {error&&<p role="alert" className="investor-error">{error}</p>}
        <form onSubmit={handleSubmit} className="investor-auth-form" data-track-private>
          {mfaToken ? <>
            <p className="investor-note"><LockKeyhole size={16} aria-hidden="true"/>{t('login.twoFactorHint')}</p>
            <label htmlFor="investor-mfa-code">{t('login.twoFactorCodeLabel')}</label>
            <input id="investor-mfa-code" autoComplete="one-time-code" value={twoFactorCode} onChange={e=>setTwoFactorCode(e.target.value)} required placeholder={t('login.twoFactorCodePlaceholder')} disabled={loading}/>
            <button type="button" className="investor-secondary" disabled={loading} onClick={()=>{setMfaToken('');setTwoFactorCode('');setError('');}}>{t('login.twoFactorBack')}</button>
          </> : <>
            <label htmlFor="investor-login-email">{t('investorLogin.fields.email')}</label>
            <input id="investor-login-email" type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)} disabled={loading}/>
            <label htmlFor="investor-login-password">{t('investorLogin.fields.password')}</label>
            <input id="investor-login-password" type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} disabled={loading}/>
            <label htmlFor="investor-login-signature">{t('investorLogin.fields.signature')}</label>
            <input id="investor-login-signature" type="text" autoComplete="name" required value={agreementName} onChange={e=>setAgreementName(e.target.value)} disabled={loading}/>
            <div className="investor-consent"><input id="investor-login-terms" type="checkbox" required checked={termsAgreed} disabled={loading} onChange={e=>setTermsAgreed(e.target.checked)}/><label htmlFor="investor-login-terms">{t('login.termsAgreeLabel')}{' '}<Link to="/terms" target="_blank" rel="noopener noreferrer">{t('login.termsLink')}</Link>{' '}{t('login.termsAgreeAnd')}{' '}<Link to="/privacy" target="_blank" rel="noopener noreferrer">{t('login.privacyLink')}</Link></label></div>
          </>}
          <button type="submit" className="investor-primary" disabled={loading || !(mfaToken?twoFactorCode.trim():canSubmit)}>{loading?t('investorLogin.actions.signingIn'):mfaToken?t('login.twoFactorSubmit'):t('investorLogin.actions.enterDashboard')}</button>
        </form>
        {!mfaToken&&<nav className="investor-auth-links"><Link to="/join">{t('investorInvite.createCustomerAccount')}</Link><Link to="/login">{t('investorLogin.actions.standardLogin')}</Link></nav>}
      </section>
    </main>
  );
}
