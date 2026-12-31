// server/middleware/prerenderHelperProfile.js
// Pre-renders SEO shell for public marketing pages (production only):
//   /               → Organization + WebSite JSON-LD
//   /helpers        → CollectionPage JSON-LD + meta
//   /:slug → canonical public profile (helper or business, D-2361)
//   /helpers/:uuid, /h/:slug, /b/:slug, /businesses/public/:id → 301 to /:slug
//     when a slug is claimed (typed paths serve only ambiguous duplicates)
//
// Canonical URLs use APP_URL / CLIENT_URL (see server/utils/publicSiteUrl.js).

const { decoratePublicStartup, previewEligible, loadPreview } = require('./publicStartupPreview');
const { resolvePublicStartupPolicy } = require('../services/publicStartupVisibility');
const fs = require('fs');
const path = require('path');
const pool = require('../db');
const logger = require('../utils/logger');
const escapeHtml = require('../utils/escapeHtml');
const { getPublicSiteUrl, absoluteUrl } = require('../utils/publicSiteUrl');
const { buildPublicProfileDescription } = require('../utils/seoProfileDescription');
const { resolvePublicDisplayName } = require('../utils/publicDisplayName');
const { createTtlCache } = require('../utils/processState');
const { isPageHidden } = require('../services/pageVisibility');
const { validateSlug, rootSlugPath, typedProfilePath } = require('../utils/profileSlug');
const { resolveRootSlug, canonicalPathForProfile } = require('../services/profileSlugResolver');
const { streamPrerenderHtml } = require('../utils/prerenderStream');

// 301 to a canonical path, preserving the query string (tracked links).
function redirectCanonical(req, res, canonicalPath) {
  const target = new URL(req.originalUrl, base());
  target.pathname = canonicalPath;
  return res.redirect(301, target.toString());
}

let cachedTemplate = null;
const SEO_LANGUAGES = new Set(['en', 'es', 'fr', 'ht', 'ar']);
const OG_LOCALES = { en: 'en_US', es: 'es_ES', fr: 'fr_FR', ht: 'ht_HT', ar: 'ar_AR' };
const STATUS_SITE_URL = 'https://status.oxsteed.com';
const MEDIA_POST_SHARE_COPY = {
  en: { onMedia: 'on OxSteed Media', shared: (author) => `${author} shared an update on OxSteed Media.`, eyebrow: 'OXSTEED · OXSTEED MEDIA' },
  es: { onMedia: 'en OxSteed Media', shared: (author) => `${author} compartió una actualización en OxSteed Media.`, eyebrow: 'OXSTEED · OXSTEED MEDIA' },
  fr: { onMedia: 'sur OxSteed Media', shared: (author) => `${author} a partagé une mise à jour sur OxSteed Media.`, eyebrow: 'OXSTEED · OXSTEED MEDIA' },
  ht: { onMedia: 'sou OxSteed Media', shared: (author) => `${author} pataje yon mizajou sou OxSteed Media.`, eyebrow: 'OXSTEED · OXSTEED MEDIA' },
  ar: { onMedia: 'على OxSteed Media', shared: (author) => `شارك ${author} تحديثًا على OxSteed Media.`, eyebrow: 'OXSTEED · OXSTEED MEDIA' },
};
const SEO_COPY_KEYS = {
  '/': { title: 'pageMeta.defaults.title', description: 'pageMeta.defaults.description' },
  '/about': { title: 'aboutPage.title', description: 'aboutPage.mission' },
  '/join': { title: 'join.heroTitle', description: 'join.heroSubtitle' },
  '/jobs': { title: 'jobsDir.metaTitle', description: 'jobsDir.metaDescription' },
  '/careers': { title: 'careers.metaTitle', description: 'careers.metaDesc' },
  '/helpers': { title: 'helpersDir.heroTitle', description: 'helpersDir.metaDescription' },
  '/how-it-works': { title: 'howItWorks.title', description: 'howItWorks.subtitle' },
  '/help/restaurant': { title: 'publicSeo.help.restaurant.title', description: 'publicSeo.help.restaurant.description' },
  '/help/manager': { title: 'publicSeo.help.manager.title', description: 'publicSeo.help.manager.description' },
  '/help/pos': { title: 'publicSeo.help.pos.title', description: 'publicSeo.help.pos.description' },
  '/help/kitchen': { title: 'publicSeo.help.kitchen.title', description: 'publicSeo.help.kitchen.description' },
  '/help/display': { title: 'publicSeo.help.display.title', description: 'publicSeo.help.display.description' },
  '/help/inventory': { title: 'publicSeo.help.inventory.title', description: 'publicSeo.help.inventory.description' },
  '/help/crew': { title: 'publicSeo.help.crew.title', description: 'publicSeo.help.crew.description' },
  '/help/runner': { title: 'publicSeo.help.runner.title', description: 'publicSeo.help.runner.description' },
  '/restaurants': { title: 'food.home.title', description: 'food.home.subtitle' },
  '/terms': { title: 'termsPage.title' },
  '/privacy': { title: 'privacyPage.title' },
  '/privacy/upcoming': { title: 'growthInsights.upcoming', description: 'growthInsights.noPolicy' },
  '/security': { title: 'securityPolicyPage.title', description: 'securityPolicyPage.section1Text' },
  '/accessibility': { title: 'accessibilityPage.title', description: 'accessibilityPage.overview' },
  '/enforcement-policy': { title: 'enforcementPolicy.pageTitle', description: 'enforcementPolicy.pageDescription' },
  '/do-not-sell': { title: 'doNotSellPage.title', description: 'doNotSellPage.doesNotSellText1' },
  '/cookie-policy': { title: 'cookiePolicyPage.title', description: 'cookiePolicyPage.section1Text' },
  '/legal/background-check': { title: 'backgroundCheck.title', description: 'backgroundCheck.description' },
  '/legal/arbitration': { title: 'arbitration.title', description: 'arbitration.description' },
  '/legal/escrow-policy': { title: 'escrowPolicy.title', description: 'escrowPolicy.description' },
  '/legal/account-termination': { title: 'accountTermination.pageTitle', description: 'accountTermination.pageDescription' },
  '/legal/dispute-resolution': { title: 'disputeResolution.pageTitle', description: 'disputeResolution.pageDescription' },
  '/legal/independent-contractor': { title: 'contractorAgreement.pageTitle', description: 'contractorAgreement.pageDescription' },
  '/consulting-intake': { title: 'consulting.intakePageTitle', description: 'consulting.intakePageDesc' },
  '/direct': { title: 'publicSeo.direct.services.title', description: 'publicSeo.direct.services.description' },
  '/direct/services': { title: 'publicSeo.direct.services.title', description: 'publicSeo.direct.services.description' },
  '/direct/skills': { title: 'directCatalog.categoryDirectoryTitle', description: 'directCatalog.categoryDirectorySubtitle' },
  '/direct/tools': { title: 'directCatalog.toolsDirectoryTitle', description: 'directCatalog.toolsDirectorySubtitle' },
  '/direct/request-quote': { title: 'directPortal.request.title', description: 'directPortal.request.subtitle' },
  '/direct/request-quote/thanks': { title: 'directPortal.thanks.title', description: 'directPortal.thanks.subtitle' },
  '/delivery': { title: 'deliveryLanding.metaTitle', description: 'deliveryLanding.metaDescription' },
  '/qr-generator': { title: 'qrLanding.metaTitle', description: 'qrLanding.metaDescription' },
  '/direct/view-quote': { title: 'directPortal.lookup.title', description: 'directPortal.lookup.subtitle' },
  '/support/escalation': { title: 'support.escalation.pageTitle', description: 'support.escalation.pageDesc' },
  '/status': { title: 'statusPage.metaTitle', description: 'statusPage.metaDescription' },
  '/media': { title: 'media.feed.metaTitle', description: 'media.feed.metaDescription' },
};
const seoLocaleCache = createTtlCache({ name: 'seo-locale', ttlMs: 60 * 60 * 1000, maxEntries: 32 });
const seoContentLocaleCache = createTtlCache({ name: 'seo-content-locale', ttlMs: 60 * 60 * 1000, maxEntries: 512 });

function getRequestedLanguage(req) {
  const raw = req?.query?.lang || req?.query?.lng || req?.query?.locale;
  const language = String(raw || '').trim().toLowerCase().split(/[-_]/)[0];
  return SEO_LANGUAGES.has(language) ? language : 'en';
}

function getLocalizedRequestUrl(pagePath, req) {
  const origin = getPublicSiteUrl();
  const language = getRequestedLanguage(req);
  if (language === 'en') return `${origin}${pagePath}`;
  return `${origin}${pagePath}?lang=${language}`;
}

function setDocumentLanguage(html, language) {
  return html.replace(/<html\s+lang="[^"]*"/i, `<html lang="${escapeHtml(language)}"`);
}

function getNestedValue(value, key) {
  return key.split('.').reduce((current, segment) => current?.[segment], value);
}

function getSeoLocale(language) {
  if (seoLocaleCache.has(language)) return seoLocaleCache.get(language);
  try {
    const localePath = path.join(__dirname, '../../client/src/locales', `${language}.json`);
    const locale = JSON.parse(fs.readFileSync(localePath, 'utf-8'));
    // Homepage defaults live in the common namespace rather than the legacy catalog.
    const commonPath = path.join(__dirname, '../../client/src/i18n/locales', language, 'common.json');
    try {
      const common = JSON.parse(fs.readFileSync(commonPath, 'utf-8'));
      if (common.pageMeta) locale.pageMeta = common.pageMeta;
    } catch (commonErr) {
      logger.warn('[prerender] Common SEO locale catalog unavailable', { language, error: commonErr.message });
    }
    seoLocaleCache.set(language, locale);
    return locale;
  } catch (err) {
    logger.warn('[prerender] SEO locale catalog unavailable', { language, error: err.message });
    seoLocaleCache.set(language, null);
    return null;
  }
}

function getSeoContentLocale(section, language) {
  const cacheKey = `${section}:${language}`;
  if (seoContentLocaleCache.has(cacheKey)) return seoContentLocaleCache.get(cacheKey);
  try {
    const localePath = path.join(__dirname, '../../client/src/locales', section, `${language}.content.json`);
    const locale = JSON.parse(fs.readFileSync(localePath, 'utf-8'));
    seoContentLocaleCache.set(cacheKey, locale);
    return locale;
  } catch (err) {
    logger.warn('[prerender] SEO legal content catalog unavailable', { section, language, error: err.message });
    seoContentLocaleCache.set(cacheKey, null);
    return null;
  }
}

function firstContentParagraph(content) {
  const blocks = content?.sections?.['1']?.blocks;
  const paragraph = Array.isArray(blocks) ? blocks.find((block) => block?.type === 'p') : null;
  if (!paragraph) return null;
  if (paragraph.text) return paragraph.text;
  if (!Array.isArray(paragraph.segments)) return null;
  return paragraph.segments.map((segment) => {
    if (typeof segment === 'string') return segment;
    if (segment?.strong) return segment.strong;
    if (segment?.mailto) return segment.mailto;
    if (segment?.routeLink?.label) return segment.routeLink.label;
    return '';
  }).join(' ');
}

function getLocalizedSeoCopy(pagePath, page, req) {
  const language = getRequestedLanguage(req);
  if (language === 'en') return page;
  const keys = SEO_COPY_KEYS[pagePath];
  const locale = keys ? getSeoLocale(language) : null;
  const title = keys && locale ? getNestedValue(locale, keys.title) : null;
  let description = keys?.description && locale ? getNestedValue(locale, keys.description) : null;
  if (pagePath === '/direct/request-quote' && locale) {
    const requestSubtitle = getNestedValue(locale, 'directPortal.request.subtitle');
    const serviceArea = getNestedValue(locale, 'homePage.company.serviceArea');
    if (requestSubtitle && serviceArea) description = `${requestSubtitle} ${serviceArea}.`;
  }
  if (!description && pagePath === '/terms') {
    description = firstContentParagraph(getSeoContentLocale('terms', language));
  }
  if (!description && pagePath === '/privacy') {
    description = firstContentParagraph(getSeoContentLocale('privacy', language));
  }
  return {
    ...page,
    ...(title ? {
      title: /\|\s*OxSteed\s*$/i.test(String(title).trim())
        ? String(title).trim()
        : `${String(title).trim()} | OxSteed`,
    } : {}),
    ...(description ? { description: String(description).replace(/\s+/g, ' ').trim().slice(0, 320) } : {}),
  };
}

function getTemplate() {
  if (cachedTemplate && process.env.NODE_ENV === 'production') return cachedTemplate;
  try {
    cachedTemplate = fs.readFileSync(
      path.join(__dirname, '../../client/dist/index.html'),
      'utf-8',
    );
    return cachedTemplate;
  } catch (err) {
    logger.error('[prerender] Failed to read index.html template', { error: err.message });
    return null;
  }
}

