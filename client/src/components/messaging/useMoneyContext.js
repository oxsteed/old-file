import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../api/axios';

// The inbox owns one live snapshot for its thread and details panel. Business
// threads can resolve to a different legacy conversation, so keep those reads
// separate. Never retain results across viewers or cache a financial response.
export default function useMoneyContext(conversationId, viewerId) {
  const key = conversationId ? JSON.stringify([viewerId, conversationId]) : null;
  const [snapshot, setSnapshot] = useState(null);
  const request = useRef(0);
  const refresh = useCallback(async () => {
    if (!key) return;
    const id = ++request.current;
    setSnapshot((prev) => ({
      key, data: prev?.key === key ? prev.data : null, loading: true, error: null,
    }));
    try {
      const { data } = await api.get(`/messages/conversations/${conversationId}/money-context`);
      if (request.current === id) setSnapshot({ key, data, loading: false, error: null });
    } catch {
      if (request.current === id) setSnapshot({ key, data: null, loading: false, error: true });
    }
  }, [conversationId, key]);

  useEffect(() => {
    if (key) refresh();
    else setSnapshot(null);
    return () => { request.current += 1; };
  }, [key, refresh]);

  // D-3142: hide wrong-context data during render, before effects run.
  const current = snapshot?.key === key ? snapshot : null;
  return { data: current?.data ?? null, loading: current?.loading ?? Boolean(key), error: current?.error ?? null, refresh };
}
