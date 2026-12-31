import React, {
  createContext, useCallback, useContext, useEffect, useMemo, useState, useRef,
} from 'react';
import { useAuth } from '../../hooks/useAuth';
import { fetchMyFeatureAccess } from '../../api/accessControl';
import { readPreviewAs, writePreviewAs } from '../../utils/featureAccess';

const FeatureAccessContext = createContext(null);

/**
 * Loads the person's resolved feature map (/api/feature-access) and keeps it
 * in step with sign-in, sign-out and admin "Preview as" changes.
 */
export function FeatureAccessProvider({ children }) {
  const { user, initialized } = useAuth();
  const [state, setState] = useState({
    loading: true, features: null, routes: [], sectors: null, sectorRoutes: [], starter: null,
  });
  const [previewAs, setPreviewAsState] = useState(() => readPreviewAs());

  const scope = JSON.stringify([initialized, user?.id, user?.role, previewAs]);
  const scopeRef = useRef(scope); scopeRef.current = scope;
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    const current = () => scopeRef.current === scope && request === sequence.current;
    try {
      const data = await fetchMyFeatureAccess();
      if (!current()) return;
      setState({
        scope, loading: false,
        features: data?.features || {},
        routes: data?.routes || [],
        sectors: data?.sectors || {},
        sectorRoutes: data?.sectorRoutes || [],
        starter: data?.starter || null,
        error: null,
      });
    } catch (error) {
      // Fail closed: gated paths stay unseen (home), never a teaser.
      if (!current()) return;
      setState({
        scope, loading: false,
        features: {}, routes: [], sectors: {}, sectorRoutes: [], starter: null,
        error,
      });
    }
  }, [scope]);

  useEffect(() => {
    if (initialized === false) return;
    refresh();
  }, [refresh, initialized, user?.id, user?.role, previewAs]);

  const setPreviewAs = useCallback((value) => {
    writePreviewAs(value);
    setPreviewAsState(readPreviewAs());
  }, []);

  const value = useMemo(() => ({
    ...(state.scope === scope ? state : { loading: true, features: null, routes: [], sectors: null, sectorRoutes: [], starter: null }),
    refresh,
    previewAs: ['admin', 'super_admin'].includes(user?.role) ? previewAs : null,
    setPreviewAs,
  }), [state, scope, refresh, previewAs, setPreviewAs, user?.role]);

  return <FeatureAccessContext.Provider value={value}>{children}</FeatureAccessContext.Provider>;
}

export function useFeatureAccess() {
  return useContext(FeatureAccessContext);
}

/** { allowed, level, reason, visible } for one sector, or null while loading. */
export function useSector(key) {
  const ctx = useFeatureAccess();
  if (!ctx || ctx.loading) return null;
  return ctx.sectors?.[key] || { allowed: false, level: 'off', reason: 'off', visible: false };
}

/** { allowed, level, reason, visible } for one feature, or null while loading. */
export function useFeature(key) {
  const ctx = useFeatureAccess();
  if (!ctx || ctx.loading) return null;
  return ctx.features?.[key] || { allowed: false, level: 'off', reason: 'off', visible: false };
}
