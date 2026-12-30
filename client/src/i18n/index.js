import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { registerHomepageLocaleAccess } from './homepageLocaleAccess.mjs';
import { browserHomepageBootCandidate } from './homepageBoot.mjs';
import { readLocalStorage, writeLocalStorage } from '../utils/localStorage.js';

export const LANGUAGES = [
  { code: 'en', name: 'English', nativeName: 'English', flag: '🇺🇸' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', flag: '🇪🇸' },
  { code: 'fr', name: 'French', nativeName: 'Français', flag: '🇫🇷' },
  { code: 'ht', name: 'Haitian Creole', nativeName: 'Kreyòl ayisyen', flag: '🇭🇹' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', flag: '🇸🇦' },
  { code: 'zh', name: 'Mandarin', nativeName: '中文', flag: '🇨🇳' },
  { code: 'ko', name: 'Korean', nativeName: '한국어', flag: '🇰🇷' },
  { code: 'sw', name: 'Swahili', nativeName: 'Kiswahili', flag: '🇰🇪' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', flag: '🇧🇷' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', flag: '🇮🇳' },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt', flag: '🇻🇳' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', flag: '🇷🇺' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', flag: '🇯🇵' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', flag: '🇩🇪' },
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia', flag: '🇮🇩' },
  { code: 'ur', name: 'Urdu', nativeName: 'اردو', flag: '🇵🇰' },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', flag: '🇧🇩' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano', flag: '🇮🇹' },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe', flag: '🇹🇷' },
  { code: 'th', name: 'Thai', nativeName: 'ไทย', flag: '🇹🇭' },
];

const LANGUAGE_QUERY_PARAMS = ['lang', 'lng', 'locale'];
const NAMESPACES = ['translation', 'common', 'translator', 'credit', 'support', 'adminQuoteRequests', 'attention', 'statements'];

// Translation is split into independently cached chunks. The legacy catalog
// is required to render the application; these smaller namespaces are
// additive and can safely fall back to English if one chunk is temporarily
// unavailable during a deployment or cache transition.
const optionalLocaleModule = (modulePromise) => modulePromise.catch(() => ({ default: {} }));

