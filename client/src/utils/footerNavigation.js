import { LAUNCH_VISIBILITY } from './launchScope.js';
import { canUseQrGenerator } from './modeAccess.js';
import { deriveAdaptiveNavigation } from './personaNavigation.js';
import { filterVisiblePageLinks, isAdminRole } from './pageVisibilityMatch.js';

const link = (to, labelKey) => ({ to, labelKey });

// Footer registry (approved "Footer After Fixes" mockup, 2026-12-22).
// Long-term system: this module is the single registry for every footer
// destination. Six balanced columns, six links each, one home per
// destination: no destination repeats inside the footer, and the
// personalized Your OxSteed strip (footerYourOxSteed below) never repeats
// a column destination either. Deleted with this registry: the /access
// hub entry (an account-gated apply page that read like help), the
// duplicate Find Help/Browse Helpers, Help Center/Contact Support and
// Trust labels, and the second Business Workspace label that pointed at
// /dashboard. Only links with a live, completable route are listed
// (orderable-only); invite-only surfaces stay unseen here (Pro, D-2472),
// so the mockup's Pro and Local Partnerships entries, which have no
// public route, are replaced by Pricing and Blog & Local Stories.
// Entitled extras (QR generator, support workspace) live in the Your
// OxSteed strip, never as a seventh column link that unbalances a column.
export function footerNavigation(user, { visibility = LAUNCH_VISIBILITY } = {}) {
  const explore = [
    link('/discover', 'homePage.search.discoverAll'),
    link('/helpers', 'nav.findHelp'),
    link('/restaurants', 'nav.orderFood'),
  ];
  if (visibility.productMarketplace) explore.push(link('/products', 'footer.products'));
  explore.push(
    link('/jobs', 'footer.browseJobs'),
    link('/food-trucks', 'footer.foodTruckDirectory'),
  );
  const services = [link('/direct', 'footer.direct'), link('/delivery', 'footer.delivery')];
  if (visibility.oxsteedMedia) services.push(link('/media', 'footer.media'));
  services.push(
    link('/logistics', 'footer.logistics'),
    link('/tool-rentals', 'footer.toolRentalGuide'),
    link('/pricing', 'pricingPage.title'),
  );
  const resources = [
    link('/how-it-works', 'footer.howOxsteedWorks'),
    link('/learn', 'nav.learnToDiy'),
    link('/community', 'footer.communityBoard'),
    link('/careers/interview-tips', 'footer.interviewTips'),
    link('/careers/salaries', 'footer.salariesPay'),
    link('/trust', 'footer.trustSafety'),
  ];
  const company = [
    link('/about', 'footer.aboutOxsteed'),
    link('/careers', 'footer.careersHiring'),
    link('/careers/employers', 'footer.companiesHiring'),
    link('/press', 'footer.pressNewsroom'),
    link('/referrals', 'footer.referralProgram'),
    link('/blog', 'footer.blogStories'),
  ];
  // Join with a code is an action, not a route: Footer.jsx opens the
  // plain-words join dialog. It sits once, under Account, for guests and
  // signed-in accounts alike, instead of orphaned under the legal row.
  const joinWithCode = { action: 'join-team', labelKey: 'footer.joinTeamWithCode' };
  const account = user
    ? [
        link('/post-job', 'nav.postJob'),
        link('/dashboard', 'helperDashboard.title'),
        link('/business-hub', 'nav.businessWorkspace'),
        link('/oxsteed-credit', 'nav.credit'),
        link('/careers/me', 'careers.myCareers'),
        joinWithCode,
      ]
    : [
        link('/login', 'footer.signInRegister'),
        link('/join', 'nav.postJob'),
        link('/dashboard', 'helperDashboard.title'),
        link('/business-hub', 'nav.businessWorkspace'),
        link('/oxsteed-credit', 'nav.credit'),
        joinWithCode,
      ];
  const support = [
    link('/support', 'footer.helpCenter'),
    link('/support/report', 'footer.reportIssue'),
    link('/safety', 'footer.safetyCenter'),
    link('/verify', 'footer.verification'),
    link('/faqs', 'footer.faqs'),
    // Status wiring: one /status door in footer support; the server
    // redirect flips it to the independent Worker at cutover.
    link('/status', 'footer.systemStatus'),
  ];
  const groups = [
    { id: 'explore', labelKey: 'footer.explore', links: explore },
    { id: 'services', labelKey: 'footer.services', links: services },
    { id: 'resources', labelKey: 'nav.resources', links: resources },
    { id: 'company', labelKey: 'footer.company', links: company },
    { id: 'account', labelKey: 'nav.account', links: account },
    { id: 'support', labelKey: 'footer.support', links: support },
  ];
  // Page Visibility (D-1760): drop links to hidden pages. The filter is a
  // no-op until the one-per-session hidden-patterns fetch resolves; the
  // server still 404s a hidden page in the meantime. SWEEP-1: signed-in
  // admins see pages as normal, so the filter is skipped for them.
  return groups.map((group) => ({
    ...group,
    links: filterVisiblePageLinks(group.links, { isAdmin: isAdminRole(user?.role) }),
  }));
}

// Your OxSteed strip: signed-in only, rendered as a stable horizontal
// strip above the columns, never as a seventh column that wraps alone or
// vanishes between loads and shifts the footer. Guests never see it and
// the six columns never move. Per-tenant entries lead with the tenant's
// real name, logo or initial (D-2780): the owner-set name shows verbatim
// on this private strip even when it looks test-like or the business is
// unlisted, because hiding it behind one generic label made two
// businesses indistinguishable. Destinations already homed in a column
// are dropped (one home per link), duplicate destinations and duplicate
// visible labels collapse, an unnamed workspace stays out while the
// Account column's generic Business Workspace hub is its one home, and
// the strip is capped so it stays one lane.
export function footerYourOxSteed(user, { showSupportWorkspace = false, visibility = LAUNCH_VISIBILITY, projection = null } = {}) {
  if (!user) return [];
  const columnDestinations = new Set(
    footerNavigation(user, { visibility }).flatMap((group) => group.links.map((item) => item.to).filter(Boolean)),
  );
  const links = [];
  const seenDestinations = new Set();
  const seenLabels = new Set();
  const add = (item) => {
    if (!item?.to || seenDestinations.has(item.to) || columnDestinations.has(item.to) || links.length >= 6) return;
    if (item.workspace && !item.tenantName && columnDestinations.has('/business-hub')) return;
    // Duplicate visible labels collapse even when destinations differ.
    const labelIdentity = item.tenantName
      ? `tenant:${item.labelKey}:${item.tenantName.toLowerCase()}:${item.tenantDisambiguator || ''}`
      : `key:${item.labelKey}`;
    if (seenLabels.has(labelIdentity)) return;
    seenDestinations.add(item.to);
    seenLabels.add(labelIdentity);
    links.push(item);
  };
  if (projection?.flags?.accessProjection && projection.access) {
    const isAdmin = isAdminRole(user?.role);
    const contextual = deriveAdaptiveNavigation(projection, { showSupportWorkspace, isAdmin }).account
      .filter((item) => item.persona || item.workspace || item.staffShell || item.protected);
    for (const item of contextual) add(item);
  }
  if (visibility.genericQrGenerator && canUseQrGenerator(user)) add(link('/qr-generator', 'footer.qrGenerator'));
  if (showSupportWorkspace) add(link('/support/agent', 'nav.supportWorkspace'));
  return filterVisiblePageLinks(links, { isAdmin: isAdminRole(user?.role) });
}