function replaceMeta(html, { title, description, url, ogType = 'website', image }) {
  const img = image || `${getPublicSiteUrl()}/icons/icon-192.png`;
  let language = 'en';
  try {
    language = getRequestedLanguage({ query: Object.fromEntries(new URL(url).searchParams.entries()) });
  } catch (_) {
    // Keep English metadata if a caller supplies a non-URL value.
  }
  const ogLocale = OG_LOCALES[language] || OG_LOCALES.en;
  let out = html
    .replace(/<title>[^<]*<\/title>/, `<title data-rh="true">${escapeHtml(title)}</title>`)
    .replace(
      /<meta\s+(?:data-rh="true"\s+)?name="description"\s+content="[^"]*"\s*\/?>/,
      `<meta data-rh="true" name="description" content="${escapeHtml(description)}" />`,
    )
    .replace(
      /<meta\s+(?:data-rh="true"\s+)?property="og:site_name"\s+content="[^"]*"\s*\/?>/,
      `<meta data-rh="true" property="og:site_name" content="OxSteed" />`,
    )
    .replace(
      /<meta\s+(?:data-rh="true"\s+)?property="og:title"\s+content="[^"]*"\s*\/?>/,
      `<meta data-rh="true" property="og:title" content="${escapeHtml(title)}" />`,
    )
    .replace(
      /<meta\s+(?:data-rh="true"\s+)?property="og:description"\s+content="[^"]*"\s*\/?>/,
      `<meta data-rh="true" property="og:description" content="${escapeHtml(description)}" />`,
    )
    .replace(
      /<meta\s+(?:data-rh="true"\s+)?property="og:url"\s+content="[^"]*"\s*\/?>/,
      `<meta data-rh="true" property="og:url" content="${escapeHtml(url)}" />`,
    )
    .replace(
      /<meta\s+(?:data-rh="true"\s+)?property="og:type"\s+content="[^"]*"\s*\/?>/,
      `<meta data-rh="true" property="og:type" content="${escapeHtml(ogType)}" />`,
    )
    .replace(
      /<meta\s+(?:data-rh="true"\s+)?property="og:locale"\s+content="[^"]*"\s*\/?>/,
      `<meta data-rh="true" property="og:locale" content="${ogLocale}" />`,
    )
    .replace(
      /<meta\s+(?:data-rh="true"\s+)?name="twitter:title"\s+content="[^"]*"\s*\/?>/,
      `<meta data-rh="true" name="twitter:title" content="${escapeHtml(title)}" />`,
    )
    .replace(
      /<meta\s+(?:data-rh="true"\s+)?name="twitter:card"\s+content="[^"]*"\s*\/?>/,
      '<meta data-rh="true" name="twitter:card" content="summary_large_image" />',
    )
    .replace(
      /<meta\s+(?:data-rh="true"\s+)?name="twitter:site"\s+content="[^"]*"\s*\/?>/,
      '<meta data-rh="true" name="twitter:site" content="@oxsteed" />',
    )
    .replace(
      /<meta\s+(?:data-rh="true"\s+)?name="twitter:description"\s+content="[^"]*"\s*\/?>/,
      `<meta data-rh="true" name="twitter:description" content="${escapeHtml(description)}" />`,
    );

  // Some production shell templates omit a title entirely. Ensure crawlers
  // still receive the page title when the regex above had nothing to replace.
  if (!/<title(?:\s|>)/i.test(out)) {
    out = out.replace('</head>', `<title data-rh="true">${escapeHtml(title)}</title>\n</head>`);
  }

  if (!/<meta\s+(?:data-rh="true"\s+)?property="og:locale"/.test(out)) {
    out = out.replace('</head>', `<meta data-rh="true" property="og:locale" content="${ogLocale}" />\n</head>`);
  }
  if (!/<meta\s+(?:data-rh="true"\s+)?name="twitter:card"/.test(out)) {
    out = out.replace('</head>', '<meta data-rh="true" name="twitter:card" content="summary_large_image" />\n</head>');
  }
  if (!/<meta\s+(?:data-rh="true"\s+)?name="twitter:site"/.test(out)) {
    out = out.replace('</head>', '<meta data-rh="true" name="twitter:site" content="@oxsteed" />\n</head>');
  }
  const alternateLocales = Object.entries(OG_LOCALES)
    .filter(([code]) => code !== language)
    .map(([, locale]) => `<meta data-rh="true" property="og:locale:alternate" content="${locale}" />`)
    .join('\n');
  out = out.replace(
    /<meta\s+(?:data-rh="true"\s+)?property="og:locale:alternate"\s+content="[^"]*"\s*\/?>\s*/g,
    '',
  );
  out = out.replace('</head>', `${alternateLocales}\n</head>`);

  if (/<meta\s+(?:data-rh="true"\s+)?property="og:image"/.test(out)) {
    out = out.replace(
      /<meta\s+(?:data-rh="true"\s+)?property="og:image"\s+content="[^"]*"\s*\/?>/,
      `<meta data-rh="true" property="og:image" content="${escapeHtml(img)}" />`,
    );
  } else {
    out = out.replace('</head>', `<meta data-rh="true" property="og:image" content="${escapeHtml(img)}" />\n</head>`);
  }

  if (/<meta\s+(?:data-rh="true"\s+)?name="twitter:image"/.test(out)) {
    out = out.replace(
      /<meta\s+(?:data-rh="true"\s+)?name="twitter:image"\s+content="[^"]*"\s*\/?>/,
      `<meta data-rh="true" name="twitter:image" content="${escapeHtml(img)}" />`,
    );
  } else {
    out = out.replace('</head>', `<meta data-rh="true" name="twitter:image" content="${escapeHtml(img)}" />\n</head>`);
  }

  const canon = `<link data-rh="true" rel="canonical" href="${escapeHtml(url)}" />`;
  if (/<link\s+(?:data-rh="true"\s+)?rel="canonical"/.test(out)) {
    out = out.replace(/<link\s+(?:data-rh="true"\s+)?rel="canonical"\s+href="[^"]*"\s*\/?>/, canon);
  } else {
    out = out.replace('</head>', `${canon}\n</head>`);
  }

  return out;
}

function replaceRobots(html, content) {
  const tag = `<meta data-rh="true" name="robots" content="${escapeHtml(content)}" />`;
  if (/<meta\s+(?:data-rh="true"\s+)?name="robots"\s+content="[^"]*"\s*\/?>/.test(html)) {
    return html.replace(/<meta\s+(?:data-rh="true"\s+)?name="robots"\s+content="[^"]*"\s*\/?>/, tag);
  }
  return html.replace('</head>', `${tag}\n</head>`);
}

function sendSeoNotFound(template, res, url, title, description) {
  let html = replaceMeta(template, { title, description, url, image: `${base()}/icons/icon-512.png` });
  html = replaceRobots(html, 'noindex, nofollow');
  res.set('Content-Type', 'text/html');
  res.set('Cache-Control', 'public, max-age=60, s-maxage=60');
  res.status(404);
  return streamPrerenderHtml(res, html);
}