// Keep the initial bundle small: the legacy catalogs are large, and visitors
// only need the selected language plus English fallback on first load.
const localeLoaders = {
  en: () => Promise.all([
    import('../locales/generated/en-0.json'),
    import('../locales/generated/en-1.json'),
    import('../locales/generated/en-2.json'),
    import('../locales/generated/en-3.json'),
    import('../locales/generated/en-4.json'),
    optionalLocaleModule(import('./locales/en/common.json')),
    optionalLocaleModule(import('./locales/en/translator.json')),
    optionalLocaleModule(import('./locales/en/credit.json')),
    optionalLocaleModule(import('./locales/en/attention.json')),
    optionalLocaleModule(import('./locales/en/statements.json')),
  ]),
  es: () => Promise.all([
    import('../locales/generated/es-0.json'),
    import('../locales/generated/es-1.json'),
    import('../locales/generated/es-2.json'),
    import('../locales/generated/es-3.json'),
    import('../locales/generated/es-4.json'),
    optionalLocaleModule(import('./locales/es/common.json')),
    optionalLocaleModule(import('./locales/es/translator.json')),
    optionalLocaleModule(import('./locales/es/credit.json')),
    optionalLocaleModule(import('./locales/es/attention.json')),
    optionalLocaleModule(import('./locales/es/statements.json')),
  ]),
  fr: () => Promise.all([
    import('../locales/generated/fr-0.json'),
    import('../locales/generated/fr-1.json'),
    import('../locales/generated/fr-2.json'),
    import('../locales/generated/fr-3.json'),
    import('../locales/generated/fr-4.json'),
    import('../locales/generated/fr-5.json'),
    optionalLocaleModule(import('./locales/fr/common.json')),
    optionalLocaleModule(import('./locales/fr/translator.json')),
    optionalLocaleModule(import('./locales/fr/credit.json')),
    optionalLocaleModule(import('./locales/fr/attention.json')),
    optionalLocaleModule(import('./locales/fr/statements.json')),
  ]),
  ht: () => Promise.all([
    import('../locales/generated/ht-0.json'),
    import('../locales/generated/ht-1.json'),
    import('../locales/generated/ht-2.json'),
    import('../locales/generated/ht-3.json'),
    import('../locales/generated/ht-4.json'),
    optionalLocaleModule(import('./locales/ht/common.json')),
    optionalLocaleModule(import('./locales/ht/translator.json')),
    optionalLocaleModule(import('./locales/ht/credit.json')),
    optionalLocaleModule(import('./locales/ht/attention.json')),
    optionalLocaleModule(import('./locales/ht/statements.json')),
  ]),
  ar: () => Promise.all([
    import('../locales/generated/ar-0.json'),
    import('../locales/generated/ar-1.json'),
    import('../locales/generated/ar-2.json'),
    import('../locales/generated/ar-3.json'),
    import('../locales/generated/ar-4.json'),
    // Slice C: the added keys pushed Arabic past the 5-shard limit, so
    // the splitter now emits ar-5.json (adminQuoteRequests and the new
    // admin namespaces live there). The loader's shard list is
    // hardcoded, so a new shard must be listed here or its content
    // never loads and renders as raw keys.
    import('../locales/generated/ar-5.json'),
    optionalLocaleModule(import('./locales/ar/common.json')),
    optionalLocaleModule(import('./locales/ar/translator.json')),
    optionalLocaleModule(import('./locales/ar/credit.json')),
    optionalLocaleModule(import('./locales/ar/attention.json')),
    optionalLocaleModule(import('./locales/ar/statements.json')),
  ]),
  zh: () => Promise.all([
    import('../locales/generated/zh-0.json'),
    import('../locales/generated/zh-1.json'),
    import('../locales/generated/zh-2.json'),
    import('../locales/generated/zh-3.json'),
    import('../locales/generated/zh-4.json'),
    optionalLocaleModule(import('./locales/zh/common.json')),
    optionalLocaleModule(import('./locales/zh/translator.json')),
    optionalLocaleModule(import('./locales/zh/credit.json')),
    optionalLocaleModule(import('./locales/zh/attention.json')),
    optionalLocaleModule(import('./locales/zh/statements.json')),
  ]),
  ko: () => Promise.all([
    import('../locales/generated/ko-0.json'),
    import('../locales/generated/ko-1.json'),
    import('../locales/generated/ko-2.json'),
    import('../locales/generated/ko-3.json'),
    import('../locales/generated/ko-4.json'),
    optionalLocaleModule(import('./locales/ko/common.json')),
    optionalLocaleModule(import('./locales/ko/translator.json')),
    optionalLocaleModule(import('./locales/ko/credit.json')),
    optionalLocaleModule(import('./locales/ko/attention.json')),
    optionalLocaleModule(import('./locales/ko/statements.json')),
  ]),
  sw: () => Promise.all([
    import('../locales/generated/sw-0.json'),
    import('../locales/generated/sw-1.json'),
    import('../locales/generated/sw-2.json'),
    import('../locales/generated/sw-3.json'),
    import('../locales/generated/sw-4.json'),
    optionalLocaleModule(import('./locales/sw/common.json')),
    optionalLocaleModule(import('./locales/sw/translator.json')),
    optionalLocaleModule(import('./locales/sw/credit.json')),
    optionalLocaleModule(import('./locales/sw/attention.json')),
    optionalLocaleModule(import('./locales/sw/statements.json')),
  ]),
  pt: () => Promise.all([
    import('../locales/generated/pt-0.json'),
    import('../locales/generated/pt-1.json'),
    import('../locales/generated/pt-2.json'),
    import('../locales/generated/pt-3.json'),
    import('../locales/generated/pt-4.json'),
    optionalLocaleModule(import('./locales/pt/common.json')),
    optionalLocaleModule(import('./locales/pt/translator.json')),
    optionalLocaleModule(import('./locales/pt/credit.json')),
    optionalLocaleModule(import('./locales/pt/attention.json')),
    optionalLocaleModule(import('./locales/pt/statements.json')),
  ]),
  hi: () => Promise.all([
    import('../locales/generated/hi-0.json'),
    import('../locales/generated/hi-1.json'),
    import('../locales/generated/hi-2.json'),
    import('../locales/generated/hi-3.json'),
    import('../locales/generated/hi-4.json'),
    import('../locales/generated/hi-5.json'),
    import('../locales/generated/hi-6.json'),
    import('../locales/generated/hi-7.json'),
    import('../locales/generated/hi-8.json'),
    optionalLocaleModule(import('./locales/hi/common.json')),
    optionalLocaleModule(import('./locales/hi/translator.json')),
    optionalLocaleModule(import('./locales/hi/credit.json')),
    optionalLocaleModule(import('./locales/hi/attention.json')),
    optionalLocaleModule(import('./locales/hi/statements.json')),
  ]),
  vi: () => Promise.all([
    import('../locales/generated/vi-0.json'),
    import('../locales/generated/vi-1.json'),
    import('../locales/generated/vi-2.json'),
    import('../locales/generated/vi-3.json'),
    import('../locales/generated/vi-4.json'),
    import('../locales/generated/vi-5.json'),
    optionalLocaleModule(import('./locales/vi/common.json')),
    optionalLocaleModule(import('./locales/vi/translator.json')),
    optionalLocaleModule(import('./locales/vi/credit.json')),
    optionalLocaleModule(import('./locales/vi/attention.json')),
    optionalLocaleModule(import('./locales/vi/statements.json')),
  ]),
  ru: () => Promise.all([
    import('../locales/generated/ru-0.json'),
    import('../locales/generated/ru-1.json'),
    import('../locales/generated/ru-2.json'),
    import('../locales/generated/ru-3.json'),
    import('../locales/generated/ru-4.json'),
    import('../locales/generated/ru-5.json'),
    import('../locales/generated/ru-6.json'),
    import('../locales/generated/ru-7.json'),
    optionalLocaleModule(import('./locales/ru/common.json')),
    optionalLocaleModule(import('./locales/ru/translator.json')),
    optionalLocaleModule(import('./locales/ru/credit.json')),
    optionalLocaleModule(import('./locales/ru/attention.json')),
    optionalLocaleModule(import('./locales/ru/statements.json')),
  ]),
  ja: () => Promise.all([
    import('../locales/generated/ja-0.json'),
    import('../locales/generated/ja-1.json'),
    import('../locales/generated/ja-2.json'),
    import('../locales/generated/ja-3.json'),
    import('../locales/generated/ja-4.json'),
    import('../locales/generated/ja-5.json'),
    optionalLocaleModule(import('./locales/ja/common.json')),
    optionalLocaleModule(import('./locales/ja/translator.json')),
    optionalLocaleModule(import('./locales/ja/credit.json')),
    optionalLocaleModule(import('./locales/ja/attention.json')),
    optionalLocaleModule(import('./locales/ja/statements.json')),
  ]),
  de: () => Promise.all([
    import('../locales/generated/de-0.json'),
    import('../locales/generated/de-1.json'),
    import('../locales/generated/de-2.json'),
    import('../locales/generated/de-3.json'),
    import('../locales/generated/de-4.json'),
    optionalLocaleModule(import('./locales/de/common.json')),
    optionalLocaleModule(import('./locales/de/translator.json')),
    optionalLocaleModule(import('./locales/de/credit.json')),
    optionalLocaleModule(import('./locales/de/attention.json')),
    optionalLocaleModule(import('./locales/de/statements.json')),
  ]),
  id: () => Promise.all([
    import('../locales/generated/id-0.json'),
    import('../locales/generated/id-1.json'),
    import('../locales/generated/id-2.json'),
    import('../locales/generated/id-3.json'),
    import('../locales/generated/id-4.json'),
    optionalLocaleModule(import('./locales/id/common.json')),
    optionalLocaleModule(import('./locales/id/translator.json')),
    optionalLocaleModule(import('./locales/id/credit.json')),
    optionalLocaleModule(import('./locales/id/attention.json')),
    optionalLocaleModule(import('./locales/id/statements.json')),
  ]),
  ur: () => Promise.all([
    import('../locales/generated/ur-0.json'),
    import('../locales/generated/ur-1.json'),
    import('../locales/generated/ur-2.json'),
    import('../locales/generated/ur-3.json'),
    import('../locales/generated/ur-4.json'),
    import('../locales/generated/ur-5.json'),
    import('../locales/generated/ur-6.json'),
    optionalLocaleModule(import('./locales/ur/common.json')),
    optionalLocaleModule(import('./locales/ur/translator.json')),
    optionalLocaleModule(import('./locales/ur/credit.json')),
    optionalLocaleModule(import('./locales/ur/attention.json')),
    optionalLocaleModule(import('./locales/ur/statements.json')),
  ]),
  bn: () => Promise.all([
    import('../locales/generated/bn-0.json'),
    import('../locales/generated/bn-1.json'),
    import('../locales/generated/bn-2.json'),
    import('../locales/generated/bn-3.json'),
    import('../locales/generated/bn-4.json'),
    import('../locales/generated/bn-5.json'),
    import('../locales/generated/bn-6.json'),
    import('../locales/generated/bn-7.json'),
    import('../locales/generated/bn-8.json'),
    optionalLocaleModule(import('./locales/bn/common.json')),
    optionalLocaleModule(import('./locales/bn/translator.json')),
    optionalLocaleModule(import('./locales/bn/credit.json')),
    optionalLocaleModule(import('./locales/bn/attention.json')),
    optionalLocaleModule(import('./locales/bn/statements.json')),
  ]),
  it: () => Promise.all([
    import('../locales/generated/it-0.json'),
    import('../locales/generated/it-1.json'),
    import('../locales/generated/it-2.json'),
    import('../locales/generated/it-3.json'),
    import('../locales/generated/it-4.json'),
    optionalLocaleModule(import('./locales/it/common.json')),
    optionalLocaleModule(import('./locales/it/translator.json')),
    optionalLocaleModule(import('./locales/it/credit.json')),
    optionalLocaleModule(import('./locales/it/attention.json')),
    optionalLocaleModule(import('./locales/it/statements.json')),
  ]),
  tr: () => Promise.all([
    import('../locales/generated/tr-0.json'),
    import('../locales/generated/tr-1.json'),
    import('../locales/generated/tr-2.json'),
    import('../locales/generated/tr-3.json'),
    import('../locales/generated/tr-4.json'),
    optionalLocaleModule(import('./locales/tr/common.json')),
    optionalLocaleModule(import('./locales/tr/translator.json')),
    optionalLocaleModule(import('./locales/tr/credit.json')),
    optionalLocaleModule(import('./locales/tr/attention.json')),
    optionalLocaleModule(import('./locales/tr/statements.json')),
  ]),
  th: () => Promise.all([
    import('../locales/generated/th-0.json'),
    import('../locales/generated/th-1.json'),
    import('../locales/generated/th-2.json'),
    import('../locales/generated/th-3.json'),
    import('../locales/generated/th-4.json'),
    import('../locales/generated/th-5.json'),
    import('../locales/generated/th-6.json'),
    import('../locales/generated/th-7.json'),
    import('../locales/generated/th-8.json'),
    // The 15-language parity work (2026-12-25) grew the Thai catalog
    // past the 8-shard threshold; the splitter emits th-0..th-8.
    optionalLocaleModule(import('./locales/th/common.json')),
    optionalLocaleModule(import('./locales/th/translator.json')),
    optionalLocaleModule(import('./locales/th/credit.json')),
    optionalLocaleModule(import('./locales/th/attention.json')),
    optionalLocaleModule(import('./locales/th/statements.json')),
  ]),
};

