import { Component, Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  LEGAL_MODAL_PATHS,
  isPlainLegalClick,
  legalDocForHref,
  legalDocForPathname,
  legalModalHistoryState,
  readLegalModalMarker,
} from '../utils/legalModal';
import { trapDialogFocus } from '../utils/dialogFocus';
import './LegalModal.css';

// Site-wide Terms/Privacy modal (item 29, D-2113), dynamically imported by
// the LegalModalHost shell on the first plain Terms or Privacy click so the
// modal and its styles stay out of the PWA startup bundle. It opens for the
// click that loaded it, then intercepts plain clicks on /terms and /privacy
// links wherever they render (footer, signup, login, post-job, checkout and
// booking footers, settings), so the reader keeps their place and any
// half-filled form underneath. The content is the real legal page rendered
// embedded, the same source the Media legal modal and the full /terms and
// /privacy routes use; there is no forked copy. Modified clicks, deep links
// with a search or hash, and the Open full page action still land on the
// real page. Media routes keep their own modal and OxSteed Media header, so
// interception skips them.

const LEGAL_PAGES = {
  terms: lazy(() => import('../pages/terms')),
  creditTerms: lazy(() => import('../pages/CreditTermsPage')),
  privacy: lazy(() => import('../pages/privacy')),
  security: lazy(() => import('../pages/security')),
  cookiePolicy: lazy(() => import('../pages/cookiepolicy')),
  doNotSell: lazy(() => import('../pages/donotsell')),
  accessibility: lazy(() => import('../pages/accessibility')),
};

class LegalModalErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export default function LegalModal({ initialDoc, initialAnchor, initialPathname, onReady }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [openDoc, setOpenDocState] = useState(null);
  const openRef = useRef(null);
  const triggerRef = useRef(null);
  const basePathRef = useRef(null);
  const depthRef = useRef(0);
  const markerRef = useRef(null);
  const closingRef = useRef(false);
  const openedInitialRef = useRef(false);
  const closeButtonRef = useRef(null);
  const dialogRef = useRef(null);
  const bodyRef = useRef(null);

  const setOpenDoc = useCallback((doc) => {
    openRef.current = doc;
    setOpenDocState(doc);
  }, []);

  const restoreFocus = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger?.isConnected) return;
    const focus = () => trigger.focus?.();
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(focus);
    else focus();
  }, []);

  const openModal = useCallback((doc, anchor) => {
    const depth = openRef.current ? depthRef.current + 1 : 1;
    if (!openRef.current) {
      triggerRef.current = anchor;
      basePathRef.current = window.location.pathname;
    }
    // Same-URL entry: the page underneath, its scroll position, and any
    // form state stay exactly as they were. Router state fields are merged,
    // never replaced (see utils/legalModal).
    window.history.pushState(
      legalModalHistoryState(window.history.state, doc, depth),
      '',
      window.location.href,
    );
    markerRef.current = { doc, depth };
    depthRef.current = depth;
    closingRef.current = false;
    setOpenDoc(doc);
  }, [setOpenDoc]);

  const closeModal = useCallback(() => {
    if (!openRef.current || closingRef.current) return;
    const marker = readLegalModalMarker(window.history.state);
    if (marker) {
      // Pop the whole modal stack; the popstate handler closes and
      // restores focus, exactly like the Back button.
      closingRef.current = true;
      window.history.go(-marker.depth);
    } else {
      setOpenDoc(null);
      restoreFocus();
    }
  }, [restoreFocus, setOpenDoc]);

  // Open for the click that loaded this chunk, exactly as if the modal had
  // intercepted it itself. If the reader already navigated away while the
  // chunk loaded, the request is stale and nothing opens over the new page.
  useEffect(() => {
    onReady?.();
    if (openedInitialRef.current) return;
    openedInitialRef.current = true;
    if (initialDoc && window.location.pathname === initialPathname) {
      openModal(initialDoc, initialAnchor);
    }
    // Mount-only: later clicks arrive through the interception below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Intercept plain Terms/Privacy link clicks site-wide.
  useEffect(() => {
    const onClickCapture = (event) => {
      if (!isPlainLegalClick(event)) return;
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!anchor || anchor.hasAttribute('download')) return;
      if (anchor.dataset.legalModal === 'off') return;
      // Media owns its legal modal and header on its own routes.
      if (/^\/media(?:\/|$)/.test(window.location.pathname)) return;
      const doc = legalDocForHref(anchor.getAttribute('href'), window.location.origin);
      if (!doc) return;
      // Already reading this document as a full page: let the link behave
      // normally instead of stacking the same text over itself.
      if (legalDocForPathname(window.location.pathname) === doc) return;
      event.preventDefault();
      event.stopPropagation();
      if (openRef.current === doc) {
        bodyRef.current?.scrollTo({ top: 0 });
        return;
      }
      openModal(doc, anchor);
    };
    document.addEventListener('click', onClickCapture, true);
    return () => document.removeEventListener('click', onClickCapture, true);
  }, [openModal]);

  // Back closes the modal, Forward reopens it, and Back from the full page
  // returns to the modal over the page the reader came from.
  useEffect(() => {
    const onPopState = (event) => {
      const marker = readLegalModalMarker(event.state);
      const previous = markerRef.current;
      markerRef.current = marker;
      closingRef.current = false;
      const modalOnly = Boolean(previous || marker)
        && basePathRef.current !== null
        && window.location.pathname === basePathRef.current;
      // A modal-only pop is not a page leave: shield later listeners such
      // as the unsaved-changes guard. React Router registered first and
      // has already processed the same-URL pop.
      if (modalOnly) event.stopImmediatePropagation();
      if (marker) {
        depthRef.current = marker.depth;
        basePathRef.current = window.location.pathname;
        setOpenDoc(marker.doc);
      } else if (openRef.current && window.location.pathname === basePathRef.current) {
        setOpenDoc(null);
        restoreFocus();
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [restoreFocus, setOpenDoc]);

  // A real navigation away (Open full page, a content link, the command
  // palette) closes the modal without touching history, so Back can still
  // return to the modal entry.
  useEffect(() => {
    if (openRef.current && basePathRef.current !== null && pathname !== basePathRef.current) {
      setOpenDoc(null);
    }
  }, [pathname, setOpenDoc]);

  useEffect(() => {
    if (!openDoc) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    bodyRef.current?.scrollTo({ top: 0 });
    closeButtonRef.current?.focus();
    const onKeyDown = (event) => {
      // Manage Cookies is a separate, higher-layer dialog. The reader's
      // capture-phase keyboard trap must not consume its Escape or Tab.
      if (document.querySelector('.cookie-consent-settings[role="dialog"]')) return;
      if (event.key === 'Escape') {
        // The in-page search dropdown closes itself on Escape first.
        if (event.target instanceof Element && event.target.closest('[aria-expanded="true"]')) return;
        event.preventDefault();
        event.stopPropagation();
        closeModal();
      } else if (event.key === 'Tab') {
        trapDialogFocus(event, dialogRef.current);
        if (event.defaultPrevented) event.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [openDoc, closeModal]);

  if (!openDoc) return null;
  const LegalPage = LEGAL_PAGES[openDoc];
  const fullPagePath = LEGAL_MODAL_PATHS[openDoc];

  return createPortal(
    <div
      className="legal-modal-overlay"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) closeModal(); }}
    >
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="legal-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="legal-modal-title"
      >
        <header className="legal-modal-header">
          <div>
            <span className="legal-modal-kicker">OxSteed</span>
            <h2 id="legal-modal-title">{t(`footer.${openDoc}`)}</h2>
          </div>
          <div className="legal-modal-actions">
            <Link
              to={fullPagePath}
              className="legal-modal-full-page"
              data-legal-modal="off"
              onClick={() => setOpenDoc(null)}
            >
              {t('legalModal.openFullPage')}
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                <polyline points="15 3 21 3 21 9" />
                <line x1="10" y1="14" x2="21" y2="3" />
              </svg>
            </Link>
            <button
              ref={closeButtonRef}
              type="button"
              className="legal-modal-close"
              onClick={closeModal}
              aria-label={t('legalModal.close')}
            >
              ×
            </button>
          </div>
        </header>
        <div ref={bodyRef} className="legal-modal-body">
          <LegalModalErrorBoundary
            key={openDoc}
            fallback={<div className="legal-modal-loading">{t('legalModal.loadError')}</div>}
          >
            <Suspense fallback={<div className="legal-modal-loading">{t('legalModal.loading')}</div>}>
              <LegalPage key={openDoc} embedded />
            </Suspense>
          </LegalModalErrorBoundary>
        </div>
      </section>
    </div>,
    document.body,
  );
}
