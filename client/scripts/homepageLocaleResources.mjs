// Original catalog values only. Whole roots retain plural/context variants,
// interpolation and dynamic lookup paths. Feature-specific UI is gated
// behind full locale hydration; the guest shell only needs its own strings.
export const HOME_TRANSLATION_ROOTS = [
  'activity', 'adminPageVisibility', 'applications', 'commandPalette',
  'common', 'cookieConsent', 'directCatalog', 'errorBoundary', 'footer',
  'growthInsights', 'hero', 'homePage', 'liveHelpers', 'nav', 'newsletter',
  'practiceAccount', 'push', 'pwa', 'pwaExperience', 'seoRoute',
  'sessionRecovery', 'stepUp', 'supportWidget', 'termsGate', 'vortex',
];
const HOME_NAV_LABELS = [
  'careers.myCareers', 'helperDashboard.title', 'pricingPage.title',
  'messages.improveProfile', 'messages.findHelpers',
];
const HOME_COMMON_ROOTS = [
  ...HOME_TRANSLATION_ROOTS, 'actions', 'navigation', 'languageSelector',
  'languages', 'pageMeta', 'progressiveAccess', 'impersonation', 'loading',
  'settings', 'discover', 'hybridSupportWidget', 'switching', 'forms',
  'helperDiscovery', 'chatLiveStatus', 'updated', 'speechToText', 'searchSuggestions',
];

function pick(catalog, roots, paths = []) {
  const subset = Object.fromEntries(roots
    .filter(key => Object.hasOwn(catalog, key))
    .map(key => [key, catalog[key]]));
  for (const key of paths) {
    const parts = key.split('.');
    const value = parts.reduce((entry, part) => entry?.[part], catalog);
    if (value === undefined) continue;
    let target = subset;
    for (const part of parts.slice(0, -1)) target = target[part] ||= {};
    target[parts.at(-1)] = value;
  }
  return subset;
}

export function pickHomepageTranslations(catalog, common) {
  return {
    translation: pick(catalog, HOME_TRANSLATION_ROOTS, HOME_NAV_LABELS),
    common: pick(common, HOME_COMMON_ROOTS, HOME_NAV_LABELS),
  };
}

// Guest auth shares the shell but not homepage marketing content. Keep legal
// documents and unrelated feature namespaces in the existing deferred assets.
const AUTH_ROOTS = [
  ...HOME_TRANSLATION_ROOTS.filter(key => !['hero', 'homePage', 'liveHelpers'].includes(key)),
  'auth', 'errors', 'login', 'join', 'register', 'signupUpgrade', 'postalCode',
  'validation', 'countries', 'regions',
];
export function pickAuthTranslations(catalog, common) {
  return {
    translation: pick(catalog, AUTH_ROOTS, HOME_NAV_LABELS),
    common: pick(common, [...AUTH_ROOTS, ...HOME_COMMON_ROOTS.filter(key => !HOME_TRANSLATION_ROOTS.includes(key))], HOME_NAV_LABELS),
  };
}