// Only used for the original non-English public-shell bootstrap. Each
// shard is generated from the ordinary English shard after proving all
// twenty source catalogs; alternate language switches install full English.
function loadCompactEnglishResources() {
  return Promise.all([
    import('../locales/generated/en-fallback-0.json'),
    import('../locales/generated/en-fallback-1.json'),
    import('../locales/generated/en-fallback-2.json'),
    import('../locales/generated/en-fallback-3.json'),
    import('../locales/generated/en-fallback-4.json'),
    optionalLocaleModule(import('./locales/en/common.json')),
    optionalLocaleModule(import('./locales/en/translator.json')),
    optionalLocaleModule(import('./locales/en/credit.json')),
    optionalLocaleModule(import('./locales/en/attention.json')),
    optionalLocaleModule(import('./locales/en/statements.json')),
  ]).then(modules => getLocaleResources(modules, localeLegacyShardCounts.en));
}

const localeLegacyShardCounts = { en: 5, es: 5, fr: 6, ht: 5, ar: 6, hi: 9, vi: 6, ru: 8, ja: 6, ur: 7, bn: 9, th: 9, de: 5, it: 5, ko: 5, pt: 5, tr: 5, sw: 5, id: 5, zh: 5 };

// Only the separate admin entry needs these catalogs. Keep this mapping
// out of the public startup graph, including on later language switches.
const adminShell = typeof document !== 'undefined' && document.documentElement.hasAttribute('data-admin-shell');
function adminCatalog(code) {
  return adminShell ? import(`../locales/generated/${code}-admin.json`) : null;
}

