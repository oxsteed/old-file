/**
 * Build a real handoff from the profile messenger → /support/escalation.
 * Query params survive refresh; location.state carries optional message summary.
 */

const MAX_SUMMARY_MESSAGES = 6;
const MAX_SUMMARY_CHARS = 1200;

/**
 * @param {object} opts
 * @param {string} [opts.helperId]
 * @param {string} [opts.businessId]
 * @param {string} [opts.helperName]
 * @param {string} [opts.returnTo] absolute path+search, e.g. /helpers/uuid
 * @param {string|number} [opts.accessRequestId] customer-owned progressive access request reference
 * @param {Array<{ itemType?: string, authorType?: string, content?: string }>} [opts.timeline]
 * @returns {{ pathname: string, search: string, state: object }}
 */
export function buildSupportEscalationHandoff({
  helperId,
  businessId,
  helperName,
  returnTo,
  accessRequestId,
  timeline = [],
} = {}) {
  const params = new URLSearchParams();
  params.set('from', 'profile');
  if (helperId) params.set('helperId', String(helperId));
  if (businessId) params.set('businessId', String(businessId));
  if (helperName) params.set('helperName', String(helperName).slice(0, 120));
  if (returnTo && typeof returnTo === 'string' && returnTo.startsWith('/')) {
    params.set('returnTo', returnTo.slice(0, 500));
  }
  if (/^\d{1,18}$/.test(String(accessRequestId || ''))) {
    params.set('accessRequestId', String(accessRequestId));
  }

  const summary = summarizeTimeline(timeline);
  const contextLines = [];
  if (helperName) contextLines.push(`Profile: ${helperName}`);
  if (helperId) contextLines.push(`helperId: ${helperId}`);
  if (businessId) contextLines.push(`businessId: ${businessId}`);
  if (returnTo) contextLines.push(`returnTo: ${returnTo}`);

  let prefillMessage = '';
  if (contextLines.length || summary) {
    const parts = ['[From profile messenger — requesting human support]'];
    if (contextLines.length) parts.push(contextLines.join('\n'));
    if (summary) parts.push('', 'Recent messages:', summary);
    prefillMessage = parts.join('\n').slice(0, 5000);
  }

  return {
    pathname: '/support/escalation',
    search: `?${params.toString()}`,
    state: {
      from: 'profile',
      helperId: helperId || null,
      businessId: businessId || null,
      helperName: helperName || null,
      returnTo: returnTo && returnTo.startsWith('/') ? returnTo : null,
      accessRequestId: /^\d{1,18}$/.test(String(accessRequestId || '')) ? String(accessRequestId) : null,
      prefillMessage: prefillMessage || null,
      messageSummary: summary || null,
    },
  };
}

