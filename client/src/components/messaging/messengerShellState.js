/**
 * Pure helpers for Shared Messenger Shell layout decisions (unit-tested).
 */

import { draftStorageKey, loadMessageDraft } from '../../utils/messageDrafts.js';
import { stripQuoteMarkers } from '../helperProfile/chat/messengerQuotes.js';

/** Build the available actions; moderation is presented in the overflow menu. */
export function buildMessageActionItems({ canEdit = false, canDelete = false, canModerate = false, canReply = false, canStar = false, showHistory = false, isStarred = false } = {}) {
  const items = [{ id: 'copy', kind: 'action' }];
  if (canReply) {
    items.push({ id: 'reply', kind: 'action' });
  }
  if (canStar) {
    items.push({ id: isStarred ? 'unstar' : 'star', kind: 'action' });
  }
  if (showHistory) {
    items.push({ id: 'history', kind: 'action' });
  }
  if (canModerate) {
    items.push(
      { id: 'sep-report', kind: 'sep' },
      { id: 'report', kind: 'action' },
      { id: 'sep-block', kind: 'sep' },
      { id: 'block', kind: 'action' },
    );
  }
  if (canEdit) {
    items.push({ id: 'sep-edit', kind: 'sep' }, { id: 'edit', kind: 'action' });
  }
  if (canDelete) {
    items.push({ id: 'sep-delete', kind: 'sep' }, { id: 'delete', kind: 'action' });
  }
  return items;
}

/** Visible common-action labels; separators are layout metadata, not text. */
export function formatMessageActionsLabel(items, labels) {
  return items
    .filter((item) => item.kind === 'action' && !['report', 'block'].includes(item.id))
    .map((item) => labels[item.id] || item.id)
    .join(' ');
}

/**
 * Provider tools belong in a single toolbar — never also mirrored in the thread header.
 */
export function shouldShowHeaderProviderChips({ role, hasProviderToolbar }) {
  if (role !== 'helper') return false;
  if (hasProviderToolbar) return false;
  return true;
}

/** Secondary thread controls retain visible text at all supported widths. */
export function resolveThreadHeaderSecondary({ translateEnabled }) {
  return {
    translateMode: 'labeled',
    advisorMode: 'labeled',
    translatePressed: Boolean(translateEnabled),
  };
}

/**
 * Page chrome: demote heavy stats when a thread is open or shell prefers compact.
 */
export function resolveShellChrome({ hasThread = false, compact = true } = {}) {
  return {
    showHeroStats: !hasThread && !compact,
    showSecondaryLinks: !hasThread,
    showCompactSummary: compact || hasThread,
    demotePageActions: true,
  };
}

export function conversationDisplayName(conv, fallback = 'Conversation') {
  if (!conv) return fallback;
  return (
    conv.other_user_name ||
    conv.customer_name ||
    conv.subject ||
    fallback
  );
}

export function conversationPreview(conv) {
  if (!conv) return '';
  // D-1633: the inbox row preview of a quote-status message shows its
  // label, never the raw [quote_status:...] marker or quote id.
  return stripQuoteMarkers(conv.last_message_preview || conv.last_message || '');
}

/**
 * Slice C (msg 29, D-1481): draft preview for a conversation list row.
 * Drafts live in localStorage under the same key useConversationChat
 * writes; an unsent draft wins the row preview so the user sees it at a
 * glance. Returns '' when there is no draft (or storage is unavailable).
 */
export function loadConversationDraftPreview({ userId, conversationId, businessId = null } = {}) {
  const key = draftStorageKey(userId, conversationId, businessId);
  return loadMessageDraft(key);
}

