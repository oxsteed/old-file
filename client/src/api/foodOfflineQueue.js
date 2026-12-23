// client/src/api/foodOfflineQueue.js
//
// Read-only view of locally persisted pending food orders for the
// operator recovery surface, plus the network-failure classifier.
// The enqueue/replay half was deleted (Mobile/PWA audit MED14): it had
// zero callers, so it looked like offline coverage that did not exist.
// Consumer offline ordering needs a real outbox design, not dead code.

const STORAGE_KEY = 'ox.food.pendingOrders';

export function loadPendingFoodOrders() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function isFoodNetworkFailure(error) {
  if (!error) return false;
  if (error.code === 'ERR_NETWORK' || error.message === 'Network Error') return true;
  const status = error.response?.status;
  return status === 408 || status === 429 || (status != null && status >= 502);
}
