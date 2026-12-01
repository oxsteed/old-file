import { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Eye, EyeOff, ArrowRight, MapPin, Briefcase, ShieldCheck, KeyRound } from 'lucide-react';
import { startAuthentication } from '@simplewebauthn/browser';
import { userPasskeyAPI } from '../api/twoFactor';
import { persistSessionPayload } from '../api/auth';
import Footer from '../components/Footer';
import AuthNavbar from '../components/AuthNavbar';
import { resolveAuthReturnPath } from '../utils/authReturnPath';
import { diditGateSatisfied } from '../utils/diditGate';

/**
 * Returns true when `name` looks like a real full name:
 * at least 2 words (first + last), minimum 5 total characters,
 * only letters, spaces, hyphens, and apostrophes.
 */
function isValidFullName(name) {
  const trimmed = (name || '').trim();
  if (trimmed.length < 5) return false;
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length < 2) return false;
  return words.every((w) => /^[A-Za-zÀ-ÖØ-öø-ÿ''-]+$/.test(w));
}

// ── Left-panel feature data ────────────────────────────────────────────────────
function FeatureItem({ icon, title, sub }) {
  return (
    <div className="flex items-start gap-4">
      <div
        className="flex-shrink-0 w-11 h-11 rounded-xl flex items-center justify-center"
        style={{ background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.2)' }}
      >
        {icon}
      </div>
      <div>
        <p className="text-on-solid font-semibold text-sm leading-snug">{title}</p>
        <p className="text-orange-100/80 text-sm mt-0.5 leading-relaxed">{sub}</p>
      </div>
    </div>
  );
}

export default function Login({ embedded = false, returnTo } = {}) {
  const [email, setEmail]               = useState('');
  const [password, setPassword]         = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [termsAgreed, setTermsAgreed]   = useState(false);
  const [signatureName, setSignatureName] = useState('');
  const [rememberMe, setRememberMe]       = useState(false);
  const [mfaToken, setMfaToken]           = useState(null);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [loading, setLoading]           = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);

  const { login, completeTwoFactor, setUser } = useAuth();
  const navigate  = useNavigate();
  const location  = useLocation();
  const [searchParams] = useSearchParams();
  const { t }     = useTranslation();

  // B6 (D-1013): an admin session ended by the 30-minute idle timeout
  // lands here with a plain-language reason instead of a bare sign-in form.
  useEffect(() => {
    try {
      if (window.sessionStorage.getItem('oxsteed:idle-signout') === '1') {
        window.sessionStorage.removeItem('oxsteed:idle-signout');
        toast(t('login.idleSignout'));
      }
    } catch (_) { /* ignore */ }
  }, [t]);

  const from = resolveAuthReturnPath(returnTo || location.state?.from || searchParams.get('next'));

  // Kicked out of a kitchen display by DeviceOrStaffRoute with no staff
  // session and no pairing token: offer the standalone pairing entry
  // instead of a sign-in the tablet can never complete.
  const kitchenPairHref = (() => {
    const rawFrom = location.state?.from;
    const raw = typeof rawFrom === 'string' ? rawFrom : rawFrom?.pathname;
    // Strip query/hash: appending /pair must not land after a search string.
    const pathname = typeof raw === 'string' ? raw.split(/[?#]/)[0] : '';
    if (pathname.includes('/kitchen/')) {
      return `${pathname.replace(/\/+$/, '')}/pair`;
    }
    return null;
  })();

  // Button is only enabled when all conditions are met — full name required (≥2 words)
  const canSubmit = email.trim() && password && termsAgreed && isValidFullName(signatureName);

  const finishLogin = (result) => {
    const loggedInUser = result?.user;

    if (result?.requiresTwoFactor && result?.mfaToken) {
      setMfaToken(result.mfaToken);
      return;
    }

    // login/completeTwoFactor already established the session. Passkey login
    // returns the same trusted user payload; hydrate context without submitting
    // the response as another credential request (which always fails validation).
    if (result?.user) {
      persistSessionPayload(result);
      setUser(result.user);
    }

    // Customer-first accounts may enter the product before identity review.
    // Helper listing and work actions enforce Didit on the server; retain the
    // login redirect only for legacy helper-role accounts during migration.
    const legacyHelperAccount = ['helper', 'helper_pro', 'broker'].includes(loggedInUser?.role);
    if (legacyHelperAccount && loggedInUser?.email_verified && !diditGateSatisfied(loggedInUser)) {
      toast.success(t('login.verifyIdentityToast'));
      // UI gaps item 6: the non-embedded verify path used to drop the
      // return path, so a gated login landed on a dashboard instead of
      // the booking. Carry returnTo exactly like the embedded path.
      navigate(`/verify-identity?returnTo=${encodeURIComponent(from)}`, { replace: true });
      return;
    }

    toast.success(t('login.welcomeBackToast'));
    navigate(from, { replace: true });
  };

  const handlePasskeySignIn = async () => {
    if (!email.trim() || passkeyLoading) {
      if (!email.trim()) toast.error(t('login.emailRequired'));
      return;
    }
    if (!window.PublicKeyCredential) {
      toast.error(t('login.passkeyUnsupported'));
      return;
    }
    // Review P1-113: passkey sign-in records the same agreement and typed-name
    // signature as password sign-in.
    if (!termsAgreed) {
      toast.error(t('login.agreementRequired'));
      return;
    }
    if (!isValidFullName(signatureName)) {
      toast.error(t('login.signatureFullNameRequired'));
      return;
    }
    setPasskeyLoading(true);
    try {
      const { data } = await userPasskeyAPI.authenticationOptions(email.trim());
      const response = await startAuthentication({ optionsJSON: data.options });
      const result = await userPasskeyAPI.verifyAuthentication(data.token, response, { termsAgreed: true, agreementName: signatureName.trim() });
      finishLogin(result?.data || result);
    } catch (err) {
      if (err?.name !== 'NotAllowedError') {
        toast.error(err.response?.data?.error || t('login.passkeyFailed'));
      }
    } finally {
      setPasskeyLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!termsAgreed) {
      toast.error(t('login.agreementRequired'));
      return;
    }
    if (!isValidFullName(signatureName)) {
      toast.error(t('login.signatureFullNameRequired'));
      return;
    }

    setLoading(true);
    try {
      const result = await login({
        email,
        password,
        termsAgreed: true,
        agreementName: signatureName.trim(),
        rememberMe,
      });
      if (result?.requiresTwoFactor && result?.mfaToken) {
        setMfaToken(result.mfaToken);
        setTwoFactorCode('');
        setPassword('');
        return;
      }
      finishLogin(result);
    } catch (err) {
      const code = err.response?.data?.code;
      if (code === 'signature_name_mismatch') {
        toast.error(t('login.signatureNameMismatch'));
      } else {
        toast.error(err.response?.data?.error || t('errors.loginFailed'));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleTwoFactorSubmit = async (e) => {
    e.preventDefault();
    const code = twoFactorCode.trim();
    if (!mfaToken) {
      toast.error(t('login.twoFactorSessionExpired'));
      return;
    }
    if (!code) {
      toast.error(t('login.twoFactorCodeRequired'));
      return;
    }

    setLoading(true);
    try {
      const normalizedCode = code.replace(/[\s-]/g, '');
      const result = await completeTwoFactor({
        mfaToken,
        token: code,
        isBackupCode: !/^\d{6}$/.test(normalizedCode),
      });
      finishLogin(result);
    } catch (err) {
      toast.error(err.response?.data?.error || t('login.twoFactorInvalid'));
    } finally {
      setLoading(false);
    }
  };

  const resetTwoFactor = () => {
    setMfaToken(null);
    setTwoFactorCode('');
  };

  return (
    <div className={`${embedded ? 'media-auth-content' : 'min-h-screen'} bg-[var(--color-bg)] text-[var(--color-text)] flex flex-col`}>

      <AuthNavbar
        cta={{
          to: '/join',
          label: t('login.joinOxSteed', { defaultValue: 'Join OxSteed' }),
        }}
      />

      <div className="flex flex-1">

        {/* ── Left panel — brand ─────────────────────────────────────────────── */}
        <div
          className="hidden lg:flex lg:w-1/2 relative overflow-hidden"
          style={{ background: 'linear-gradient(155deg, #7c2d12 0%, #c2410c 48%, #9a3412 100%)' }}
        >
          {/* Dot grid texture */}
          <div
            className="absolute inset-0"
            style={{
              backgroundImage: 'radial-gradient(circle, rgba(255,255,255,0.55) 1px, transparent 1px)',
              backgroundSize: '26px 26px',
              opacity: 0.1,
            }}
          />

          {/* Ambient glow blobs */}
          <div className="absolute top-1/3 -right-32 w-96 h-96 rounded-full blur-3xl"
            style={{ background: 'rgba(251,191,36,0.12)' }} />
          <div className="absolute -bottom-32 -left-24 w-80 h-80 rounded-full blur-3xl"
            style={{ background: 'rgba(234,88,12,0.18)' }} />

          {/* Decorative concentric rings (top-right) */}
          <div className="absolute -top-20 -right-20 w-80 h-80 rounded-full"
            style={{ border: '1.5px solid rgba(255,255,255,0.10)' }} />
          <div className="absolute -top-6 -right-6 w-52 h-52 rounded-full"
            style={{ border: '1px solid rgba(255,255,255,0.06)' }} />

          {/* Bottom decorative band */}
          <div className="absolute bottom-0 left-0 right-0 h-32"
            style={{ background: 'linear-gradient(to top, rgba(0,0,0,0.25), transparent)' }} />

          {/* ── Panel content ── */}
          <div className="relative z-10 flex flex-col justify-between p-12 w-full">

            {/* Wordmark */}
            <div className="flex items-center gap-4">
              {/* Logo badge */}
              <div
                className="flex-shrink-0 w-14 h-14 rounded-2xl flex items-center justify-center shadow-2xl"
                style={{
                  background: 'rgba(255,255,255,0.18)',
                  backdropFilter: 'blur(12px)',
                  border: '1.5px solid rgba(255,255,255,0.28)',
                }}
              >
                <span className="text-on-solid text-xl font-black text-on-solid text-xl font-black tracking-tighter leading-none select-none"><svg width="40" height="40" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect width="512" height="512" rx="88" fill="#16213e" /><path d="M 40 285 A 218 218 0 0 1 173 55 L 211 26 A 178 178 0 0 0 80 279 Z" fill="#F97316" /><path d="M 228 40 A 218 218 0 0 1 457 173 L 486 211 A 178 178 0 0 0 233 80 Z" fill="#F97316" /><path d="M 472 228 A 218 218 0 0 1 339 457 L 301 486 A 178 178 0 0 0 433 233 Z" fill="#F97316" /><path d="M 284 472 A 218 218 0 0 1 55 339 L 26 301 A 178 178 0 0 0 279 433 Z" fill="#F97316" /><circle cx="256" cy="256" r="145" fill="#F97316" /><text x="256" y="236" textAnchor="middle" dominantBaseline="middle" fontFamily="Arial Black, Arial, Helvetica, system-ui, sans-serif" fontWeight="900" fontSize="90" fill="#FFFFFF">OxS</text><polyline points="131,305 172,305 184,295 194,268 204,326 214,297 224,305 381,305" fill="none" stroke="#FFFFFF" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
              </div>
              <div>
                <h1 className="text-on-solid font-black tracking-tight leading-none"
                  style={{ fontSize: '2.75rem' }}>OxSteed</h1>
                <div className="w-10 h-0.5 my-2" style={{ background: 'rgba(255,255,255,0.35)' }} />
                <p className="text-orange-100 text-sm font-medium">{t('login.brandTagline')}</p>
              </div>
            </div>

            {/* Feature bullets */}
            <div className="space-y-7">
              <FeatureItem
                icon={<MapPin size={19} className="text-on-solid" />}
                title={t('login.feature1Title')}
                sub={t('login.feature1Sub')}
              />
              <FeatureItem
                icon={<Briefcase size={19} className="text-on-solid" />}
                title={t('login.feature2Title')}
                sub={t('login.feature2Sub')}
              />
              <FeatureItem
                icon={<ShieldCheck size={19} className="text-on-solid" />}
                title={t('login.feature3Title')}
                sub={t('login.feature3Sub')}
              />
            </div>

            {/* Footer */}
            <p className="text-orange-100 text-xs">
              {t('login.copyright', { year: new Date().getFullYear() })}
            </p>
          </div>
        </div>

        {/* ── Right panel — form ─────────────────────────────────────────────── */}
        <div className="flex-1 flex items-center justify-center px-6 py-12">
          <div className="w-full max-w-md space-y-8">

            {/* Mobile wordmark */}
            <div className="hidden lg:block text-center">
              <h1 className="text-3xl font-bold text-orange-500">OxSteed</h1>
              <p className="text-[var(--color-text-faint)] mt-1">{t('login.brandTagline')}</p>
            </div>

            <div>
              <h2 className="text-2xl font-bold text-[var(--color-text)]">
                {mfaToken ? t('login.twoFactorTitle') : t('login.title')}
              </h2>
              <p className="text-[var(--color-text-muted)] mt-1">
                {mfaToken ? t('login.twoFactorSubtitle') : t('login.subtitle')}
              </p>
            </div>

            <form onSubmit={mfaToken ? handleTwoFactorSubmit : handleSubmit} className="space-y-5" data-track-private>

              {mfaToken ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-orange-500/30 bg-orange-500/10 p-4 flex gap-3">
                    <ShieldCheck className="mt-0.5 flex-shrink-0 text-orange-400" size={22} />
                    <p className="text-sm leading-relaxed text-[var(--color-text-muted)]">
                      {t('login.twoFactorHint')}
                    </p>
                  </div>
                  <div>
                    <label htmlFor="two-factor-code" className="block text-sm font-medium text-gray-300 mb-1.5">
                      {t('login.twoFactorCodeLabel')}
                    </label>
                    <input
                      id="two-factor-code"
                      type="text"
                      required
                      autoFocus
                      value={twoFactorCode}
                      onChange={(e) => setTwoFactorCode(e.target.value)}
                      className="w-full px-4 py-3 bg-[var(--color-surface)] border border-[var(--color-border-strong)] rounded-xl text-[var(--color-text)] placeholder-[var(--color-text-faint)] focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition"
                      placeholder={t('login.twoFactorCodePlaceholder')}
                      autoComplete="one-time-code"
                      inputMode="numeric"
                      maxLength={6}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={resetTwoFactor}
                    className="text-sm font-medium text-orange-400 hover:text-orange-300 transition" data-track-private
                  >
                    {t('login.twoFactorBack')}
                  </button>
                </div>
              ) : (
                <>

              {/* Email */}
              <div>
                <label htmlFor="email" className="block text-sm font-medium text-gray-300 mb-1.5">
                  {t('auth.email')}
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                      className="w-full px-4 py-3 bg-[var(--color-surface)] border border-[var(--color-border-strong)] rounded-xl text-[var(--color-text)] placeholder-[var(--color-text-faint)] focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition"
                    placeholder={t('login.emailPlaceholder')}
                  autoComplete="email"
                />
              </div>

              {/* Password */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="password" className="block text-sm font-medium text-gray-300">
                    {t('auth.password')}
                  </label>
                  <Link to="/forgot-password" className="text-sm text-orange-500 hover:text-orange-400 transition">
                    {t('auth.forgotPassword')}
                  </Link>
                </div>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-4 py-3 bg-[var(--color-surface)] border border-[var(--color-border-strong)] rounded-xl text-[var(--color-text)] placeholder-[var(--color-text-faint)] focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition pr-12"
                    placeholder={t('login.passwordPlaceholder')}
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-0 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-800 hover:text-gray-300 transition"
                    aria-label={showPassword ? t('login.hidePassword') : t('login.showPassword')} data-track-private
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              {/* ── Terms & Signature agreement box ── */}
              <div className="rounded-xl bg-[var(--color-surface-translucent)] border border-[var(--color-border-subtle)] p-4 space-y-4">

                {/* Mandatory checkbox */}
                <div className="flex items-start gap-3">
                  <input
                    id="terms-agree"
                    type="checkbox"
                    checked={termsAgreed}
                    onChange={(e) => setTermsAgreed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 flex-shrink-0 rounded border-gray-600 bg-gray-800 text-orange-500 focus:ring-orange-500 focus:ring-offset-gray-950 cursor-pointer"
                    aria-required="true" data-track-private
                  />
                  <label htmlFor="terms-agree" className="text-sm text-gray-300 leading-relaxed cursor-pointer select-none">
                    {t('login.termsAgreeLabel')}{' '}
                    <Link
                      to="/terms"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-orange-400 hover:text-orange-300 underline underline-offset-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {t('login.termsLink')}
                    </Link>
                    {' '}{t('login.termsAgreeAnd')}{' '}
                    <Link
                      to="/privacy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-orange-400 hover:text-orange-300 underline underline-offset-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {t('login.privacyLink')}
                    </Link>
                  </label>
                </div>

                {/* Typed name signature */}
                <div>
                  <label
                    htmlFor="signature-name"
                    className="block text-sm font-medium text-gray-300 mb-1.5"
                  >
                    {t('login.signatureLabel')}
                  </label>
                  <input
                    id="signature-name"
                    type="text"
                    value={signatureName}
                    onChange={(e) => setSignatureName(e.target.value)}
                    placeholder={t('login.signaturePlaceholder')}
                    className="w-full px-4 py-2.5 bg-gray-800 border border-gray-600 rounded-xl text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition italic font-medium"
                    autoComplete="off"
                    spellCheck={false}
                    aria-describedby="signature-hint"
                  />
                  {signatureName.trim().length > 0 && !isValidFullName(signatureName) ? (
                    <p id="signature-hint" className="mt-1.5 text-xs text-orange-400 leading-relaxed" role="alert">
                      {t('login.signatureFullNameRequired')}
                    </p>
                  ) : (
                    <p id="signature-hint" className="mt-1.5 text-xs text-gray-500 leading-relaxed">
                      {t('login.signatureHint')}
                    </p>
                  )}
                </div>
              </div>

              <label className="flex items-center gap-3 text-sm text-gray-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-4 w-4 rounded border-gray-600 bg-gray-800 text-orange-500 focus:ring-orange-500 focus:ring-offset-gray-950" data-track-private
                />
                {t('login.rememberMe')}
              </label>
                </>
              )}

              {/* Submit */}
              <button
                type="submit"
                disabled={loading || (mfaToken ? !twoFactorCode.trim() : !canSubmit)}
                className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-action hover:bg-action-hover text-on-action font-semibold rounded-xl shadow-lg shadow-orange-500/25 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:ring-offset-2 focus:ring-offset-[var(--color-bg)] disabled:opacity-40 disabled:cursor-not-allowed transition-all duration-200"
                aria-disabled={mfaToken ? !twoFactorCode.trim() : !canSubmit} data-track-private
              >
                {loading ? (
                  <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                ) : (
                  <>
                    {mfaToken ? t('login.twoFactorSubmit') : t('login.signIn')}
                    <ArrowRight size={18} />
                  </>
                )}
              </button>

              {!mfaToken && (
                <button
                  type="button"
                  onClick={handlePasskeySignIn}
                  disabled={passkeyLoading || loading || !email.trim()}
                  className="w-full flex items-center justify-center gap-2 py-3 px-4 border border-gray-700 hover:border-gray-500 text-[var(--color-text)] font-semibold rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500 disabled:opacity-40 disabled:cursor-not-allowed transition-all duration-200" data-track-private
                >
                  <KeyRound size={18} />
                  {passkeyLoading ? t('login.passkeyWorking') : t('login.signInWithPasskey')}
                </button>
              )}
            </form>

            {/* Fresh kitchen tablet bounced here without a staff session or
                pairing token: point it at the standalone pairing entry. */}
            {kitchenPairHref && (
              <div className="flex justify-center pt-1">
                <Link
                  to={kitchenPairHref}
                  className="text-sm text-orange-500 hover:text-orange-400 transition"
                >
                  {t('login.pairKitchenDisplayInstead')}
                </Link>
              </div>
            )}

            {/* Divider */}
            <div className="relative hidden lg:block">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-gray-800" />
              </div>
              <div className="relative flex justify-center text-sm">
                <span className="px-4 bg-[var(--color-bg)] text-[var(--color-text-faint)]">{t('login.newHere')}</span>
              </div>
            </div>

            {/* Sign-up link */}
            <div className="hidden lg:flex justify-center">
              <Link
                to="/join"
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 border border-orange-500 text-orange-500 hover:bg-orange-500 hover:text-white font-medium rounded-xl transition-all duration-200"
              >
                {t('login.joinOxSteed', { defaultValue: 'Join OxSteed' })}
                <ArrowRight size={16} />
              </Link>
            </div>

          </div>
        </div>
      </div>

      {!embedded && <Footer />}
    </div>
  );
}
