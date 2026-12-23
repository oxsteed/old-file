import { useCallback, useEffect, useState } from 'react';
import api from '../../api/axios';

/**
 * Slice E (items 41-43, 50): loads the money-and-booking context for one
 * conversation. Shared by ConversationThread (timeline + Pay shortcut) and
 * MessageContextPanel (full panel) so both render from the same payload.
 */
export default function useMoneyContext(conversationId) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const refresh = useCallback(async () => {
    if (!conversationId) return;
    setLoading(true);
    setError(null);
    try {
      const { data: payload } = await api.get(`/messages/conversations/${conversationId}/money-context`);
      setData(payload);
    } catch (err) {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [conversationId]);

  useEffect(() => {
    let cancelled = false;
    if (!conversationId) {
      setData(null);
      return undefined;
    }
    // D-3142: another conversation's money context is wrong-context,
    // not stale; clear it before refetching.
    setData(null);
    setLoading(true);
    setError(null);
    api.get(`/messages/conversations/${conversationId}/money-context`)
      .then(({ data: payload }) => { if (!cancelled) setData(payload); })
      .catch((err) => { if (!cancelled) setError(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [conversationId]);

  return { data, loading, error, refresh };
}
