import { useEffect, useState, useCallback, useRef } from 'react';

export function viewerScope(user) {
  return JSON.stringify([user?.id ?? null, user?.role ?? null, user?.isAdmin ?? null, user?.logistics_role ?? null]);
}

// Only the newest response for the exact visible viewer/filter/record scope
// may render. A failed refresh is not an authoritative empty result.
export function useFulfillmentRead(scope, load, enabled = true) {
  const [state, setState] = useState({ scope: null, status: 'loading', data: null });
  const generation = useRef(0);
  const mounted = useRef(false);
  const refresh = useCallback(async () => {
    if (!enabled || !mounted.current) return;
    const current = ++generation.current;
    setState({ scope, status: 'loading', data: null });
    try {
      const data = await load();
      if (current === generation.current) setState({ scope, status: 'ready', data });
    } catch (error) {
      if (current === generation.current) setState({
        scope, status: error?.response?.status === 404 ? 'not_found' : 'error', data: null,
      });
    }
  }, [scope, load, enabled]);
  useEffect(() => {
    mounted.current = true;
    if (enabled) refresh();
    return () => { mounted.current = false; generation.current++; };
  }, [refresh, enabled]);
  const visible = state.scope === scope && enabled
    ? state : { status: 'loading', data: null };
  return { ...visible, refresh };
}

export function actualRows(result, key) {
  if (!Array.isArray(result?.[key])) throw new Error('Invalid list response');
  return result[key];
}

export function actualCount(value) {
  if (value === null || value === undefined || value === '') return null;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

export function actualDate(value, locale, withTime = false) {
  if (!value) return '—';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', ...(withTime ? { timeStyle: 'short' } : {}), ...(!withTime && /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? { timeZone: 'UTC' } : {}) }).format(date);
}

export function actualNumber(value, locale) {
  if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return '—';
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }).format(Number(value));
}

export function actualRecord(response, id) {
  if (!response?.data || String(response.data.id) !== String(id)) throw new Error('Invalid shipment scope');
  return response.data;
}
