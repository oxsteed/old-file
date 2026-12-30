import '../styles/BusinessSwitcher.css';
import { useState, useEffect, useCallback, useRef } from 'react';
import toast from 'react-hot-toast';
import { Link, useNavigate, useLocation, useParams, matchPath } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { listBusinesses, listManagedBusinesses } from '../api/businesses';
import { getMyBusinesses, setWorkspaceContext } from '../api/vortex';
import { LAUNCH_VISIBILITY } from '../utils/launchScope';
import { accountWorkspaceStorageKey, businessWorkspacePath } from '../utils/businessProfileForm';
import { useNavDisclosure } from '../hooks/useNavDisclosure';
import { ACCESS_CHANGED_EVENT } from '../hooks/useAccessProjection';
import TenantMark from './TenantMark';
import { normalizeTenantName } from '../utils/tenantNavigation';

/**
 * Global business switcher for the navbar.
 *
 * Renders nothing for users who own/manage zero businesses.
 * Renders a single-business chip (no dropdown) for users with exactly one.
 * Renders a dropdown for users with multiple, with quick switching that
 * navigates to /business/:businessId/workspace/<currentTab>.
 *
 * Source of truth for the active business (in priority order):
 *   1. useParams().businessId — when we're already on a /business/:id/workspace URL
 *   2. account-scoped localStorage('oxs:bh:lastBusinessId:<accountId>')
 *   3. First business in the list
 */
