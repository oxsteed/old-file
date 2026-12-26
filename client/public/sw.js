/* OxSteed Service Worker */

// The registration query carries the release SHA, so each deployment gets
// isolated caches without a manually maintained version constant.
const CACHE_VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const STATIC_CACHE  = `oxsteed-static-${CACHE_VERSION}`;
const ASSET_CACHE = 'oxsteed-assets-v2';
const ASSET_META_CACHE = 'oxsteed-asset-meta-v2';
const MAX_ASSET_ENTRIES = 160;
const MAX_ASSET_BYTES = 80 * 1024 * 1024;
const MAX_ASSET_AGE = 30 * 24 * 60 * 60 * 1000;
let assetWrites = Promise.resolve();

// Shell assets to pre-cache on install
const PRECACHE_URLS = [
  '/offline.html',
  '/trouble.html',
  // D-2393: the offline/trouble pages carry the real logo; precache it so
  // the mark renders with no network.
  '/icons/icon-192.png',
];

// ── Install: pre-cache shell ───────────────────────────────────────────────────
// Each page is cached on its own and failures are contained: a failed
// /offline.html precache used to reject the whole install (cache.addAll is
// atomic), leaving no offline fallback at all. Install now succeeds with a
// degraded cache and logs which pages missed.
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then(cache => Promise.allSettled(PRECACHE_URLS.map(url => cache.add(url))))
      .then(results => {
        results.forEach((result, index) => {
          if (result.status === 'rejected') {
            console.warn(`[SW] precache failed for ${PRECACHE_URLS[index]}; install continues with a degraded cache.`);
          }
        });
      })
      .catch(() => { /* Cache storage unavailable; install still succeeds. */ })
  );
});

// ── Activate: clean up old caches ─────────────────────────────────────────────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(k => k.startsWith('oxsteed-') && k !== STATIC_CACHE && k !== ASSET_CACHE && k !== ASSET_META_CACHE)
          .map(k => caches.delete(k))
      )
    ).then(() => pruneAssetCache()).then(() => self.clients.claim())
    // Navigation preload reclaims the service-worker startup tax on
    // navigations: the browser fetches the document in parallel while
    // the worker boots, instead of waiting for it.
    .then(() => {
      if (self.registration.navigationPreload) {
        return self.registration.navigationPreload.enable();
      }
    })
    .catch(() => { /* preload is a progressive enhancement */ })
  );
});

// ── Precache channel ─────────────────────────────────────────────────────────
// The page posts its current asset URLs on idle so the worker caches them
// proactively: { type: 'precache', urls: [...] }. Only same-origin GET
// asset URLs are accepted; money-route API responses are never cached.
self.addEventListener('message', event => {
  const msg = event.data;
  if (msg?.type === 'SKIP_WAITING') {
    event.waitUntil(self.skipWaiting());
    return;
  }
  if (!msg || msg.type !== 'precache' || !Array.isArray(msg.urls)) return;
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(ASSET_CACHE);
      for (const raw of msg.urls.slice(0, 40)) {
        try {
          const url = new URL(raw, self.location.origin);
          if (url.origin !== self.location.origin) continue;
          if (!isPublicAsset(url)) continue;
          const req = new Request(url.href, { mode: 'same-origin', credentials: 'omit' });
          const hit = await cache.match(req);
          if (!hit) {
            const res = await fetch(req);
            if (canCache(req, res)) await storeAsset(req, res);
          }
        } catch { /* one bad URL must not break the batch */ }
      }
    } catch { /* cache failures are non-fatal */ }
  })());
});

// ── Fetch strategy ────────────────────────────────────────────────────────────
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  if (url.origin !== self.location.origin) return;
  if (request.method === 'POST' && url.pathname === '/post-job/share-target') {
    event.respondWith(receiveSharedJob(request));
    return;
  }
  // Never intercept other writes or cross-origin requests.
  if (request.method !== 'GET') return;
  if (url.pathname === '/sw.js') return;

  // API responses contain account-specific and financial data. Never persist
  // them or replay a previous account's response after a session change.
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(networkOnly(request));
    return;
  }

  if (isPublicAsset(url)) {
    // Vite fingerprints identify immutable bytes. Unversioned public icons
    // revalidate in the background so an installed logo can still change.
    event.respondWith(/-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/i.test(url.pathname)
      ? cacheFirst(request)
      : revalidateAsset(event, request));
    return;
  }

  // Do not turn socket handshakes, uploads, or non-document requests into HTML.
  if (request.mode === 'navigate') {
    event.respondWith(navigationHandler(event, request));
  }
});

// ── Strategy helpers ──────────────────────────────────────────────────────────

