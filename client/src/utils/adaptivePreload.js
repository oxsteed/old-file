import { routeNameForPath, preloadPageFile } from './routePrefetch';

// Prefer a visible task on this page, then primary navigation. Never follow
// a link or mount a component to guess what the visitor might open next.
function nextPage(pathname) {
  const current = routeNameForPath(pathname);
  for (const area of ['main', 'nav', 'header']) {
    for (const link of document.querySelectorAll(`${area} a[href]`)) {
      if (link.origin !== location.origin || link.hasAttribute('download')
        || link.closest('[hidden], [aria-hidden="true"], [inert]')) continue;
      const name = routeNameForPath(link.pathname);
      if (!name || name === current || link.getAttribute('aria-disabled') === 'true') continue;
      const rect = link.getBoundingClientRect();
      if (rect.width && rect.height && rect.bottom > 0 && rect.top < innerHeight
        && rect.right > 0 && rect.left < innerWidth && getComputedStyle(link).visibility === 'visible') {
        return name;
      }
    }
  }
  return null;
}

function isFastConnection() {
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  return navigator.onLine && connection?.effectiveType === '4g' && !connection.saveData
    && !(connection.downlink < 2 || connection.rtt > 250);
}

export function scheduleNextPage(pathname) {
  if (!isFastConnection() || document.hidden) return;
  let idle;
  const prepare = () => {
    if (location.pathname !== pathname || document.hidden || !isFastConnection()) return;
    const name = nextPage(pathname);
    if (name) preloadPageFile(name);
  };
  const cancel = () => {
    clearTimeout(timer);
    if (idle != null) window.cancelIdleCallback?.(idle);
  };
  const timer = setTimeout(() => {
    if (window.requestIdleCallback) idle = window.requestIdleCallback(prepare);
    else prepare();
  }, 1800);
  document.addEventListener('visibilitychange', cancel, { once: true });
  return () => {
    cancel();
    document.removeEventListener('visibilitychange', cancel);
  };
}
