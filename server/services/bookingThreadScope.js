'use strict';

/** Booking thread IDs are caller-provided. Scope them to the booking parties
 * before reading agreements, persisting links or posting lifecycle messages. */
async function canLinkBookingThread(db, { conversationId, guestSessionId, customerId, helperId, businessId }) {
  const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
  if (conversationId) {
    if (!uuid(conversationId)) return false;
    const { rows } = await db.query(
      `SELECT 1 FROM conversations c WHERE c.id=$1 AND c.customer_id=$2
       AND c.helper_id=$3 AND c.business_id IS NOT DISTINCT FROM $4::int`,
      [conversationId, customerId, helperId, businessId || null]
    );
    if (!rows.length) return false;
  }
  if (guestSessionId) {
    if (!uuid(guestSessionId)) return false;
    const { rows } = await db.query(
      `SELECT 1 FROM guest_profile_chat_inbound g WHERE g.id=$1 AND g.claimed_user_id=$2
       AND g.helper_id=$3 AND g.business_id IS NOT DISTINCT FROM $4::int
       AND ($5::uuid IS NULL OR g.claimed_conversation_id=$5::uuid)`,
      [guestSessionId, customerId, helperId, businessId || null, conversationId || null]
    );
    if (!rows.length) return false;
  }
  return true;
}

function matchesGuestBookingRequest(booking, { guestId, helperId, businessId, body }) {
  const dateOf = value => value instanceof Date ? value.toISOString().slice(0,10) : String(value || '').slice(0,10);
  return String(booking.guest_session_id || '') === String(guestId || '')
    && String(booking.helper_id || '') === String(helperId || '')
    && String(booking.business_id || '') === String(businessId || '')
    && dateOf(booking.requested_date) === dateOf(body.requestedDate || body.date)
    && String(booking.requested_start_time).slice(0,5) === String(body.requestedStartTime || body.start).slice(0,5)
    && String(booking.requested_end_time).slice(0,5) === String(body.requestedEndTime || body.end).slice(0,5)
    && (body.serviceId == null && body.service_id == null || String(booking.service_id || '') === String(body.serviceId ?? body.service_id ?? ''))
    && (!(body.serviceName || body.service_name) || String(booking.service_name) === String(body.serviceName || body.service_name).trim());
}

module.exports = { canLinkBookingThread, matchesGuestBookingRequest };
