import { LAUNCH_VISIBILITY } from './launchScope.js';
import { canUseQrGenerator } from './modeAccess.js';
import { deriveAdaptiveNavigation } from './personaNavigation.js';
import { filterVisiblePageLinks, isAdminRole } from './pageVisibilityMatch.js';

const link = (to, labelKey) => ({ to, labelKey });

export function footerNavigation(user, { showSupportWorkspace = false, visibility = LAUNCH_VISIBILITY, projection = null } = {}) {
  // The footer is a customer-facing discovery surface. Professional, team,
  // and staff destinations stay out of it unless the account already has
  // the corresponding verified access. This keeps the footer consistent
  // with the adaptive authenticated navbar without creating a second policy
  // engine.
  //
  // Six fixed columns (footer redesign, D-1767..D-1774). Only links with a
  // live route are listed: the pictured links with no route stay out per the
  // orderable-only rule. The missing pages landed with this build (D-1806),
  // so their links are live now. "Companies Hiring" maps to the live
  // /careers/employers page. "Top Rated Services" points at /top-rated
  // (D-1807), not /discover.
  const explore = [
    link('/helpers', 'nav.findHelp'),
    link('/restaurants', 'nav.orderFood'),
    link('/jobs', 'footer.browseJobs'),
    link('/helpers', 'hero.browseHelpers'),
    link('/discover', 'homePage.search.discoverAll'),
    link('/top-rated', 'footer.topRatedServices'),
    // D-1808: Access stays in Explore. The navbar deliberately excludes it
    // (Navbar.jsx, "the footer-only Access entry"), so the footer is the
    // guest entry point to the page that opens every other area.
    link('/access', 'footer.access'),
  ];
  // D-2472: Pro is invite-only under control-state, so it has no public
  // footer entry. Invited helpers reach it through their account surface.
  const services = [link('/direct', 'footer.direct'), link('/delivery', 'footer.delivery')];
  if (visibility.oxsteedMedia) services.push(link('/media', 'footer.media'));
  if (visibility.productMarketplace) services.push(link('/products', 'footer.products'));
  services.push(link('/food-trucks', 'footer.foodTruckDirectory'));
  const resources = [
    link('/how-it-works', 'footer.howOxsteedWorks'),
    link('/community', 'footer.communityBoard'),
    link('/tool-rentals', 'footer.toolRentalGuide'),
    link('/learn', 'nav.learnToDiy'),
    link('/blog', 'footer.blogStories'),
    link('/trust', 'footer.trustSafety'),
  ];
  const company = [
    link('/about', 'footer.aboutOxsteed'),
    link('/careers', 'footer.careersHiring'),
    link('/careers/employers', 'footer.companiesHiring'),
    link('/careers/salaries', 'footer.salariesPay'),
    link('/careers/interview-tips', 'footer.interviewTips'),
    link('/press', 'footer.pressNewsroom'),
  ];
  const account = user
    ? [
        link('/post-job', 'nav.postJob'),
        link('/dashboard', 'helperDashboard.title'),
        link('/dashboard', 'nav.businessWorkspace'),
        link('/oxsteed-credit', 'nav.credit'),
        link('/referrals', 'footer.referralProgram'),
        link('/careers/me', 'careers.myCareers'),
      ]
    : [
        link('/login', 'footer.signInRegister'),
        link('/join', 'nav.postJob'),
        link('/dashboard', 'helperDashboard.title'),
        link('/dashboard', 'nav.businessWorkspace'),
        link('/oxsteed-credit', 'nav.credit'),
        link('/referrals', 'footer.referralProgram'),
      ];
  const support = [
    link('/support', 'footer.helpCenter'),
    link('/support', 'footer.contactSupport'),
    link('/trust', 'footer.trustVerification'),
    link('/support/report', 'footer.reportIssue'),
    link('/faqs', 'footer.faqs'),
    link('/pricing', 'pricingPage.title'),
    link('/safety', 'footer.safetyCenter'),
    // Status wiring: one /status door in footer help; the server redirect
    // flips it to the independent Worker at cutover, no link edit needed.
    link('/status', 'footer.systemStatus'),
  ];
  if (visibility.genericQrGenerator && canUseQrGenerator(user)) resources.push(link('/qr-generator', 'footer.qrGenerator'));
  if (user && showSupportWorkspace) account.push(link('/support/agent', 'nav.supportWorkspace'));
  const groups = [
    { id: 'explore', labelKey: 'footer.explore', links: explore },
    { id: 'services', labelKey: 'footer.services', links: services },
    { id: 'resources', labelKey: 'nav.resources', links: resources },
    { id: 'company', labelKey: 'footer.company', links: company },
    { id: 'account', labelKey: 'nav.account', links: account },
    { id: 'support', labelKey: 'footer.support', links: support },
  ];
  if (user && projection?.flags?.accessProjection && projection.access) {
    // SWEEP-1: signed-in admins see pages as normal, so the hidden-page
    // filter is skipped for them (same exemption as the footer links below).
    const isAdmin = isAdminRole(user?.role);
    const contextual = deriveAdaptiveNavigation(projection, { showSupportWorkspace, isAdmin }).account
      .filter((item) => item.persona || item.workspace || item.staffShell || item.protected)
      .map((item) => link(item.to, item.labelKey));
    // The your-access group sits directly under ACCOUNT in the new layout.
    if (contextual.length) groups.splice(5, 0, { id: 'your-access', labelKey: 'footer.yourAccess', links: contextual });
  }
  // Page Visibility (D-1760): drop links to hidden pages. The filter is a
  // no-op until the one-per-session hidden-patterns fetch resolves; the
  // server still 404s a hidden page in the meantime. SWEEP-1: signed-in
  // admins see pages as normal, so the filter is skipped for them.
  return groups.map((group) => ({ ...group, links: filterVisiblePageLinks(group.links, { isAdmin: isAdminRole(user?.role) }) }));
}