function injectJsonLd(html, data) {
  const script = `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
  return html.replace('</head>', `${script}\n</head>`);
}

function addLanguageAlternates(html, url) {
  const languages = ['en', 'es', 'fr', 'ht', 'ar', 'x-default'];
  const links = languages.map((language) => {
    if (language === 'x-default') {
      return `<link data-rh="true" rel="alternate" hreflang="x-default" href="${escapeHtml(url)}" />`;
    }
    if (language === 'en') {
      return `<link data-rh="true" rel="alternate" hreflang="en" href="${escapeHtml(url)}" />`;
    }
    const separator = url.includes('?') ? '&' : '?';
    return `<link data-rh="true" rel="alternate" hreflang="${language}" href="${escapeHtml(`${url}${separator}lang=${language}`)}" />`;
  }).join('\n');
  return html.replace('</head>', `${links}\n</head>`);
}

function buildBreadcrumbJsonLd(pageTitle, url, req, language = getRequestedLanguage(req)) {
  const currentName = String(pageTitle || 'OxSteed')
    .replace(/\s*\|\s*OxSteed\s*$/i, '')
    .trim() || 'OxSteed';

  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    inLanguage: language,
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'OxSteed',
        item: language === 'en' ? `${base()}/` : getLocalizedRequestUrl('/', req),
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: currentName,
        item: url,
      },
    ],
  };
}

const MARKETING_SHELL_LINKS = {
  '/': [
    ['/helpers', 'Find local helpers'],
    ['/jobs', 'Browse local jobs'],
    ['/restaurants', 'Local Food Directory'],
    ['/direct/services', 'OxSteed Direct services'],
    ['/direct/service-area', 'Check the service area'],
    ['/support/escalation', 'Contact OxSteed support'],
  ],
  '/helpers': [
    ['/jobs', 'Browse local jobs'],
    ['/direct/services', 'Explore OxSteed Direct services'],
    ['/direct/service-area', 'Check the service area'],
  ],
  '/jobs': [
    ['/helpers', 'Find local helpers'],
    ['/direct/services', 'Explore OxSteed Direct services'],
    ['/direct/service-area', 'Check the service area'],
  ],
  '/restaurants': [
    ['/helpers', 'Find local helpers'],
    ['/jobs', 'Browse local jobs'],
    ['/direct/services', 'Explore OxSteed Direct services'],
  ],
  '/direct': [
    ['/direct/services', 'View Direct services'],
    ['/direct/request-quote', 'Request a quote'],
    ['/direct/service-area', 'Check the service area'],
    ['/direct/view-quote', 'View your quote'],
  ],
  '/direct/services': [
    ['/direct/request-quote', 'Request a quote'],
    ['/direct/service-area', 'Check the service area'],
    ['/direct/view-quote', 'View your quote'],
  ],
  '/direct/request-quote': [
    ['/direct/services', 'View Direct services'],
    ['/direct/service-area', 'Check the service area'],
    ['/direct/view-quote', 'View your quote'],
  ],
  '/support/escalation': [
    ['/direct/services', 'Explore OxSteed Direct services'],
    ['/direct/service-area', 'Check the service area'],
  ],
};

const MARKETING_SHELL_NAV_COPY = {
  en: {
    explore: 'Explore OxSteed',
    findHelpers: 'Find local helpers',
    browseJobs: 'Browse local jobs',
    restaurants: 'Local Food Directory',
    directServices: 'OxSteed Direct services',
    checkArea: 'Check the service area',
    contactSupport: 'Contact OxSteed support',
    join: 'Join OxSteed',
    viewDirectServices: 'View Direct services',
    requestQuote: 'Request a quote',
    viewQuote: 'View your quote',
  },
  es: {
    explore: 'Explora OxSteed',
    findHelpers: 'Encuentra ayudantes locales',
    browseJobs: 'Explora trabajos locales',
    restaurants: 'Restaurantes OxSteed',
    directServices: 'Servicios Direct de OxSteed',
    checkArea: 'Consulta el \u00e1rea de servicio',
    contactSupport: 'Contacta al soporte de OxSteed',
    join: '\u00danete a OxSteed',
    viewDirectServices: 'Ver servicios Direct',
    requestQuote: 'Solicitar una cotizaci\u00f3n',
    viewQuote: 'Ver tu cotizaci\u00f3n',
  },
  fr: {
    explore: 'D\u00e9couvrez OxSteed',
    findHelpers: 'Trouver des aides locales',
    browseJobs: 'Parcourir les missions locales',
    restaurants: 'Restaurants OxSteed',
    directServices: 'Services OxSteed Direct',
    checkArea: 'V\u00e9rifier la zone de service',
    contactSupport: 'Contacter le support OxSteed',
    join: 'Rejoindre OxSteed',
    viewDirectServices: 'Voir les services Direct',
    requestQuote: 'Demander un devis',
    viewQuote: 'Voir votre devis',
  },
  ht: {
    explore: 'Eksplore OxSteed',
    findHelpers: 'Jwenn \u00e8d\u00e8 lokal',
    browseJobs: 'Gade travay lokal yo',
    restaurants: 'Restoran OxSteed',
    directServices: 'S\u00e8vis OxSteed Direct',
    checkArea: 'Verifye z\u00f2n s\u00e8vis la',
    contactSupport: 'Kontakte sip\u00f2 OxSteed',
    join: 'Antre nan OxSteed',
    viewDirectServices: 'W\u00e8 s\u00e8vis Direct yo',
    requestQuote: 'Mande yon pri',
    viewQuote: 'W\u00e8 pri ou a',
  },
  ar: {
    explore: '\u0627\u0633\u062a\u0643\u0634\u0641 OxSteed',
    findHelpers: '\u0627\u0628\u062d\u062b \u0639\u0646 \u0645\u0633\u0627\u0639\u062f\u064a\u0646 \u0645\u062d\u0644\u064a\u064a\u0646',
    browseJobs: '\u062a\u0635\u0641\u062d \u0627\u0644\u0648\u0638\u0627\u0626\u0641 \u0627\u0644\u0645\u062d\u0644\u064a\u0629',
    restaurants: '\u0645\u0637\u0627\u0639\u0645 OxSteed',
    directServices: '\u062e\u062f\u0645\u0627\u062a OxSteed Direct',
    checkArea: '\u062a\u062d\u0642\u0642 \u0645\u0646 \u0645\u0646\u0637\u0642\u0629 \u0627\u0644\u062e\u062f\u0645\u0629',
    contactSupport: '\u062a\u0648\u0627\u0635\u0644 \u0645\u0639 \u062f\u0639\u0645 OxSteed',
    join: '\u0627\u0646\u0636\u0645 \u0625\u0644\u0649 OxSteed',
    viewDirectServices: '\u0639\u0631\u0636 \u062e\u062f\u0645\u0627\u062a Direct',
    requestQuote: '\u0627\u0637\u0644\u0628 \u0639\u0631\u0636 \u0633\u0639\u0631',
    viewQuote: '\u0639\u0631\u0636 \u0639\u0631\u0636 \u0627\u0644\u0633\u0639\u0631 \u0627\u0644\u062e\u0627\u0635 \u0628\u0643',
  },
};

function getMarketingShellNavCopy(req, label) {
  const language = getRequestedLanguage(req);
  const copy = MARKETING_SHELL_NAV_COPY[language] || MARKETING_SHELL_NAV_COPY.en;
  const labelKey = {
    'Find local helpers': 'findHelpers',
    'Browse local jobs': 'browseJobs',
    'Local Food Directory': 'restaurants',
    'OxSteed Direct services': 'directServices',
    'Check the service area': 'checkArea',
    'Contact OxSteed support': 'contactSupport',
    'Join OxSteed': 'join',
    'View Direct services': 'viewDirectServices',
    'Request a quote': 'requestQuote',
    'View your quote': 'viewQuote',
  }[label];
  return copy[labelKey] || label;
}

function getMarketingShellTranslation(req, key, fallback) {
  const language = getRequestedLanguage(req);
  if (language === 'en') return fallback;
  const locale = getSeoLocale(language);
  return getNestedValue(locale, key) || fallback;
}

const DIRECT_SERVICE_AREA_LABELS = {
  en: 'Service area',
  es: '\u00c1rea de servicio',
  fr: 'Zone de service',
  ht: 'Z\u00f2n s\u00e8vis',
  ar: '\u0645\u0646\u0637\u0642\u0629 \u0627\u0644\u062e\u062f\u0645\u0629',
};

function buildDirectMarketingShellContent(pagePath, page, req) {
  if (!['/direct', '/direct/services', '/direct/request-quote'].includes(pagePath)) return '';

  const services = [
    getMarketingShellTranslation(req, 'homePage.company.serviceTypes.homeHelp', 'Home help'),
    getMarketingShellTranslation(req, 'homePage.company.serviceTypes.toolBased', 'Tool-based jobs'),
    getMarketingShellTranslation(req, 'homePage.company.serviceTypes.delivery', 'Delivery and hauling'),
    getMarketingShellTranslation(req, 'homePage.company.serviceTypes.cleanup', 'Cleanup and setup'),
  ];
  const cities = ['Springfield, Ohio', 'Dayton, Ohio', 'Columbus, Ohio', 'Beavercreek, Ohio', 'Fairborn, Ohio', 'Urbana, Ohio'];
  const servicesLabel = getMarketingShellTranslation(req, 'homePage.company.services', 'Services');
  const travelLabel = getMarketingShellTranslation(req, 'homePage.company.travelCities', 'Travel cities');
  const coverageLabel = DIRECT_SERVICE_AREA_LABELS[getRequestedLanguage(req)] || DIRECT_SERVICE_AREA_LABELS.en;

  return `<section aria-label="${escapeHtml(coverageLabel)}" style="margin-top:2rem;">
      <h2>${escapeHtml(coverageLabel)}</h2>
      <p>${escapeHtml(page.description)} ${escapeHtml(travelLabel)}: ${cities.map(escapeHtml).join(', ')}.</p>
      <h2 style="margin-top:1.5rem;">${escapeHtml(servicesLabel)}</h2>
      <ul>${services.map((service) => `<li>${escapeHtml(service)}</li>`).join('')}</ul>
    </section>`;
}

function buildMarketingStaticShell(page, pagePath, req) {
  const title = String(page.title || 'OxSteed')
    .replace(/\s*\|\s*OxSteed\s*$/i, '')
    .trim();
  const description = String(page.description || '').trim();
  const links = MARKETING_SHELL_LINKS[pagePath] || [];
  const directContentHtml = buildDirectMarketingShellContent(pagePath, page, req);
  const navCopy = MARKETING_SHELL_NAV_COPY[getRequestedLanguage(req)] || MARKETING_SHELL_NAV_COPY.en;
  const linksHtml = links.length
    ? `<nav aria-label="${escapeHtml(navCopy.explore)}" style="margin-top:2rem;">
        <p style="font-weight:600;">${escapeHtml(navCopy.explore)}</p>
        <ul style="display:flex;flex-wrap:wrap;gap:.75rem 1.25rem;padding-left:1.25rem;">
          ${links.map(([linkPath, label]) => `<li><a href="${escapeHtml(getLocalizedRequestUrl(linkPath, req))}">${escapeHtml(getMarketingShellNavCopy(req, label))}</a></li>`).join('')}
        </ul>
      </nav>`
    : '';
  return `<div id="ssr-shell" class="oxsteed-ssr-shell" data-seo-page="${escapeHtml(pagePath)}" style="max-width:64rem;margin:0 auto;padding:3rem 1rem;">
    <article>
      <p style="display:flex;align-items:center;gap:.5rem;letter-spacing:.12em;text-transform:uppercase;font-size:.75rem;"><img src="/icons/icon-192.png" alt="" width="28" height="28" style="border-radius:7px;">OxSteed</p>
      <h1>${escapeHtml(title)}</h1>
      ${description ? `<p>${escapeHtml(description)}</p>` : ''}
      ${directContentHtml}
      ${linksHtml}
    </article>
  </div>`;
}

const MARKETING_PAGES = {
  '/about': {
    title: 'About OxSteed | Local Help and Services',
    description: 'Learn how OxSteed connects customers with trusted local helpers, businesses, tools, and services.',
  },
  '/join': {
    title: 'Join OxSteed | Find Local Work or Post a Job',
    description: 'Join OxSteed to find local work, offer your skills, or connect with trusted help near you.',
  },
  '/jobs': {
    title: 'Browse Local Jobs | OxSteed',
    description: 'Browse local service jobs and connect with customers who need dependable help.',
    schemaType: 'CollectionPage',
  },
  '/careers': {
    title: 'Careers at OxSteed',
    description: 'Find shift, part-time and full-time work with OxSteed and verified businesses. Pay is shown on every role.',
    schemaType: 'CollectionPage',
  },
  '/discover': {
    title: 'Discover Local Help, Jobs, and Services | OxSteed',
    description: 'Search OxSteed for trusted local helpers, service jobs, businesses, tools, and services near you.',
    noIndex: true,
  },
  '/how-it-works': {
    title: 'How OxSteed Works | Local Help Made Simple',
    description: 'See how OxSteed helps customers post jobs, compare bids, hire local helpers, and pay securely.',
  },
  '/learn': {
    title: 'OxSteed Learn | Practical Home and Business Guides',
    description: 'Explore practical guides for home maintenance, local services, tools, business, and everyday planning.',
    noIndex: true,
  },
  '/help/restaurant': {
    title: 'OxSteed Restaurant Help Center | Ordering and Support',
    description: 'Learn how customers use Local Food Directory to browse menus, place orders, track food, and request support.',
    schemaType: 'TechArticle',
  },
  '/help/manager': {
    title: 'OxSteed Manager Help Center | Restaurant Operations',
    description: 'Learn how restaurant owners and managers use OxSteed Manager for orders, menus, team access, reports, and support.',
    schemaType: 'TechArticle',
  },
  '/help/pos': {
    title: 'OxSteed POS Help Center | Orders and Payments',
    description: 'Learn how to use OxSteed POS for counter orders, payments, held orders, discounts, shifts, and cash workflows.',
    schemaType: 'TechArticle',
  },
  '/help/kitchen': {
    title: 'OxSteed Kitchen Help Center | Ticket and Prep Workflows',
    description: 'Learn how OxSteed Kitchen handles ticket queues, station prep, expo handoff, item availability, and service history.',
    schemaType: 'TechArticle',
  },
  '/help/display': {
    title: 'OxSteed Display Help Center | Guest Order Status',
    description: 'Learn how OxSteed Display supports guest order status, kiosk flows, and customer-facing restaurant updates.',
    schemaType: 'TechArticle',
  },
  '/help/inventory': {
    title: 'OxSteed Inventory Help Center | Stock and Availability',
    description: 'Learn how OxSteed Inventory supports stock tracking, availability updates, counts, and restaurant operations.',
    schemaType: 'TechArticle',
  },
  '/help/crew': {
    title: 'OxSteed Crew Help Center | Restaurant Team Workflows',
    description: 'Learn how OxSteed Crew supports restaurant staff, assignments, checklists, and daily service coordination.',
    schemaType: 'TechArticle',
  },
  '/help/runner': {
    title: 'OxSteed Runner Help Center | Handoff and Delivery',
    description: 'Learn how OxSteed Runner supports order pickup, handoff, delivery coordination, and service status updates.',
    schemaType: 'TechArticle',
  },
  '/restaurants': {
    title: 'Local Food Directory | Order Local Food',
    description: 'Browse participating local restaurants and order food through OxSteed.',
    schemaType: 'CollectionPage',
  },
  '/products': {
    title: 'OxSteed Marketplace | Tools, Materials, and Supplies',
    description: 'Browse tools, safety gear, hardware, materials, and other products available through the OxSteed marketplace.',
    schemaType: 'CollectionPage',
    noIndex: true,
  },
  '/logistics': {
    title: 'OxSteed Logistics | Group Buying and Global Supply',
    description: 'Explore OxSteed logistics for pooled purchasing, supplier sourcing, freight coordination, and practical supply-chain support.',
    schemaType: 'CollectionPage',
    noIndex: true,
  },
  '/logistics/campaigns': {
    title: 'Pooled Buying Campaigns | OxSteed Logistics',
    description: 'Browse public OxSteed pooled buying campaigns and join group purchasing opportunities across global supply lanes.',
    schemaType: 'CollectionPage',
    noIndex: true,
  },
  '/tool-rentals': {
    title: 'Tool Rentals Near You | OxSteed',
    description: 'Browse tools and equipment available for local rental through OxSteed.',
    noIndex: true,
  },
  '/consulting-intake': {
    title: 'OxSteed Founder Development Program | Start Your Business',
    description: 'Get practical help with setup, branding, website, and launch planning for your local business.',
  },
  '/direct': {
    title: 'OxSteed Direct | Home Services and Local Help',
    description: 'Request reliable home help, tool-based work, delivery, hauling, cleanup, and setup from OxSteed Direct within 60 miles of Springfield, Ohio.',
    schemaType: 'Service',
  },
  '/direct/services': {
    title: 'OxSteed Direct Services | Home Help, Hauling, and More',
    description: 'Explore OxSteed Direct services for home help, tool-based jobs, delivery, hauling, cleanup, and setup within 60 miles of Springfield, Ohio.',
    schemaType: 'Service',
  },
  '/direct/skills': {
    title: 'Direct Skills | OxSteed Direct',
    description: 'Browse every Direct skill category, with live service and tool counts.',
    schemaType: 'CollectionPage',
  },
  '/direct/tools': {
    title: 'Direct Tools and Equipment | OxSteed Direct',
    description: 'See the equipment OxSteed uses to support Direct work.',
    schemaType: 'CollectionPage',
  },
  '/direct/request-quote': {
    title: 'Request a Quote | OxSteed Direct',
    description: 'Tell OxSteed what you need and request a direct service quote with no account required. Service is available within 60 miles of Springfield, Ohio.',
    schemaType: 'Service',
  },
  '/direct/request-quote/thanks': {
    title: 'Quote Request Received | OxSteed Direct',
    description: 'Your OxSteed Direct quote request has been received and is being reviewed.',
    noIndex: true,
  },
  '/delivery': {
    title: 'OxSteed Delivery | Fast Local Delivery',
    description: 'Get food, parcels, and errands delivered by vetted local helpers. Track every delivery in real time.',
    schemaType: 'Service',
  },
  '/qr-generator': {
    title: 'QR Generator | Get Paid with a QR Code',
    description: 'Create a payment QR code in seconds. Customers scan, pay by card, and the money lands in your account.',
    schemaType: 'WebPage',
  },
  '/support/escalation': {
    title: 'OxSteed Support | Get Help From Our Team',
    description: 'Contact OxSteed support for help with jobs, orders, quotes, accounts, and service issues.',
  },
  '/status': {
    title: 'OxSteed Status',
    description: 'Live public status for OxSteed core services, APIs, and infrastructure.',
    noIndex: true,
  },
  '/direct/view-quote': {
    title: 'View Your Quote | OxSteed Direct',
    description: 'Check your OxSteed Direct quote status using your reference ID, ZIP code, and email verification.',
    noIndex: true,
  },
  '/terms': { title: 'Terms of Service | OxSteed', description: 'Review the rules, responsibilities, and terms that apply when you use OxSteed services.', localized: true },
  '/privacy': { title: 'Privacy Policy | OxSteed', description: 'Learn what information OxSteed collects, how we use it, and the choices available to you.', localized: true },
  '/privacy/upcoming': { title: 'Upcoming Privacy Policy | OxSteed', description: 'Review the upcoming OxSteed privacy policy and the changes planned for activity, offers, and partner links.', localized: true },
  '/security': { title: 'Security | OxSteed', description: 'Learn how OxSteed protects accounts, payments, and personal information.', localized: true },
  '/accessibility': { title: 'Accessibility | OxSteed', description: 'Learn about OxSteed accessibility practices and how to request help using our services.', localized: true },
  '/enforcement-policy': { title: 'Enforcement Policy | OxSteed', description: 'Read how OxSteed handles marketplace standards, restrictions, appeals, and account enforcement.', localized: true },
  '/do-not-sell': { title: 'Do Not Sell or Share My Information | OxSteed', description: 'Review OxSteed privacy choices and learn how to exercise data rights.', localized: true },
  '/cookie-policy': { title: 'Cookie Policy | OxSteed', description: 'Learn how OxSteed uses essential, analytics, marketing, and functional cookies.', localized: true },
  '/legal/background-check': { title: 'Background Check Policy | OxSteed', description: 'Read the OxSteed background check policy for helpers and customers.', localized: true },
  '/legal/arbitration': { title: 'Arbitration Policy | OxSteed', description: 'Review the OxSteed arbitration and dispute terms that apply to marketplace and service use.', localized: true },
  '/legal/escrow-policy': { title: 'Escrow Policy | OxSteed', description: 'Learn how OxSteed handles escrow, payment holds, and release conditions.', localized: true },
  '/legal/account-termination': { title: 'Account Termination Policy | OxSteed', description: 'Learn when OxSteed may suspend or close an account and how appeals and data handling work.', localized: true },
  '/legal/dispute-resolution': { title: 'Dispute Resolution | OxSteed', description: 'Learn how to report an issue and resolve disputes involving OxSteed jobs, payments, and services.', localized: true },
  '/legal/independent-contractor': { title: 'Independent Contractor Policy | OxSteed', description: 'Review the OxSteed independent contractor responsibilities, marketplace standards, and service terms.', localized: true },
};

const DIRECT_SERVICE_AREA = {
  '@type': 'GeoCircle',
  name: 'Within 60 miles of Springfield, Ohio',
  geoMidpoint: {
    '@type': 'GeoCoordinates',
    latitude: 39.9528,
    longitude: -83.7804,
  },
  geoRadius: 96560.64,
};

const DIRECT_SERVICE_AREA_NAMES = {
  en: 'Within 60 miles of Springfield, Ohio',
  es: 'A menos de 60 millas de Springfield, Ohio',
  fr: 'Dans un rayon de 60 miles autour de Springfield, Ohio',
  ht: 'Nan yon distans 60 mil ak Springfield, Ohio',
  ar: '\u0636\u0645\u0646 60 \u0645\u064a\u0644\u0627\u064b \u0645\u0646 Springfield\u060c Ohio',
};

function getDirectServiceArea(req) {
  const language = getRequestedLanguage(req);
  return { ...DIRECT_SERVICE_AREA, name: DIRECT_SERVICE_AREA_NAMES[language] || DIRECT_SERVICE_AREA_NAMES.en };
}

async function handleMarketingPage(pagePath, template, res, req) {
  const page = getLocalizedSeoCopy(pagePath, MARKETING_PAGES[pagePath], req);
  const origin = base();
    const language = getRequestedLanguage(req);
  const baseUrl = `${origin}${pagePath}`;
  const url = getLocalizedRequestUrl(pagePath, req);
  const schema = {
    '@context': 'https://schema.org',
    '@type': page.schemaType || 'WebPage',
    name: page.title,
    description: page.description,
    url,
    inLanguage: getRequestedLanguage(req),
    isPartOf: { '@id': `${origin}/#website` },
    ...(page.schemaType === 'Service' ? {
      provider: { '@id': `${origin}/#organization` },
      areaServed: getDirectServiceArea(req),
    } : {}),
  };
  let html = setDocumentLanguage(
    replaceMeta(template, { title: page.title, description: page.description, url, image: `${origin}/icons/icon-512.png` }),
    language,
  );
  if (page.noIndex) {
    html = replaceRobots(html, 'noindex, nofollow');
  }
  if (page.localized !== false) html = addLanguageAlternates(html, baseUrl);
  html = injectJsonLd(html, schema);
  if (!page.noIndex) html = injectJsonLd(html, buildBreadcrumbJsonLd(page.title, url, req));
  html = html.replace(
    '<div id="root"></div>',
    `<div id="root">${buildMarketingStaticShell(page, pagePath, req)}</div>`,
  );
  res.set('Content-Type', 'text/html');
  res.set('Content-Language', language);
  res.set('Cache-Control', 'public, max-age=300, s-maxage=600');
  if(pagePath==='/join'){
    const previewData=loadPreview();
    const policy=previewEligible(pagePath,req)&&await resolvePublicStartupPolicy(pagePath,previewData?.navigation?.[pagePath],previewData?.navLinks?.[pagePath]);
    html=decoratePublicStartup(html,pagePath,req,res,previewData,policy);
  }
  return streamPrerenderHtml(res,html);
}

