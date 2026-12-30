import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import i18n, { LANGUAGES, detectInitialLanguage, ensureLanguageLoaded } from '../i18n';
import api from '../api/axios';
import toast from 'react-hot-toast';
import { deferAppUpdates } from '../utils/appUpdateSafety';
import { createVerifiedLanguageSelection } from '../i18n/verifiedLanguageSelection.mjs';
import { hasExplicitLanguagePreference } from '../lib/languagePreference';
import { readLocalStorage, writeLocalStorage } from '../utils/localStorage.js';

export const LanguageContext = createContext(null);
const SUPPORTED = new Set(LANGUAGES.map((item) => item.code));
const SEO_LOCALIZED_PATHS = new Set([
  '/', '/about', '/join', '/jobs', '/helpers', '/how-it-works', '/restaurants',
  '/consulting-intake', '/direct', '/direct/services', '/direct/request-quote',
  '/support/escalation', '/terms', '/privacy', '/security', '/accessibility',
  '/enforcement-policy', '/do-not-sell', '/cookie-policy',
  '/legal/background-check', '/legal/arbitration', '/legal/escrow-policy',
  '/legal/account-termination', '/legal/dispute-resolution',
  '/legal/independent-contractor',
]);

function shouldPersistLanguageInUrl(pathname) {
  const normalizedPath = pathname === '/' ? '/' : pathname.replace(/\/+$/, '') || '/';
  return normalizedPath === '/' || normalizedPath.startsWith('/help/') || SEO_LOCALIZED_PATHS.has(normalizedPath);
}

function persistLanguageInUrl(code) {
  if (typeof window === 'undefined' || !shouldPersistLanguageInUrl(window.location.pathname)) return;

  const url = new URL(window.location.href);
  url.searchParams.delete('lng');
  url.searchParams.delete('locale');
  if (code === 'en') url.searchParams.delete('lang');
  else url.searchParams.set('lang', code);

  const nextUrl = `${url.pathname}${url.search}${url.hash}`;
  window.history.replaceState(window.history.state, '', nextUrl);
}

function normalizeLanguage(code) {
  const normalizedCode = String(code || '')
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  return SUPPORTED.has(normalizedCode) ? normalizedCode : 'en';
}

function getStoredLanguage() {
  return readLocalStorage('oxs:language') || detectInitialLanguage();
}

function getStoredPreferredLanguage() {
  const stored = readLocalStorage('oxs:preferred-language');
  return stored && SUPPORTED.has(stored) ? stored : null;
}

function applyDocumentLanguage(code) {
  if (typeof document === 'undefined') return;
  const isRtl = code === 'ar' || code === 'ur';
  document.documentElement.setAttribute('lang', code);
  document.documentElement.setAttribute('dir', isRtl ? 'rtl' : 'ltr');
  document.body?.classList.toggle('rtl', isRtl);
  document.body?.classList.toggle('is-rtl', isRtl);
  document.body?.classList.remove(...LANGUAGES.map((item) => `lang-${item.code}`));
  document.body?.classList.add(`lang-${code}`);
}

export function LanguageProvider({ children }) {
  const [language, setLanguageState] = useState(
    () => normalizeLanguage(getStoredLanguage())
  );
  const [preferredLanguage, setPreferredLanguageState] = useState(
    () => getStoredPreferredLanguage() || normalizeLanguage(getStoredLanguage())
  );

  const verifiedLanguage = useRef(language);
  const selection = useRef(null);
  if (!selection.current) {
    selection.current = createVerifiedLanguageSelection({
      getVerified: () => verifiedLanguage.current,
      readPreference: () => readLocalStorage('oxs:language'),
      persist: code => writeLocalStorage('oxs:language', code),
      load: ensureLanguageLoaded,
      deferUpdates: deferAppUpdates,
      commit: code => {
        verifiedLanguage.current = code;
        setLanguageState(code);
        void i18n.changeLanguage(code);
        applyDocumentLanguage(code);
        persistLanguageInUrl(code);
      },
      onFailure: () => {
        // The old language remains verified and selected. The user can
        // retry the same language from the menu; no automatic reload.
        toast.error(`${i18n.t('common.errorLoading')}. ${i18n.t('common.retry')}`, { id: 'language-load-error' });
      },
    });
  }
  useEffect(() => () => selection.current.supersede(), []);

  useEffect(() => {
    applyDocumentLanguage(language);
    persistLanguageInUrl(language);
    let active = true;
    void ensureLanguageLoaded(language).then(() => {
      if (active && verifiedLanguage.current === language && i18n.language !== language) i18n.changeLanguage(language);
    }).catch(() => { /* retain the verified language */ });
    return () => { active = false; };
  }, [language]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleStorage = (event) => {
      if (event.key !== 'oxs:language') return;
      const normalizedCode = normalizeLanguage(event.newValue);
      void selection.current.choose(normalizedCode, 'storage');
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const setLanguage = useCallback((code) => {
    void selection.current.choose(normalizeLanguage(code));
  }, []);

  const setPreferredLanguage = useCallback((code) => {
    const normalizedCode = normalizeLanguage(code);
    writeLocalStorage('oxs:preferred-language', normalizedCode);
    setPreferredLanguageState(normalizedCode);
    // Persist to the account when signed in; used for outbound emails.
    void api.patch('/users/me', { preferred_language: normalizedCode })
      .catch(() => {});
  }, []);

  const syncLanguageFromServer = useCallback((code) => {
    if (!code) return;
    // A local choice is an explicit user preference; do not let the next
    // authenticated profile fetch silently overwrite it with the server copy.
    if (hasExplicitLanguagePreference() || selection.current.hasLocalPending()) return;
    const normalizedCode = normalizeLanguage(code);
    // The server's preferred_language becomes both the display language
    // (first load) and the preferred language for outbound communication.
    writeLocalStorage('oxs:preferred-language', normalizedCode);
    setPreferredLanguageState(normalizedCode);
    void selection.current.choose(normalizedCode, 'server');
  }, []);

  return (
    <LanguageContext.Provider value={{ language, setLanguage, preferredLanguage, setPreferredLanguage, syncLanguageFromServer, availableLanguages: LANGUAGES }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useLanguage must be used inside <LanguageProvider>');
  return ctx;
}