export default function BusinessSwitcher({ compact = false, authorizedOrganizations = null }) {
  const { t } = useTranslation();
  // WP-047: permission status per organization, translated (never a raw role code).
  const { t: accessT } = useTranslation('common');
  const orgRoleLabel = (role) => {
    switch (role) {
      case 'owner': return accessT('progressiveAccess.orgRoles.owner');
      case 'manager': return accessT('progressiveAccess.orgRoles.manager');
      case 'representative': return accessT('progressiveAccess.orgRoles.representative');
      case 'employee': return accessT('progressiveAccess.orgRoles.employee');
      case 'support_agent': return accessT('progressiveAccess.orgRoles.support_agent');
      default: return '';
    }
  };
  // D-2780: real tenant name verbatim; a blank name falls back to the
  // translated generic label, never an empty control.
  const displayName = (b) => normalizeTenantName(b?.business_name) || t('nav.businessWorkspace');
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const routeParams = useParams();
  const workspaceRoute = matchPath('/business/:businessId/workspace/:tab?', location.pathname);
  const routeBusinessId = routeParams.businessId || workspaceRoute?.params.businessId || null;
  const routeTab = routeParams.tab || workspaceRoute?.params.tab || null;

  const [businesses, setBusinesses] = useState([]);
  const [loading, setLoading] = useState(true);
  // D-3151: a failed business read is named with retry; it never
  // renders as owning no businesses. Stale rows for the same user stay.
  const [loadError, setLoadError] = useState(false);
  const loadedUserRef = useRef(null);
  const { open, setOpen, containerRef: menuRef, triggerRef, panelId } = useNavDisclosure(user?.id);

  // Don't try to fetch until we have a logged-in user.
  const userId = user && user.id ? user.id : null;
  const storageKey = accountWorkspaceStorageKey(userId);

  const loadBusinesses = useCallback(() => {
    if (!userId) {
      setBusinesses([]);
      setLoadError(false);
      loadedUserRef.current = null;
      setLoading(false);
      return () => {};
    }
    if (loadedUserRef.current !== userId) {
      // Wrong-context rows are not stale: another user's businesses
      // clear before refetching.
      setBusinesses([]);
      loadedUserRef.current = userId;
    }
    let cancelled = false;
    setLoading(true);
    (async () => {
      // Primary: unified /me/businesses (post-team-role spec).
      // Fallback: legacy listBusinesses + listManagedBusinesses (pre-migration-245
      // deployments don't have the new endpoint yet).
      try {
        const data = await getMyBusinesses();
        if (cancelled) return;
        const items = Array.isArray(data?.items) ? data.items : [];
        if (items.length > 0) {
          const normalized = items
            .filter(b => b.status === 'active')
            .map(b => ({
              id: b.business_id,
              business_name: b.business_name,
              logo_url: b.logo_url || null,
              _role: b.role,
              _is_owner: b.is_owner,
              _last_selected_at: b.last_selected_at,
            }));
          setBusinesses(normalized.filter(b => !Array.isArray(authorizedOrganizations)
            || authorizedOrganizations.some(o => String(o.id ?? o.business_id) === String(b.id))));
          setLoadError(false);
          setLoading(false);
          return;
        }
      } catch {
        // Primary read failed; the legacy reads below are the fallback,
        // and their outcome decides the named error state.
      }
      try {
        const [ownedResult, managedResult] = await Promise.allSettled([
          listBusinesses(),
          listManagedBusinesses(),
        ]);
        if (cancelled) return;
        const partialFailure = ownedResult.status === 'rejected' || managedResult.status === 'rejected';
        const owned = ownedResult.status === 'fulfilled' ? ownedResult.value : [];
        const managed = managedResult.status === 'fulfilled' ? managedResult.value : [];
        const ownedTagged = (owned || []).map(b => ({ ...b, _role: 'owner', _is_owner: true }));
        const managedTagged = (managed || []).map(b => ({ ...b, _role: b.role || 'manager', _is_owner: false }));
        const seen = new Set(ownedTagged.map(b => String(b.id)));
        const merged = [
          ...ownedTagged,
          ...managedTagged.filter(b => !seen.has(String(b.id))),
        ];
        if (!partialFailure || merged.length > 0) {
          setBusinesses(Array.isArray(authorizedOrganizations)
            ? merged.filter(b => authorizedOrganizations.some(o => String(o.id ?? o.business_id) === String(b.id)))
            : merged);
        }
        // Partial or total legacy failure warns; stale same-user rows
        // stay visible above the warning instead of vanishing.
        setLoadError(partialFailure);
      } catch {
        if (!cancelled) setLoadError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [userId, authorizedOrganizations]);

  useEffect(() => loadBusinesses(), [loadBusinesses]);

  // G-27: the list used to fetch on mount only, so a member removed (or
  // role-changed) elsewhere kept seeing the business until remount while
  // the projection hook already refreshed. Refetch on focus and on the
  // access-changed event, like useAccessProjection does.
  useEffect(() => {
    let cancelLatest = null;
    const refresh = () => {
      if (cancelLatest) cancelLatest();
      cancelLatest = loadBusinesses();
    };
    window.addEventListener('focus', refresh);
    window.addEventListener(ACCESS_CHANGED_EVENT, refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener(ACCESS_CHANGED_EVENT, refresh);
      if (cancelLatest) cancelLatest();
    };
  }, [loadBusinesses]);

  const activeId = routeBusinessId
    || (storageKey ? localStorage.getItem(storageKey) : null)
    || (businesses[0] && String(businesses[0].id))
    || null;

  const active = businesses.find(b => String(b.id) === String(activeId)) || null;

  const switchTo = useCallback((id) => {
    if (!id) return;
    localStorage.setItem(storageKey, String(id));
    // Best-effort: record the user's current workspace selection server-side
    // so subsequent logins land on the right business.
    setWorkspaceContext(id).catch(() => {
      toast.error(t('nav.workspaceContextSaveFailed'));
    });
    const tab = routeTab && routeBusinessId ? routeTab : '';
    const path = businessWorkspacePath(id, tab);
    navigate(path);
    setOpen(false);
  }, [navigate, routeTab, routeBusinessId, storageKey, t]);

  if (!userId) return null;
  if (businesses.length === 0) {
    if (loading || !loadError) return null;
    return (
      <button
        type="button"
        className="ox-biz-switcher ox-biz-switcher--single"
        onClick={() => loadBusinesses()}
        role="alert"
        data-track-private
      >
        <span className="ox-biz-switcher__name">{t('nav.businessesLoadFailed')} · {t('common.retry')}</span>
      </button>
    );
  }

  // Single business → just a static link, no dropdown.
  if (businesses.length === 1) {
    const b = businesses[0];
    const path = businessWorkspacePath(b.id);
    return (
      <>
      <Link
        to={path}
        className="ox-biz-switcher ox-biz-switcher--single"
        title={displayName(b)}
        aria-label={t('nav.businessWorkspaceNamed', { name: displayName(b) })}
      >
        <TenantMark name={displayName(b)} logoUrl={b.logo_url} className="ox-biz-switcher__avatar" />
        {!compact && <span className="ox-biz-switcher__name"><bdi>{displayName(b)}</bdi></span>}
      </Link>
      {loadError && (
        <button type="button" className="ox-biz-switcher ox-biz-switcher--single" onClick={() => loadBusinesses()} role="alert" data-track-private>
          <span className="ox-biz-switcher__name">{t('nav.businessesLoadFailed')} · {t('common.retry')}</span>
        </button>
      )}
      </>
    );
  }

  return (
    <div className={`ox-biz-switcher ${compact ? 'ox-biz-switcher--compact' : ''}`} ref={menuRef} data-nav-disclosure>
      <button
        ref={triggerRef}
        type="button"
        className="ox-biz-switcher__btn"
        onClick={() => setOpen(o => !o)}
        aria-controls={panelId}
        aria-expanded={open}
        aria-label={`${t('businessHub.switchBusiness')}: ${displayName(active)}`}
        title={displayName(active)} data-track="ui.6e97f177c4.1"
      >
        <TenantMark name={displayName(active)} logoUrl={active?.logo_url} className="ox-biz-switcher__avatar" />
        {!compact && (
          <>
            <span className="ox-biz-switcher__name">
              <bdi>{displayName(active)}</bdi>
            </span>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2 4 L6 8 L10 4" fill="none" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </>
        )}
      </button>
      {open && (
        <div id={panelId} className="ox-biz-switcher__menu" role="group" aria-label={t('businessHub.switchBusiness')}>
          {loadError && (
            <button type="button" className="ox-biz-switcher__item" onClick={() => loadBusinesses()} role="alert" data-track-private>
              <span className="ox-biz-switcher__item-name">{t('nav.businessesLoadFailed')} · {t('common.retry')}</span>
            </button>
          )}
          {businesses.map(b => {
            const isActive = String(b.id) === String(activeId);
            return (
              <button
                key={b.id}
                type="button"
                aria-current={isActive ? 'true' : undefined}
                title={displayName(b)}
                className={`ox-biz-switcher__item ${isActive ? 'ox-biz-switcher__item--active' : ''}`}
                onClick={() => switchTo(b.id)} data-track="ui.6e97f177c4.2"
              >
                <TenantMark name={displayName(b)} logoUrl={b.logo_url} className="ox-biz-switcher__avatar" />
                <span className="ox-biz-switcher__item-text">
                  <span className="ox-biz-switcher__item-name"><bdi>{displayName(b)}</bdi></span>
                  <span className="ox-biz-switcher__item-role">{orgRoleLabel(b._role || 'owner')}</span>
                </span>
                {isActive && (
                  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                    <path d="M2 7 L6 11 L12 3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            );
          })}
          {LAUNCH_VISIBILITY.vortexWorkspaceEntry && <Link
            to="/vortex"
            className="ox-biz-switcher__item ox-biz-switcher__item--vortex"
            onClick={() => setOpen(false)}
          >
            <span className="ox-biz-switcher__avatar" aria-hidden="true">+</span>
            <span className="ox-biz-switcher__item-text">
              <span className="ox-biz-switcher__item-name">
                {t('businessHub.switchToVortex')}
              </span>
              <span className="ox-biz-switcher__item-role">
                {t('businessHub.vortexHint')}
              </span>
            </span>
          </Link>}
        </div>
      )}
    </div>
  );
}

