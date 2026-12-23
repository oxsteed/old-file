import { useState, useEffect, useId, lazy, Suspense } from 'react';
import OxSteedIcon from './OxSteedIcon';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import PrefetchLink from './PrefetchLink';
import { useAuth } from '../context/AuthContext';
import { redeemVortexToken } from '../api/businesses';
import { previewVortexCode, redeemVortexCode } from '../api/vortex';
import { useCookieConsentContext } from '../context/CookieConsentContext';
import { useTranslation } from 'react-i18next';
import { footerNavigation, footerYourOxSteed } from '../utils/footerNavigation';
import { navItemAccessibleLabel, navItemDisplayLabel } from '../utils/tenantNavigation';
import { useFeatureAccess } from './featureAccess/FeatureAccessContext';
import { filterNavItems } from '../utils/featureAccess';
import { JOIN_TEAM_OPEN_EVENT, consumeJoinTeamAfterLogin } from '../utils/joinTeam';
import { useSupportWorkspaceAccess } from '../hooks/useSupportWorkspaceAccess';
import useAccessProjection from '../hooks/useAccessProjection';
import { getSiteLinks } from '../api/siteLinks';
import { resolveVisitorLocation, FALLBACK_LOCATION } from '../utils/visitorLocation';
import { legalLinksForSurface } from '../shared/legalLinks.js';
import { isPageHiddenCached } from '../utils/pageVisibilityMatch.js';
import './Footer.css';
import './TenantIdentity.css';

// Below the fold on every page: keep the newsletter form out of the
// initial bundle (PWA startup budget); the fallback reserves its height.
const NewsletterSignup = lazy(() => import('./NewsletterSignup'));

const OXSTEED_MAIN_PHONE = '+1 (937) 408-5169';

