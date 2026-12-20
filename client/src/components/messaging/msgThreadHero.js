/**
 * v2 slice 4: pure derivation for the persona thread heroes, the helper
 * today strip, and the composer job actions. Everything here reads only
 * what the money-context payload (server/controllers/msgMoneyController.js)
 * and the business-conversation payload already carry; nothing is
 * invented, so a fact the payloads cannot show is omitted, not faked.
 */

export const HELPER_QUOTE_STEPS = ['lead', 'quoted', 'accepted', 'scheduled', 'paid'];

/**
 * D-1640, thread side: resolveThreadPersona returns business for
 * business-workspace threads, otherwise the viewer's side via
 * conversationSide. The thread's `role` prop IS conversationSide
 * (MessagingWorkspace.jsx:900 sets threadRole from it), and guest threads
 * never render in ConversationThread (the workspace renders
 * GuestInquiryPanel instead), so this equals resolveThreadPersona for
 * every thread this component renders. No second derivation rule.
 */
export function resolveThreadHeroPersona({ role = 'customer', isBusinessConversation = false } = {}) {
  if (isBusinessConversation) return 'business';
  return role === 'helper' ? 'helper' : 'customer';
}

/** A job context exists when the money payload carries a job, a booking, or any quote. */
export function hasJobContext(money) {
  if (!money) return false;
  return Boolean(
    money.job
    || money.booking
    || (Array.isArray(money.quotes) && money.quotes.length > 0),
  );
}

/** Latest quote first: the server orders quotes by created_at DESC. */
export function latestQuote(money) {
  const quotes = Array.isArray(money?.quotes) ? money.quotes : [];
  return quotes[0] || null;
}

