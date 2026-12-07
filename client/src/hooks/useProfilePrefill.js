import { useEffect, useMemo, useState } from 'react';
import api from '../api/axios';
import { useAuth } from './useAuth';
import { readLocalStorage, writeLocalStorage } from '../utils/localStorage.js';

const LAST_PREFIX = 'oxsteed.quick.last';

function lastKey(userId, flow) {
  return `${LAST_PREFIX}.${userId || 'guest'}.${flow}`;
}

// "Repeat last": remember the last submission of a quick flow on this device
// (per user, per flow). Only non-sensitive form values are stored; callers
// pick what goes in. Guests are not remembered.
export function rememberLastSubmission(userId, flow, values) {
  if (!userId || !flow) return;
  try {
    writeLocalStorage(lastKey(userId, flow), JSON.stringify({ at: new Date().toISOString(), values }));
  } catch {
    /* storage full or blocked: nothing to remember */
  }
}

export function readLastSubmission(userId, flow) {
  if (!userId || !flow) return null;
  try {
    const raw = readLocalStorage(lastKey(userId, flow));
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function splitSavedAddress(address) {
  const parts = String(address || '').split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return {};
  const stateZip = parts.length >= 3 ? parts[parts.length - 2] : parts[parts.length - 1];
  const m = stateZip.match(/^([A-Za-z .]+?)\s+(\d{5}(?:-\d{4})?)$/);
  return {
    street: parts.length >= 3 ? parts.slice(0, parts.length - 2).join(', ') : '',
    city: parts.length >= 3 ? parts[parts.length - 3] || parts[0] : parts[0],
    state: m ? m[1].trim() : '',
    zip: m ? m[2] : '',
  };
}

/**
 * Profile prefill for quick (and detailed) forms: name, email, phone and
 * city/state/zip/country from the signed-in user record, the default saved
 * location (Settings → Saved locations) and the last submission of `flow`.
 * Guests get empty values. Values are suggestions; forms keep them editable.
 */
export default function useProfilePrefill(flow, { savedLocations = false } = {}) {
  const { user } = useAuth();
  const [defaultLocation, setDefaultLocation] = useState(null);
  const [locationsLoaded, setLocationsLoaded] = useState(!savedLocations);

  useEffect(() => {
    if (!savedLocations || !user?.id) { setLocationsLoaded(true); return undefined; }
    let active = true;
    api.get('/life/saved-locations', { timeout: 8000 })
      .then(({ data }) => {
        if (!active) return;
        const rows = Array.isArray(data?.saved_locations) ? data.saved_locations : [];
        const row = rows.find((r) => r.is_default && !r.is_archived) || rows.find((r) => !r.is_archived) || null;
        setDefaultLocation(row ? { id: row.id, label: row.label, address: row.address, entryInstructions: row.entry_instructions || '', ...splitSavedAddress(row.address) } : null);
      })
      .catch(() => {})
      .finally(() => { if (active) setLocationsLoaded(true); });
    return () => { active = false; };
  }, [savedLocations, user?.id]);

  return useMemo(() => {
    const firstName = user?.first_name || '';
    const lastName = user?.last_name || '';
    return {
      signedIn: Boolean(user?.id),
      userId: user?.id || null,
      firstName,
      lastName,
      name: [firstName, lastName].filter(Boolean).join(' '),
      email: user?.email || '',
      phone: user?.phone || '',
      address: user?.address_line1 || '',
      city: user?.city || '',
      state: user?.state || '',
      zip: user?.zip_code || '',
      country: user?.country || '',
      defaultLocation,
      ready: locationsLoaded,
      last: flow ? readLastSubmission(user?.id, flow) : null,
    };
  }, [user, defaultLocation, locationsLoaded, flow]);
}
