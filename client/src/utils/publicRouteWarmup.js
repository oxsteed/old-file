// Warm at most the likely next public route on a verified anonymous, fast
// connection. Intent hints download assets only: never import feature code,
// mount a form, execute session probes or speculate on an auth write.
const publicPaths = new Set(['/', '/login', '/join']);
function fastConnection() {
  const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  return navigator.onLine && !document.hidden && c?.effectiveType === '4g' && !c.saveData && !(c.downlink < 2 || c.rtt > 250);
}
export function schedulePublicRouteWarmup(pathname, language) {
  if (!publicPaths.has(pathname) || !fastConnection()) return;
  const hints = (name) => {
    try { return JSON.parse(document.querySelector(`meta[name="${name}"]`)?.content || '{}'); }
    catch { return {}; }
  };
  const routes = hints('oxs-public-route-assets'), locales = hints('oxs-public-locale-assets');
  const prepare = target => {
    if (!fastConnection() || location.pathname !== pathname || target === pathname || !publicPaths.has(target)) return;
    const route = routes[target], scope = target === '/' ? 'home' : 'auth';
    if (!route) return;
    const alreadyReady=new Set([...(routes[pathname]?.js||[]),...(routes[pathname]?.css||[]),...performance.getEntriesByType('resource').map(entry=>new URL(entry.name).pathname),...[...document.querySelectorAll('link[href]')].map(link=>link.getAttribute('href'))]);
    const resources = [...new Set([...(route.js || []), ...(language ? [locales[scope]?.en, locales[scope]?.[language]] : [])])].filter(Boolean);
    for (const [href, style] of [...resources.map(href => [href, false]), ...(route.css || []).map(href => [href, true])]) {
      if (!/^\/assets\/[\w.-]+\.(?:js|css)$/.test(href) || alreadyReady.has(href)) continue;
      const link = document.createElement('link');
      link.rel = style ? 'preload' : 'modulepreload';
      if (style) link.as = 'style';
      link.crossOrigin = 'anonymous';
      link.fetchPriority = 'low';
      link.href = href;
      link.onerror = () => link.remove();
      document.head.append(link);
    }
  };
  const intent = event => {
    const link = event.target?.closest?.('a[href]');
    if (!link || link.origin !== location.origin || link.download || link.closest('[inert],[aria-hidden="true"]')) return;
    if (publicPaths.has(link.pathname)) prepare(link.pathname);
  };
  const events = ['pointerover', 'focusin', 'pointerdown'];
  events.forEach(event => document.addEventListener(event, intent, { passive: true }));
  let idle;
  const timer = setTimeout(() => {
    const next = pathname === '/' ? '/login' : pathname === '/login' ? '/join' : '/login';
    if (window.requestIdleCallback) idle = window.requestIdleCallback(() => prepare(next), {timeout:650});
    else prepare(next);
  }, 400);
  return () => {
    clearTimeout(timer);
    if (idle != null) window.cancelIdleCallback?.(idle);
    events.forEach(event => document.removeEventListener(event, intent));
  };
}