/** Is the booking's date today, in local time? Date-only 'YYYY-MM-DD'. */
export function isBookingToday(booking, now = new Date()) {
  if (!booking?.date) return false;
  const parsed = new Date(`${String(booking.date).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.getFullYear() === now.getFullYear()
    && parsed.getMonth() === now.getMonth()
    && parsed.getDate() === now.getDate();
}

/** 'today' | 'tomorrow' | 'date': the relative-day label for a booking date. */
export function relativeDayKey(dateString, now = new Date()) {
  if (!dateString) return 'date';
  const parsed = new Date(`${String(dateString).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return 'date';
  const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.round((startOf(parsed).getTime() - startOf(now).getTime()) / 86400000);
  if (diffDays === 0) return 'today';
  if (diffDays === 1) return 'tomorrow';
  return 'date';
}

/**
 * Customer hero (item 1). The amount is the remaining balance of the
 * payable quote when one exists (the D-1635 headerPay pick), otherwise
 * the latest quote total; a booking with no quote carries no amount at
 * all, never a $0.00. Reschedule needs an accepted/confirmed booking,
 * matching the reschedule endpoint the thread already calls.
 */
export function deriveCustomerHero({ money, headerPay } = {}) {
  if (!hasJobContext(money)) return null;
  const quote = latestQuote(money);
  const amountCents = headerPay?.amountCents
    ?? (quote ? Number(quote.totalCents || 0) : null);
  const hasAmount = Number.isFinite(amountCents) && amountCents > 0;
  const booking = money.booking || null;
  const canReschedule = Boolean(
    booking && ['accepted', 'confirmed'].includes(String(booking.status || '').toLowerCase()),
  );
  return {
    title: money.job?.title || booking?.serviceName || null,
    stage: money.bookingStage?.stage || null,
    booking,
    amountCents: hasAmount ? amountCents : null,
    amountState: headerPay ? 'unpaid' : (quote ? 'quoted' : 'none'),
    canPay: Boolean(headerPay),
    canReschedule,
    rescheduleBooking: canReschedule ? {
      id: booking.id,
      requested_date: booking.date,
      requested_start_time: booking.start,
      requested_end_time: booking.end,
    } : null,
  };
}

/**
 * Helper quote pipeline (item 2): Lead -> Quoted -> Accepted -> Scheduled
 * -> Paid. Paid is shown only on payment evidence (paid payment-request
 * totals, or a quote whose paid amount covers its total); a completed
 * job with no payment evidence sits at Scheduled (waiting for payment),
 * never at Paid. In-progress work is Scheduled: the pipeline has no
 * in-progress step and the job is underway, not paid.
 */
export function deriveHelperQuoteStep({ money } = {}) {
  const quotes = Array.isArray(money?.quotes) ? money.quotes : [];
  const hasQuote = quotes.length > 0;
  const paid = Number(money?.totals?.paidCents || 0) > 0
    || quotes.some((q) => Number(q.totalCents || 0) > 0
      && Number(q.amountPaidCents || 0) >= Number(q.totalCents || 0));
  if (paid) return { step: 'paid', index: 4 };
  const stage = money?.bookingStage?.stage || null;
  if (stage === 'completed' || stage === 'in_progress' || stage === 'scheduled') {
    return { step: 'scheduled', index: 3 };
  }
  if (stage === 'accepted') return { step: 'accepted', index: 2 };
  if (stage === 'quoted' || hasQuote) return { step: 'quoted', index: 1 };
  return { step: 'lead', index: 0 };
}

export function deriveHelperHero({ money } = {}) {
  if (!hasJobContext(money)) return null;
  const quote = latestQuote(money);
  const { step, index } = deriveHelperQuoteStep({ money });
  const booking = money.booking || null;
  return {
    title: money.job?.title || booking?.serviceName || null,
    step,
    stepIndex: index,
    quote,
    amountCents: quote && Number(quote.totalCents || 0) > 0 ? Number(quote.totalCents || 0) : null,
    validUntil: quote?.validUntil || null,
    booking,
    todayBooking: isBookingToday(booking) ? booking : null,
    // Propose a time has an existing flow for every job state (propose on
    // a pending booking, reschedule on an accepted one, schedule from the
    // quote, inbox schedule with neither); the component picks the branch.
    canProposeTime: true,
  };
}

/**
 * Business ticket hero (item 3, D-1643; order rail D-2369): only real
 * business-conversation fields plus the server-resolved order rail and
 * assignee name. The rail is passed through untouched: the server
 * already decided single vs multiple, and the hero invents nothing.
 */
export function deriveBusinessHero({ businessMeta, otherName, jobTitle } = {}) {
  const customer = businessMeta?.customerName || otherName || null;
  const subject = businessMeta?.subject || jobTitle || null;
  const status = businessMeta?.status || null;
  const type = businessMeta?.conversationType || null;
  const assignedName = businessMeta?.assignedName || null;
  const orderRail = businessMeta?.orderRail || null;
  if (!customer && !subject && !status && !type && !assignedName && !orderRail) return null;
  return { customer, subject, status, type, assignedName, orderRail };
}

/** i18n key for a food-order status on the rail, or null when unknown. */
export function resolveOrderStatusKey(status) {
  const normalized = String(status || '').toLowerCase();
  return ['received', 'accepted', 'preparing', 'ready', 'completed', 'cancelled', 'refunded'].includes(normalized)
    ? `msgMoney.hero.orderRail.status.${normalized}`
    : null;
}

/** i18n key for a fulfillment type on the rail, or null when unknown. */
export function resolveFulfillmentKey(fulfillmentType) {
  const normalized = String(fulfillmentType || '').toLowerCase();
  return ['pickup', 'dine_in', 'delivery', 'kiosk'].includes(normalized)
    ? `msgMoney.hero.orderRail.fulfillment.${normalized}`
    : null;
}

/** i18n key for a payment status on the rail, or null when unknown. */
export function resolvePaymentStatusKey(paymentStatus) {
  const normalized = String(paymentStatus || '').toLowerCase();
  return ['unpaid', 'requires_payment', 'paid', 'failed', 'refunded', 'partially_refunded'].includes(normalized)
    ? `msgMoney.hero.orderRail.payment.${normalized}`
    : null;
}

/**
 * Rail total in the order's own currency (never a USD assumption).
 * Returns '' when the payload carries no total, so no $0.00 is faked.
 */
export function formatOrderTotal(totalCents, currencyCode, locale = 'en') {
  if (totalCents == null || !Number.isFinite(Number(totalCents))) return '';
  const amount = Number(totalCents) / 100;
  const currency = /^[A-Za-z]{3}$/.test(String(currencyCode || ''))
    ? String(currencyCode).toUpperCase()
    : null;
  if (!currency) return amount.toFixed(2);
  try {
    return new Intl.NumberFormat(locale || 'en', { style: 'currency', currency }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

/** No-job hero (item 4). Only the provider side has an action: Send a quote. */
export function deriveNoJobHero({ persona, canQuote } = {}) {
  return { kind: 'noJob', canSendQuote: persona === 'helper' && Boolean(canQuote) };
}

/**
 * Composer job actions (item 5), as ordered action ids. Job actions come
 * first when a job exists; the component still renders the generic quick
 * replies after them. Business returns none: every order-update action
 * (ready, late, code, refund) would assert order state no payload
 * carries, so the business composer keeps the generic replies only.
 * Mark complete is not returned: no completion action exists anywhere,
 * and insert-text is not a completion.
 */
export function resolveComposerJobActions({
  persona,
  hasJob = false,
  hasPay = false,
  canReschedule = false,
  canQuote = false,
  canProposeTime = false,
} = {}) {
  if (!hasJob) return [];
  if (persona === 'customer') {
    const actions = ['askUpdate'];
    if (canReschedule) actions.push('changeTime');
    actions.push('sendPhoto');
    if (hasPay) actions.push('pay');
    return actions;
  }
  if (persona === 'helper') {
    const actions = [];
    if (canQuote) actions.push('sendQuote');
    if (canProposeTime) actions.push('proposeTime');
    actions.push('onMyWay');
    return actions;
  }
  return [];
}

/** i18n key for a quote status, or null when the status has no catalog entry. */
export function resolveQuoteStatusKey(status) {
  const normalized = String(status || '').toLowerCase();
  if (normalized === 'approved') return 'helperProfile.messenger.quoteStatus.accepted';
  const known = ['draft', 'sent', 'accepted', 'declined', 'expired', 'superseded', 'scheduled', 'withdrawn', 'converted'];
  return known.includes(normalized)
    ? `helperProfile.messenger.quoteStatus.${normalized}`
    : null;
}

/** i18n key for a business-conversation status, or null when unknown. */
export function resolveBusinessStatusKey(status) {
  const normalized = String(status || '').toLowerCase();
  return ['active', 'resolved', 'archived'].includes(normalized)
    ? `msgMoney.hero.businessStatus.${normalized}`
    : null;
}
