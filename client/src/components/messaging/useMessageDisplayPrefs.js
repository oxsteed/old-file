import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../api/axios';

export const DEFAULT_DISPLAY_PREFS = Object.freeze({
  largerText: false,
  highContrastBubbles: false,
  reducedMotion: false,
});
const confirmedPrefs = (data) => data?.prefs
  && Object.keys(DEFAULT_DISPLAY_PREFS).every((key) => typeof data.prefs[key] === 'boolean')
  ? { ...DEFAULT_DISPLAY_PREFS, ...data.prefs } : null;

/** Per-user display preferences always reflect a confirmed account snapshot.
 * Writes are serialized and partial: toggling one option cannot overwrite
 * another session's settings or claim a failed update succeeded. */
export function useMessageDisplayPrefs() {
  const [prefs, setPrefs] = useState(DEFAULT_DISPLAY_PREFS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const active = useRef(false);
  const pending = useRef(false);
  const confirmed = useRef(false);
  const retry = useCallback(() => {
    if (!pending.current) {
      confirmed.current = false;
      setLoading(true);
      setRetryCount((n) => n + 1);
    }
  }, []);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    let cancelled = false;
    confirmed.current = false;
    api.get('/messages/display-prefs', { timeout: 15000 })
      .then(({ data }) => {
        if (cancelled) return;
        const next = confirmedPrefs(data);
        if (!next) throw new Error('Unconfirmed display preferences');
        confirmed.current = true;
        setPrefs(next);
        setLoadError(false);
      })
      .catch(() => { if (!cancelled) setLoadError(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [retryCount]);

  const savePrefs = useCallback(async (patch) => {
    if (!confirmed.current || pending.current) return false;
    pending.current = true;
    setSaving(true);
    try {
      const { data } = await api.put('/messages/display-prefs', patch, { timeout: 15000 });
      const next = confirmedPrefs(data);
      if (!next) throw new Error('Unconfirmed display preferences');
      if (active.current) {
        setPrefs(next);
        setLoadError(false);
      }
      return true;
    } catch {
      confirmed.current = false;
      if (active.current) setLoadError(true);
      return false;
    } finally {
      pending.current = false;
      if (active.current) setSaving(false);
    }
  }, []);

  return { prefs, loading, saving, savePrefs, loadError, retry };
}
