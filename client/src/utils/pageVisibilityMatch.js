// Pure page-visibility matching + the session cache (D-1760..D-1762).
//
// Matching mirrors the server's D-1761 semantics exactly: normalize by
// stripping a single trailing slash (root "/" stays); an exact rule matches
// a concrete path segment-by-segment where a ":param" segment matches any
// one segment; a section rule "/x/*" matches any path strictly under "/x"
// (at least one more segment), so "/careers/*" hides "/careers/salaries"
// but NOT "/careers" itself.
//
// This module has no network code on purpose: nav, footer, and palette
// import it on every render, so it must stay small and out of the fetch
// layer. The fetch layer lives in pageVisibilityClient.js, which populates
// the cache here; render paths only read the cache. Until the cache loads
// the filter is a no-op and the server still 404s a hidden page.

let cachedHiddenPatterns = null; // null = not fetched yet

// Subscribers (the route gate, ADMIN-A8) hear every cache change so a
// refresh after a hide/restore re-evaluates the current route without a
// reload. Listeners receive the new patterns, or null on clear.
const hiddenPatternListeners = new Set();

export function subscribeHiddenPagePatterns(listener) {
  hiddenPatternListeners.add(listener);
  return () => hiddenPatternListeners.delete(listener);
}

function notifyHiddenPatternListeners() {
  for (const listener of hiddenPatternListeners) listener(cachedHiddenPatterns);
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

/** The cached patterns, or [] before the first fetch resolves. */
export function getCachedHiddenPagePatterns() {
  return cachedHiddenPatterns || [];
}

/** Whether the patterns have been fetched (even when the list is empty). */
export function hasCachedHiddenPagePatterns() {
  return cachedHiddenPatterns !== null;
}

/** Synchronous check against the session cache (false until loaded). */
export function isPageHiddenCached(path) {
  return isPathHidden(path, cachedHiddenPatterns);
}

/** Set by the fetch layer (pageVisibilityClient.js) when patterns load. */
export function setCachedHiddenPagePatterns(patterns) {
  cachedHiddenPatterns = Array.isArray(patterns) ? patterns : [];
  notifyHiddenPatternListeners();
}

/** Clear the cache (before a re-fetch after a restore). */
export function clearCachedHiddenPagePatterns() {
  cachedHiddenPatterns = null;
  notifyHiddenPatternListeners();
}

/** Admin accounts see hidden pages as normal (Page Visibility model line). */
export function isAdminRole(role) {
  return role === 'admin' || role === 'super_admin';
}

/**
 * Drop links whose destination is hidden per the session cache.
 * Items are { to, ... } nav/footer link objects or { path, ... } palette
 * page objects; the input array is not mutated. Pure render helper: it
 * never fires a fetch. The one-per-session fetch is kicked off by the
 * App-level mount effect, so later derivations filter with warm data.
 * SWEEP-1: signed-in admins see every page as normal (D-1756 model line),
 * so the filter is a no-op for them; only the public and signed-in
 * non-admins lose hidden links.
 */
export function filterVisiblePageLinks(links, { isAdmin = false } = {}) {
  if (!Array.isArray(links)) return links;
  if (isAdmin) return links;
  if (!cachedHiddenPatterns || cachedHiddenPatterns.length === 0) return links;
  return links.filter((item) => {
    if (!item) return false;
    const destination = typeof item.to === 'string' ? item.to : item.path;
    return typeof destination !== 'string' || !isPathHidden(destination, cachedHiddenPatterns);
  });
}
