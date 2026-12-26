// Read-only section state for these customer-facing marketplace bodies.
// Each API response is independently scoped and errors never become zero rows.
// Account-sensitive callers remount this hook on a user/role change.
import { useCallback, useEffect, useRef, useState } from 'react';

export function useMarketplaceReads(readers, enabled = true) {
  const [sections, setSections] = useState(() => Object.fromEntries(Object.keys(readers).map(name => [name, { loading: enabled, error: false, value: null }])));
  const generations = useRef({});
  const live = useRef(false);
  const reloadSection = useCallback(async (name) => {
    if (!enabled || !live.current || !readers[name]) return;
    const generation = (generations.current[name] || 0) + 1;
    generations.current[name] = generation;
    setSections(previous => ({ ...previous, [name]: { ...previous[name], loading: true, error: false } }));
    try {
      const value = await readers[name]();
      if (!live.current || generations.current[name] !== generation) return;
      if (value === null || value === undefined) throw new Error('Unavailable workspace section');
      setSections(previous => ({ ...previous, [name]: { value, loading: false, error: false } }));
    } catch {
      if (!live.current || generations.current[name] !== generation) return;
      setSections(previous => ({ ...previous, [name]: { ...previous[name], loading: false, error: true } }));
    }
  }, [readers, enabled]);
  const reload = useCallback(() => Promise.all(Object.keys(readers).map(reloadSection)), [readers, reloadSection]);
  useEffect(() => {
    live.current = true;
    if (enabled) reload();
    return () => {
      live.current = false;
      Object.keys(generations.current).forEach(name => { generations.current[name] += 1; });
    };
  }, [enabled, reload]);
  const visibleSections = enabled ? Object.fromEntries(Object.entries(sections).map(([key,section]) => [key, section.value == null && !section.error ? { ...section, loading: true } : section])) : sections;
  return { sections: visibleSections, reload, reloadSection };
}

export function readRows(response, key = 'data') {
  if (!Array.isArray(response?.[key])) throw new Error('Unavailable list');
  return response[key];
}
export function readCounts(response) {
  if (!response?.counts || typeof response.counts !== 'object') throw new Error('Unavailable counts');
  return response.counts;
}
export function confirmedSection(section) {
  return Boolean(section && !section.loading && !section.error && section.value != null);
}
export function confirmedRows(section) {
  return confirmedSection(section) ? (Array.isArray(section.value) ? section.value : section.value.records || []) : [];
}
export function exactCount(counts, key) {
  const value = counts?.[key];
  return value != null && Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
}

export function readTotalRows(response) {
  return { records: readRows(response), total: exactCount(response, 'total') };
}
export function listTotal(section) {
  return confirmedSection(section) ? section.value?.total ?? null : null;
}
// Warehouse list controllers may include assigned reseller deliveries or
// warehouse-enabled staff rows; the older dashboard-count query doesn't.
// A complete same-scope list can supply an exact status count. Otherwise
// only use the aggregate when totals and the known scope agree.
export function scopedStatusCount(section, counts, totalKey, countKey, predicate, compatibleScope = true) {
  const total = listTotal(section);
  if (total == null) return null;
  const records = confirmedRows(section);
  if (records.length === total) return records.filter(predicate).length;
  return compatibleScope && exactCount(counts, totalKey) === total ? exactCount(counts, countKey) : null;
}
export function legacyWarehouseCountsCompatible(user) {
  return !['employee','reseller','franchise_buyer','warehouse_operator'].includes(user?.role) &&
    !['reseller','franchise_buyer','warehouse_operator','logistics_coordinator'].includes(user?.logistics_role);
}