const localePromises = new Map();
const legalLocalePromises = new Map();

function getLocaleResources(modules, legacyShardCount = 3) {
  const legacyModules = modules.slice(0, legacyShardCount);
  const [common, translator, credit, attention, statements] = modules.slice(legacyShardCount);
  const translation = Object.assign(
    {},
    ...legacyModules.map((legacyModule) => legacyModule.default),
  );
  return {
    translation,
    common: common.default,
    translator: translator.default,
    credit: credit.default,
    attention: attention.default,
    statements: statements.default,
    // Project canonical catalogs into explicit namespaces as well as the
    // legacy dotted paths. Both lookup styles share one translation source.
    support: translation.support || {},
    adminQuoteRequests: translation.adminQuoteRequests || {},
  };
}

function getLegalLocaleResources(modules) {
  const [terms, privacy] = modules;
  return {
    termsContent: terms.default,
    privacyContent: privacy.default,
  };
}

function loadLanguageResources(code) {
  const normalizedCode = normalizeInitialLanguage(code);
  if (!localePromises.has(normalizedCode)) {
    const loader = localeLoaders[normalizedCode] || localeLoaders.en;
    const legacyShardCount = localeLegacyShardCounts[normalizedCode] || 3;
    const pending = Promise.all([loader(), adminCatalog(normalizedCode)])
      .then(([modules, admin]) => {
        const resources = getLocaleResources(modules, legacyShardCount);
        if (admin) Object.assign(resources.translation, admin.default);
        return resources;
      })
      .catch((error) => {
        localePromises.delete(normalizedCode);
        throw error;
      });
    localePromises.set(normalizedCode, pending);
  }
  return localePromises.get(normalizedCode);
}

