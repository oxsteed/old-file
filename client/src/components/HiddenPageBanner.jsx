import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import api from '../api/axios';
import logger from '../utils/logger';
import {
  ensureHiddenPagePatterns,
  isPageHiddenCached,
  refreshHiddenPagePatterns,
} from '../utils/pageVisibilityClient';
import './HiddenPageBanner.css';

// D-1763, revised ADMIN-A6/A7 (D-1973): client-side admin banner. An
// App-level wrapper checks the current path against the hidden patterns
// (public endpoint, patterns only) and the signed-in user's admin role,
// and renders the orange banner on hidden pages. Who/when, the covering
// rule, and whether Restore can complete come from the read-only banner
// endpoint (GET /admin/page-visibility/banner), which any admin may read
// and which resolves dynamic and section rules by pattern match
// server-side. Restore renders only when the endpoint says can_restore
// (super-admin or global manage_page_visibility grant), so no admin is
// offered a control that would 403. When the banner lookup fails the
// banner fails closed: generic text, no Restore. After a restore the
// endpoint is re-resolved, because another covering rule (for example a
// section rule behind a restored exact rule) may still hide the page.

function isAdminRole(role) {
  return role === 'admin' || role === 'super_admin';
}

const GENERIC_RULE = {
  pattern: null,
  scope: null,
  hidden_by_name: null,
  hidden_at: null,
  can_restore: false,
};

export default function HiddenPageBanner() {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const { t } = useTranslation();
  const copy = useCallback((key, options) => t(`adminPageVisibility.${key}`, options), [t]);

  // { pattern, scope, hidden_by_name, hidden_at, can_restore } or null.
  const [rule, setRule] = useState(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState(false);

  // Resolve the banner state for the current path from the endpoint.
  // Returns the next rule (or null when the page is not hidden); throws
  // on lookup failure so callers can fail closed.
  const resolveBanner = useCallback(async () => {
    const { data } = await api.get('/admin/page-visibility/banner', {
      params: { path: pathname },
    });
    if (!data?.hidden) return null;
    return {
      pattern: data.pattern || null,
      scope: data.scope || null,
      hidden_by_name: data.hidden_by_name || null,
      hidden_at: data.hidden_at || null,
      can_restore: data.can_restore === true && Boolean(data.pattern),
    };
  }, [pathname]);

  useEffect(() => {
    if (!isAdminRole(user?.role)) {
      setRule(null);
      return undefined;
    }
    let cancelled = false;
    setRestoreError(false);
    ensureHiddenPagePatterns().then(() => {
      if (cancelled) return undefined;
      if (!isPageHiddenCached(pathname)) {
        setRule(null);
        return undefined;
      }
      return resolveBanner()
        .then((next) => {
          if (cancelled) return;
          if (!next) {
            // The pattern cache said hidden but the endpoint says the
            // page is visible (restored elsewhere): trust the endpoint
            // and refresh the cache so nav and palette agree.
            refreshHiddenPagePatterns();
          }
          setRule(next);
        })
        .catch((err) => {
          logger.error('hidden page banner details failed', { message: err.message });
          if (!cancelled) setRule(GENERIC_RULE);
        });
    }).catch(() => {
      if (!cancelled) setRule(null);
    });
    return () => { cancelled = true; };
  }, [pathname, user?.role, resolveBanner]);

  const restore = async () => {
    if (!rule?.can_restore || !rule.pattern || restoring) return;
    setRestoring(true);
    setRestoreError(false);
    try {
      await api.post('/admin/page-visibility/restore', { pattern: rule.pattern, scope: rule.scope });
      await refreshHiddenPagePatterns();
      // Re-resolve: another covering rule may still hide this page, in
      // which case the banner stays and Restore targets that rule. A
      // failed re-resolve fails closed to the generic banner instead of
      // offering Restore for a rule that may already be restored.
      try {
        setRule(await resolveBanner());
      } catch (err) {
        logger.error('hidden page banner re-resolve failed', { message: err.message });
        setRule(GENERIC_RULE);
      }
    } catch (err) {
      logger.error('hidden page banner restore failed', { message: err.message });
      setRestoreError(true);
    } finally {
      setRestoring(false);
    }
  };

  if (!rule) return null;

  const text = rule.hidden_by_name
    ? copy('bannerText', {
      name: rule.hidden_by_name,
      date: rule.hidden_at ? new Date(rule.hidden_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '',
    })
    : copy('bannerTextUnknown');

  return (
    <div className="hidden-page-banner" role="status" data-testid="hidden-page-banner">
      <span className="hidden-page-banner-text">{text}</span>
      {restoreError ? (
        <span className="hidden-page-banner-error" role="alert" data-testid="hidden-page-banner-restore-error">
          {copy('bannerRestoreFailed')}
        </span>
      ) : null}
      {rule.can_restore ? (
        <button
          type="button"
          className="hidden-page-banner-restore"
          onClick={restore}
          disabled={restoring}
          data-testid="hidden-page-banner-restore"
        >
          {restoring ? copy('bannerRestoring') : copy('bannerRestore')}
        </button>
      ) : null}
    </div>
  );
}
