// Access control center (client side). The server is the permission
// boundary; this module only decides what to render so people see the
// early-access page, the Pro upgrade or nothing instead of a broken screen.

export const PREVIEW_STORAGE_KEY = 'oxs:preview_as';
export const PREVIEW_AUDIENCES = Object.freeze(['guest', 'free', 'pro', 'invited']);

function segments(path) {
  return String(path || '').toLowerCase().split('?')[0].split('#')[0].split('/').filter(Boolean);
}

function matches(pathSegments, pattern) {
  const p = segments(pattern);
  if (pathSegments.length < p.length) return false;
  return p.every((part, i) => part.startsWith(':') || part === pathSegments[i]);
}

/**
 * The gated feature that owns a client path, or null. `routes` is the
 * server's list of { key, routes, allow }; the most specific pattern wins.
 */
export function matchFeatureRoute(pathname, routes = []) {
  const path = segments(pathname);
  let best = null;
  for (const entry of routes || []) {
    if ((entry.allow || []).some((allow) => matches(path, allow))) continue;
    for (const route of entry.routes || []) {
      if (!matches(path, route)) continue;
      const depth = segments(route).length;
      if (!best || depth > best.depth) best = { key: entry.key, depth };
    }
  }
  return best ? best.key : null;
}

/**
 * What to render for a path: { action: 'render' | 'loading' | 'early_access'
 * | 'upgrade' | 'home', featureKey }.
 */
export function decideRoute(pathname, access) {
  if (String(pathname || '').toLowerCase().startsWith('/early-access/')) return { action: 'render', featureKey: null };
  if (!access) return { action: 'render', featureKey: null };
  const featureKey = matchFeatureRoute(pathname, access.routes);
  if (!featureKey) return { action: 'render', featureKey: null };
  if (access.loading) return { action: 'loading', featureKey };
  const state = access.features?.[featureKey];
  // Fail closed: a gated path with no answer shows the early-access page.
  if (!state) return { action: 'early_access', featureKey };
  if (state.allowed) return { action: 'render', featureKey };
  if (state.reason === 'off') return { action: 'home', featureKey };
  if (state.reason === 'pro_required') return { action: 'upgrade', featureKey };
  return { action: 'early_access', featureKey };
}

export function readPreviewAs(storage = globalThis.sessionStorage) {
  try {
    const value = storage?.getItem(PREVIEW_STORAGE_KEY);
    return PREVIEW_AUDIENCES.includes(value) ? value : null;
  } catch {
    return null;
  }
}

export function writePreviewAs(value, storage = globalThis.sessionStorage) {
  try {
    if (value && PREVIEW_AUDIENCES.includes(value)) storage?.setItem(PREVIEW_STORAGE_KEY, value);
    else storage?.removeItem(PREVIEW_STORAGE_KEY);
  } catch {
    /* storage unavailable: preview simply stays off */
  }
}

/** Normalize an invite code the way people type it (spaces, dashes, case). */
export function normalizeInviteCode(value) {
  const raw = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
  return raw.length > 5 ? `${raw.slice(0, 5)}-${raw.slice(5)}` : raw;
}