function loadLegalLanguageResources(code) {
  const normalizedCode = normalizeInitialLanguage(code);
  if (!legalLocalePromises.has(normalizedCode)) {
    const pending = import('./legalLocaleLoaders.js')
      .then(({ default: loaders }) => (loaders[normalizedCode] || loaders.en)())
      .then(getLegalLocaleResources)
      .catch((error) => {
        legalLocalePromises.delete(normalizedCode);
        throw error;
      });
    legalLocalePromises.set(normalizedCode, pending);
  }
  return legalLocalePromises.get(normalizedCode);
}

function normalizeInitialLanguage(code) {
  const normalizedCode = String(code || '')
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  return LANGUAGES.some((language) => language.code === normalizedCode) ? normalizedCode : 'en';
}

function detectUrlLanguage() {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  for (const param of LANGUAGE_QUERY_PARAMS) {
    const value = params.get(param);
    if (value) return normalizeInitialLanguage(value);
  }
  return null;
}

function detectBrowserLanguage() {
  if (typeof navigator === 'undefined') return 'en';
  const preferred = Array.isArray(navigator.languages) && navigator.languages.length
    ? navigator.languages
    : [navigator.language];
  for (const candidate of preferred) {
    const normalized = normalizeInitialLanguage(candidate);
    if (normalized !== 'en' || String(candidate || '').toLowerCase().startsWith('en')) {
      return normalized;
    }
  }
  return 'en';
}