const base = () => getPublicSiteUrl();

async function handleHomepage(template, res, req) {
  const origin = base();
  const language = getRequestedLanguage(req);
  const page = getLocalizedSeoCopy('/', {
    title: 'OxSteed - Hire Local Help Today',
    description: 'Post a job, compare bids from skilled local helpers, and pay on OxSteed. Free to start.',
  }, req);
  const { title, description } = page;
  const baseUrl = `${origin}/`;
  const url = getLocalizedRequestUrl('/', req);
  const navigationItems = [
    ['/helpers', 'Find local helpers'],
    ['/jobs', 'Browse local jobs'],
    ['/restaurants', 'Local Food Directory'],
    ['/join', 'Join OxSteed'],
    ['/direct/services', 'OxSteed Direct services'],
    ['/support/escalation', 'Contact OxSteed support'],
  ];
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      '@id': `${origin}/#organization`,
      name: 'OxSteed',
      alternateName: 'OxSteed Marketplace',
      description: description || 'OxSteed connects customers with local help, home services, tools, food, and direct service operations.',
      url: origin,
      logo: `${origin}/icons/icon-192.png`,
      telephone: '+1-937-408-5169',
      sameAs: ['https://apps.apple.com/us/app/oxsteed-marketplace/id6784977367'],
      contactPoint: {
        '@type': 'ContactPoint',
        contactType: 'customer support',
        email: 'support@oxsteed.com',
        telephone: '+1-937-408-5169',
        availableLanguage: ['English', 'Spanish', 'French', 'Haitian Creole', 'Arabic'],
      },
      areaServed: getDirectServiceArea(req),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      '@id': `${origin}/#site-navigation`,
      name: 'OxSteed site navigation',
      inLanguage: language,
      itemListElement: navigationItems.map(([pathName, label], index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: getMarketingShellNavCopy(req, label),
        url: getLocalizedRequestUrl(pathName, req),
      })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      '@id': `${origin}/#website`,
      url,
      name: 'OxSteed',
      alternateName: 'OxSteed Marketplace',
      inLanguage: language,
      publisher: { '@id': `${origin}/#organization` },
      potentialAction: {
        '@type': 'SearchAction',
        target: {
          '@type': 'EntryPoint',
          urlTemplate: `${getLocalizedRequestUrl('/helpers', req)}${getLocalizedRequestUrl('/helpers', req).includes('?') ? '&' : '?'}q={search_term_string}`,
        },
        'query-input': 'required name=search_term_string',
      },
    },
  ];

  let html = setDocumentLanguage(
    replaceMeta(template, { title, description, url, image: `${origin}/icons/icon-512.png` }),
    language,
  );
  html = addLanguageAlternates(html, baseUrl);
  html = injectJsonLd(html, jsonLd);
  // The first HTML should carry the landing page's actual headline, not
  // alternate SEO-only copy that disappears when JavaScript initializes.
  // Keep title/description metadata and all crawlable links unchanged.
  const hero = getSeoLocale(language)?.hero;
  const shellPage = {
    ...page,
    title: typeof hero?.title === 'string' && hero.title.trim() ? hero.title.replace(/\s+/g, ' ') : page.title,
    description: typeof hero?.subtitle === 'string' && hero.subtitle.trim() ? hero.subtitle : page.description,
  };
  html = html.replace(
    '<div id="root"></div>',
    `<div id="root">${buildMarketingStaticShell(shellPage, '/', req)}</div>`,
  );
  res.set('Content-Type', 'text/html');
  res.set('Content-Language', language);
  res.set('Cache-Control', 'public, max-age=60, s-maxage=300');
  const previewData=loadPreview();
  const policy=previewEligible('/', req) && await resolvePublicStartupPolicy('/',previewData?.navigation?.['/'],previewData?.navLinks?.['/']);
  return streamPrerenderHtml(res, decoratePublicStartup(html, '/', req, res, previewData, policy));
}

function handleStatusPage(template, res, req) {
  const language = getRequestedLanguage(req);
  const title = 'OxSteed Status';
  const description = 'Live public status for OxSteed core services, APIs, and infrastructure.';
  const url = language === 'en' ? `${STATUS_SITE_URL}/` : `${STATUS_SITE_URL}/?lang=${language}`;
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: title,
    description,
    url,
    inLanguage: language,
  };
  let html = replaceMeta(template, {
    title,
    description,
    url,
    image: `${base()}/icons/icon-512.png`,
  });
  html = setDocumentLanguage(html, language);
  html = replaceRobots(html, 'noindex, nofollow');
  html = injectJsonLd(html, schema);
  html = html.replace(
    '<div id="root"></div>',
    `<div id="root"><main id="status-seo-shell" style="max-width:64rem;margin:0 auto;padding:3rem 1rem;"><p style="letter-spacing:.12em;text-transform:uppercase;font-size:.75rem;">OxSteed</p><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p><p><a href="${escapeHtml(base())}">Return to OxSteed</a></p></main></div>`,
  );
  res.set('Content-Type', 'text/html');
  res.set('Content-Language', language);
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Cache-Control', 'public, max-age=60, s-maxage=60');
  return streamPrerenderHtml(res, html);
}

async function handleHelpersDirectory(template, res, req) {
  const origin = base();
  const language = getRequestedLanguage(req);
  const page = getLocalizedSeoCopy('/helpers', {
    title: 'Find Local Helpers Near You | OxSteed',
    description:
      'Browse verified local tradespeople on OxSteed. Read reviews, compare rates, and hire local help today. Free to post a job.',
  }, req);
  const { title, description } = page;
  const baseUrl = `${origin}/helpers`;
  const url = getLocalizedRequestUrl('/helpers', req);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: title,
    description,
    url,
    inLanguage: getRequestedLanguage(req),
    isPartOf: { '@id': `${origin}/#website` },
  };

  let html = setDocumentLanguage(
    replaceMeta(template, { title, description, url, image: `${origin}/icons/icon-512.png` }),
    language,
  );
  html = addLanguageAlternates(html, baseUrl);
  html = injectJsonLd(html, jsonLd);
  html = injectJsonLd(html, buildBreadcrumbJsonLd(title, url, req));
  html = html.replace(
    '<div id="root"></div>',
    `<div id="root">${buildMarketingStaticShell(page, '/helpers', req)}</div>`,
  );

  res.set('Content-Type', 'text/html');
  res.set('Content-Language', language);
  res.set('Cache-Control', 'public, max-age=300, s-maxage=600');
  return streamPrerenderHtml(res, html);
}

function buildHelperJsonLd(helper, services, location, { profileUrl, language = 'en' } = {}) {
  const origin = base();
  const resolvedProfileUrl = profileUrl || `${origin}/helpers/${helper.id}`;
  const knowsAbout = (services || []).map((s) => s.skill_name || s.name).filter(Boolean).slice(0, 20);

  const addr = {
    '@type': 'PostalAddress',
    addressLocality: location.city || undefined,
    addressRegion: location.state || undefined,
    addressCountry: 'US',
  };
  const hasAddr = addr.addressLocality || addr.addressRegion;

  const out = {
    '@context': 'https://schema.org',
    '@type': 'Person',
    name: helper.businessName,
    description: helper.bio || helper.tagline || undefined,
    image: helper.avatar ? absoluteUrl(helper.avatar) : undefined,
    url: resolvedProfileUrl,
    inLanguage: language,
    mainEntityOfPage: resolvedProfileUrl,
    jobTitle: helper.tagline || undefined,
    address: hasAddr ? addr : undefined,
    areaServed: {
      '@type': 'AdministrativeArea',
      name: [location.city, location.state].filter(Boolean).join(', ') || 'United States',
    },
    knowsAbout: knowsAbout.length ? knowsAbout : undefined,
    aggregateRating:
      helper.reviewCount > 0
        ? {
            '@type': 'AggregateRating',
            ratingValue: helper.rating,
            reviewCount: helper.reviewCount,
            bestRating: 5,
          }
        : undefined,
  };

  return out;
}

function buildBusinessJsonLd(biz, services, location, { profileUrl, language = 'en' } = {}) {
  const origin = base();
  const resolvedProfileUrl = profileUrl
    || `${origin}${biz.profile_slug ? rootSlugPath(biz.profile_slug) : `/businesses/public/${biz.id}`}`;
  const offerItems = (services || []).slice(0, 12).map((s) => ({
    '@type': 'Offer',
    itemOffered: { '@type': 'Service', name: s.name || 'Service' },
  }));

  const addr = {
    '@type': 'PostalAddress',
    addressLocality: location.city || undefined,
    addressRegion: location.state || undefined,
    addressCountry: 'US',
  };
  const hasAddr = addr.addressLocality || addr.addressRegion;

  return {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: biz.businessName,
    description: biz.description || biz.tagline || undefined,
    image: biz.image ? absoluteUrl(biz.image) : undefined,
    url: resolvedProfileUrl,
    inLanguage: language,
    mainEntityOfPage: resolvedProfileUrl,
    address: hasAddr ? addr : undefined,
    areaServed: {
      '@type': 'AdministrativeArea',
      name: [location.city, location.state].filter(Boolean).join(', ') || 'United States',
    },
    aggregateRating:
      biz.reviewCount > 0
        ? {
            '@type': 'AggregateRating',
            ratingValue: biz.rating,
            reviewCount: biz.reviewCount,
            bestRating: 5,
          }
        : undefined,
    ...(offerItems.length
      ? { hasOfferCatalog: { '@type': 'OfferCatalog', name: 'Services', itemListElement: offerItems } }
      : {}),
  };
}

