import { useEffect, useState } from 'react';
import api from '../api/axios';
import { EMPTY_NEEDS_ATTENTION, normalizeNeedsAttention } from '../utils/needsAttention';

// Navbar needs-attention aggregate (D-2093): orders/requests,
// payment, and confirmation counts for the persona-button takeover,
// from GET /me/needs-attention. The application class keeps its own
// existing badge fetch in Navbar. Cadence matches the other navbar
// badge hooks: fetch on sign-in, refresh on focus and on becoming
// visible (useUnreadMessages), plus a 60s poll while visible (the
// access projection TTL) so a new order takes over without a page
// change. Fail closed: any error or malformed payload hides the
// takeover instead of showing a stale count.

const POLL_MS = 60_000;

export default function useNeedsAttention(enabled) {
  const [needsAttention, setNeedsAttention] = useState(EMPTY_NEEDS_ATTENTION);
  useEffect(() => {
    if (!enabled) {
      setNeedsAttention(EMPTY_NEEDS_ATTENTION);
      return undefined;
    }
    let cancelled = false;
    let inflight = false;
    const refresh = () => {
      if (inflight || document.visibilityState === 'hidden') return;
      inflight = true;
      api.get('/me/needs-attention')
        .then((res) => {
          if (!cancelled) setNeedsAttention(normalizeNeedsAttention(res?.data));
        })
        .catch(() => {
          if (!cancelled) setNeedsAttention(EMPTY_NEEDS_ATTENTION);
        })
        .finally(() => { inflight = false; });
    };
    refresh();
    const timer = window.setInterval(refresh, POLL_MS);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled]);
  return needsAttention;
}
