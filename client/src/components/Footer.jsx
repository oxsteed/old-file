import { useState, useEffect, useId } from 'react';
import OxSteedIcon from './OxSteedIcon';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import PrefetchLink from './PrefetchLink';
import { useAuth } from '../context/AuthContext';
import { redeemVortexToken } from '../api/businesses';
import { previewVortexCode, redeemVortexCode } from '../api/vortex';
import { useCookieConsentContext } from '../context/CookieConsentContext';
import { useTranslation } from 'react-i18next';
import { footerNavigation } from '../utils/footerNavigation';
import { useFeatureAccess } from './featureAccess/FeatureAccessContext';
import { filterNavItems } from '../utils/featureAccess';
import { JOIN_TEAM_OPEN_EVENT, consumeJoinTeamAfterLogin } from '../utils/joinTeam';
import { useSupportWorkspaceAccess } from '../hooks/useSupportWorkspaceAccess';
import useAccessProjection from '../hooks/useAccessProjection';
import './Footer.css';

const OXSTEED_MAIN_PHONE = '+1 (937) 408-5169';

export default function Footer() {
  const { user } = useAuth();
  const year = new Date().getFullYear();
  const [vortexOpen, setVortexOpen] = useState(false);
  const [vortexPrefill, setVortexPrefill] = useState('');

  // After login, reopen Vortex with a token saved before sign-in, or open
  // the dialog for a visitor who tapped "Join a team with a code" while
  // signed out (JoinTeamButton stashes oxs:openJoinTeam first, D-1686).
  useEffect(() => {
    if (!user) return;
    try {
      const pending = sessionStorage.getItem('oxs:vortexToken');
      if (pending && /^[a-f0-9]{64}$/i.test(pending)) {
        sessionStorage.removeItem('oxs:vortexToken');
        setVortexPrefill(pending);
        setVortexOpen(true);
      }
      if (consumeJoinTeamAfterLogin()) setVortexOpen(true);
    } catch {
      /* ignore */
    }
  }, [user]);

  // The Vortex dialog has no route: Careers empty states open this same
  // dialog by dispatching oxsteed:open-join-team (see utils/joinTeam).
  useEffect(() => {
    const open = () => setVortexOpen(true);
    window.addEventListener(JOIN_TEAM_OPEN_EVENT, open);
    return () => window.removeEventListener(JOIN_TEAM_OPEN_EVENT, open);
  }, []);
  // Reads from the shared CookieConsentProvider - openSettings() here will
  // update the same showSettings state that <CookieConsent> is listening to.
  const { openSettings } = useCookieConsentContext();
  const { t } = useTranslation();
  const footerId = useId();
  const showSupportWorkspace = useSupportWorkspaceAccess(user);
  const accessProjection = useAccessProjection(user);
  const featureAccess = useFeatureAccess();
  // Footer links follow the same sector rules as the nav (off sectors and,
  // for new accounts, sectors outside the starter set are left out).
  const groups = footerNavigation(user, { showSupportWorkspace, projection: accessProjection })
    .map((group) => ({ ...group, links: filterNavItems(group.links, featureAccess) }))
    .filter((group) => !Array.isArray(group.links) || group.links.length);

  return (
    <>
    <footer className="site-footer">
      <div className="ox-container site-footer__inner">
        <div className="site-footer__top">
          <div className="site-footer__brand">
            <Link to="/" className="site-footer__brand-link">
              <OxSteedIcon className="site-footer__mark" size={26} />
              OxSteed
            </Link>
            <p className="site-footer__tagline">{t('footer.compactTagline')}</p>
            <div className="site-footer__contact">
              <a href="mailto:support@oxsteed.com" className="site-footer__contact-link" data-track="ui.618acf1427.1">
                <bdi>support@oxsteed.com</bdi>
              </a>
              <a
                href="tel:+19374085169"
                aria-label={t('footer.callOxSteed', { defaultValue: 'Call OxSteed at {{phone}}', phone: OXSTEED_MAIN_PHONE })}
                className="site-footer__contact-link" data-track="ui.618acf1427.2"
              >
                <bdi dir="ltr">{OXSTEED_MAIN_PHONE}</bdi>
              </a>
            </div>
          </div>

          <div className="site-footer__link-grid">
            {groups.map(group => (
              <nav key={group.id} className="site-footer__group" aria-labelledby={`${footerId}-${group.id}`}>
                <h2 id={`${footerId}-${group.id}`} className="site-footer__heading">{t(group.labelKey)}</h2>
                {group.links.map(item => (
                  <FooterLink
                    key={item.to}
                    to={item.to}
                    ariaLabel={group.id === 'your-access' ? `${t(item.labelKey)} — ${t(group.labelKey)}` : undefined}
                  >
                    {t(item.labelKey)}
                  </FooterLink>
                ))}
              </nav>
            ))}
          </div>
        </div>

        <div className="site-footer__utility">
          <nav className="site-footer__legal-links" aria-label={t('footer.legal')}>
            <FooterLink to="/terms">{t('footer.terms')}</FooterLink>
            <FooterLink to="/legal/credit-terms">{t('footer.creditTerms')}</FooterLink>
            <FooterLink to="/privacy">{t('footer.privacy')}</FooterLink>
            <FooterLink to="/security">{t('footer.security')}</FooterLink>
            <FooterLink to="/cookie-policy">{t('footer.cookiePolicy')}</FooterLink>
            <FooterLink to="/do-not-sell">{t('footer.doNotSell')}</FooterLink>
            <FooterLink to="/accessibility">{t('footer.accessibility')}</FooterLink>
            <button
              type="button"
              onClick={openSettings}
              aria-label={t('footer.manageCookies')}
              className="site-footer__cookie-button" data-track="ui.618acf1427.3"
            >
              {t('footer.manageCookies')}
            </button>
          </nav>
        </div>

        <div className="site-footer__bottom">
          <p className="site-footer__copyright">&copy; {year} OxSteed LLC</p>
          {user && (
            <button
              type="button"
              className="site-footer__link"
              onClick={() => setVortexOpen(true)}
              data-track="ui.footer.vortex_redeem"
            >
              {t('footer.joinTeamWithCode')}
            </button>
          )}
        </div>
      </div>

    </footer>
    {/* Vortex redeem modal - portalled to body to avoid footer stacking context */}
    {vortexOpen && createPortal(
      <VortexModal
        initialToken={vortexPrefill}
        onClose={() => {
          setVortexOpen(false);
          setVortexPrefill('');
        }}
      />,
      document.body
    )}
    </>
  );
}