async function networkOnly(request) {
  try {
    return await fetch(request);
  } catch {
    return new Response(JSON.stringify({ error: 'You are offline.' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
}

function isPublicAsset(url) {
  return url.origin === self.location.origin &&
    /^(\/assets\/|\/icons\/)/.test(url.pathname) &&
    /\.(js|css|woff2?|ttf|otf|png|jpg|jpeg|svg|ico|webp)$/i.test(url.pathname);
}

function canCache(request, response) {
  return response.ok && !['opaque', 'opaqueredirect'].includes(response.type) &&
    (!response.url || isPublicAsset(new URL(response.url))) &&
    !request.headers.has('Authorization') &&
    !/no-store|private/i.test(response.headers.get('Cache-Control') || '');
}

async function fetchAsset(request) {
  const response = await fetch(request);
  if (canCache(request, response)) {
    try { await storeAsset(request, response); }
    catch { /* Quota failures must not discard a valid response. */ }
  }
  return response;
}

async function cachedAsset(request) {
  let cached;
  try { cached = await (await caches.open(ASSET_CACHE)).match(request); }
  catch { return undefined; }
  if (cached) {
    try {
      const meta=await caches.open(ASSET_META_CACHE),previous=await meta.match(request);
      const record=previous?await previous.json():{bytes:(await cached.clone().arrayBuffer()).byteLength};
      await meta.put(request,new Response(JSON.stringify({...record,lastUsed:Date.now()})));
    } catch { /* Metadata failure must never hide a usable offline body. */ }
  }
  return cached;
}

// Serialize writes/pruning across concurrent module loads. Only public asset
// metadata is retained; API responses never enter either cache.
function storeAsset(request, response) {
  const work = assetWrites.catch(()=>{}).then(async()=>{
    const bytes = (await response.clone().arrayBuffer()).byteLength;
    if (bytes > 8 * 1024 * 1024) return;
    const cache=await caches.open(ASSET_CACHE), meta=await caches.open(ASSET_META_CACHE);
    try { await cache.put(request,response.clone()); }
    catch { await pruneAssetCache(120,60*1024*1024); await cache.put(request,response.clone()); }
    await meta.put(request,new Response(JSON.stringify({bytes,lastUsed:Date.now()})));
    await pruneAssetCache();
  });
  assetWrites = work;
  return work;
}
async function pruneAssetCache(maxEntries=MAX_ASSET_ENTRIES,maxBytes=MAX_ASSET_BYTES) {
  try {
    const cache=await caches.open(ASSET_CACHE), meta=await caches.open(ASSET_META_CACHE);
    const records=await Promise.all((await cache.keys()).map(async request=>{
      const saved=await meta.match(request);
      const record=saved?await saved.json():{lastUsed:0,bytes:0};
      return {request,...record};
    }));
    records.sort((a,b)=>b.lastUsed-a.lastUsed);
    let count=0,bytes=0;
    for(const record of records){
      if(record.lastUsed<Date.now()-MAX_ASSET_AGE || count>=maxEntries || bytes+record.bytes>maxBytes){await cache.delete(record.request);await meta.delete(record.request);}
      else {count++;bytes+=record.bytes;}
    }
    // Remove metadata whose body was evicted by the browser.
    const live=new Set((await cache.keys()).map(request=>request.url));
    for(const request of await meta.keys())if(!live.has(request.url))await meta.delete(request);
  } catch { /* Eviction is best-effort when storage is unavailable. */ }
}

async function cacheFirst(request) {
  const cached = await cachedAsset(request);
  return cached || fetchAsset(request);
}

async function revalidateAsset(event, request) {
  const refresh = fetchAsset(request);
  // Attach a rejection handler immediately, including while cache lookup runs.
  event.waitUntil(refresh.catch(() => {}));
  const cached = await cachedAsset(request);
  return cached || refresh;
}

async function navigationHandler(event, request, options = {}) {
  // Test hook: delay before the single 5xx retry below. Production waits
  // two seconds so a container that is still coming up can answer.
  const retryDelayMs = options.retryDelayMs ?? 2000;
  const sleep = (ms) => new Promise((resolve) => {
    if (typeof setTimeout === 'function') setTimeout(resolve, ms);
    else resolve();
  });
  try {
    // Use the preloaded response when the browser fetched the document in
    // parallel during worker startup; fall back to a live fetch.
    let preloaded;
    try { preloaded = await event.preloadResponse; }
    catch { /* preload unavailable; fall through to fetch */ }
    const response = preloaded || await fetch(request);
    if (response.status >= 500) {
      // MITIGATION (Nov 16, PR #797 Track E): a 5xx navigation during a
      // deploy restart is usually transient, but the old code served the
      // static trouble page on the first 5xx and stranded the user there
      // (the /join first load on Nov 16 hit exactly this: the chunk reload
      // fetched a 5xx document and the user saw trouble.html). Retry the
      // document once after a short delay; only a still-failing server gets
      // the trouble page. A network error below still means offline.
      await sleep(retryDelayMs);
      try {
        const retry = await fetch(request);
        if (retry.status < 500) return retry;
      } catch { /* still down; fall through to the trouble page */ }
      // A server error is not a connectivity problem: serve the trouble
      // page, not the offline page (M15). A cached Response keeps its
      // original 200 status, so the page is re-wrapped with an honest 503.
      return await errorPage('/trouble.html',
        'OxSteed is having trouble right now. Please try again in a little while.');
    }
    return response;
  } catch {
    // Keep application HTML network-first so a deployment can publish a new
    // asset manifest without an older route shell masking it. A network
    // error means the user really is offline.
    return await errorPage('/offline.html', 'Offline. Please reconnect and try again.');
  }
}

// Serve a cached error page re-wrapped with a 503 (its stored status is
// 200), or a plain-text 503 when the page itself is not cached.
async function errorPage(path, fallbackText) {
  let page;
  try { page = await caches.match(path); } catch { /* Cache unavailable. */ }
  if (page) {
    return new Response(await page.clone().text(), {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  return new Response(fallbackText, {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

// Bounded local hand-off from the OS share sheet. Files are never uploaded
// until the user reviews and submits the normal authenticated job form.
async function receiveSharedJob(request) {
  try {
    const form = await request.formData();
    const files = form.getAll('images').filter(file => file && typeof file.arrayBuffer === 'function');
    if (!files.length || files.length > 5 || files.some(file =>
      !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type) || file.size > 10 * 1024 * 1024) ||
      files.reduce((sum, file) => sum + file.size, 0) > 20 * 1024 * 1024) {
      return Response.redirect(new URL('/post-job?share_error=invalid', self.location.origin), 303);
    }
    const normalizedFiles = await Promise.all(files.map(async file => ({
      name:file.name,type:file.type,lastModified:file.lastModified,bytes:await file.arrayBuffer(),
    })));
    const id = crypto.randomUUID();
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('oxsteed-share-target', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('drafts', { keyPath: 'id' });
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction('drafts', 'readwrite'), store = tx.objectStore('drafts');
        const scan = store.openCursor();
        scan.onsuccess = () => {
          const cursor = scan.result;
          if (cursor) { if (cursor.value.createdAt < Date.now() - 30 * 60000) cursor.delete(); cursor.continue(); }
        };
        // Cap retained drafts to five, even when a share is never opened.
        const all = store.getAll();
        all.onsuccess = () => all.result.sort((a,b) => b.createdAt-a.createdAt).slice(4).forEach(row => store.delete(row.id));
        store.put({ id, createdAt: Date.now(), files:normalizedFiles,
          title: String(form.get('title') || '').slice(0, 180),
          text: String(form.get('text') || '').slice(0, 4000) });
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
    return Response.redirect(new URL(`/post-job?share=${id}`, self.location.origin), 303);
  } catch {
    return Response.redirect(new URL('/post-job?share_error=storage', self.location.origin), 303);
  }
}

// ── Web Push (VAPID) ─────────────────────────────────────────────────────────
//
// Payload shape (sent by server/services/webPushService.js):
//   { id, type, title, body, data, action_url }
//
// We always show a notification - Chrome enforces this for push events on
// userVisibleOnly subscriptions. Failing to call showNotification() can cause
// the browser to revoke the subscription.

self.addEventListener('push', event => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: 'OxSteed', body: event.data ? event.data.text() : '' };
  }

  const title = payload.title || 'OxSteed';
  const options = {
    body:    payload.body || '',
    icon:    '/icons/icon-192.png',
    badge:   '/icons/icon-192.png',
    // One visible notification per notification id: tagging by type
    // collapsed every order update / bid / offer into a single tray row.
    // The server carries the id in payload.id (notificationService) and
    // in payload.data.delivery_id for growth offers; only a payload with
    // neither falls back to its type.
    tag:     notificationTag(payload),
    renotify: true,
    data: {
      action_url: payload.action_url || '/',
      type:       payload.type || null,
      id:         payload.id || null,
      ...(payload.data || {}),
    },
  };

  event.waitUntil(Promise.all([
    self.registration.showNotification(title, options),
    updatePushBadge(payload),
  ]));
});

function notificationTag(payload) {
  const id = payload.id ?? payload.data?.delivery_id;
  if (id !== null && id !== undefined && String(id) !== '') return String(id);
  return payload.type || 'oxsteed';
}

async function updatePushBadge(payload) {
  const count = Number(payload.unread_count ?? payload.data?.unread_count);
  if (!Number.isSafeInteger(count) || count < 0 || !self.navigator?.setAppBadge) return;
  try { await self.navigator.setAppBadge(Math.min(count, 4294967295)); }
  catch { /* Badge permission must never suppress a push notification. */ }
}

// ── Update-sensitive paths ──────────────────────────────────────────────────
// Duplicated from client/src/utils/appUpdateSafety.js (isUpdateSensitivePath),
// the source of truth. sw.js is served raw from client/public and cannot
// import client/src, so the list is mirrored here; keep the two in sync.
// A tab on one of these paths may hold an in-progress payment, booking, or
// POS flow, so a push tap must never navigate it away.
function isUpdateSensitivePath(pathname = '') {
  return /^\/(?:checkout|cart|post-job|wallet|pay|qr-payments|agreements|oxsteed-credit|restaurant-credit|credit)(?:\/|$)/.test(pathname)
    || /(?:^|\/)(?:checkout|book)(?:\/|$)/.test(pathname)
    || /^\/(?:restaurants|food)\/(?:merchant|pos|kitchen|queue|kiosk|screens)(?:\/|$)/.test(pathname)
    || /^\/invoice\/p\//.test(pathname);
}

self.addEventListener('notificationclick', event => {
  event.notification.close();
  // Decision 1: report a broadcast push open. Only the broadcast tracking
  // endpoint shape is accepted; failures never block navigation.
  const trackUrl = event.notification.data && event.notification.data.track_url;
  if (typeof trackUrl === 'string' && /^(?:https?:\/\/[^/]+)?\/api\/broadcast-tracking\/p\/[A-Za-z0-9._-]{20,512}$/.test(trackUrl)) {
    event.waitUntil(fetch(trackUrl, { method: 'POST', mode: 'no-cors', keepalive: true, credentials: 'omit' }).catch(() => {}));
  }
  // Validate action_url is same-origin or a simple path - never javascript: or data: URIs.
  const rawTarget = (event.notification.data && event.notification.data.action_url) || '/';
  let target = '/';
  try {
    const parsed = new URL(rawTarget, self.location.origin);
    if (parsed.origin === self.location.origin) {
      target = parsed.pathname + parsed.search + parsed.hash;
    }
  } catch {
    // rawTarget was already a relative path (URL constructor threw) - use it directly
    // only if it looks safe (starts with /).
    if (typeof rawTarget === 'string' && rawTarget.startsWith('/')) {
      target = rawTarget;
    }
  }

  event.waitUntil((async () => {
    const allClients = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
    const sameOrigin = [];
    for (const client of allClients) {
      try {
        const url = new URL(client.url);
        if (url.origin === self.location.origin) sameOrigin.push({ client, url });
      } catch { /* invalid url - skip */ }
    }

    // 1. A tab already on the target only needs focusing; never navigate it.
    for (const { client, url } of sameOrigin) {
      if (url.pathname + url.search + url.hash === target) {
        await client.focus();
        return;
      }
    }

    // 2. Reuse a tab that is not mid-flow. Navigating a tab on an
    // update-sensitive path (checkout, wallet top-up, POS, ...) would
    // abandon the payment or booking in progress there.
    for (const { client, url } of sameOrigin) {
      if (isUpdateSensitivePath(url.pathname)) continue;
      await client.focus();
      if ('navigate' in client) {
        try { await client.navigate(target); } catch { /* same-tab nav blocked */ }
      }
      return;
    }

    // 3. Every open tab is mid-flow (or none exists): open a new tab
    // instead of hijacking one.
    if (self.clients.openWindow) {
      await self.clients.openWindow(target);
    }
  })());
});

// Some browsers (Safari TP, Edge) fire this when the push subscription
// is invalidated server-side. We attempt a silent re-subscribe from the SW.
self.addEventListener('pushsubscriptionchange', event => {
  // P1-269: when the browser rotates the endpoint, re-register it with the
  // server even if no tab is open. The old endpoint (an unguessable
  // capability URL the server already knows) proves ownership, so no auth
  // token is needed here. Open tabs are still told so their UI re-syncs.
  event.waitUntil((async () => {
    try {
      const oldSub = event.oldSubscription || null;
      let sub = event.newSubscription || await self.registration.pushManager.getSubscription();
      if (!sub && oldSub && oldSub.options && oldSub.options.applicationServerKey) {
        sub = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: oldSub.options.applicationServerKey,
        });
      }
      if (sub && oldSub && oldSub.endpoint) {
        const json = sub.toJSON();
        await fetch('/api/notifications/webpush/rotate', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            oldEndpoint: oldSub.endpoint,
            endpoint: json.endpoint || sub.endpoint,
            expirationTime: json.expirationTime ?? null,
            keys: json.keys || {},
          }),
        });
      }
      const allClients = await self.clients.matchAll({ type: 'window' });
      allClients.forEach(c => c.postMessage({ type: 'webpush:resubscribe' }));
    } catch {
      /* swallow - an open page re-syncs on its next load */
    }
  })());
});
