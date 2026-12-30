import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { ensureFullHomepageLocales, hasPartialHomepageLocales } from '../i18n/homepageLocaleAccess.mjs';
import PageLoadingState from './PageLoadingState';

// Never mount a non-home route or signed-in surface with a partial catalog.
// Keep AuthProvider mounted so switching routes cannot discard session state.
// Guest home stays interactive even if fetching an unrelated catalog fails.
export default function HomepageLocaleGate({ children }) {
  const { pathname } = useLocation();
  const { user, sessionRecovering } = useAuth();
  const { t } = useTranslation();
  const [attempt, setAttempt] = useState(0);
  const partial = hasPartialHomepageLocales();
  const covered = partial === 'auth' ? pathname === '/login' || pathname === '/join' : pathname === '/';
  const needsFull = partial && (!covered || Boolean(user || sessionRecovering));
  useEffect(() => {
    if (!needsFull || attempt < 0) return undefined;
    let active = true;
    ensureFullHomepageLocales().then(() => {
      if (active) setAttempt(n => n + 1);
    }).catch(() => {
      if (active) setAttempt(-1);
    });
    return () => { active = false; };
  }, [needsFull, attempt]);
  if (!needsFull) return children;
  return attempt < 0
    ? <main id="main-content" className="ox-main"><p role="alert">{t('common.errorLoading')}</p><button type="button" onClick={() => setAttempt(0)}>{t('common.retry')}</button></main>
    : <main id="main-content"><PageLoadingState /></main>;
}
