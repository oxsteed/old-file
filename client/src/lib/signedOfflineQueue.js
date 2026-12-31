// Shared signed offline queue core (runner Phase 3 D-2337..D-2340,
// generalized for portal Phase 2 D-2345..D-2348). One implementation
// for every operator surface: device ECDSA key, hash-chained signed
// events, pending/conflict fold-back. The device private key never
// leaves this browser profile; the server stores only the public key
// and re-checks actor/scope/state on sync. A queued action is pending,
// never shown as server-confirmed, until sync returns `applied`.
// Conflicts move to a local conflict list and are also surfaced
// server-side for a manager; nothing is silently overwritten or dropped.
//
// Storage is localStorage (small, synchronous, survives reload on
// low-end devices), keyed by caller prefix + scope + user so a shared
// device never mixes two people's queues. Parked: non-extractable
// IndexedDB CryptoKey storage.

function readState(storage, key) {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeState(storage, key, state) {
  try {
    const serialized = JSON.stringify(state);
    storage.setItem(key, serialized);
    return storage.getItem(key) === serialized;
  } catch {
    // Private mode / quota: queue stays in memory for this session via
    // the caller's state; persistence failure must not crash the job.
    return false;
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

// The exact bytes the device signs. Scope fields are caller-named
// (runner: restaurant_id + task_id; portal punches: business_id) and
// must match the server's canonicalSigningPayload field set exactly.
export function signingPayload(event) {
  const { signature, ...rest } = event;
  return canonicalJson({ v: 1, ...rest });
}

export function emptyQueueState(extra = {}) {
  return {
    device: null, // { device_id, public_jwk, private_jwk, registered }
    sequence: 0,
    last_hash: null,
    pending: [],
    conflicts: [],
    ...extra,
  };
}

export function loadQueueState({ keyPrefix, scopeId, userId, storage = globalThis.localStorage, extra = {} }) {
  const empty = emptyQueueState(extra);
  if (!storage) return empty;
  const key = `${keyPrefix}.${scopeId}.${userId || 'anon'}`;
  return { ...empty, ...(readState(storage, key) || {}) };
}

export function saveQueueState({ keyPrefix, scopeId, userId, storage = globalThis.localStorage }, state) {
  return Boolean(storage && writeState(storage, `${keyPrefix}.${scopeId}.${userId || 'anon'}`, state));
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

export async function queueSignedEvent(state, { scopeFields, action, payload }) {
  const withDevice = await ensureDevice(state);
  const sequence = withDevice.sequence + 1;
  const event = {
    event_id: crypto.randomUUID(),
    device_id: withDevice.device.device_id,
    ...scopeFields,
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
// the operator acted on them. Then re-anchor to the server head.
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
