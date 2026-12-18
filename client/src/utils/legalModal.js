// Site-wide Terms/Privacy modal (item 29, D-2113): pure helpers for the
// LegalModalHost interception and its history entries. Kept free of React
// and DOM globals so the rules are unit-testable in plain node.

// Every legal document the footer links to opens in place (messages shell
// footer, brief Dec 17): Terms, Credit terms, Privacy, Security, Cookie
// Policy, Do Not Sell, Accessibility. Keys match the footer.* title keys.
export const LEGAL_MODAL_PATHS = {
  terms: '/terms',
  creditTerms: '/legal/credit-terms',
  privacy: '/privacy',
  security: '/security',
  cookiePolicy: '/cookie-policy',
  doNotSell: '/do-not-sell',
  accessibility: '/accessibility',
};

// History-entry marker. The modal pushes a same-URL entry carrying this
// marker so Back closes the modal instead of leaving the page underneath.
// `depth` counts stacked modal entries (Terms opened, then Privacy from a
// cross-link inside it) so the close button can pop the whole stack.
export const LEGAL_MODAL_STATE_KEY = 'oxLegalModal';

export function legalDocForPathname(pathname) {
  if (typeof pathname !== 'string') return null;
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  for (const [doc, path] of Object.entries(LEGAL_MODAL_PATHS)) {
    if (normalized === path) return doc;
  }
  return null;
}

// Only plain document links open in the modal. A search string or hash is
// a deliberate deep link (language pin, section anchor) that the full page
// honors and the modal would silently drop, so those navigate normally.
export function legalDocForHref(href, origin) {
  if (!href || !origin) return null;
  let url;
  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  if (url.search || url.hash) return null;
  return legalDocForPathname(url.pathname);
}

// Plain primary click only: modified and middle clicks keep their native
// new-tab meaning, which lands on the real full page.
export function isPlainLegalClick(event) {
  return Boolean(event)
    && !event.defaultPrevented
    && event.button === 0
    && !event.metaKey
    && !event.ctrlKey
    && !event.shiftKey
    && !event.altKey;
}

export function readLegalModalMarker(state) {
  const marker = state && typeof state === 'object' ? state[LEGAL_MODAL_STATE_KEY] : null;
  if (!marker || typeof marker !== 'object') return null;
  if (!Object.prototype.hasOwnProperty.call(LEGAL_MODAL_PATHS, marker.doc)) return null;
  const depth = Number.isInteger(marker.depth) && marker.depth >= 1 ? marker.depth : 1;
  return { doc: marker.doc, depth };
}

// Merge into the current entry state instead of replacing it: React Router
// keeps its own fields (usr/key/idx) in history.state, and dropping them
// would corrupt its pop handling for the page underneath.
export function legalModalHistoryState(currentState, doc, depth) {
  const base = currentState && typeof currentState === 'object' ? currentState : {};
  return { ...base, [LEGAL_MODAL_STATE_KEY]: { doc, depth } };
}
