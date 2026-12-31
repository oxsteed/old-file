import { useState, useEffect, useCallback } from 'react';
import { bootConsentedScripts, initAnalytics, disableAnalytics, initMarketing, disableMarketing, initFunctional, hasGlobalPrivacyControl } from '../utils/consentScripts';

const COOKIE_KEY = 'oxsteed_cookie_consent';
const CONSENT_VERSION = '2026-10-13';

export interface CookiePreferences {
  essential: boolean;    // always true, cannot be disabled
  analytics: boolean;    // Google Analytics, Mixpanel, etc.
  marketing: boolean;    // ad pixels, retargeting
  functional: boolean;   // chat widgets, preferences
  version: string;
  timestamp: string;
}

const DEFAULT_PREFERENCES: CookiePreferences = {
  essential: true,
  analytics: false,
  marketing: false,
  functional: false,
  version: CONSENT_VERSION,
  timestamp: '',
};

export function useCookieConsent() {
  const [preferences, setPreferences] = useState<CookiePreferences | null>(null);
  const [showBanner, setShowBanner] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [growthPolicyEffective, setGrowthPolicyEffective] = useState(false);
  const [policyReady, setPolicyReady] = useState(false);
  const consentVersion = growthPolicyEffective ? `${CONSENT_VERSION}:growth-v1` : CONSENT_VERSION;

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const settle = (policy: { effective_at?: string } | null) => {
      if (!active) return;
      clearTimeout(timeout);
      const effective = Boolean(policy?.effective_at && new Date(policy.effective_at).getTime() <= Date.now());
      const version = effective ? `${CONSENT_VERSION}:growth-v1` : CONSENT_VERSION;
      setGrowthPolicyEffective(effective);
      // Never initialize optional scripts from a saved version until the
      // existing policy lookup settles. A stale or invalid choice does
      // not authorize optional scripts or tracking cookies.
      let normalized: CookiePreferences | null = null;
      try {
        const stored = localStorage.getItem(COOKIE_KEY);
        if (stored) {
          const parsed: CookiePreferences = JSON.parse(stored);
          if (parsed && parsed.version === version) {
            normalized = {
              ...DEFAULT_PREFERENCES, ...parsed, essential: true,
              analytics: parsed.analytics === true,
              marketing: parsed.marketing === true && !hasGlobalPrivacyControl(),
              functional: parsed.functional === true,
            };
          }
        }
      } catch { /* no verified choice */ }
      setPreferences(normalized);
      setShowBanner(!normalized);
      try {
        if (normalized) {
          bootConsentedScripts(normalized);
          if (!normalized.analytics) removeAnalyticsCookies();
          if (!normalized.marketing) removeMarketingCookies();
        } else {
          disableAnalytics();
          disableMarketing();
          removeAnalyticsCookies();
          removeMarketingCookies();
        }
      } catch {
        // Optional SDK/storage cleanup failure is not a different policy.
      } finally {
        setPolicyReady(true);
      }
    };
    // Preserve the existing base-policy fallback if the lookup fails,
    // but do not boot optional scripts optimistically during the read.
    fetch('/api/activity/policy', { credentials:'same-origin', cache:'no-store', signal:controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(settle, () => settle(null));
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, []);

  useEffect(() => {
    if (!policyReady) return;
    const update = (event: StorageEvent) => {
      if (event.key !== COOKIE_KEY && event.key !== null) return;
      let normalized: CookiePreferences | null = null;
      try {
        const raw = localStorage.getItem(COOKIE_KEY);
        const saved = raw ? JSON.parse(raw) : null;
        if (saved?.version === consentVersion) normalized = {
          ...DEFAULT_PREFERENCES, ...saved, essential: true,
          analytics: saved.analytics === true,
          marketing: saved.marketing === true && !hasGlobalPrivacyControl(),
          functional: saved.functional === true,
        };
      } catch { /* invalid choice fails closed */ }
      setPreferences(normalized);
      setShowBanner(!normalized);
      if (normalized) bootConsentedScripts(normalized);
      else { disableAnalytics(); disableMarketing(); }
      if (!normalized?.analytics) removeAnalyticsCookies();
      if (!normalized?.marketing) removeMarketingCookies();
    };
    window.addEventListener('storage', update);
    return () => window.removeEventListener('storage', update);
  }, [policyReady, consentVersion]);

  const savePreferences = useCallback((prefs: Partial<CookiePreferences>) => {
    if (!policyReady) return;
    const full: CookiePreferences = {
      ...DEFAULT_PREFERENCES,
      ...prefs,
      essential: true, // always enforced
      analytics: prefs.analytics === true,
      marketing: prefs.marketing === true && !hasGlobalPrivacyControl(),
      functional: prefs.functional === true,
      version: consentVersion,
      timestamp: new Date().toISOString(),
    };
    // Browser privacy settings may block persistence; still apply this visit's choice.
    try { localStorage.setItem(COOKIE_KEY, JSON.stringify(full)); } catch { /* session only */ }
    setPreferences(full);
    setShowBanner(false);
    setShowSettings(false);

    // Load or disable scripts based on updated preferences
    if (full.analytics)  initAnalytics();
    else                 { disableAnalytics(); removeAnalyticsCookies(); }
    if (full.marketing)  initMarketing();
    else                 { disableMarketing(); removeMarketingCookies(); }
    if (full.functional) initFunctional();
  }, [consentVersion, policyReady]);

  const acceptAll = useCallback(() => {
    savePreferences({
      analytics: true,
      marketing: true,
      functional: true,
    });
  }, [savePreferences]);

  const rejectAll = useCallback(() => {
    savePreferences({
      analytics: false,
      marketing: false,
      functional: false,
    });
  }, [savePreferences]);

  const openSettings = useCallback(() => setShowSettings(true), []);
  const closeSettings = useCallback(() => setShowSettings(false), []);

  const hasConsent = useCallback(
    (category: keyof Omit<CookiePreferences, 'version' | 'timestamp'>) => {
      if (category === 'essential') return true;
      if (category === 'marketing' && hasGlobalPrivacyControl()) return false;
      return preferences?.[category] ?? false;
    },
    [preferences]
  );

  return {
    growthPolicyEffective,
    policyReady,
    preferences,
    showBanner,
    showSettings,
    acceptAll,
    rejectAll,
    savePreferences,
    openSettings,
    closeSettings,
    hasConsent,
  };
}

// ─── Cookie Cleanup Helpers ───────────────────────────────────
function removeAnalyticsCookies() {
  const patterns = ['_ga', '_gid', '_gat', 'mp_', 'mixpanel'];
  removeCookiesByPattern(patterns);
}

function removeMarketingCookies() {
  const patterns = ['_fbp', '_fbc', 'fr', '_gcl', '_uet'];
  removeCookiesByPattern(patterns);
}

function removeCookiesByPattern(patterns: string[]) {
  document.cookie.split(';').forEach((c) => {
    const name = c.split('=')[0].trim();
    if (patterns.some((p) => name.startsWith(p))) {
      document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
      document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;domain=.oxsteed.com`;
    }
  });
}

export default useCookieConsent;