function buildHelperStaticShell(helper, services, categories, location) {
  const servicesList = services.length
    ? services.map((s) => `<li>${escapeHtml(s.skill_name || s.name)}</li>`).join('')
    : '';

  const categoryTags = categories.length
    ? categories.map((c) => `<span class="seo-tag">${escapeHtml(c)}</span>`).join(' ')
    : '';

  const badgesHtml = [];
  if (helper.isIdentityVerified) badgesHtml.push('<span>ID Verified</span>');
  if (helper.isBackgroundChecked) badgesHtml.push('<span>Background Checked</span>');

  return `
    <div id="ssr-shell" data-helper-id="${escapeHtml(String(helper.id))}"
         style="max-width:80rem;margin:0 auto;padding:2rem 1rem;">
      <header>
        <h1>${escapeHtml(helper.businessName)}</h1>
        ${helper.tagline ? `<p>${escapeHtml(helper.tagline)}</p>` : ''}
        <p>${escapeHtml(location.city)}${location.city && location.state ? ', ' : ''}${escapeHtml(location.state)}</p>
        ${badgesHtml.length ? `<div>${badgesHtml.join(' ')}</div>` : ''}
        ${helper.rating > 0 ? `<p>${helper.rating} stars (${helper.reviewCount} reviews)</p>` : ''}
      </header>
      ${helper.bio ? `<section><h2>About ${escapeHtml(helper.businessName)}</h2><p>${escapeHtml(helper.bio)}</p></section>` : ''}
      ${categoryTags ? `<section><h2>Categories</h2><p>${categoryTags}</p></section>` : ''}
      ${servicesList ? `<section><h2>Services</h2><ul>${servicesList}</ul></section>` : ''}
      <section id="dynamic-availability" aria-label="Availability"><p>Loading availability...</p></section>
      <section id="dynamic-pricing" aria-label="Pricing"><p>Loading pricing...</p></section>
      <section id="dynamic-slots" aria-label="Available slots"><p>Loading available slots...</p></section>
    </div>
  `;
}

function buildBusinessStaticShell(biz, services) {
  const servicesList = services.length
    ? services.map((s) => `<li>${escapeHtml(s.name)}</li>`).join('')
    : '';
  return `
    <div id="ssr-shell" data-business-id="${escapeHtml(String(biz.id))}"
         style="max-width:80rem;margin:0 auto;padding:2rem 1rem;">
      <header>
        <h1>${escapeHtml(biz.businessName)}</h1>
        ${biz.tagline ? `<p>${escapeHtml(biz.tagline)}</p>` : ''}
        <p>${escapeHtml(biz.city)}${biz.city && biz.state ? ', ' : ''}${escapeHtml(biz.state)}</p>
        ${biz.rating > 0 ? `<p>${biz.rating} stars (${biz.reviewCount} reviews)</p>` : ''}
      </header>
      ${biz.description ? `<section><h2>About ${escapeHtml(biz.businessName)}</h2><p>${escapeHtml(biz.description)}</p></section>` : ''}
      ${servicesList ? `<section><h2>Services</h2><ul>${servicesList}</ul></section>` : ''}
    </div>
  `;
}

async function handleHelperProfile(idOrSlug, template, res, next, req, opts = {}) {
  // Accept either the helper's user UUID or their vanity profile_slug.
  const viaSlug = !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(idOrSlug));
  let helperId = idOrSlug;
  if (viaSlug) {
    const slugRow = await pool.query(
      'SELECT user_id FROM helper_profiles WHERE profile_slug = $1',
      [String(idOrSlug).toLowerCase()]
    );
    if (slugRow.rows[0]) {
      helperId = slugRow.rows[0].user_id;
    } else {
      // Replaced slugs resolve forever via slug history (D-2361); the
      // canonical redirect below sends them to the current root slug.
      const hist = await pool.query(
        `SELECT profile_key FROM profile_slug_history WHERE profile_type='helper' AND slug=$1`,
        [String(idOrSlug).toLowerCase()],
      ).catch(() => ({ rows: [] }));
      if (!hist.rows[0]) {
        return sendSeoNotFound(
          template,
          res,
          `${base()}/${String(idOrSlug).toLowerCase()}`,
          'Helper Profile Not Found | OxSteed',
          'This OxSteed helper profile is no longer available.',
        );
      }
      helperId = hist.rows[0].profile_key;
    }
  }

  const { rows } = await pool.query(
    `SELECT u.id, u.first_name, u.last_name, u.display_name_preference,
            pb.business_name AS primary_business_name,
            hp.profile_headline, hp.bio_short, hp.bio_long,
            hp.profile_photo_url,
            COALESCE(hp.cover_image_url, hp.cover_photo_url) AS cover_photo_url,
            hp.service_city, hp.service_state, hp.service_zip,
            hp.service_radius_miles, hp.hourly_rate_min,
            hp.avg_rating, hp.total_reviews,
            hp.is_identity_verified, hp.is_background_checked,
            hp.profile_slug
     FROM users u
     JOIN helper_profiles hp ON hp.user_id = u.id
     LEFT JOIN businesses pb ON pb.user_id = u.id AND pb.is_primary = TRUE AND pb.is_active = TRUE
     WHERE u.id = $1
       AND u.deleted_at IS NULL
       AND u.is_active = TRUE
       AND u.role IN ('helper', 'helper_pro', 'broker')
       AND u.email_verified = TRUE
       AND u.onboarding_completed = TRUE
       AND COALESCE(hp.is_listed, TRUE) = TRUE
       AND COALESCE(hp.is_hidden_by_admin, FALSE) = FALSE`,
    [helperId],
  );
  if (!rows[0]) {
    return sendSeoNotFound(
      template,
      res,
      `${base()}/helpers/${helperId}`,
      'Helper Profile Not Found | OxSteed',
      'This OxSteed helper profile is no longer available.',
    );
  }

  const h = rows[0];

  // Canonicalize: every typed/id/history URL 301s forever to the root slug
  // (D-2361), except an ambiguous duplicate, whose typed path is canonical
  // for this profile (D-2363).
  const canonicalPath = opts.canonicalPath
    || (h.profile_slug
      ? await canonicalPathForProfile('helper', h.profile_slug, h.id)
      : typedProfilePath('helper', null, h.id));
  if (req.path.replace(/\/+$/, '') !== canonicalPath) {
    return redirectCanonical(req, res, canonicalPath);
  }
  const { rows: skillRows } = await pool.query(
    `SELECT hs.skill_name, c.name AS category_name
     FROM helper_skills hs
     JOIN categories c ON c.id = hs.category_id
     WHERE hs.user_id = $1
     ORDER BY c.name, hs.skill_name`,
    [helperId],
  );

  const categories = [...new Set(skillRows.map((r) => r.category_name))];
  const businessName = resolvePublicDisplayName(h);
  const tagline = h.profile_headline || '';
  const bio = h.bio_long || h.bio_short || '';
  const helper = {
    id: h.id,
    businessName,
    tagline,
    bio,
    avatar: h.profile_photo_url || '',
    coverImage: h.cover_photo_url || '',
    rating: parseFloat(h.avg_rating) || 0,
    reviewCount: h.total_reviews || 0,
    hourlyRateMin: h.hourly_rate_min ? parseFloat(h.hourly_rate_min) : null,
    isIdentityVerified: !!h.is_identity_verified,
    isBackgroundChecked: !!h.is_background_checked,
  };
  const location = {
    city: h.service_city || '',
    state: h.service_state || '',
    zip: h.service_zip || '',
    serviceRadius: h.service_radius_miles || 10,
  };

  const origin = base();
  const publicPath = canonicalPath;
  const language = getRequestedLanguage(req);
  const url = getLocalizedRequestUrl(publicPath, req);
  const image = (helper.coverImage || helper.avatar)
    ? absoluteUrl(helper.coverImage || helper.avatar)
    : `${origin}/icons/icon-192.png`;
  const title = `${helper.businessName} | OxSteed`;
  const description = buildPublicProfileDescription({
    displayName: helper.businessName,
    tagline: helper.tagline,
    bio: helper.bio,
    city: location.city,
    state: location.state,
    entityLabel: 'helper',
  });

  let html = replaceMeta(template, { title, description, url, ogType: 'profile', image });
  html = setDocumentLanguage(html, language);
  html = addLanguageAlternates(html, `${origin}${publicPath}`);
  html = injectJsonLd(html, buildHelperJsonLd(helper, skillRows, location, { profileUrl: url, language }));
  html = injectJsonLd(html, buildBreadcrumbJsonLd(title, url, req, language));
  html = html.replace(
    '<div id="root"></div>',
    `<div id="root">${buildHelperStaticShell(helper, skillRows, categories, location)}</div>`,
  );

  const preloadData = JSON.stringify({
    helper,
    categories,
    services: skillRows.map((s) => ({ name: s.skill_name, category: s.category_name })),
    location,
  }).replace(/</g, '\\u003c');
  const preloadScript = `<script>window.__SSR_HELPER_DATA__=${preloadData};</script>`;
  html = html.replace('</head>', `${preloadScript}\n</head>`);

  res.set('Content-Type', 'text/html');
  res.set('Content-Language', language);
  res.set('Cache-Control', 'public, max-age=300, s-maxage=600');
  return streamPrerenderHtml(res, html);
}

async function handleBusinessProfile(idOrSlug, template, res, next, req, opts = {}) {
  // Accept either the numeric business id or its vanity profile_slug.
  const viaSlug = !/^\d+$/.test(String(idOrSlug));
  let businessId = idOrSlug;
  if (viaSlug) {
    const slugRow = await pool.query(
      'SELECT id FROM businesses WHERE profile_slug = $1',
      [String(idOrSlug).toLowerCase()]
    );
    if (slugRow.rows[0]) {
      businessId = slugRow.rows[0].id;
    } else {
      const hist = await pool.query(
        `SELECT profile_key FROM profile_slug_history WHERE profile_type='business' AND slug=$1`,
        [String(idOrSlug).toLowerCase()],
      ).catch(() => ({ rows: [] }));
      if (!hist.rows[0]) {
        return sendSeoNotFound(
          template,
          res,
          `${base()}/${String(idOrSlug).toLowerCase()}`,
          'Business Profile Not Found | OxSteed',
          'This OxSteed business profile is no longer available.',
        );
      }
      businessId = hist.rows[0].profile_key;
    }
  }

  const { rows } = await pool.query(
    `SELECT b.id, b.business_name, b.description,
            COALESCE(b.cover_photo_url, hp.cover_photo_url) AS cover_photo_url,
            b.logo_url,
            b.address_city, b.address_state,
            hp.profile_headline, hp.bio_short,
            hp.service_city, hp.service_state,
            hp.avg_rating, hp.total_reviews,
            hp.is_identity_verified, hp.is_background_checked,
            b.profile_slug
     FROM businesses b
     JOIN users u ON u.id = b.user_id AND u.deleted_at IS NULL AND u.is_active = TRUE
     LEFT JOIN helper_profiles hp ON hp.user_id = b.user_id
     WHERE b.id = $1::int
       AND b.is_active = TRUE
       AND u.email_verified = TRUE
       AND u.onboarding_completed = TRUE
       AND (hp.user_id IS NULL OR COALESCE(hp.is_listed, TRUE) = TRUE)
       AND COALESCE(b.is_hidden_by_admin, FALSE) = FALSE`,
    [businessId],
  );
  if (!rows[0]) {
    return sendSeoNotFound(
      template,
      res,
      `${base()}/businesses/public/${businessId}`,
      'Business Profile Not Found | OxSteed',
      'This OxSteed business profile is no longer available.',
    );
  }

  const b = rows[0];

  const canonicalPath = opts.canonicalPath
    || (b.profile_slug
      ? await canonicalPathForProfile('business', b.profile_slug, b.id)
      : typedProfilePath('business', null, b.id));
  if (req.path.replace(/\/+$/, '') !== canonicalPath) {
    return redirectCanonical(req, res, canonicalPath);
  }
  const { rows: svcRows } = await pool.query(
    `SELECT name FROM business_services
     WHERE business_id = $1 AND is_active = TRUE
     ORDER BY sort_order, id
     LIMIT 12`,
    [businessId],
  );

  const city = b.address_city || b.service_city || '';
  const state = b.address_state || b.service_state || '';
  const tagline = b.profile_headline || '';
  const bioText = b.description || b.bio_short || '';
  const biz = {
    id: b.id,
    businessName: b.business_name,
    profile_slug: b.profile_slug,
    tagline,
    description: bioText,
    rating: parseFloat(b.avg_rating) || 0,
    reviewCount: b.total_reviews || 0,
    image: b.cover_photo_url || b.logo_url || '',
    city,
    state,
  };

  const origin = base();
  const publicPath = canonicalPath;
  const language = getRequestedLanguage(req);
  const url = getLocalizedRequestUrl(publicPath, req);
  const image = biz.image ? absoluteUrl(biz.image) : `${origin}/icons/icon-192.png`;
  const title = `${biz.businessName} | OxSteed`;
  const description = buildPublicProfileDescription({
    displayName: biz.businessName,
    tagline: biz.tagline,
    bio: biz.description,
    city: biz.city,
    state: biz.state,
    entityLabel: 'business',
  });

  let html = replaceMeta(template, { title, description, url, ogType: 'profile', image });
  html = setDocumentLanguage(html, language);
  html = addLanguageAlternates(html, `${origin}${publicPath}`);
  html = injectJsonLd(html, buildBusinessJsonLd(biz, svcRows, { city, state }, { profileUrl: url, language }));
  html = injectJsonLd(html, buildBreadcrumbJsonLd(title, url, req, language));
  html = html.replace(
    '<div id="root"></div>',
    `<div id="root">${buildBusinessStaticShell(biz, svcRows)}</div>`,
  );

  res.set('Content-Type', 'text/html');
  res.set('Content-Language', language);
  res.set('Cache-Control', 'public, max-age=300, s-maxage=600');
  return streamPrerenderHtml(res, html);
}

