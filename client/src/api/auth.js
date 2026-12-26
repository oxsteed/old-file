import api from './axios';
import { setCsrfToken, clearCsrfToken } from './csrfToken';
import { createAdminChallengeHandler } from './adminChallenge.mjs';
import { withCrossTabRefreshLock } from './authRefreshCoordinator';
import { isDefinitiveSessionFailure } from './authRefreshPolicy';
import { clearSupportChatStorage } from '../lib/supportChatStorage';
import { advanceAuthEpoch, currentAuthEpoch, isCurrentAuthEpoch, assertCurrentAuthEpoch, isCredentialRequest } from './authSessionEpoch';
import { broadcastAuthSession } from './authSessionSync';
import { readSessionStorage, removeSessionStorage } from '../utils/sessionStorage';
import { readLocalStorage, writeLocalStorage, removeLocalStorage } from '../utils/localStorage';

const ACCESS_TOKEN_KEY = 'accessToken';
const REFRESH_TOKEN_KEY = 'refreshToken';
const USER_KEY = 'user';
const SESSION_HINT_KEY = 'oxs:session-hint';

function setStoredAccessToken(_token) {
  // The access token is set as an httpOnly cookie by the server on
  // login/2FA/refresh. We intentionally do NOT store it in localStorage
  // to prevent XSS theft. The cookie is sent automatically with requests.
  // Remove pre-cookie credentials after a successful session handoff.
  removeLocalStorage(ACCESS_TOKEN_KEY);
}

// H8d: the refresh token is no longer persisted to localStorage on web. The
// server sets it as an httpOnly + Secure + SameSite cookie on login/refresh,
// so XSS cannot steal it. Native clients receive the token in the JSON body
// as before; this web helper only removes superseded legacy credentials.
function setStoredRefreshToken(_token) {
  // Never leave a legacy token shadowing the freshly rotated cookie. Reusing
  // that invalidated token would trigger the server's session-reuse protection.
  removeLocalStorage(REFRESH_TOKEN_KEY);
}

function setStoredUser(user) {
  if (user) {
    writeLocalStorage(USER_KEY, JSON.stringify(user));
  }
}

// One session truth (D-2481): a minimal, non-credential hint that this
// browser established a session. It separates a pure guest (no hint: a
// transient probe failure stays guest and public pages keep working) from
// a signed-in browser whose verification is temporarily unavailable (hint:
// show session recovery, never a false sign-out). The hint carries no
// token and grants nothing; the httpOnly cookie stays authoritative.
export function hasSessionHint() {
  return Boolean(readLocalStorage(SESSION_HINT_KEY) || readLocalStorage(USER_KEY));
}

export function markSessionHint(userId) {
  if (userId != null) writeLocalStorage(SESSION_HINT_KEY, String(userId));
}

export function clearSessionHint() {
  removeLocalStorage(SESSION_HINT_KEY);
}

function clearStoredSession({ broadcast = true, reason = 'session-cleared' } = {}) {
  clearCsrfToken();
  advanceAuthEpoch();
  removeLocalStorage(ACCESS_TOKEN_KEY);
  removeLocalStorage(REFRESH_TOKEN_KEY);
  removeLocalStorage(USER_KEY);
  clearSessionHint();
  // Support chat history can quote balances and payouts; never leave it for
  // the next person on a shared device. The guest support conversation in
  // sessionStorage is the same class: a signed-in person's guest ticket
  // must not resurface for the next person after sign-out (D-2765).
  clearSupportChatStorage();
  removeSessionStorage('oxs:guest-support-id');
  removeSessionStorage('oxs:guest-support-token');
  delete api.defaults.headers.common.Authorization;
  if (broadcast) broadcastAuthSession({ type: 'session-cleared', reason });
}

function persistSessionPayload(data = {}, { sessionTransition = true } = {}) {
  if (sessionTransition && (data.user || data.accessToken || data.refreshToken)) advanceAuthEpoch();
  // Web responses intentionally omit raw tokens. A verified cookie handoff
  // must still retire pre-cookie credentials, or a later no-cookie fallback
  // can reuse a revoked legacy token.
  const establishedSession = data.user || data.success || data.accessToken || data.refreshToken;
  if (establishedSession) {
    setStoredAccessToken(data.accessToken);
    setStoredRefreshToken(data.refreshToken);
  }

  if (data.user) {
    setStoredUser(data.user);
    markSessionHint(data.user.id);
  }
}

export function getAccessToken() {
  // The access token lives in the httpOnly cookie and is not readable from
  // JS. Returns the impersonation token when one is active, else null.
  // Kept for API compatibility.
  return readSessionStorage('oxs:impersonation_token');
}