export function detectInitialLanguage() {
  const urlLanguage = detectUrlLanguage();
  if (urlLanguage) {
    writeLocalStorage('oxs:language', urlLanguage);
    return urlLanguage;
  }
  const storedLanguage = readLocalStorage('oxs:language');
  if (storedLanguage) return normalizeInitialLanguage(storedLanguage);
  return detectBrowserLanguage();
}

const initialLanguage = detectInitialLanguage();
const compactBootstrap = !adminShell && initialLanguage !== 'en';
const homepageBootstrap = !adminShell && browserHomepageBootCandidate();
let homepageLocalesPartial = false;
let homepageFullPending;
let fullEnglishInstalled = !compactBootstrap && !homepageBootstrap;
let fullEnglishPending;

function installFullEnglish() {
  if (fullEnglishInstalled) return Promise.resolve();
  if (!fullEnglishPending) {
    fullEnglishPending = loadLanguageResources('en').then(resources => {
      Object.entries(resources).forEach(([namespace, bundle]) => {
        i18n.addResourceBundle('en', namespace, bundle, true, true);
      });
      fullEnglishInstalled = true;
    }).finally(() => { fullEnglishPending = undefined; });
  }
  return fullEnglishPending;
}

function bootstrapEnglishResources() {
  if (!compactBootstrap) return loadLanguageResources('en');
  return loadCompactEnglishResources().catch(() => loadLanguageResources('en').then(resources => {
    // A stale/missing new compact asset must fall back to the complete,
    // existing catalog rather than mounting partially translated UI.
    fullEnglishInstalled = true;
    return resources;
  }));
}

async function initialResources() {
  if (homepageBootstrap) {
    try {
      const { loadHomepageLanguage } = await import('./homepageLocaleLoader.js');
      const resources = await Promise.all([
        loadHomepageLanguage('en', homepageBootstrap),
        initialLanguage === 'en' ? null : loadHomepageLanguage(initialLanguage, homepageBootstrap),
      ]);
      homepageLocalesPartial = homepageBootstrap;
      return resources;
    } catch {
      // A missing/stale home chunk never strands the landing page.
      fullEnglishInstalled = !compactBootstrap;
    }
  }
  return Promise.all([
    bootstrapEnglishResources(),
    initialLanguage === 'en' ? null : loadLanguageResources(initialLanguage),
  ]);
}

// Initialize before React mounts so the first render never flashes raw i18n
// keys. Other routes and account-specific screens wait for the full catalog.
export const i18nReady = initialResources().then(([enResources, selectedResources]) => {
  const initialResourcesMap = { en: enResources };
  if (initialLanguage !== 'en') initialResourcesMap[initialLanguage] = selectedResources;
  return i18n.use(initReactI18next).init({
    resources: initialResourcesMap,
    lng: initialLanguage,
    fallbackLng: 'en',
    supportedLngs: LANGUAGES.map((language) => language.code),
    ns: [...NAMESPACES],
    defaultNS: 'translation',
    fallbackNS: ['common'],
    interpolation: { escapeValue: false },
    react: { useSuspense: false },
  });
});

export function hasPartialHomepageLocales() {
  return homepageLocalesPartial;
}

// Called by the route/account gate and by optional home overlays on demand.
// An error leaves the partial catalog usable and permits an explicit retry.
export function ensureFullHomepageLocales() {
  return i18nReady.then(() => {
    if (!homepageLocalesPartial) return;
    if (!homepageFullPending) {
      homepageFullPending = Promise.all([
        installFullEnglish(),
        initialLanguage === 'en' ? null : loadLanguageResources(initialLanguage),
      ]).then(([, selected]) => {
        if (selected) Object.entries(selected).forEach(([namespace, bundle]) => {
          i18n.addResourceBundle(initialLanguage, namespace, bundle, true, true);
        });
        homepageLocalesPartial = false;
      }).finally(() => { homepageFullPending = undefined; });
    }
    return homepageFullPending;
  });
}

