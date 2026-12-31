import './instrument.jsx';
import React from 'react';
import ReactDOM from 'react-dom/client';
import * as Sentry from '@sentry/react';
import i18next from 'i18next';
import App from './App';
import './styles/fonts.css';
import './index.css';
import { initMobileBridge } from './utils/mobileBridge';
import { i18nReady } from './i18n';
import { installGlobalChunkReload } from './utils/lazyWithRetry';
import { applyServerLaunchVisibility } from './utils/launchScope';
import { readPreviewAs, writePreviewAs } from './utils/featureAccess';
import {
  clearBootstrapRecoveryMarker,
  recoverFromBootstrapFailure,
  registerServiceWorker,
} from './utils/serviceWorkerRegistration';
import { initPwaInstall } from './utils/pwaInstall';

/**
 * warmServiceWorkerAssets — on idle, hand the service worker this page's
 * asset URLs so it caches them proactively. Money-route navigations
 * (checkout, wallet, post-job) then skip the network for their chunks.
 * Best-effort; never blocks boot.
 */
function warmServiceWorkerAssets() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  const permitsOptionalWarm = () => {
    const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    return navigator.onLine && !document.hidden && !connection?.saveData
      && !/^(slow-2g|2g|3g)$/.test(connection?.effectiveType || '');
  };
  if (!permitsOptionalWarm()) return;
  const warm = () => {
    if (!permitsOptionalWarm()) return;
    try {
      const urls = new Set();
      document.querySelectorAll('script[src]').forEach((s) => urls.add(s.src));
      document.querySelectorAll('link[rel="stylesheet"][href]').forEach((l) => urls.add(l.href));
      document.querySelectorAll('link[rel="preload"][href],link[rel="prefetch"][href],link[rel="modulepreload"][href]').forEach((l) => urls.add(l.href));
      if (!urls.size) return;
      navigator.serviceWorker.ready.then((reg) => {
        const sw = reg.active;
        if (sw) sw.postMessage({ type: 'precache', urls: [...urls] });
      }).catch(() => { /* worker not ready; skip */ });
    } catch { /* warming is a progressive enhancement */ }
  };
  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(warm, { timeout: 8000 });
  } else {
    window.setTimeout(warm, 4000);
  }
}

function sentryRootFallback({ error, resetError }) {
  window.__oxFinishPreview?.();
  return (
    <div className="min-h-screen bg-surf-gray-950 text-fg-gray-strong flex flex-col items-center justify-center px-6 py-16">
      <p className="text-lg font-semibold text-fg-white mb-2">{i18next.t('errorBoundary.title')}</p>
      <p className="text-sm text-fg-gray-muted text-center max-w-md mb-6">
        {error instanceof Error ? error.message : i18next.t('errorBoundary.message')}
      </p>
      <div className="flex flex-wrap gap-3 justify-center">
        <button
          type="button"
          onClick={resetError}
          className="px-4 py-2 rounded-lg bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-medium"
        >
          {i18next.t('errorBoundary.tryAgain')}
        </button>
        <button
          type="button"
          onClick={() => {
            window.location.href = '/';
          }}
          className="px-4 py-2 rounded-lg bg-surf-gray-800 hover:bg-surf-gray-700 text-fg-gray-strong text-sm font-medium border border-line-gray-700"
        >
          {i18next.t('errorBoundary.goHome')}
        </button>
      </div>
    </div>
  );
}

function renderBootstrapFailure() {
  window.__oxFinishPreview?.();
  document.getElementById('oxsteed-splash')?.remove();
  document.getElementById('root').innerHTML = `
    <main style="min-height:100vh;display:grid;place-items:center;padding:2rem;background:#030712;color:#e5e7eb;font-family:system-ui,sans-serif;text-align:center">
      <section style="max-width:30rem">
        <h1 style="font-size:1.25rem;margin:0 0 .75rem">OxSteed is refreshing</h1>
        <p style="color:#9ca3af;margin:0 0 1.25rem">A new version is being loaded. Please try again.</p>
        <button type="button" onclick="window.location.reload()" style="border:0;border-radius:.5rem;background:#f97316;color:white;padding:.65rem 1rem;font-weight:600;cursor:pointer">Try again</button>
      </section>
    </main>`;
}

registerServiceWorker();
initPwaInstall();
installGlobalChunkReload();
warmServiceWorkerAssets();

// Review P3-7-F09: the server is the single source of truth for launch
// state (e.g. OXSTEED_MEDIA_LAUNCHED). Fetch it before first render so the
// client does not render product UI whose APIs the server 404s. Never blocks
// boot: a 3s timeout or any failure fails open to the build-time defaults,
// and the server-side launch gates stay fail-closed regardless.
async function fetchServerLaunchVisibility() {
  try {
    // Access control center: an admin's "Preview as" audience also applies
    // to launch visibility (the server ignores it for everyone else).
    const fromUrl = new URLSearchParams(window.location.search).get('previewAs');
    if (fromUrl) writePreviewAs(fromUrl === 'off' ? null : fromUrl);
    const previewAs = readPreviewAs();
    const res = await fetch('/api/launch-visibility', {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: previewAs ? { 'X-OxSteed-Preview-As': previewAs } : undefined,
    });
    if (!res.ok) return;
    applyServerLaunchVisibility(await res.json());
  } catch {
    // Fail open to build-time defaults; server gates stay fail-closed.
  }
}
const launchVisibilityReady = Promise.race([
  fetchServerLaunchVisibility(),
  new Promise((resolve) => setTimeout(resolve, 3000)),
]);

Promise.all([i18nReady, launchVisibilityReady]).then(() => {
  clearBootstrapRecoveryMarker();
  document.getElementById('oxsteed-splash')?.remove();
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <Sentry.ErrorBoundary fallback={sentryRootFallback}>
        <App />
      </Sentry.ErrorBoundary>
    </React.StrictMode>
  );
}).catch(async () => {
  if (await recoverFromBootstrapFailure()) {
    window.location.reload();
    return;
  }
  renderBootstrapFailure();
});

initMobileBridge();