// Returns a locally stored refresh token if one exists (pre-migration
// sessions). New sessions rely on the httpOnly cookie, which JS cannot read;
// the refresh interceptor sends the cookie automatically via withCredentials.
// A stored body token is a one-time fallback only for the explicit no_token code.
export function getRefreshToken() {
  return readLocalStorage(REFRESH_TOKEN_KEY);
}

export function getStoredUser() {
  const raw = readLocalStorage(USER_KEY);
  if (!raw) return null;

  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

let refreshFlight = null;
const REFRESH_TIMEOUT_MS = 10000;
function requireRefreshProof(response) {
  if (!response.data?.success && !response.data?.user && !response.data?.accessToken) {
    const error = new Error('Refresh response did not verify the session.');
    error.code = 'AUTH_REFRESH_UNVERIFIED';
    throw error;
  }
}
const handleAdminChallenge = typeof window === 'undefined'
  ? () => {}
  : createAdminChallengeHandler(window.location);

async function requestSessionRefresh() {
  const epoch = currentAuthEpoch();
  if (refreshFlight?.epoch === epoch) return refreshFlight.promise;
  const promise = withCrossTabRefreshLock(() => {
    assertCurrentAuthEpoch(epoch);
    return performSessionRefresh(epoch);
  });
  refreshFlight = { epoch, promise };
  const clear = () => { if (refreshFlight?.promise === promise) refreshFlight = null; };
  promise.then(clear, clear);
  return promise;
}

async function performSessionRefresh(epoch) {
  let response;
  try {
    // The current HttpOnly cookie is authoritative. A legacy body token can
    // otherwise shadow it and revoke a perfectly valid newly signed-in session.
    response = await api.post('/auth/refresh', {}, { timeout: REFRESH_TIMEOUT_MS });
  } catch (error) {
    assertCurrentAuthEpoch(epoch);
    const legacyToken = getRefreshToken();
    // Migrate an old browser only when the server explicitly has no cookie.
    // Never fall back after expiry, reuse, revocation, throttling or an outage.
    if (error.response?.status !== 401 || error.response?.data?.code !== 'no_token' || !legacyToken) {
      throw error;
    }
    response = await api.post('/auth/refresh', { refreshToken: legacyToken }, { timeout: REFRESH_TIMEOUT_MS });
  }
  assertCurrentAuthEpoch(epoch);
  requireRefreshProof(response);
  persistSessionPayload(response.data, { sessionTransition: false });
  return response;
}

api.interceptors.response.use(
  (response) => {
    // Pentest fix: capture the CSRF token the server attaches to
    // authenticated responses so the axios request interceptor can send
    // it on later state-changing requests.
    const token = response?.headers?.['x-csrf-token'];
    if (token) setCsrfToken(token);
    return response;
  },
  async (error) => {
    handleAdminChallenge(error);
    const originalRequest = error.config;
    // Capture CSRF from error responses too: attachCsrfToken runs before
    // validation, so a 403 carries the session's current token.
    const errorCsrf = error.response?.headers?.['x-csrf-token'];
    if (errorCsrf) setCsrfToken(errorCsrf);
    // D-2763: CSRF bootstrap race. After a reload the in-memory token is
    // empty until the first authenticated response; a mutation (including
    // the refresh POST itself) that fires first used to 403 and, on the
    // refresh path, clear the session. The server rejected the request
    // before any handler ran, so replaying it once with the captured
    // token is safe and never duplicates a write.
    const csrfCode = error.response?.data?.code;
    if (
      error.response?.status === 403
      && (csrfCode === 'csrf_missing' || csrfCode === 'csrf_invalid'
        || /^CSRF token (missing|invalid)$/.test(error.response?.data?.error || ''))
      && originalRequest && !originalRequest._csrfRetry && errorCsrf
    ) {
      originalRequest._csrfRetry = true;
      return api(originalRequest);
    }

    if (!originalRequest) {
      return Promise.reject(error);
    }

    const isRefreshRequest = originalRequest.url?.includes('/auth/refresh');
    // D-2413: a 429 is a waiting state, never a logout. Idempotent reads
    // retry once after a short capped backoff; mutations surface the
    // honest rate-limit error to their caller with state intact.
    if (error.response?.status === 429 && !originalRequest._rateLimitRetry
      && ['get', 'head'].includes((originalRequest.method || 'get').toLowerCase())) {
      const retryAfter = Number(error.response.headers?.['retry-after']);
      // A long server window cannot be waited out inline; retrying inside
      // it only earns a second 429. Surface the wait state at once.
      if (Number.isFinite(retryAfter) && retryAfter > 2) return Promise.reject(error);
      originalRequest._rateLimitRetry = true;
      const waitMs = Number.isFinite(retryAfter) ? Math.min(Math.max(retryAfter * 1000, 250), 2000) : 750;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      return api(originalRequest);
    }

    // D-2481: a pure guest has no session to refresh. A no_token 401 with
    // no session hint is the honest guest answer; refreshing would burn
    // the auth-session budget on every public page load and, once rate
    // limited, take guest home and cart down with it.
    if (
      error.response?.status === 401
      && error.response?.data?.code === 'no_token'
      && !hasSessionHint()
    ) {
      return Promise.reject(error);
    }

    if (
      error.response?.status !== 401 ||
      originalRequest.skipSessionRefresh ||
      originalRequest._retry ||
      isRefreshRequest || isCredentialRequest(originalRequest.url)
    ) {
      return Promise.reject(error);
    }

    originalRequest._retry = true;
    const epoch = originalRequest._authEpoch;
    if (!isCurrentAuthEpoch(epoch)) return Promise.reject(error);

    try {
      const response = await requestSessionRefresh();
      assertCurrentAuthEpoch(epoch);
      // The server rotated the httpOnly cookies (access + refresh). The retry
      // below authenticates via the cookie automatically (withCredentials);
      // nothing is written to localStorage (XSS vector).
      if (response.data?.user) {
        writeLocalStorage(USER_KEY, JSON.stringify(response.data.user));
      }

      // Rebuild the retry config without a stale Authorization header. The
      // httpOnly cookie carries the fresh access token.
      const { Authorization, ...restHeaders } = originalRequest.headers || {};
      originalRequest.headers = restHeaders;
      // Rotation changed the CSRF session; allow one fresh bootstrap retry.
      delete originalRequest._csrfRetry;

      return api(originalRequest);
    } catch (refreshError) {
      // Keep the refresh token for transient outages so a visible retry can
      // recover the current page once the API/database is healthy again.
      if (isCurrentAuthEpoch(epoch) && isDefinitiveSessionFailure(refreshError)) {
        // B6 (D-1013): an idle-timed-out admin sees why on the login page.
        if (refreshError?.response?.data?.code === 'idle_timeout' && typeof window !== 'undefined') {
          try { window.sessionStorage.setItem('oxsteed:idle-signout', '1'); } catch (_) { /* ignore */ }
        }
        clearStoredSession();
        // Tell the React auth state the session is dead. clearStoredSession
        // only wipes storage; without this the in-memory user survives and
        // the login page bounces straight back to the dashboard.
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('oxsteed:session-expired'));
        }
      }
      // Don't hard-redirect - let ProtectedRoute handle navigation
      return Promise.reject(refreshError);
    }
  },
);

