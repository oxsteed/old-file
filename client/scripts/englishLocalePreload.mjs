// Serialized into a small build-generated inline script. Keep language
// resolution in sync with detectInitialLanguage. A failure only skips a hint.
import { isHomepageBootCandidate, browserHomepageBootCandidate } from '../src/i18n/homepageBoot.mjs';

export function preloadLanguage({ search, stored, preferred }) {
  const supported = ['en', 'es', 'fr', 'ht', 'ar', 'zh', 'ko', 'sw', 'pt', 'hi', 'vi', 'ru', 'ja', 'de', 'id', 'ur', 'bn', 'it', 'tr', 'th'];
  const normalize = value => {
    const normalized = String(value || '').trim().toLowerCase().split(/[-_]/)[0];
    return supported.includes(normalized) ? normalized : 'en';
  };
  const params = new URLSearchParams(search || '');
  for (const param of ['lang', 'lng', 'locale']) {
    const value = params.get(param);
    if (value) return normalize(value);
  }
  if (stored) return normalize(stored);
  for (const candidate of preferred || []) {
    const normalized = normalize(candidate);
    if (normalized !== 'en' || String(candidate || '').toLowerCase().startsWith('en')) return normalized;
  }
  return 'en';
}

export function shouldPreloadEnglish({ search, stored, preferred, connection }) {
  if (connection?.saveData || /^(slow-2g|2g|3g)$/.test(connection?.effectiveType || '')) return false;
  return preloadLanguage({ search, stored, preferred }) === 'en';
}

export function englishLocalePreloadScript(hrefs, homepageLocaleHrefs = {}, homepageHrefs = [], authLocaleHrefs = {}, authRouteHrefs = {}, routeStyles = {}) {
  return `(() => { try {
    const preloadLanguage = ${preloadLanguage.toString()};
    const shouldPreloadEnglish = ${shouldPreloadEnglish.toString()};
    const isHomepageBootCandidate = ${isHomepageBootCandidate.toString()};
    const browserHomepageBootCandidate = ${browserHomepageBootCandidate.toString()};
    const options = {
      search: window.location.search,
      stored: localStorage.getItem('oxs:language'),
      preferred: Array.isArray(navigator.languages) && navigator.languages.length ? navigator.languages : [navigator.language],
      connection: navigator.connection || navigator.mozConnection || navigator.webkitConnection,
    };
    try {
    const previewLanguage = preloadLanguage(options);
    if (browserHomepageBootCandidate() &&
        [...new URLSearchParams(options.search).keys()].every(key => ['lang','lng','locale'].includes(key)) &&
        !sessionStorage.getItem('oxsteed:join-draft:v1') && !sessionStorage.getItem('oxsteed:idle-signout') && !sessionStorage.getItem('oxs:preview_as')) {
      document.documentElement.setAttribute('data-ox-preview-language',previewLanguage);
    }
    } catch (_) { /* preview eligibility does not affect ordinary hints */ }
    if (options.connection?.saveData || /^(slow-2g|2g|3g)$/.test(options.connection?.effectiveType || '')) return;
    const homeLocales = ${JSON.stringify(homepageLocaleHrefs)};
    const language = preloadLanguage(options);
    const candidate = browserHomepageBootCandidate();
    const authLocales = ${JSON.stringify(authLocaleHrefs)};
    const authRoutes = ${JSON.stringify(authRouteHrefs)};
    const urls = candidate === 'auth' && authLocales[language]
      ? [...new Set([authLocales.en, authLocales[language], ...(authRoutes[window.location.pathname] || [])])].filter(Boolean)
      : candidate === 'home' && homeLocales[language]
      ? [...new Set([homeLocales.en, homeLocales[language], ...${JSON.stringify(homepageHrefs)}])].filter(Boolean)
      : shouldPreloadEnglish(options) ? ${JSON.stringify(hrefs)} : [];
    const hints = candidate ? (${JSON.stringify(routeStyles)})[window.location.pathname] || [] : [];
    for (const href of hints) {
      const link = document.createElement('link');
      link.rel = 'preload';
      link.as = 'style';
      // Vite applies route stylesheets with anonymous CORS; matching the
      // preload mode is necessary for reuse instead of a duplicate fetch.
      link.crossOrigin = 'anonymous';
      link.href = href;
      link.onerror = () => link.remove();
      document.head.append(link);
    }
    for (const href of urls) {
      const link = document.createElement('link');
      link.rel = 'modulepreload';
      link.crossOrigin = 'anonymous';
      link.fetchPriority = 'low';
      link.href = href;
      link.onerror = () => link.remove();
      document.head.append(link);
    }
  } catch (_) { /* dynamic imports remain authoritative */ } })();`;
}
