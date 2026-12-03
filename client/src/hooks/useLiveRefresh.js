import { useEffect, useRef } from 'react';
import { useSocket, subscribeSocketReconnect } from './useSocket';

/**
 * Keep a page's server state current without a manual reload (C-10, H-7).
 *
 * `refresh` is called (debounced) when
 *  - the realtime socket delivers one of `events`,
 *  - a `notification:new` arrives whose type matches `notificationTypes`
 *    (exact names, or a prefix ending in `*`, e.g. `bid_*`),
 *  - the socket reconnects after a drop, or
 *  - the tab becomes visible again.
 * The payloads are only nudges; the page re-fetches authoritative state.
 */
export default function useLiveRefresh(refresh, { events = [], notificationTypes = [], enabled = true, debounceMs = 250 } = {}) {
  const { socket } = useSocket();
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const eventsKey = events.join('|');
  const typesKey = notificationTypes.join('|');

  useEffect(() => {
    if (!enabled) return undefined;
    let timer = null;
    const trigger = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { Promise.resolve(refreshRef.current?.()).catch(() => {}); }, debounceMs);
    };
    const matchesType = (type) => notificationTypes.some((pattern) => (
      pattern.endsWith('*') ? String(type || '').startsWith(pattern.slice(0, -1)) : type === pattern
    ));
    const onNotification = (payload) => { if (matchesType(payload?.type)) trigger(); };
    const onVisible = () => { if (document.visibilityState === 'visible') trigger(); };
    const names = eventsKey ? eventsKey.split('|') : [];
    names.forEach((name) => socket?.on(name, trigger));
    if (typesKey) socket?.on('notification:new', onNotification);
    const offReconnect = subscribeSocketReconnect(trigger);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      names.forEach((name) => socket?.off(name, trigger));
      if (typesKey) socket?.off('notification:new', onNotification);
      offReconnect();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [socket, enabled, eventsKey, typesKey, debounceMs]);
}
