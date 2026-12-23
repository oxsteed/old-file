'use strict';

// Item 28 (Emile, 2026-12-13): country allowlist gate. Mounted early in
// server/index.js, before webhooks, rate limiters, auth, and every route.
// Admins, auth, admin pages, static assets, and socket handshakes are
// all blocked from a closed country. Two exemptions (Emile, 2026-12-13
// 19:02, option 1): the yes/no health surface (GET/HEAD /health and
// /api/health and the exact status probe paths, status only) and signed
// provider webhook routes, whose
// handlers verify the provider signature before trusting the payload,
// so a closed-country provider can still deliver while unsigned or
// bad-signature traffic is rejected by the handler itself. /ready,
// /api/version, and deep health are NOT exempt.
//
// Fail-open inputs (see countryAccessService, D-2107): absent or invalid
// CF-IPCountry header, or an unreadable allowlist with no cached copy.
// Explicit unknown (XX) and Tor (T1) signals are blocked in production.
// There is deliberately no env bypass.
//
// Blocked page requests get a self-contained 403 HTML page (inline CSS, no
// assets to fetch, since assets are blocked too). Blocked API requests get
// 403 JSON with the stable code country_unavailable.

const defaultService = require('../services/countryAccessService');
const { verifyOriginSecret } = require('./originLock');
const logger = require('../utils/logger');

const HEALTH_PATHS = { '/health': true, '/api/health': true };
// Status probe signals are part of the same yes/no health surface: exact
// paths, GET/HEAD only, status-only payloads for the independent status
// Worker. No prefix exemption, so nothing can ride in under /api/health.
for (const id of ['payments', 'credit', 'verify', 'search-maps', 'database', 'disk']) {
  HEALTH_PATHS[`/api/health/probes/${id}`] = true;
}

// Signed provider webhook routes exempt from the country block (Emile,
// 2026-12-13 19:02, option 1). Every route listed here was verified
// firsthand to check a provider signature (or timing-safe shared token)
// before acting on the payload, and to fail closed when its secret is
// unconfigured. POST only; exact paths, no prefix exemptions, so a
// user route can never ride in under a webhook prefix. The gate does
// not verify signatures itself: it lets the request reach the handler,
// which rejects unsigned or bad-signature deliveries.
// NOT exempt: POST /api/activity/age-verification/callback/:provider.
// No real age provider is registered and signature verification rests
// on a future adapter contract, so it stays blocked until a provider
// with verified signature checks is registered and re-audited.
const SIGNED_WEBHOOK_PATHS = new Set([
  '/api/webhooks/stripe',
  '/api/webhooks/stripe/connect',
  '/api/webhooks/didit',
  '/api/webhooks/resend',
  '/api/careers/webhooks/checkr',
  '/api/careers/webhooks/eor',
  '/api/careers/webhooks/stripe',
  '/api/verification/webhooks/checkr',
  '/api/verification/webhooks/identity',
  '/api/didit/webhook',
  '/api/delivery/webhooks/phone-relay',
]);

// Parameterized signed webhook routes, one path segment per parameter.
const SIGNED_WEBHOOK_PATTERNS = [
  /^\/api\/support\/webhooks\/(?:email|sms|phone|social)$/,
  /^\/api\/restaurant-marketplaces\/[^/]+\/webhook$/,
  /^\/api\/delivery\/webhooks\/telematics\/[^/]+$/,
  /^\/api\/partners\/[^/]+\/postback$/,
];

function isSignedWebhookRequest(req) {
  if (req.method !== 'POST') return false;
  const path = String(req.path || '').replace(/\/+$/, '') || '/';
  if (SIGNED_WEBHOOK_PATHS.has(path)) return true;
  return SIGNED_WEBHOOK_PATTERNS.some((pattern) => pattern.test(path));
}

// Server-rendered copy for the blocked page. This cannot come from the
// client locale catalogs: the page must render with zero asset requests
// from a blocked country. Keep all five locales in step; no em dashes.
const COPY = {
  en: {
    title: 'Not available in your country',
    heading: 'OxSteed is not available in your country yet',
    body: 'We have not opened OxSteed where you are. If you believe this is a mistake, please try again from a supported location.',
    detected: 'Detected country',
  },
  es: {
    title: 'No disponible en tu país',
    heading: 'OxSteed aún no está disponible en tu país',
    body: 'Todavía no hemos abierto OxSteed donde estás. Si crees que es un error, inténtalo de nuevo desde una ubicación compatible.',
    detected: 'País detectado',
  },
  fr: {
    title: 'Non disponible dans votre pays',
    heading: "OxSteed n'est pas encore disponible dans votre pays",
    body: "Nous n'avons pas encore ouvert OxSteed là où vous êtes. Si vous pensez qu'il s'agit d'une erreur, réessayez depuis un lieu pris en charge.",
    detected: 'Pays détecté',
  },
  ht: {
    title: 'Pa disponib nan peyi ou',
    heading: 'OxSteed poko disponib nan peyi ou',
    body: 'Nou poko louvri OxSteed kote ou ye a. Si ou panse se yon erè, eseye ankò depi yon kote nou sipòte.',
    detected: 'Peyi nou detekte',
  },
  ar: {
    title: 'غير متاح في بلدك',
    heading: 'OxSteed غير متاح في بلدك بعد',
    body: 'لم نفتح OxSteed في مكانك بعد. إذا كنت تعتقد أن هذا خطأ، فحاول مرة أخرى من موقع مدعوم.',
    detected: 'البلد المكتشف',
  },
};
const SUPPORTED_LOCALES = Object.keys(COPY);

