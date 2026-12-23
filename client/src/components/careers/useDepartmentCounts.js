import { useCallback, useEffect, useState } from 'react';
import { getDepartmentCounts } from '../../api/careers';
import { searchParamsFrom } from '../../features/careers/marketplaceModel';

/**
 * Faceted department counts for the current applied filter set (D-1746):
 * the server counts the set minus the department facet, so a count never
 * drops to zero because its own department is selected. D-3141: a failed
 * read is named with retry and keeps stale counts; it never renders as
 * sidebar zeros.
 */
export function useDepartmentCounts(applied, businessId) {
  const [counts, setCounts] = useState({});
  const [error, setError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const retry = useCallback(() => setRetryCount((n) => n + 1), []);
  useEffect(() => {
    let alive = true;
    getDepartmentCounts({ ...searchParamsFrom(applied), business_id: businessId || undefined })
      .then((c) => { if (alive) { setCounts(c || {}); setError(false); } })
      .catch(() => { if (alive) setError(true); });
    return () => { alive = false; };
  }, [applied, businessId, retryCount]);
  return { counts, error, retry };
}
