import { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../api/axios';
import { useSocket } from '../../hooks/useSocket';

// Slice H (item 71): presence for a set of user ids, backed by
// GET /api/messages/notify/presence. Presence is advisory data, so every
// failure degrades to "unknown" (no dot) instead of breaking the list.
// Refreshes every 60 seconds and whenever a message arrives or the socket
// reconnects, so dots do not go stale while the inbox stays open.
export function usePresence(userIds) {
  const { socket, connected } = useSocket();
  const [presence, setPresence] = useState({});

  const idsKey = useMemo(
    () => [...new Set((userIds || []).filter(Boolean).map(String))].sort().join(','),
    [userIds]
  );

  const fetchPresence = useCallback(async () => {
    if (!idsKey) {
      setPresence({});
      return;
    }
    try {
      const { data } = await api.get('/messages/notify/presence', { params: { ids: idsKey } });
      setPresence(data?.presence || {});
    } catch {
      // Presence is advisory: keep the last known map.
    }
  }, [idsKey]);

  useEffect(() => {
    fetchPresence();
    const timer = setInterval(fetchPresence, 60000);
    return () => clearInterval(timer);
  }, [fetchPresence]);

  useEffect(() => {
    if (connected) fetchPresence();
  }, [connected, fetchPresence]);

  useEffect(() => {
    if (!socket) return undefined;
    const refresh = () => fetchPresence();
    socket.on('message:new', refresh);
    socket.on('messages:read', refresh);
    return () => {
      socket.off('message:new', refresh);
      socket.off('messages:read', refresh);
    };
  }, [socket, fetchPresence]);

  return presence;
}
