import { useEffect, useState } from 'react';
import { getDepartmentCounts } from '../../api/careers';
import { searchParamsFrom } from '../../features/careers/marketplaceModel';

/**
 * Faceted department counts for the current applied filter set (D-1746):
 * the server counts the set minus the department facet, so a count never
 * drops to zero because its own department is selected. Fails soft: an
 * empty map when the endpoint is unreachable, and the sidebar shows 0s.
 */
export function useDepartmentCounts(applied, businessId) {
  const [counts, setCounts] = useState({});
  useEffect(() => {
    let alive = true;
    setCounts({});
    getDepartmentCounts({ ...searchParamsFrom(applied), business_id: businessId || undefined })
      .then((c) => { if (alive) setCounts(c || {}); })
      .catch(() => { if (alive) setCounts({}); });
    return () => { alive = false; };
  }, [applied, businessId]);
  return counts;
}
