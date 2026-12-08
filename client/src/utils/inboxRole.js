/**
 * Per-thread side for the unified inbox. Dual-role users keep customer and
 * helper conversations in one list instead of losing replies after a mode switch.
 */
export function isGuestConversation(conv) {
  return Boolean(conv?.is_guest_inquiry || String(conv?.id || '').startsWith('guest-'));
}

export function conversationSide(userId, conv) {
  if (!conv) return 'customer';
  if (isGuestConversation(conv)) return 'helper';
  if (userId != null && conv.customer_id != null && String(conv.customer_id) === String(userId)) {
    return 'customer';
  }
  if (userId != null && conv.helper_id != null && String(conv.helper_id) === String(userId)) {
    return 'helper';
  }
  if (conv.business_id) return 'helper';
  return 'customer';
}

export function conversationMatchesSide(userId, conv, side) {
  if (!side || side === 'all') return true;
  return conversationSide(userId, conv) === side;
}

export function hasHelperInboxWork(userId, conversations = [], isHelper = false) {
  if (isHelper) return true;
  return conversations.some((conv) => conversationSide(userId, conv) === 'helper');
}

/**
 * v2 persona for the inbox list grouping. The list is one page per job, so
 * the grouping follows the workspace mode, not the individual row: a
 * business workspace shows the business rail, /helper/messages (or the
 * helper side of a dual-role inbox) shows the work pipeline, everyone else
 * shows the customer job groups. A dual-role user switches persona with
 * the existing side filter (Everyone keeps the helper pipeline when the
 * user has helper work, since that is the working inbox).
 */
export function resolveInboxPersona({ businessId = null, helperRoute = false, sideFilter = 'all', showHelperInbox = false } = {}) {
  if (businessId) return 'business';
  if (sideFilter === 'helper') return 'helper';
  if (sideFilter === 'customer') return 'customer';
  if (helperRoute || showHelperInbox) return 'helper';
  return 'customer';
}

/**
 * v2 persona for a single open thread. Unlike the list, the thread hero is
 * per-conversation: a guest inquiry is the guest page, a business workspace
 * thread is the business ticket, otherwise the viewer's side in that
 * conversation decides between the customer job page and the helper
 * pipeline page.
 */
export function resolveThreadPersona({ userId = null, conv = null, businessId = null } = {}) {
  if (isGuestConversation(conv)) return 'guest';
  if (businessId || conv?.business_id) return 'business';
  return conversationSide(userId, conv);
}
