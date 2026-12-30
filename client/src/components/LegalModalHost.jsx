import { ensureFullHomepageLocales } from '../i18n/homepageLocaleAccess.mjs';
import { useEffect, useRef, useState } from 'react';
import {
  isPlainLegalClick,
  legalDocForHref,
  legalDocForPathname,
} from '../utils/legalModal';

// Site-wide Terms/Privacy modal shell (item 29, D-2113). This is the only
// part in the PWA startup bundle: it intercepts the first plain Terms or
// Privacy click wherever the link renders (footer, signup, login, post-job,
// checkout and booking footers, settings), then dynamically imports the
// full modal (LegalModal.jsx), which owns interception from then on. The
// modal, its styles, and the legal pages stay out of startup until a reader
// actually asks for them. If the chunk cannot load, the click falls back to
// the real full page instead of swallowing the navigation. Modified clicks,
// deep links with a search or hash, and Media routes (which keep their own
// modal and OxSteed Media header) are never intercepted here either.

export default function LegalModalHost() {
  const [Modal, setModal] = useState(null);
  const [pending, setPending] = useState(null);
  const pendingRef = useRef(null);
  const loadingRef = useRef(false);
  const readyRef = useRef(false);

  useEffect(() => {
    const onClickCapture = (event) => {
      // Once the modal chunk is mounted it owns interception, including
      // stacking a second document over the first.
      if (readyRef.current) return;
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
      const request = { doc, anchor, pathname: window.location.pathname };
      pendingRef.current = request;
      setPending(request);
      if (loadingRef.current) return;
      loadingRef.current = true;
      Promise.all([ensureFullHomepageLocales(), import('./LegalModal')])
        .then(([, module]) => setModal(() => module.default))
        .catch(() => {
          // No modal chunk, no dead click: land on the real page the
          // reader asked for.
          const fallback = pendingRef.current?.anchor;
          if (fallback) window.location.assign(fallback.href);
        });
    };
    document.addEventListener('click', onClickCapture, true);
    return () => document.removeEventListener('click', onClickCapture, true);
  }, []);

  if (!Modal) return null;
  return (
    <Modal
      initialDoc={pending?.doc}
      initialAnchor={pending?.anchor}
      initialPathname={pending?.pathname}
      onReady={() => { readyRef.current = true; }}
    />
  );
}
