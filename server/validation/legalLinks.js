'use strict';
// GENERATED from client/src/shared/legalLinks.js by server/scripts/generate-shared-cjs.cjs. Do not edit.
// D-2470/D-2472: the single legal destination registry. Client footers,
// checkout, the legal modal, SEO, and the server sitemap (through the
// generated CommonJS copy) all read this list. Canonical paths are the only
// indexable destinations; aliases are reserved redirects and never enter
// sitemap or localized canonical sets.
const LEGAL_LINKS = [
  { key: 'terms', path: '/terms', labelKey: 'footer.terms', visibility: 'public', surfaces: ['footer', 'messages', 'media', 'checkout', 'modal'], sitemap: true, localized: true, seoKey: 'terms' },
  { key: 'creditTerms', path: '/legal/credit-terms', labelKey: 'footer.creditTerms', visibility: 'public', surfaces: ['footer', 'messages', 'checkout', 'modal'], aliases: ['/credit-terms'], sitemap: true, localized: true, seoKey: 'legalCreditTerms' },
  { key: 'privacy', path: '/privacy', labelKey: 'footer.privacy', visibility: 'public', surfaces: ['footer', 'messages', 'media', 'checkout', 'modal'], sitemap: true, localized: true, seoKey: 'privacy' },
  { key: 'privacyUpcoming', path: '/privacy/upcoming', labelKey: 'footer.privacy', visibility: 'public', surfaces: [], sitemap: true, localized: true, seoKey: 'privacy' },
  { key: 'security', path: '/security', labelKey: 'footer.security', visibility: 'public', surfaces: ['footer', 'messages', 'media', 'modal'], sitemap: true, localized: true, seoKey: 'security' },
  { key: 'cookiePolicy', path: '/cookie-policy', labelKey: 'footer.cookiePolicy', visibility: 'public', surfaces: ['footer', 'messages', 'media', 'modal'], sitemap: true, localized: true, seoKey: 'cookiePolicy' },
  { key: 'doNotSell', path: '/do-not-sell', labelKey: 'footer.doNotSell', visibility: 'public', surfaces: ['footer', 'messages', 'media', 'modal'], sitemap: true, localized: true, seoKey: 'doNotSell' },
  { key: 'accessibility', path: '/accessibility', labelKey: 'footer.accessibility', visibility: 'public', surfaces: ['footer', 'messages', 'media', 'modal'], sitemap: true, localized: true, seoKey: 'accessibility' },
  { key: 'enforcementPolicy', path: '/enforcement-policy', labelKey: 'footer.legal', visibility: 'public', surfaces: [], sitemap: true, localized: true, seoKey: 'enforcementPolicy' },
  { key: 'backgroundCheck', path: '/legal/background-check', labelKey: 'footer.backgroundCheck', visibility: 'public', surfaces: [], sitemap: true, localized: true, seoKey: 'legalBackgroundCheck' },
  { key: 'arbitration', path: '/legal/arbitration', labelKey: 'footer.arbitration', visibility: 'public', surfaces: [], sitemap: true, localized: true, seoKey: 'legalArbitration' },
  { key: 'escrowPolicy', path: '/legal/escrow-policy', labelKey: 'footer.escrowPolicy', visibility: 'public', surfaces: [], sitemap: true, localized: true, seoKey: 'legalEscrowPolicy' },
  { key: 'accountTermination', path: '/legal/account-termination', labelKey: 'footer.accountTermination', visibility: 'public', surfaces: [], sitemap: true, localized: true, seoKey: 'legalAccountTermination' },
  { key: 'disputeResolution', path: '/legal/dispute-resolution', labelKey: 'footer.disputeResolution', visibility: 'public', surfaces: [], sitemap: true, localized: true, seoKey: 'legalDisputeResolution' },
  { key: 'independentContractor', path: '/legal/independent-contractor', labelKey: 'footer.independentContractor', visibility: 'public', surfaces: [], sitemap: true, localized: true, seoKey: 'legalIndependentContractor' },
];

const RESERVED_ROUTE_ALIASES = LEGAL_LINKS.flatMap((link) => (
  (link.aliases || []).map((alias) => ({ alias, canonical: link.path, key: link.key }))
));

const RESERVED_ROUTE_SLUGS = [...new Set([
  ...LEGAL_LINKS.map((link) => link.path.split('/').filter(Boolean)[0]),
  ...RESERVED_ROUTE_ALIASES.map((entry) => entry.alias.split('/').filter(Boolean)[0]),
])];

function legalLinksForSurface(surface, options = {}) {
  const access = new Set(options.access || []);
  const isHidden = typeof options.isHidden === 'function' ? options.isHidden : () => false;
  return LEGAL_LINKS.filter((link) => {
    if (surface && !link.surfaces.includes(surface)) return false;
    if (link.visibility === 'invite-only' && !access.has(link.key)) return false;
    if (link.visibility === 'hidden') return false;
    if (isHidden(link.path)) return false;
    return true;
  });
}

function legalLinkByPath(pathname) {
  if (typeof pathname !== 'string') return null;
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return LEGAL_LINKS.find((link) => link.path === normalized) || null;
}

function canonicalLegalPath(pathname) {
  if (typeof pathname !== 'string') return null;
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const alias = RESERVED_ROUTE_ALIASES.find((entry) => entry.alias === normalized);
  if (alias) return alias.canonical;
  return legalLinkByPath(normalized)?.path || null;
}

function legalSitemapPaths() {
  return LEGAL_LINKS.filter((link) => link.sitemap && link.visibility === 'public').map((link) => link.path);
}

function legalLocalizedPaths() {
  return LEGAL_LINKS.filter((link) => link.localized && link.visibility === 'public').map((link) => link.path);
}

module.exports = { LEGAL_LINKS, RESERVED_ROUTE_ALIASES, RESERVED_ROUTE_SLUGS, legalLinksForSurface, legalLinkByPath, canonicalLegalPath, legalSitemapPaths, legalLocalizedPaths };
