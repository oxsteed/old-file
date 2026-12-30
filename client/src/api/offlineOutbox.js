// client/src/api/offlineOutbox.js
//
// IndexedDB-backed FIFO outbox for offline-first restaurant operations.
// Floor devices lose Wi-Fi mid-shift; mutations queued here replay in order
// when connectivity returns. Every queued mutation is idempotent-safe:
//   - checklist toggles: PATCH with explicit isDone
//   - run completion: reconcile rejected transitions, never assume duplicates
//   - inventory adjustments: server-side clientOperationId dedupe
//   - quiz submit: rejected/ambiguous attempts remain for review
//   - audit scores: upsert
//   - audit findings: server-side clientKey dedupe (migration 669)

const DB_NAME = 'oxsteed-ops-outbox';
const STORE = 'outbox';
const VERSION = 1;
import { withQueueReplayLock } from './durableLocalQueue.js';

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('indexeddb_unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('restaurantId', 'restaurantId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('indexeddb_open_failed'));
  });
}

function tx(db, mode) {
  return db.transaction(STORE, mode).objectStore(STORE);
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('indexeddb_request_failed'));
  });
}

export function newClientKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `key-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// True only when the request never reached the server (offline, DNS, timeout).
// A 5xx DID reach the server and may have applied: never queue those.
export function isNetworkFailure(err) {
  return !!err && !err.response;
}

export async function queueMutation({ restaurantId, operatorId, method, url, body }) {
  if (operatorId == null || String(operatorId) === '') throw new Error('Offline operator identity unavailable');
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      const request = transaction.objectStore(STORE).add({
        restaurantId: Number(restaurantId), operatorId: String(operatorId), method, url,
        body: body || {}, attempts: 0, createdAt: new Date().toISOString(),
      });
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = transaction.onerror = () => reject(transaction.error || new Error('Offline save failed'));
    });
  } finally { db.close(); }
}

export async function listPending(restaurantId) {
  const db = await openDb();
  const idx = tx(db, 'readonly').index('restaurantId');
  const entries = await reqToPromise(idx.getAll(Number(restaurantId)));
  db.close();
  return entries.sort((a, b) => a.id - b.id);
}

export async function countPending(restaurantId) {
  const db = await openDb();
  const idx = tx(db, 'readonly').index('restaurantId');
  const n = await reqToPromise(idx.count(Number(restaurantId)));
  db.close();
  return n;
}

async function writeEntry(action) {
  const db = await openDb();
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      action(transaction.objectStore(STORE));
      transaction.oncomplete = resolve;
      transaction.onabort = transaction.onerror = () => reject(transaction.error || new Error('Offline update failed'));
    });
  } finally { db.close(); }
}
const removeEntry = id => writeEntry(store => store.delete(id));
const retainEntry = entry => writeEntry(store => store.put(entry));

// Never infer acknowledgement from a generic HTTP conflict or not-found.
// Transient and terminal responses both retain the original payload and
// stop the operator's FIFO until it can be reconciled.
export async function flushPendingEntries(entries, operatorId, requestFn, { remove, retain, respectBackoff = false }) {
  let sent = 0;
  let blocked = 0;
  let quarantined = 0;
  for (const entry of entries) {
    if (!entry.operatorId || String(entry.operatorId) !== String(operatorId)) {
      quarantined += 1;
      continue;
    }
    if (respectBackoff && entry.retryAfter && entry.retryAfter > Date.now()) { blocked += 1; break; }
    if (respectBackoff && entry.state === 'review') { blocked += 1; break; }
    try {
      await requestFn({
        method: entry.method, url: entry.url, data: entry.body,
        headers: { 'X-OxSteed-Offline-Operator': String(entry.operatorId) },
      });
      await remove(entry.id);
      sent += 1;
    } catch (error) {
      const status = error?.response?.status || 0;
      const transient = !status || status === 401 || status === 403 || status === 429 || status >= 500;
      const attempts = Number(entry.attempts || 0) + 1;
      const errorCode = error?.response?.data?.code || error?.response?.data?.error?.code || (transient ? 'retry_later' : 'review_required');
      await retain({ ...entry, attempts, errorCode, state: transient ? 'waiting' : 'review',
        retryAfter: transient ? Date.now() + Math.min(60000, 1000 * (2 ** Math.min(attempts, 6))) : null });
      blocked += 1;
      break;
    }
  }
  return { sent, blocked, quarantined };
}
export async function flushOutbox(restaurantId, operatorId, requestFn, { manual = false } = {}) {
  if (!operatorId) throw new Error('Offline operator identity unavailable');
  const busy = async () => ({ sent: 0, blocked: 0, quarantined: 0, remaining: await countPending(restaurantId), dropped: 0 });
  return withQueueReplayLock(`ops-outbox:${restaurantId}`, async () => {
    const entries = await listPending(restaurantId);
    const result = await flushPendingEntries(entries, operatorId, requestFn, { remove: removeEntry, retain: retainEntry, respectBackoff: !manual });
    return { ...result, dropped: 0, remaining: await countPending(restaurantId) };
  }, busy);
}

export async function clearOutbox(restaurantId, operatorId) {
  if (!operatorId) throw new Error('Offline operator identity unavailable');
  const entries = (await listPending(restaurantId)).filter(e => e.operatorId != null && String(e.operatorId) === String(operatorId));
  await Promise.all(entries.map((e) => removeEntry(e.id)));
  return entries.length;
}