/** Short draft preview for a row; '' when there is no draft. */
export function formatDraftRowPreview(draftText, maxLength = 60) {
  const clean = (draftText || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

/**
 * Row preview: the draft wins over the last message when one exists.
 * Returns { text, isDraft } with text already truncated for the row.
 */
export function conversationRowPreview(conv, draftText) {
  const draft = formatDraftRowPreview(draftText);
  if (draft) return { text: draft, isDraft: true };
  return { text: conversationPreview(conv), isDraft: false };
}

/**
 * Slice J, item 96: optimistic list re-sort on send. The active
 * conversation jumps to the top the moment the user sends, before the
 * server round-trip or socket echo. Same shape as
 * applyIncomingConversationUpdate; returns null when the conversation is
 * not in the list so the caller can fall back to a full refetch.
 */
export function applySentConversationUpdate(conversations, conversationId, update = {}) {
  if (!Array.isArray(conversations)) return null;
  const id = String(conversationId);
  const index = conversations.findIndex((conv) => String(conv?.id) === id);
  if (index === -1) return null;
  const conv = conversations[index];
  const next = [...conversations];
  next[index] = {
    ...conv,
    last_message: update.lastMessage ?? conv.last_message,
    last_message_preview: update.lastMessage ?? conv.last_message_preview,
    last_message_at: update.lastMessageAt || new Date().toISOString(),
  };
  next.sort((a, b) => {
    const ta = new Date(a.last_message_at || a.created_at || 0).getTime();
    const tb = new Date(b.last_message_at || b.created_at || 0).getTime();
    return tb - ta;
  });
  return next;
}

/**
 * Targeted conversation-list update for incoming socket messages.
 * Updates the matching conversation's last-message snippet and timestamp,
 * then re-sorts newest-first. Returns null when the conversation is not in
 * the list so the caller can fall back to a full refetch (brand-new thread).
 *
 * Slice A (item 6, D-1458): pass `unreadDelta: 1` for an inbound message
 * the viewer has not read yet so the row's unread_count shows the real
 * number instead of a generic "New" badge. `lastMessageSenderId` plus
 * `viewerId` let the helper recompute the server's needs_reply flag.
 */
export function applyIncomingConversationUpdate(conversations, conversationId, update = {}) {
  if (!Array.isArray(conversations)) return null;
  const id = String(conversationId);
  const index = conversations.findIndex((conv) => String(conv?.id) === id);
  if (index === -1) return null;
  const conv = conversations[index];
  const next = [...conversations];
  const unreadCount = Math.max(0, (parseInt(conv.unread_count, 10) || 0) + (update.unreadDelta || 0));
  const earlier = Date.parse(update.lastMessageAt) < Date.parse(conv.last_message_at);
  const lastSenderId = earlier ? conv.last_message_sender_id : update.lastMessageSenderId ?? conv.last_message_sender_id;
  const isGuestRow = Boolean(conv.is_guest_inquiry || String(conv.id || '').startsWith('guest-'));
  next[index] = {
    ...conv,
    ...(!earlier && {
      last_message: update.lastMessage ?? conv.last_message,
      last_message_preview: update.lastMessage ?? conv.last_message_preview,
      last_message_at: update.lastMessageAt || conv.last_message_at,
      last_message_sender_id: lastSenderId,
    }),
    unread_count: unreadCount,
    // Guest rows carry no sender id; any unread guest message needs a reply.
    ...(update.viewerId != null
      ? { needs_reply: isGuestRow
        ? unreadCount > 0
        : (lastSenderId != null && unreadCount > 0 && String(lastSenderId) !== String(update.viewerId)) }
      : {}),
  };
  next.sort((a, b) => {
    const ta = new Date(a.last_message_at || a.created_at || 0).getTime();
    const tb = new Date(b.last_message_at || b.created_at || 0).getTime();
    return tb - ta;
  });
  return next;
}

/**
 * Classify a send/fetch failure into a terminal conversation state.
 * Returns 'blocked_by_user' when the viewer was blocked, 'recipient_inactive'
 * when the counterpart's account is gone, or null for ordinary failures
 * that keep the normal retry path.
 */
export function resolveSendErrorState(err) {
  const code = err?.response?.data?.code;
  if (code === 'blocked_by_user') return 'blocked_by_user';
  if (code === 'recipient_inactive') return 'recipient_inactive';
  // Dec 1 audit batch (C2, D-1158): an admin-blocked conversation (A8)
  // refuses writes with 409 conversation_blocked; it is a terminal state
  // with a customer-facing explanation, not a generic send failure.
  if (code === 'conversation_blocked') return 'conversation_blocked';
  return null;
}

/**
 * Profile-dock ChatPanel chrome: demote jammed title/status labels in dock mode.
 * Secondary controls stay icon-only (same language as ConversationThread header).
 */
export function resolveDockChatChrome({ dockMode = false } = {}) {
  return {
    showPanelTitle: !dockMode,
    statusMode: dockMode ? 'icon' : 'full',
    secondaryMode: 'icon',
    demoteFooter: Boolean(dockMode),
    compactHeader: Boolean(dockMode),
  };
}

/**
 * Map Team API rows onto ConversationList display fields without changing the API.
 */
export function normalizeTeamConversationItem(conv, typeLabel = '') {
  if (!conv) return null;
  const name =
    conv.customer_name ||
    conv.subject ||
    typeLabel ||
    conv.other_user_name ||
    'Conversation';
  return {
    ...conv,
    other_user_name: name,
    last_message_preview:
      conv.last_message_preview ||
      conv.last_message ||
      typeLabel ||
      '',
  };
}

// ── Slice A: conversation list and triage (items 1-10) ─────────────────────

/** Numeric unread count for a row; socket-only messages bump the count (D-1458). */
export function rowUnreadCount(conv, newInbound) {
  const count = parseInt(conv?.unread_count, 10);
  if (Number.isFinite(count) && count > 0) return count;
  if (newInbound && newInbound.has(String(conv?.id))) return 1;
  return 0;
}

/** True when the row should carry an unread badge. */
export function rowHasUnread(conv, newInbound) {
  return rowUnreadCount(conv, newInbound) > 0;
}

/** Muted rows show no badge and count toward no unread total (D-1457). */
export function isMutedConversation(conv) {
  return Boolean(conv?.is_muted);
}

/** Pinned rows render in the Pinned section, never in a date group (D-1459). */
export function isPinnedConversation(conv) {
  return Boolean(conv?.is_pinned);
}

/** Guest inquiry rows (signed-out visitors) as opposed to account threads. */
export function isGuestLead(conv) {
  if (!conv) return false;
  return Boolean(conv.is_guest_inquiry || String(conv.id || '').startsWith('guest-'));
}

/**
 * Needs-reply (D-1454): the server's needs_reply flag is authoritative when
 * present; otherwise fall back to unread plus an inbound last message.
 * Guest rows carry no sender id, so any unread guest message needs a reply.
 */
export function isNeedsReply(conv, userId, newInbound) {
  if (!conv) return false;
  if (typeof conv.needs_reply === 'boolean') return conv.needs_reply;
  if (!rowHasUnread(conv, newInbound)) return false;
  if (isGuestLead(conv)) return true;
  const sender = conv.last_message_sender_id;
  if (sender == null) return false;
  return String(sender) !== String(userId);
}

/** Bookings filter (D-1462): any conversation tied to a job, including jobs converted from booking requests. */
export function isBookingConversation(conv) {
  if (!conv) return false;
  return conv.booking_status != null || conv.job_id != null;
}

const BOOKING_STATUSES = new Set(['quoted', 'accepted', 'scheduled', 'completed']);

/** Server-computed booking status chip value, or null when none applies. */
export function resolveBookingStatus(conv) {
  const status = conv?.booking_status;
  return typeof status === 'string' && BOOKING_STATUSES.has(status) ? status : null;
}

/** Header unread total: unread rows excluding muted conversations (D-1457). */
export function countVisibleUnread(conversations = [], newInbound) {
  return conversations.filter(
    (conv) => !isMutedConversation(conv) && rowHasUnread(conv, newInbound)
  ).length;
}

/** Needs-reply total for the helper filter chip. */
export function countNeedsReply(conversations = [], userId, newInbound) {
  return conversations.filter((conv) => isNeedsReply(conv, userId, newInbound)).length;
}

function startOfLocalDay(date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

/**
 * Relative group for a list timestamp: today, yesterday, this week (rolling
 * last 7 days), or older. Future-dated rows sort with today.
 */
export function relativeGroupKey(value, now = new Date()) {
  const date = new Date(value || 0);
  if (Number.isNaN(date.getTime())) return 'older';
  const dayMs = 24 * 60 * 60 * 1000;
  const diff = startOfLocalDay(now).getTime() - startOfLocalDay(date).getTime();
  if (diff < dayMs) return 'today';
  if (diff < 2 * dayMs) return 'yesterday';
  if (diff < 7 * dayMs) return 'thisWeek';
  return 'older';
}

/**
 * Group a (pre-sorted, newest-first) list into display sections: Pinned
 * first, then Today / Yesterday / This week / Older. Empty groups are
 * omitted and pinned rows never repeat in a date group (D-1459).
 */
export function groupListConversations(items = [], { now = new Date() } = {}) {
  const sections = [];
  const pinned = items.filter(isPinnedConversation);
  if (pinned.length) sections.push({ key: 'pinned', items: pinned });
  const buckets = { today: [], yesterday: [], thisWeek: [], older: [] };
  for (const conv of items) {
    if (isPinnedConversation(conv)) continue;
    buckets[relativeGroupKey(conv.last_message_at || conv.created_at, now)].push(conv);
  }
  for (const key of ['today', 'yesterday', 'thisWeek', 'older']) {
    if (buckets[key].length) sections.push({ key, items: buckets[key] });
  }
  return sections;
}

// ── Message page v2: persona list groupings (D-1642) ──────────────────────

/** Section order per v2 persona. 'older' is the trailing fallback, not a persona group. */
export const MSG_PERSONA_GROUPS = {
  customer: ['needsYou', 'activeJobs', 'pastJobs'],
  helper: ['newLeads', 'needsReply', 'scheduled', 'waitingPayment'],
  business: ['new', 'active', 'resolved'],
};

/**
 * v2 group for one row under a persona. Rules, in precedence order:
 * - business: resolved status first, then unread is New, the rest Active.
 *   Business rows carry no order data (no pickup code, items, or totals in
 *   any messaging payload), so the rail groups by conversation state, not
 *   order state; the order rail is a follow-up backend slice (D-1643).
 * - helper: a reply owed on a thread with no booking yet is a New lead
 *   (fresh inbound, nothing quoted); a reply owed on quoted work is Needs
 *   reply; accepted/scheduled is Scheduled; completed is Waiting for
 *   payment (the job is done, the money is not in yet); a quoted thread
 *   with nothing owed sits in Needs reply (the ball is with the customer).
 *   Guest leads have no booking state: unread is a New lead, read is Needs
 *   reply (the helper is waiting on the guest). Dormant threads with no
 *   booking and nothing owed fall through to 'older'.
 * - customer: a reply owed is Needs you whatever the job state; a
 *   completed job is Past jobs; everything else (including the common
 *   no-job-yet chat) is Active jobs.
 */
export function personaGroupKey(conv, persona, { userId = null, newInbound = null } = {}) {
  if (!conv) return null;
  if (persona === 'business') {
    if (String(conv.status || '').toLowerCase() === 'resolved') return 'resolved';
    if (rowHasUnread(conv, newInbound)) return 'new';
    return 'active';
  }
  if (persona === 'helper') {
    if (isGuestLead(conv)) {
      return isNeedsReply(conv, userId, newInbound) ? 'newLeads' : 'needsReply';
    }
    if (isNeedsReply(conv, userId, newInbound)) {
      return resolveBookingStatus(conv) ? 'needsReply' : 'newLeads';
    }
    const status = resolveBookingStatus(conv);
    if (status === 'scheduled' || status === 'accepted') return 'scheduled';
    if (status === 'completed') return 'waitingPayment';
    if (status === 'quoted') return 'needsReply';
    return 'older';
  }
  if (isNeedsReply(conv, userId, newInbound)) return 'needsYou';
  if (resolveBookingStatus(conv) === 'completed') return 'pastJobs';
  return 'activeJobs';
}

/**
 * Group a (pre-sorted, newest-first) list into v2 persona sections: Pinned
 * first, then the persona groups in order, then Older for anything the
 * persona rules leave unclassified. Empty groups are omitted and pinned
 * rows never repeat in a persona group.
 */
export function groupPersonaConversations(items = [], persona = 'customer', opts = {}) {
  const keys = MSG_PERSONA_GROUPS[persona] || MSG_PERSONA_GROUPS.customer;
  const sections = [];
  const pinned = items.filter(isPinnedConversation);
  if (pinned.length) sections.push({ key: 'pinned', items: pinned });
  const buckets = {};
  for (const key of keys) buckets[key] = [];
  const older = [];
  for (const conv of items) {
    if (isPinnedConversation(conv)) continue;
    const key = personaGroupKey(conv, persona, opts);
    if (key && Object.prototype.hasOwnProperty.call(buckets, key)) buckets[key].push(conv);
    else older.push(conv);
  }
  for (const key of keys) {
    if (buckets[key].length) sections.push({ key, items: buckets[key] });
  }
  if (older.length) sections.push({ key: 'older', items: older });
  return sections;
}

/** List-filter predicate for the toolbar filters (all, unread, needs-reply, bookings, guests). */
export function matchesListFilter(conv, filter, { userId, newInbound } = {}) {
  if (!filter || filter === 'all') return true;
  if (filter === 'unread') return rowHasUnread(conv, newInbound);
  if (filter === 'needs-reply') return isNeedsReply(conv, userId, newInbound);
  if (filter === 'bookings') return isBookingConversation(conv);
  if (filter === 'active-jobs') {
    return isBookingConversation(conv)
      && !['completed', 'cancelled', 'canceled', 'closed'].includes(conv.booking_status)
      && !['completed', 'cancelled', 'canceled', 'closed'].includes(conv.job_status);
  }
  if (filter === 'guests') return isGuestLead(conv);
  if (filter === 'pinned') return Boolean(conv?.is_pinned);
  if (filter === 'starred') return Boolean(conv?.is_starred);
  if (filter === 'muted') return Boolean(conv?.is_muted);
  return true;
}

/** Apply a conversation flag update to every matching list row. */
export function applyConversationFlagUpdate(conversations, conversationId, patch = {}) {
  if (!Array.isArray(conversations)) return [];
  return conversations.map((conversation) => (
    String(conversation?.id) === String(conversationId)
      ? { ...conversation, ...patch }
      : conversation
  ));
}

// ── Message page v2 slice 3 (D-1673): right-panel to thread wiring ────────
// The context panel is a sibling of the thread, so its links open the
// thread's existing surfaces (trust panel, notification settings, shared
// files, gallery, share panels, schedule picker, quote share, finance
// calculator) by dispatching a window event the thread listens for. No new
// surface is invented: an event with no listener simply does nothing, and
// the thread guards the provider-only ones (quote, schedule) with the same
// canUseProviderTools check its toolbar uses.
export const MSG_THREAD_PANEL_EVENTS = {
  trust: 'oxs:msg-open-trust',
  notify: 'oxs:msg-open-notify',
  files: 'oxs:msg-open-files',
  gallery: 'oxs:msg-open-gallery',
  advisor: 'oxs:msg-open-advisor',
  pop: 'oxs:msg-open-pop',
  agreement: 'oxs:msg-open-agreement',
  quote: 'oxs:msg-open-quote',
  schedule: 'oxs:msg-open-schedule',
};

/** Dispatch a right-panel action to the mounted thread. */
export function dispatchThreadPanelAction(action) {
  const type = MSG_THREAD_PANEL_EVENTS[action];
  if (!type || typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(type));
}

// ── Triage shell (D-3202): avatar rail, scope counts, Details exceptions ──

/**
 * Rail order: pinned first, then needs-reply, then unread, then most
 * recent. The rail is a triage shortcut into the same inbox, never a
 * second list with its own truth: same rows, same unread rule.
 */
export function railConversations(items = [], { userId = null, newInbound = null, limit = 14 } = {}) {
  const rank = (conv) => {
    if (isPinnedConversation(conv)) return 0;
    if (isNeedsReply(conv, userId, newInbound)) return 1;
    if (!isMutedConversation(conv) && rowHasUnread(conv, newInbound)) return 2;
    return 3;
  };
  return [...items]
    .sort((a, b) => rank(a) - rank(b)
      || new Date(b.last_message_at || b.created_at || 0) - new Date(a.last_message_at || a.created_at || 0))
    .slice(0, limit);
}

/** Segmented scope counts; must agree with the rows each scope shows. */
export function scopeCounts(items = [], sideOf) {
  const counts = { all: items.length, helper: 0, customer: 0 };
  for (const conv of items) {
    const side = sideOf(conv);
    if (side === 'helper' || side === 'customer') counts[side] += 1;
  }
  return counts;
}

/**
 * Exceptions waiting inside Details for the open thread, from row facts
 * only: a reply owed, and a quoted booking awaiting a decision. Zero
 * renders no badge; unknown facts never invent one.
 */
export function detailsExceptionCount(conv, { userId = null, newInbound = null } = {}) {
  if (!conv) return 0;
  let count = 0;
  if (isNeedsReply(conv, userId, newInbound)) count += 1;
  if (resolveBookingStatus(conv) === 'quoted') count += 1;
  return count;
}

/**
 * Stage context (D-3206): one stage, one primary action, derived only
 * from money-context facts. Unknown or healthy states render the stage
 * with no primary rather than inventing a next step.
 */
export function resolveStageContext(data, { isProviderSide = false } = {}) {
  if (!data) return { stage: 'unknown', primary: null };
  const quotes = Array.isArray(data.quotes) ? data.quotes : [];
  const quoted = quotes.some((q) => ['sent', 'draft'].includes(String(q.status || '').toLowerCase()));
  if (!data.job) {
    return {
      stage: 'noJob',
      primary: isProviderSide ? { id: 'schedule', labelKey: 'msgMoney.panel.createBooking' } : null,
    };
  }
  if (quoted) {
    return {
      stage: 'quoted',
      primary: isProviderSide
        ? { id: 'quote', labelKey: 'businessQuotes.form.createQuote' }
        : { id: 'quoteHistory', labelKey: 'msgMoney.panel.viewQuoteHistory' },
    };
  }
  if (data.booking) return { stage: 'booked', primary: null };
  if (quotes.length > 0) return { stage: 'quoted', primary: null };
  return {
    stage: 'inProgress',
    primary: isProviderSide ? { id: 'quote', labelKey: 'businessQuotes.form.createQuote' } : null,
  };
}
