import { useEffect, useRef } from 'react';
import api from '../../api/axios';
import { isLiveLocationActive } from './msgComposerUtils';

/**
 * Slice C (msg 25, D-1478): while the thread is open and the viewer has a
 * live location share that has not expired, re-post fresh coordinates
 * every 60 seconds. Stops on its own when the share expires or is stopped
 * from the bubble. Best effort: geolocation denial ends the loop silently.
 */
export default function useLiveLocationUpdater({ conversationId, messages, userId, onUpdated }) {
  const lastTickRef = useRef(0);
  useEffect(() => {
    if (!conversationId || !Array.isArray(messages)) return undefined;
    // Only the viewer's own live shares are updated; the counterpart's
    // shares are read-only here (their PATCH would 403 as non-sender).
    const live = messages.filter((msg) => isLiveLocationActive(msg?.metadata)
      && String(msg?.sender_id) === String(userId));
    if (!live.length) return undefined;
    if (typeof navigator === 'undefined' || !navigator.geolocation) return undefined;
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      // A new message re-runs this effect; do not re-post more often than
      // every 30 seconds because of it.
      if (Date.now() - lastTickRef.current < 30 * 1000) return;
      lastTickRef.current = Date.now();
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      navigator.geolocation.getCurrentPosition(
        async (position) => {
          if (cancelled) return;
          let changed = false;
          for (const msg of live) {
            try {
              await api.patch(
                `/messages/conversations/${conversationId}/${msg.id}/location`,
                { latitude: position.coords.latitude, longitude: position.coords.longitude },
              );
              changed = true;
            } catch {
              // One stale share (expired, stopped) must not block the rest.
            }
          }
          if (changed) onUpdated?.();
        },
        () => { /* denial or timeout: the share simply stops updating */ },
        { enableHighAccuracy: false, timeout: 8000 },
      );
    };
    tick();
    const timer = setInterval(tick, 60 * 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [conversationId, messages, userId, onUpdated]);
}
