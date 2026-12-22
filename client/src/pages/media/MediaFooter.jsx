import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useCookieConsentContext } from '../../context/CookieConsentContext';
import OxSteedIcon from '../../components/OxSteedIcon';
import { trapMediaDialogFocus } from './mediaDialogFocus';
import { legalLinksForSurface } from '../../shared/legalLinks.js';
import { isPageHiddenCached } from '../../utils/pageVisibilityMatch.js';

const LEGAL_PAGES = {
  '/terms': lazy(() => import('../terms')),
  '/privacy': lazy(() => import('../privacy')),
  '/security': lazy(() => import('../security')),
  '/cookie-policy': lazy(() => import('../cookiepolicy')),
  '/do-not-sell': lazy(() => import('../donotsell')),
  '/accessibility': lazy(() => import('../accessibility')),
};

export default function MediaFooter() {
  const { t } = useTranslation();
  const { openSettings } = useCookieConsentContext();
  const [openLegal, setOpenLegal] = useState(null);
  const closeButtonRef = useRef(null);
  const legalTriggerRef = useRef(null);
  const legalDialogRef = useRef(null);
  const LegalPage = openLegal ? LEGAL_PAGES[openLegal] : null;

  const closeLegal = () => {
    const trigger = legalTriggerRef.current;
    setOpenLegal(null);
    const restoreFocus = () => trigger?.focus?.();
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(restoreFocus);
    else restoreFocus();
  };

  useEffect(() => {
    if (!openLegal) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();
    const onKeyDown = (event) => {
      if (event.key === 'Escape') closeLegal();
      trapMediaDialogFocus(event, legalDialogRef.current);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openLegal]);

  const openLegalPage = (event, path) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    legalTriggerRef.current = event.currentTarget;
    setOpenLegal(path);
  };

  const closeOnBackdrop = (event) => {
    if (event.target === event.currentTarget) closeLegal();
  };

  return (
    <>
      <footer className="media-footer-card">
        <div className="media-footer-brand">
          <Link to="/" className="media-footer-wordmark" aria-label="OxSteed">
            <OxSteedIcon size={30} />
            <span>OxSteed</span>
          </Link>
          <span className="media-footer-branch">Media</span>
        </div>
        <nav className="media-footer-links" aria-label={t('footer.legal')}>
          {legalLinksForSurface('media', { isHidden: isPageHiddenCached }).map((link) => (
            <a key={link.path} href={link.path} onClick={(event) => openLegalPage(event, link.path)} data-track="ui.6369910c3e.1">{t(link.labelKey)}</a>
          ))}
          <button type="button" onClick={openSettings} data-track="ui.6369910c3e.2">{t('footer.manageCookies')}</button>
        </nav>
        <div className="media-footer-bottom">
          <span>© {new Date().getFullYear()} OxSteed LLC</span>
          <span className="media-footer-contact">
            <a href="mailto:support@oxsteed.com" data-track="ui.6369910c3e.3">support@oxsteed.com</a>
            <span aria-hidden="true">·</span>
            <a href="tel:+19374085169" data-track="ui.6369910c3e.4">+1 (937) 408-5169</a>
          </span>
        </div>
      </footer>
      {LegalPage && (
        <div className="media-legal-overlay" role="presentation" onMouseDown={closeOnBackdrop}>
          <section ref={legalDialogRef} tabIndex={-1} className="media-legal-dialog" role="dialog" aria-modal="true" aria-labelledby="media-legal-title">
            <header className="media-legal-dialog-header">
              <div>
                <span className="media-legal-dialog-kicker">{t('media.feed.title')}</span>
                <h2 id="media-legal-title">{t(legalLinksForSurface('media').find((link) => link.path === openLegal)?.labelKey || 'footer.legal')}</h2>
              </div>
              <div className="media-legal-dialog-actions">
                <Link
                  to={openLegal}
                  className="media-legal-expand"
                  aria-label={t('media.shell.openFullPage')}
                  onClick={closeLegal}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                    <polyline points="15 3 21 3 21 9" />
                    <line x1="10" y1="14" x2="21" y2="3" />
                  </svg>
                </Link>
                <button
                  ref={closeButtonRef}
                  type="button"
                  className="media-legal-close"
                  onClick={closeLegal}
                  aria-label={t('media.shell.close')} data-track="ui.6369910c3e.5"
                >
                  ×
                </button>
              </div>
            </header>
            <div className="media-legal-dialog-body">
              <Suspense fallback={<div className="media-legal-loading">{t('media.shell.loadingLegal')}</div>}>
                <LegalPage embedded />
              </Suspense>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