registerHomepageLocaleAccess(hasPartialHomepageLocales, ensureFullHomepageLocales);

export function ensureLanguageLoaded(code) {
  const normalizedCode = normalizeInitialLanguage(code);
  return i18nReady.then(async () => {
    if (homepageLocalesPartial) {
      if (normalizedCode === initialLanguage) return;
      await ensureFullHomepageLocales();
    }
    // hasResourceBundle('en', ...) is true even with a compact catalog.
    // Hydrate full English before ANY different language can be displayed,
    // including a direct switch to English. The original selected language
    // is already complete and must not cause eager hydration on mount.
    const fullFallback = normalizedCode === initialLanguage ? Promise.resolve() : installFullEnglish();
    const selected = NAMESPACES.every((namespace) => i18n.hasResourceBundle(normalizedCode, namespace))
      ? Promise.resolve(null)
      : loadLanguageResources(normalizedCode);
    const [, resourcesForLanguage] = await Promise.all([fullFallback, selected]);
    if (resourcesForLanguage) {
      Object.entries(resourcesForLanguage).forEach(([namespace, resources]) => {
        i18n.addResourceBundle(normalizedCode, namespace, resources, true, true);
      });
    }
  });
}

/**
 * Last-resort bootstrap for an asset-cache failure. English is reassembled
 * from the same split shards as the normal startup path, so the bundler
 * never emits a monolithic catalog chunk and every locale asset stays under
 * the size budget. Each shard fails soft; when no shard loads at all the
 * promise rejects so the caller renders the safe retry state. The affected
 * admin catalogs must also be available before mounting the admin shell.
 */
export function initializeEnglishFallback() {
  return Promise.all([
    optionalLocaleModule(import('../locales/generated/en-0.json')),
    optionalLocaleModule(import('../locales/generated/en-1.json')),
    optionalLocaleModule(import('../locales/generated/en-2.json')),
    optionalLocaleModule(import('../locales/generated/en-3.json')),
    optionalLocaleModule(import('../locales/generated/en-4.json')),
    optionalLocaleModule(import('./locales/en/common.json')),
    optionalLocaleModule(import('./locales/en/translator.json')),
    optionalLocaleModule(import('./locales/en/credit.json')),
    optionalLocaleModule(import('./locales/en/attention.json')),
    optionalLocaleModule(import('./locales/en/statements.json')),
    adminCatalog('en'),
  ]).then((modules) => {
    const admin = modules.pop();
    const resources = getLocaleResources(modules, localeLegacyShardCounts.en || 3);
    if (admin) Object.assign(resources.translation, admin.default);
    if (!resources.support.workspace || !resources.adminQuoteRequests.statusNew) {
      throw new Error('English fallback resources unavailable');
    }
    fullEnglishInstalled = true;
    return i18n.use(initReactI18next).init({
      resources: { en: resources },
      lng: 'en',
      fallbackLng: 'en',
      supportedLngs: ['en'],
      ns: [...NAMESPACES],
      defaultNS: 'translation',
      fallbackNS: ['common'],
      interpolation: { escapeValue: false },
      react: { useSuspense: false },
    });
  });
}

export function ensureLegalContentLoaded(code) {
  const normalizedCode = normalizeInitialLanguage(code);
  return i18nReady.then(() => {
    if (i18n.getResource(normalizedCode, 'translation', 'termsContent')
      && i18n.getResource(normalizedCode, 'translation', 'privacyContent')) return;
    return loadLegalLanguageResources(normalizedCode).then((legalResources) => {
      Object.entries(legalResources).forEach(([key, value]) => {
        i18n.addResource(normalizedCode, 'translation', key, value);
      });
    });
  });
}

export default i18n;
