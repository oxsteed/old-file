// Page-visibility fetch layer (D-1760..D-1762).
//
// The server remains the enforcement authority (404 in the SPA fallback,
// sitemap and Discover filtering). Client filtering only drops links from
// navigation, the footer, and the command palette / Discover index, using
// the public no-auth endpoint GET /api/page-visibility/hidden, which
// returns patterns only (D-1762), never reasons or actor names.
//
// The hidden patterns are fetched once per session and cached in
// pageVisibilityMatch.js; call refreshHiddenPagePatterns() after a restore
// from the admin banner so the nav, footer, and palette pick the change
// up without a reload. While the cache is empty (not yet fetched, or the
// fetch failed), isPageHiddenCached() returns false: links stay visible
// and the server still 404s a hidden page if one is clicked, so a failed
// fetch degrades to the server behavior instead of hiding links that
// should show.
//
// Pure matching lives in pageVisibilityMatch.js and is re-exported here
// so the admin page and banner keep one import. Render paths import the
// match module directly and never this fetch layer.

import {
  clearCachedHiddenPagePatterns,
  getCachedHiddenPagePatterns,
  hasCachedHiddenPagePatterns,
  isPageHiddenCached,
  isPathHidden,
  normalizePagePath,
  pagePatternMatches,
  setCachedHiddenPagePatterns,
  subscribeHiddenPagePatterns,
} from './pageVisibilityMatch.js';

export {
  getCachedHiddenPagePatterns,
  isPageHiddenCached,
  isPathHidden,
  normalizePagePath,
  pagePatternMatches,
  subscribeHiddenPagePatterns,
};

const HIDDEN_ENDPOINT = '/api/page-visibility/hidden';

let hiddenPatternsPromise = null;

function canFetchHiddenPatterns() {
  return typeof window !== 'undefined' && typeof window.fetch === 'function';
}

/** Fetch the hidden patterns once per session; concurrent callers share the flight. */
export function ensureHiddenPagePatterns() {
  if (hasCachedHiddenPagePatterns()) return Promise.resolve(getCachedHiddenPagePatterns());
  if (hiddenPatternsPromise) return hiddenPatternsPromise;
  if (!canFetchHiddenPatterns()) {
    setCachedHiddenPagePatterns([]);
    return Promise.resolve([]);
  }
  hiddenPatternsPromise = window.fetch(HIDDEN_ENDPOINT, { credentials: 'same-origin' })
    .then((response) => (response.ok ? response.json() : { hidden: [] }))
    .then((data) => {
      setCachedHiddenPagePatterns(Array.isArray(data?.hidden) ? data.hidden : []);
      return getCachedHiddenPagePatterns();
    })
    .catch(() => {
      setCachedHiddenPagePatterns([]);
      return [];
    })
    .finally(() => {
      hiddenPatternsPromise = null;
    });
  return hiddenPatternsPromise;
}

/** Re-fetch the hidden patterns (after a restore from the admin banner). */
export function refreshHiddenPagePatterns() {
  clearCachedHiddenPagePatterns();
  hiddenPatternsPromise = null;
  return ensureHiddenPagePatterns();
}
