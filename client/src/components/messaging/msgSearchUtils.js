// Pure helpers for message search (slice G, items 61-70). No React, no
// network: unit-tested with node:test in client/scripts/msgSearch.test.mjs.

const MESSAGE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$|^[1-9][0-9]*$/i;

// Deep-link scheme shared with slice B (item 64): #msg-<messageId>, and the
// thread renders the bubble with DOM id msg-<messageId>.
export function buildMessageHash(messageId) {
  if (messageId === undefined || messageId === null || String(messageId).trim() === '') return '';
  return `#msg-${String(messageId)}`;
}

export function parseMessageHash(hash) {
  if (!hash || typeof hash !== 'string') return null;
  const cleaned = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!cleaned.startsWith('msg-')) return null;
  const id = cleaned.slice(4);
  if (!id || !MESSAGE_ID_PATTERN.test(id)) return null;
  return id;
}

// Case-insensitive substring match over already-loaded thread messages.
// Returns the matching message ids in chronological order.
export function findInThreadMatches(messages, query) {
  const needle = String(query || '').trim().toLowerCase();
  if (!needle || !Array.isArray(messages)) return [];
  return messages
    .filter((msg) => String(msg?.content || '').toLowerCase().includes(needle))
    .map((msg) => msg.id);
}

// D-2414: one conversation-query truth for active and archived lists.
// Advanced search narrows by server content; the query text itself is the
// same workspace query everywhere, never a second private string.
export function conversationMatchesQuery(conv, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  return [
    conv?.other_user_name,
    conv?.conversation_business_name,
    conv?.helper_business_name,
    conv?.job_title,
    conv?.last_message,
    conv?.guest_email,
  ].filter(Boolean).join(' ').toLowerCase().includes(q);
}

// Split text into [{ text, match }] parts around every case-insensitive
// occurrence of query, for <mark> rendering in search snippets.
export function splitHighlight(text, query) {
  const source = String(text || '');
  const needle = String(query || '').trim();
  if (!needle) return [{ text: source, match: false }];
  const lower = source.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const parts = [];
  let from = 0;
  let at = lower.indexOf(lowerNeedle, from);
  while (at !== -1) {
    if (at > from) parts.push({ text: source.slice(from, at), match: false });
    parts.push({ text: source.slice(at, at + needle.length), match: true });
    from = at + needle.length;
    at = lower.indexOf(lowerNeedle, from);
  }
  if (from < source.length) parts.push({ text: source.slice(from), match: false });
  return parts.length ? parts : [{ text: source, match: false }];
}

// Wrap-around step for prev/next match navigation.
export function stepMatchIndex(current, total, direction = 1) {
  if (!total) return -1;
  if (current < 0 || current >= total) return direction > 0 ? 0 : total - 1;
  return (current + direction + total) % total;
}

// Keyboard shortcuts (item 70). Pure decision function so the hook stays
// thin: Ctrl/Cmd+K always focuses the conversation search; Ctrl/Cmd+F
// opens in-thread search only when a thread is open, so browser find keeps
// working everywhere else. D-1522.
export function resolveMessageShortcut(event, { threadOpen = false } = {}) {
  if (!event || !(event.ctrlKey || event.metaKey)) return null;
  const key = String(event.key || '').toLowerCase();
  if (key === 'k') return 'list';
  if (key === 'f' && threadOpen) return 'thread';
  return null;
}

// Build the query params for GET /messages/search and
// GET /messages/search/conversations, omitting empty values so the server
// sees a clean filter set.
export function buildGlobalSearchParams({
  q = '',
  dateFrom = '',
  dateTo = '',
  sender = 'all',
  hasAttachment = false,
  hasFiles = false,
  needsAttention = false,
  limit = 25,
  offset = 0,
} = {}) {
  const params = {};
  const query = String(q || '').trim();
  if (query) params.q = query;
  if (dateFrom) params.date_from = dateFrom;
  if (dateTo) params.date_to = dateTo;
  if (sender && sender !== 'all') params.sender = sender;
  if (hasAttachment) params.has_attachment = 'true';
  if (hasFiles) params.has_files = 'true';
  if (needsAttention) params.needs_attention = 'true';
  if (limit) params.limit = limit;
  if (offset) params.offset = offset;
  return params;
}

// True when the list search has anything to send to the server: a term or
// at least one filter.
export function hasActiveSearch({ q = '', dateFrom = '', dateTo = '', sender = 'all', hasAttachment = false, hasFiles = false, needsAttention = false } = {}) {
  return Boolean(
    String(q || '').trim()
    || dateFrom || dateTo
    || (sender && sender !== 'all')
    || hasAttachment || hasFiles || needsAttention,
  );
}

// Normalise a saved-search row back into search state.
export function savedSearchToState(saved) {
  if (!saved) return null;
  const filters = saved.filters && typeof saved.filters === 'object' ? saved.filters : {};
  return {
    q: String(saved.query || ''),
    dateFrom: String(filters.dateFrom || ''),
    dateTo: String(filters.dateTo || ''),
    sender: ['all', 'me', 'other'].includes(filters.sender) ? filters.sender : 'all',
    hasAttachment: Boolean(filters.hasAttachment),
    hasFiles: Boolean(filters.hasFiles),
    needsAttention: Boolean(filters.needsAttention),
  };
}

// A short label for a saved search in the picker: its name, or the query.
export function savedSearchLabel(saved) {
  if (!saved) return '';
  if (saved.name) return String(saved.name);
  return String(saved.query || '');
}
