// Guest thread helpers (msg-v2 slice 2, D-1649..D-1655).
//
// Pure derivations over the messages GuestInquiryPanel already loads, so the
// guest thread can render the same shared bubbles as signed-in threads and
// a hero from real data only. No fetching, no endpoints, no money movement.

import {
  formatCents,
  parseQuoteMarker,
  parseQuoteStatusMarker,
  stripQuoteMarkers,
} from '../helperProfile/chat/messengerQuotes.js';
import { stripPopMarkers } from '../helperProfile/chat/messengerPop.js';
import { stripAgreementMarkers } from '../helperProfile/chat/messengerAgreements.js';
import { stripClientIntakeMarkers } from '../helperProfile/chat/messengerIntakes.js';
import { stripPaymentRequestMarkers } from '../helperProfile/chat/messengerCreditPay.js';
import { stripBookingRequestMarkers } from '../helperProfile/chat/messengerBookingRequests.js';

// D-1652: quote statuses the hero can label with the existing
// helperProfile.messenger.quoteStatus.* keys. Anything else renders as the
// raw status string, never a missing-key lookup.
export const KNOWN_QUOTE_STATUSES = [
  'draft',
  'sent',
  'accepted',
  'declined',
  'expired',
  'superseded',
  'scheduled',
  'withdrawn',
  'converted',
];

export function resolveGuestQuoteStatusLabel(status, t) {
  const s = String(status || '').toLowerCase();
  if (!s) return '';
  if (typeof t === 'function' && KNOWN_QUOTE_STATUSES.includes(s)) {
    return t(`helperProfile.messenger.quoteStatus.${s}`);
  }
  return s;
}

export function stripGuestMessageMarkers(text) {
  let body = String(text || '');
  body = stripQuoteMarkers(body);
  body = stripPopMarkers(body);
  body = stripAgreementMarkers(body);
  body = stripClientIntakeMarkers(body);
  body = stripPaymentRequestMarkers(body);
  body = stripBookingRequestMarkers(body);
  // Chained strips can leave blank lines where a marker sat; collapse them
  // the same way stripQuoteMarkers does so the hero ask never has gaps.
  return body.replace(/\n{3,}/g, '\n\n').trim();
}

// D-1649: a guest message is "them", a helper reply is "me", matching the
// shared .messages-bubble-wrap mine/theirs sides. Unknown sender types are
// helper-side (they come from this panel's own sends/shares).
export function guestBubbleSide(senderType) {
  return String(senderType || '').toLowerCase() === 'guest' ? 'them' : 'me';
}

function messageText(m) {
  return String(m?.message || m?.content || '');
}

// D-1650: the latest sent quote is derived from the [quote:...] markers the
// thread already carries, never invented. A later [quote_status:...] marker
// (or a live socket echo carrying quoteStatus/quoteId meta) for the same
// quote id updates the status, so the hero never shows a stale "sent" for
// a quote that was since accepted or declined. Returns null when no quote
// marker exists.
export function deriveLatestQuote(messages) {
  let latest = null;
  for (const m of Array.isArray(messages) ? messages : []) {
    const raw = messageText(m);
    const parsed = parseQuoteMarker(raw);
    if (parsed) {
      latest = {
        kind: parsed.kind,
        id: parsed.id,
        status: parsed.status,
        totalCents: parsed.totalCents,
        title: parsed.title,
        validUntil: parsed.validUntil,
        version: parsed.version,
        createdAt: m?.created_at || '',
      };
      continue;
    }
    const statusParsed = parseQuoteStatusMarker(raw);
    const metaStatus = String(m?.quoteStatus || '').toLowerCase();
    const metaId = String(m?.quoteId || '');
    if (latest && statusParsed && String(statusParsed.id) === String(latest.id)) {
      latest = { ...latest, status: statusParsed.status };
    } else if (latest && metaStatus && metaId && metaId === String(latest.id)) {
      latest = { ...latest, status: metaStatus };
    }
  }
  return latest;
}

// D-1651: a quote with no positive total is not displayable as a hero
// amount. A $0.00 row would be the v1 "$0.00s panel" again, so the hero
// collapses to the plain "what they asked" state instead.
export function isDisplayableQuote(quote) {
  return Boolean(quote) && Number(quote.totalCents) > 0;
}

export function formatGuestQuoteAmount(quote, locale = 'en') {
  if (!isDisplayableQuote(quote)) return '';
  return formatCents(quote.totalCents, locale);
}

// D-1650: what they asked is the first guest message with its markers
// stripped, falling back to the inquiry payload text the panel already
// loads. `topic` is the first line, shortened for the hero title; `text`
// is the fuller ask shown under it.
export function deriveGuestAsk(messages, fallbackText = '') {
  const list = Array.isArray(messages) ? messages : [];
  let text = '';
  for (const m of list) {
    if (String(m?.sender_type || '').toLowerCase() !== 'guest') continue;
    const stripped = stripGuestMessageMarkers(messageText(m));
    if (stripped) {
      text = stripped;
      break;
    }
  }
  if (!text) text = stripGuestMessageMarkers(fallbackText);
  const firstLine = String(text || '').split('\n')[0].trim();
  const topic = firstLine.length > 64 ? `${firstLine.slice(0, 61).trimEnd()}...` : firstLine;
  const shown = String(text || '').length > 280 ? `${String(text).slice(0, 277).trimEnd()}...` : String(text || '');
  return { text: shown, topic };
}

function dayKeyOf(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

// D-1649: date separators for the guest thread, same grouping the signed-in
// thread renders. Messages with no usable timestamp join the open group
// instead of starting a separator with no date.
/**
 * The one append path for a message arriving in the guest thread. A sent
 * reply reaches the panel twice: the socket echo of the user's own message
 * and the POST response. Both must land through here so the second arrival
 * is dropped by id instead of rendering a duplicate bubble (live check
 * 2026-12-24: one Send click showed the message twice whenever the echo
 * won the race). Messages without an id always append.
 */
export function appendGuestMessage(prev, msg) {
  const list = Array.isArray(prev) ? prev : [];
  if (!msg) return list;
  if (msg.id != null && list.some((m) => String(m?.id) === String(msg.id))) return list;
  return [...list, msg];
}

export function groupGuestMessagesByDay(messages) {
  const groups = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    const key = dayKeyOf(m?.created_at);
    const last = groups[groups.length - 1];
    if (key !== null && (!last || last.dayKey !== key)) {
      groups.push({ dayKey: key, messages: [m] });
    } else if (last) {
      last.messages.push(m);
    } else {
      groups.push({ dayKey: null, messages: [m] });
    }
  }
  return groups;
}
