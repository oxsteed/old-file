import { useEffect, useState } from 'react';
import api from '../api/axios';

// Item 13 (D-2263): availability is momentary truth. Capabilities are
// revalidated on a short TTL and while any consumer is mounted, so an AI
// surface disappears promptly when the provider goes down instead of
// living on a page-load snapshot. Unknown or failed reads fail closed
// for aiSupport: no AI is shown unless the server just verified it.
const TTL_MS = 30_000;

let cachedCapabilities = null;
let cachedAt = 0;
let capabilityRequest = null;
const listeners = new Set();

function publish(next) {
  cachedCapabilities = next;
  cachedAt = Date.now();
  listeners.forEach((listener) => listener(next));
}

function loadCapabilities(force = false) {
  if (!force && cachedCapabilities && Date.now() - cachedAt < TTL_MS) {
    return Promise.resolve(cachedCapabilities);
  }
  if (!capabilityRequest) {
    capabilityRequest = api.get('/config/capabilities')
      .then(({ data }) => {
        publish(data?.capabilities || {});
        return cachedCapabilities;
      })
      .catch(() => {
        // Fail closed for AI; keep other last-known capabilities so a
        // transient read failure does not blank unrelated surfaces.
        publish({
          ...(cachedCapabilities || {}),
          aiSupport: { available: false, status: 'unavailable', unavailableReason: 'provider_unavailable' },
        });
        return cachedCapabilities;
      })
      .finally(() => { capabilityRequest = null; });
  }
  return capabilityRequest;
}

export function refreshCapabilities() {
  return loadCapabilities(true);
}

export function useCapabilities() {
  const [capabilities, setCapabilities] = useState(cachedCapabilities);
  const [loading, setLoading] = useState(!cachedCapabilities);

  useEffect(() => {
    let active = true;
    const listener = (next) => { if (active) setCapabilities(next); };
    listeners.add(listener);
    loadCapabilities()
      .then((next) => { if (active) setCapabilities(next); })
      .finally(() => { if (active) setLoading(false); });
    const timer = setInterval(() => { loadCapabilities(true); }, TTL_MS);
    return () => {
      active = false;
      listeners.delete(listener);
      clearInterval(timer);
    };
  }, []);

  return {
    capabilities: capabilities || {},
    loading,
    isAvailable: (name) => capabilities?.[name]?.available === true,
  };
}
