import React, {
  createContext, useCallback, useContext, useEffect, useMemo, useState,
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
  const [state, setState] = useState({ loading: true, features: null, routes: [] });
  const [previewAs, setPreviewAsState] = useState(() => readPreviewAs());

  const refresh = useCallback(async () => {
    try {
      const data = await fetchMyFeatureAccess();
      setState({ loading: false, features: data?.features || {}, routes: data?.routes || [], error: null });
    } catch (error) {
      // Fail closed: gated paths show the early-access page.
      setState((prev) => ({ loading: false, features: prev.features || {}, routes: prev.routes || [], error }));
    }
  }, []);

  useEffect(() => {
    if (initialized === false) return;
    refresh();
  }, [refresh, initialized, user?.id, user?.role, previewAs]);

  const setPreviewAs = useCallback((value) => {
    writePreviewAs(value);
    setPreviewAsState(readPreviewAs());
  }, []);

  const value = useMemo(() => ({
    ...state,
    refresh,
    previewAs: ['admin', 'super_admin'].includes(user?.role) ? previewAs : null,
    setPreviewAs,
  }), [state, refresh, previewAs, setPreviewAs, user?.role]);

  return <FeatureAccessContext.Provider value={value}>{children}</FeatureAccessContext.Provider>;
}

export function useFeatureAccess() {
  return useContext(FeatureAccessContext);
}

/** { allowed, level, reason } for one feature, or null while loading. */
export function useFeature(key) {
  const ctx = useFeatureAccess();
  if (!ctx || ctx.loading) return null;
  return ctx.features?.[key] || { allowed: false, level: 'invite_only', reason: 'invite_only' };
}