export default function Footer() {
  const { user } = useAuth();
  const year = new Date().getFullYear();
  const [vortexOpen, setVortexOpen] = useState(false);
  const [vortexPrefill, setVortexPrefill] = useState('');
  // Visitor location (D-1767). Starts on the Springfield, Ohio fallback so
  // the pill never shifts the layout while the browser position resolves.
  const [location, setLocation] = useState(FALLBACK_LOCATION);
  // Mobile footer (D-2010): at 720px and under each link group collapses
  // behind its heading, closed by default, one open at a time. The
  // breakpoint itself is CSS-only (Footer.css): a JS width state lags the
  // media query on resize, so the page first laid out collapsed at tablet
  // width and then grew ~520px when the state caught up, leaving a reader
  // scrolled to the page end mid-footer with links under the fixed
  // assistant launcher. CSS expands in the same layout pass as the
  // breakpoint, so scroll position and clearance stay true.
  const [openGroup, setOpenGroup] = useState(null);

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
  const groups = footerNavigation(user)
    .map((group) => ({ ...group, links: filterNavItems(group.links, featureAccess) }))
    .filter((group) => !Array.isArray(group.links) || group.links.length);
  // Your OxSteed strip (approved mockup): signed-in only, a stable lane
  // above the columns. The shell renders for every signed-in account from
  // first paint with reserved height, so the projection resolving never
  // shifts the columns; guests never see the strip.
  const yourOxSteed = filterNavItems(
    footerYourOxSteed(user, { showSupportWorkspace, projection: accessProjection }),
    featureAccess,
  );

  // Site links (D-1803): social profiles + store badges from
  // GET /api/site-links. Each icon/badge renders only when its URL is set.
  const [siteLinks, setSiteLinks] = useState({});
  useEffect(() => {
    let active = true;
    getSiteLinks().then((links) => { if (active) setSiteLinks(links); });
    return () => { active = false; };
  }, []);

  // Visitor's own location: profile city/state when signed in, else the
  // shared browser location reverse-geocoded, else the Springfield fallback.
  useEffect(() => {
    let active = true;
    resolveVisitorLocation(user).then((resolved) => {
      if (active) setLocation(resolved);
    });
    return () => { active = false; };
  }, [user?.id, user?.city, user?.state]);

  const locationPill = location.region
    ? t('footer.locationPill', { city: location.city, region: location.region })
    : t('footer.locationCityOnly', { city: location.city });
  const neighborsLine = location.state
    ? t('footer.connectingNeighbors', { city: location.city, state: location.state })
    : t('footer.connectingNeighborsCity', { city: location.city });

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
            <p className="site-footer__tagline">{t('footer.brandTagline')}</p>
            <span className="site-footer__location-pill">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 1 1 16 0z" /><circle cx="12" cy="10" r="3" /></svg>
              <span>{locationPill}</span>
            </span>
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
            {(siteLinks.facebook || siteLinks.instagram || siteLinks.linkedin || siteLinks.x) && (
              <div className="site-footer__social-row">
                {siteLinks.facebook && (
                  <a href={siteLinks.facebook} target="_blank" rel="noreferrer" aria-label="Facebook" data-track="ui.618acf1427.17">
                    <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M22 12a10 10 0 1 0-11.6 9.9v-7H7.9V12h2.5V9.8c0-2.5 1.5-3.9 3.8-3.9 1.1 0 2.2.2 2.2.2v2.5h-1.3c-1.2 0-1.6.8-1.6 1.6V12h2.8l-.4 2.9h-2.4v7A10 10 0 0 0 22 12z" /></svg>
                  </a>
                )}
                {siteLinks.instagram && (
                  <a href={siteLinks.instagram} target="_blank" rel="noreferrer" aria-label="Instagram" data-track="ui.618acf1427.18">
                    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="5" /><circle cx="12" cy="12" r="4.2" /><circle cx="17.4" cy="6.6" r="1.1" fill="currentColor" stroke="none" /></svg>
                  </a>
                )}
                {siteLinks.linkedin && (
                  <a href={siteLinks.linkedin} target="_blank" rel="noreferrer" aria-label="LinkedIn" data-track="ui.618acf1427.19">
                    <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.45 20.45h-3.55v-5.57c0-1.33-.03-3.04-1.85-3.04-1.86 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.47-.9 1.63-1.85 3.36-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.12 2.06 2.06 0 0 1 0 4.12zM7.12 20.45H3.55V9h3.57v11.45z" /></svg>
                  </a>
                )}
                {siteLinks.x && (
                  <a href={siteLinks.x} target="_blank" rel="noreferrer" aria-label="X" data-track="ui.618acf1427.20">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.66l-5.21-6.82-5.97 6.82H1.67l7.73-8.84L1.25 2.25h6.83l4.71 6.23 5.45-6.23zm-1.16 17.52h1.83L7.08 4.13H5.12l11.96 15.64z" /></svg>
                  </a>
                )}
              </div>
            )}
          </div>

          <div className="site-footer__newsletter">
            <Suspense fallback={<div className="site-footer__newsletter-loading" aria-hidden="true" />}>
              <NewsletterSignup />
            </Suspense>
          </div>
        </div>

        {user && (
          <nav className="site-footer__your-oxsteed" aria-label={t('footer.yourAccess')}>
            <span className="site-footer__your-oxsteed-label">{t('footer.yourAccess')}</span>
            <span className="site-footer__your-oxsteed-links">
              {yourOxSteed.map(item => (
                <FooterLink
                  key={item.id || `${item.to}::${item.labelKey}`}
                  to={item.to}
                  ariaLabel={item.tenantName ? navItemAccessibleLabel(item, t) : undefined}
                >
                  {item.tenantName && (item.tenantLogoUrl ? (
                    <img className="ti-mark ti-mark--logo ti-mark--nav" src={item.tenantLogoUrl} alt="" aria-hidden="true" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                  ) : (
                    <span className="ti-mark ti-mark--initial ti-mark--nav" aria-hidden="true">{Array.from(item.tenantName)[0].toUpperCase()}</span>
                  ))}
                  <bdi>{navItemDisplayLabel(item, t)}</bdi>
                </FooterLink>
              ))}
            </span>
          </nav>
        )}

        <div className="site-footer__link-grid">
          {groups.map(group => {
            const open = openGroup === group.id;
            return (
              <nav
                key={group.id}
                className={`site-footer__group${open ? ' is-open' : ''}`}
                aria-labelledby={`${footerId}-${group.id}`}
              >
                <h2 id={`${footerId}-${group.id}`} className="site-footer__heading">
                  <span className="site-footer__heading-label">{t(group.labelKey)}</span>
                  <button
                    type="button"
                    className="site-footer__group-toggle"
                    aria-expanded={open}
                    aria-controls={`${footerId}-${group.id}-links`}
                    aria-label={t('footer.groupLinks', { group: t(group.labelKey) })}
                    onClick={() => setOpenGroup(open ? null : group.id)}
                    data-track={`ui.footer.group_toggle_${group.id}`}
                  >
                    {t(group.labelKey)}
                  </button>
                </h2>
                <div id={`${footerId}-${group.id}-links`} className="site-footer__group-links">
                  {group.links.map(item => (item.action === 'join-team' ? (
                    <button
                      key={`action::${item.labelKey}`}
                      type="button"
                      className="site-footer__link site-footer__join-button"
                      onClick={() => setVortexOpen(true)}
                      data-track="ui.footer.vortex_redeem"
                    >
                      {t(item.labelKey)}
                    </button>
                  ) : (
                    <FooterLink key={`${item.to}::${item.labelKey}`} to={item.to}>
                      {item.to === '/status' && (
                        <span className="site-footer__status-dot" aria-hidden="true" />
                      )}
                      {t(item.labelKey)}
                    </FooterLink>
                  )))}
                </div>
              </nav>
            );
          })}
        </div>

        <div className="site-footer__support-lane">
          <div className="site-footer__support-copy">
            <p className="site-footer__support-heading">{t('footer.needHand')}</p>
            <p className="site-footer__support-body">{t('footer.needHandBody')}</p>
          </div>
          <button
            type="button"
            className="site-footer__support-button"
            onClick={() => window.dispatchEvent(new CustomEvent('oxsteed:open-support'))}
            data-track="ui.footer.chat_with_support"
          >
            {t('footer.chatWithSupport')}
          </button>
        </div>

        <hr className="site-footer__divider" />

        <div className="site-footer__bottom">
          <div className="site-footer__bottom-copy">
            <p className="site-footer__copyright">&copy; {year} {t('footer.copyrightSuffix')}<br />{neighborsLine}</p>
            <nav className="site-footer__legal-links" aria-label={t('footer.legal')}>
              {legalLinksForSurface('footer', { isHidden: isPageHiddenCached }).map((link) => (
                <FooterLink key={link.key} to={link.path}>{t(link.labelKey)}</FooterLink>
              ))}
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
          <div className="site-footer__badges">
            {(siteLinks.appStore || siteLinks.googlePlay) && (
              <div className="site-footer__badge-row">
                {siteLinks.appStore && (
                  <a
                    className="site-footer__store-badge"
                    href={siteLinks.appStore}
                    target="_blank"
                    rel="noreferrer"
                    data-track="ui.618acf1427.16"
                  >
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.05 12.54c-.03-2.89 2.36-4.27 2.47-4.34-1.35-1.97-3.44-2.24-4.18-2.27-1.78-.18-3.47 1.05-4.37 1.05-.9 0-2.29-1.02-3.77-1-1.94.03-3.72 1.13-4.72 2.86-2.01 3.49-.51 8.66 1.45 11.5.96 1.39 2.1 2.94 3.6 2.88 1.45-.06 2-.93 3.74-.93s2.24.93 3.77.9c1.56-.03 2.55-1.41 3.5-2.8 1.1-1.61 1.55-3.17 1.58-3.25-.04-.02-3.03-1.16-3.06-4.6zM14.14 4.1c.8-.97 1.34-2.32 1.19-3.66-1.15.05-2.55.77-3.38 1.74-.74.86-1.39 2.23-1.22 3.55 1.29.1 2.6-.65 3.41-1.63z" /></svg>
                    <span>
                      <span className="site-footer__store-badge-small">{t('footer.appStoreDownload')}</span>
                      <span className="site-footer__store-badge-big">{t('footer.appStore')}</span>
                    </span>
                  </a>
                )}
                {siteLinks.googlePlay && (
                  <a
                    className="site-footer__store-badge"
                    href={siteLinks.googlePlay}
                    target="_blank"
                    rel="noreferrer"
                    data-track="ui.618acf1427.21"
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="#00d9ff" d="M3.6 2.3 13.7 12 3.6 21.7c-.4-.2-.6-.6-.6-1.2V3.5c0-.6.2-1 .6-1.2z" /><path fill="#ffce00" d="m17.4 8.3-3.7 3.7L3.6 2.3c.3-.2.8-.2 1.3.1l12.5 5.9z" /><path fill="#ff3a44" d="m17.4 15.7-12.5 5.9c-.5.3-1 .3-1.3.1l10.1-9.7 3.7 3.7z" /><path fill="#00f076" d="m20.7 10.5-3.3 1.5-3.7-3.7 3.7-3.7 3.3 1.5c1 .5 1 1.9 0 2.4z" transform="translate(0 3.5)" /></svg>
                    <span>
                      <span className="site-footer__store-badge-small">{t('footer.googlePlayDownload')}</span>
                      <span className="site-footer__store-badge-big">{t('footer.googlePlay')}</span>
                    </span>
                  </a>
                )}
              </div>
            )}
          </div>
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
