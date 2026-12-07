import { useCallback, useEffect, useState } from 'react';
import api from '../../api/axios';

export const DEFAULT_DISPLAY_PREFS = Object.freeze({
  largerText: false,
  highContrastBubbles: false,
  reducedMotion: false,
});

/**
 * Slice I (item 83): per-user message display prefs, persisted on the server
 * (GET/PUT /api/messages/display-prefs). Falls back to defaults when the
 * request fails so the page still renders.
 */
export function useMessageDisplayPrefs() {
  const [prefs, setPrefs] = useState(DEFAULT_DISPLAY_PREFS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.get('/messages/display-prefs')
      .then(({ data }) => {
        if (!cancelled && data?.prefs) {
          setPrefs({ ...DEFAULT_DISPLAY_PREFS, ...data.prefs });
        }
      })
      .catch(() => { /* non-fatal: defaults apply */ })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const savePrefs = useCallback(async (next) => {
    const merged = { ...DEFAULT_DISPLAY_PREFS, ...next };
    setPrefs(merged);
    setSaving(true);
    try {
      const { data } = await api.put('/messages/display-prefs', merged);
      if (data?.prefs) setPrefs({ ...DEFAULT_DISPLAY_PREFS, ...data.prefs });
      return true;
    } catch {
      return false;
    } finally {
      setSaving(false);
    }
  }, []);

  return { prefs, loading, saving, savePrefs };
}
