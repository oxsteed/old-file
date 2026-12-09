import { LAUNCH_VISIBILITY } from './launchScope.js';
import { canUseQrGenerator } from './modeAccess.js';
import { deriveAdaptiveNavigation } from './personaNavigation.js';
import { filterVisiblePageLinks } from './pageVisibilityMatch.js';

const link = (to, labelKey) => ({ to, labelKey });

export function footerNavigation(user, { showSupportWorkspace = false, visibility = LAUNCH_VISIBILITY, projection = null } = {}) {
  // The footer is a customer-facing discovery surface. Professional, team,
  // and staff destinations stay out of it unless the account already has
  // the corresponding verified access. This keeps the footer consistent
  // with the adaptive authenticated navbar without creating a second policy
  // engine.
  //
  // Six fixed columns (footer redesign, D-1767..D-1774). Only links with a
  // live route are listed: pictured links with no route (Food Truck
  // Directory, Community Board, Blog & Local Stories, Press & Newsroom,
  // FAQs, Referral Program, Report an Issue, Safety Center, Trust &
  // Verification, Trust & Safety, OxSteed Pro) stay out per the
  // orderable-only rule until their pages land. "Companies Hiring" maps to
  // the live /careers/employers page.
  const explore = [
    link('/helpers', 'nav.findHelp'),
    link('/restaurants', 'nav.orderFood'),
    link('/careers', 'footer.browseJobs'),
    link('/helpers', 'hero.browseHelpers'),
    link('/discover', 'homePage.search.discoverAll'),
    link('/discover', 'footer.topRatedServices'),
  ];
  const services = [link('/direct', 'footer.direct'), link('/delivery', 'footer.delivery')];
  if (visibility.oxsteedMedia) services.push(link('/media', 'footer.media'));
  if (visibility.productMarketplace) services.push(link('/products', 'footer.products'));
  const resources = [
    link('/how-it-works', 'footer.howOxsteedWorks'),
    link('/tool-rentals', 'footer.toolRentalGuide'),
    link('/learn', 'nav.learnToDiy'),
  ];
  const company = [
    link('/about', 'footer.aboutOxsteed'),
    link('/careers', 'footer.careersHiring'),
    link('/careers/employers', 'footer.companiesHiring'),
    link('/careers/salaries', 'footer.salariesPay'),
    link('/careers/interview-tips', 'footer.interviewTips'),
  ];
  const account = user
    ? [
        link('/post-job', 'nav.postJob'),
        link('/dashboard', 'helperDashboard.title'),
        link('/dashboard', 'nav.businessWorkspace'),
        link('/oxsteed-credit', 'nav.credit'),
        link('/careers/me', 'careers.myCareers'),
      ]
    : [
        link('/login', 'footer.signInRegister'),
        link('/join', 'nav.postJob'),
        link('/dashboard', 'helperDashboard.title'),
        link('/dashboard', 'nav.businessWorkspace'),
        link('/oxsteed-credit', 'nav.credit'),
      ];
  const support = [
    link('/support', 'footer.helpCenter'),
    link('/support', 'footer.contactSupport'),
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
    const contextual = deriveAdaptiveNavigation(projection, { showSupportWorkspace }).account
      .filter((item) => item.persona || item.workspace || item.staffShell || item.protected)
      .map((item) => link(item.to, item.labelKey));
    // The your-access group sits directly under ACCOUNT in the new layout.
    if (contextual.length) groups.splice(5, 0, { id: 'your-access', labelKey: 'footer.yourAccess', links: contextual });
  }
  // Page Visibility (D-1760): drop links to hidden pages. The filter is a
  // no-op until the one-per-session hidden-patterns fetch resolves; the
  // server still 404s a hidden page in the meantime.
  return groups.map((group) => ({ ...group, links: filterVisiblePageLinks(group.links) }));
}
