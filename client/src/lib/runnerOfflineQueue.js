// Runner Phase 3 offline checkpoint (D-2337..D-2340): signed offline
// event queue for custody actions. The device private key never leaves
// this browser profile; the server stores only the public key and
// re-checks actor/assignment/state on sync. A queued action is pending,
// never shown as server-confirmed, until sync returns `applied`.
// Conflicts move to a local conflict list and are also surfaced
// server-side for a manager; nothing is silently overwritten or dropped.
//
// Storage is localStorage (small, synchronous, survives reload on
// low-end devices). Parked: non-extractable IndexedDB CryptoKey storage
// and resumable proof media (proof is note-only until Phase 2 ladder).

const KEY_PREFIX = 'oxsteed.runnerOffline.v1';
export const TERMINAL_GRACE_MS = 15 * 60 * 1000;

function storageKey(restaurantId, userId) {
  return `${KEY_PREFIX}.${restaurantId}.${userId || 'anon'}`;
}

function readState(storage, restaurantId, userId) {
  try {
    const raw = storage.getItem(storageKey(restaurantId, userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeState(storage, restaurantId, userId, state) {
  try {
    storage.setItem(storageKey(restaurantId, userId), JSON.stringify(state));
  } catch {
    // Private mode / quota: queue stays in memory for this session via
    // the caller's state; persistence failure must not crash the job.
  }
}

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function signingPayload(event) {
  return canonicalJson({
    v: 1,
    event_id: event.event_id,
    device_id: event.device_id,
    restaurant_id: Number(event.restaurant_id),
    task_id: Number(event.task_id),
    action: event.action,
    payload: event.payload || {},
    payload_hash: event.payload_hash,
    prev_hash: event.prev_hash || null,
    sequence: Number(event.sequence),
    client_ts: event.client_ts,
  });
}

function emptyState() {
  return {
    device: null, // { device_id, public_jwk, private_jwk, registered }
    sequence: 0,
    last_hash: null,
    pending: [],
    conflicts: [],
    cached_tasks: [],
    cached_at: null,
    text_first: false,
  };
}

export function loadOfflineState({ restaurantId, userId, storage = globalThis.localStorage }) {
  if (!storage) return emptyState();
  return { ...emptyState(), ...(readState(storage, restaurantId, userId) || {}) };
}

export function saveOfflineState({ restaurantId, userId, storage = globalThis.localStorage }, state) {
  if (storage) writeState(storage, restaurantId, userId, state);
  return state;
}

// Create (once) the device keypair. Registration with the server is a
// separate online step; queueing works before/without it and sync
// registers first when needed.
export async function ensureDevice(state) {
  if (state.device?.device_id && state.device?.private_jwk) return state;
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']
  );
  const [publicJwk, privateJwk] = await Promise.all([
    crypto.subtle.exportKey('jwk', keyPair.publicKey),
    crypto.subtle.exportKey('jwk', keyPair.privateKey),
  ]);
  return {
    ...state,
    device: {
      device_id: crypto.randomUUID(),
      public_jwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y },
      private_jwk: privateJwk,
      registered: false,
    },
    sequence: 0,
    last_hash: null,
  };
}

export function markDeviceRegistered(state, serverDevice) {
  // Re-anchor to the server chain head (D-2340) only when nothing is
  // pending locally; pending events already chain from the local head.
  const reanchor = state.pending.length === 0 && serverDevice;
  return {
    ...state,
    device: state.device ? { ...state.device, registered: true } : state.device,
    sequence: reanchor ? Number(serverDevice.last_sequence || 0) : state.sequence,
    last_hash: reanchor ? (serverDevice.last_event_hash || null) : state.last_hash,
  };
}

export async function queueOfflineEvent(state, { restaurantId, taskId, action, payload }) {
  const withDevice = await ensureDevice(state);
  const sequence = withDevice.sequence + 1;
  const event = {
    event_id: crypto.randomUUID(),
    device_id: withDevice.device.device_id,
    restaurant_id: Number(restaurantId),
    task_id: Number(taskId),
    action,
    payload,
    payload_hash: await sha256Hex(canonicalJson(payload || {})),
    prev_hash: withDevice.last_hash || null,
    sequence,
    client_ts: new Date().toISOString(),
  };
  const privateKey = await crypto.subtle.importKey(
    'jwk', withDevice.device.private_jwk,
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']
  );
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey,
    new TextEncoder().encode(signingPayload(event))
  );
  event.signature = bytesToBase64Url(new Uint8Array(signature));
  const eventHash = await sha256Hex(signingPayload(event));
  return {
    state: {
      ...withDevice,
      sequence,
      last_hash: eventHash,
      pending: [...withDevice.pending, event],
    },
    event,
  };
}

// Fold sync results back into local state: applied/duplicate leave the
// queue, conflicts move to the conflict list with their reason, and
// rejected (bad signature/shape) stay visible as conflicts too, since
// the runner acted on them. Then re-anchor to the server head.
export function applySyncResults(state, results, serverDevice) {
  const byId = new Map((results || []).map((r) => [r.event_id, r]));
  const pending = [];
  const conflicts = [...state.conflicts];
  for (const event of state.pending) {
    const result = byId.get(event.event_id);
    if (!result) {
      pending.push(event);
    } else if (result.result !== 'applied') {
      conflicts.push({ ...event, sync_result: result.result, reason: result.reason || null });
    }
  }
  const next = { ...state, pending, conflicts: conflicts.slice(-50) };
  return pending.length === 0 && serverDevice
    ? markDeviceRegistered(next, serverDevice)
    : next;
}

// Effective local status for a task with pending events, so the runner
// can keep moving pickup -> en route -> proof through a dead zone. The
// server status label stays visible beside the pending badge.
export function pendingStatusFor(state, taskId) {
  let status = null;
  for (const event of state.pending) {
    if (Number(event.task_id) !== Number(taskId)) continue;
    if (event.action === 'status') status = event.payload.to_status;
    else if (event.action === 'proof') status = 'Completed';
    else if (event.action === 'issue') status = 'Issue';
  }
  return status;
}

export function pendingCountFor(state, taskId) {
  return state.pending.filter((e) => Number(e.task_id) === Number(taskId)).length;
}

// Cache only active assigned jobs (address/instructions needed offline).
// Terminal jobs wipe after a short grace so customer data does not sit
// on a shared device; stale caches are named, never presented as live.
export function cacheActiveTasks(state, tasks, now = Date.now()) {
  const active = (tasks || []).filter((task) => (
    ['Assigned', 'Ready', 'Picked up', 'En route', 'Issue'].includes(task.status)
  ));
  const terminal = (state.cached_tasks || []).filter((task) => (
    ['Completed', 'Cancelled'].includes(task.status)
    && task._terminal_at && now - task._terminal_at < TERMINAL_GRACE_MS
  ));
  return { ...state, cached_tasks: [...active, ...terminal], cached_at: now };
}

export function markCachedTerminal(state, taskId, now = Date.now()) {
  return {
    ...state,
    cached_tasks: (state.cached_tasks || []).map((task) => (
      Number(task.id) === Number(taskId)
        ? { ...task, status: 'Completed', _terminal_at: now }
        : task
    )).filter((task) => !(
      ['Completed', 'Cancelled'].includes(task.status)
      && task._terminal_at && now - task._terminal_at >= TERMINAL_GRACE_MS
    )),
  };
}

export function wipeCachedTasks(state) {
  return { ...state, cached_tasks: [], cached_at: null };
}