function FooterLink({ to, children, ariaLabel }) {
  return <PrefetchLink className="site-footer__link" to={to} aria-label={ariaLabel}>{children}</PrefetchLink>;
}

function VortexModal({ onClose, initialToken = '' }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [tab, setTab] = useState(initialToken ? 'token' : 'code');

  // Legacy token tab state
  const [token, setToken]   = useState(initialToken);
  const [error, setError]   = useState('');
  const [success, setSuccess] = useState(null);
  const [loading, setLoading] = useState(false);

  // Code tab state
  const [code, setCode] = useState('');
  const [codePreview, setCodePreview] = useState(null);
  const [codeLoading, setCodeLoading] = useState(false);
  const [codeError, setCodeError] = useState('');
  const [codeResult, setCodeResult] = useState(null); // { status, name } after redeem

  useEffect(() => {
    if (initialToken) { setToken(initialToken); setTab('token'); }
  }, [initialToken]);

  // UI gaps item 13: Escape dismisses, matching the other modals.
  useEffect(() => {
    const handler = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  function stashAndGoToLogin(value) {
    if (value) {
      try {
        sessionStorage.setItem('oxs:vortexToken', value);
      } catch {
        /* ignore */
      }
    }
    navigate(`/login?next=${encodeURIComponent('/')}`);
  }

  async function handleRedeem() {
    setError('');
    if (!user) {
      const raw = token.trim();
      stashAndGoToLogin(raw.length === 64 ? raw : null);
      return;
    }
    const raw = token.trim();
    if (raw.length !== 64) {
      setError(t('footer.vortexTokenError'));
      return;
    }
    setLoading(true);
    try {
      const result = await redeemVortexToken(raw);
      setSuccess(result);
    } catch (e) {
      setError(e?.response?.data?.error || t('footer.vortexRedeemFailed'));
    } finally {
      setLoading(false);
    }
  }

  function codeApiError(e) {
    return e?.response?.data?.error?.message
      || e?.response?.data?.message
      || t('footer.vortexCodeError');
  }

  async function handleCodeCheck(e) {
    if (e) e.preventDefault();
    setCodeError('');
    if (!user) {
      const raw = code.trim();
      stashAndGoToLogin(raw || null);
      return;
    }
    const raw = code.trim();
    if (!raw) {
      setCodeError(t('footer.vortexCodeError'));
      return;
    }
    setCodeLoading(true);
    try {
      const data = await previewVortexCode(raw);
      setCodePreview(data);
    } catch (e) {
      setCodeError(codeApiError(e));
    } finally {
      setCodeLoading(false);
    }
  }

  async function handleCodeRedeem() {
    if (!codePreview) return;
    setCodeError('');
    setCodeLoading(true);
    try {
      const result = await redeemVortexCode(code.trim());
      // Pending stays in the modal; active shows the success panel. No forced navigation.
      setCodeResult({ status: result.status, name: result.business_name });
      setCode('');
      setCodePreview(null);
    } catch (e) {
      setCodeError(codeApiError(e));
    } finally {
      setCodeLoading(false);
    }
  }

  const overlayStyle = {
    position: 'fixed', inset: 0, zIndex: 9999,
    background: 'rgba(0,0,0,0.7)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    padding: '1rem',
  };
  const boxStyle = {
    background: 'var(--color-surface)',
    border: '1px solid var(--color-border)',
    borderRadius: '16px',
    padding: '2rem',
    width: '100%',
    maxWidth: '480px',
    color: 'var(--color-text)',
  };
  const tabButtonStyle = (active) => ({
    flex: 1, border: 'none', borderRadius: '8px',
    padding: '0.5rem', cursor: 'pointer',
    fontSize: '0.85rem', fontWeight: 600,
    background: active ? 'var(--color-primary)' : 'transparent',
    color: active ? '#fff' : 'var(--color-text-muted)',
  });
  const primaryButtonStyle = (disabled) => ({
    background: disabled ? 'var(--color-primary-light)' : 'var(--color-primary)',
    border: 'none', borderRadius: '8px',
    padding: '0.5rem 1.25rem',
    cursor: disabled ? 'not-allowed' : 'pointer',
    color: '#fff',
    fontWeight: 600,
    fontSize: '0.875rem',
    opacity: disabled ? 0.7 : 1,
  });
  const cancelButtonStyle = {
    background: 'none', border: '1px solid var(--color-border)', borderRadius: '8px',
    padding: '0.5rem 1rem', cursor: 'pointer',
    color: 'var(--color-text-muted)', fontSize: '0.875rem',
  };
  const inputStyle = {
    width: '100%',
    padding: '0.6rem 0.75rem',
    border: '1px solid var(--color-border)',
    borderRadius: '8px',
    background: 'var(--color-bg)',
    color: 'var(--color-text)',
    fontFamily: 'monospace',
    fontSize: '0.85rem',
    letterSpacing: '0.04em',
    boxSizing: 'border-box',
    marginBottom: '0.5rem',
  };
  const descStyle = {
    margin: '0 0 1rem', fontSize: '0.875rem',
    color: 'var(--color-text-muted)', lineHeight: 1.55,
  };

  const codeDone = Boolean(codeResult);
  const anySuccess = Boolean(success) || codeDone;

  return (
    <div style={overlayStyle} onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={boxStyle} role="dialog" aria-modal="true" aria-label={t('footer.vortexTitle')}>
        <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.25rem', fontWeight: 700 }}>{t('footer.vortexTitle')}</h2>

        {!anySuccess && (
          <>
            <div style={{ display: 'flex', gap: '0.25rem', margin: '0 0 1rem', background: 'var(--color-bg)', border: '1px solid var(--color-border)', borderRadius: '10px', padding: '0.25rem' }} role="tablist">
              <button type="button" role="tab" aria-selected={tab === 'code'} onClick={() => setTab('code')} style={tabButtonStyle(tab === 'code')} data-track="ui.618acf1427.4">
                {t('footer.vortexTabCode')}
              </button>
              <button type="button" role="tab" aria-selected={tab === 'token'} onClick={() => setTab('token')} style={tabButtonStyle(tab === 'token')} data-track="ui.618acf1427.5">
                {t('footer.vortexTabToken')}
              </button>
            </div>

            {!user && (
              <p style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', margin: '0 0 1rem', lineHeight: 1.5 }}>
                {t('footer.vortexSignInHint')}{' '}
                <Link to={`/login?next=${encodeURIComponent('/')}`} style={{ color: 'var(--color-primary)', fontWeight: 600 }}>
                  {t('footer.vortexSignIn')}
                </Link>
              </p>
            )}
          </>
        )}

        {tab === 'code' ? (
          codeResult ? (
            <div style={{ textAlign: 'center', padding: '1rem 0' }}>
              <div style={{ fontSize: '2.5rem', marginBottom: '0.75rem' }}>✅</div>
              <p style={{ fontWeight: 700, fontSize: '1.1rem', margin: '0 0 0.5rem' }}>
                {codeResult.status === 'active'
                  ? t('footer.vortexCodeRedeemed', { name: codeResult.name })
                  : t('footer.vortexCodePending')}
              </p>
              <button onClick={onClose} style={{ background: 'var(--color-primary)', border: 'none', borderRadius: '8px', padding: '0.6rem 1.5rem', cursor: 'pointer', color: '#fff', fontWeight: 600, fontSize: '0.9rem' }} data-track="ui.618acf1427.6">
                {t('footer.vortexContinue')}
              </button>
            </div>
          ) : (
            <>
              <p style={descStyle}>{t('footer.vortexCodeDesc')}</p>
              {!codePreview ? (
                <>
                  <form onSubmit={handleCodeCheck} data-track="ui.618acf1427.7">
                    <input
                      type="text"
                      placeholder={t('footer.vortexCodePlaceholder')}
                      aria-label={t('footer.vortexTabCode')}
                      value={code}
                      onChange={e => { setCode(e.target.value.toUpperCase()); setCodeError(''); }}
                      maxLength={32}
                      style={inputStyle}
                      autoComplete="off"
                      spellCheck="false"
                    />
                  </form>
                  {codeError && (
                    <p style={{ color: '#f87171', fontSize: '0.85rem', margin: '0 0 0.75rem' }}>{codeError}</p>
                  )}
                  <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                    <button onClick={onClose} style={cancelButtonStyle} data-track="ui.618acf1427.8">
                      {t('footer.vortexCancel')}
                    </button>
                    <button
                      onClick={handleCodeCheck}
                      disabled={codeLoading || !code.trim()}
                      style={primaryButtonStyle(codeLoading || !code.trim())} data-track="ui.618acf1427.9"
                    >
                      {codeLoading
                        ? t('footer.vortexJoining')
                        : user
                          ? t('footer.vortexJoin')
                          : t('footer.vortexContinueToLogin')}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div style={{ border: '1px solid var(--color-border)', borderRadius: '10px', padding: '1rem', marginBottom: '1rem' }}>
                    <p style={{ fontWeight: 700, fontSize: '1rem', margin: '0 0 0.25rem' }}>{codePreview.business_name}</p>
                    <p style={{ color: 'var(--color-text-muted)', fontSize: '0.875rem', margin: 0 }}>
                      {t('footer.vortexRole', { role: codePreview.role })}
                    </p>
                  </div>
                  {codeError && (
                    <p style={{ color: '#f87171', fontSize: '0.85rem', margin: '0 0 0.75rem' }}>{codeError}</p>
                  )}
                  <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                    <button
                      onClick={() => { setCodePreview(null); setCodeError(''); }}
                      style={cancelButtonStyle} data-track="ui.618acf1427.10"
                    >
                      {t('footer.vortexCancel')}
                    </button>
                    <button
                      onClick={handleCodeRedeem}
                      disabled={codeLoading}
                      style={primaryButtonStyle(codeLoading)} data-track="ui.618acf1427.11"
                    >
                      {codeLoading ? t('footer.vortexJoining') : t('footer.vortexJoin')}
                    </button>
                  </div>
                </>
              )}
            </>
          )
        ) : !success ? (
          <>
            <p style={descStyle}>{t('footer.vortexTokenDesc')}</p>
            <input
              type="text"
              placeholder={t('footer.vortexPlaceholder')}
              aria-label={t('footer.vortexTabToken')}
              value={token}
              onChange={e => { setToken(e.target.value); setError(''); }}
              maxLength={64}
              style={inputStyle}
              autoComplete="off"
              spellCheck="false"
            />
            <p style={{ fontSize: '0.78rem', color: 'var(--color-text-faint)', margin: '0 0 1rem' }}>
              {t('footer.vortexChars', { count: token.length })}
            </p>

            {error && (
              <p style={{ color: '#f87171', fontSize: '0.85rem', margin: '0 0 0.75rem' }}>{error}</p>
            )}

            <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
              <button onClick={onClose} style={cancelButtonStyle} data-track="ui.618acf1427.12">
                {t('footer.vortexCancel')}
              </button>
              <button
                onClick={handleRedeem}
                disabled={loading || token.trim().length !== 64}
                style={primaryButtonStyle(loading || token.trim().length !== 64)} data-track="ui.618acf1427.13"
              >
                {loading
                  ? t('footer.vortexJoining')
                  : user
                    ? t('footer.vortexJoin')
                    : t('footer.vortexContinueToLogin')}
              </button>
            </div>
          </>
        ) : (
          <>
            <div style={{ textAlign: 'center', padding: '1rem 0' }}>
              <div style={{ fontSize: '2.5rem', marginBottom: '0.75rem' }}>✅</div>
              <p style={{ fontWeight: 700, fontSize: '1.1rem', margin: '0 0 0.5rem' }}>
                {t('footer.vortexSuccess', { name: success.business_name })}
              </p>
              <p style={{ color: 'var(--color-text-muted)', fontSize: '0.875rem', margin: '0 0 1.5rem' }}>
                {t('footer.vortexRole', { role: success.role })}
              </p>
              <button onClick={onClose} style={{ background: 'var(--color-primary)', border: 'none', borderRadius: '8px', padding: '0.6rem 1.5rem', cursor: 'pointer', color: '#fff', fontWeight: 600, fontSize: '0.9rem' }} data-track="ui.618acf1427.14">
                {t('footer.vortexContinue')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
