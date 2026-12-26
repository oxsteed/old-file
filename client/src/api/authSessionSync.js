// Cross-tab session transitions carry only an account identifier and a
// transition type. They never carry cookies, tokens, profiles, or draft data.
const CHANNEL_NAME = 'oxsteed-auth-session-v1';
const STORAGE_KEY = 'oxs:auth-session-transition';
const EVENT_VERSION = 1;
const TYPES = new Set(['session-established', 'session-cleared']);

let sourceId;
let channel;
let subscribers = 0;
// Every broadcast travels over BroadcastChannel AND a storage write so tabs
// without one transport still hear it, which means a tab with both hears
// the same transition twice. Remember delivered event ids (bounded) so a
// transition is handled exactly once: the duplicate used to land after this
// tab had already re-verified the same account, and the second handling
// cleared that account's private draft before re-verifying it again.
const seenEventIds = new Set();
const SEEN_EVENT_LIMIT = 64;

function randomId() {
  return globalThis.crypto?.randomUUID?.()
    || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function getSourceId() {
  if (sourceId) return sourceId;
  sourceId = randomId();
  return sourceId;
}

function alreadyDelivered(eventId) {
  if (!eventId) return false;
  if (seenEventIds.has(eventId)) return true;
  seenEventIds.add(eventId);
  if (seenEventIds.size > SEEN_EVENT_LIMIT) {
    seenEventIds.delete(seenEventIds.values().next().value);
  }
  return false;
}

function normalizeEvent(value) {
  if (!value || value.version !== EVENT_VERSION || !TYPES.has(value.type)) return null;
  if (value.sourceId === getSourceId()) return null;
  return {
    version: EVENT_VERSION,
    type: value.type,
    accountId: value.accountId == null ? null : String(value.accountId),
    reason: typeof value.reason === 'string' ? value.reason.slice(0, 40) : 'unknown',
    sourceId: String(value.sourceId || ''),
    eventId: typeof value.eventId === 'string' ? value.eventId.slice(0, 64) : '',
  };
}

function getChannel() {
  if (channel || typeof BroadcastChannel !== 'function') return channel;
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
  } catch {
    channel = null;
  }
  return channel;
}

export function broadcastAuthSession({ type, accountId = null, reason = 'unknown' } = {}) {
  if (typeof window === 'undefined' || !TYPES.has(type)) return;
  const event = {
    version: EVENT_VERSION,
    type,
    accountId: accountId == null ? null : String(accountId),
    reason: String(reason).slice(0, 40),
    sourceId: getSourceId(),
    eventId: randomId(),
  };
  try { getChannel()?.postMessage(event); } catch { /* private browsing may deny channels */ }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(event));
    localStorage.removeItem(STORAGE_KEY);
  } catch { /* storage may be unavailable */ }
}

export function subscribeAuthSession(handler) {
  if (typeof window === 'undefined' || typeof handler !== 'function') return () => {};
  const onMessage = event => {
    const normalized = normalizeEvent(event?.data);
    if (normalized && !alreadyDelivered(normalized.eventId)) handler(normalized);
  };
  const onStorage = event => {
    if (event?.key !== STORAGE_KEY || !event.newValue) return;
    try { onMessage({ data: JSON.parse(event.newValue) }); } catch { /* malformed event */ }
  };
  const activeChannel = getChannel();
  activeChannel?.addEventListener('message', onMessage);
  window.addEventListener('storage', onStorage);
  subscribers += 1;
  return () => {
    activeChannel?.removeEventListener('message', onMessage);
    window.removeEventListener('storage', onStorage);
    subscribers = Math.max(0, subscribers - 1);
    if (!subscribers && channel) {
      try { channel.close(); } catch { /* already closed */ }
      channel = null;
    }
  };
}

export { CHANNEL_NAME, STORAGE_KEY };
