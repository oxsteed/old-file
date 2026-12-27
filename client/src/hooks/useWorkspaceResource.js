import { useCallback, useEffect, useRef, useState } from 'react';

// Scoped reads never expose another request's rows or fake an empty result.
// Every key includes the tenant, auth epoch, permissions and query inputs.
export default function useWorkspaceResource({ scopeKey, enabled, read }) {
  const sequence = useRef(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const current = useRef({ scopeKey, enabled, version: 0 });
  if (current.current.scopeKey !== scopeKey || current.current.enabled !== enabled) {
    current.current = { scopeKey, enabled, version: current.current.version + 1 };
  }
  const [state, setState] = useState(null);
  const reload = useCallback(async () => {
    if (!mounted.current || !enabled || current.current.scopeKey !== scopeKey || !current.current.enabled) return;
    const version = current.current.version;
    const generation = ++sequence.current;
    const active = () => mounted.current && sequence.current === generation && current.current.scopeKey === scopeKey && current.current.enabled && current.current.version === version;
    setState({ scopeKey, version, status: 'loading', data: null });
    try {
      const data = await read();
      if (active()) setState({ scopeKey, version, status: 'ready', data });
    } catch (error) {
      if (!active()) return;
      const code = error?.response?.status;
      setState({ scopeKey, version, status: [401, 403, 404].includes(code) ? 'forbidden' : 'error', data: null });
    }
  }, [enabled, scopeKey, read]);
  useEffect(() => {
    if (enabled) reload();
    return () => { sequence.current += 1; };
  }, [enabled, reload]);
  const visible = enabled && state?.scopeKey === scopeKey && state.version === current.current.version ? state : null;
  return {
    status: visible?.status || (enabled ? 'loading' : 'idle'),
    data: visible?.data ?? null,
    reload,
  };
}
