import { hasPartialHomepageLocales } from '../i18n/homepageLocaleAccess.mjs';
import { useState, useEffect, useId, lazy, Suspense } from 'react';
import OxSteedIcon from './OxSteedIcon';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import PrefetchLink from './PrefetchLink';
import { useAuth } from '../context/AuthContext';
import { useCookieConsentContext } from '../context/CookieConsentContext';
import { useTranslation } from 'react-i18next';
import { footerNavigation, footerYourOxSteed } from '../utils/footerNavigation';
import { navItemDisplayLabel } from '../utils/tenantNavigation';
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
const VortexModal = lazy(() => import('./FooterJoinModal'));

const OXSTEED_MAIN_PHONE = '+1 (937) 408-5169';

export default function Footer() {
  const { user } = useAuth();
  const year = new Date().getFullYear();
  const [newsletterReady, setNewsletterReady] = useState(() => !hasPartialHomepageLocales());
  useEffect(() => {
    if (newsletterReady) return;
    let idle;
    const ready = () => setNewsletterReady(true);
    // The footer is not a prerequisite for the guest form/hero. Keep its
    // reserved footprint and ensure it becomes available even without scroll.
    const timer = setTimeout(() => {
      idle = window.requestIdleCallback ? window.requestIdleCallback(ready, { timeout: 1500 }) : setTimeout(ready, 0);
    }, 1500);
    return () => {
      clearTimeout(timer);
      if (idle != null) (window.cancelIdleCallback || clearTimeout)(idle);
    };
  }, [newsletterReady]);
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

  // D-2967: the Springfield fallback is the brand home, never presented
  // as the visitor's own location.
  const isFallbackLocation = location.source === 'fallback';
  const locationPill = isFallbackLocation
    ? t('footer.brandHomePill')
    : location.region
      ? t('footer.locationPill', { city: location.city, region: location.region })
      : t('footer.locationCityOnly', { city: location.city });
  const neighborsLine = isFallbackLocation
    ? t('footer.connectingNeighborsEverywhere')
    : location.state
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
              {newsletterReady ? <NewsletterSignup /> : <div className="site-footer__newsletter-loading" aria-hidden="true" />}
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
                  ariaLabel={item.tenantName ? navItemDisplayLabel(item, t, true) : undefined}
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
      <Suspense fallback={null}><VortexModal
        initialToken={vortexPrefill}
        onClose={() => {
          setVortexOpen(false);
          setVortexPrefill('');
        }}
      /></Suspense>,
      document.body
    )}
    </>
  );
}

function FooterLink({ to, children, ariaLabel }) {
  return <PrefetchLink className="site-footer__link" to={to} aria-label={ariaLabel}>{children}</PrefetchLink>;
}
