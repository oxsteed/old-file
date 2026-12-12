import { businessHubLandingPath } from './businessProfileForm.js';
import { investNavLinks } from './invest.js';
import { lenderNavLinks } from './lender.js';
import { deriveAdaptiveNavigation } from './personaNavigation.js';
import { filterVisiblePageLinks } from './pageVisibilityMatch.js';

export function navbarWorkspacePath(pathname = '', savedBusinessId) {
  const routeId = pathname.match(/^\/business\/([^/]+)\/workspace(?:\/|$)/)?.[1];
  // Preserve the URL's already encoded id; saved ids use the existing helper.
  return routeId ? `/business/${routeId}/workspace` : businessHubLandingPath(savedBusinessId);
}

const link = (id, to, labelKey, primary = false) => ({ id, to, labelKey, primary });

// WP-016 / WP-104: navigation is projection-only. Every account lands in the
// customer workspace; approved capabilities add entry points alongside it in
// the account menu. A missing projection yields the customer baseline with no
// shortcuts and no business switcher. There is no mode branch and no
// null-projection legacy fallback: `navbarMode()` and the three mode-derived
// link sets are deleted.
//
// `user` and `workspacePath` are retained in the signature for callers; the
// link sets no longer read them. The Page Visibility admin exemption
// (SWEEP-1, D-1924) comes from the projection itself: the server marks an
// active admin account with access.admin, so a signed-in admin sees hidden
// pages as normal without any role read here.
export function navbarNavigation(user, { dashboardPath = '/dashboard', workspacePath = '/business-hub', showSupportWorkspace = false, projection = null } = {}) {
  const navigation = deriveAdaptiveNavigation(projection, { showSupportWorkspace, isAdmin: projection?.access?.admin === true });
  const primary = navigation.primary;
  const account = navigation.account;
  const dashboard = account.find((item) => item.id === 'dashboard');
  if (dashboard) dashboard.to = dashboardPath;
  // Preserve the existing staff-shell contract: the explicit support entry is
  // the final account action, even when the shell is also the dashboard path.
  if (showSupportWorkspace) {
    const index = account.findIndex((item) => item.id === 'support');
    const [support] = index >= 0 ? account.splice(index, 1) : [];
    account.push(support || link('support', '/support/agent', 'nav.supportWorkspace'));
  }
  // OxSteed Invest: entry points come from the access projection only
  // (projection.invest.investEnabled). They are additive: customer links
  // are never removed, and no role or mode is read here.
  for (const item of investNavLinks(projection)) {
    if (!item.section) item.section = 'money';
    if (![...primary, ...account].some((x) => x.id === item.id || x.to === item.to)) account.push(item);
  }
  for (const item of lenderNavLinks(projection)) {
    if (!item.section) item.section = 'money';
    if (![...primary, ...account].some((x) => x.id === item.id || x.to === item.to)) account.push(item);
  }
  // Wave 4, item 61 (F17) and D-1996 (R58): /household was reachable only
  // from the starter home and the saved locations page. Signed-in users
  // get it in the account menu, ahead of the support entry, which stays
  // the final account action. It is appended after deriveAdaptiveNavigation
  // has filtered its own links, so it must pass the same page-visibility
  // filter here: a hidden /household stays hidden for non-admins, and the
  // projection admin marker keeps it visible for admins (SWEEP-1).
  if (user && ![...primary, ...account].some((x) => x.id === 'household' || x.to === '/household')) {
    const item = link('household', '/household', 'nav.household');
    item.section = 'account';
    if (filterVisiblePageLinks([item], { isAdmin: projection?.access?.admin === true }).length) {
      const supportIndex = account.findIndex((x) => x.id === 'support');
      if (supportIndex >= 0) account.splice(supportIndex, 0, item);
      else account.push(item);
    }
  }
  return {
    ...navigation,
    mode: navigation.mode || 'customer',
    primary,
    account,
    showBusinessSwitcher: navigation.showBusinessSwitcher,
  };
}

export function navbarLinkActive(item, pathname, mode) {
  if (pathname === '/' && mode && mode !== 'customer' && ['dashboard', 'myWork'].includes(item.id)) return true;
  if (item.id === 'workspace') return pathname === '/business-hub' || /^\/business\/[^/]+\/workspace(?:\/|$)/.test(pathname);
  if (item.id === 'myWork') return pathname === '/helper-dashboard' || pathname === '/dashboard';
  if (item.id === 'messages') return ['/messages', '/helper/messages'].some(path => pathname === path || pathname.startsWith(`${path}/`));
  // N-8: match on the path alone (a link like /restaurants/merchant?tab=ops
  // used to never match, and a bare '/' target matched every page), at a
  // path-segment boundary.
  const target = String(item.to || '').split(/[?#]/)[0].replace(/\/+$/, '');
  if (!target) return item.to === '/' && pathname === '/';
  return pathname === target || pathname.startsWith(`${target}/`);
}
