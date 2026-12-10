import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import api from '../api/axios';
import logger from '../utils/logger';
import {
  ensureHiddenPagePatterns,
  isPageHiddenCached,
  pagePatternMatches,
  refreshHiddenPagePatterns,
} from '../utils/pageVisibilityClient';
import './HiddenPageBanner.css';

// D-1763: client-side admin banner. An App-level wrapper checks the
// current path against the hidden patterns (public endpoint, patterns
// only) and the signed-in user's admin role, and renders the orange
// banner with a Restore button. Only for admins on hidden pages; the page
// otherwise works as normal. The banner text needs the hiding admin's
// name and date, which the public endpoint never returns (D-1762), so
// those come from the admin search endpoint; when that lookup fails
// (for example an admin without the manage_page_visibility grant) the
// banner falls back to the generic text instead of failing.

function isAdminRole(role) {
  return role === 'admin' || role === 'super_admin';
}

export default function HiddenPageBanner() {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const { t } = useTranslation();
  const copy = useCallback((key, options) => t(`adminPageVisibility.${key}`, options), [t]);

  const [rule, setRule] = useState(null); // { pattern, scope, hidden_by_name, hidden_at } or null
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState(false);

  useEffect(() => {
    if (!isAdminRole(user?.role)) {
      setRule(null);
      return undefined;
    }
    let cancelled = false;
    ensureHiddenPagePatterns().then(() => {
      if (cancelled) return;
      if (!isPageHiddenCached(pathname)) {
        setRule(null);
        return;
      }
      api.get('/admin/page-visibility/search', {
        params: { q: pathname, visibility: 'hidden', limit: 25 },
      }).then(({ data }) => {
        if (cancelled) return;
        const match = (data.results || []).find((row) => pagePatternMatches(row?.pattern, row?.scope, pathname));
        setRule(match ? {
          pattern: match.pattern,
          scope: match.scope,
          hidden_by_name: match.hidden_by_name || null,
          hidden_at: match.hidden_at || null,
        } : { pattern: pathname, scope: 'exact', hidden_by_name: null, hidden_at: null });
      }).catch((err) => {
        logger.error('hidden page banner details failed', { message: err.message });
        if (!cancelled) {
          setRule({ pattern: pathname, scope: 'exact', hidden_by_name: null, hidden_at: null });
        }
      });
    }).catch(() => {
      if (!cancelled) setRule(null);
    });
    return () => { cancelled = true; };
  }, [pathname, user?.role]);

  const restore = async () => {
    if (!rule || restoring) return;
    setRestoring(true);
    setRestoreError(false);
    try {
      await api.post('/admin/page-visibility/restore', { pattern: rule.pattern, scope: rule.scope });
      await refreshHiddenPagePatterns();
      setRule(null);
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
      <button
        type="button"
        className="hidden-page-banner-restore"
        onClick={restore}
        disabled={restoring}
        data-testid="hidden-page-banner-restore"
      >
        {restoring ? copy('bannerRestoring') : copy('bannerRestore')}
      </button>
    </div>
  );
}
