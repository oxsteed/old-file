// Pure helpers for the AI support widget (SupportWidget.jsx). Kept free of
// React and browser globals so they can be unit-tested with node --test.

// Keep in sync with MAX_IMAGE_BYTES in server/constants/supportChatLimits.js.
export const SUPPORT_CHAT_MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/**
 * i18n key for a failed /chat/message send. A 413 means the body (usually the
 * attached image) was too large and a 429 means the user hit the rate limit;
 * both are actionable, so each gets its own copy.
 */
export function sendErrorMessageKey(err) {
  const status = err?.response?.status;
  if (status === 413) return 'supportWidget.requestTooLarge';
  if (status === 429) return 'supportWidget.rateLimited';
  return 'supportWidget.errorMessage';
}

/**
 * Retry plan for a failed send. The failed user message is still in the
 * list (followed by the error bubble), so a retry drops only the error and
 * re-sends that same message, image included, instead of appending a copy.
 * Returns null when the last message is not a retryable error.
 */
export function prepareRetry(messages) {
  if (!Array.isArray(messages) || messages.length < 2) return null;
  const last = messages[messages.length - 1];
  if (!last?.isError) return null;
  const base = messages.slice(0, -1);
  const failedUser = base[base.length - 1];
  if (!failedUser || failedUser.role !== 'user') return null;
  return { base, failedUser };
}

/**
 * Ticket number for display inside translated copy. First-strong isolates
 * keep "#1234" intact inside Arabic (RTL) sentences.
 */
export function formatTicketNumberForCopy(ticketNumber) {
  if (ticketNumber === undefined || ticketNumber === null || ticketNumber === '') return '';
  return `\u2068#${String(ticketNumber)}\u2069`;
}

/**
 * True when the key event's target (or, failing that, the focused element)
 * is inside the widget panel.
 */
export function isFocusInside(panel, target, activeElement = globalThis.document?.activeElement) {
  if (!panel || typeof panel.contains !== 'function') return false;
  const node = target && target !== globalThis.document?.body ? target : activeElement;
  return Boolean(node) && panel.contains(node);
}

/** Item 12: the support conversation also lives at a full-page route. */
export const SUPPORT_CHAT_PATH = '/support/chat';

export function isSupportChatPath(pathname) {
  return pathname === SUPPORT_CHAT_PATH || pathname === `${SUPPORT_CHAT_PATH}/`;
}

/**
 * Where the full page's back control goes: the page the panel was expanded
 * from when it is a same-site path, otherwise home. Anything else (absolute
 * URLs, protocol-relative URLs, non-strings, the chat page itself) falls
 * back so a crafted history state can never send the user off-site.
 */
export function supportChatBackTarget(state) {
  const from = state?.from;
  if (typeof from !== 'string') return '/';
  if (!from.startsWith('/') || from.startsWith('//') || from.includes('\\')) return '/';
  if (isSupportChatPath(from.split(/[?#]/)[0])) return '/';
  return from;
}

/**
 * Item 12 continuity guard: expanding to the full page (or going back)
 * unmounts the current surface. While a reply or an escalation is in
 * flight that would strand the answer on an unmounted component, so the
 * surface switch waits until the request settles.
 */
export function canLeaveSupportSurface({ loading = false, escalating = false } = {}) {
  return !loading && !escalating;
}

function supportMessageKey(message) {
  if (!message || typeof message !== 'object') return null;
  if (typeof message.replyId === 'string' && message.replyId) return `reply:${message.replyId}`;
  return [message.role || '', message.ts || '', message.content || '', message.handoff ? 'handoff' : '', message.isError ? 'error' : ''].join('|');
}

/**
 * Append an incoming message unless the same message is already present.
 * Identity is the server reply id when there is one, otherwise the
 * role/timestamp/content triple the message was created with. This lets
 * a reply that lands after its surface unmounted merge into whichever
 * surface is mounted now, exactly once.
 */
export function mergeIncomingSupportMessage(messages, incoming) {
  const list = Array.isArray(messages) ? messages : [];
  const key = supportMessageKey(incoming);
  if (!key) return list;
  if (list.some((m) => supportMessageKey(m) === key)) return list;
  return [...list, incoming];
}

/**
 * D-3122: one door for where the floating support launcher must not render.
 * Support surfaces carry their own composer, ticket reply, or agent tools,
 * so the floating panel overlapped content and composers there (live
 * audit). The same holds for media, messages, and merchant operator
 * surfaces, which carry their own support door. App.jsx is the only
 * caller; keep every suppression here so a new support route is covered
 * by the prefix, not by remembering another exact path.
 */
export function isSupportWidgetSuppressedPath(pathname) {
  const p = String(pathname || '');
  return p === '/' // Emile override 2026-12-24: bypass the D-3122 gate on the homepage; the approved mockup has no floating pill there and the footer carries the support door
    || /^\/checkout(?:\/|$)/.test(p) // D-3163: focused payment flow; launcher covered promo helper
    || /^\/support(?:\/|$)/.test(p)
    || /^\/direct\/support(?:\/|$)/.test(p)
    || /^\/restaurants\/(?:merchant\/support|support\/cases)(?:\/|$)/.test(p)
    || /^\/media(?:\/|$)/.test(p)
    || /^\/(?:messages|helper\/messages)(?:\/|$)/.test(p)
    || /^\/business\/[^/]+\/workspace\/messages(?:\/|$)/.test(p)
    || /^\/restaurants\/merchant(?:\/|$)/.test(p)
    || /^\/restaurants\/(?:kitchen|queue|kiosk|runner|inventory|pos|screens|support)\//.test(p)
    || /^\/restaurants\/[^/]+\/(?:portal|credit-reconciliation)(?:\/|$)/.test(p);
}
