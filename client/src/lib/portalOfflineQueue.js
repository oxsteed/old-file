// Portal Phase 2 offline clock (D-2345..D-2348): signed punch queue
// composing the shared signed queue core. Scope field is business_id,
// exactly what the server verifies. A queued punch is pending on this
// device, never server-confirmed, until sync returns `applied`;
// conflicts stay visible until a manager acknowledges them server-side.
// The staff PIN is never part of a queued payload (D-2345).

import {
  loadQueueState, saveQueueState, queueSignedEvent,
} from './signedOfflineQueue.js';

export {
  ensureDevice, markDeviceRegistered, applySyncResults,
} from './signedOfflineQueue.js';

const KEY_PREFIX = 'oxsteed.portalPunchOffline.v1';

export function loadPunchQueueState({ businessId, userId, storage = globalThis.localStorage }) {
  return loadQueueState({ keyPrefix: KEY_PREFIX, scopeId: businessId, userId, storage });
}

export function savePunchQueueState({ businessId, userId, storage = globalThis.localStorage }, state) {
  return saveQueueState({ keyPrefix: KEY_PREFIX, scopeId: businessId, userId, storage }, state);
}

export async function queuePunchEvent(state, { businessId, action, payload }) {
  // Defense in depth: strip any credential-shaped field before signing
  // so a PIN can never persist in the on-device queue.
  const clean = { ...(payload || {}) };
  delete clean.staff_pin;
  delete clean.pin;
  return queueSignedEvent(state, {
    scopeFields: { business_id: Number(businessId) },
    action,
    payload: clean,
  });
}

// Local projection of queued punches so the employee can keep moving
// clock-in -> break -> clock-out through a dead zone. Server state
// stays labeled separately; this only decides which action to offer.
export function pendingPunchProjection(state, confirmedOpen = null) {
  let clockedIn = Boolean(confirmedOpen);
  let onBreak = Boolean(confirmedOpen?.breaks?.some(b => b && !b.ended_at));
  let since = confirmedOpen?.clock_in_at || null;
  for (const event of state?.pending || []) {
    if (event.action === 'clock_in') { clockedIn = true; onBreak = false; since = event.client_ts; }
    else if (event.action === 'clock_out') { clockedIn = false; onBreak = false; since = null; }
    else if (event.action === 'break_start') onBreak = true;
    else if (event.action === 'break_end') onBreak = false;
  }
  return { clockedIn, onBreak, since };
}

export function oldestPendingAt(state) {
  const first = state?.pending?.[0];
  return first ? first.client_ts : null;
}
