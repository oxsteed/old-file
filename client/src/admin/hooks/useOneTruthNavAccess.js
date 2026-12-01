import { useState, useEffect } from 'react';
import { useAuth } from '../../hooks/useAuth';
import adminApi from '../../lib/adminApi';

// C6 (D-1022, P2-13): One Truth has no manifest grant; its access model is
// the investigation-grant system. The sidebar shows the tab to super-admins
// and to analysts holding at least one active investigation grant, and hides
// it from admins with none (they would be rejected after navigation). The
// page itself stays reachable by URL and offers the access-request form.
export function useOneTruthNavAccess() {
  const { user, loading: authLoading } = useAuth();
  const [state, setState] = useState({ loading: true, hasAccess: false });

  useEffect(() => {
    if (authLoading) return;
    if (!user || (user.role !== 'admin' && user.role !== 'super_admin')) {
      setState({ loading: false, hasAccess: false });
      return;
    }
    if (user.role === 'super_admin') {
      setState({ loading: false, hasAccess: true });
      return;
    }
    let cancelled = false;
    setState({ loading: true, hasAccess: false });
    adminApi
      .get('/admin/one-truth/grants/mine')
      .then(({ data }) => {
        if (cancelled) return;
        setState({ loading: false, hasAccess: (data?.active || 0) > 0 });
      })
      .catch(() => {
        if (cancelled) return;
        setState({ loading: false, hasAccess: false });
      });
    return () => {
      cancelled = true;
    };
  }, [authLoading, user]);

  return state;
}

export default useOneTruthNavAccess;