// Best Accept-Language match among the five supported locales, honoring
// q-values; default English.
function pickLocale(acceptLanguage) {
  if (!acceptLanguage) return 'en';
  const candidates = String(acceptLanguage)
    .split(',')
    .map((part) => {
      const [tag, ...params] = part.trim().split(';');
      let quality = 1;
      for (const param of params) {
        const match = param.trim().match(/^q=([0-9.]+)$/);
        if (match) quality = Number.parseFloat(match[1]) || 0;
      }
      return { tag: tag.trim().toLowerCase(), quality };
    })
    .filter((candidate) => candidate.tag && candidate.quality > 0)
    .sort((a, b) => b.quality - a.quality);
  for (const candidate of candidates) {
    const primary = candidate.tag.split('-')[0];
    if (SUPPORTED_LOCALES.includes(primary)) return primary;
  }
  return 'en';
}

function blockedHtml(locale, countryCode) {
  const copy = COPY[locale] || COPY.en;
  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  return `<!DOCTYPE html>
<html lang="${locale}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${copy.title} | OxSteed</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    padding: 24px; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    background: #fafafa; color: #18181b;
  }
  main { max-width: 520px; width: 100%; text-align: center; }
  .brand { font-size: 15px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #ea580c; }
  h1 { font-size: clamp(24px, 6vw, 34px); line-height: 1.2; margin: 16px 0 12px; }
  p { font-size: 16px; line-height: 1.6; color: #52525b; margin: 0 0 20px; }
  .detected { font-size: 13px; color: #71717a; }
  .detected strong { color: #18181b; }
  @media (prefers-color-scheme: dark) {
    body { background: #09090b; color: #fafafa; }
    p { color: #a1a1aa; }
    .detected { color: #a1a1aa; }
    .detected strong { color: #fafafa; }
  }
</style>
</head>
<body>
<main>
  <div class="brand">OxSteed</div>
  <h1>${copy.heading}</h1>
  <p>${copy.body}</p>
  <div class="detected">${copy.detected}: <strong>${countryCode}</strong></div>
</main>
</body>
</html>`;
}

function isHealthRequest(req) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const path = String(req.path || '').replace(/\/+$/, '') || '/';
  return HEALTH_PATHS[path] === true;
}

function wantsJson(req) {
  const path = String(req.path || '');
  if (path === '/api' || path.startsWith('/api/')) return true;
  const accept = String((req.headers && req.headers.accept) || '');
  return accept.includes('application/json') && !accept.includes('text/html');
}

function createCountryAccessGate(service = defaultService) {
  return async function countryAccessGate(req, res, next) {
    try {
      if (isHealthRequest(req) || isSignedWebhookRequest(req)) return next();
      const signal = service.countrySignalFromHeaders(req);
      if (await service.isCountrySignalOpen(signal)) return next();
      const countryCode = signal.code;

      res.set('Cache-Control', 'no-store');
      res.set('Vary', 'Accept-Language');
      if (wantsJson(req)) {
        return res.status(403).json({
          error: 'OxSteed is not available in your country yet.',
          code: 'country_unavailable',
          country: countryCode,
        });
      }
      const locale = pickLocale(req.headers && req.headers['accept-language']);
      return res.status(403).type('html').send(blockedHtml(locale, countryCode));
    } catch (err) {
      // The service already fails open on allowlist read errors; this is a
      // belt-and-suspenders guard so a gate bug never takes the site down.
      logger.error('countryAccessGate: unexpected error, failing open', { error: err.message });
      return next();
    }
  };
}

// Socket.IO handshakes bypass Express middleware (Engine.IO intercepts
// /socket.io/ before the app), so every namespace gets the same check.
// D-2107: when ORIGIN_SHARED_SECRET is configured, the handshake must
// also carry the origin secret, mirroring the HTTP originLock. Without
// it a direct-to-origin socket client could forge CF-IPCountry: US (or
// send none) past the gate. Secret unset means behavior is unchanged;
// production boot already refuses to start without it unless the
// operator explicitly opted out (assertOriginLockBoot).
function createSocketCountryGate(service = defaultService, originOptions = {}) {
  return async function socketCountryGate(socket, next) {
    try {
      const headers = (socket.handshake && socket.handshake.headers) || {};
      if (!verifyOriginSecret(headers, originOptions)) {
        const err = new Error('Forbidden');
        err.data = { code: 'origin_locked' };
        return next(err);
      }
      const signal = service.countrySignalFromHeaders({ headers });
      if (await service.isCountrySignalOpen(signal)) return next();
      const err = new Error('OxSteed is not available in your country yet.');
      err.data = { code: 'country_unavailable', country: signal.code };
      return next(err);
    } catch (err) {
      logger.error('countryAccessGate: socket check failed, failing open', { error: err.message });
      return next();
    }
  };
}

module.exports = {
  createCountryAccessGate,
  createSocketCountryGate,
  countryAccessGate: createCountryAccessGate(),
  socketCountryGate: createSocketCountryGate(),
  pickLocale,
  blockedHtml,
  isHealthRequest,
  isSignedWebhookRequest,
};
