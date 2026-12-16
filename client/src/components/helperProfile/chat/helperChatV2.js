/**
 * Helper chat v2 (item 14, D-2264) pure view logic.
 *
 * AI availability seam: slice B owns the real availability backend. Until it
 * lands, availability resolves in this order:
 *   1. an explicit boolean `aiAvailable` prop from the parent,
 *   2. a boolean `session.aiAvailable` / `session.ai_available` signal,
 *   3. the existing session status: `helperStatus === 'ai_assistant'` means
 *      the assistant is the answering identity right now.
 * When availability is false the surface must not mention AI at all: the
 * sender identity is the helper, the greeting is a plain helper greeting,
 * and the footer is the protection line.
 */

export const HELPER_CHAT_QUICK_ACTIONS = [
  'check_availability',
  'ask_pricing',
  'get_quote',
];

export function resolveAiAvailable({ aiAvailable, session } = {}) {
  if (typeof aiAvailable === 'boolean') return aiAvailable;
  if (typeof session?.aiAvailable === 'boolean') return session.aiAvailable;
  if (typeof session?.ai_available === 'boolean') return session.ai_available;
  return session?.helperStatus === 'ai_assistant';
}

/** One status line for the dock header. Returns an i18n key suffix. */
export function resolveStatusLine({ helperStatus, aiAvailable } = {}) {
  if (helperStatus === 'live') return 'online';
  if (aiAvailable) return 'assistant';
  if (helperStatus === 'offline') return 'offline';
  return 'message';
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

/**
 * Pinned job context. An explicit `jobContext` prop wins; otherwise the
 * latest booking/quote event already in the timeline supplies it. Returns
 * null when no job exists so the card never renders empty.
 */
export function deriveJobContext({ jobContext, timeline, conversationId } = {}) {
  if (jobContext && (jobContext.title || jobContext.href || jobContext.bookingId || jobContext.quoteId)) {
    const href = firstString(jobContext.href)
      || (jobContext.bookingId ? `/jobs/${jobContext.bookingId}` : '')
      || (jobContext.jobId ? `/jobs/${jobContext.jobId}` : '')
      || (conversationId ? `/messages/${conversationId}` : '');
    return {
      title: firstString(jobContext.title, jobContext.serviceName),
      meta: firstString(jobContext.meta),
      priceLabel: firstString(jobContext.priceLabel),
      statusLabel: firstString(jobContext.statusLabel),
      href: href || null,
    };
  }
  const items = Array.isArray(timeline) ? timeline : [];
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i] || {};
    const meta = item.metadata || {};
    const bookingId = firstString(meta.bookingId, meta.jobId, item.bookingId, item.jobId);
    const quoteId = firstString(meta.quoteId, item.quoteId);
    const isJobEvent = item.itemType === 'booking_event'
      || item.itemType === 'job_status'
      || Boolean(bookingId)
      || Boolean(quoteId && item.quoteStatus);
    if (!isJobEvent) continue;
    const title = firstString(meta.serviceName, meta.title, meta.quoteTitle, item.content);
    if (!title && !bookingId && !quoteId) continue;
    return {
      title,
      meta: firstString(meta.whenLabel, meta.meta),
      priceLabel: firstString(meta.priceLabel),
      statusLabel: firstString(meta.statusLabel, item.quoteStatus),
      href: bookingId
        ? `/jobs/${bookingId}`
        : conversationId
          ? `/messages/${conversationId}`
          : null,
    };
  }
  return null;
}

/**
 * Deal tools behind the composer + button. Customer tools appear only when
 * a job exists. Provider tools stay available because the provider creates
 * the job (quote first); they still move behind the + (D-2264 flip point).
 */
export function buildDealTools({ hasJob, isProvider, canSchedule, canQuoteHistory } = {}) {
  if (isProvider) {
    return ['quote', 'schedule', 'agreement', 'payment', 'proof', 'contact'];
  }
  if (!hasJob) return [];
  const tools = [];
  if (canQuoteHistory) tools.push('quote');
  if (canSchedule) tools.push('schedule');
  return tools;
}

export function shouldShowQuickActions({ isProvider, destination } = {}) {
  if (isProvider) return false;
  return destination !== 'oxsteed';
}
