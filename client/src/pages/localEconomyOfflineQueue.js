// Local Economy P3 offline queue (D-2522). Pure queue operations plus a
// per-user localStorage store: an intent that cannot reach the server is
// saved on this device, labeled waiting, and synced through
// POST /local-economy/offline/sync with the same client submission id, so
// the server replays instead of double-booking. It is never shown as sent
// before the server accepts it, and another account on this device never
// sees or syncs this account's queue.
export const OFFLINE_KINDS = ['ticket', 'appointment', 'alert_ack'];

export function newClientSubmissionId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `le-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function enqueueOffline(queue, item) {
  if (!item || !OFFLINE_KINDS.includes(item.kind) || !item.clientSubmissionId) return queue;
  if (queue.some((entry) => entry.clientSubmissionId === item.clientSubmissionId)) return queue;
  return [...queue, { ...item, state: 'waiting' }];
}

export function applySyncResults(queue, results) {
  const byId = new Map((results || []).map((r) => [r.clientSubmissionId, r]));
  const remaining = [];
  let accepted = 0;
  let rejected = 0;
  for (const entry of queue) {
    const result = byId.get(entry.clientSubmissionId);
    if (!result) {
      remaining.push(entry);
    } else if (result.status === 'accepted') {
      accepted += 1;
    } else {
      rejected += 1;
      remaining.push({ ...entry, state: 'rejected', errorCode: result.errorCode || null });
    }
  }
  return { queue: remaining, accepted, rejected };
}

export function dismissOffline(queue, clientSubmissionId) {
  return queue.filter((entry) => entry.clientSubmissionId !== clientSubmissionId);
}

function storageKey(userId) {
  return `oxsteed-local-economy-offline-${userId}`;
}

export function loadOfflineQueue(userId, storage) {
  if (!userId) return [];
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return [];
  try {
    const parsed = JSON.parse(store.getItem(storageKey(userId)) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry) => entry
      && OFFLINE_KINDS.includes(entry.kind)
      && typeof entry.clientSubmissionId === 'string'
      && entry.payload && typeof entry.payload === 'object');
  } catch {
    return [];
  }
}

export function saveOfflineQueue(userId, queue, storage) {
  if (!userId) return false;
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return false;
  try {
    if (!queue.length) store.removeItem(storageKey(userId));
    else store.setItem(storageKey(userId), JSON.stringify(queue));
    return true;
  } catch {
    return false;
  }
}

export function offlineBatch(queue) {
  return queue.filter(entry => entry.state === 'waiting').slice(0, 20);
}
