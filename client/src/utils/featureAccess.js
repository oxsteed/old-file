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

/** The sector that owns a client path (same matching rules), or null. */
export function matchSectorRoute(pathname, sectorRoutes = []) {
  return matchFeatureRoute(pathname, sectorRoutes);
}

function decideFor(state) {
  // Invite-only is unseen unless invited: the direct route goes home like
  // an off feature, never to an early-access teaser. The unlinked
  // /early-access/:key door sent to invitees still redeems codes. A missing
  // state for a gated route fails closed the same way. Only an invited
  // person stopped by the identity gate sees the early-access page, which
  // directs them to re-verify.
  if (!state) return 'home';
  if (state.allowed) return 'render';
  if (state.reason === 'off' || state.reason === 'invite_only') return 'home';
  if (state.reason === 'pro_required') return 'upgrade';
  return 'early_access';
}

/**
 * What to render for a path: { action: 'render' | 'loading' | 'early_access'
 * | 'upgrade' | 'home', featureKey, sectorKey }. A path can belong to a
 * feature, a sector or both; both must allow it (the stricter answer wins).
 */
export function decideRoute(pathname, access) {
  const none = { action: 'render', featureKey: null, sectorKey: null };
  if (String(pathname || '').toLowerCase().startsWith('/early-access/')) return none;
  if (!access) return none;
  const featureKey = matchFeatureRoute(pathname, access.routes);
  const sectorKey = matchSectorRoute(pathname, access.sectorRoutes);
  if (!featureKey && !sectorKey) return none;
  if (access.loading) return { action: 'loading', featureKey, sectorKey };
  // Fail closed: a gated path with no answer goes home (unseen).
  const order = ['render', 'upgrade', 'early_access', 'home'];
  const featureAction = featureKey ? decideFor(access.features?.[featureKey]) : 'render';
  const sectorAction = sectorKey ? decideFor(access.sectors?.[sectorKey]) : 'render';
  const action = order.indexOf(sectorAction) > order.indexOf(featureAction) ? sectorAction : featureAction;
  // The early-access page explains the sector when the sector is what closes it.
  const bySector = action !== 'render' && order.indexOf(sectorAction) >= order.indexOf(featureAction) && Boolean(sectorKey);
  return { action, featureKey: bySector ? null : featureKey, sectorKey: bySector ? sectorKey : null };
}

/**
 * Whether a navigation link should show for this person. Links into a sector
 * that is off or closed to them are hidden, and while the new-user starter
 * set applies only starter sectors (plus sectors they were invited to) show.
 * Links outside every sector (messages, account, help) always show. Links to
 * a feature that is off or invite-only for this person are hidden too: the
 * same predicate filters nav, footer, palette and Discover search.
 */
export function navLinkVisible(to, access) {
  if (!access || !to) return true;
  const path = String(to).split('?')[0];
  const featureKey = matchFeatureRoute(path, access.routes);
  // While the projection loads, a link into a gated feature stays hidden so
  // an invite-only destination never flashes to an uninvited person.
  if (access.loading) return !featureKey;
  if (featureKey) {
    const state = access.features?.[featureKey];
    if (!state || state.visible === false) return false;
    if (!state.allowed && (state.level === 'invite_only' || state.level === 'off'
      || state.reason === 'invite_only' || state.reason === 'off')) return false;
  }
  const sectorKey = matchSectorRoute(path, access.sectorRoutes);
  if (!sectorKey) return true;
  const state = access.sectors?.[sectorKey];
  if (!state) return false;
  return Boolean(state.visible);
}

/** Filter a list of nav items ({ to | href | path }) with navLinkVisible. */
export function filterNavItems(items, access) {
  return (items || []).filter((item) => navLinkVisible(item?.to || item?.href || item?.path, access));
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

/** Normalize a sector invite code (XXXX-XXXX-XXXX). */
export function normalizeSectorCode(value) {
  const raw = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  return raw.match(/.{1,4}/g)?.join('-') || '';
}