const PUBLIC_HELPER_RE = /^\/helpers\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const LEGACY_HELPER_PUBLIC_RE = /^\/helpers\/public\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const SLUG_HELPER_RE = /^\/h\/([a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])?)$/i;
const PUBLIC_BUSINESS_RE = /^\/businesses\/public\/(\d+)$/i;
const LEGACY_BUSINESS_RE = /^\/business\/(\d+)$/i;
const SLUG_BUSINESS_RE = /^\/(?:b|business|businesses\/public)\/([a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])?)$/i;
const SLUG_HELPER_PATH_RE = /^\/(?:helpers|helpers\/public)\/([a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])?)$/i;
const ROOT_SLUG_RE = /^\/([a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])?)\/?$/i;

function rootSlugCandidate(pagePath) {
  const match = String(pagePath || '').match(ROOT_SLUG_RE);
  if (!match) return null;
  return validateSlug(match[1]).ok ? match[1].toLowerCase() : null;
}
const PUBLIC_RESTAURANT_RE = /^\/restaurants\/r\/(\d+)$/i;
const LEGACY_RESTAURANT_RE = /^\/food\/restaurants\/(\d+)$/i;
const PUBLIC_TOOL_RE = /^\/tool-rentals\/(\d+)$/i;
const PUBLIC_LOGISTICS_CAMPAIGN_RE = /^\/logistics\/campaigns\/(\d+)$/i;
const PUBLIC_JOB_RE = /^\/jobs\/public\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const PUBLIC_CAREER_RE = /^\/careers\/(\d+)$/;
const LEGACY_JOB_RE = /^\/jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const PUBLIC_MEDIA_POST_RE = /^\/media\/post\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

async function handleMediaLanding(template, res, req) {
  const origin = base();
  const language = getRequestedLanguage(req);
  const publicPath = '/media';
  const url = getLocalizedRequestUrl(publicPath, req);
  const localized = getLocalizedSeoCopy('/media', {
    title: 'OxSteed Media | Local updates',
    description: 'Local videos, photos, and useful connections from verified OxSteed helpers, businesses, and restaurants.',
  }, req);
  const title = localized.title;
  const description = localized.description;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: title,
    description,
    url,
    inLanguage: language,
    isPartOf: { '@id': `${origin}/#website` },
  };
  let html = replaceMeta(template, { title, description, url, image: `${origin}/icons/icon-512.png` });
  html = setDocumentLanguage(html, language);
  html = addLanguageAlternates(html, `${origin}${publicPath}`);
  html = injectJsonLd(html, jsonLd);
  html = injectJsonLd(html, buildBreadcrumbJsonLd(title, url, req, language));
  html = html.replace(
    '<div id="root"></div>',
    `<div id="root"><main id="ssr-shell" style="max-width:42rem;margin:0 auto;padding:2rem 1rem;"><p>OXSTEED · OXSTEED MEDIA</p><h1>OxSteed Media</h1><p>${escapeHtml(description)}</p></main></div>`,
  );
  res.set('Content-Type', 'text/html');
  res.set('Content-Language', language);
  res.set('Cache-Control', 'public, max-age=300, s-maxage=600');
  return streamPrerenderHtml(res, html);
}

async function handleMediaPost(postId, template, res, next, req) {
  const mediaSafety = require('../services/mediaSafetyPolicy');
  const { rows } = await pool.query(
    `SELECT p.id, p.body, p.created_at, a.display_name, a.handle,
            (SELECT thumbnail_key FROM media_post_assets mpa
              WHERE mpa.post_id = p.id AND mpa.thumbnail_key IS NOT NULL
              ORDER BY mpa.sort_order, mpa.created_at LIMIT 1) AS thumbnail_key
       FROM media_posts p JOIN media_actors a ON a.id = p.actor_id
      WHERE p.id = $1::uuid AND p.deleted_at IS NULL AND p.visibility = 'public'
        AND p.processing_status = 'ready' AND ${mediaSafety.publicPostSql('p')}`,
    [postId],
  );
  if (!rows[0]) {
    return sendSeoNotFound(
      template,
      res,
      `${base()}/media/post/${postId}`,
      'Media post not found | OxSteed',
      'This OxSteed Media post is not currently available.',
    );
  }
  const post = rows[0];
  const language = getRequestedLanguage(req);
  const shareCopy = MEDIA_POST_SHARE_COPY[language] || MEDIA_POST_SHARE_COPY.en;
  const publicPath = `/media/post/${post.id}`;
  const url = getLocalizedRequestUrl(publicPath, req);
  const author = String(post.display_name || post.handle || 'OxSteed member').trim();
  const body = String(post.body || '').replace(/\s+/g, ' ').trim();
  const description = (body || shareCopy.shared(author)).slice(0, 320);
  const title = `${author} ${shareCopy.onMedia} | OxSteed`;
  // Keep the share image URL stable for crawlers. The endpoint rechecks the
  // public safety predicate and redirects to a short-lived storage signature.
  const image = post.thumbnail_key
    ? `${base()}/api/media/posts/${post.id}/share-image`
    : `${base()}/icons/icon-512.png`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SocialMediaPosting',
    headline: body.slice(0, 110) || title,
    articleBody: body || undefined,
    datePublished: post.created_at,
    author: { '@type': 'Person', name: author, url: `${base()}/media/@${post.handle}` },
    url,
    isPartOf: { '@id': `${base()}/media` },
  };
  let html = replaceMeta(template, { title, description, url, image });
  html = setDocumentLanguage(html, language);
  html = addLanguageAlternates(html, `${base()}${publicPath}`);
  html = injectJsonLd(html, jsonLd);
  html = injectJsonLd(html, buildBreadcrumbJsonLd(title, url, req, language));
  html = html.replace(
    '<div id="root"></div>',
    `<div id="root"><main id="ssr-shell" style="max-width:42rem;margin:0 auto;padding:2rem 1rem;"><p>${escapeHtml(shareCopy.eyebrow)}</p><h1>${escapeHtml(author)} ${escapeHtml(shareCopy.onMedia)}</h1><p>${escapeHtml(description)}</p></main></div>`,
  );
  res.set('Content-Type', 'text/html');
  res.set('Content-Language', language);
  res.set('Cache-Control', 'public, max-age=120, s-maxage=300');
  return streamPrerenderHtml(res, html);
}

function isPublicSeoPath(pagePath) {
  if (pagePath === '/' || pagePath === '/helpers' || pagePath === '/helpers/') return true;
  if (pagePath === '/media' || pagePath === '/media/') return true;
  if (PUBLIC_MEDIA_POST_RE.test(pagePath)) return true;
  if (MARKETING_PAGES[pagePath] && !MARKETING_PAGES[pagePath].noIndex) return true;
  if (PUBLIC_HELPER_RE.test(pagePath) || PUBLIC_BUSINESS_RE.test(pagePath)) return true;
  if (SLUG_HELPER_RE.test(pagePath) || SLUG_BUSINESS_RE.test(pagePath)) return true;
  if (SLUG_HELPER_PATH_RE.test(pagePath)) return true;
  if (rootSlugCandidate(pagePath)) return true;
  if (PUBLIC_JOB_RE.test(pagePath) || PUBLIC_RESTAURANT_RE.test(pagePath)) return true;
  if (PUBLIC_CAREER_RE.test(pagePath)) return true;
  if (PUBLIC_TOOL_RE.test(pagePath) || PUBLIC_LOGISTICS_CAMPAIGN_RE.test(pagePath)) return true;
  return false;
}

async function handlePublicJob(jobId, template, res, next, req) {
  const { rows } = await pool.query(
    `SELECT j.id, j.title, j.description, j.category_name, j.status,
            j.budget_min, j.budget_max, j.location_city, j.location_state,
            j.scheduled_date, j.created_at, j.expires_at
     FROM jobs j
     JOIN users u ON u.id = j.client_id
     WHERE j.id = $1
       AND j.deleted_at IS NULL
       AND u.is_active = TRUE
       AND u.deleted_at IS NULL
       AND u.email_verified = TRUE
       AND u.onboarding_completed = TRUE
       AND j.status IN ('published', 'matched')
       AND (j.expires_at IS NULL OR j.expires_at > NOW())
     LIMIT 1`,
    [jobId],
  );
  if (!rows[0]) {
    const origin = base();
    return sendSeoNotFound(
      template,
      res,
      `${origin}/jobs/public/${jobId}`,
      'Job Not Found | OxSteed',
      'This OxSteed job posting is no longer available.',
    );
  }

  const job = rows[0];
  const origin = base();
  const publicPath = `/jobs/public/${job.id}`;
  const language = getRequestedLanguage(req);
  const url = getLocalizedRequestUrl(publicPath, req);
  const title = `${job.title} | OxSteed`;
  const description = String(job.description || `${job.title} local service opportunity on OxSteed.`)
    .replace(/\s+/g, ' ').trim().slice(0, 320);
  // Customer requests are marketplace service needs, not employment openings.
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: job.title,
    description,
    url,
    inLanguage: language,
    mainEntityOfPage: url,
    isPartOf: { '@id': `${origin}/#website` },
    about: {
      '@type': 'Thing',
      name: job.category_name || 'Local service request',
      description,
      ...(job.location_city || job.location_state ? {
        location: {
          '@type': 'Place',
          address: {
            '@type': 'PostalAddress',
            addressLocality: job.location_city || undefined,
            addressRegion: job.location_state || undefined,
            addressCountry: 'US',
          },
        },
      } : {}),
    },
  };
  const budget = job.budget_min || job.budget_max
    ? `<p>Budget: ${escapeHtml(String(job.budget_min || job.budget_max))}${job.budget_min && job.budget_max && job.budget_min !== job.budget_max ? ` - ${escapeHtml(String(job.budget_max))}` : ''}</p>`
    : '';
  const location = [job.location_city, job.location_state].filter(Boolean).join(', ');
  const shell = `<div id="ssr-shell" data-job-id="${escapeHtml(String(job.id))}" style="max-width:42rem;margin:0 auto;padding:2rem 1rem;">
    <header><h1>${escapeHtml(job.title)}</h1>${job.category_name ? `<p>${escapeHtml(job.category_name)}</p>` : ''}${location ? `<p>${escapeHtml(location)}</p>` : ''}${budget}</header>
    <section><h2>Job description</h2><p>${escapeHtml(job.description || '')}</p></section>
  </div>`;
  let html = replaceMeta(template, { title, description, url, image: `${origin}/icons/icon-512.png` });
  html = setDocumentLanguage(html, language);
  html = addLanguageAlternates(html, `${origin}${publicPath}`);
  html = injectJsonLd(html, jsonLd);
  html = injectJsonLd(html, buildBreadcrumbJsonLd(title, url, req, language));
  html = html.replace('<div id="root"></div>', `<div id="root">${shell}</div>`);
  res.set('Content-Type', 'text/html');
  res.set('Content-Language', language);
  res.set('Cache-Control', 'public, max-age=300, s-maxage=600');
  return streamPrerenderHtml(res, html);
}

