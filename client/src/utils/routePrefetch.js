import * as Sentry from '@sentry/react';
import { isChunkLoadError } from './lazyWithRetry';

const routePromises = new Map();

function createLoader(name, importer) {
  return () => {
    if (!routePromises.has(name)) {
      const promise = importer().catch((error) => {
        routePromises.delete(name);
        throw error;
      });
      routePromises.set(name, promise);
    }
    return routePromises.get(name);
  };
}

export const routeLoaders = Object.freeze({
  dashboard: createLoader('dashboard', () => import('../pages/SmartDashboard')),
  businessWorkspace: createLoader('businessWorkspace', () => import('../pages/BusinessHubPage')),
  messages: createLoader('messages', () => import('../pages/MessagesPage')),
  helperMessages: createLoader('helperMessages', () => import('../pages/HelperInboxPage')),
  logistics: createLoader('logistics', () => import('../pages/logistics/LogisticsHomePage')),
  restaurants: createLoader('restaurants', () => import('../pages/food/FoodHomePage')),
  direct: createLoader('direct', () => import('../pages/DirectCatalogLanding')),
  qrGenerator: createLoader('qrGenerator', () => import('../pages/QRCodeGeneratorPage')),
  careers: createLoader('careers', () => import('../pages/CareersPage')),
  jobs: createLoader('jobs', () => import('../pages/JobListPage')),
  clientManagement: createLoader('clientManagement', () => import('../pages/ClientManagementPage')),
});

const routeByPath = [
  [/^\/dashboard\/?$/, 'dashboard'],
  [/^\/(?:business-hub\/?|business\/[^/]+\/workspace(?:\/[^/]+)?\/?)$/, 'businessWorkspace'],
  [/^\/messages\/?$/, 'messages'],
  [/^\/helper\/messages\/?$/, 'helperMessages'],
  [/^\/logistics(?:\/|$)/, 'logistics'],
  [/^\/(?:restaurants|food)\/?$/, 'restaurants'],
  [/^\/direct\/?$/, 'direct'],
  [/^\/qr-generator(?:\/|$)/, 'qrGenerator'],
  [/^\/careers(?:\/|$)/, 'careers'],
  [/^\/jobs(?:\/|$)/, 'jobs'],
  [/^\/helper\/clients(?:\/|$)/, 'clientManagement'],
];

function connectionAllowsPrefetch() {
  if (typeof navigator === 'undefined' || !navigator.onLine) return false;
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (!connection) return true;
  if (connection.saveData) return false;
  return !/^(slow-2g|2g|3g)$/.test(connection.effectiveType || '');
}

export function routeNameForPath(pathname) {
  const match = routeByPath.find(([pattern]) => pattern.test(pathname));
  return match ? match[1] : null;
}

export function prefetchRoute(name) {
  if (!connectionAllowsPrefetch()) return null;
  const loader = routeLoaders[name];
  if (!loader) return null;

  const promise = loader();
  promise.catch((error) => {
    // Stale chunks after a deploy are expected here; the real navigation
    // recovers through lazyWithRetry (guarded reload). Reporting them would
    // just be Sentry noise (OXSTEED-FRONTEND-1B).
    if (isChunkLoadError(error)) return;
    Sentry.withScope((scope) => {
      scope.setLevel('warning');
      scope.setTag('failure_type', 'route_prefetch');
      scope.setTag('route', name);
      scope.setExtra('message', error?.message || String(error));
      Sentry.captureMessage('Route prefetch failed');
    });
  });
  return promise;
}

// Let the browser share the module with a later dynamic import. In
// particular, a failed hint must not fire Vite's page-reload handler.
export function preloadPageFile(name) {
  if (typeof document === 'undefined' || !connectionAllowsPrefetch()) return false;
  const href = document.querySelector(`meta[name="oxs-route-${name}"]`)?.content;
  if (!href) return false;
  if (!document.querySelector(`link[rel="modulepreload"][href="${href}"]`)) {
    const link = document.createElement('link');
    link.rel = 'modulepreload';
    link.crossOrigin = 'anonymous';
    link.fetchPriority = 'low';
    link.href = href;
    link.onerror = () => link.remove();
    document.head.append(link);
  }
  return true;
}

export function prefetchPath(pathname) {
  const path = typeof pathname === 'string' ? pathname.split(/[?#]/, 1)[0] : '';
  const name = routeNameForPath(path);
  if (!name || preloadPageFile(name)) return null;
  return prefetchRoute(name);
}