function summarizeTimeline(timeline) {
  if (!Array.isArray(timeline) || timeline.length === 0) return '';
  const messages = timeline
    .filter((item) => item && item.itemType === 'message' && typeof item.content === 'string' && item.content.trim())
    .slice(-MAX_SUMMARY_MESSAGES);

  if (!messages.length) return '';

  const lines = messages.map((item) => {
    const roles = {
      visitor:'Visitor', user:'Visitor', customer:'Visitor',
      helper:'Provider', business:'Provider', helper_human:'Provider',
      helper_ai:'Provider assistant', oxsteed_ai:'OxSteed AI',
      oxsteed_human:'OxSteed support', ai:'AI assistant',
    };
    const role = Object.hasOwn(roles, item.authorType) ? roles[item.authorType] : 'Participant';
    const content = String(item.content).replace(/\s+/g, ' ').trim().slice(0, 280);
    return `${role}: ${content}`;
  });

  return lines.join('\n').slice(0, MAX_SUMMARY_CHARS);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOOL_BOOKING_ID_RE = /^\d{1,18}$/;

/**
 * G1-B7: build a handoff from a booking or job detail to /support/escalation.
 * The ids travel in the query string so a refresh keeps the linkage; the
 * display label travels in location.state only (never trusted server-side —
 * the server re-derives the real linkage from the ids).
 * G1-D14: a tool-rental booking id (BIGSERIAL, not a UUID) rides the
 * separate toolBookingId leg; the server verifies it against the
 * renter's own tool_rentals_bookings row.
 * @param {object} opts
 * @param {string} [opts.jobId]
 * @param {string} [opts.bookingId]
 * @param {string|number} [opts.toolBookingId]
 * @param {string} [opts.bookingLabel] display-only service/job title
 * @param {string} [opts.returnTo] absolute path+search, e.g. /my-bookings
 * @returns {{ pathname: string, search: string, state: object }}
 */
export function buildBookingSupportHandoff({
  jobId,
  bookingId,
  toolBookingId,
  bookingLabel,
  returnTo,
} = {}) {
  const params = new URLSearchParams();
  params.set('from', 'booking');
  if (jobId && UUID_RE.test(String(jobId))) params.set('jobId', String(jobId));
  if (bookingId && UUID_RE.test(String(bookingId))) params.set('bookingId', String(bookingId));
  if (toolBookingId && TOOL_BOOKING_ID_RE.test(String(toolBookingId))) params.set('toolBookingId', String(toolBookingId));
  if (returnTo && typeof returnTo === 'string' && returnTo.startsWith('/')) {
    params.set('returnTo', returnTo.slice(0, 500));
  }

  return {
    pathname: '/support/escalation',
    search: `?${params.toString()}`,
    state: {
      from: 'booking',
      jobId: jobId && UUID_RE.test(String(jobId)) ? String(jobId) : null,
      bookingId: bookingId && UUID_RE.test(String(bookingId)) ? String(bookingId) : null,
      toolBookingId: toolBookingId && TOOL_BOOKING_ID_RE.test(String(toolBookingId)) ? String(toolBookingId) : null,
      bookingLabel: typeof bookingLabel === 'string' && bookingLabel.trim()
        ? bookingLabel.trim().slice(0, 120)
        : null,
      returnTo: returnTo && typeof returnTo === 'string' && returnTo.startsWith('/') ? returnTo : null,
    },
  };
}

/** UUIDs for the booking linkage carried by a handoff; tool-booking ids
 * are BIGSERIAL integers and ride the separate toolBookingId leg. */
function readBookingLink(state, params) {
  const rawJobId = state.jobId || params.get('jobId') || null;
  const rawBookingId = state.bookingId || params.get('bookingId') || null;
  const rawToolBookingId = state.toolBookingId || params.get('toolBookingId') || null;
  return {
    jobId: rawJobId && UUID_RE.test(String(rawJobId)) ? String(rawJobId) : null,
    bookingId: rawBookingId && UUID_RE.test(String(rawBookingId)) ? String(rawBookingId) : null,
    toolBookingId: rawToolBookingId && TOOL_BOOKING_ID_RE.test(String(rawToolBookingId)) ? String(rawToolBookingId) : null,
    bookingLabel: typeof state.bookingLabel === 'string' && state.bookingLabel.trim()
      ? state.bookingLabel.trim().slice(0, 120)
      : null,
  };
}

/**
 * Read handoff context from location.search + location.state (state wins for prefill).
 * @param {{ search?: string, state?: object | null }} location
 */
export function readSupportEscalationHandoff(location = {}) {
  const params = new URLSearchParams(location.search || '');
  const state = location.state && typeof location.state === 'object' ? location.state : {};

  const from = state.from || params.get('from') || null;
  const helperId = state.helperId || params.get('helperId') || null;
  const businessId = state.businessId || params.get('businessId') || null;
  const helperName = state.helperName || params.get('helperName') || null;
  const rawAccessRequestId = state.accessRequestId || params.get('accessRequestId') || null;
  const accessRequestId = /^\d{1,18}$/.test(String(rawAccessRequestId || '')) ? String(rawAccessRequestId) : null;
  let returnTo = state.returnTo || params.get('returnTo') || null;
  if (returnTo && !String(returnTo).startsWith('/')) returnTo = null;

  const prefillMessage = state.prefillMessage || null;
  const messageSummary = state.messageSummary || null;
  const isFromProfile = from === 'profile' || Boolean(helperId || businessId);
  const bookingLink = readBookingLink(state, params);

  return {
    from,
    helperId,
    businessId,
    helperName,
    accessRequestId,
    returnTo,
    prefillMessage,
    messageSummary,
    isFromProfile,
    ...bookingLink,
    isFromBooking: from === 'booking' || Boolean(bookingLink.jobId || bookingLink.bookingId || bookingLink.toolBookingId),
  };
}
