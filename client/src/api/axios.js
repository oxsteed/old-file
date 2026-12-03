import axios from 'axios';
import { getCsrfToken } from './csrfToken';
import { existingPromotionVisitorId, isPromotionConversionRequest } from '../utils/promotionVisitor';
import { currentAuthEpoch, advanceAuthEpoch, assertCurrentAuthEpoch, startsAuthSessionTransition } from './authSessionEpoch';
import { withCrossTabRefreshLock } from './authRefreshCoordinator';
import { readSessionStorage } from '../utils/sessionStorage';
import { readLocalStorage } from '../utils/localStorage';
import { PREVIEW_STORAGE_KEY } from '../utils/featureAccess';

const API_BASE = import.meta.env.VITE_API_URL || '/api';

const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
  // Review P1-114: tells the server this is the cookie-based web client, so
  // session responses omit raw tokens.
  headers: { 'X-OxSteed-Client': 'web' },
});

function getPreferredLanguage() {
  const stored = readLocalStorage('oxs:language');
  if (stored) return stored.trim().toLowerCase().split(/[-_]/)[0] || 'en';

  const browserLanguage = typeof navigator !== 'undefined' ? navigator.language : 'en';
  return browserLanguage.trim().toLowerCase().split(/[-_]/)[0] || 'en';
}

// Review P2-6-F12: stable device fingerprint for abuse detection (referral
// farming). A random id persisted in localStorage; the server treats it as
// an opaque, non-PII signal and only uses it to spot many signups from one
// device. Fail silent: registration must never break on storage errors.
function getDeviceFingerprint() {
  try {
    if (typeof localStorage === 'undefined') return null;
    let id = localStorage.getItem('ox_device_id');
    if (!id) {
      id = (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem('ox_device_id', id);
    }
    return id;
  } catch {
    return null;
  }
}

// Attach token to every request.
// The access token lives in the httpOnly oxsteed_access cookie (sent
// automatically via withCredentials). JS never reads it from localStorage
// (XSS vector). Impersonation sessions store a short-lived token in
// sessionStorage so the admin's normal session is never disturbed.
api.interceptors.request.use((config) => {
  if (config._retry) assertCurrentAuthEpoch(config._authEpoch);
  // Fence earlier work before a credential-changing response can set cookies.
  const sessionTransition = startsAuthSessionTransition(config.url, config.method);
  if (sessionTransition) config._authEpoch = advanceAuthEpoch();
  else config._authEpoch ??= currentAuthEpoch();
  if (sessionTransition && !config._authCookieCoordinated) {
    const adapter = axios.getAdapter(config.adapter || api.defaults.adapter);
    config._authCookieCoordinated = true;
    // Hold the same lock as refresh until the browser has processed response
    // cookies. Fencing response data alone cannot undo an old Set-Cookie.
    config.adapter = request => withCrossTabRefreshLock(() => {
      const csrf = getCsrfToken();
      if (csrf) request.headers['X-CSRF-Token'] = csrf;
      else delete request.headers['X-CSRF-Token'];
      return adapter(request);
    });
  }
  const token = readSessionStorage('oxs:impersonation_token');

  // Only add Authorization header for impersonation; the normal session
  // authenticates via the httpOnly cookie.
  if (token) {
    config.headers = config.headers || {};
    config.headers.Authorization = `Bearer ${token}`;
  }
  // Audit L11: no console logging of request URLs here. URLs can carry
  // tokens/ids in query strings, and console output is visible to anyone
  // with the devtools open (plus some extensions scrape it).

  config.headers = config.headers || {};
  // Access control center: an admin's "Preview as" audience. The server
  // honors this header for admins only.
  const previewAs = readSessionStorage(PREVIEW_STORAGE_KEY);
  if (previewAs) config.headers['X-OxSteed-Preview-As'] = previewAs;
  const preferredLanguage = getPreferredLanguage();
  config.headers['Accept-Language'] = preferredLanguage;
  config.headers['X-OxSteed-Language'] = preferredLanguage;

  // Review P2-6-F12: device fingerprint for abuse detection.
  const deviceFingerprint = getDeviceFingerprint();
  if (deviceFingerprint) config.headers['X-Device-Fingerprint'] = deviceFingerprint;

  // Growth Center attribution: a checkout POST carries the tracked-visit
  // device id, if one exists, so the server can credit that visit.
  if (isPromotionConversionRequest(config)) {
    const promoVisitor = existingPromotionVisitorId();
    if (promoVisitor) config.headers['X-Promo-Visitor'] = promoVisitor;
  }

  // Pentest fix: CSRF tokens for cookie sessions. The server issues the
  // token in the X-CSRF-Token response header and validates it on
  // state-changing requests. Attach it whenever one has been captured;
  // requests sent before any authenticated response simply omit it, and
  // the server skips validation only when no valid session exists.
  const method = (config.method || 'get').toLowerCase();
  if (method === 'post' || method === 'put' || method === 'patch' || method === 'delete') {
    const csrfToken = getCsrfToken();
    if (csrfToken) config.headers['X-CSRF-Token'] = csrfToken;
  }

  return config;
});

// NOTE: Token refresh on 401 is handled by the response interceptor in
// api/auth.js (which imports this same `api` instance and adds its own
// interceptor that uses the HttpOnly refresh cookie, with one-time migration
// of legacy browser credentials only when the server reports no cookie).
// Do NOT add a response interceptor here - it would fire first and break
// the refresh flow by sending an empty body to /auth/refresh.

export default api;
