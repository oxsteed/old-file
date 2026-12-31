'use strict';

/**
 * Group 3 (Recipient and sponsor, items 101-150): shared helpers for the
 * recipient/site-contact/sponsor surfaces.
 *
 * Party model (D-10, D-40): the booker pays and decides; the recipient is
 * who the work is for; the site contact is who is on site; the sponsor is
 * a third party who pays for one booking with their own card. Nobody but
 * the booker ever sees another party's payment details (D-41), and no
 * phone number is ever shown to a non-booker unmasked (D-43).
 *
 * This module owns no routes. It is required by bookingRecipientController
 * and, for the completion/arrival notices, by bookingController. It
 * requires only db/notification/socket/email, so there is no cycle.
 */

const crypto = require('crypto');
const pool = require('../db');
const {withTransaction}=require('../utils/transaction');
const logger = require('../utils/logger');
const { sendNotification } = require('./notificationService');
const { broadcastToUser } = require('./socketService');
const { sendEmail } = require('../utils/email');
const { bearerTokenCandidates, matchesBearerToken } = require('../security/bearerTokens');
const { decryptBookingUpdateEmail } = require('../security/contactFields');

const VISIT_REMINDER_TYPES = Object.freeze({
  reminder: 'booking_visit_reminder',
  arrived: 'booking_provider_arrived',
  completed: 'booking_visit_completed',
});

/** Mask a phone number to its last two digits (D-43). */
function maskPhone(phone) {
  const value = String(phone || '');
  if (!value) return null;
  let kept = 0;
  let out = '';
  for (let i = value.length - 1; i >= 0; i -= 1) {
    const ch = value[i];
    if (/[0-9]/.test(ch) && kept < 2) {
      kept += 1;
      out = ch + out;
    } else if (/[0-9]/.test(ch)) {
      out = '•' + out;
    } else {
      out = ch + out;
    }
  }
  return out;
}