async function handleCareerOpening(openingId, template, res, next, req) {
  // Same public filter as the careers API: open, moderation ok, not
  // internal, inside the application window, live employer. Anything else
  // is a 404 shell with noindex, never a public listing.
  const { rows } = await pool.query(
    `SELECT o.id, o.title, o.description, o.published_at, o.created_at,
            o.applications_close_at, o.closes_at,
            CASE WHEN o.employer_type = 'platform' THEN 'OxSteed' ELSE b.business_name END AS employer_name
       FROM career_openings o
       LEFT JOIN businesses b ON b.id = o.business_id
      WHERE o.id = $1
        AND o.status = 'open'
        AND o.moderation_status = 'ok'
        AND o.is_internal = FALSE
        AND (o.opens_at IS NULL OR o.opens_at <= NOW())
        AND (COALESCE(o.applications_close_at, o.closes_at) IS NULL
             OR COALESCE(o.applications_close_at, o.closes_at) >= NOW())
        AND (o.employer_type = 'platform'
             OR (b.deleted_at IS NULL AND b.is_active = TRUE))
      LIMIT 1`,
    [Number(openingId)],
  );
  if (!rows[0]) {
    return sendSeoNotFound(
      template,
      res,
      `${base()}/careers/${openingId}`,
      'Career Opening Not Found | OxSteed',
      'This OxSteed career opening is no longer available.',
    );
  }

  const opening = rows[0];
  const origin = base();
  const publicPath = `/careers/${opening.id}`;
  const language = getRequestedLanguage(req);
  const url = getLocalizedRequestUrl(publicPath, req);
  const description = String(
    opening.description
      || `${opening.title} career opening at ${opening.employer_name || 'OxSteed'}.`,
  ).replace(/\s+/g, ' ').trim().slice(0, 320);
  const datePosted = opening.published_at || opening.created_at;
  const validThrough = opening.applications_close_at || opening.closes_at;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: opening.title,
    description,
    datePosted: datePosted ? new Date(datePosted).toISOString() : undefined,
    validThrough: validThrough ? new Date(validThrough).toISOString() : undefined,
    hiringOrganization: {
      '@type': 'Organization',
      name: opening.employer_name || 'OxSteed',
    },
    url,
    inLanguage: language,
    mainEntityOfPage: url,
    isPartOf: { '@id': `${origin}/#website` },
  };
  const shell = `<div id="ssr-shell" data-career-id="${escapeHtml(String(opening.id))}" style="max-width:42rem;margin:0 auto;padding:2rem 1rem;">
    <header><h1>${escapeHtml(opening.title)}</h1>${opening.employer_name ? `<p>${escapeHtml(opening.employer_name)}</p>` : ''}<p>${escapeHtml(description)}</p></header>
  </div>`;
  let html = replaceMeta(template, {
    title: `${opening.title} | ${opening.employer_name || 'OxSteed'}`,
    description,
    url,
    image: `${origin}/icons/icon-512.png`,
  });
  html = setDocumentLanguage(html, language);
  html = addLanguageAlternates(html, `${origin}${publicPath}`);
  html = injectJsonLd(html, jsonLd);
  html = injectJsonLd(html, buildBreadcrumbJsonLd(`${opening.title} | OxSteed`, url, req, language));
  html = html.replace('<div id="root"></div>', `<div id="root">${shell}</div>`);
  res.set('Content-Type', 'text/html');
  res.set('Content-Language', language);
  res.set('Cache-Control', 'public, max-age=300, s-maxage=600');
  return streamPrerenderHtml(res, html);
}

async function handleRestaurantProfile(restaurantId, template, res, next, req) {
  const { rows } = await pool.query(
    `SELECT fr.id, fr.display_name, fr.slug, fr.description, fr.cuisine_tags,
            fr.cover_photo_url, fr.logo_url, fr.address_city, fr.address_state,
            fr.address_country, fr.price_level, fr.fulfillment_modes,
            fr.avg_rating, fr.rating_count, fr.updated_at, fr.currency_code,
            fr.operating_hours
       FROM food_restaurants fr
       JOIN businesses b ON b.id = fr.business_id
      WHERE fr.id = $1::bigint
        AND fr.status IN ('active', 'paused')
        AND fr.discovery_status = 'visible'
        AND b.is_active = TRUE
        AND b.is_listed = TRUE
        AND COALESCE(b.setup_status, 'active') IN ('active', 'paused')
        AND COALESCE(b.business_kind, 'restaurant') = 'restaurant'
        AND b.deleted_at IS NULL
        AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE`,
    [restaurantId],
  );
  if (!rows[0]) {
    return sendSeoNotFound(
      template,
      res,
      `${base()}/restaurants/r/${restaurantId}`,
      'Restaurant Not Found | OxSteed',
      'This OxSteed restaurant is no longer available.',
    );
  }

  const restaurant = rows[0];
  const { rows: menuItems } = await pool.query(
    `SELECT name, description, price_cents
       FROM food_menu_items
      WHERE restaurant_id = $1::bigint
        AND publication_status = 'published'
        AND archived_at IS NULL
      ORDER BY sort_order, name
      LIMIT 100`,
    [restaurantId],
  );

  const origin = base();
  const publicPath = `/restaurants/r/${restaurant.id}`;
  const language = getRequestedLanguage(req);
  const url = getLocalizedRequestUrl(publicPath, req);
  const cuisine = Array.isArray(restaurant.cuisine_tags) ? restaurant.cuisine_tags.filter(Boolean) : [];
  const location = [restaurant.address_city, restaurant.address_state].filter(Boolean).join(', ');
  const description = String(
    restaurant.description
      || `${restaurant.display_name} serves ${cuisine.join(', ') || 'local food'}${location ? ` in ${location}` : ''} through Local Food Directory.`,
  ).replace(/\s+/g, ' ').trim().slice(0, 320);
  const image = restaurant.cover_photo_url || restaurant.logo_url || `${origin}/icons/icon-512.png`;
  const address = restaurant.address_city || restaurant.address_state
    ? {
        '@type': 'PostalAddress',
        addressLocality: restaurant.address_city || undefined,
        addressRegion: restaurant.address_state || undefined,
        addressCountry: restaurant.address_country || 'US',
      }
    : undefined;
  const menuCurrency = String(restaurant.currency_code || 'USD').toUpperCase();
  const DAY_NAMES = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' };
  const openingHoursSpecification = (() => {
    try {
      const raw = restaurant.operating_hours;
      const weekly = raw && typeof raw === 'object' ? (raw.weekly && typeof raw.weekly === 'object' ? raw.weekly : raw) : null;
      if (!weekly) return undefined;
      const specs = [];
      for (const [key, dayName] of Object.entries(DAY_NAMES)) {
        const entry = weekly[key];
        if (!entry || entry.closed) continue;
        const open = typeof entry.open === 'string' && /^\d{1,2}:\d{2}$/.test(entry.open.trim()) ? entry.open.trim() : null;
        const close = typeof entry.close === 'string' && /^\d{1,2}:\d{2}$/.test(entry.close.trim()) ? entry.close.trim() : null;
        if (!open || !close) continue;
        specs.push({ '@type': 'OpeningHoursSpecification', dayOfWeek: dayName, opens: open, closes: close });
      }
      return specs.length ? specs : undefined;
    } catch {
      return undefined;
    }
  })();
  const menuJsonLd = menuItems.length ? {
    '@type': 'Menu',
    name: `${restaurant.display_name} menu`,
    url,
    inLanguage: language,
    hasMenuItem: menuItems.map((item) => ({
      '@type': 'MenuItem',
      name: item.name,
      ...(item.description ? { description: String(item.description).replace(/\s+/g, ' ').trim().slice(0, 300) } : {}),
      ...(Number.isFinite(Number(item.price_cents)) && Number(item.price_cents) > 0 ? {
        offers: {
          '@type': 'Offer',
          price: (Number(item.price_cents) / 100).toFixed(2),
          priceCurrency: menuCurrency,
        },
      } : {}),
    })),
  } : undefined;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Restaurant',
    name: restaurant.display_name,
    description,
    url,
    image: absoluteUrl(image),
    inLanguage: language,
    mainEntityOfPage: url,
    servesCuisine: cuisine.length ? cuisine : undefined,
    address,
    priceRange: restaurant.price_level === 'cheap' ? '$' : restaurant.price_level === 'expensive' ? '$$$' : '$$',
    aggregateRating: Number(restaurant.rating_count || 0) > 0 ? {
      '@type': 'AggregateRating',
      ratingValue: Number(restaurant.avg_rating || 0),
      reviewCount: Number(restaurant.rating_count || 0),
      bestRating: 5,
    } : undefined,
    hasMenu: menuJsonLd || (menuItems.length ? url : undefined),
    openingHoursSpecification,
    isPartOf: { '@id': `${origin}/#website` },
  };
  const menuHtml = menuItems.length
    ? `<section><h2>Menu</h2><ul>${menuItems.map((item) => `<li><strong>${escapeHtml(item.name)}</strong>${item.description ? ` - ${escapeHtml(item.description)}` : ''}</li>`).join('')}</ul></section>`
    : '';
  const shell = `<div id="ssr-shell" data-restaurant-id="${escapeHtml(String(restaurant.id))}" style="max-width:52rem;margin:0 auto;padding:2rem 1rem;">
    <header><h1>${escapeHtml(restaurant.display_name)}</h1>${cuisine.length ? `<p>${escapeHtml(cuisine.join(', '))}</p>` : ''}${location ? `<p>${escapeHtml(location)}</p>` : ''}<p>${escapeHtml(description)}</p></header>
    ${menuHtml}
  </div>`;
  let html = replaceMeta(template, {
    title: `${restaurant.display_name} | Local Food Directory`,
    description,
    url,
    image: absoluteUrl(image),
  });
  html = setDocumentLanguage(html, language);
  html = addLanguageAlternates(html, `${origin}${publicPath}`);
  html = injectJsonLd(html, jsonLd);
  html = injectJsonLd(html, buildBreadcrumbJsonLd(`${restaurant.display_name} | Local Food Directory`, url, req, language));
  html = html.replace('<div id="root"></div>', `<div id="root">${shell}</div>`);
  res.set('Content-Type', 'text/html');
  res.set('Content-Language', language);
  res.set('Cache-Control', 'public, max-age=300, s-maxage=600');
  return streamPrerenderHtml(res, html);
}

async function handleToolProfile(toolId, template, res, req) {
  const { rows } = await pool.query(
    `SELECT t.id, t.name, t.category, t.description, t.daily_rate,
            t.hourly_rate, t.condition, t.brand, t.model,
            t.location_city, t.location_state, t.created_at, t.updated_at
       FROM tool_rentals t
       JOIN users u ON u.id = t.user_id
      WHERE t.id = $1::bigint
        AND t.is_available = TRUE
        AND u.is_active = TRUE
        AND u.deleted_at IS NULL`,
    [toolId],
  );
  if (!rows[0]) {
    return sendSeoNotFound(
      template,
      res,
      `${base()}/tool-rentals/${toolId}`,
      'Tool Rental Not Found | OxSteed',
      'This OxSteed tool rental is no longer available.',
    );
  }

  const tool = rows[0];
  const origin = base();
  const publicPath = `/tool-rentals/${tool.id}`;
  const language = getRequestedLanguage(req);
  const url = getLocalizedRequestUrl(publicPath, req);
  const location = [tool.location_city, tool.location_state].filter(Boolean).join(', ');
  const details = [tool.brand, tool.model, tool.condition].filter(Boolean).join(' - ');
  const description = String(
    tool.description
      || `${tool.name} is available for local rental${location ? ` in ${location}` : ''} through OxSteed${details ? ` (${details})` : ''}.`,
  ).replace(/\s+/g, ' ').trim().slice(0, 320);
  const price = Number(tool.daily_rate ?? tool.hourly_rate);
  const priceValid = Number.isFinite(price) && price >= 0;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: tool.name,
    description,
    inLanguage: language,
    category: tool.category || undefined,
    brand: tool.brand ? { '@type': 'Brand', name: tool.brand } : undefined,
    url,
    image: `${origin}/icons/icon-512.png`,
    offers: priceValid ? {
      '@type': 'Offer',
      price,
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
      url,
    } : undefined,
    isRelatedTo: { '@id': `${origin}/#website` },
  };
  const priceHtml = priceValid
    ? `<p>From $${escapeHtml(price.toFixed(2))} per ${tool.daily_rate != null ? 'day' : 'hour'}</p>`
    : '';
  const shell = `<div id="ssr-shell" data-tool-id="${escapeHtml(String(tool.id))}" style="max-width:52rem;margin:0 auto;padding:2rem 1rem;">
    <header><h1>${escapeHtml(tool.name)}</h1>${tool.category ? `<p>${escapeHtml(tool.category)}</p>` : ''}${location ? `<p>${escapeHtml(location)}</p>` : ''}${details ? `<p>${escapeHtml(details)}</p>` : ''}${priceHtml}<p>${escapeHtml(description)}</p></header>
  </div>`;
  let html = replaceMeta(template, {
    title: `${tool.name} | OxSteed Tool Rentals`,
    description,
    url,
    image: `${origin}/icons/icon-512.png`,
  });
  html = setDocumentLanguage(html, language);
  html = addLanguageAlternates(html, `${origin}${publicPath}`);
  html = injectJsonLd(html, jsonLd);
  html = injectJsonLd(html, buildBreadcrumbJsonLd(`${tool.name} | OxSteed Tool Rentals`, url, req, language));
  html = html.replace('<div id="root"></div>', `<div id="root">${shell}</div>`);
  res.set('Content-Type', 'text/html');
  res.set('Content-Language', language);
  res.set('Cache-Control', 'public, max-age=300, s-maxage=600');
  return streamPrerenderHtml(res, html);
}

