import { setNavigationAccount } from '../utils/navigationMemory';
import { setDraftAccount } from '../utils/jobDraftStore';
import { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { authAPI, clearStoredSession, hasSessionHint, markSessionHint } from '../api/auth';
import api from '../api/axios';
import { useLanguage } from './LanguageContext';
import { isDefinitiveSessionFailure } from '../api/authRefreshPolicy';
import { advanceAuthEpoch, currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { broadcastAuthSession, subscribeAuthSession } from '../api/authSessionSync';
import { isHelperOnboardingComplete } from '../utils/helperOnboarding';
import useAccessProjection from '../hooks/useAccessProjection';

export const AuthContext = createContext(null);

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

function normalizeUserPayload(data) {
  if (!data) return null;
  return data.user ?? data;
}

function isOnboardingComplete(user) {
  return (
    user?.onboarding_step === 'active' ||
    user?.onboarding_completed === true ||
    user?.onboarding_status === 'onboarding_complete'
  );
}

function getMembershipTier(user) {
  return user?.membership_tier || user?.membershipTier || user?.plan || null;
}

export function AuthProvider({ children }) {
  const sessionEpoch = useRef(0);
  const identity = useRef(null);
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [initialized, setInitialized] = useState(false);
  const [sessionRecovering, setSessionRecovering] = useState(false);
  // Transient verification failure with no identity yet. Public pages stay
  // usable for a pure guest (no hint), but a protected destination must
  // show recovery instead of a false sign-out: a cookie session whose
  // hint/storage was evicted is indistinguishable from a guest here.
  const [verificationUnavailable, setVerificationUnavailable] = useState(false);
  const { syncLanguageFromServer } = useLanguage();
  const accessProjection = useAccessProjection(user);
  const captureEpoch = useCallback(() => ({ local: sessionEpoch.current, transport: currentAuthEpoch() }), []);
  const isCurrentEpoch = useCallback(epoch => epoch.local === sessionEpoch.current && isCurrentAuthEpoch(epoch.transport), []);

  const persistUser = useCallback((nextUser, { broadcast = true } = {}) => {
    const nextId = nextUser?.id == null ? null : String(nextUser.id);
    const identityChanged = nextId !== identity.current;
    if (identityChanged) {
      sessionEpoch.current++;
      advanceAuthEpoch();
    }
    identity.current = nextId;
    if (nextId) markSessionHint(nextId);
    setDraftAccount(nextId);
    setNavigationAccount(nextId);
    setUser(nextUser || null);
    setSessionRecovering(false);
    setVerificationUnavailable(false);
    if (broadcast && identityChanged && nextId) {
      broadcastAuthSession({ type: 'session-established', accountId: nextId, reason: 'account-hydrated' });
    }
    return nextUser || null;
  }, []);

  const clearAuthState = useCallback(({ broadcast = false, reason = 'session-cleared' } = {}) => {
    const hadIdentity = identity.current != null;
    sessionEpoch.current++;
    advanceAuthEpoch();
    identity.current = null;
    setDraftAccount(null);
    setNavigationAccount(null);
    setUser(null);
    setSessionRecovering(false);
    setVerificationUnavailable(false);
    if (broadcast && hadIdentity) broadcastAuthSession({ type: 'session-cleared', reason });
  }, []);

  // Kitchen displays authorize with the pairing token only when no staff
  // user session is active; keep the food API's device-auth helper in sync.
  // PWA startup budget (2026-11-05): api/food is ~17KB and was the only
  // reason it rode the startup bundle (AuthContext is in the shell graph).
  // The flag is only read by food API calls, which happen after auth, so
  // syncing it one chunk load later is safe.
  useEffect(() => {
    let active = true;
    import('../api/food')
      .then((mod) => { if (active) mod.setDisplayDeviceStaffSession(Boolean(user)); })
      .catch(() => { /* Device-auth sync is best-effort. */ });
    return () => { active = false; };
  }, [user]);

  // The axios interceptor clears storage on a dead session; mirror that into
  // React state so the login page stops bouncing back to the dashboard.
  useEffect(() => {
    const onSessionExpired = () => clearAuthState();
    window.addEventListener('oxsteed:session-expired', onSessionExpired);
    return () => window.removeEventListener('oxsteed:session-expired', onSessionExpired);
  }, [clearAuthState]);

  const fetchMe = useCallback(async ({ broadcast = true } = {}) => {
    const epoch = captureEpoch();
    const res = await api.get('/auth/me', { withCredentials: true, timeout: 10000 });
    if (!isCurrentEpoch(epoch)) return null;
    const fullUser = normalizeUserPayload(res.data);
    syncLanguageFromServer?.(fullUser?.preferred_language);
    persistUser(fullUser, { broadcast });
    return fullUser;
  }, [persistUser, syncLanguageFromServer, captureEpoch, isCurrentEpoch]);

  const handleVerificationFailure = useCallback((error, epoch) => {
    // An older request must not clear or recover a newer login/logout.
    if (!isCurrentEpoch(epoch)) return;
    if (isDefinitiveSessionFailure(error)) {
      clearStoredSession({ reason: 'verification-failed' });
      clearAuthState();
    }
    // D-2481: global recovery blocks the app only when this browser has a
    // session to recover. A pure guest whose probe hit a transient
    // failure (for example a 429) stays a guest: public home, cart and
    // browsing keep working instead of a full-screen recovery page.
    // verificationUnavailable still records the honest unknown so a
    // protected route can recover in place rather than redirect to login.
    else if (identity.current === null) {
      setVerificationUnavailable(true);
      if (hasSessionHint()) setSessionRecovering(true);
    }
  }, [clearAuthState, isCurrentEpoch]);

  const handleExternalSession = useCallback(async (event) => {
    if (event.type === 'session-cleared') {
      clearStoredSession({ broadcast: false, reason: 'external-session-cleared' });
      clearAuthState();
      return;
    }

    // A sibling tab re-establishing the account this tab already verified
    // changes nothing here. Clearing first would delete this account's
    // private draft (setDraftAccount(null) clears the previous account)
    // and then re-verify the same identity into an empty form.
    if (event.accountId && event.accountId === identity.current) return;

    // A login, account switch, or role handoff in another tab invalidates all
    // in-memory private views before re-verification. The cookie is shared by
    // tabs, but the profile and drafts must never be trusted across identities.
    clearStoredSession({ broadcast: false, reason: 'external-session-established' });
    clearAuthState();
    setSessionRecovering(true);
    try {
      await fetchMe({ broadcast: false });
    } catch (error) {
      const epoch = captureEpoch();
      handleVerificationFailure(error, epoch);
    }
  }, [clearAuthState, fetchMe, handleVerificationFailure, captureEpoch]);

  useEffect(() => subscribeAuthSession(event => { void handleExternalSession(event); }), [handleExternalSession]);

  useEffect(() => {
    let mounted = true;

    const initAuth = async () => {
      const epoch = captureEpoch();
      try {
        await fetchMe();
      } catch (err) {
        handleVerificationFailure(err, epoch);
      } finally {
        if (mounted) {
          setLoading(false);
          setInitialized(true);
        }
      }
    };

    initAuth();

    return () => {
      mounted = false;
    };
  }, [fetchMe, handleVerificationFailure, captureEpoch]);

  // D-2766: admin idle is human idle. The server refuses refresh after
  // 30 minutes without a rotation, and rotation used to happen only when
  // an API call hit an expired access token: a person actively reading,
  // typing or on a socket-only surface for 30+ minutes was idle-timed-out
  // on the next reload. While the tab is visible and the person has
  // actually interacted recently, rotate proactively every ~10 minutes.
  // Background polling alone never counts, and an unattended tab still
  // idle-times-out as designed.
  const lastHumanActivity = useRef(Date.now());
  const lastProactiveRefresh = useRef(Date.now());
  useEffect(() => {
    if (!user) return undefined;
    const mark = () => { lastHumanActivity.current = Date.now(); };
    const events = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'];
    events.forEach((name) => window.addEventListener(name, mark, { passive: true }));
    const timer = window.setInterval(() => {
      const now = Date.now();
      if (document.visibilityState !== 'visible') return;
      if (now - lastHumanActivity.current > 5 * 60 * 1000) return;
      if (now - lastProactiveRefresh.current < 10 * 60 * 1000) return;
      try {
        if (window.sessionStorage.getItem('oxs:impersonation_token')) return;
      } catch { /* storage optional */ }
      lastProactiveRefresh.current = now;
      authAPI.refresh().catch(() => { /* next API call retries via interceptor */ });
    }, 60 * 1000);
    return () => {
      events.forEach((name) => window.removeEventListener(name, mark));
      window.clearInterval(timer);
    };
  }, [user]);

  const login = useCallback(async (credentials) => {
    const { data } = await authAPI.login(credentials);

    if (data?.requiresTwoFactor) {
      clearStoredSession();
      clearAuthState();
      return data;
    }

    const epoch = captureEpoch();
    try {
      const fullUser = await fetchMe();
      return { ...(data ?? {}), user: fullUser };
    } catch (err) {
      if (isCurrentEpoch(epoch)) clearAuthState();
      throw err;
    }
  }, [fetchMe, clearAuthState, captureEpoch, isCurrentEpoch]);

  const completeTwoFactor = useCallback(async (payload) => {
    const { data } = await authAPI.loginWith2FA(payload);
    const epoch = captureEpoch();
    try {
      const fullUser = await fetchMe();
      return { ...(data ?? {}), user: fullUser };
    } catch (err) {
      if (isCurrentEpoch(epoch)) {
        clearStoredSession();
        clearAuthState();
      }
      throw err;
    }
  }, [fetchMe, clearAuthState, captureEpoch, isCurrentEpoch]);

  const logout = useCallback(async () => {
    try {
      await authAPI.logout();
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      // The session cookie is shared by every tab. Broadcast the local
      // logout after the server-side attempt so sibling tabs clear private
      // views immediately instead of waiting for a refresh or expiry. The
      // shared transition reaches both StorageEvent listeners and same-tab
      // subscribers used by the mounted recovery surfaces.
      clearAuthState({ broadcast: true, reason: 'logout' });
    }
  }, [clearAuthState]);

  const requestOTP = useCallback(async (data) => {
    return authAPI.requestOTP(data);
  }, []);

  const verifyOTP = useCallback(async (data) => {
    const response = await authAPI.verifyOTP(data);
    const epoch = captureEpoch();
    try {
      const fullUser = await fetchMe();
      return {
        ...response,
        data: {
          ...response.data,
          user: fullUser,
        },
      };
    } catch (err) {
      if (isCurrentEpoch(epoch)) clearAuthState();
      throw err;
    }
  }, [fetchMe, clearAuthState, captureEpoch, isCurrentEpoch]);

  const refreshUser = useCallback(async () => {
    const epoch = captureEpoch();
    try {
      return await fetchMe();
    } catch (err) {
      handleVerificationFailure(err, epoch);
      throw err;
    }
  }, [fetchMe, handleVerificationFailure, captureEpoch]);

  const refreshSession = useCallback(async () => {
    const epoch = captureEpoch();
    try {
      await authAPI.refresh();
      if (!isCurrentEpoch(epoch)) return null;
      return await fetchMe();
    } catch (err) {
      handleVerificationFailure(err, epoch);
      throw err;
    }
  }, [fetchMe, handleVerificationFailure, captureEpoch, isCurrentEpoch]);

  // Unified mode + role switcher. Accepts a mode string (see
  // server/utils/modeRole.js for the catalog). Legacy 'helper' / 'customer'
  // string still works — server normalizes them.
  const switchRole = useCallback(async (targetMode) => {
    const { data } = await api.post(
      '/auth/switch-role',
      { mode: targetMode, target_role: targetMode },
      { withCredentials: true }
    );

    // Backend may return fresh tokens when mode/role actually changed.
    // Tokens travel via httpOnly cookies; nothing is persisted to localStorage
    // (XSS vector).

    const updatedUser = normalizeUserPayload(data);

    if (updatedUser) {
      persistUser(updatedUser);
      return updatedUser;
    }

    return await fetchMe();
  }, [persistUser, fetchMe]);

  const onboardingComplete = isOnboardingComplete(user);
  const hasHelperAccess = Boolean(
    accessProjection?.flags?.accessProjection
    && accessProjection.access?.personal?.includes('helper.offer_services')
  );
  const isCustomer = user?.role === 'customer';
  const membershipTier = getMembershipTier(user);
  // Helper capability reporting must use the derived truth, not the summary
  // flags: general registration stamps onboarding_completed for every mode
  // at OTP verification, so the summary flags claim helper completion
  // before identity verification lands. isOnboardingComplete itself is
  // intentionally untouched: it drives dashboard fetching and routing.
  // Non-helper roles have no helper onboarding, so they keep the summary.
  const helperOnboardingComplete = hasHelperAccess ? isHelperOnboardingComplete(user) : onboardingComplete;
  const needsOnboarding = hasHelperAccess && !helperOnboardingComplete;
  const isRestrictedHelper = hasHelperAccess && !helperOnboardingComplete;

  const canBrowseJobs = true;
  const canBid = hasHelperAccess && helperOnboardingComplete;
  const canApplyToJobs = canBid;
  const canReceivePayouts = hasHelperAccess && helperOnboardingComplete;
  const canAppearInSearch = hasHelperAccess && helperOnboardingComplete;

  const value = useMemo(() => ({
    user,
    loading,
    initialized,
    sessionRecovering,
    verificationUnavailable,
    isAuthenticated: !!user,
    hasHelperAccess,
    isCustomer,
    membershipTier,
    isOnboardingComplete: onboardingComplete,
    isHelperOnboardingComplete: helperOnboardingComplete,
    needsOnboarding,
    isRestrictedHelper,
    canBrowseJobs,
    canBid,
    canApplyToJobs,
    canReceivePayouts,
    canAppearInSearch,
    login,
    completeTwoFactor,
    logout,
    requestOTP,
    verifyOTP,
    refreshUser,
    refreshSession,
    switchRole,
    clearAuthState,
    setUser: persistUser,
  }), [
    user,
    loading,
    initialized,
    sessionRecovering,
    verificationUnavailable,
    hasHelperAccess,
    isCustomer,
    membershipTier,
    onboardingComplete,
    helperOnboardingComplete,
    needsOnboarding,
    isRestrictedHelper,
    canBrowseJobs,
    canBid,
    canApplyToJobs,
    canReceivePayouts,
    canAppearInSearch,
    login,
    completeTwoFactor,
    logout,
    requestOTP,
    verifyOTP,
    refreshUser,
    refreshSession,
    switchRole,
    clearAuthState,
    persistUser,
  ]);

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}
