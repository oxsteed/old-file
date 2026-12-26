import { useCallback, useEffect, useRef, useState } from 'react';

/** Offset-paged discovery. Only expose a response for the current search and
 * identity; failed appends keep the same cursor, never skip an unseen page. */
export default function useDirectoryPages(scope, request, initialPage = 1) {
  const initial = useRef(scope);
  const restored = useRef(false);
  const generation = useRef(0);
  const lock = useRef(false);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const [record, setRecord] = useState(null);
  const [retry, setRetry] = useState(0);
  const recordRef = useRef(record);
  recordRef.current = record;
  const load = useCallback(async (page, token, append = false) => {
    const current = () => token === generation.current && scopeRef.current === scope;
    if (!current()) return false;
    lock.current = true;
    setRecord(prev => ({ ...(append && prev?.scope === scope ? prev : { scope, rows: [], extras: [], page: 0, total: null, limit: null }), state: append ? 'appending' : 'loading' }));
    try {
      const response = await request(page);
      if (!current()) return false;
      if (!Array.isArray(response.rows) || !Number.isSafeInteger(response.limit) || response.limit < 1 || !(Number.isSafeInteger(response.total) && response.total >= 0 || response.total === null && typeof response.hasMore === 'boolean')) throw Error('Invalid directory response');
      const more = response.total === null ? response.hasMore : page * response.limit < response.total;
      setRecord(prev => {
        const rows = append && prev?.scope === scope ? [...prev.rows, ...response.rows] : response.rows;
        const unique = [...new Map(rows.map(row => [String(row.id), row])).values()];
        return { scope, rows: unique, extras: append ? prev.extras : response.extras || [], page, total: response.total, limit: response.limit, more, state: 'success' };
      });
      return more;
    } catch {
      if (current()) setRecord(prev => ({ ...prev, state: append ? 'append-error' : 'error' }));
      return false;
    } finally {
      if (current()) lock.current = false;
    }
  }, [scope, request]);

  useEffect(() => {
    const token = ++generation.current;
    lock.current = false;
    const target = !restored.current && initial.current === scope ? initialPage : 1;
    const timer = setTimeout(async () => {
      for (let page = 1; page <= target; page += 1) {
        const more = await load(page, token, page > 1);
        if (!more || generation.current !== token) break;
      }
      if (generation.current === token) restored.current = true;
    }, !restored.current ? 0 : 300);
    return () => { generation.current++; clearTimeout(timer); lock.current = false; };
  }, [scope, load, initialPage, retry]);

  const current = record?.scope === scope ? record : null;
  const hasMore = Boolean(current?.page && current.more);
  const showMore = useCallback(() => {
    const current = recordRef.current;
    if (lock.current || current?.scope !== scope || !['success', 'append-error'].includes(current.state) || !current.more) return;
    void load(current.page + 1, generation.current, true);
  }, [scope, load]);
  return {
    rows: current?.rows || [], extras: current?.extras || [],
    state: current?.state || 'loading', total: current?.total ?? null,
    page: current?.page || 1, hasMore, showMore,
    reload: () => setRetry(x => x + 1),
  };
}