async function handleLogisticsCampaign(campaignId, template, res, req) {
  const { rows } = await pool.query(
    `SELECT po.id, po.title, po.description, po.status, po.target_moq,
            po.current_committed_qty, po.open_date, po.close_date,
            po.expected_arrival_date, ll.name AS lane_name,
            ll.origin_country, ll.destination_country,
            sp.title AS product_title, sp.category AS product_category
       FROM pooled_orders po
       LEFT JOIN logistics_lanes ll ON ll.id = po.lane_id
       LEFT JOIN supplier_products sp ON sp.id = po.supplier_product_id
      WHERE po.id = $1::integer
        AND po.status IN ('open', 'pledging', 'deposit_phase', 'locked',
                         'placed', 'in_transit', 'receiving', 'distributing', 'completed')`,
    [campaignId],
  );
  if (!rows[0]) {
    return sendSeoNotFound(
      template,
      res,
      `${base()}/logistics/campaigns/${campaignId}`,
      'Logistics Campaign Not Found | OxSteed',
      'This OxSteed logistics campaign is not currently available.',
    );
  }

  const campaign = rows[0];
  const origin = base();
  const publicPath = `/logistics/campaigns/${campaign.id}`;
  const language = getRequestedLanguage(req);
  const url = getLocalizedRequestUrl(publicPath, req);
  const lane = [campaign.origin_country, campaign.destination_country].filter(Boolean).join(' to ');
  const description = String(
    campaign.description
      || `${campaign.title} is an OxSteed pooled buying campaign${lane ? ` moving from ${lane}` : ''}.`,
  ).replace(/\s+/g, ' ').trim().slice(0, 320);
  const progress = campaign.target_moq
    ? Math.min(Math.round((Number(campaign.current_committed_qty || 0) / Number(campaign.target_moq)) * 100), 100)
    : 0;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: `${campaign.title} | OxSteed Logistics`,
    description,
    url,
    inLanguage: language,
    about: {
      '@type': 'Thing',
      name: campaign.product_title || campaign.title,
    },
    isPartOf: { '@id': `${origin}/#website` },
  };
  const shell = `<div id="ssr-shell" data-campaign-id="${escapeHtml(String(campaign.id))}" style="max-width:52rem;margin:0 auto;padding:2rem 1rem;">
    <header><h1>${escapeHtml(campaign.title)}</h1>${campaign.product_title ? `<p>${escapeHtml(campaign.product_category ? `${campaign.product_category} - ` : '')}${escapeHtml(campaign.product_title)}</p>` : ''}${lane ? `<p>${escapeHtml(lane)}</p>` : ''}<p>Status: ${escapeHtml(String(campaign.status || '').replace(/_/g, ' '))}</p><p>${escapeHtml(description)}</p></header>
    <section><h2>Campaign progress</h2><p>${escapeHtml(String(campaign.current_committed_qty || 0))} of ${escapeHtml(String(campaign.target_moq || 0))} units committed (${progress}%).</p></section>
  </div>`;
  let html = replaceMeta(template, {
    title: `${campaign.title} | OxSteed Logistics`,
    description,
    url,
    image: `${origin}/icons/icon-512.png`,
  });
  html = setDocumentLanguage(html, language);
  html = addLanguageAlternates(html, `${origin}${publicPath}`);
  html = injectJsonLd(html, jsonLd);
  html = injectJsonLd(html, buildBreadcrumbJsonLd(`${campaign.title} | OxSteed Logistics`, url, req, language));
  html = html.replace('<div id="root"></div>', `<div id="root">${shell}</div>`);
  res.set('Content-Type', 'text/html');
  res.set('Content-Language', language);
  res.set('Cache-Control', 'public, max-age=300, s-maxage=600');
  return streamPrerenderHtml(res, html);
}

async function prerenderPublicPages(req, res, next) {
  if (process.env.NODE_ENV !== 'production') return next();
  const p = req.path;
  // Admin documents belong to the admin shell contract, never the public SEO
  // template. This also keeps HEAD responses private before the SPA mounts.
  if (/^\/admin(?:\/|$)/i.test(p)) {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    return next();
  }
  if (/^\/api(?:\/|$)/i.test(p)) return next();
  if (req.method !== 'GET') return next();

  // Page Visibility (D-1756): this shell runs before the SPA fallback in
  // production, so a hidden public page would otherwise serve prerendered
  // SEO HTML and bypass the fallback 404. Admin requesters keep the
  // prerendered page so the client banner can render. Admin status comes
  // from the global parseAuthIdentity middleware (req.isAdmin / req.user).
  // isPageHidden fails open on a DB error (see services/pageVisibility.js).
  const isAdminRequester = req.isAdmin === true || req.isSuperAdmin === true
    || (req.user && ['admin', 'super_admin'].includes(req.user.role));
  if (!isAdminRequester) {
    try {
      if (await isPageHidden(p)) {
        return res.status(404).set('Cache-Control', 'no-store').type('text/plain').send('Not found');
      }
    } catch (err) {
      logger.warn('[prerender] page-visibility check failed; serving page', { error: err.message });
    }
  }

  const canonicalPath = p.length > 1 ? p.replace(/\/+$/, '') : p;
  if (canonicalPath !== p && (MARKETING_PAGES[canonicalPath] || isPublicSeoPath(canonicalPath))) {
    const target = new URL(req.originalUrl, base());
    target.pathname = canonicalPath;
    return res.redirect(301, target.toString());
  }

  // Keep authenticated, tokenized, and unknown SPA navigations out of search
  // even when the client shell has not mounted yet. Static assets are excluded.
  if (!path.extname(p) && (!isPublicSeoPath(p) || MARKETING_PAGES[p]?.noIndex)) {
    res.set('X-Robots-Tag', 'noindex, nofollow');
  }

  const template = getTemplate();
  if (!template) return next();

  const isStatusHost = String(req.hostname || '').toLowerCase() === 'status.oxsteed.com';
  if ((isStatusHost && (p === '/' || p === '/status')) || p === '/status') {
    return handleStatusPage(template, res, req);
  }

  const canonicalRedirects = {
    '/features': '/how-it-works',
    '/request-quote': '/direct/request-quote',
    '/quote-request': '/direct/request-quote',
    '/food': '/restaurants',
  };
  if (canonicalRedirects[p]) {
    return res.redirect(301, `${base()}${canonicalRedirects[p]}`);
  }

  if (p === '/') {
    return handleHomepage(template, res, req).catch((err) => {
      logger.error('[prerender] homepage error', { error: err.message });
      return next();
    });
  }

  if (p === '/login') {
    res.set('Cache-Control','private, no-store');
    const previewData=loadPreview();
    const policy=previewEligible(p,req)&&await resolvePublicStartupPolicy(p,previewData?.navigation?.[p],previewData?.navLinks?.[p]);
    const loginHtml=decoratePublicStartup(replaceRobots(template,'noindex, nofollow'),p,req,res,previewData,policy);
    if(loginHtml.includes('id="ox-public-preview"')) {
      res.set('Content-Type','text/html');
      return streamPrerenderHtml(res,loginHtml);
    }
    return next();
  }

  if (p === '/media' || p === '/media/') {
    return handleMediaLanding(template, res, req).catch((err) => {
      logger.error('[prerender] Media landing error', { error: err.message });
      return next();
    });
  }

  const matchMediaPost = p.match(PUBLIC_MEDIA_POST_RE);
  if (matchMediaPost) {
    return handleMediaPost(matchMediaPost[1], template, res, next, req).catch((err) => {
      logger.error('[prerender] Media post error', { postId: matchMediaPost[1], error: err.message });
      return next();
    });
  }

  if (p === '/helpers' || p === '/helpers/') {
    return handleHelpersDirectory(template, res, req).catch((err) => {
      logger.error('[prerender] helpers directory error', { error: err.message });
      return next();
    });
  }

  if (MARKETING_PAGES[p]) {
    return handleMarketingPage(p, template, res, req);
  }

  const matchJob = p.match(PUBLIC_JOB_RE);
  if (matchJob) {
    return handlePublicJob(matchJob[1], template, res, next, req).catch((err) => {
      logger.error('[prerender] public job error', { jobId: matchJob[1], error: err.message });
      return next();
    });
  }

  const matchLegacyJob = p.match(LEGACY_JOB_RE);
  if (matchLegacyJob) {
    return res.redirect(301, `${base()}/jobs/public/${matchLegacyJob[1]}`);
  }

  const matchLegacyHelper = p.match(LEGACY_HELPER_PUBLIC_RE);
  if (matchLegacyHelper) {
    const target = new URL(req.originalUrl, base());
    target.pathname = `/helpers/${matchLegacyHelper[1]}`;
    return res.redirect(301, target.toString());
  }

  const matchLegacyBusiness = p.match(LEGACY_BUSINESS_RE);
  if (matchLegacyBusiness) {
    return res.redirect(301, `${base()}/businesses/public/${matchLegacyBusiness[1]}`);
  }

  const matchLegacyRestaurant = p.match(LEGACY_RESTAURANT_RE);
  if (matchLegacyRestaurant) {
    return res.redirect(301, `${base()}/restaurants/r/${matchLegacyRestaurant[1]}`);
  }

  const matchTool = p.match(PUBLIC_TOOL_RE);
  if (matchTool) {
    return handleToolProfile(matchTool[1], template, res, req).catch((err) => {
      logger.error('[prerender] tool profile error', { toolId: matchTool[1], error: err.message });
      return next();
    });
  }

  const matchLogisticsCampaign = p.match(PUBLIC_LOGISTICS_CAMPAIGN_RE);
  if (matchLogisticsCampaign) {
    return handleLogisticsCampaign(matchLogisticsCampaign[1], template, res, req).catch((err) => {
      logger.error('[prerender] logistics campaign error', { campaignId: matchLogisticsCampaign[1], error: err.message });
      return next();
    });
  }

  const matchCareer = p.match(PUBLIC_CAREER_RE);
  if (matchCareer) {
    return handleCareerOpening(matchCareer[1], template, res, next, req).catch((err) => {
      logger.error('[prerender] career opening error', { openingId: matchCareer[1], error: err.message });
      return next();
    });
  }

  const matchRestaurant = p.match(PUBLIC_RESTAURANT_RE);
  if (matchRestaurant) {
    return handleRestaurantProfile(matchRestaurant[1], template, res, next, req).catch((err) => {
      logger.error('[prerender] restaurant profile error', { restaurantId: matchRestaurant[1], error: err.message });
      return next();
    });
  }

  const matchSlugHelper = p.match(SLUG_HELPER_RE);
  if (matchSlugHelper) {
    return handleHelperProfile(matchSlugHelper[1], template, res, next, req).catch((err) => {
      logger.error('[prerender] helper slug profile error', { slug: matchSlugHelper[1], error: err.message });
      return next();
    });
  }

  const matchSlugBiz = p.match(SLUG_BUSINESS_RE);
  if (matchSlugBiz && !/^\d+$/.test(matchSlugBiz[1])) {
    return handleBusinessProfile(matchSlugBiz[1], template, res, next, req).catch((err) => {
      logger.error('[prerender] business slug profile error', { slug: matchSlugBiz[1], error: err.message });
      return next();
    });
  }

  const matchSlugHelperPath = p.match(SLUG_HELPER_PATH_RE);
  if (matchSlugHelperPath && matchSlugHelperPath[1].toLowerCase() !== 'public') {
    return handleHelperProfile(matchSlugHelperPath[1], template, res, next, req).catch((err) => {
      logger.error('[prerender] helper slug path error', { slug: matchSlugHelperPath[1], error: err.message });
      return next();
    });
  }

  const matchBiz = p.match(PUBLIC_BUSINESS_RE);
  if (matchBiz) {
    return handleBusinessProfile(matchBiz[1], template, res, next, req).catch((err) => {
      logger.error('[prerender] business profile error', { businessId: matchBiz[1], error: err.message });
      return next();
    });
  }

  const match = p.match(PUBLIC_HELPER_RE);
  if (match) {
    return handleHelperProfile(match[1], template, res, next, req).catch((err) => {
      logger.error('[prerender] helper profile error', { helperId: match[1], error: err.message });
      return next();
    });
  }

  // Root slug (D-2361): last, after every app route, and only for a valid
  // non-reserved slug. Found profiles serve their prerender shell at the
  // root; replaced slugs 301 to the current slug; ambiguous duplicates fall
  // through to the SPA chooser (noindex); unknown slugs are an honest 404.
  const rootSlug = rootSlugCandidate(p);
  if (rootSlug) {
    try {
      const resolved = await resolveRootSlug(rootSlug);
      if (resolved.status === 'found') {
        if (resolved.redirectPath || p !== resolved.canonicalPath) {
          return redirectCanonical(req, res, resolved.canonicalPath);
        }
        const handler = resolved.profile.type === 'business' ? handleBusinessProfile : handleHelperProfile;
        return handler(resolved.profile.id, template, res, next, req, {
          canonicalPath: resolved.canonicalPath,
        }).catch((err) => {
          logger.error('[prerender] root slug profile error', { slug: rootSlug, error: err.message });
          return next();
        });
      }
      if (resolved.status === 'ambiguous') {
        res.set('X-Robots-Tag', 'noindex, nofollow');
        return next();
      }
      return sendSeoNotFound(
        template,
        res,
        `${base()}${rootSlugPath(rootSlug)}`,
        'Profile Not Found | OxSteed',
        'This OxSteed profile is no longer available.',
      );
    } catch (err) {
      logger.error('[prerender] root slug resolve error', { slug: rootSlug, error: err.message });
      return next();
    }
  }

  return next();
}

module.exports = prerenderPublicPages;
