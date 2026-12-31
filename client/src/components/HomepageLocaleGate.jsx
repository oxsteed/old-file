import { useEffect, useLayoutEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { ensureFullHomepageLocales, hasPartialHomepageLocales } from '../i18n/homepageLocaleAccess.mjs';
import { schedulePublicRouteWarmup } from '../utils/publicRouteWarmup';
import PageLoadingState from './PageLoadingState';

const publicScope = path => path === '/' ? 'home' : path === '/login' || path === '/join' ? 'auth' : null;

// Guest home and auth may share their two compact catalogs. Other routes,
// recovered accounts and explicit identity transitions still require the
// complete catalog before mounting. Keep this wrapper and AuthProvider stable.
export default function HomepageLocaleGate({ children }) {
  const { pathname, search } = useLocation();
  const { user, loading, initialized, sessionRecovering, verificationUnavailable } = useAuth();
  const { t, i18n } = useTranslation();
  const [attempt, setAttempt] = useState(0);
  const [scopes, setScopes] = useState(() => new Set([hasPartialHomepageLocales()]));
  const partial = hasPartialHomepageLocales();
  const scope = publicScope(pathname);
  const covered = scopes.has(scope);
  const needsFull = Boolean(partial && (!scope || user || sessionRecovering || new URLSearchParams(search).has('previewAs')));
  const needsScope = Boolean(partial && !needsFull && !covered);
  useLayoutEffect(() => {
    if (user || sessionRecovering || !covered) window.__oxFinishPreview?.();
  }, [user, sessionRecovering, covered]);
  useEffect(() => {
    if ((!needsFull && !needsScope) || attempt < 0) return undefined;
    let active = true;
    const prepare = async () => {
      if (needsFull) return ensureFullHomepageLocales();
      try {
        const { loadHomepageLanguage } = await import('../i18n/homepageLocaleLoader.js');
        const selected = i18n.resolvedLanguage || 'en';
        const codes = [...new Set(['en', selected])];
        const resources = await Promise.all(codes.map(code => loadHomepageLanguage(code, scope)));
        if (!active || !hasPartialHomepageLocales()) return;
        resources.forEach((namespaces, index) => Object.entries(namespaces).forEach(([ns, bundle]) => {
          i18n.addResourceBundle(codes[index], ns, bundle, true, true);
        }));
        setScopes(existing => new Set([...existing, scope]));
      } catch {
        // A deployment may have retired a compact chunk. The existing full
        // hydration/retry path remains authoritative for that document.
        await ensureFullHomepageLocales();
      }
    };
    prepare().then(() => {
      if (active) setAttempt(n => n + 1);
    }).catch(() => {
      if (active) setAttempt(-1);
    });
    return () => { active = false; };
  }, [needsFull, needsScope, scope, i18n, attempt]);
  useEffect(() => {
    if (!scope || needsFull || needsScope || user || loading || !initialized || sessionRecovering || verificationUnavailable) return;
    return schedulePublicRouteWarmup(pathname, partial ? i18n.resolvedLanguage || 'en' : null);
  }, [pathname, scope, needsFull, needsScope, user, loading, initialized, sessionRecovering, verificationUnavailable, partial, i18n.resolvedLanguage]);
  if (!needsFull && !needsScope) return children;
  return attempt < 0
    ? <main id="main-content" className="ox-main"><p role="alert">{t('common.errorLoading')}</p><button type="button" onClick={() => setAttempt(0)}>{t('common.retry')}</button></main>
    : <main id="main-content"><PageLoadingState /></main>;
}
