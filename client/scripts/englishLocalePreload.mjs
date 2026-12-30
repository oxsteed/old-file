// This function is serialized into a tiny build-generated inline script.
// Keep it self-contained and in sync with detectInitialLanguage. Failure
// merely skips an optimization; mandatory dynamic imports still load.
export function shouldPreloadEnglish({ search, stored, preferred, connection }) {
  if (connection?.saveData || /^(slow-2g|2g|3g)$/.test(connection?.effectiveType || '')) return false;
  const supported = ['en', 'es', 'fr', 'ht', 'ar', 'zh', 'ko', 'sw', 'pt', 'hi', 'vi', 'ru', 'ja', 'de', 'id', 'ur', 'bn', 'it', 'tr', 'th'];
  const normalize = value => {
    const normalized = String(value || '').trim().toLowerCase().split(/[-_]/)[0];
    return supported.includes(normalized) ? normalized : 'en';
  };
  const params = new URLSearchParams(search || '');
  for (const param of ['lang', 'lng', 'locale']) {
    const value = params.get(param);
    if (value) return normalize(value) === 'en';
  }
  if (stored) return normalize(stored) === 'en';
  for (const candidate of preferred || []) {
    const normalized = normalize(candidate);
    if (normalized !== 'en' || String(candidate || '').toLowerCase().startsWith('en')) return normalized === 'en';
  }
  return true;
}

export function englishLocalePreloadScript(hrefs) {
  return `(() => { try {
    const shouldPreloadEnglish = ${shouldPreloadEnglish.toString()};
    if (!shouldPreloadEnglish({
      search: window.location.search,
      stored: localStorage.getItem('oxs:language'),
      preferred: Array.isArray(navigator.languages) && navigator.languages.length ? navigator.languages : [navigator.language],
      connection: navigator.connection || navigator.mozConnection || navigator.webkitConnection,
    })) return;
    for (const href of ${JSON.stringify(hrefs)}) {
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