export const authAPI = {
  login: async (credentials) => {
    const response = await api.post('/auth/login', credentials);
    persistSessionPayload(response.data);
    return response;
  },

  loginWith2FA: async (payload) => {
    const response = await api.post('/auth/login/2fa', payload);
    persistSessionPayload(response.data);
    return response;
  },

  requestOTP: async (data) => {
    return api.post('/auth/request-otp', data);
  },

  verifyOTP: async (data) => {
    const response = await api.post('/auth/verify-otp', data);
    persistSessionPayload(response.data);
    return response;
  },

  refresh: async (refreshToken) => {
    if (!refreshToken) return requestSessionRefresh();
    const epoch = currentAuthEpoch();
    return withCrossTabRefreshLock(async () => {
      assertCurrentAuthEpoch(epoch);
      const response = await api.post('/auth/refresh', { refreshToken }, { timeout: REFRESH_TIMEOUT_MS });
      assertCurrentAuthEpoch(epoch);
      requireRefreshProof(response);
      persistSessionPayload(response.data, { sessionTransition: false });
      return response;
    });
  },

  me: async () => {
    const response = await api.get('/auth/me');
    const user = response.data?.user || response.data;
    if (user) {
      setStoredUser(user);
    }
    return response;
  },

  logout: async (refreshToken) => {
    try {
      return await api.post('/auth/logout', { refreshToken });
    } finally {
      clearStoredSession();
    }
  },

  forgotPassword: async (email) => {
    return api.post('/auth/forgot-password', { email });
  },

  resetPassword: async (payload) => {
    return api.post('/auth/reset-password', payload);
  },
};

export { persistSessionPayload, clearStoredSession };
export default api;
