/**
 * The shared palette index: pages and actions, derived from the access
 * projection navigation plus the curated registries. Pure of the admin
 * layout, so both the lazy palette module (commandPaletteItems.js) and the
 * Discover page can build the same index. One implementation, two doors.
 */
import { getLaunchRedirect } from './launchScope.js';
import { paletteAllowedDestinations, isPalettePageVisible, derivePalettePages } from './paletteVisibility.js';
import { CLIENT_PAGE_EXTRAS, CLIENT_ACTIONS } from './paletteRegistry.js';
import { filterVisiblePageLinks } from './pageVisibilityMatch.js';
import { navLinkVisible } from './featureAccess.js';
import { navItemDisplayLabel } from './tenantNavigation.js';

/**
 * Build the client palette's pages and actions for a projection.
 * Review P1-222: don't offer pages the launch scope redirects away
 * (e.g. /discover while discoverEverything is off).
 * Palette item 1 (D-721): the page index is derived from the projection
 * navigation, the same navigation the navbar renders. Every nav
 * destination becomes a palette page with the nav's own label, so a page
 * the user can see is always findable. A missing or not-ready projection
 * fails closed to the customer baseline (D-614). Curated extras fill only
 * the paths the nav does not render; an extra carrying `requires` still
 * shows only when the projection offers one of those destinations.
 */
export function buildPaletteIndex(t, projection, { isAdmin = false, featureAccess = null } = {}) {
  const allowed = paletteAllowedDestinations(projection, { isAdmin });
  const pages = [];
  const seen = new Set();
  for (const entry of derivePalettePages(projection, { isAdmin })) {
    if (getLaunchRedirect(entry.to)) continue;
    // D-2780: findable by real tenant name plus translated context.
    const label = navItemDisplayLabel(entry, t, true);
    seen.add(entry.to);
    pages.push({
      id: entry.id,
      path: entry.to,
      label,
      keywords: `${label} ${entry.tenantName || ''} ${t(entry.labelKey, entry.labelParams || undefined)} ${entry.to}`,
      group: 'pages',
    });
  }
  for (const entry of CLIENT_PAGE_EXTRAS) {
    if (seen.has(entry.path) || getLaunchRedirect(entry.path)) continue;
    if (!isPalettePageVisible(entry, allowed)) continue;
    // D-2901: a featureKey extra is invite-only/graduated surface. Only
    // a projection that proves allowed=true shows it; while loading the
    // routes list is empty, so navLinkVisible alone would flash it.
    if (entry.featureKey
      && featureAccess?.features?.[entry.featureKey]?.allowed !== true) continue;
    seen.add(entry.path);
    pages.push({
      id: entry.id,
      path: entry.path,
      label: t(entry.labelKey),
      // Palette item 2 (D-722): keywords are localized strings from the
      // catalog, resolved here; English is the i18n fallback (fallbackLng).
      keywords: t(entry.keywordsKey),
      group: 'pages',
    });
  }
  // D-612: actions are application entries (post a job, order food, get
  // support). They stay visible to every account, un-gated by capability,
  // so a user can always find the way in to something they cannot do yet.
  // Page Visibility is the one exception (ADMIN-A8/D-1974): an action
  // whose destination page is hidden is dropped for non-admins below,
  // because offering an entry that lands on a 404 is a dead end, not a
  // way in.
  const actions = CLIENT_ACTIONS.map((entry) => ({
    id: entry.id,
    path: entry.path,
    label: t(entry.labelKey),
    keywords: t(entry.keywordsKey),
    group: 'actions',
  }));
  // Page Visibility (D-1760, ADMIN-A8): drop palette pages and actions
  // whose destination path is hidden. The filter is a no-op until the
  // one-per-session hidden-patterns fetch resolves. SWEEP-1: signed-in
  // admins see pages as normal, so the filter is skipped for them.
  // Invite-only is unseen unless invited, in search too: drop every entry
  // whose destination the feature-access projection hides for this person
  // (the same predicate the navbar and footer use). Admins previewing as
  // another audience get that audience's projection, so no admin bypass.
  const inviteVisible = (entry) => navLinkVisible(entry.path, featureAccess);
  return {
    pages: filterVisiblePageLinks(pages.filter(inviteVisible), { isAdmin }),
    actions: filterVisiblePageLinks(actions.filter(inviteVisible), { isAdmin }),
  };
}
