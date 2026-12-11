import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';

// ADMIN-A8 (D-1974): client route guard for hidden pages. The server
// 404s document loads of hidden pages for guests and non-admins, but a
// visitor already inside the SPA could still reach a hidden route via
// history or a stale in-app link and render the page. This gate wraps
// the route tree: admins render children as normal, a hidden path for a
// guest or non-admin renders the NotFound page, and while auth is still
// loading a hidden path shows the loading shell instead of flashing the
// page or a premature 404 for an admin whose session has not resolved.
//
// Code-split aware: the gate itself is lazy in App.jsx and the fetch
// layer (pageVisibilityClient) is dynamically imported here, the same
// pattern as the App-level prefetch, so neither rides the PWA startup
// bundle. Until the hidden patterns resolve the children render as
// today and swap to NotFound on load if the path turns out hidden; the
// server remains the authority for document loads. A failed pattern
// fetch fails open to children (the fetch layer resolves []), matching
// the nav/footer/palette behavior.

function isAdminRole(role) {
  return role === 'admin' || role === 'super_admin';
}

export default function HiddenPageRouteGate({ children, notFound, loading }) {
  const { pathname } = useLocation();
  const { user, loading: authLoading } = useAuth();
  const [patterns, setPatterns] = useState(null); // null = not resolved yet
  const [isPathHidden, setIsPathHidden] = useState(null);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe = null;
    import('../utils/pageVisibilityClient')
      .then((mod) => {
        if (cancelled) return null;
        setIsPathHidden(() => mod.isPathHidden);
        unsubscribe = mod.subscribeHiddenPagePatterns((next) => {
          // Ignore the null clear during a refresh: keep the last known
          // patterns until the fresh list lands, so the gate never
          // flashes a hidden page open mid-refresh.
          if (Array.isArray(next)) setPatterns(next);
        });
        return mod.ensureHiddenPagePatterns();
      })
      .then((next) => {
        if (!cancelled && Array.isArray(next)) setPatterns(next);
      })
      .catch(() => {
        if (!cancelled) setPatterns([]);
      });
    return () => {
      cancelled = true;
      if (unsubscribe) unsubscribe();
    };
  }, []);

  if (!patterns || !isPathHidden) return children;
  if (!isPathHidden(pathname, patterns)) return children;
  if (isAdminRole(user?.role)) return children;
  if (authLoading) return loading;
  return notFound;
}
