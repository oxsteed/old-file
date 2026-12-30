/**
 * Pure helpers for the Public Profile Messenger Dock.
 * Open/guest-phase logic lives here so unit tests stay free of React.
 */

export const MESSENGER_MOBILE_BREAKPOINT = 1024;

/**
 * Profile messenger defaults to the provider (helper/business), not OxSteed AI.
 * @returns {'helper'}
 */
export function defaultProfileChatDestination() {
  return 'helper';
}

/**
 * Guests who may contact without an account see an in-dock gate until
 * name+email are saved. Authenticated users and blocked-guest profiles skip it.
 */
export function shouldShowGuestGate({
  isAuthenticated = false,
  guestContactSaved = false,
  allowGuestContact = true,
} = {}) {
  if (isAuthenticated) return false;
  if (!allowGuestContact) return false;
  return !guestContactSaved;
}

/**
 * @returns {'closed' | 'guest_gate' | 'thread'}
 */
export function getMessengerPhase({
  dockOpen = false,
  isAuthenticated = false,
  guestContactSaved = false,
  allowGuestContact = true,
} = {}) {
  if (!dockOpen) return 'closed';
  if (
    shouldShowGuestGate({
      isAuthenticated,
      guestContactSaved,
      allowGuestContact,
    })
  ) {
    return 'guest_gate';
  }
  return 'thread';
}

export function shouldShowLauncher({ dockOpen = false } = {}) {
  return !dockOpen;
}

/**
 * @returns {'sheet' | 'panel'}
 */
export function resolveDockLayout(
  viewportWidth,
  mobileBreakpoint = MESSENGER_MOBILE_BREAKPOINT,
) {
  return viewportWidth < mobileBreakpoint ? 'sheet' : 'panel';
}

/** At most one attention pulse per session while the dock stays closed. */
export function shouldPulseLauncher({
  dockOpen = false,
  hasPulsedThisSession = false,
} = {}) {
  return !dockOpen && !hasPulsedThisSession;
}

/** Same key shape ChatPanel uses for guest name/email restore. */
export function guestContactStorageKey(helperId, businessId) {
  return `oxs:guest-contact:${helperId}:${businessId ?? 'personal'}`;
}

