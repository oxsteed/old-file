import { useEffect, useState } from 'react';
import api from '../api/axios';

let cached = null;
let inflight = null;

/** Launch flags for the payment layers (booleans only; all default off). */
export default function usePaymentLayersConfig() {
  const [flags, setFlags] = useState(cached);
  useEffect(() => {
    if (cached) return undefined;
    let alive = true;
    // D-3081: a failed config read fails closed (flags off) but is
    // never cached as truth; the next mount retries the exact fetch
    // instead of pinning every payment layer off for the session.
    inflight = inflight || api.get('/payment-layers/config').then(({ data }) => data?.flags || {});
    inflight.then((value) => { cached = value; if (alive) setFlags(value); })
      .catch(() => { inflight = null; if (alive) setFlags({}); });
    return () => { alive = false; };
  }, []);
  return flags || {};
}
