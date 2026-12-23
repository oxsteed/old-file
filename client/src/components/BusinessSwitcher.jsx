import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate, useLocation, useParams, matchPath } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { listBusinesses, listManagedBusinesses } from '../api/businesses';
import { getMyBusinesses, setWorkspaceContext } from '../api/vortex';
import { LAUNCH_VISIBILITY } from '../utils/launchScope';
import { accountWorkspaceStorageKey, businessWorkspacePath } from '../utils/businessProfileForm';
import { useNavDisclosure } from '../hooks/useNavDisclosure';
import { ACCESS_CHANGED_EVENT } from '../hooks/useAccessProjection';
import { TenantMark } from './TenantIdentity';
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
  const { open, setOpen, containerRef: menuRef, triggerRef, panelId } = useNavDisclosure(user?.id);

  // Don't try to fetch until we have a logged-in user.
  const userId = user && user.id ? user.id : null;
  const storageKey = accountWorkspaceStorageKey(userId);

  const loadBusinesses = useCallback(() => {
    if (!userId) {
      setBusinesses([]);
      setLoading(false);
      return () => {};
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
          setLoading(false);
          return;
        }
      } catch (_) {
        // fall through to legacy
      }
      try {
        const [owned, managed] = await Promise.all([
          listBusinesses().catch(() => []),
          listManagedBusinesses().catch(() => []),
        ]);
        if (cancelled) return;
        const ownedTagged = (owned || []).map(b => ({ ...b, _role: 'owner', _is_owner: true }));
        const managedTagged = (managed || []).map(b => ({ ...b, _role: b.role || 'manager', _is_owner: false }));
        const seen = new Set(ownedTagged.map(b => String(b.id)));
        const merged = [
          ...ownedTagged,
          ...managedTagged.filter(b => !seen.has(String(b.id))),
        ];
        setBusinesses(Array.isArray(authorizedOrganizations)
          ? merged.filter(b => authorizedOrganizations.some(o => String(o.id ?? o.business_id) === String(b.id)))
          : merged);
      } catch {
        if (!cancelled) setBusinesses([]);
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
    setWorkspaceContext(id).catch(() => {});
    const tab = routeTab && routeBusinessId ? routeTab : '';
    const path = businessWorkspacePath(id, tab);
    navigate(path);
    setOpen(false);
  }, [navigate, routeTab, routeBusinessId, storageKey]);

  if (!userId || loading || businesses.length === 0) return null;

  // Single business → just a static link, no dropdown.
  if (businesses.length === 1) {
    const b = businesses[0];
    const path = businessWorkspacePath(b.id);
    return (
      <Link
        to={path}
        className="ox-biz-switcher ox-biz-switcher--single"
        title={displayName(b)}
        aria-label={t('nav.businessWorkspaceNamed', { name: displayName(b) })}
      >
        <TenantMark name={displayName(b)} logoUrl={b.logo_url} className="ox-biz-switcher__avatar" />
        {!compact && <span className="ox-biz-switcher__name"><bdi>{displayName(b)}</bdi></span>}
      </Link>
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
        aria-label={`${t('businessHub.switchBusiness', { defaultValue: 'Switch business' })}: ${displayName(active)}`}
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
                {t('businessHub.switchToVortex', { defaultValue: 'Join or manage workspaces' })}
              </span>
              <span className="ox-biz-switcher__item-role">
                {t('businessHub.vortexHint', { defaultValue: 'Enter access code' })}
              </span>
            </span>
          </Link>}
        </div>
      )}
    </div>
  );
}