export function isValidGuestEmail(email) {
  const value = String(email || '').trim();
  if (!value) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function canContinueAsGuest({ name = '', email = '' } = {}) {
  return Boolean(String(name).trim()) && isValidGuestEmail(email);
}

export function readGuestContact(helperId, businessId, storage = globalThis.sessionStorage) {
  try {
    const raw = storage?.getItem?.(guestContactStorageKey(helperId, businessId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const name = String(parsed?.name || '').trim();
    const email = String(parsed?.email || '').trim();
    if (!name || !isValidGuestEmail(email)) return null;
    return { name, email };
  } catch {
    return null;
  }
}

export function writeGuestContact(
  helperId,
  businessId,
  { name, email },
  storage = globalThis.sessionStorage,
) {
  const payload = {
    name: String(name || '').trim(),
    email: String(email || '').trim(),
  };
  if (!canContinueAsGuest(payload)) return false;
  try {
    storage?.setItem?.(
      guestContactStorageKey(helperId, businessId),
      JSON.stringify(payload),
    );
    return true;
  } catch {
    return false;
  }
}


/** Keep only non-secret pending challenge metadata, never either emailed code. */
function guestPendingKey(helperId, businessId) {
  return `oxs:guest-pending:${helperId}:${businessId ?? 'personal'}`;
}

export function readGuestPendingChallenge(helperId, businessId, storage = globalThis.sessionStorage) {
  try {
    const key = guestPendingKey(helperId, businessId);
    const record = JSON.parse(storage?.getItem?.(key) || 'null');
    const contact = readGuestContact(helperId, businessId, storage);
    if (!record?.sessionId || !contact || contact.email !== record.email ||
        !Number.isFinite(record.expiresAt) || record.expiresAt <= Date.now()) {
      storage?.removeItem?.(key);
      return null;
    }
    return {
      sessionId: String(record.sessionId),
      emailMasked: String(record.emailMasked || ''),
      accessCodeRequired: Boolean(record.accessCodeRequired),
      historyExpired: Boolean(record.historyExpired),
      resendAt: Number(record.resendAt) || 0,
    };
  } catch { return null; }
}

export function writeGuestPendingChallenge(helperId, businessId, data, storage = globalThis.sessionStorage) {
  try {
    const {sessionId, email, emailMasked, accessCodeRequired, historyExpired, resendAt, expiresInSeconds} = data;
    const ttl = Number(expiresInSeconds);
    if (!sessionId || !isValidGuestEmail(email) || !Number.isFinite(ttl) || ttl <= 0) return false;
    storage?.setItem?.(guestPendingKey(helperId, businessId), JSON.stringify({
      sessionId, email, emailMasked, accessCodeRequired, historyExpired, resendAt,
      expiresAt: Date.now() + Math.min(ttl, 900) * 1000,
    }));
    return true;
  } catch { return false; }
}

export function clearGuestPendingChallenge(helperId, businessId, storage = globalThis.sessionStorage) {
  try { storage?.removeItem?.(guestPendingKey(helperId, businessId)); } catch { /* ignore */ }
}

/** Session key for verified guest token bound to a helper/business profile. */
export function guestVerifiedStorageKey(helperId, businessId) {
  return `oxs:guest-verified:${helperId}:${businessId ?? 'personal'}`;
}

export function readGuestVerifiedSession(
  helperId,
  businessId,
  storage = globalThis.sessionStorage,
) {
  try {
    const raw = storage?.getItem?.(guestVerifiedStorageKey(helperId, businessId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const guestToken = String(parsed?.guestToken || '').trim();
    const sessionId = String(parsed?.sessionId || '').trim();
    const email = String(parsed?.email || '').trim();
    const name = String(parsed?.name || '').trim();
    const expiresAt = Number(parsed?.expiresAt || 0);
    if (!guestToken || !sessionId) return null;
    if (expiresAt && Date.now() > expiresAt) {
      storage?.removeItem?.(guestVerifiedStorageKey(helperId, businessId));
      return null;
    }
    return {
      guestToken,
      sessionId,
      email,
      name,
      helperId: parsed?.helperId || helperId,
      businessId: parsed?.businessId ?? businessId ?? null,
      providerOnline: Boolean(parsed?.providerOnline),
      expiresAt: expiresAt || null,
    };
  } catch {
    return null;
  }
}

export function writeGuestVerifiedSession(
  helperId,
  businessId,
  payload,
  storage = globalThis.sessionStorage,
) {
  const guestToken = String(payload?.guestToken || '').trim();
  const sessionId = String(payload?.sessionId || '').trim();
  if (!guestToken || !sessionId) return false;
  const expiresInSeconds = Number(payload?.expiresInSeconds || 24 * 3600);
  const record = {
    guestToken,
    sessionId,
    email: String(payload?.email || '').trim(),
    name: String(payload?.name || '').trim(),
    helperId: payload?.helperId || helperId,
    businessId: payload?.businessId ?? businessId ?? null,
    providerOnline: Boolean(payload?.providerOnline),
    expiresAt: Date.now() + expiresInSeconds * 1000,
  };
  try {
    storage?.setItem?.(
      guestVerifiedStorageKey(helperId, businessId),
      JSON.stringify(record),
    );
    return true;
  } catch {
    return false;
  }
}

export function clearGuestVerifiedSession(
  helperId,
  businessId,
  storage = globalThis.sessionStorage,
) {
  try {
    storage?.removeItem?.(guestVerifiedStorageKey(helperId, businessId));
  } catch {
    /* ignore */
  }
}

/**
 * Gate until guest is email-verified for this profile.
 * @returns {'closed' | 'guest_gate' | 'guest_otp' | 'thread'}
 */
export function getMessengerPhaseWithVerification({
  dockOpen = false,
  isAuthenticated = false,
  guestContactSaved = false,
  guestVerified = false,
  allowGuestContact = true,
  otpPending = false,
} = {}) {
  if (!dockOpen) return 'closed';
  if (isAuthenticated) return 'thread';
  if (!allowGuestContact) return 'thread';
  if (guestVerified) return 'thread';
  if (otpPending || guestContactSaved) return 'guest_otp';
  return 'guest_gate';
}

/**
 * Whether a verified profile guest should open Socket.IO /chat.
 * Keeps JWT useSocket() path untouched (guests never share that singleton).
 */
export function shouldConnectGuestProfileChatSocket({
  enabled = true,
  isGuest = false,
  guestToken = '',
  guestSessionId = '',
  expiresAt = null,
  now = Date.now(),
} = {}) {
  if (!enabled || !isGuest) return false;
  if (!String(guestToken || '').trim() || !String(guestSessionId || '').trim()) {
    return false;
  }
  if (expiresAt != null && Number(expiresAt) > 0 && now > Number(expiresAt)) {
    return false;
  }
  return true;
}

/** Normalize only usable attachment links and metadata (never expose a raw storage key). */
function normalizeGuestAttachments(items, messageId) {
  return (Array.isArray(items) ? items : []).flatMap((item, index) => {
    const url = typeof item?.url === 'string' ? item.url : '';
    if (!/^https?:\/\//i.test(url) && !/^data:(?:image\/(?:png|jpeg|gif|webp)|audio\/[a-z0-9.+-]+|application\/(?:pdf|octet-stream));base64,/i.test(url)) return [];
    const mime = String(item.type || item.mimeType || '');
    const name = String(item.filename || item.name || 'Attachment');
    return [{ id: `${messageId}-attachment-${index}`, url, name,
      type: mime.startsWith('image/') ? 'image' : mime === 'application/pdf' ? 'document' : 'other',
      ...(Number.isFinite(Number(item.size)) && Number(item.size) > 0 ? { size: Number(item.size) } : {}) }];
  });
}

/**
 * Map guest_chat:message / profile_chat:new_message payloads into a timeline message.
 * Skips guest-authored echoes (guest UI already appended those from HTTP send).
 * @returns {null | { id: string, itemType: 'message', authorType: string, content: string, timestamp: string, sender_name?: string, quoteStatus?: string, quoteKind?: string, quoteId?: string }}
 */
export function normalizeGuestLiveSocketMessage(payload, eventName = '') {
  if (!payload || typeof payload !== 'object') return null;

  const event = String(eventName || '');
  const isGuestChatEvent =
    event === 'guest_chat:message' ||
    payload.messageId != null ||
    payload.senderType != null;

  if (isGuestChatEvent && event !== 'profile_chat:new_message') {
    const senderType = String(payload.senderType || payload.sender_type || '').toLowerCase();
    if (senderType === 'guest') return null;
    const content = String(payload.message || payload.content || '').trim();
    const id = String(payload.messageId || payload.id || `guest-live-${Date.now()}`);
    const attachments = normalizeGuestAttachments(payload.attachments, id);
    if (!content && !attachments.length) return null;
    const authorType =
      senderType === 'system' || senderType === 'system_ai' || senderType === 'ai'
        ? 'helper_ai'
        : 'helper_human';
    return {
      id,
      ...(attachments.length ? { attachments } : {}),
      itemType: 'message',
      authorType,
      content,
      timestamp: String(payload.createdAt || payload.created_at || new Date().toISOString()),
      sender_name: payload.senderName || payload.sender_name || undefined,
    };
  }

  // profile_chat:new_message (and overlapping shapes)
  const msg = payload.message && typeof payload.message === 'object' ? payload.message : null;
  const senderType = String(
    msg?.sender_type || msg?.senderType || payload.sender_type || payload.senderType || '',
  ).toLowerCase();
  if (senderType === 'guest') return null;

  const content = String(
    msg?.content || msg?.message || payload.content || (typeof payload.message === 'string' ? payload.message : ''),
  ).trim();
  const id = String(msg?.id || payload.messageId || payload.id || `guest-live-${Date.now()}`);
  const attachments = normalizeGuestAttachments(msg?.attachments || payload.attachments, id);
  if (!content && !attachments.length) return null;

  // Guest-inquiry broadcasts to helpers often lack helper sender_type; ignore those
  // unless this is clearly a provider/system reply for this guest session.
  if (payload.guestInquiry && !senderType && !msg?.id && !payload.messageId) {
    return null;
  }

  const authorType =
    senderType === 'system' || senderType === 'system_ai' || senderType === 'ai'
      ? 'helper_ai'
      : 'helper_human';

  return {
    id,
    ...(attachments.length ? { attachments } : {}),
    itemType: 'message',
    authorType,
    content,
    timestamp: String(
      msg?.created_at ||
        msg?.createdAt ||
        payload.createdAt ||
        payload.created_at ||
        new Date().toISOString(),
    ),
    sender_name:
      msg?.sender_name ||
      msg?.senderName ||
      payload.senderName ||
      payload.sender_name ||
      undefined,
    // D-1633: keep the live quote-event meta so the dock bubble renderer
    // can show a system event line for the label-only socket echo.
    quoteStatus: msg?.quoteStatus || payload?.quoteStatus || undefined,
    quoteKind: msg?.quoteKind || payload?.quoteKind || undefined,
    quoteId: msg?.quoteId || payload?.quoteId || undefined,
  };
}

/**
 * True when an incoming live message should append (same id or identical recent body).
 */
export function shouldAppendGuestLiveMessage(timeline, incoming) {
  if (!incoming?.id || (!incoming?.content && !incoming?.attachments?.length)) return false;
  const items = Array.isArray(timeline) ? timeline : [];
  if (items.some((item) => item?.itemType === 'message' && String(item.id) === String(incoming.id))) {
    return false;
  }
  // Distinct attachment messages must not be deduped merely by caption or empty body.
  if (incoming.attachments?.length) return true;
  const incomingTs = Date.parse(incoming.timestamp || '') || 0;
  const duplicate = items.some((item) => {
    if (item?.itemType !== 'message') return false;
    if (String(item.content || '') !== String(incoming.content)) return false;
    if (item.authorType === 'user') return false;
    const itemTs = Date.parse(item.timestamp || '') || 0;
    if (!incomingTs || !itemTs) return true;
    return Math.abs(incomingTs - itemTs) < 15_000;
  });
  return !duplicate;
}

/** Merge authoritative guest history without dropping drafts, local AI events
 * or new socket messages. Reconcile an own optimistic send by its durable
 * client id; identical text from distinct server rows is not a duplicate. */
export function mergeGuestHistory(timeline, history) {
  const merged = Array.isArray(timeline) ? [...timeline] : [];
  const knownAuthors = new Set(['user', 'helper_human', 'helper_ai']);
  for (const row of Array.isArray(history) ? history : []) {
    if (!row || row.itemType !== 'message' || !String(row.id ?? '').trim()
      || !knownAuthors.has(row.authorType) || typeof row.content !== 'string'
      || !Number.isFinite(Date.parse(row.timestamp))) continue;
    const id = String(row.id);
    const clientMessageId = row.authorType === 'user' && row.clientMessageId ? String(row.clientMessageId) : undefined;
    const serverMessage = {
      id, itemType: 'message', authorType: row.authorType, content: row.content,
      timestamp: row.timestamp,
      ...(Array.isArray(row.attachments) ? { attachments: normalizeGuestAttachments(row.attachments, id) } : {}),
      ...(typeof row.sender_name === 'string' ? { sender_name: row.sender_name } : {}),
      ...(clientMessageId ? { clientMessageId } : {}),
      ...(row.authorType === 'user' ? { deliveryStatus: 'delivered' } : {}),
    };
    const index = merged.findIndex(item => item?.itemType === 'message'
      && (String(item.id) === id || (clientMessageId && item.authorType === 'user'
        && String(item.clientMessageId || '') === clientMessageId)));
    if (index === -1) merged.push(serverMessage);
    else merged[index] = { ...merged[index], ...serverMessage };
  }
  const seen = new Set();
  return merged.filter(item => {
    if (item?.itemType !== 'message') return true;
    const id = String(item.id);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }).sort((a, b) => (Date.parse(a.timestamp || '') || 0) - (Date.parse(b.timestamp || '') || 0));
}

const PRIMARY_MESSAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** True for durable rows from the primary `messages` table (not local optimistic ids). */
export function isPrimaryServerMessageId(id) {
  return PRIMARY_MESSAGE_ID.test(String(id || '').trim());
}

/** Map one GET /messages/conversations row onto the dock timeline shape. */
export function mapPrimaryConversationMessage(row, viewerId) {
  if (!row || row.id == null) return null;
  const senderId = row.sender_id != null ? String(row.sender_id) : '';
  const viewer = viewerId != null ? String(viewerId) : '';
  const authorType = senderId && viewer && senderId === viewer ? 'user' : 'helper_human';
  return {
    id: String(row.id),
    itemType: 'message',
    authorType,
    content: String(row.content || ''),
    timestamp: String(row.created_at || row.createdAt || new Date().toISOString()),
    ...(row.sender_name ? { sender_name: row.sender_name } : {}),
    ...(row.client_message_id ? { clientMessageId: String(row.client_message_id) } : {}),
    ...(authorType === 'user' ? { deliveryStatus: 'delivered' } : {}),
    ...(row.is_read != null ? { isRead: Boolean(row.is_read) } : {}),
  };
}

/**
 * Merge authoritative conversation pages into a mixed timeline (system
 * events, booking markers, messages). Chronological sort keeps one scroll
 * truth with the inbox contract (D-1546 / D-3110).
 */
export function mergeConversationHistory(timeline, rows, viewerId) {
  const merged = Array.isArray(timeline) ? [...timeline] : [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const msg = mapPrimaryConversationMessage(row, viewerId);
    if (!msg) continue;
    const index = merged.findIndex((item) => item?.itemType === 'message'
      && (String(item.id) === msg.id
        || (msg.clientMessageId && item.authorType === 'user'
          && String(item.clientMessageId || '') === msg.clientMessageId)));
    if (index === -1) merged.push(msg);
    else merged[index] = { ...merged[index], ...msg };
  }
  const seen = new Set();
  return merged.filter((item) => {
    if (item?.itemType !== 'message') return true;
    const id = String(item.id);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }).sort((a, b) => (Date.parse(a.timestamp || '') || 0) - (Date.parse(b.timestamp || '') || 0));
}

/** Offset for `order=desc` pagination: count durable server message rows already shown. */
export function countPrimaryConversationMessageOffset(timeline) {
  return (Array.isArray(timeline) ? timeline : []).filter(
    (item) => item?.itemType === 'message' && isPrimaryServerMessageId(item.id),
  ).length;
}
