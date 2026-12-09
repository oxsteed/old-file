// Shared client-side page-visibility helpers (D-1760..D-1763).
//
// Matching mirrors the server's D-1761 semantics exactly: normalize by
// stripping a single trailing slash (root "/" stays); an exact rule matches
// a concrete path segment-by-segment where a ":param" segment matches any
// one segment; a section rule "/x/*" matches any path strictly under "/x"
// (at least one more segment), so "/careers/*" hides "/careers/salaries"
// but NOT "/careers" itself.
//
// The server remains the enforcement authority (404 in the SPA fallback,
// sitemap and Discover filtering). Client filtering here only drops links
// from navigation, the footer, and the command palette / Discover index,
// using the public no-auth endpoint GET /api/page-visibility/hidden, which
// returns patterns only (D-1762), never reasons or actor names.
//
// The hidden patterns are fetched once per session and cached in module
// scope; call refreshHiddenPagePatterns() after a restore from the admin
// banner so the nav, footer, and palette pick the change up without a
// reload. While the cache is empty (not yet fetched, or the fetch failed),
// isPageHiddenCached() returns false: links stay visible and the server
// still 404s a hidden page if one is clicked, so a failed fetch degrades
// to the server behavior instead of hiding links that should show.

const HIDDEN_ENDPOINT = '/api/page-visibility/hidden';

let cachedHiddenPatterns = null; // null = not fetched yet
let hiddenPatternsPromise = null;

function canFetchHiddenPatterns() {
  return typeof window !== 'undefined' && typeof window.fetch === 'function';
}

/** Strip query/hash, then a single trailing slash (root "/" stays). */
export function normalizePagePath(path) {
  if (typeof path !== 'string') return '/';
  const withoutQuery = path.split(/[?#]/, 1)[0] || '/';
  if (withoutQuery.length > 1 && withoutQuery.endsWith('/')) return withoutQuery.slice(0, -1);
  return withoutQuery || '/';
}

function pathSegments(path) {
  return normalizePagePath(path).split('/').filter(Boolean);
}

function exactPatternMatches(pattern, path) {
  const ruleSegments = pathSegments(pattern);
  const pathParts = pathSegments(path);
  if (ruleSegments.length !== pathParts.length) return false;
  return ruleSegments.every((segment, index) => segment.startsWith(':') || segment === pathParts[index]);
}

function sectionPatternMatches(pattern, path) {
  // A section rule is "/x/*": it matches any path strictly under "/x".
  const base = normalizePagePath(pattern.replace(/\/\*$/, ''));
  const normalized = normalizePagePath(path);
  if (base === '/') return normalized !== '/' && normalized.startsWith('/');
  if (normalized === base) return false;
  return normalized.startsWith(`${base}/`);
}

/**
 * Whether one hidden rule ({ pattern, scope }) hides `path`.
 * A pattern ending in "/*" is treated as a section rule even if the
 * scope field is missing, so a malformed payload cannot widen a match
 * the wrong way: an exact "/careers/*" string never matches by segments.
 */
export function pagePatternMatches(pattern, scope, path) {
  if (typeof pattern !== 'string' || !pattern.startsWith('/')) return false;
  if (scope === 'section' || pattern.endsWith('/*')) return sectionPatternMatches(pattern, path);
  return exactPatternMatches(pattern, path);
}

/** Whether any rule in `patterns` hides `path`. */
export function isPathHidden(path, patterns) {
  if (!Array.isArray(patterns) || patterns.length === 0) return false;
  return patterns.some((rule) => pagePatternMatches(rule?.pattern, rule?.scope, path));
}

/** Fetch the hidden patterns once per session; concurrent callers share the flight. */
export function ensureHiddenPagePatterns() {
  if (cachedHiddenPatterns !== null) return Promise.resolve(cachedHiddenPatterns);
  if (hiddenPatternsPromise) return hiddenPatternsPromise;
  if (!canFetchHiddenPatterns()) {
    cachedHiddenPatterns = [];
    return Promise.resolve(cachedHiddenPatterns);
  }
  hiddenPatternsPromise = window.fetch(HIDDEN_ENDPOINT, { credentials: 'same-origin' })
    .then((response) => (response.ok ? response.json() : { hidden: [] }))
    .then((data) => {
      cachedHiddenPatterns = Array.isArray(data?.hidden) ? data.hidden : [];
      return cachedHiddenPatterns;
    })
    .catch(() => {
      cachedHiddenPatterns = [];
      return cachedHiddenPatterns;
    })
    .finally(() => {
      hiddenPatternsPromise = null;
    });
  return hiddenPatternsPromise;
}

/** The cached patterns, or [] before the first fetch resolves. */
export function getCachedHiddenPagePatterns() {
  return cachedHiddenPatterns || [];
}

/** Synchronous check against the session cache (false until loaded). */
export function isPageHiddenCached(path) {
  return isPathHidden(path, cachedHiddenPatterns);
}

/** Re-fetch the hidden patterns (after a restore from the admin banner). */
export function refreshHiddenPagePatterns() {
  cachedHiddenPatterns = null;
  hiddenPatternsPromise = null;
  return ensureHiddenPagePatterns();
}

/**
 * Drop links whose destination is hidden per the session cache.
 * Items are { to, ... } nav/footer link objects or { path, ... } palette
 * page objects; the input array is not mutated. Pure render helper: it
 * never fires a fetch. The one-per-session fetch is kicked off by the
 * App-level mount effect (and the admin banner effect), so later
 * derivations filter with warm data. Before the cache loads the filter
 * is a no-op and the server still 404s a hidden page if one is clicked.
 */
export function filterVisiblePageLinks(links) {
  if (!Array.isArray(links)) return links;
  if (!cachedHiddenPatterns || cachedHiddenPatterns.length === 0) return links;
  return links.filter((item) => {
    if (!item) return false;
    const destination = typeof item.to === 'string' ? item.to : item.path;
    return typeof destination !== 'string' || !isPathHidden(destination, cachedHiddenPatterns);
  });
}