/** Opaque fingerprint of a status/invite token for opt-out/archive rows. */
function tokenHash(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function isTokenShape(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

/**
 * Resolve who the caller is for one booking. The caller is identified by
 * an account id, a status/invite token, or both. Returns null for a
 * stranger. A sponsorship invite token resolves to the sponsor role with
 * its sponsorship id; the recipient and site-contact tokens resolve to
 * their roles. The booker and helper resolve by account only.
 */
async function resolveParty(booking, { userId = null, token = null } = {}) {
  const uid = userId ? String(userId) : null;
  if (uid && String(booking.customer_id) === uid) {
    return { role: 'booker', via: 'account', userId: uid };
  }
  if (uid && booking.helper_id && String(booking.helper_id) === uid) {
    return { role: 'helper', via: 'account', userId: uid };
  }
  if (uid && booking.recipient_user_id && String(booking.recipient_user_id) === uid) {
    return { role: 'recipient', via: 'account', userId: uid };
  }
  if (uid && booking.site_contact_user_id && String(booking.site_contact_user_id) === uid) {
    return { role: 'site_contact', via: 'account', userId: uid };
  }
  if (token && isTokenShape(token)) {
    // RS-01: a voided/declined/expired/refunded sponsorship token
    // resolves to nobody, matching the account path below. The link
    // reveals no service, date, or amount once it is revoked.
    // D-2860: stored forms are v1 hashes; legacy plaintext dual-reads
    // through the same compare, and a leaked stored hash never matches.
    if (matchesBearerToken(token, booking.recipient_token)) {
      return { role: 'recipient', via: 'token', userId: uid, token };
    }
    if (matchesBearerToken(token, booking.status_token)) {
      return { role: 'site_contact', via: 'token', userId: uid, token };
    }
    // D-2860: an alternate-delivery credential resolves to its link
    // kind for this booking only, until revoked with the role link.
    const { rows: deliveryRows } = await pool.query(
      `SELECT id, link_kind FROM booking_link_deliveries
        WHERE booking_id = $1 AND token = ANY($2::text[]) AND revoked_at IS NULL
        LIMIT 1`,
      [booking.id, bearerTokenCandidates(token)]
    );
    if (deliveryRows.length) {
      return {
        role: deliveryRows[0].link_kind === 'recipient' ? 'recipient' : 'site_contact',
        via: 'token', userId: uid, token,
        deliveryId: String(deliveryRows[0].id),
      };
    }
    const { rows } = await pool.query(
      `SELECT id, sponsor_user_id FROM booking_sponsorships
        WHERE invite_token = ANY($1::text[]) AND booking_id = $2
          AND status IN ('invited', 'accepted', 'paid') LIMIT 1`,
      [bearerTokenCandidates(token), booking.id]
    );
    if (rows.length) {
      return {
        role: 'sponsor',
        via: 'token',
        userId: uid,
        token,
        sponsorshipId: String(rows[0].id),
        sponsorUserId: rows[0].sponsor_user_id ? String(rows[0].sponsor_user_id) : null,
      };
    }
  }
  if (uid) {
    const { rows } = await pool.query(
      `SELECT id FROM booking_sponsorships
        WHERE booking_id = $1 AND sponsor_user_id = $2
          AND status IN ('invited', 'accepted', 'paid')
        LIMIT 1`,
      [booking.id, uid]
    );
    if (rows.length) {
      return { role: 'sponsor', via: 'account', userId: uid, sponsorshipId: String(rows[0].id) };
    }
  }
  return null;
}

/**
 * D-2860: alternate-delivery credentials die with the role link they
 * were delivered under. Renewal/revocation revokes every delivery;
 * replacement/removal revokes only that kind. Best-effort callers log.
 */
async function revokeLinkDeliveries(bookingId, kind = null, db = pool) {
  const { rowCount } = await db.query(
    `UPDATE booking_link_deliveries
        SET revoked_at = CURRENT_TIMESTAMP
      WHERE booking_id = $1 AND revoked_at IS NULL
        AND ($2::text IS NULL OR link_kind = $2)`,
    [bookingId, kind]
  );
  return rowCount;
}

async function loadBooking(bookingId) {
  const { rows } = await pool.query('SELECT * FROM booking_requests WHERE id = $1', [bookingId]);
  return rows[0] || null;
}

/** True when this party muted notifications for this booking (item 146). */
async function isMuted(bookingId, { userId = null, token = null, partyRef = null } = {}) {
  // G3-B1: party_ref is the stable party identity (role for recipient /
  // site_contact, sponsorship id for a sponsor) and survives token
  // rotation; token_hash remains a legacy fallback for rows written
  // before party_ref existed.
  const { rows } = await pool.query(
    `SELECT 1 FROM booking_notification_opt_outs
      WHERE booking_id = $1
        AND (($2::uuid IS NOT NULL AND user_id = $2)
          OR ($3::text IS NOT NULL AND token_hash = $3)
          OR ($4::text IS NOT NULL AND party_ref = $4))
      LIMIT 1`,
    [bookingId, userId || null, token ? tokenHash(token) : null, partyRef || null]
  );
  return rows.length > 0;
}

/**
 * Notify one account party about a booking, unless they muted this
 * booking. Best-effort: a failed send never breaks the caller's write.
 */
async function notifyAccountPartyDetailed({ booking, userId, type, body, data = {}, actionUrl = '/my-bookings', idempotencyKey }) {
  if (!userId) return { delivered: false, reason: 'no_target' };
  try {
    if (await isMuted(booking.id, { userId: String(userId) })) {
      return { delivered: false, reason: 'muted' };
    }
  } catch (err) {
    logger.warn('Recipient mute check failed; notifying anyway', { error: err.message });
  }
  try {
    broadcastToUser(String(userId), 'booking:updated', { bookingId: booking.id, status: booking.status });
    await sendNotification({
      userId: String(userId),
      type,
      body,
      data: { bookingId: booking.id, ...data },
      action_url: actionUrl,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
    return { delivered: true, reason: 'delivered' };
  } catch (err) {
    logger.warn('Failed to notify booking party', { bookingId: booking.id, type, error: err.message });
    return { delivered: false, reason: 'send_failed' };
  }
}

async function notifyAccountParty(args) {
  const result = await notifyAccountPartyDetailed(args);
  return result.delivered;
}

/** Email the token parties who registered for visit updates (D-51). */
async function emailTokenParties(booking, kind, { subject, text }) {
  try {
    const { rows } = await pool.query(
      `SELECT id,link_kind, email, email_encrypted, booking_id
         FROM booking_link_update_emails WHERE booking_id = $1`,
      [booking.id]
    );
    for (const row of rows) {
      // G3-12 (item 146): a token party who opted out stops getting
      // emails. D-2860: the stable party_ref is the opt-out identity;
      // the stored role token is a hash and is never read back here.
      try {
        if (await isMuted(booking.id, { partyRef: row.link_kind })) continue;
      } catch (err) {
        logger.warn('Recipient mute check failed; skipping email', { error: err.message });
        continue;
      }
      try {
        await withTransaction(pool,async client=>{
          const {rows:[current]}=await client.query('SELECT * FROM booking_link_update_emails WHERE id=$1 FOR SHARE',[row.id]);
          if(!current)return;
          await sendEmail({to:decryptBookingUpdateEmail(current),subject,
            text:`${text}\n\nService: ${booking.service_name || ''}\nDate: ${booking.requested_date || ''}\n`});
        },'booking_recipient_update_email');
      } catch (err) {
        logger.warn('Failed to email token party', { bookingId: booking.id, kind, error: err.message });
      }
    }
  } catch (err) {
    logger.warn('Failed to load token update emails', { bookingId: booking.id, error: err.message });
  }
}

/** The visit happened: tell the recipient and site contact (item 105). */
async function notifyVisitCompleted(booking) {
  const body = `${booking.service_name}, ${booking.requested_date}`;
  await notifyAccountParty({
    booking,
    userId: booking.recipient_user_id,
    type: VISIT_REMINDER_TYPES.completed,
    body,
    actionUrl: '/my-bookings',
    idempotencyKey: `booking-visit-completed:${booking.id}:recipient`,
  });
  await notifyAccountParty({
    booking,
    userId: booking.site_contact_user_id,
    type: VISIT_REMINDER_TYPES.completed,
    body,
    actionUrl: '/my-bookings',
    idempotencyKey: `booking-visit-completed:${booking.id}:site-contact`,
  });
  await emailTokenParties(booking, 'completed', {
    subject: 'Your visit is complete',
    text: `The visit for ${booking.service_name} is complete.`,
  });
}

/** The provider arrived: tell the booker, recipient, and site contact (item 103). */
async function notifyProviderArrived(booking) {
  const body = `${booking.service_name}, ${booking.requested_date}`;
  await notifyAccountParty({
    booking,
    userId: booking.customer_id,
    type: VISIT_REMINDER_TYPES.arrived,
    body,
    actionUrl: '/my-bookings',
    idempotencyKey: `booking-visit-arrived:${booking.id}:booker`,
  });
  await notifyAccountParty({
    booking,
    userId: booking.recipient_user_id,
    type: VISIT_REMINDER_TYPES.arrived,
    body,
    actionUrl: '/my-bookings',
    idempotencyKey: `booking-visit-arrived:${booking.id}:recipient`,
  });
  await notifyAccountParty({
    booking,
    userId: booking.site_contact_user_id,
    type: VISIT_REMINDER_TYPES.arrived,
    body,
    actionUrl: '/my-bookings',
    idempotencyKey: `booking-visit-arrived:${booking.id}:site-contact`,
  });
  await emailTokenParties(booking, 'arrived', {
    subject: 'Your provider has arrived',
    text: `The provider for ${booking.service_name} has arrived.`,
  });
}

/** One notice to the booker about a recipient/site-contact act (D-44). */
async function notifyHelperOfSiteAction(booking, { actionLabel, detail, idempotencyKey }) {
  if (!booking.helper_id) return false;
  return notifyAccountParty({
    booking,
    userId: booking.helper_id,
    type: 'booking_site_action',
    body: `${booking.service_name}: ${actionLabel}${detail ? ` (${detail})` : ''}`,
    data: { actionLabel },
    actionUrl: '/calendar',
    idempotencyKey: idempotencyKey ? `${idempotencyKey}:helper` : undefined,
  });
}

/**
 * N3: email a sponsor at sponsor_email about an adjustment or refund.
 * A token-only sponsor has no account notification, so without this the
 * invite address never hears about charges, voids, or refunds. Honors
 * the sponsor's opt-out (account row or stable sponsorship party_ref).
 */
async function emailSponsorUpdate(booking, sponsorship, note) {
  const email = String(sponsorship?.sponsor_email || '').trim().toLowerCase();
  if (!email) return false;
  try {
    if (await isMuted(booking.id, {
      userId: sponsorship.sponsor_user_id ? String(sponsorship.sponsor_user_id) : null,
      partyRef: String(sponsorship.id),
    })) return false;
  } catch (err) {
    logger.warn('Sponsor mute check failed; emailing anyway', { error: err.message });
  }
  try {
    await sendEmail({
      to: email,
      subject: 'Update on the booking you sponsored',
      text: `${booking.service_name || 'Your sponsored booking'}: ${note}\n\nDate: ${booking.requested_date || ''}\n`,
    });
    return true;
  } catch (err) {
    logger.warn('Failed to email sponsor update', { bookingId: booking.id, error: err.message });
    return false;
  }
}

/**
 * G3S-1: site-action notice to the business assignee and crew on the
 * booking's linked appointment, not only booking.helper_id. A business
 * booking often has no helper_id; the people actually at the door are
 * the appointment staff and non-declined crew.
 */
async function notifyBusinessCrewOfSiteAction(booking, { actionLabel, detail, idempotencyKey, excludeUserId = null }) {
  if (!booking.business_id || !booking.business_appointment_id) return 0;
  let userIds = [];
  try {
    const { rows } = await pool.query(
      `SELECT a.staff_id AS user_id FROM business_appointments a
        WHERE a.id = $1 AND a.business_id = $2 AND a.staff_id IS NOT NULL
       UNION
       SELECT c.user_id FROM business_appointment_crew c
        WHERE c.appointment_id = $1 AND c.attendance <> 'declined'`,
      [booking.business_appointment_id, booking.business_id]
    );
    userIds = rows.map((r) => String(r.user_id));
  } catch (err) {
    logger.warn('Failed to resolve business crew for site action', { error: err.message });
    return 0;
  }
  let sent = 0;
  for (const userId of userIds) {
    if (excludeUserId && userId === String(excludeUserId)) continue;
    if (booking.helper_id && userId === String(booking.helper_id)) continue;
    const ok = await notifyAccountParty({
      booking,
      userId,
      type: 'booking_site_action',
      body: `${booking.service_name}: ${actionLabel}${detail ? ` (${detail})` : ''}`,
      data: { actionLabel },
      actionUrl: '/calendar',
      idempotencyKey: idempotencyKey ? `${idempotencyKey}:crew:${userId}` : undefined,
    });
    if (ok) sent += 1;
  }
  return sent;
}

async function notifyBookerOfSiteAction(booking, { actionLabel, detail, idempotencyKey }) {
  return notifyAccountParty({
    booking,
    userId: booking.customer_id,
    type: 'booking_site_action',
    body: `${booking.service_name}: ${actionLabel}${detail ? ` (${detail})` : ''}`,
    data: { actionLabel },
    actionUrl: '/my-bookings',
    // Stable per event (G3-30): callers pass the action/ticket row id so
    // a retry or double-submit dedupes instead of double-sending.
    idempotencyKey: idempotencyKey || `booking-site-action:${booking.id}:${detail || actionLabel}`,
  });
}

/** Sums over a booking's sponsorships, by live status. */
async function sponsorshipTotals(bookingId) {
  const { rows } = await pool.query(
    `SELECT status, COALESCE(SUM(amount_cents), 0)::int AS cents
       FROM booking_sponsorships WHERE booking_id = $1 GROUP BY status`,
    [bookingId]
  );
  const totals = { invited: 0, accepted: 0, declined: 0, paid: 0, expired: 0, refunded: 0, voided: 0 };
  for (const row of rows) totals[row.status] = Number(row.cents || 0);
  totals.live = totals.invited + totals.accepted + totals.paid;
  return totals;
}

/** Cents already paid by sponsors toward this booking (D-40, D-581). */
async function paidSponsorshipCents(bookingId) {
  // D-581: paid additional charges are extra work on top of the booking
  // total, so they never reduce the booker's remaining amount.
  const totals = await sponsorshipTotals(bookingId);
  return totals.paid;
}

/** Helper name for provider-identity confirmation (D-42). */
async function helperName(helperId) {
  if (!helperId) return null;
  const { rows } = await pool.query(
    'SELECT first_name, last_name FROM users WHERE id = $1 LIMIT 1',
    [helperId]
  );
  if (!rows.length) return null;
  const first = String(rows[0].first_name || '').trim();
  const last = String(rows[0].last_name || '').trim();
  return {
    firstName: first || null,
    lastName: last || null,
    fullName: [first, last].filter(Boolean).join(' ') || null,
    // Door check on the public page: first name plus last initial only.
    doorName: first ? `${first} ${last ? `${last[0]}.` : ''}`.trim() : null,
  };
}

/**
 * Visit reminders (item 102, D-46). The booking maintenance sweep calls
 * this every 15 minutes: one reminder per linked account party when the
 * visit is tomorrow, recorded so retries never double-send. Token parties
 * with a registered update email get the same reminder by email.
 */
async function sendVisitReminders() {
  const { rows: bookings } = await pool.query(
    `SELECT * FROM booking_requests
      WHERE status IN ('pending', 'accepted')
        AND requested_date = (CURRENT_DATE + INTERVAL '1 day')::date
        AND (recipient_user_id IS NOT NULL OR site_contact_user_id IS NOT NULL
             OR EXISTS (SELECT 1 FROM booking_link_update_emails e WHERE e.booking_id = booking_requests.id))`
  );
  let sent = 0;
  for (const booking of bookings) {
    for (const [role, userId] of [
      ['recipient', booking.recipient_user_id],
      ['site_contact', booking.site_contact_user_id],
    ]) {
      if (!userId) continue;
      // G3-24: the dedupe row is written only after the send succeeds
      // (or the party is muted, which is a deliberate end-state). A
      // failed send leaves no row, so the next sweep retries it.
      if (await isMuted(booking.id, { userId: String(userId) })) {
        await pool.query(
          `INSERT INTO booking_visit_reminders (booking_id, party_role)
           VALUES ($1, $2) ON CONFLICT (booking_id, party_role) DO NOTHING`,
          [booking.id, role]
        );
        continue;
      }
      const already = await pool.query(
        `SELECT 1 FROM booking_visit_reminders WHERE booking_id = $1 AND party_role = $2`,
        [booking.id, role]
      );
      if (already.rows.length) continue;
      const ok = await notifyAccountParty({
        booking,
        userId,
        type: VISIT_REMINDER_TYPES.reminder,
        body: `${booking.service_name}, ${booking.requested_date}`,
        actionUrl: '/my-bookings',
        idempotencyKey: `booking-visit-reminder:${booking.id}:${role}`,
      });
      if (ok) {
        await pool.query(
          `INSERT INTO booking_visit_reminders (booking_id, party_role)
           VALUES ($1, $2) ON CONFLICT (booking_id, party_role) DO NOTHING`,
          [booking.id, role]
        );
        sent += 1;
      }
    }
    // An account notification must not mark registered emails delivered.
    // Each registered address has its own reminder date.
    const { rows: emailRows } = await pool.query(
      `SELECT id,link_kind,email,email_encrypted,booking_id FROM booking_link_update_emails
        WHERE booking_id=$1 AND reminder_date IS DISTINCT FROM $2::date`,
      [booking.id,booking.requested_date]);
    for(const emailRow of emailRows){
      if(await isMuted(booking.id,{partyRef:emailRow.link_kind}))continue;
      try{
        const delivered=await withTransaction(pool,async client=>{
          const {rows:[current]}=await client.query(`SELECT e.* FROM booking_link_update_emails e
            JOIN booking_requests b ON b.id=e.booking_id
            WHERE e.id=$1 AND e.reminder_date IS DISTINCT FROM b.requested_date
              AND b.requested_date=$2::date AND b.status IN ('pending','accepted') FOR UPDATE OF e`,
            [emailRow.id,booking.requested_date]);
          if(!current)return false;
          const delivery=await sendEmail({to:decryptBookingUpdateEmail(current),
            subject:'Reminder: your visit is tomorrow',
            text:`Reminder: the visit for ${booking.service_name} is tomorrow, ${booking.requested_date}.\n`});
          if(delivery?.success===false||delivery?.sent===false)return false;
          await client.query('UPDATE booking_link_update_emails SET reminder_date=$2::date WHERE id=$1',[emailRow.id,booking.requested_date]);
          return true;
        },'booking_recipient_email_reminder');
        if(delivered)sent++;
      }catch(err){logger.warn('Failed to email visit reminder',{bookingId:booking.id,error:err.message});}
    }
  }
  return { sent, checked: bookings.length };
}

/**
 * D-588 (item 120, R50): when the removed party has no account, the
 * removal notice rides their registered update email. Returns 'email'
 * when at least one notice was attempted, else 'none'. An account party
 * is notified in-app (notifyAccountParty), never by this helper. A
 * removal notice is about the party's own access ending, not
 * marketing, so it is sent even when the party opted out of updates.
 * (sendEmail only throws on transport failure; an unconfigured
 * provider returns a failure object, which the caller treats the same
 * way as the inline D-588 code did: the attempt is the record.)
 */
async function notifyRemovedPartyByEmail(booking, kind, removedRows=null) {
  const { rows } = removedRows?{rows:removedRows}:await pool.query(
    `SELECT email, email_encrypted, booking_id FROM booking_link_update_emails
      WHERE booking_id = $1 AND link_kind = $2`,
    [booking.id, kind]
  );
  if (!rows.length) return 'none';
  let sent = false;
  for (const row of rows) {
    try {
      await sendEmail({
        to: decryptBookingUpdateEmail(row),
        subject: 'Your access to a booking visit has ended',
        text: `Your access to the visit for ${booking.service_name} on ${booking.requested_date} has been removed by the booker. The status link no longer works.`,
      });
      sent = true;
    } catch (err) {
      logger.warn('Failed to email removal notice', { bookingId: booking.id, error: err.message });
    }
  }
  return sent ? 'email' : 'none';
}

module.exports = {
  maskPhone,
  tokenHash,
  isTokenShape,
  resolveParty,
  revokeLinkDeliveries,
  loadBooking,
  isMuted,
  notifyAccountParty,
  notifyAccountPartyDetailed,
  notifyHelperOfSiteAction,
  notifyBusinessCrewOfSiteAction,
  emailSponsorUpdate,
  notifyRemovedPartyByEmail,
  notifyBookerOfSiteAction,
  notifyVisitCompleted,
  notifyProviderArrived,
  emailTokenParties,
  sponsorshipTotals,
  paidSponsorshipCents,
  helperName,
  sendVisitReminders,
  VISIT_REMINDER_TYPES,
};
