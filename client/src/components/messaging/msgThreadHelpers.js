/**
 * Pure thread-reading helpers for the message page (slice B, items 11-20).
 * No React, no I/O: covered by msgThreadHelpers.test.mjs via node --test.
 */

import { stripQuoteMarkers } from '../helperProfile/chat/messengerQuotes.js';

/**
 * D-2409: one chronological truth for every thread surface. Server pages
 * arrive newest-first for pagination; rendering state is always
 * oldest-to-newest so the newest message anchors at the bottom.
 */
export function sortMessagesChronologically(messages) {
  return [...(Array.isArray(messages) ? messages : [])].sort((a, b) => {
    const at = new Date(a?.created_at || 0).getTime();
    const bt = new Date(b?.created_at || 0).getTime();
    if (at !== bt) return at - bt;
    return String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
  });
}

/** Local calendar day key (YYYY-MM-DD) for a timestamp. */
export function dayKeyOf(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function isSameDay(a, b) {
  return dayKeyOf(a) === dayKeyOf(b);
}

/** Today / yesterday flags for a day, relative to `now` (default: today). */
export function describeDay(value, now = new Date()) {
  const key = dayKeyOf(value);
  return {
    dayKey: key,
    date: new Date(value),
    isToday: key === dayKeyOf(now),
    isYesterday: key === dayKeyOf(new Date(now).getTime() - 24 * 60 * 60 * 1000),
  };
}

/**
 * Build the ordered render blocks for a thread: date separators, the
 * "New messages" divider at the first unread message, and consecutive
 * same-sender groups (D-1470: a group breaks on sender change or day
 * change; the avatar and sender name render once per group).
 *
 * Returns items of:
 *   { kind: 'date', ...describeDay(date) }
 *   { kind: 'unread', count }
 *   { kind: 'group', senderId, messages }
 */
export function buildThreadBlocks(messages, { viewerId = null, now = new Date() } = {}) {
  const list = sortMessagesChronologically(messages);
  const blocks = [];
  let currentGroup = null;
  let currentDayKey = null;
  let unreadInserted = false;

  const firstUnreadIndex = list.findIndex((msg) => msg?.is_first_unread);
  const unreadCount = firstUnreadIndex === -1
    ? 0
    : list.slice(firstUnreadIndex).filter((msg) => String(msg?.sender_id) !== String(viewerId)).length;

  for (const msg of list) {
    if (!msg) continue;
    const key = dayKeyOf(msg.created_at);
    if (key && key !== currentDayKey) {
      currentDayKey = key;
      currentGroup = null;
      blocks.push({ kind: 'date', ...describeDay(msg.created_at, now) });
    }
    if (!unreadInserted && msg.is_first_unread) {
      unreadInserted = true;
      currentGroup = null;
      blocks.push({ kind: 'unread', count: unreadCount });
    }
    if (!currentGroup || String(currentGroup.senderId) !== String(msg.sender_id)) {
      currentGroup = { kind: 'group', senderId: msg.sender_id, messages: [] };
      blocks.push(currentGroup);
    }
    currentGroup.messages.push(msg);
  }
  return blocks;
}

/** Days present in the loaded thread, for the jump-to-date control (D-1472). */
export function threadDateOptions(messages, now = new Date()) {
  const seen = new Map();
  for (const msg of sortMessagesChronologically(messages)) {
    const key = dayKeyOf(msg?.created_at);
    if (!key || seen.has(key)) continue;
    seen.set(key, { kind: 'date', ...describeDay(msg.created_at, now) });
  }
  return [...seen.values()];
}

/**
 * Per-message read receipt for an own message (D-1465).
 * Sending (optimistic) -> Sent (stored) -> Delivered (recipient fetched)
 * -> Seen (recipient read, with time). Returns null for inbound messages.
 * lastReadAt is the live socket `messages:read` timestamp: when the other
 * side reads while this thread is open, the stored rows have not been
 * refetched yet, so a read at or after the message counts as Seen.
 */
export function receiptForMessage(msg, { viewerId = null, lastReadAt = null } = {}) {
  if (!msg) return null;
  if (viewerId !== null && String(msg.sender_id) !== String(viewerId)) return null;
  if (msg._pending) return { status: 'sending', time: null };
  if (msg._failed) return { status: 'failed', time: null };
  if (msg.is_read) return { status: 'seen', time: msg.read_at || null };
  if (lastReadAt && new Date(lastReadAt).getTime() >= new Date(msg.created_at).getTime()) {
    return { status: 'seen', time: lastReadAt };
  }
  if (msg.delivered_at) return { status: 'delivered', time: msg.delivered_at };
  return { status: 'sent', time: null };
}

/** Deep-link scheme shared with slice H: `#msg-<messageId>`. */
export function messageDomId(messageId) {
  return `msg-${messageId}`;
}

/**
 * Slice H verification (D-1638/D-1639): the i18n label for a receipt
 * (Seen with time -> seenAt, Seen -> seen, Delivered -> deliveredAt,
 * Sending -> sending, anything else -> sent). Since the 2026-12-25
 * context-menu cleanup the thread renders these labels as visible text
 * only for Seen; Sent and Delivered render as check icons with this
 * label as their aria-label. Pure so the delivered state is testable
 * without a DOM harness: a delivered-not-yet-read message maps to
 * 'msgThread.deliveredAt' with its delivered_at time, and Seen wins
 * when the message was read.
 */
export function receiptLabelKey(receipt) {
  if (!receipt) return null;
  if (receipt.status === 'seen') {
    return receipt.time
      ? { key: 'msgThread.seenAt', time: receipt.time }
      : { key: 'msgThread.seen', time: null };
  }
  if (receipt.status === 'delivered') return { key: 'msgThread.deliveredAt', time: receipt.time || null };
  if (receipt.status === 'sending') return { key: 'msgThread.sending', time: null };
  return { key: 'msgThread.sent', time: null };
}

export function parseMessageHash(hash) {
  if (typeof hash !== 'string') return null;
  const match = hash.match(/^#msg-(.+)$/);
  if (!match) return null;
  const id = match[1].trim();
  return id ? id : null;
}

/** Short plain-text snippet for a reply quote or a starred row. */
export function quoteSnippet(text, maxLength = 120) {
  if (typeof text !== 'string') return '';
  // D-1633: a snippet of a quote-status message must show its label, never
  // the raw [quote_status:...] marker or quote id.
  const clean = stripQuoteMarkers(text).replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength - 1).trimEnd()}…`;
}

/**
 * Resolve the quote to show above a reply: the server-provided reply_to
 * object wins; otherwise fall back to the original in the loaded list;
 * a deleted original yields a deleted marker (D-1466).
 */
export function resolveReplyQuote(msg, messages = []) {
  if (!msg?.reply_to_message_id) return null;
  const serverQuote = msg.reply_to;
  if (serverQuote && !serverQuote.deleted) {
    return {
      id: serverQuote.id,
      content: serverQuote.content,
      senderId: serverQuote.sender_id,
      senderName: serverQuote.sender_name,
      deleted: false,
    };
  }
  if (serverQuote?.deleted) {
    return { id: msg.reply_to_message_id, content: '', senderId: null, senderName: '', deleted: true };
  }
  const original = (Array.isArray(messages) ? messages : [])
    .find((item) => String(item?.id) === String(msg.reply_to_message_id));
  if (!original) return null;
  return {
    id: original.id,
    content: original.content,
    senderId: original.sender_id,
    senderName: original.sender_name || '',
    deleted: false,
  };
}

/**
 * D-1635: header Pay action for an accepted quote with an unpaid balance.
 * The money-context quotes array is newest-first per kind (helper quotes
 * then business quotes); the first accepted/approved quote with
 * totalCents > amountPaidCents wins, and the amount is the remaining
 * balance, not the full total. Returns null when the viewer is not the
 * customer, when an unpaid payment request exists (D-1635 precedence:
 * the existing shortcut scrolls to the pending card and stays the only
 * Pay action in the header), or when no accepted quote has a balance.
 * Returns { quote, amountCents } or null.
 */
export function pickPayableQuote({ quotes = [], isCustomer = false, unpaidPaymentRequest = null } = {}) {
  if (!isCustomer || unpaidPaymentRequest) return null;
  const list = Array.isArray(quotes) ? quotes : [];
  const quote = list.find((item) => /^[A-Z]{3}$/.test(item?.currency || '') && ['accepted', 'approved'].includes(String(item?.status || '').toLowerCase())
    && Number(item?.totalCents || 0) - Number(item?.amountPaidCents || 0) > 0);
  if (!quote) return null;
  return {
    quote,
    amountCents: Number(quote.totalCents || 0) - Number(quote.amountPaidCents || 0),
  };
}

/**
 * D-1636: header Verified badge condition (gap a). The trust endpoint's
 * otherVerified wins when present; otherwise fall back to the chat hook's
 * otherVerified. Same rule the thread already rendered inline.
 */
export function resolveVerifiedCounterpart(trust, otherVerified) {
  return Boolean(trust?.otherVerified ?? otherVerified);
}


/** Socket payloads carry a shared aggregate; each viewer's pressed state is
 * derived from their own ID, not the actor who initiated the mutation. */
export function reactionsForViewer(rows, viewerId) {
  return (Array.isArray(rows) ? rows : []).map(row => {
    const users = (Array.isArray(row.users) ? row.users : []).map(user =>
      typeof user === 'object' && user !== null ? user : { user_id: user });
    return { ...row, users, user_reacted: users.some(user => viewerId != null
      && String(user.user_id) === String(viewerId)) };
  });
}

/** A filled latest-page response is authoritative only from its oldest row
 * onward. Loaded older pages are outside that window, not deleted messages. */
export function olderLoadedMessageIds(previous, latest, pageSize = 50) {
  if (!Array.isArray(latest) || latest.length < pageSize) return new Set();
  const oldest = sortMessagesChronologically(latest)[0];
  const cutoff = Date.parse(oldest?.created_at || '');
  if (!Number.isFinite(cutoff)) return new Set();
  const boundaryId = String(oldest.id);
  return new Set((Array.isArray(previous) ? previous : []).filter(m => {
    const time = Date.parse(m.created_at || '');
    return Number.isFinite(time) && (time < cutoff || (time === cutoff && String(m.id) < boundaryId));
  }).map(m=>m.id));
}
