import { useCallback, useEffect, useState } from 'react';
import api from '../../api/axios';

export const DEFAULT_DISPLAY_PREFS = Object.freeze({
  largerText: false,
  highContrastBubbles: false,
  reducedMotion: false,
});

/**
 * Slice I (item 83): per-user message display prefs, persisted on the server
 * (GET/PUT /api/messages/display-prefs). D-3142: a failed read is named
 * with retry in the settings panel and its toggles stay blocked; the
 * defaults never pose as the user's saved accessibility choices.
 */
export function useMessageDisplayPrefs() {
  const [prefs, setPrefs] = useState(DEFAULT_DISPLAY_PREFS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const retry = useCallback(() => setRetryCount((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    api.get('/messages/display-prefs')
      .then(({ data }) => {
        if (!cancelled && data?.prefs) {
          setPrefs({ ...DEFAULT_DISPLAY_PREFS, ...data.prefs });
          setLoadError(false);
        }
      })
      .catch(() => { if (!cancelled) setLoadError(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [retryCount]);

  const savePrefs = useCallback(async (next) => {
    const merged = { ...DEFAULT_DISPLAY_PREFS, ...next };
    setPrefs(merged);
    setSaving(true);
    try {
      const { data } = await api.put('/messages/display-prefs', merged);
      if (data?.prefs) setPrefs({ ...DEFAULT_DISPLAY_PREFS, ...data.prefs });
      setLoadError(false);
      return true;
    } catch {
      setLoadError(true);
      return false;
    } finally {
      setSaving(false);
    }
  }, []);

  return { prefs, loading, saving, savePrefs, loadError, retry };
}
