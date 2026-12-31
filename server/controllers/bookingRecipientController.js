'use strict';

const { userContactRead: contactRead } = require('../security/userContactRead');
/**
 * Group 3 (Recipient and sponsor, roadmap items 101-150).
 *
 * Everything the recipient, the site contact, and the sponsor do on a
 * booking, on top of the G-6/G-7 foundation (recipient/site-contact
 * columns, tokens, consent, chat admission, jobs carry-over).
 *
 * Party model: the booker pays and decides; the recipient is who the work
 * is for; the site contact is who is on site; the sponsor is a third
 * party who pays for one booking with their own card (D-40). Amounts are
 * visible only to the booker and, for their own payment, to the sponsor
 * (D-41). Phone numbers are masked in every non-booker view (D-43).
 *
 * Two entry shapes: account endpoints under /bookings/:id/... (requireAuth)
 * and token endpoints under /bookings/status/:token/... (public, token
 * gated, mirroring respondToRecipientInvite). Both resolve through
 * bookingRecipientService.resolveParty and share the same core functions.
 */

const crypto = require('crypto');
const pool = require('../db');
const {withTransaction}=require('../utils/transaction');
const logger = require('../utils/logger');
const { sendValidationError, sendError } = require('../utils/apiError');
const { sendNotification } = require('../services/notificationService');
const { broadcastToUser } = require('../services/socketService');
const { uploadFile, getSignedDownloadUrl } = require('../utils/storage');
const { scheduleSupportMessageNotifications } = require('../services/supportNotificationService');
const { createSupportCase } = require('../services/supportCaseService');
const { sendEmail } = require('../utils/email');
const { recordException } = require('../services/reconciliationExceptions');
const recipientSvc = require('../services/bookingRecipientService');
const { issueBearerToken, bearerTokenCandidates } = require('../security/bearerTokens');
const {
  encryptBookingUpdateEmail, bookingUpdateEmailBlindIndex, userEmailBlindIndex,
} = require('../security/contactFields');

const SITE_ACTION_TYPES = [
  'acknowledge_instructions', 'request_callback', 'suggest_window',
  'report_entry_problem', 'confirm_handoff', 'acknowledge_completion',
];
const SITE_ACTION_LABELS = {
  acknowledge_instructions: 'Acknowledged arrival instructions',
  request_callback: 'Requested a callback',
  suggest_window: 'Suggested an access window',
  report_entry_problem: 'Reported an entry problem',
  confirm_handoff: 'Confirmed handoff',
  acknowledge_completion: 'Acknowledged completion',
};
const SUPPORT_KINDS = ['general', 'missed_provider', 'payment', 'callback'];
const SUPPORT_CATEGORIES = { general: 'general', missed_provider: 'general', payment: 'billing', callback: 'general' };
const MAX_SPONSORSHIP_CENTS = 5000000;
const MIN_SPONSORSHIP_CENTS = 50;

function inviteLinkUsable(booking) {
  if (!booking) return false;
  if (booking.status_token_revoked_at) return false;
  if (booking.status_token_expires_at && new Date(booking.status_token_expires_at) <= new Date()) return false;
  return true;
}

async function logBookingAudit(bookingId, action, actorId, actorType, oldStatus, newStatus) {
  try {
    await pool.query(
      `INSERT INTO booking_request_audit_log (booking_request_id, action, actor_id, actor_type, old_status, new_status)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [bookingId, action, actorId, actorType, oldStatus, newStatus]
    );
  } catch (err) {
    logger.warn('Failed to log booking audit', { error: err.message });
  }
}

function stripeClient() {
  return require('../practice/stripeClient.js').getStripeClient();
}

function requireStripe(res) {
  if (!process.env.STRIPE_SECRET_KEY) {
    sendError(res, 503, 'Card payments are not configured', 'stripe_not_configured');
    return null;
  }
  return stripeClient();
}

function cleanText(value, max) {
  return String(value || '').trim().slice(0, max) || null;
}

function cleanCents(value) {
  const cents = Math.round(Number(value));
  if (!Number.isFinite(cents)) return null;
  return cents;
}

function isUuid(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

// Email invite links use the same public base as the other invite flows.
function safeBaseUrl() {
  return String(process.env.PUBLIC_APP_URL || process.env.APP_URL || 'https://oxsteed.com').replace(/\/$/, '');
}

/**
 * Gross the booking is worth, for the sponsor cap (D-581): the declared
 * gross when set, else the booker's intent amount, else the per-invite
 * maximum as the total cap (a fresh booking with no declared amount).
 */
function sponsorshipGross(booking) {
  const gross = Number(booking.gross_amount_cents || 0);
  if (gross > 0) return gross;
  const declared = Number(booking.payment_amount_cents || 0);
  if (declared > 0) return declared;
  return MAX_SPONSORSHIP_CENTS;
}

/**
 * Cents the booker has already collected on their own intent (G3-3).
 * payment_amount_cents is the booker's net charge (gross minus promo
 * minus sponsorships already paid when the intent was minted), so a
 * paid booker leg counts toward the cap exactly once: paid sponsors +
 * paid booker + a new sponsor payment may not exceed gross minus
 * promo. A fully sponsored booking has no booker intent, so it counts
 * zero here and its paid sponsorships carry the cap alone.
 */
function bookerPaidCents(booking) {
  if (!booking || booking.payment_status !== 'paid' || !booking.stripe_payment_intent_id) return 0;
  const cents = Number(booking.payment_amount_cents || 0);
  return Number.isFinite(cents) && cents > 0 ? cents : 0;
}

/** Payer-collected cap for a booking: gross minus platform promo. */
function sponsorshipCapCents(booking) {
  return sponsorshipGross(booking) - Number(booking?.promo_discount_cents || 0);
}

/** True when paying this amount would push collections past the cap. */
async function sponsorshipWouldExceedGross(booking, amountCents) {
  const paid = await recipientSvc.paidSponsorshipCents(booking.id);
  return paid + bookerPaidCents(booking) + Number(amountCents) > sponsorshipCapCents(booking);
}

/** The sponsor (account or token) may act on this sponsorship row. */
function isOwnSponsorship(party, sponsorship) {
  if (!sponsorship) return false;
  if (party.sponsorshipId && String(party.sponsorshipId) === String(sponsorship.id)) return true;
  return Boolean(
    sponsorship.sponsor_user_id && party.userId
    && String(sponsorship.sponsor_user_id) === String(party.userId)
  );
}

/**
 * Best-effort refund of a succeeded sponsor intent (D-595): the money
 * never strands when a payment is refused after Stripe already captured
 * it. A failed refund is a reconciliation exception for operators.
 */
async function refundIntentBestEffort(stripe, intentId, bookingId, reason, expectedAmountCents) {
  if (!stripe || !intentId) return false;
  try {
    // R1: refund only the row's own amount, and verify the refund
    // evidence (id, amount, currency, intent) before reporting the
    // money back, like the terminal settlement leg does. Callers must
    // have verified the intent belongs to the row before calling.
    const expected = Number(expectedAmountCents);
    const refund = await stripe.refunds.create(
      {
        payment_intent: intentId,
        ...(Number.isSafeInteger(expected) && expected > 0 ? { amount: expected } : {}),
        metadata: { booking_request_id: String(bookingId), reason },
      },
      { idempotencyKey: `booking-sponsorship:${intentId}:refund:${reason}` },
    );
    const refundIntentId = typeof refund?.payment_intent === 'string'
      ? refund.payment_intent : refund?.payment_intent?.id || null;
    if (!refund || typeof refund.id !== 'string' || !refund.id.trim()
      || (Number.isSafeInteger(expected) && expected > 0 && Number(refund.amount) !== expected)
      || String(refund.currency || '').toLowerCase() !== 'usd'
      || refundIntentId !== intentId) {
      throw new Error('Stripe sponsorship refund did not match the stored payment');
    }
    return true;
  } catch (err) {
    logger.warn('Failed to refund sponsor intent', { bookingId, intentId, reason, error: err.message });
    try {
      await recordException({
        domain: 'payment_refund',
        referenceId: String(bookingId),
        severity: 'critical',
        summary: `Sponsor intent refund failed for booking ${bookingId}`,
        details: { bookingId: String(bookingId), intentId, reason, lastError: String(err.message || '').slice(0, 500) },
      });
    } catch (_) { /* recordException never throws; guard anyway */ }
    return false;
  }
}

// ─── party loading ────────────────────────────────────────────────────────

/** Account endpoint: load the booking and resolve the caller's party. */
async function loadAccountBooking(req, res, allowedRoles) {
  const bookingId = String(req.params.bookingId || '');
  if (!isUuid(bookingId)) {
    sendError(res, 404, 'Booking request not found');
    return null;
  }
  const booking = await recipientSvc.loadBooking(bookingId);
  if (!booking) {
    sendError(res, 404, 'Booking request not found');
    return null;
  }
  const party = await recipientSvc.resolveParty(booking, { userId: req.user?.id });
  if (!party || (allowedRoles && !allowedRoles.includes(party.role))) {
    sendError(res, 403, 'You do not have access to this booking');
    return null;
  }
  return { booking, party };
}

/** Token endpoint: load the booking by its status/invite token. */
async function loadTokenBooking(req, res, allowedRoles, opts = {}) {
  const token = String(req.params.token || '');
  if (!recipientSvc.isTokenShape(token)) {
    sendError(res, 404, 'Booking status link not found');
    return null;
  }
  // D-2860: candidate lookup dual-reads v1 hashes and legacy plaintext.
  const candidates = bearerTokenCandidates(token);
  let { rows } = await pool.query(
    `SELECT * FROM booking_requests
      WHERE status_token = ANY($1::text[]) OR recipient_token = ANY($1::text[])`,
    [candidates]
  );
  if (!rows.length) {
    // D-2860: alternate-delivery credential for its link kind.
    ({ rows } = await pool.query(
      `SELECT b.* FROM booking_link_deliveries d
         JOIN booking_requests b ON b.id = d.booking_id
        WHERE d.token = ANY($1::text[]) AND d.revoked_at IS NULL`,
      [candidates]
    ));
  }
  let booking = rows[0] || null;
  let party = null;
  if (booking) {
    party = await recipientSvc.resolveParty(booking, { userId: req.user?.id, token });
  }
  if (!booking || !party) {
    // A sponsorship invite token lives on its own row, not on the booking.
    const { rows: sponsorRows } = await pool.query(
      `SELECT b.*, s.status AS sponsorship_status, s.id AS sponsorship_id, s.sponsor_user_id AS sponsorship_sponsor_user_id FROM booking_sponsorships s JOIN booking_requests b ON b.id = s.booking_id
        WHERE s.invite_token = ANY($1::text[]) LIMIT 1`,
      [candidates]
    );
    booking = sponsorRows[0] || null;
    if (booking) party = await recipientSvc.resolveParty(booking, { userId: req.user?.id, token });
    // RS-01: a revoked (voided) or otherwise terminal sponsor link
    // gets the honest revoked state and nothing else: no service,
    // date, or amount rides along in the error.
    if (booking && !party && booking.sponsorship_status
      && !['invited', 'accepted', 'paid'].includes(booking.sponsorship_status)) {
      // Payment-confirm legs still resolve a closed row internally so
      // an own succeeded intent refunds and a foreign intent is
      // refused; their responses carry no service/date/amount. Every
      // read/preview leg gets the revoked state only.
      if (opts.allowClosedSponsor && booking.sponsorship_id) {
        party = {
          role: 'sponsor', via: 'token', userId: req.user?.id || null, token,
          sponsorshipId: String(booking.sponsorship_id),
          sponsorUserId: booking.sponsorship_sponsor_user_id
            ? String(booking.sponsorship_sponsor_user_id) : null,
          closedSponsorship: true,
        };
      } else {
        sendError(res, 404, 'This sponsor link was revoked', 'link_revoked');
        return null;
      }
    }
  }
  if (!booking || !party) {
    sendError(res, 404, 'Booking status link not found');
    return null;
  }
  if ((party.role === 'recipient' || party.role === 'site_contact') && !inviteLinkUsable(booking)) {
    sendError(res, 404, 'Booking status link not found');
    return null;
  }
  if (allowedRoles && !allowedRoles.includes(party.role)) {
    sendError(res, 403, 'You do not have access to this booking');
    return null;
  }
  return { booking, party, token };
}

// ─── shapes ───────────────────────────────────────────────────────────────

function sponsorshipShape(row, viewer) {
  const isBooker = viewer.role === 'booker';
  const isOwnSponsor = viewer.role === 'sponsor'
    && ((viewer.sponsorshipId && String(viewer.sponsorshipId) === String(row.id))
      || (viewer.userId && row.sponsor_user_id && String(viewer.userId) === String(row.sponsor_user_id)));
  const amountVisible = isBooker || isOwnSponsor;
  // D-968 (R24): a sponsorship invited before the name was stored at
  // invite time resolves the account name from the joined columns.
  const joinedName = [row.sponsor_first_name, row.sponsor_last_name].filter(Boolean).join(' ').trim() || null;
  return {
    id: String(row.id),
    bookingId: String(row.booking_id),
    sponsorName: row.sponsor_name || joinedName,
    sponsorEmail: isBooker || isOwnSponsor ? (row.sponsor_email || null) : null,
    amountCents: amountVisible ? Number(row.amount_cents) : null,
    currency: row.currency || 'USD',
    status: row.status,
    paymentDeadlineAt: row.payment_deadline_at || null,
    paidAt: row.paid_at || null,
    refundedAt: row.refunded_at || null,
    inviteTokenOnFile: Boolean(row.invite_token), // D-2860: never read back
    canRespond: isOwnSponsor && row.status === 'invited',
    canPay: isOwnSponsor && row.status === 'accepted',
    createdAt: row.created_at,
  };
}

function chargeShape(row, viewer) {
  const isBooker = viewer.role === 'booker';
  // G3-7: a sponsor sees an amount only for their own sponsorship's
  // charges; another sponsor's charges show the status, never the amount.
  const isOwnSponsor = viewer.role === 'sponsor'
    && viewer.sponsorshipId && String(viewer.sponsorshipId) === String(row.sponsorship_id);
  const amountVisible = isBooker || isOwnSponsor;
  return {
    id: String(row.id),
    sponsorshipId: String(row.sponsorship_id),
    amountCents: amountVisible ? Number(row.amount_cents) : null,
    currency: amountVisible ? (row.currency || 'USD') : null,
    reason: row.reason,
    status: row.status,
    paidAt: row.paid_at || null,
    refundedAt: row.refunded_at || null,
    canRespond: isOwnSponsor && row.status === 'requested',
    canPay: isOwnSponsor && row.status === 'accepted',
    createdAt: row.created_at,
  };
}

function siteActionShape(row, viewerRole) {
  const details = row.details || {};
  // G3R-1: the provider gets the operational detail only (the window or
  // the entry problem). Free-text notes, messages, and handoff names
  // stay with the booker, recipient, and site contact.
  const visibleDetails = viewerRole === 'helper'
    ? Object.fromEntries(
      ['window', 'problem'].filter((key) => details[key] != null).map((key) => [key, details[key]]),
    )
    : details;
  return {
    id: String(row.id),
    actorType: row.actor_type,
    actionType: row.action_type,
    label: SITE_ACTION_LABELS[row.action_type] || row.action_type,
    details: visibleDetails,
    receiptId: String(row.id),
    createdAt: row.created_at,
  };
}

async function checklistFor(booking) {
  const { rows: actions } = await pool.query(
    `SELECT action_type, created_at FROM booking_site_actions WHERE booking_id = $1 ORDER BY created_at ASC`,
    [booking.id]
  );
  const byType = {};
  for (const row of actions) {
    if (!byType[row.action_type]) byType[row.action_type] = row.created_at;
  }
  const { rows: photos } = await pool.query(
    'SELECT COUNT(*)::int AS n, MAX(created_at) AS at FROM booking_site_photos WHERE booking_id = $1',
    [booking.id]
  );
  const { rows: callbacks } = await pool.query(
    'SELECT COUNT(*)::int AS n, MAX(created_at) AS at FROM booking_callbacks WHERE booking_id = $1',
    [booking.id]
  );
  const item = (key, doneAt) => ({ key, done: Boolean(doneAt), doneAt: doneAt || null });
  return {
    items: [
      item('instructions_acknowledged', byType.acknowledge_instructions),
      item('access_window_suggested', byType.suggest_window),
      item('entry_problem_reported', byType.report_entry_problem),
      item('handoff_confirmed', byType.confirm_handoff),
      item('completion_acknowledged', byType.acknowledge_completion),
      item('photos_contributed', photos[0]?.n > 0 ? photos[0].at : null),
      item('callback_requested', callbacks[0]?.n > 0 ? callbacks[0].at : null),
    ],
    counts: { actions: actions.length, photos: photos[0]?.n || 0, callbacks: callbacks[0]?.n || 0 },
  };
}

/**
 * Participant summary (items 131-135): labels, authority, scope, and the
 * payment responsibility breakdown. Amounts follow D-41: the booker sees
 * every amount, a sponsor sees only their own, the recipient and site
 * contact see who pays and never an amount.
 */
async function summaryFor(booking, party) {
  const helper = await recipientSvc.helperName(booking.helper_id);
  const totals = await recipientSvc.sponsorshipTotals(booking.id);
  const paidSponsored = await recipientSvc.paidSponsorshipCents(booking.id);
  const { rows: sponsorships } = await pool.query(
    `SELECT s.*, u.first_name AS sponsor_first_name, u.last_name AS sponsor_last_name
       FROM booking_sponsorships s LEFT JOIN users u ON u.id = s.sponsor_user_id
      WHERE s.booking_id = $1 ORDER BY s.created_at ASC`,
    [booking.id]
  );
  const { rows: jobRows } = await pool.query(
    `SELECT aftercare_instructions FROM jobs WHERE id = $1 LIMIT 1`,
    [booking.converted_to_job_id]
  );
  const isBooker = party.role === 'booker';
  const isToken = party.via === 'token';
  // G3R-2: the household prep arrival instructions are what the
  // recipient and site contact are asked to acknowledge, so they ride
  // the summary for the booker, recipient, and site contact only. The
  // sponsor never sees them, and accessibility needs (same prep row)
  // are never carried here.
  let arrivalInstructions = null;
  if (['booker', 'recipient', 'site_contact'].includes(party.role)) {
    const { rows: prepRows } = await pool.query(
      'SELECT arrival_instructions FROM household_visit_preps WHERE booking_id = $1 LIMIT 1',
      [booking.id]
    );
    arrivalInstructions = prepRows[0]?.arrival_instructions || null;
  }
  // D-596 (item 148) + G3-B1: archive is keyed to the stable party
  // (party_ref = role), so token rotation keeps it; token_hash and
  // user_id remain legacy/account fallbacks.
  let archived = false;
  let notificationsOptedOut = false;
  try {
    const { rows: archivedRows } = await pool.query(
      `SELECT 1 FROM booking_visit_archives
        WHERE booking_id = $1
          AND (party_ref = $2
            OR ($3::uuid IS NOT NULL AND user_id = $3)
            OR ($4::text IS NOT NULL AND token_hash = $4))
        LIMIT 1`,
      [booking.id, party.role, party.userId || null,
        party.token ? recipientSvc.tokenHash(party.token) : null]
    );
    archived = archivedRows.length > 0;
    notificationsOptedOut = await recipientSvc.isMuted(booking.id, {
      userId: party.userId || null,
      token: party.token || null,
      partyRef: party.role === 'sponsor' ? (party.sponsorshipId || null) : party.role,
    });
  } catch (err) {
    logger.warn('Failed to check visit archive', { error: err.message });
  }
  const payment = {
    bookerPays: true,
    sponsoredCents: isBooker ? paidSponsored : null,
    // Declared amount is the gross the booker named; the intent itself
    // carries the net (gross minus promo minus sponsorships). A fresh
    // booking carries no declared amount (NULL or 0) until payment starts.
    declaredCents: isBooker
      ? (Number(booking.gross_amount_cents || 0) > 0 ? Number(booking.gross_amount_cents)
        : (Number(booking.payment_amount_cents || 0) > 0 ? Number(booking.payment_amount_cents) : null))
      : null,
    promoDiscountCents: isBooker ? Number(booking.promo_discount_cents || 0) : null,
    remainingCents: null,
    // D-587 (item 135): the recipient and site contact see who pays —
    // each live sponsor's name and status, never an amount
    // (sponsorshipShape already nulls amounts for them).
    sponsors: sponsorships
      .filter((s) => isBooker || (party.role === 'sponsor' && party.sponsorshipId
        && String(party.sponsorshipId) === String(s.id))
        || ((party.role === 'recipient' || party.role === 'site_contact')
          && ['invited', 'accepted', 'paid'].includes(s.status)))
      .map((s) => sponsorshipShape(s, party)),
    sponsorCount: sponsorships.filter((s) => ['invited', 'accepted', 'paid'].includes(s.status)).length,
  };
  if (isBooker && payment.declaredCents != null) {
    payment.remainingCents = Math.max(0, payment.declaredCents - (payment.promoDiscountCents || 0) - paidSponsored - bookerPaidCents(booking));
  }
  return {
    bookingId: String(booking.id),
    serviceName: booking.service_name,
    status: booking.status,
    requestedDate: booking.requested_date,
    requestedStartTime: booking.requested_start_time,
    requestedEndTime: booking.requested_end_time,
    serviceLocation: booking.service_location,
    description: booking.description,
    labels: {
      requester: 'Booker',
      recipient: booking.recipient_name || null,
      siteContact: booking.site_contact_name || null,
      ownershipLabel: booking.recipient_name
        ? `Visit for ${booking.recipient_name}`
        : null,
    },
    authority: {
      booker: ['Manage the booking', 'Invite or replace a recipient, site contact, or sponsor', 'Share the receipt'],
      recipient: ['Read this booking', 'Accept or decline the visit', 'Cancel the booking', 'Acknowledge completion', 'Share feedback'],
      siteContact: ['Read the visit status', 'Coordinate site access', 'Confirm handoff', 'Message in the booking chat'],
      sponsor: ['Preview the sponsored amount', 'Accept or decline', 'Pay with your own card', 'Approve or decline additional charges'],
    },
    scope: {
      service: booking.service_name,
      schedule: `${booking.requested_date || ''} ${booking.requested_start_time || ''}-${booking.requested_end_time || ''}`.trim(),
      site: booking.service_location,
    },
    helper: isToken
      ? { doorName: ['accepted', 'completed'].includes(booking.status) ? (helper?.doorName || null) : null }
      : { name: helper?.fullName || null },
    payment,
    // G3-14 (D-48): care instructions appear once the visit is done,
    // matching the public page gate — never early via the summary.
    arrivalInstructions,
    careInstructions: booking.status === 'completed'
      ? (booking.care_instructions || jobRows[0]?.aftercare_instructions || null)
      : null,
    statusTokenExpiresAt: booking.status_token_expires_at || null,
    recipientConsentStatus: booking.recipient_consent_status || 'pending',
    receiptSharedWithRecipient: Boolean(booking.receipt_shared_with_recipient_at),
    // D-602 (G3-33): the relay hides the site-contact target when no
    // linked site-contact account exists (a relay there would silently
    // deliver nowhere).
    hasSiteContactAccount: Boolean(booking.site_contact_user_id),
    viewerRole: party.role,
    archived,
    notificationsOptedOut,
    // G3-B2: the recipient (account or token) can cancel an open visit.
    canCancel: party.role === 'recipient' && ['pending', 'accepted'].includes(booking.status),
  };
}

// ─── participant summary / sharing preview / checklist ────────────────────

exports.getParticipantSummary = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker', 'recipient', 'site_contact', 'sponsor']);
    if (!loaded) return;
    const { booking, party } = loaded;
    return res.json({ success: true, data: await summaryFor(booking, party) });
  } catch (err) {
    logger.error('Error fetching participant summary', { error: err.message });
    sendError(res, 500, 'Failed to fetch participant summary');
  }
};

exports.getTokenParticipantSummary = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact', 'sponsor']);
    if (!loaded) return;
    const { booking, party } = loaded;
    return res.json({ success: true, data: await summaryFor(booking, party) });
  } catch (err) {
    logger.error('Error fetching token participant summary', { error: err.message });
    sendError(res, 500, 'Failed to fetch participant summary');
  }
};

// D-601 (items 122/124/125/127): a signed-in sponsor discovers their own
// sponsorships from their account. getMyBookingRequests never lists them
// (booker/recipient/site-contact rows only), so without this endpoint a
// sponsor with an account had no way to find a sponsorship except the
// emailed token link. Read-only, own rows only, fail-closed.
exports.listMySponsorships = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT s.*, b.service_name, b.status AS booking_status, b.requested_date,
              b.requested_start_time, b.requested_end_time, b.service_location
         FROM booking_sponsorships s
         JOIN booking_requests b ON b.id = s.booking_id
        WHERE s.sponsor_user_id = $1
        ORDER BY s.created_at DESC`,
      [req.user.id]
    );
    return res.json({
      success: true,
      data: rows.map((s) => ({
        sponsorshipId: String(s.id),
        bookingId: String(s.booking_id),
        serviceName: s.service_name,
        bookingStatus: s.booking_status,
        requestedDate: s.requested_date,
        requestedStartTime: s.requested_start_time,
        requestedEndTime: s.requested_end_time,
        serviceLocation: s.service_location || null,
        amountCents: Number(s.amount_cents),
        status: s.status,
        paymentDeadlineAt: s.payment_deadline_at || null,
        paidAt: s.paid_at || null,
        refundedAt: s.refunded_at || null,
        createdAt: s.created_at,
      })),
    });
  } catch (err) {
    logger.error('Error listing my sponsorships', { error: err.message });
    sendError(res, 500, 'Failed to list sponsorships');
  }
};

/** Contact-sharing preview (item 116): the exact shapes each role sees. */
exports.getSharingPreview = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker']);
    if (!loaded) return;
    const { booking } = loaded;
    return res.json({
      success: true,
      data: {
        recipient: {
          linked: Boolean(booking.recipient_user_id || booking.recipient_name),
          // G3R-4: the recipient sees names and the visit, never the
          // booker's contact details or any phone number unmasked.
          sees: ['Service', 'Date and time', 'Site address', 'Helper name once accepted', 'Site contact name', 'Who pays (names only)'],
          neverSees: ['Payment amounts', 'Deposit state', 'Booker payment method', 'Booker contact details', 'Site-contact link'],
          canDo: ['Accept or decline', 'Cancel the booking', 'Acknowledge completion', 'Share feedback'],
        },
        siteContact: {
          linked: Boolean(booking.site_contact_user_id || booking.site_contact_name),
          // G3R-4: the site contact does see who the visit is for
          // (recipient name), never their contact details.
          sees: ['Service', 'Date and time', 'Site address', 'Helper name once accepted', 'Recipient name', 'Who pays (names only)'],
          neverSees: ['Payment amounts', 'Recipient contact details', 'Booker contact details', 'Booker payment method'],
          canDo: ['Coordinate site access', 'Confirm handoff', 'Message in the booking chat'],
        },
        sponsor: {
          linked: true,
          sees: ['Service', 'Date', 'Your sponsored amount', 'Payment deadline'],
          neverSees: ['Booker payment method', 'Other sponsors amounts', 'Recipient contact details'],
          canDo: ['Accept or decline', 'Pay with your own card', 'Approve or decline additional charges'],
        },
      },
    });
  } catch (err) {
    logger.error('Error fetching sharing preview', { error: err.message });
    sendError(res, 500, 'Failed to fetch sharing preview');
  }
};

exports.getChecklist = async (req, res) => {
  try {
    // D-461 (262, G5-25): the provider role is admitted. The booking's
    // helper is the provider in the booking sense; a business member
    // working the booking's linked appointment (assignee or crew) is the
    // provider in the business sense even though they are not
    // booking.helper_id. The checklist carries no amounts, so admitting
    // the crew leaks no billing data. Managers who are neither the helper
    // nor crew on the appointment stay out; they already have the
    // appointment checklist.
    const bookingId = String(req.params.bookingId || '');
    if (!isUuid(bookingId)) {
      sendError(res, 404, 'Booking request not found');
      return;
    }
    const booking = await recipientSvc.loadBooking(bookingId);
    if (!booking) {
      sendError(res, 404, 'Booking request not found');
      return;
    }
    const party = await recipientSvc.resolveParty(booking, { userId: req.user?.id });
    let admitted = party && ['booker', 'recipient', 'site_contact', 'helper'].includes(party.role);
    if (!admitted && booking.business_id && booking.business_appointment_id) {
      const { rows } = await pool.query(
        // A1 (2026-12-12 Group 6 audit): declined crew lose checklist access.
        `SELECT 1 FROM business_appointments a WHERE a.id = $1 AND a.business_id = $2
           AND (a.staff_id = $3 OR EXISTS (SELECT 1 FROM business_appointment_crew c
             WHERE c.appointment_id = a.id AND c.user_id = $3 AND c.attendance <> 'declined'))`,
        [booking.business_appointment_id, booking.business_id, req.user?.id],
      );
      admitted = rows.length > 0;
    }
    if (!admitted) {
      sendError(res, 403, 'You do not have access to this booking');
      return;
    }
    return res.json({ success: true, data: await checklistFor(booking) });
  } catch (err) {
    logger.error('Error fetching visit checklist', { error: err.message });
    sendError(res, 500, 'Failed to fetch visit checklist');
  }
};

exports.getTokenChecklist = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    return res.json({ success: true, data: await checklistFor(loaded.booking) });
  } catch (err) {
    logger.error('Error fetching token visit checklist', { error: err.message });
    sendError(res, 500, 'Failed to fetch visit checklist');
  }
};

// ─── site actions (items 106-110, 141, 144) ──────────────────────────────

async function doSiteAction(booking, party, actionType, details) {
  if (!SITE_ACTION_TYPES.includes(actionType)) return null;
  const cleanDetails = {};
  if (details && typeof details === 'object') {
    for (const key of ['window', 'message', 'problem', 'handedTo', 'notes']) {
      if (details[key] != null) cleanDetails[key] = String(details[key]).slice(0, 500);
    }
  }
  const { rows } = await pool.query(
    `INSERT INTO booking_site_actions (booking_id, actor_type, actor_user_id, action_type, details)
     VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING *`,
    [booking.id, party.role, party.userId || null, actionType, JSON.stringify(cleanDetails)]
  );
  const row = rows[0];
  await logBookingAudit(booking.id, `site_${actionType}`, party.userId || null, party.role, booking.status, booking.status);
  const detailText = cleanDetails.window || cleanDetails.problem || cleanDetails.message || null;
  await recipientSvc.notifyBookerOfSiteAction(booking, {
    actionLabel: SITE_ACTION_LABELS[actionType] || actionType,
    detail: detailText,
    // G3-30: the action row id is the stable per-event key.
    idempotencyKey: `booking-site-action:${booking.id}:${row.id}`,
  });
  // G3R-1: entry, callback, and window actions change what the provider
  // must do on site, so the provider is notified too, not only the
  // booker. Acknowledgments and handoff stay booker-facing.
  if (['report_entry_problem', 'request_callback', 'suggest_window'].includes(actionType)) {
    if (booking.helper_id && String(booking.helper_id) !== String(party.userId || '')) {
      await recipientSvc.notifyHelperOfSiteAction(booking, {
        actionLabel: SITE_ACTION_LABELS[actionType] || actionType,
        detail: detailText,
        idempotencyKey: `booking-site-action:${booking.id}:${row.id}`,
      });
    }
    // G3S-1: a business booking's door people are the appointment
    // assignee and crew, who may exist with no booking.helper_id.
    await recipientSvc.notifyBusinessCrewOfSiteAction(booking, {
      actionLabel: SITE_ACTION_LABELS[actionType] || actionType,
      detail: detailText,
      idempotencyKey: `booking-site-action:${booking.id}:${row.id}`,
      excludeUserId: party.userId || null,
    });
  }
  if (actionType === 'request_callback') {
    await pool.query(
      `INSERT INTO booking_callbacks (booking_id, requested_by_type, requested_by_user_id, target, preferred_window)
       VALUES ($1, $2, $3, $4, $5)`,
      [booking.id, party.role, party.userId || null, 'booker', cleanDetails.window || null]
    );
  }
  return row;
}

exports.recordSiteAction = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    const actionType = String(req.body?.actionType || req.body?.action_type || '');
    if (!SITE_ACTION_TYPES.includes(actionType)) {
      return sendValidationError(res, { actionType: 'Unknown site action' });
    }
    const row = await doSiteAction(loaded.booking, loaded.party, actionType, req.body?.details || req.body);
    return res.status(201).json({ success: true, data: siteActionShape(row) });
  } catch (err) {
    logger.error('Error recording site action', { error: err.message });
    sendError(res, 500, 'Failed to record site action');
  }
};

exports.recordTokenSiteAction = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    const actionType = String(req.body?.actionType || req.body?.action_type || '');
    if (!SITE_ACTION_TYPES.includes(actionType)) {
      return sendValidationError(res, { actionType: 'Unknown site action' });
    }
    const row = await doSiteAction(loaded.booking, loaded.party, actionType, req.body?.details || req.body);
    return res.status(201).json({ success: true, data: siteActionShape(row) });
  } catch (err) {
    logger.error('Error recording token site action', { error: err.message });
    sendError(res, 500, 'Failed to record site action');
  }
};

exports.listSiteActions = async (req, res) => {
  try {
    // G3R-1: the booking's own provider may list site actions (scoped
    // to this booking by resolveParty, minimal projection in the shape).
    const loaded = await loadAccountBooking(req, res, ['booker', 'recipient', 'site_contact', 'helper']);
    if (!loaded) return;
    const { rows } = await pool.query(
      `SELECT * FROM booking_site_actions WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [loaded.booking.id]
    );
    return res.json({ success: true, data: rows.map((row) => siteActionShape(row, loaded.party.role)) });
  } catch (err) {
    logger.error('Error listing site actions', { error: err.message });
    sendError(res, 500, 'Failed to list site actions');
  }
};

exports.listTokenSiteActions = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    const { rows } = await pool.query(
      `SELECT * FROM booking_site_actions WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [loaded.booking.id]
    );
    return res.json({ success: true, data: rows.map(siteActionShape) });
  } catch (err) {
    logger.error('Error listing token site actions', { error: err.message });
    sendError(res, 500, 'Failed to list site actions');
  }
};

// ─── arrival (item 103) ───────────────────────────────────────────────────

/**
 * Booking-level arrival check-in (G-15 is job-level only): the assigned
 * helper stamps arrived_at on the booking's appointment, mirroring
 * markJobArrived. The status is untouched; the recipient, site contact,
 * and booker are notified.
 */
exports.markProviderArrived = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['helper']);
    if (!loaded) return;
    const { booking } = loaded;
    if (!['accepted'].includes(booking.status)) {
      return sendError(res, 400, 'Only an accepted booking can be marked arrived', 'invalid_booking_state');
    }
    // R36 (item 103): a business appointment is marked arrived on its
    // own table; a helper appointment on the appointments table.
    if (booking.business_appointment_id) {
      const { rows } = await pool.query(
        `UPDATE business_appointments SET arrived_at = NOW(), updated_at = NOW()
          WHERE id = $1 AND arrived_at IS NULL RETURNING arrived_at`,
        [booking.business_appointment_id]
      );
      if (!rows.length) {
        return sendError(res, 409, 'Arrival is already recorded for this booking', 'already_arrived');
      }
      await logBookingAudit(booking.id, 'provider_arrived', req.user.id, 'helper', booking.status, booking.status);
      await recipientSvc.notifyProviderArrived(booking);
      return res.json({ success: true, data: { bookingId: booking.id, arrivedAt: rows[0].arrived_at } });
    }
    if (!booking.appointment_id) {
      return sendError(res, 400, 'This booking has no appointment to mark arrived', 'no_appointment');
    }
    const { rows } = await pool.query(
      `UPDATE appointments SET arrived_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND arrived_at IS NULL RETURNING arrived_at`,
      [booking.appointment_id]
    );
    if (!rows.length) {
      return sendError(res, 409, 'Arrival is already recorded for this booking', 'already_arrived');
    }
    await logBookingAudit(booking.id, 'provider_arrived', req.user.id, 'helper', booking.status, booking.status);
    await recipientSvc.notifyProviderArrived(booking);
    return res.json({ success: true, data: { bookingId: booking.id, arrivedAt: rows[0].arrived_at } });
  } catch (err) {
    logger.error('Error marking booking arrived', { error: err.message });
    sendError(res, 500, 'Failed to record arrival');
  }
};

// ─── care instructions (item 143) ─────────────────────────────────────────

exports.setCareInstructions = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker', 'helper']);
    if (!loaded) return;
    const instructions = cleanText(req.body?.instructions ?? req.body?.careInstructions, 2000);
    if (!instructions) {
      return sendValidationError(res, { instructions: 'Care instructions are required' });
    }
    const { rows } = await pool.query(
      `UPDATE booking_requests SET care_instructions = $2, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 RETURNING *`,
      [loaded.booking.id, instructions]
    );
    const updated = rows[0];
    await logBookingAudit(loaded.booking.id, 'care_instructions_set', req.user.id, loaded.party.role, loaded.booking.status, loaded.booking.status);
    for (const userId of [updated.recipient_user_id, updated.site_contact_user_id]) {
      await recipientSvc.notifyAccountParty({
        booking: updated,
        userId,
        type: 'booking_care_instructions',
        body: `${updated.service_name}, ${updated.requested_date}`,
        actionUrl: '/my-bookings',
        // G3-30: stable per instruction text, not per send.
        idempotencyKey: `booking-care-instructions:${updated.id}:${crypto.createHash('sha256').update(instructions).digest('hex').slice(0, 12)}`,
      });
    }
    return res.json({ success: true, data: { bookingId: updated.id, careInstructions: instructions } });
  } catch (err) {
    logger.error('Error setting care instructions', { error: err.message });
    sendError(res, 500, 'Failed to set care instructions');
  }
};

// ─── authorized receipt (item 150) ────────────────────────────────────────

exports.shareReceipt = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker']);
    if (!loaded) return;
    const { rows } = await pool.query(
      `UPDATE booking_requests SET receipt_shared_with_recipient_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 RETURNING receipt_shared_with_recipient_at`,
      [loaded.booking.id]
    );
    await logBookingAudit(loaded.booking.id, 'receipt_shared', req.user.id, 'booker', loaded.booking.status, loaded.booking.status);
    return res.json({ success: true, data: { sharedAt: rows[0].receipt_shared_with_recipient_at } });
  } catch (err) {
    logger.error('Error sharing receipt', { error: err.message });
    sendError(res, 500, 'Failed to share receipt');
  }
};

function receiptFor(booking) {
  // The authorized receipt never carries amounts (D-49): service, date,
  // status, completion and handoff evidence only.
  return {
    bookingId: String(booking.id),
    serviceName: booking.service_name,
    requestedDate: booking.requested_date,
    status: booking.status,
    recipientName: booking.recipient_name || null,
    confirmationCode: String(booking.id).slice(0, 8).toUpperCase(),
  };
}

exports.getReceipt = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker', 'recipient', 'site_contact']);
    if (!loaded) return;
    const { booking, party } = loaded;
    if (party.role !== 'booker' && !booking.receipt_shared_with_recipient_at) {
      return sendError(res, 403, 'The booker has not shared the receipt for this visit', 'receipt_not_shared');
    }
    return res.json({ success: true, data: receiptFor(booking) });
  } catch (err) {
    logger.error('Error fetching receipt', { error: err.message });
    sendError(res, 500, 'Failed to fetch receipt');
  }
};

exports.getTokenReceipt = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    if (!loaded.booking.receipt_shared_with_recipient_at) {
      return sendError(res, 403, 'The booker has not shared the receipt for this visit', 'receipt_not_shared');
    }
    return res.json({ success: true, data: receiptFor(loaded.booking) });
  } catch (err) {
    logger.error('Error fetching token receipt', { error: err.message });
    sendError(res, 500, 'Failed to fetch receipt');
  }
};

// ─── link management (items 112-115, 120, 147) ───────────────────────────

async function resolveUserIdByEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return null;
  try {
    if (contactRead.encrypted) {
      const lookup = contactRead.emailLookup(clean);
      const { rows } = await pool.query(`SELECT id, ${contactRead.project(['email'])} FROM users
        WHERE ${lookup.where} AND is_active = TRUE AND email_verified = TRUE LIMIT 1`, lookup.params);
      const user = contactRead.hydrate(rows[0], ['email'], { matchedEmail: clean });
      return user ? String(user.id) : null;
    }
    const { rows } = await pool.query(
      `SELECT id FROM users
        WHERE (email_blind_index = $2 OR lower(email) = $1)
          AND deleted_at IS NULL AND is_active = TRUE LIMIT 1`,
      [clean, userEmailBlindIndex(clean)]
    );
    return rows[0] ? String(rows[0].id) : null;
  } catch (err) {
    logger.warn('Failed to resolve booking contact by email', { error: contactRead.encrypted ? 'User contact read unavailable' : err.message });
    if (contactRead.encrypted) throw new Error('User contact read unavailable');
    return null;
  }
}

// D-968 (R24): the display name for a sponsor account, used when the
// booker invites by email without typing a name. The recipient sees
// this name (never the email, never an amount).
async function resolveDisplayName(userId) {
  try {
    const { rows } = await pool.query(
      `SELECT first_name, last_name FROM users WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
      [userId]
    );
    if (!rows[0]) return null;
    const name = [rows[0].first_name, rows[0].last_name].filter(Boolean).join(' ').trim();
    return name || null;
  } catch (err) {
    logger.warn('Failed to resolve sponsor display name', { error: err.message });
    return null;
  }
}

/** Notify a removed account party that their access ended (item 120). */
async function notifyRemovedParty(booking, userId) {
  if (!userId) return;
  await recipientSvc.notifyAccountParty({
    booking,
    userId,
    type: 'booking_contact_removed',
    body: `${booking.service_name}, ${booking.requested_date}`,
    actionUrl: '/my-bookings',
    idempotencyKey: `booking-contact-removed:${booking.id}:${userId}`,
  });
}

/**
 * Replace the recipient or the site contact (item 112, D-45). Mints a
 * fresh token with a fresh 7-day expiry, resets recipient consent to
 * pending, notifies the removed party and the new one, and writes an
 * audit row. Allowed after acceptance: replacement is how a changed
 * contact is handled, unlike revocation which stays pre-acceptance only.
 */
exports.replaceContact = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker']);
    if (!loaded) return;
    const { booking } = loaded;
    const kind = String(req.body?.kind || req.body?.role || '');
    if (kind !== 'recipient' && kind !== 'site_contact') {
      return sendValidationError(res, { kind: 'Kind must be recipient or site_contact' });
    }
    if (['completed', 'cancelled', 'declined', 'expired', 'accepted_cancelled'].includes(booking.status)) {
      return sendError(res, 400, 'Contacts cannot be replaced on a finished booking', 'booking_finished');
    }
    const name = cleanText(req.body?.name, 200);
    const phone = cleanText(req.body?.phone, 40);
    const email = String(req.body?.email || '').trim().toLowerCase() || null;
    const userId = req.body?.userId ? String(req.body.userId) : (email ? await resolveUserIdByEmail(email) : null);
    if (userId && userId === String(booking.customer_id)) {
      return sendValidationError(res, { userId: 'The contact must be someone other than the booker' });
    }
    if (userId && booking.helper_id && userId === String(booking.helper_id)) {
      return sendValidationError(res, { userId: 'The contact cannot be the helper' });
    }
    const oldUserId = kind === 'recipient' ? booking.recipient_user_id : booking.site_contact_user_id;
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    // D-2860: hash at rest; plaintext shown once in this response.
    const { token, stored: storedToken } = issueBearerToken();
    let updated,removedEmails;
    await withTransaction(pool,async client=>{
      const {rows:[current]}=await client.query('SELECT * FROM booking_requests WHERE id=$1 FOR UPDATE',[booking.id]);
      const oldToken=kind==='recipient'?booking.recipient_token:booking.status_token;
      const currentToken=kind==='recipient'?current?.recipient_token:current?.status_token;
      const currentUser=kind==='recipient'?current?.recipient_user_id:current?.site_contact_user_id;
      if(!current||currentToken!==oldToken||String(currentUser)!==String(oldUserId)){
        const err=new Error('Contact changed; refresh before retrying');err.status=409;throw err;
      }
      if (kind === 'recipient') {
      const { rows } = await client.query(
        `UPDATE booking_requests
            SET recipient_user_id = $2, recipient_name = $3, recipient_phone = $4,
                recipient_token = $5, recipient_consent_status = 'pending',
                recipient_consented_at = NULL, recipient_consent_method = NULL,
                status_token_expires_at = $6, status_token_revoked_at = NULL,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = $1 RETURNING *`,
        [booking.id, userId, name, phone, storedToken, expiresAt]
      );
      updated = rows[0];
    } else {
      const { rows } = await client.query(
        `UPDATE booking_requests
            SET site_contact_user_id = $2, site_contact_name = $3, site_contact_phone = $4,
                status_token = $5, status_token_expires_at = $6, status_token_revoked_at = NULL,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = $1 RETURNING *`,
        [booking.id, userId, name, phone, storedToken, expiresAt]
      );
      updated = rows[0];
    }
      await recipientSvc.revokeLinkDeliveries(booking.id,kind,client);
      ({rows:removedEmails}=await client.query(`DELETE FROM booking_link_update_emails
        WHERE booking_id=$1 AND link_kind=$2 RETURNING email,email_encrypted,booking_id`,[booking.id,kind]));
      await client.query('DELETE FROM booking_visit_reminders WHERE booking_id=$1 AND party_role=$2',[booking.id,kind]);
    },'booking_contact_change');
    await logBookingAudit(booking.id, `${kind}_replaced`, req.user.id, 'booker', booking.status, booking.status);
    await notifyRemovedParty(booking, oldUserId);
    // R50 (D-588): a removed named-only party gets the notice on their
    // registered update email, the same channel as guest-access removal.
    const removedChannel = oldUserId
      ? 'account'
      : await recipientSvc.notifyRemovedPartyByEmail(booking, kind,removedEmails);
    // Deliver the fresh link to the new account party, if there is one.
    if (userId) {
      const isRecipient = kind === 'recipient';
      try {
        broadcastToUser(String(userId), isRecipient ? 'booking:recipient_invite' : 'booking:site_contact_link', {
          bookingId: booking.id,
          status: booking.status,
        });
        await sendNotification({
          userId: String(userId),
          type: isRecipient ? 'booking_recipient_invite' : 'booking_site_contact_link',
          body: `${booking.service_name}, ${booking.requested_date}`,
          data: { bookingId: booking.id },
          action_url: '/my-bookings', // D-2860: authenticated, no token stored in the notification
          idempotencyKey: `booking-contact-replaced:${booking.id}:${kind}:${userId}`,
        });
      } catch (err) {
        logger.warn('Failed to deliver replaced contact link', { error: err.message });
      }
    }
    return res.json({
      success: true,
      data: {
        bookingId: booking.id,
        kind,
        recipientUserId: updated.recipient_user_id || null,
        siteContactUserId: updated.site_contact_user_id || null,
        recipientToken: kind === 'recipient' ? token : undefined,
        statusToken: kind === 'site_contact' ? token : undefined,
        statusTokenExpiresAt: expiresAt,
        removedNotified: removedChannel !== 'none',
        removedChannel,
      },
    });
  } catch (err) {
    logger.error('Error replacing booking contact', { error: err.message });
    sendError(res,err.status||500,err.status?err.message:'Failed to replace contact');
  }
};

/**
 * Remove guest access (item 147): the booker clears a recipient or site
 * contact link entirely, including after acceptance. The removed account
 * party is notified (item 120) and the removal is audited.
 */
exports.removeGuestAccess = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker']);
    if (!loaded) return;
    const { booking } = loaded;
    const kind = String(req.body?.kind || '');
    if (kind !== 'recipient' && kind !== 'site_contact') {
      return sendValidationError(res, { kind: 'Kind must be recipient or site_contact' });
    }
    const oldUserId = kind === 'recipient' ? booking.recipient_user_id : booking.site_contact_user_id;
    // D-588 (item 120, R50): when the removed party has a registered
    // update email, the removal notice is emailed there; the response
    // says which channel carried the notice, or 'none' when there is none.
    let updated,removedEmails;
    await withTransaction(pool,async client=>{
      const {rows:[current]}=await client.query('SELECT * FROM booking_requests WHERE id=$1 FOR UPDATE',[booking.id]);
      const oldToken=kind==='recipient'?booking.recipient_token:booking.status_token;
      const currentToken=kind==='recipient'?current?.recipient_token:current?.status_token;
      const currentUser=kind==='recipient'?current?.recipient_user_id:current?.site_contact_user_id;
      if(!current||currentToken!==oldToken||String(currentUser)!==String(oldUserId)){
        const err=new Error('Contact changed; refresh before retrying');err.status=409;throw err;
      }
      if (kind === 'recipient') {
      const { rows } = await client.query(
        `UPDATE booking_requests
            SET recipient_user_id = NULL, recipient_name = NULL, recipient_phone = NULL,
                recipient_token = NULL, recipient_consent_status = 'pending',
                recipient_consented_at = NULL, recipient_consent_method = NULL,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = $1 RETURNING *`,
        [booking.id]
      );
      updated = rows[0];
    } else {
      // G3-6 (item 147): removing the site contact clears the status
      // token too, exactly like the recipient leg — otherwise the
      // removed contact's link keeps working until expiry.
      const { rows } = await client.query(
        `UPDATE booking_requests
            SET site_contact_user_id = NULL, site_contact_name = NULL, site_contact_phone = NULL,
                status_token = NULL, status_token_expires_at = NULL,
                status_token_revoked_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = $1 RETURNING *`,
        [booking.id]
      );
      updated = rows[0];
    }
      await recipientSvc.revokeLinkDeliveries(booking.id,kind,client);
      ({rows:removedEmails}=await client.query(`DELETE FROM booking_link_update_emails
        WHERE booking_id=$1 AND link_kind=$2 RETURNING email,email_encrypted,booking_id`,[booking.id,kind]));
      await client.query('DELETE FROM booking_visit_reminders WHERE booking_id=$1 AND party_role=$2',[booking.id,kind]);
    },'booking_contact_change');
    await logBookingAudit(booking.id, `${kind}_access_removed`, req.user.id, 'booker', booking.status, booking.status);
    await notifyRemovedParty(booking, oldUserId);
    const channel = oldUserId
      ? 'account'
      : await recipientSvc.notifyRemovedPartyByEmail(booking, kind,removedEmails);
    return res.json({
      success: true,
      data: {
        bookingId: booking.id,
        kind,
        removedUserId: oldUserId ? String(oldUserId) : null,
        notified: channel !== 'none',
        channel,
      },
    });
  } catch (err) {
    logger.error('Error removing guest access', { error: err.message });
    sendError(res,err.status||500,err.status?err.message:'Failed to remove guest access');
  }
};

// ─── link renewal (item 114) ──────────────────────────────────────────────

async function doRenewalRequest(booking, party) {
  // D-597 (item 114): while a renewal request is pending for the
  // booking, a further request returns the existing row and sends no
  // second notice to the booker.
  const { rows: pending } = await pool.query(
    `SELECT * FROM booking_link_renewals
      WHERE booking_id = $1 AND status = 'requested'
      ORDER BY created_at DESC LIMIT 1`,
    [booking.id]
  );
  if (pending.length) return pending[0];
  const { rows } = await pool.query(
    `INSERT INTO booking_link_renewals (booking_id, requested_by_type, requested_by_user_id)
     VALUES ($1, $2, $3) RETURNING *`,
    [booking.id, party.role, party.userId || null]
  );
  await recipientSvc.notifyAccountParty({
    booking,
    userId: booking.customer_id,
    type: 'booking_link_renewal_requested',
    body: `${booking.service_name}, ${booking.requested_date}`,
    data: { renewalId: rows[0].id },
    actionUrl: '/my-bookings',
    idempotencyKey: `booking-renewal-requested:${booking.id}:${rows[0].id}`,
  });
  return rows[0];
}

exports.requestLinkRenewal = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    const row = await doRenewalRequest(loaded.booking, loaded.party);
    return res.status(201).json({ success: true, data: { id: String(row.id), status: row.status } });
  } catch (err) {
    logger.error('Error requesting link renewal', { error: err.message });
    sendError(res, 500, 'Failed to request link renewal');
  }
};

exports.requestTokenLinkRenewal = async (req, res) => {
  try {
    // D-600 (G3-18): renewal is the remedy for an expired link, so this
    // endpoint resolves the booking from the token WITHOUT the usability
    // gate loadTokenBooking enforces — otherwise the renewal button on the
    // expired error screen could never succeed. A revoked link still 404s:
    // revocation is a deliberate kill the renewal must not resurrect.
    const token = String(req.params.token || '');
    if (!recipientSvc.isTokenShape(token)) {
      return sendError(res, 404, 'Booking status link not found');
    }
    const candidates = bearerTokenCandidates(token);
    let { rows } = await pool.query(
      `SELECT * FROM booking_requests
        WHERE status_token = ANY($1::text[]) OR recipient_token = ANY($1::text[])`,
      [candidates]
    );
    if (!rows.length) {
      ({ rows } = await pool.query(
        `SELECT b.* FROM booking_link_deliveries d
           JOIN booking_requests b ON b.id = d.booking_id
          WHERE d.token = ANY($1::text[]) AND d.revoked_at IS NULL`,
        [candidates]
      ));
    }
    const booking = rows[0] || null;
    if (!booking) return sendError(res, 404, 'Booking status link not found');
    if (booking.status_token_revoked_at) {
      return sendError(res, 404, 'This status link was revoked', 'link_revoked');
    }
    const party = await recipientSvc.resolveParty(booking, { userId: req.user?.id, token });
    if (!party || !['recipient', 'site_contact'].includes(party.role)) {
      return sendError(res, 404, 'Booking status link not found');
    }
    const row = await doRenewalRequest(booking, party);
    return res.status(201).json({ success: true, data: { id: String(row.id), status: row.status } });
  } catch (err) {
    logger.error('Error requesting token link renewal', { error: err.message });
    sendError(res, 500, 'Failed to request link renewal');
  }
};

/** The booker re-mints both links with a fresh 7-day expiry (item 114). */
exports.renewStatusLink = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker']);
    if (!loaded) return;
    const { booking } = loaded;
    if (!booking.status_token && !booking.recipient_token) {
      return sendError(res, 400, 'This booking has no status link to renew', 'no_status_link');
    }
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    // D-2860: rotate to fresh shown-once links; only hashes are stored
    // and every alternate delivery of the old links is revoked.
    const recipientIssue = booking.recipient_token ? issueBearerToken() : null;
    const statusIssue = booking.status_token ? issueBearerToken() : null;
    const recipientToken = recipientIssue?.token || null;
    const statusToken = statusIssue?.token || null;
    const { rows } = await pool.query(
      `UPDATE booking_requests
          SET recipient_token = COALESCE($2, recipient_token),
              status_token = COALESCE($3, status_token),
              status_token_expires_at = $4, status_token_revoked_at = NULL,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 RETURNING *`,
      [booking.id, recipientIssue?.stored || null, statusIssue?.stored || null, expiresAt]
    );
    const updated = rows[0];
    await pool.query(
      `UPDATE booking_link_renewals SET status = 'renewed', decided_at = CURRENT_TIMESTAMP
        WHERE booking_id = $1 AND status = 'requested'`,
      [booking.id]
    );
    await recipientSvc.revokeLinkDeliveries(booking.id).catch((err) =>
      logger.warn('Failed to revoke deliveries on renewal', { bookingId: booking.id, error: err.message }));
    await logBookingAudit(booking.id, 'status_link_renewed', req.user.id, 'booker', booking.status, booking.status);
    // Account parties re-open authenticated; no token in notifications.
    if (updated.recipient_user_id && recipientToken) {
      await recipientSvc.notifyAccountParty({
        booking: updated,
        userId: updated.recipient_user_id,
        type: 'booking_recipient_invite',
        body: `${updated.service_name}, ${updated.requested_date}`,
        data: { bookingId: updated.id },
        actionUrl: '/my-bookings',
        idempotencyKey: `booking-link-renewed:${updated.id}:recipient`,
      });
    }
    if (updated.site_contact_user_id && statusToken) {
      await recipientSvc.notifyAccountParty({
        booking: updated,
        userId: updated.site_contact_user_id,
        type: 'booking_site_contact_link',
        body: `${updated.service_name}, ${updated.requested_date}`,
        data: { bookingId: updated.id },
        actionUrl: '/my-bookings',
        idempotencyKey: `booking-link-renewed:${updated.id}:site-contact`,
      });
    }
    return res.json({
      success: true,
      data: {
        bookingId: updated.id,
        recipientToken,
        statusToken,
        statusTokenExpiresAt: expiresAt,
      },
    });
  } catch (err) {
    logger.error('Error renewing status link', { error: err.message });
    sendError(res, 500, 'Failed to renew status link');
  }
};

// ─── alternate contact delivery (item 115) ────────────────────────────────

/**
 * Deliver a status link to an alternate contact (D-2860). The delivery
 * mints its own hashed credential for the link kind instead of copying
 * the booking's role token, so nothing usable is read back and renewal,
 * replacement, or removal revokes it with the role link. An account
 * alternate is notified to open the booking authenticated; a named
 * alternate's link is returned once for the booker to forward by hand.
 * The delivery address is recorded only as a blind index (D-2862).
 */
exports.deliverLinkToAlternate = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker']);
    if (!loaded) return;
    const { booking } = loaded;
    const kind = String(req.body?.kind || '');
    if (kind !== 'recipient' && kind !== 'site_contact') {
      return sendValidationError(res, { kind: 'Kind must be recipient or site_contact' });
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return sendValidationError(res, { email: 'A valid email address is required' });
    }
    const roleLinkOnFile = kind === 'recipient' ? booking.recipient_token : booking.status_token;
    if (!roleLinkOnFile || booking.status_token_revoked_at) {
      return sendError(res, 400, 'This booking has no link of that kind', 'no_status_link');
    }
    const userId = await resolveUserIdByEmail(email);
    const { token, stored: storedToken } = issueBearerToken();
    const { rows } = await pool.query(
      `INSERT INTO booking_link_deliveries
         (booking_id, link_kind, delivered_to_email_blind_index, delivered_to_user_id, delivered_by, token)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [booking.id, kind, bookingUpdateEmailBlindIndex(email), userId, req.user.id, storedToken]
    );
    let delivered = false;
    if (userId) {
      delivered = await recipientSvc.notifyAccountParty({
        booking,
        userId,
        type: kind === 'recipient' ? 'booking_recipient_invite' : 'booking_site_contact_link',
        body: `${booking.service_name}, ${booking.requested_date}`,
        data: { bookingId: booking.id },
        actionUrl: '/my-bookings',
        idempotencyKey: `booking-link-delivery:${booking.id}:${kind}:${rows[0].id}`,
      });
    }
    return res.status(201).json({
      success: true,
      data: {
        id: String(rows[0].id),
        kind,
        email,
        delivered,
        // Shown once so the booker can forward it by hand when the
        // alternate has no account; only its hash is stored.
        link: delivered ? null : `/bookings/status/${token}`,
      },
    });
  } catch (err) {
    logger.error('Error delivering link to alternate', { error: err.message });
    sendError(res, 500, 'Failed to deliver link');
  }
};

// ─── update email, opt-out, archive (items 118, 146, 148) ────────────────

// G3-B3: one core for the token leg and the account leg; the account
// wrappers in client/src/api/bookings.js POST /bookings/:id/update-email
// and 404ed because only the token routes existed.
async function doRegisterUpdateEmail(booking, party, rawEmail) {
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  // D-2862: ciphertext + blind index only; plaintext email is never
  // written. Dedupe rides the blind-index unique index.
  const cols = encryptBookingUpdateEmail(booking.id, email);
  await withTransaction(pool,async client=>{
    const {rows:[current]}=await client.query('SELECT * FROM booking_requests WHERE id=$1 FOR UPDATE',[booking.id]);
    const isRecipient=party.role==='recipient';
    const oldToken=isRecipient?booking.recipient_token:booking.status_token;
    const currentToken=isRecipient?current?.recipient_token:current?.status_token;
    const oldUser=isRecipient?booking.recipient_user_id:booking.site_contact_user_id;
    const currentUser=isRecipient?current?.recipient_user_id:current?.site_contact_user_id;
    if(!current||currentToken!==oldToken||String(oldUser)!==String(currentUser)||current.status_token_revoked_at)
      throw Object.assign(new Error('Contact access changed'),{status:409});
    await client.query(
      `INSERT INTO booking_link_update_emails
        (booking_id,link_kind,email_encrypted,email_blind_index) VALUES ($1,$2,$3,$4)
        ON CONFLICT (booking_id,link_kind,email_blind_index)
        WHERE email_blind_index IS NOT NULL DO NOTHING`,
      [booking.id,party.role,cols.email_encrypted,cols.email_blind_index]);
  },'booking_update_email_register');
  return email;
}

async function doRemoveUpdateEmail(booking, party, rawEmail) {
  const email = String(rawEmail || '').trim().toLowerCase();
  // D-2862: removal by blind index, with legacy plaintext dual-read.
  await pool.query(
    `DELETE FROM booking_link_update_emails
      WHERE booking_id = $1 AND link_kind = $2
        AND (email_blind_index = $3 OR email = $4)`,
    [booking.id, party.role, bookingUpdateEmailBlindIndex(email), email]
  );
}

exports.registerUpdateEmail = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    const email = await doRegisterUpdateEmail(loaded.booking, loaded.party, req.body?.email);
    if (!email) return sendValidationError(res, { email: 'A valid email address is required' });
    return res.json({ success: true, data: { email, kind: loaded.party.role } });
  } catch (err) {
    logger.error('Error registering update email', { error: err.message });
    sendError(res, 500, 'Failed to register update email');
  }
};

exports.removeUpdateEmail = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    await doRemoveUpdateEmail(loaded.booking, loaded.party, req.body?.email);
    return res.json({ success: true, data: { removed: true } });
  } catch (err) {
    logger.error('Error removing update email', { error: err.message });
    sendError(res, 500, 'Failed to remove update email');
  }
};

// G3-B3: account leg, same ownership rule as the token leg (the caller
// must resolve to the recipient or site-contact party on this booking).
exports.registerAccountUpdateEmail = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    const email = await doRegisterUpdateEmail(loaded.booking, loaded.party, req.body?.email);
    if (!email) return sendValidationError(res, { email: 'A valid email address is required' });
    return res.json({ success: true, data: { email, kind: loaded.party.role } });
  } catch (err) {
    logger.error('Error registering account update email', { error: err.message });
    sendError(res, 500, 'Failed to register update email');
  }
};

exports.removeAccountUpdateEmail = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    await doRemoveUpdateEmail(loaded.booking, loaded.party, req.body?.email);
    return res.json({ success: true, data: { removed: true } });
  } catch (err) {
    logger.error('Error removing account update email', { error: err.message });
    sendError(res, 500, 'Failed to remove update email');
  }
};

// G3-B1: opt-out/opt-in/archive key to the stable party identity
// (party_ref: role for recipient/site_contact, sponsorship id for a
// sponsor) so token rotation preserves them. token_hash is still
// written on the token leg and cleared on opt-in for legacy rows.
function partyRefFor(party) {
  return party.role === 'sponsor' ? (party.sponsorshipId || null) : party.role;
}

async function doOptOut(booking, party, userId) {
  await pool.query(
    `INSERT INTO booking_notification_opt_outs (booking_id, user_id, token_hash, party_role, party_ref)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
    [booking.id, userId || null,
      party.token ? recipientSvc.tokenHash(party.token) : null,
      party.role, partyRefFor(party)]
  );
}

async function doOptIn(booking, party, userId) {
  await pool.query(
    `DELETE FROM booking_notification_opt_outs
      WHERE booking_id = $1
        AND (($2::uuid IS NOT NULL AND user_id = $2)
          OR ($3::text IS NOT NULL AND party_ref = $3)
          OR ($4::text IS NOT NULL AND token_hash = $4))`,
    [booking.id, userId || null, partyRefFor(party),
      party.token ? recipientSvc.tokenHash(party.token) : null]
  );
}

exports.optOutNotifications = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['recipient', 'site_contact', 'sponsor']);
    if (!loaded) return;
    await doOptOut(loaded.booking, loaded.party, req.user.id);
    return res.json({ success: true, data: { optedOut: true } });
  } catch (err) {
    logger.error('Error opting out of booking notifications', { error: err.message });
    sendError(res, 500, 'Failed to opt out');
  }
};

exports.optInNotifications = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['recipient', 'site_contact', 'sponsor']);
    if (!loaded) return;
    await doOptIn(loaded.booking, loaded.party, req.user.id);
    return res.json({ success: true, data: { optedOut: false } });
  } catch (err) {
    logger.error('Error opting into booking notifications', { error: err.message });
    sendError(res, 500, 'Failed to opt in');
  }
};

exports.optOutTokenNotifications = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact', 'sponsor']);
    if (!loaded) return;
    await doOptOut(loaded.booking, loaded.party, null);
    return res.json({ success: true, data: { optedOut: true } });
  } catch (err) {
    logger.error('Error opting out token notifications', { error: err.message });
    sendError(res, 500, 'Failed to opt out');
  }
};

// G3-B1: token parties can opt back in; before this the only opt-in
// was account-only, so a token opt-out was one-way.
exports.optInTokenNotifications = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact', 'sponsor']);
    if (!loaded) return;
    await doOptIn(loaded.booking, loaded.party, null);
    return res.json({ success: true, data: { optedOut: false } });
  } catch (err) {
    logger.error('Error opting in token notifications', { error: err.message });
    sendError(res, 500, 'Failed to opt in');
  }
};

async function doArchive(booking, party, userId) {
  await pool.query(
    `INSERT INTO booking_visit_archives (booking_id, user_id, token_hash, role, party_ref)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
    [booking.id, userId || null,
      party.token ? recipientSvc.tokenHash(party.token) : null,
      party.role, party.role]
  );
}

async function doUnarchive(booking, party, userId) {
  await pool.query(
    `DELETE FROM booking_visit_archives
      WHERE booking_id = $1
        AND (($2::uuid IS NOT NULL AND user_id = $2)
          OR party_ref = $3
          OR ($4::text IS NOT NULL AND token_hash = $4))`,
    [booking.id, userId || null, party.role,
      party.token ? recipientSvc.tokenHash(party.token) : null]
  );
}

exports.archiveVisit = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    await doArchive(loaded.booking, loaded.party, req.user.id);
    return res.json({ success: true, data: { archived: true } });
  } catch (err) {
    logger.error('Error archiving visit', { error: err.message });
    sendError(res, 500, 'Failed to archive visit');
  }
};

exports.unarchiveVisit = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    await doUnarchive(loaded.booking, loaded.party, req.user.id);
    return res.json({ success: true, data: { archived: false } });
  } catch (err) {
    logger.error('Error unarchiving visit', { error: err.message });
    sendError(res, 500, 'Failed to unarchive visit');
  }
};

exports.archiveTokenVisit = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    await doArchive(loaded.booking, loaded.party, null);
    return res.json({ success: true, data: { archived: true } });
  } catch (err) {
    logger.error('Error archiving token visit', { error: err.message });
    sendError(res, 500, 'Failed to archive visit');
  }
};

exports.unarchiveTokenVisit = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    await doUnarchive(loaded.booking, loaded.party, null);
    return res.json({ success: true, data: { archived: false } });
  } catch (err) {
    logger.error('Error unarchiving token visit', { error: err.message });
    sendError(res, 500, 'Failed to unarchive visit');
  }
};

// G3-B2: the recipient can cancel through their token link, the same
// transitions and settlement as the account cancel
// (bookingController.cancelBookingRequest): pending -> cancelled,
// accepted -> accepted_cancelled with the linked appointment cancelled,
// terminal settlement for deposits/sponsorships, helper and booker
// notified. Only the recipient role; the site contact and sponsor
// cannot cancel someone else's booking.
exports.cancelTokenBooking = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient']);
    if (!loaded) return;
    const { booking, party } = loaded;
    const target = booking.status === 'pending'
      ? 'cancelled'
      : booking.status === 'accepted' ? 'accepted_cancelled' : null;
    if (!target) {
      return sendError(res, 400, `Cannot cancel a ${booking.status} booking request`, 'booking_not_cancellable');
    }
    const { rows } = await pool.query(
      `UPDATE booking_requests SET status = $2, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND status = $3 RETURNING *`,
      [booking.id, target, booking.status]
    );
    if (!rows.length) {
      return sendError(res, 400, 'Booking cannot be cancelled', 'booking_not_cancellable');
    }
    const updated = rows[0];
    if (target === 'accepted_cancelled') {
      try {
        // eslint-disable-next-line global-require
        const bookingLifecycle = require('../services/bookingRequestLifecycle');
        await bookingLifecycle.cancelLinkedAppointment(updated, updated.helper_id);
      } catch (e) {
        logger.warn('Failed to cancel linked appointment on token recipient cancel', { error: e.message });
      }
    }
    await logBookingAudit(booking.id, target, party.userId || null, 'recipient', booking.status, target);
    try {
      // eslint-disable-next-line global-require
      require('../services/bookingDepositService').settleTerminalBookingSoon(booking.id, 'recipient_cancelled');
    } catch (e) {
      logger.warn('Failed to schedule settlement on token recipient cancel', { error: e.message });
    }
    if (updated.helper_id) {
      await recipientSvc.notifyAccountParty({
        booking: updated,
        userId: updated.helper_id,
        type: 'booking_cancelled',
        body: `${updated.service_name}, ${updated.requested_date}`,
        actionUrl: '/calendar?tab=bookingRequests',
        idempotencyKey: `booking-token-cancel:${booking.id}:helper`,
      });
    }
    await recipientSvc.notifyAccountParty({
      booking: updated,
      userId: updated.customer_id,
      type: 'booking_cancelled',
      body: `${updated.service_name}, ${updated.requested_date}`,
      data: { cancelledBy: 'recipient' },
      actionUrl: '/my-bookings',
      idempotencyKey: `booking-token-cancel:${booking.id}:booker`,
    });
    return res.json({ success: true, data: { status: updated.status, cancelled: true } });
  } catch (err) {
    logger.error('Error cancelling booking by recipient token', { error: err.message });
    sendError(res, 500, 'Failed to cancel booking');
  }
};

// ─── contact correction (item 149, D-50) ──────────────────────────────────

async function doContactCorrection(booking, party, field, value) {
  if (field !== 'name' && field !== 'phone') return null;
  const column = party.role === 'recipient'
    ? (field === 'name' ? 'recipient_name' : 'recipient_phone')
    : (field === 'name' ? 'site_contact_name' : 'site_contact_phone');
  const oldValue = booking[column];
  const { rows } = await pool.query(
    `UPDATE booking_requests SET ${column} = $2, updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 RETURNING *`,
    [booking.id, value]
  );
  const { rows: correctionRows } = await pool.query(
    `INSERT INTO booking_contact_corrections (booking_id, party_type, requested_by_user_id, field_name, old_value, new_value)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [booking.id, party.role, party.userId || null, field, oldValue, value]
  );
  await logBookingAudit(booking.id, `contact_${field}_corrected`, party.userId || null, party.role, booking.status, booking.status);
  await recipientSvc.notifyBookerOfSiteAction(booking, {
    actionLabel: `Contact ${field} corrected`,
    detail: value,
    // G3-30: the correction row id is the stable per-event key.
    idempotencyKey: `booking-contact-correction:${booking.id}:${correctionRows[0].id}`,
  });
  return rows[0];
}

exports.submitContactCorrection = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    const field = String(req.body?.field || '');
    const value = cleanText(req.body?.value, field === 'phone' ? 40 : 200);
    if (field !== 'name' && field !== 'phone') {
      return sendValidationError(res, { field: 'Field must be name or phone' });
    }
    if (!value) return sendValidationError(res, { value: 'A corrected value is required' });
    await doContactCorrection(loaded.booking, loaded.party, field, value);
    return res.json({ success: true, data: { field, value } });
  } catch (err) {
    logger.error('Error correcting contact', { error: err.message });
    sendError(res, 500, 'Failed to correct contact');
  }
};

exports.submitTokenContactCorrection = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    const field = String(req.body?.field || '');
    const value = cleanText(req.body?.value, field === 'phone' ? 40 : 200);
    if (field !== 'name' && field !== 'phone') {
      return sendValidationError(res, { field: 'Field must be name or phone' });
    }
    if (!value) return sendValidationError(res, { value: 'A corrected value is required' });
    await doContactCorrection(loaded.booking, loaded.party, field, value);
    return res.json({ success: true, data: { field, value } });
  } catch (err) {
    logger.error('Error correcting token contact', { error: err.message });
    sendError(res, 500, 'Failed to correct contact');
  }
};

// ─── masked contact relay (item 117, D-43) ────────────────────────────────

async function doRelay(booking, party, to, message) {
  const cleanMessage = cleanText(message, 500);
  if (!cleanMessage) return null;
  let targetUserId = null;
  let label = null;
  if (to === 'booker') {
    targetUserId = booking.customer_id;
    label = 'Relay message for the booker';
  } else if (to === 'helper') {
    targetUserId = booking.helper_id;
    label = 'Relay message for the provider';
  } else if (to === 'site_contact') {
    targetUserId = booking.site_contact_user_id;
    label = 'Relay message for the site contact';
  } else {
    return null;
  }
  if (!targetUserId || (party.userId && String(targetUserId) === String(party.userId))) return null;
  // N1: report the real notify outcome. A muted target or a failed
  // send is delivered:false with the reason, never a false success.
  const result = await recipientSvc.notifyAccountPartyDetailed({
    booking,
    userId: targetUserId,
    type: 'booking_site_action',
    body: `${booking.service_name}: ${label}: ${cleanMessage}`,
    data: { relayFrom: party.role },
    actionUrl: to === 'helper' ? '/calendar' : '/my-bookings',
    // G3-30: stable per message content per day, not per send.
    idempotencyKey: `booking-relay:${booking.id}:${party.role}:${to}:${crypto.createHash('sha256').update(cleanMessage).digest('hex').slice(0, 12)}:${new Date().toISOString().slice(0, 10)}`,
  });
  return { delivered: result.delivered, reason: result.reason };
}

exports.relayMessage = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    const to = String(req.body?.to || '');
    const result = await doRelay(loaded.booking, loaded.party, to, req.body?.message);
    if (!result) return sendValidationError(res, { to: 'A reachable recipient and a message are required' });
    return res.json({ success: true, data: result });
  } catch (err) {
    logger.error('Error relaying message', { error: err.message });
    sendError(res, 500, 'Failed to send message');
  }
};

exports.relayTokenMessage = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    const to = String(req.body?.to || '');
    const result = await doRelay(loaded.booking, loaded.party, to, req.body?.message);
    if (!result) return sendValidationError(res, { to: 'A reachable recipient and a message are required' });
    return res.json({ success: true, data: result });
  } catch (err) {
    logger.error('Error relaying token message', { error: err.message });
    sendError(res, 500, 'Failed to send message');
  }
};

// ─── sponsorships (items 121-130, D-40) ───────────────────────────────────

async function loadSponsorship(bookingId, sponsorshipId) {
  const { rows } = await pool.query(
    'SELECT * FROM booking_sponsorships WHERE id = $1 AND booking_id = $2',
    [sponsorshipId, bookingId]
  );
  return rows[0] || null;
}

/** Lazy expiry: an invite past its payment deadline is expired. */
async function refreshSponsorship(row) {
  if (!row) return row;
  if (['invited', 'accepted'].includes(row.status)
    && row.payment_deadline_at && new Date(row.payment_deadline_at) <= new Date()) {
    const { rows } = await pool.query(
      `UPDATE booking_sponsorships SET status = 'expired', updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND status IN ('invited', 'accepted') RETURNING *`,
      [row.id]
    );
    return rows[0] || row;
  }
  return row;
}

// Shared with bookingController: the public sponsor preview refreshes
// expiry the same way the token preview does (G3-25).
exports.refreshSponsorship = refreshSponsorship;

async function notifySponsorUpdate(booking, sponsorship, note) {
  const body = `${booking.service_name}: ${note}`;
  // G3-30: the note text (one event, one wording) is the stable key —
  // the same update never double-sends on a retry.
  const noteKey = crypto.createHash('sha256').update(String(note)).digest('hex').slice(0, 12);
  if (sponsorship.sponsor_user_id) {
    await recipientSvc.notifyAccountParty({
      booking,
      userId: sponsorship.sponsor_user_id,
      type: 'booking_sponsor_update',
      body,
      data: { sponsorshipId: sponsorship.id },
      actionUrl: '/my-bookings',
      idempotencyKey: `booking-sponsor-update:${sponsorship.id}:${noteKey}`,
    });
  }
  // N3: a token-only sponsor has no account notice; email the invite
  // address (opt-out honored inside emailSponsorUpdate).
  await recipientSvc.emailSponsorUpdate(booking, sponsorship, note);
  await recipientSvc.notifyAccountParty({
    booking,
    userId: booking.customer_id,
    type: 'booking_sponsor_update',
    body,
    data: { sponsorshipId: sponsorship.id },
    actionUrl: '/my-bookings',
    idempotencyKey: `booking-sponsor-update:${sponsorship.id}:booker:${noteKey}`,
  });
}

exports.createSponsorship = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker']);
    if (!loaded) return;
    const { booking } = loaded;
    if (!['pending', 'accepted'].includes(booking.status)) {
      return sendError(res, 400, 'Sponsorships can only be invited on an open booking', 'booking_not_open');
    }
    // G3-3: a paid booker leg is only fully paid when collections
    // already cover gross minus promo. A partial booker payment (a
    // deposit, or a charge minted before a sponsor accepted) leaves a
    // remainder a sponsor may cover, capped below by counting the
    // booker's paid cents. With no declared gross the remainder
    // cannot be proven, so a paid booking refuses, fail closed.
    if (booking.payment_status === 'paid' && !(Number(booking.gross_amount_cents || 0) > 0)) {
      return sendError(res, 409, 'This booking is already paid in full', 'booking_already_paid');
    }
    const amountCents = cleanCents(req.body?.amountCents ?? req.body?.amount_cents);
    if (amountCents == null || amountCents < MIN_SPONSORSHIP_CENTS || amountCents > MAX_SPONSORSHIP_CENTS) {
      return sendValidationError(res, { amountCents: 'Amount must be between $0.50 and $50,000' });
    }
    const email = String(req.body?.sponsorEmail || req.body?.email || '').trim().toLowerCase() || null;
    const sponsorUserId = req.body?.sponsorUserId
      ? String(req.body.sponsorUserId)
      : (email ? await resolveUserIdByEmail(email) : null);
    if (sponsorUserId && sponsorUserId === String(booking.customer_id)) {
      return sendValidationError(res, { sponsorUserId: 'The sponsor must be someone other than the booker' });
    }
    const sponsorName = cleanText(req.body?.sponsorName || req.body?.name, 200)
      // D-968 (R24): an email that resolves to an account stores that
      // account's display name, so the recipient sees who pays even
      // when the booker invited by email alone. A booker-typed name wins.
      || (sponsorUserId ? await resolveDisplayName(sponsorUserId) : null);
    if (!sponsorUserId && !email && !sponsorName) {
      return sendValidationError(res, { sponsorEmail: 'Invite the sponsor by email or name' });
    }
    let deadline = null;
    if (req.body?.paymentDeadline || req.body?.payment_deadline_at) {
      deadline = new Date(req.body.paymentDeadline || req.body.payment_deadline_at);
      if (Number.isNaN(deadline.getTime()) || deadline <= new Date()) {
        return sendValidationError(res, { paymentDeadline: 'Payment deadline must be in the future' });
      }
      if (deadline.getTime() - Date.now() > 30 * 24 * 60 * 60 * 1000) {
        return sendValidationError(res, { paymentDeadline: 'Payment deadline must be within 30 days' });
      }
    } else if (booking.requested_date && booking.requested_start_time) {
      const visit = new Date(`${booking.requested_date}T${booking.requested_start_time}:00`);
      deadline = Number.isNaN(visit.getTime()) || visit <= new Date()
        ? new Date(Date.now() + 24 * 60 * 60 * 1000)
        : visit;
    } else {
      deadline = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    }
    // D-2860: hash at rest; plaintext shown once and emailed below.
    const { token, stored: storedToken } = issueBearerToken();
    // G3-36 (D-581): the cap check and the insert run under a
    // booking-scoped advisory lock, so two concurrent invites cannot
    // both pass the check and together exceed the gross.
    const client = await pool.connect();
    let sponsorship;
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`booking-sponsorship:${booking.id}`]);
      const totals = await recipientSvc.sponsorshipTotals(booking.id);
      // D-581/G3-3: live sponsorships (invited + accepted + paid)
      // plus what the booker already paid may not exceed gross minus
      // promo; the old base was the booker's net intent, which
      // double-counted paid sponsorships, and counting only sponsors
      // let a sponsor invited after a partial booker payment
      // over-collect the booking.
      const cap = sponsorshipCapCents(booking);
      if (booking.payment_status === 'paid' && totals.paid + bookerPaidCents(booking) >= cap) {
        await client.query('ROLLBACK');
        return sendError(res, 409, 'This booking is already paid in full', 'booking_already_paid');
      }
      if (totals.live + bookerPaidCents(booking) + amountCents > cap) {
        await client.query('ROLLBACK');
        return sendValidationError(res, { amountCents: 'Live sponsorships already cover the booking amount' });
      }
      const { rows } = await client.query(
        `INSERT INTO booking_sponsorships
           (booking_id, sponsor_user_id, sponsor_name, sponsor_email, amount_cents,
            status, invite_token, payment_deadline_at, invited_by)
         VALUES ($1, $2, $3, $4, $5, 'invited', $6, $7, $8) RETURNING *`,
        [booking.id, sponsorUserId, sponsorName, email, amountCents, storedToken, deadline, req.user.id]
      );
      sponsorship = rows[0];
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    await logBookingAudit(booking.id, 'sponsorship_invited', req.user.id, 'booker', booking.status, booking.status);
    if (sponsorUserId) {
      await recipientSvc.notifyAccountParty({
        booking,
        userId: sponsorUserId,
        type: 'booking_sponsor_invite',
        body: `${booking.service_name}, ${booking.requested_date}`,
        data: { sponsorshipId: sponsorship.id },
        actionUrl: '/my-bookings', // D-2860: authenticated sponsor access, no token stored in the notification
        idempotencyKey: `booking-sponsor-invite:${sponsorship.id}`,
      });
    }
    // D-578 (item 121, G3-11): the invite link is emailed to the
    // sponsor email in every case, so delivery never depends on the
    // booker forwarding it by hand.
    if (email) {
      try {
        await sendEmail({
          to: email,
          subject: `You were invited to sponsor a visit on OxSteed`,
          text: `You were invited to sponsor ${booking.service_name} on ${booking.requested_date} for $${(amountCents / 100).toFixed(2)}. Open ${safeBaseUrl()}/bookings/status/${token} to preview the amount, accept or decline, and pay with your own card. The invitation expires ${deadline.toISOString()}.`,
        });
      } catch (err) {
        logger.warn('Failed to email sponsor invite', { sponsorshipId: sponsorship.id, error: err.message });
      }
    }
    return res.status(201).json({
      success: true,
      data: {
        ...sponsorshipShape(sponsorship, { role: 'booker' }),
        inviteToken: token,
        inviteLink: `/bookings/status/${token}`,
      },
    });
  } catch (err) {
    logger.error('Error creating sponsorship', { error: err.message });
    sendError(res, 500, 'Failed to invite sponsor');
  }
};

exports.listSponsorships = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker', 'sponsor']);
    if (!loaded) return;
    const { rows } = await pool.query(
      `SELECT s.*, u.first_name AS sponsor_first_name, u.last_name AS sponsor_last_name
         FROM booking_sponsorships s LEFT JOIN users u ON u.id = s.sponsor_user_id
        WHERE s.booking_id = $1 ORDER BY s.created_at ASC`,
      [loaded.booking.id]
    );
    const refreshed = [];
    for (const row of rows) refreshed.push(await refreshSponsorship(row));
    const visible = loaded.party.role === 'booker'
      ? refreshed
      : refreshed.filter((s) => loaded.party.sponsorshipId === String(s.id)
        || (s.sponsor_user_id && String(s.sponsor_user_id) === String(loaded.party.userId)));
    return res.json({ success: true, data: visible.map((s) => sponsorshipShape(s, loaded.party)) });
  } catch (err) {
    logger.error('Error listing sponsorships', { error: err.message });
    sendError(res, 500, 'Failed to list sponsorships');
  }
};

async function doSponsorshipRespond(booking, party, sponsorship, decision) {
  const { rows } = await pool.query(
    `UPDATE booking_sponsorships SET status = $2, updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND status = 'invited' RETURNING *`,
    [sponsorship.id, decision]
  );
  if (!rows.length) return null;
  await logBookingAudit(booking.id, `sponsorship_${decision}`, party.userId || null, 'sponsor', booking.status, booking.status);
  await notifySponsorUpdate(booking, rows[0], decision === 'accepted'
    ? 'The sponsor accepted the invitation'
    : 'The sponsor declined the invitation');
  return rows[0];
}

exports.respondToSponsorship = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['sponsor']);
    if (!loaded) return;
    const decision = String(req.body?.decision || '').trim().toLowerCase();
    if (decision !== 'accepted' && decision !== 'declined') {
      return sendValidationError(res, { decision: 'Decision must be accepted or declined' });
    }
    const sponsorship = await refreshSponsorship(
      await loadSponsorship(loaded.booking.id, String(req.params.sponsorshipId || ''))
    );
    if (!sponsorship) return sendError(res, 404, 'Sponsorship not found');
    if (loaded.party.sponsorshipId !== String(sponsorship.id)
      && !(sponsorship.sponsor_user_id && String(sponsorship.sponsor_user_id) === String(loaded.party.userId))) {
      return sendError(res, 403, 'Only the invited sponsor can respond');
    }
    if (sponsorship.status !== 'invited') {
      return sendError(res, 409, `This sponsorship is already ${sponsorship.status}`, 'sponsorship_decided');
    }
    const updated = await doSponsorshipRespond(loaded.booking, loaded.party, sponsorship, decision);
    return res.json({ success: true, data: sponsorshipShape(updated, loaded.party) });
  } catch (err) {
    logger.error('Error responding to sponsorship', { error: err.message });
    sendError(res, 500, 'Failed to respond to sponsorship');
  }
};

exports.respondToSponsorshipByToken = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['sponsor']);
    if (!loaded) return;
    const decision = String(req.body?.decision || '').trim().toLowerCase();
    if (decision !== 'accepted' && decision !== 'declined') {
      return sendValidationError(res, { decision: 'Decision must be accepted or declined' });
    }
    const sponsorship = await refreshSponsorship(
      await loadSponsorship(loaded.booking.id, loaded.party.sponsorshipId)
    );
    if (!sponsorship) return sendError(res, 404, 'Sponsorship not found');
    if (sponsorship.status !== 'invited') {
      return sendError(res, 409, `This sponsorship is already ${sponsorship.status}`, 'sponsorship_decided');
    }
    const updated = await doSponsorshipRespond(loaded.booking, loaded.party, sponsorship, decision);
    return res.json({ success: true, data: sponsorshipShape(updated, loaded.party) });
  } catch (err) {
    logger.error('Error responding to sponsorship by token', { error: err.message });
    sendError(res, 500, 'Failed to respond to sponsorship');
  }
};

/**
 * Void an unpaid sponsorship (G3-15, item 127): an accepted sponsor who
 * cannot pay — or the booker — closes the invitation instead of waiting
 * for the deadline. Only invited/accepted rows void; a paid row refunds
 * through the terminal settlement instead. Voided rows leave the live
 * cap, so the amount frees up for another sponsor.
 */
async function doVoidSponsorship(booking, party, sponsorship) {
  const { rows } = await pool.query(
    `UPDATE booking_sponsorships SET status = 'voided', updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND status IN ('invited', 'accepted') RETURNING *`,
    [sponsorship.id]
  );
  if (!rows.length) return null;
  // Best-effort: cancel a live-but-unpaid intent so it can never
  // complete after the void. R4: cancel the intent id RETURNING
  // reports at void time, not the caller's stale load, so an intent
  // stored by a concurrent issuance just before the void is canceled
  // too; an issuance storing after the void fails its conditional
  // update and cancels its own intent.
  const intentToCancel = rows[0].stripe_payment_intent_id || sponsorship.stripe_payment_intent_id;
  if (intentToCancel && process.env.STRIPE_SECRET_KEY) {
    try {
      await stripeClient().paymentIntents.cancel(intentToCancel);
    } catch (err) {
      logger.warn('Failed to cancel voided sponsorship intent', { sponsorshipId: sponsorship.id, error: err.message });
    }
  }
  await logBookingAudit(booking.id, 'sponsorship_voided', party.userId || null, party.role, booking.status, booking.status);
  await notifySponsorUpdate(booking, rows[0], 'The sponsorship was voided');
  return rows[0];
}

exports.voidSponsorship = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker', 'sponsor']);
    if (!loaded) return;
    const sponsorship = await loadSponsorship(loaded.booking.id, String(req.params.sponsorshipId || ''));
    if (!sponsorship) return sendError(res, 404, 'Sponsorship not found');
    if (loaded.party.role === 'sponsor' && !isOwnSponsorship(loaded.party, sponsorship)) {
      return sendError(res, 403, 'Only the sponsor can void this sponsorship');
    }
    const voided = await doVoidSponsorship(loaded.booking, loaded.party, sponsorship);
    if (!voided) return sendError(res, 409, `This sponsorship cannot be voided while ${sponsorship.status}`, 'sponsorship_not_voidable');
    return res.json({ success: true, data: sponsorshipShape(voided, loaded.party) });
  } catch (err) {
    logger.error('Error voiding sponsorship', { error: err.message });
    sendError(res, 500, 'Failed to void sponsorship');
  }
};

exports.voidSponsorshipByToken = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['sponsor']);
    if (!loaded) return;
    const sponsorship = await loadSponsorship(loaded.booking.id, loaded.party.sponsorshipId);
    if (!sponsorship) return sendError(res, 404, 'Sponsorship not found');
    const voided = await doVoidSponsorship(loaded.booking, loaded.party, sponsorship);
    if (!voided) return sendError(res, 409, `This sponsorship cannot be voided while ${sponsorship.status}`, 'sponsorship_not_voidable');
    return res.json({ success: true, data: sponsorshipShape(voided, loaded.party) });
  } catch (err) {
    logger.error('Error voiding sponsorship by token', { error: err.message });
    sendError(res, 500, 'Failed to void sponsorship');
  }
};

exports.getSponsorPreviewByToken = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['sponsor']);
    if (!loaded) return;
    const sponsorship = await refreshSponsorship(
      await loadSponsorship(loaded.booking.id, loaded.party.sponsorshipId)
    );
    if (!sponsorship) return sendError(res, 404, 'Sponsorship not found');
    return res.json({
      success: true,
      data: {
        ...sponsorshipShape(sponsorship, loaded.party),
        serviceName: loaded.booking.service_name,
        requestedDate: loaded.booking.requested_date,
        // G3-1 (items 122/124/125/127): the sponsorship status is the
        // status the page branches on; the booking status rides along
        // under its own key instead of overwriting it.
        bookingStatus: loaded.booking.status,
      },
    });
  } catch (err) {
    logger.error('Error fetching sponsor preview', { error: err.message });
    sendError(res, 500, 'Failed to fetch sponsor preview');
  }
};

// ─── sponsor payments (D-40) ──────────────────────────────────────────────

/**
 * Create the sponsor's own PaymentIntent. The intent is the sponsor's
 * money, on the sponsor's card: metadata names the sponsorship, never the
 * booker, and the webhook settles the sponsorship row only.
 */
async function createIntentFor({ booking, sponsorship, charge, payerEmail, idempotencyKey }) {
  const stripe = requireStripeForIntent();
  if (!stripe) throw new Error('Card payments are not configured');
  const amountCents = charge ? Number(charge.amount_cents) : Number(sponsorship.amount_cents);
  const metadata = {
    booking_request_id: String(booking.id),
    source: 'mobile_booking',
    sponsor_user_id: String(sponsorship.sponsor_user_id || ''),
  };
  if (charge) {
    metadata.sponsorship_charge_id = String(charge.id);
    metadata.sponsorship_id = String(sponsorship.id);
  } else {
    metadata.sponsorship_id = String(sponsorship.id);
  }
  const intent = await stripe.paymentIntents.create({
    amount: amountCents,
    currency: 'usd',
    receipt_email: payerEmail || undefined,
    metadata,
  }, {
    // G3-26: one logical intent per sponsorship/charge. A retry or a
    // concurrent create with the same key returns the same Stripe
    // intent instead of minting a second one the sponsor could pay
    // into a void. G3-C3: after a canceled intent the caller chains a
    // fresh key to the canceled intent id, so the retry mints a fresh
    // intent instead of replaying the canceled one.
    idempotencyKey: idempotencyKey || (charge
      ? `sponsorship-charge-intent:${charge.id}`
      : `sponsorship-intent:${sponsorship.id}`),
  });
  if (!intent || typeof intent.id !== 'string' || !intent.client_secret) {
    throw new Error('Stripe did not return a usable PaymentIntent');
  }
  return intent;
}

function requireStripeForIntent() {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  return stripeClient();
}

async function loadLiveIntent(stripe, intentId) {
  try {
    return await stripe.paymentIntents.retrieve(intentId);
  } catch (err) {
    logger.warn('Failed to retrieve sponsor PaymentIntent', { error: err.message });
    return null;
  }
}

exports.createSponsorPaymentIntent = async (req, res) => {
  try {
    const stripe = requireStripe(res);
    if (!stripe) return;
    const loaded = await loadAccountBooking(req, res, ['sponsor']);
    if (!loaded) return;
    const sponsorship = await refreshSponsorship(
      await loadSponsorship(loaded.booking.id, String(req.params.sponsorshipId || ''))
    );
    if (!sponsorship) return sendError(res, 404, 'Sponsorship not found');
    // G3-7: only the invited sponsor pays their own sponsorship.
    if (!isOwnSponsorship(loaded.party, sponsorship)) {
      return sendError(res, 403, 'Only the sponsor can pay this sponsorship');
    }
    const issued = await issueSponsorIntent(stripe, loaded.booking, sponsorship);
    if (!issued.ok) return sendError(res, issued.status, issued.error, issued.code || 'sponsor_payment_mismatch');
    return res.json({ success: true, data: issued.data });
  } catch (err) {
    logger.error('Error creating sponsor PaymentIntent', { error: err.message });
    sendError(res, 500, 'Failed to create sponsor payment');
  }
};

const TERMINAL_BOOKING_STATUSES = ['declined', 'expired', 'cancelled', 'accepted_cancelled'];

function bookingIsTerminal(booking) {
  return TERMINAL_BOOKING_STATUSES.includes(booking?.status);
}

/**
 * State and deadline guard shared by sponsor/charge intent issuance and
 * confirmation (G3-C1, N2). A terminal booking, a closed sponsorship, or
 * a passed payment deadline refuses payment, fail closed. Charges carry
 * no deadline of their own, so a charge inherits the sponsorship
 * deadline while the sponsorship itself is still unpaid; once the
 * sponsorship is paid its deadline no longer gates extra work.
 * Returns an error object, or null when payment may proceed.
 */
async function sponsorshipStateGuard(booking, sponsorship, { forCharge = false } = {}) {
  if (bookingIsTerminal(booking)) {
    return { ok: false, status: 409, error: 'This booking has ended and can no longer be paid', code: 'booking_terminal' };
  }
  if (!sponsorship) {
    return { ok: false, status: 409, error: 'This sponsorship is no longer payable', code: 'sponsorship_closed' };
  }
  const refreshed = await refreshSponsorship(sponsorship);
  const payable = forCharge ? ['accepted', 'paid'] : ['accepted'];
  if (!payable.includes(refreshed.status)) {
    return {
      ok: false, status: 409,
      error: `This sponsorship cannot be paid while ${refreshed.status}`,
      code: refreshed.status === 'expired' ? 'sponsorship_expired' : 'sponsorship_closed',
      sponsorship: refreshed,
    };
  }
  if (refreshed.status === 'accepted' && refreshed.payment_deadline_at
    && new Date(refreshed.payment_deadline_at) <= new Date()) {
    return { ok: false, status: 409, error: 'The sponsorship payment deadline has passed', code: 'sponsorship_expired', sponsorship: refreshed };
  }
  return null;
}

/**
 * What to do with a row's stored PaymentIntent at issuance (G3-C3).
 * A live intent is reused. A canceled intent can never complete, and
 * replaying its idempotency key would return that same canceled intent,
 * so a fresh intent is minted under a key chained to the canceled one:
 * deterministic per canceled intent, so a retry of the fresh create
 * replays the fresh intent instead of minting another. A stored intent
 * Stripe cannot return, or a live intent for a different amount, fails
 * closed instead of minting a second payable intent beside the first.
 */
async function existingIntentState(stripe, row, amountCents, alreadyPaidCode, alreadyPaidError) {
  if (!row.stripe_payment_intent_id) return { kind: 'fresh', afterIntentId: null };
  const existing = await loadLiveIntent(stripe, row.stripe_payment_intent_id);
  if (!existing) {
    return { kind: 'error', result: { ok: false, status: 409, error: 'The existing payment could not be verified; try again', code: 'payment_intent_unavailable' } };
  }
  if (existing.status === 'succeeded') {
    return { kind: 'error', result: { ok: false, status: 409, error: alreadyPaidError, code: alreadyPaidCode } };
  }
  if (existing.status === 'canceled') {
    return { kind: 'fresh', afterIntentId: existing.id };
  }
  if (Number(existing.amount) !== Number(amountCents)) {
    return { kind: 'error', result: { ok: false, status: 409, error: 'An existing payment for a different amount is still open', code: 'payment_intent_mismatch' } };
  }
  return { kind: 'reuse', intent: existing };
}

function intentIdempotencyKey(base, afterIntentId) {
  return afterIntentId ? `${base}:after:${afterIntentId}` : base;
}

/**
 * Payment verification at confirm time, like the booker leg: the intent
 * must exist, belong to this row (the stored intent id), have the row
 * amount, be USD, and be succeeded. Callers that already retrieved the
 * intent pass it in, so Stripe is hit once per confirm.
 */
async function verifyConfirmIntent({ stripe, booking, row, intentId, amountCents, sponsorshipId, chargeId, live: preloaded }) {
  const intent = preloaded || (await stripe.paymentIntents.retrieve(intentId));
  if (!intent) return { ok: false, status: 409, error: 'Payment intent not found', code: 'payment_intent_not_found' };
  const expected = Number(amountCents);
  const actual = Number(intent.amount_received || intent.amount || 0);
  // R1: binding is stored intent id + booking/row metadata + amount +
  // currency. A charge intent names its charge (and sponsorship); a
  // sponsorship intent names its sponsorship and no charge. Anything
  // else is a foreign payment: never settle it, never refund it.
  const metadata = intent.metadata || {};
  const metadataBound = chargeId
    ? String(metadata.sponsorship_charge_id || '') === String(chargeId)
      && (!sponsorshipId || String(metadata.sponsorship_id || '') === String(sponsorshipId))
    : String(metadata.sponsorship_id || '') === String(sponsorshipId || row.id)
      && !metadata.sponsorship_charge_id;
  if (String(metadata.booking_request_id || '') !== String(booking.id)
    || !metadataBound
    || String(intentId) !== String(row.stripe_payment_intent_id || '')
    || actual !== expected
    || String(intent.currency || '').toLowerCase() !== 'usd') {
    return { ok: false, status: 403, error: 'Payment does not belong to this sponsorship', code: 'payment_intent_mismatch' };
  }
  if (intent.status !== 'succeeded') {
    return { ok: false, status: 409, error: `Payment status: ${intent.status}`, paymentStatus: intent.status };
  }
  return { ok: true, intent };
}

/**
 * Shared sponsor-intent issuance (D-583, G3-26): the account and token
 * handlers differ only in credential; the money checks are identical.
 * Refuses an intent that would push paid sponsorships past gross, an
 * intent on a terminal booking, and an intent past the deadline.
 */
/**
 * R4: an intent minted for a row that closed (or a booking that ended)
 * while Stripe was creating it must not stay payable or orphan the
 * row's stored intent. Cancel it best-effort; if it somehow already
 * succeeded, the webhook stranded path refunds it.
 */
async function cancelIssuedIntent(stripe, intentId, rowId) {
  try {
    await stripe.paymentIntents.cancel(intentId);
  } catch (err) {
    logger.warn('Failed to cancel sponsor intent issued onto a closed row', { rowId, intentId, error: err.message });
  }
}

/**
 * G3S-3 (partial): booking_requests carries no currency leg to derive
 * from yet, so sponsor money is USD-only. A sponsorship/charge row
 * stamped with any other currency refuses issuance fail closed
 * instead of being charged in USD against a USD gross. Deriving the
 * currency from the booking waits on the booking currency program.
 */
function sponsorCurrencyGuard(row) {
  const currency = String(row?.currency || 'USD').toUpperCase();
  if (currency !== 'USD') {
    return { ok: false, status: 409, error: 'This sponsorship currency is not supported for card payment', code: 'sponsorship_currency_mismatch' };
  }
  return null;
}

async function issueSponsorIntent(stripe, booking, sponsorship) {
  const currencyGuard = sponsorCurrencyGuard(sponsorship);
  if (currencyGuard) return currencyGuard;
  const guard = await sponsorshipStateGuard(booking, sponsorship);
  if (guard) {
    return {
      ...guard,
      code: guard.code === 'sponsorship_closed' ? 'sponsorship_not_payable' : guard.code,
      error: guard.code === 'sponsorship_closed'
        ? `This sponsorship cannot be paid while ${sponsorship.status}` : guard.error,
    };
  }
  if (await sponsorshipWouldExceedGross(booking, sponsorship.amount_cents)) {
    return { ok: false, status: 409, error: 'This booking is already fully covered by sponsors', code: 'sponsorship_over_gross' };
  }
  const state = await existingIntentState(
    stripe, sponsorship, sponsorship.amount_cents,
    'sponsorship_already_paid', 'This sponsorship is already paid',
  );
  if (state.kind === 'error') return state.result;
  if (state.kind === 'reuse') {
    return {
      ok: true,
      data: {
        sponsorshipId: sponsorship.id,
        clientSecret: state.intent.client_secret,
        paymentIntentId: state.intent.id,
        amountCents: Number(sponsorship.amount_cents),
        publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
      },
    };
  }
  const intent = await createIntentFor({
    booking,
    sponsorship,
    payerEmail: sponsorship.sponsor_email,
    idempotencyKey: intentIdempotencyKey(`sponsorship-intent:${sponsorship.id}`, state.afterIntentId),
  });
  // R4: store the intent only while the row is still accepted on a
  // non-terminal booking. A void/expiry/terminal transition landing
  // during issuance wins; the fresh intent is canceled instead of
  // overwriting the stored id on a closed row.
  const { rows: stored } = await pool.query(
    `UPDATE booking_sponsorships SET stripe_payment_intent_id = $2, updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND status = 'accepted'
        AND EXISTS (SELECT 1 FROM booking_requests b
                     WHERE b.id = booking_sponsorships.booking_id
                       AND b.status NOT IN ('declined', 'expired', 'cancelled', 'accepted_cancelled'))
      RETURNING id`,
    [sponsorship.id, intent.id]
  );
  if (!stored.length) {
    await cancelIssuedIntent(stripe, intent.id, sponsorship.id);
    return { ok: false, status: 409, error: 'This sponsorship is no longer payable', code: 'sponsorship_closed' };
  }
  return {
    ok: true,
    data: {
      sponsorshipId: sponsorship.id,
      clientSecret: intent.client_secret,
      paymentIntentId: intent.id,
      amountCents: Number(sponsorship.amount_cents),
      publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
    },
  };
}

/**
 * Shared sponsor-intent confirmation (D-583, D-595, G3-27, G3-C1,
 * G3-A1): state, deadline, and cumulative-cap checks run before the row
 * is marked paid, and the cap check plus mark-paid run in one
 * transaction under the booking-scoped advisory lock (the same key
 * invite creation and the webhook use), so concurrent confirms cannot
 * both pass the cap. A payment that already succeeded at Stripe but
 * lands on a terminal booking, past its deadline, or over gross is
 * refunded immediately and never marked paid. Refunds run outside the
 * transaction; a failed refund leaves the row accepted (and a
 * reconciliation exception) so the confirm can be retried.
 */
async function confirmSponsorIntent(stripe, booking, sponsorship, paymentIntentId, party) {
  const refreshed = await refreshSponsorship(sponsorship);
  if (!refreshed) return { ok: false, status: 404, error: 'Sponsorship not found' };
  const intent = await loadLiveIntent(stripe, paymentIntentId);
  if (intent && intent.status === 'succeeded') {
    // R1: verify the intent belongs to this row before any refund
    // branch. A foreign succeeded intent (another booking's payment,
    // the booker's intent) is refused untouched, never refunded.
    const bound = await verifyConfirmIntent({
      stripe, booking, row: refreshed, intentId: paymentIntentId,
      amountCents: refreshed.amount_cents, sponsorshipId: refreshed.id, live: intent,
    });
    if (!bound.ok) return bound;
    if (refreshed.status === 'paid') {
      // Duplicate confirm of a settled payment: report it, never refund
      // money that legitimately settled (G3-27).
      return { ok: false, status: 409, error: 'This payment was already settled or is no longer payable', code: 'payment_already_settled' };
    }
    if (['expired', 'voided', 'declined', 'refunded'].includes(refreshed.status)) {
      await refundIntentBestEffort(stripe, paymentIntentId, booking.id, 'sponsorship_closed', refreshed.amount_cents);
      return { ok: false, status: 409, error: `This sponsorship is ${refreshed.status}`, code: 'sponsorship_closed' };
    }
    const guard = await sponsorshipStateGuard(booking, refreshed);
    if (guard) {
      const refunded = await refundIntentBestEffort(stripe, paymentIntentId, booking.id, guard.code, refreshed.amount_cents);
      if (refunded) {
        await pool.query(
          `UPDATE booking_sponsorships SET status = 'voided', updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND status = 'accepted'`,
          [refreshed.id]
        );
      }
      return guard;
    }
  }
  const verified = await verifyConfirmIntent({
    stripe,
    booking,
    row: refreshed,
    intentId: paymentIntentId,
    amountCents: refreshed.amount_cents,
    sponsorshipId: refreshed.id,
    live: intent,
  });
  if (!verified.ok) return verified;

  let outcome;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`booking-sponsorship:${booking.id}`]);
    const { rows: [freshBooking] } = await client.query(
      'SELECT * FROM booking_requests WHERE id = $1 FOR UPDATE', [booking.id]
    );
    const { rows: [fresh] } = await client.query(
      'SELECT * FROM booking_sponsorships WHERE id = $1 FOR UPDATE', [refreshed.id]
    );
    if (!fresh || fresh.status !== 'accepted') {
      outcome = fresh?.status === 'paid'
        ? { ok: false, status: 409, error: 'This payment was already settled or is no longer payable', code: 'payment_already_settled' }
        : { ok: false, status: 409, error: `This sponsorship is ${fresh?.status || 'closed'}`, code: 'sponsorship_closed', refund: true };
    } else if (bookingIsTerminal(freshBooking)) {
      outcome = { ok: false, status: 409, error: 'This booking has ended and can no longer be paid', code: 'booking_terminal', refund: true, voidRow: true };
    } else if (fresh.payment_deadline_at && new Date(fresh.payment_deadline_at) <= new Date()) {
      outcome = { ok: false, status: 409, error: 'The sponsorship payment deadline has passed', code: 'sponsorship_expired', refund: true, expireRow: true };
    } else {
      const { rows: [paidRow] } = await client.query(
        `SELECT COALESCE(SUM(amount_cents), 0)::bigint AS cents
           FROM booking_sponsorships WHERE booking_id = $1 AND status = 'paid'`,
        [booking.id]
      );
      if (Number(paidRow?.cents || 0) + bookerPaidCents(freshBooking || booking) + Number(fresh.amount_cents) > sponsorshipCapCents(freshBooking || booking)) {
        outcome = { ok: false, status: 409, error: 'This booking is already fully covered by sponsors', code: 'sponsorship_over_gross', refund: true, voidRow: true, notifyOverGross: true };
      } else {
        const { rows } = await client.query(
          `UPDATE booking_sponsorships SET status = 'paid', paid_at = COALESCE(paid_at, NOW()), updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND status = 'accepted' RETURNING *`,
          [fresh.id]
        );
        outcome = rows.length
          ? { ok: true, row: rows[0] }
          : { ok: false, status: 409, error: 'This payment was already settled or is no longer payable', code: 'payment_already_settled' };
      }
    }
    if (outcome.ok) await client.query('COMMIT');
    else await client.query('ROLLBACK');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  if (!outcome.ok) {
    if (outcome.refund) {
      // D-595: close the row only once the money is actually back with
      // the sponsor. A failed refund leaves it accepted for retry.
      const refunded = await refundIntentBestEffort(stripe, paymentIntentId, booking.id, outcome.code, refreshed.amount_cents);
      if (refunded && outcome.voidRow) {
        const { rows: voided } = await pool.query(
          `UPDATE booking_sponsorships SET status = 'voided', updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND status = 'accepted' RETURNING *`,
          [refreshed.id]
        );
        if (voided.length && outcome.notifyOverGross) {
          await notifySponsorUpdate(booking, voided[0], 'The sponsored payment was refunded because the booking is already fully covered');
        }
      }
      if (refunded && outcome.expireRow) {
        await pool.query(
          `UPDATE booking_sponsorships SET status = 'expired', updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND status = 'accepted'`,
          [refreshed.id]
        );
      }
    }
    return { ok: false, status: outcome.status, error: outcome.error, code: outcome.code };
  }
  await logBookingAudit(booking.id, 'sponsorship_paid', party.userId || null, 'sponsor', booking.status, booking.status);
  await notifySponsorUpdate(booking, outcome.row, 'The sponsor paid the sponsored amount');
  return { ok: true, row: outcome.row };
}

/**
 * Shared charge-intent issuance (N2, G3-C3): same shape as the sponsor
 * intent, but a charge is extra work on top of the booking total, so no
 * gross cap applies (D-581). The booking and sponsorship state guard
 * does apply: no charge intent on a terminal booking, a closed
 * sponsorship, or past the sponsorship deadline. Party ownership is
 * checked by the caller.
 */
async function issueChargeIntent(stripe, booking, charge, sponsorship) {
  const currencyGuard = sponsorCurrencyGuard(charge) || sponsorCurrencyGuard(sponsorship);
  if (currencyGuard) return currencyGuard;
  if (charge.status !== 'accepted') {
    return { ok: false, status: 409, error: `This charge cannot be paid while ${charge.status}`, code: 'charge_not_payable' };
  }
  const guard = await sponsorshipStateGuard(booking, sponsorship, { forCharge: true });
  if (guard) return guard;
  const state = await existingIntentState(
    stripe, charge, charge.amount_cents,
    'charge_already_paid', 'This charge is already paid',
  );
  if (state.kind === 'error') return state.result;
  if (state.kind === 'reuse') {
    return {
      ok: true,
      data: {
        chargeId: charge.id,
        clientSecret: state.intent.client_secret,
        paymentIntentId: state.intent.id,
        amountCents: Number(charge.amount_cents),
        publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
      },
    };
  }
  const intent = await createIntentFor({
    booking,
    sponsorship,
    charge,
    payerEmail: sponsorship?.sponsor_email,
    idempotencyKey: intentIdempotencyKey(`sponsorship-charge-intent:${charge.id}`, state.afterIntentId),
  });
  // R4: same conditional store as the sponsor leg: charge still
  // accepted, sponsorship still accepted/paid, booking non-terminal.
  const { rows: stored } = await pool.query(
    `UPDATE booking_sponsorship_charges SET stripe_payment_intent_id = $2, updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND status = 'accepted'
        AND EXISTS (SELECT 1 FROM booking_sponsorships s
                     WHERE s.id = booking_sponsorship_charges.sponsorship_id
                       AND s.status IN ('accepted', 'paid'))
        AND EXISTS (SELECT 1 FROM booking_requests b
                     WHERE b.id = booking_sponsorship_charges.booking_id
                       AND b.status NOT IN ('declined', 'expired', 'cancelled', 'accepted_cancelled'))
      RETURNING id`,
    [charge.id, intent.id]
  );
  if (!stored.length) {
    await cancelIssuedIntent(stripe, intent.id, charge.id);
    return { ok: false, status: 409, error: 'This charge is no longer payable', code: 'charge_closed' };
  }
  return {
    ok: true,
    data: {
      chargeId: charge.id,
      clientSecret: intent.client_secret,
      paymentIntentId: intent.id,
      amountCents: Number(charge.amount_cents),
      publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
    },
  };
}

/**
 * Shared charge confirmation (G3-C1): the same state and deadline guard
 * as sponsor confirmation, rechecked under the advisory lock with the
 * mark-paid update. Captured money on a refused charge is refunded and
 * the charge voided once the refund lands.
 */
async function confirmChargeIntent(stripe, booking, charge, sponsorship, paymentIntentId) {
  const intent = await loadLiveIntent(stripe, paymentIntentId);
  if (intent && intent.status === 'succeeded') {
    // R1: binding before any refund branch, as on the sponsor leg.
    const bound = await verifyConfirmIntent({
      stripe, booking, row: charge, intentId: paymentIntentId,
      amountCents: charge.amount_cents,
      sponsorshipId: charge.sponsorship_id, chargeId: charge.id, live: intent,
    });
    if (!bound.ok) return bound;
    if (charge.status === 'paid') {
      return { ok: false, status: 409, error: 'This payment was already settled or is no longer payable', code: 'payment_already_settled' };
    }
    if (['declined', 'refunded', 'voided'].includes(charge.status)) {
      await refundIntentBestEffort(stripe, paymentIntentId, booking.id, 'charge_closed', charge.amount_cents);
      return { ok: false, status: 409, error: `This charge is ${charge.status}`, code: 'charge_closed' };
    }
    const guard = await sponsorshipStateGuard(booking, sponsorship, { forCharge: true });
    if (guard) {
      const refunded = await refundIntentBestEffort(stripe, paymentIntentId, booking.id, guard.code, charge.amount_cents);
      if (refunded) {
        await pool.query(
          `UPDATE booking_sponsorship_charges SET status = 'voided', updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND status = 'accepted'`,
          [charge.id]
        );
      }
      return guard;
    }
  }
  const verified = await verifyConfirmIntent({
    stripe,
    booking,
    row: charge,
    intentId: paymentIntentId,
    amountCents: charge.amount_cents,
    sponsorshipId: charge.sponsorship_id,
    chargeId: charge.id,
    live: intent,
  });
  if (!verified.ok) return verified;

  let outcome;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`booking-sponsorship:${booking.id}`]);
    const { rows: [freshBooking] } = await client.query(
      'SELECT * FROM booking_requests WHERE id = $1 FOR UPDATE', [booking.id]
    );
    const { rows: [freshCharge] } = await client.query(
      'SELECT * FROM booking_sponsorship_charges WHERE id = $1 FOR UPDATE', [charge.id]
    );
    const { rows: [freshSponsorship] } = await client.query(
      'SELECT * FROM booking_sponsorships WHERE id = $1 FOR UPDATE', [charge.sponsorship_id]
    );
    if (!freshCharge || freshCharge.status !== 'accepted') {
      outcome = freshCharge?.status === 'paid'
        ? { ok: false, status: 409, error: 'This payment was already settled or is no longer payable', code: 'payment_already_settled' }
        : { ok: false, status: 409, error: `This charge is ${freshCharge?.status || 'closed'}`, code: 'charge_closed', refund: true };
    } else if (bookingIsTerminal(freshBooking)) {
      outcome = { ok: false, status: 409, error: 'This booking has ended and can no longer be paid', code: 'booking_terminal', refund: true, voidRow: true };
    } else if (!freshSponsorship || !['accepted', 'paid'].includes(freshSponsorship.status)
      || (freshSponsorship.status === 'accepted' && freshSponsorship.payment_deadline_at
        && new Date(freshSponsorship.payment_deadline_at) <= new Date())) {
      outcome = { ok: false, status: 409, error: 'This sponsorship is no longer payable', code: 'sponsorship_closed', refund: true, voidRow: true };
    } else {
      const { rows } = await client.query(
        `UPDATE booking_sponsorship_charges SET status = 'paid', paid_at = COALESCE(paid_at, NOW()), updated_at = CURRENT_TIMESTAMP
          WHERE id = $1 AND status = 'accepted' RETURNING *`,
        [freshCharge.id]
      );
      outcome = rows.length
        ? { ok: true, row: rows[0] }
        : { ok: false, status: 409, error: 'This payment was already settled or is no longer payable', code: 'payment_already_settled' };
    }
    if (outcome.ok) await client.query('COMMIT');
    else await client.query('ROLLBACK');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  if (!outcome.ok) {
    if (outcome.refund) {
      const refunded = await refundIntentBestEffort(stripe, paymentIntentId, booking.id, outcome.code, charge.amount_cents);
      if (refunded && outcome.voidRow) {
        await pool.query(
          `UPDATE booking_sponsorship_charges SET status = 'voided', updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND status = 'accepted'`,
          [charge.id]
        );
      }
    }
    return { ok: false, status: outcome.status, error: outcome.error, code: outcome.code };
  }
  return { ok: true, row: outcome.row };
}

exports.confirmSponsorPayment = async (req, res) => {
  try {
    const stripe = requireStripe(res);
    if (!stripe) return;
    const loaded = await loadAccountBooking(req, res, ['sponsor']);
    if (!loaded) return;
    const sponsorship = await loadSponsorship(loaded.booking.id, String(req.params.sponsorshipId || ''));
    if (!sponsorship) return sendError(res, 404, 'Sponsorship not found');
    // G3-7: only the invited sponsor confirms their own sponsorship.
    if (!isOwnSponsorship(loaded.party, sponsorship)) {
      return sendError(res, 403, 'Only the sponsor can confirm this sponsorship');
    }
    const paymentIntentId = String(req.body?.paymentIntentId || sponsorship.stripe_payment_intent_id || '');
    if (!paymentIntentId) return sendValidationError(res, { paymentIntentId: 'Payment intent is required' });
    const result = await confirmSponsorIntent(stripe, loaded.booking, sponsorship, paymentIntentId, loaded.party);
    if (!result.ok) return sendError(res, result.status, result.error, result.code || 'sponsor_payment_mismatch');
    return res.json({
      success: true,
      data: { ...sponsorshipShape(result.row, loaded.party), paidAt: result.row.paid_at },
    });
  } catch (err) {
    logger.error('Error confirming sponsor payment', { error: err.message });
    sendError(res, 500, 'Failed to confirm sponsor payment');
  }
};

/** The sponsor's own receipt (item 125): their amount, their payment. */
exports.getSponsorReceipt = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker', 'sponsor']);
    if (!loaded) return;
    const sponsorship = await loadSponsorship(loaded.booking.id, String(req.params.sponsorshipId || ''));
    if (!sponsorship) return sendError(res, 404, 'Sponsorship not found');
    if (loaded.party.role === 'sponsor'
      && loaded.party.sponsorshipId !== String(sponsorship.id)
      && !(sponsorship.sponsor_user_id && String(sponsorship.sponsor_user_id) === String(loaded.party.userId))) {
      return sendError(res, 403, 'Only the sponsor can read this receipt');
    }
    return res.json({
      success: true,
      data: {
        sponsorshipId: String(sponsorship.id),
        serviceName: loaded.booking.service_name,
        requestedDate: loaded.booking.requested_date,
        sponsorName: sponsorship.sponsor_name || null,
        amountCents: Number(sponsorship.amount_cents),
        currency: sponsorship.currency || 'USD',
        status: sponsorship.status,
        paidAt: sponsorship.paid_at || null,
        refundedAt: sponsorship.refunded_at || null,
        paymentIntentId: sponsorship.stripe_payment_intent_id || null,
      },
    });
  } catch (err) {
    logger.error('Error fetching sponsor receipt', { error: err.message });
    sendError(res, 500, 'Failed to fetch sponsor receipt');
  }
};

// ─── token sponsor payments (D-40) ───────────────────────────────────────
// The sponsor usually has no account: they arrive on the invite token in
// the email. The account handlers above cannot serve them, so these six
// mirror them exactly with loadTokenBooking instead of loadAccountBooking.
// The money path is identical (same createIntentFor / confirmIntent, same
// webhook settlement, same idempotency): only the credential differs.

exports.createSponsorPaymentIntentByToken = async (req, res) => {
  try {
    const stripe = requireStripe(res);
    if (!stripe) return;
    const loaded = await loadTokenBooking(req, res, ['sponsor']);
    if (!loaded) return;
    const sponsorship = await refreshSponsorship(
      await loadSponsorship(loaded.booking.id, loaded.party.sponsorshipId)
    );
    if (!sponsorship) return sendError(res, 404, 'Sponsorship not found');
    const issued = await issueSponsorIntent(stripe, loaded.booking, sponsorship);
    if (!issued.ok) return sendError(res, issued.status, issued.error, issued.code || 'sponsor_payment_mismatch');
    return res.json({ success: true, data: issued.data });
  } catch (err) {
    logger.error('Error creating sponsor PaymentIntent by token', { error: err.message });
    sendError(res, 500, 'Failed to create sponsor payment');
  }
};

exports.confirmSponsorPaymentByToken = async (req, res) => {
  try {
    const stripe = requireStripe(res);
    if (!stripe) return;
    const loaded = await loadTokenBooking(req, res, ['sponsor'], { allowClosedSponsor: true });
    if (!loaded) return;
    const sponsorship = await loadSponsorship(loaded.booking.id, loaded.party.sponsorshipId);
    if (!sponsorship) return sendError(res, 404, 'Sponsorship not found');
    const paymentIntentId = String(req.body?.paymentIntentId || sponsorship.stripe_payment_intent_id || '');
    if (!paymentIntentId) return sendValidationError(res, { paymentIntentId: 'Payment intent is required' });
    const result = await confirmSponsorIntent(stripe, loaded.booking, sponsorship, paymentIntentId, loaded.party);
    if (!result.ok) return sendError(res, result.status, result.error, result.code || 'sponsor_payment_mismatch');
    return res.json({
      success: true,
      data: { ...sponsorshipShape(result.row, loaded.party), paidAt: result.row.paid_at },
    });
  } catch (err) {
    logger.error('Error confirming sponsor payment by token', { error: err.message });
    sendError(res, 500, 'Failed to confirm sponsor payment');
  }
};

exports.getSponsorReceiptByToken = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['sponsor']);
    if (!loaded) return;
    const sponsorship = await loadSponsorship(loaded.booking.id, loaded.party.sponsorshipId);
    if (!sponsorship) return sendError(res, 404, 'Sponsorship not found');
    return res.json({
      success: true,
      data: {
        sponsorshipId: String(sponsorship.id),
        serviceName: loaded.booking.service_name,
        requestedDate: loaded.booking.requested_date,
        sponsorName: sponsorship.sponsor_name || null,
        amountCents: Number(sponsorship.amount_cents),
        currency: sponsorship.currency || 'USD',
        status: sponsorship.status,
        paidAt: sponsorship.paid_at || null,
        refundedAt: sponsorship.refunded_at || null,
        paymentIntentId: sponsorship.stripe_payment_intent_id || null,
      },
    });
  } catch (err) {
    logger.error('Error fetching sponsor receipt by token', { error: err.message });
    sendError(res, 500, 'Failed to fetch sponsor receipt');
  }
};

exports.respondToChargeByToken = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['sponsor']);
    if (!loaded) return;
    const decision = String(req.body?.decision || '').trim().toLowerCase();
    if (decision !== 'accepted' && decision !== 'declined') {
      return sendValidationError(res, { decision: 'Decision must be accepted or declined' });
    }
    const { rows } = await pool.query(
      'SELECT * FROM booking_sponsorship_charges WHERE id = $1 AND booking_id = $2',
      [String(req.params.chargeId || ''), loaded.booking.id]
    );
    const charge = rows[0];
    if (!charge) return sendError(res, 404, 'Additional charge not found');
    if (charge.status !== 'requested') {
      return sendError(res, 409, `This charge is already ${charge.status}`, 'charge_decided');
    }
    const sponsorship = await loadSponsorship(loaded.booking.id, charge.sponsorship_id);
    if (loaded.party.sponsorshipId !== String(charge.sponsorship_id)) {
      return sendError(res, 403, 'Only the sponsor can respond to this charge');
    }
    const { rows: updatedRows } = await pool.query(
      `UPDATE booking_sponsorship_charges SET status = $2, decided_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND status = 'requested' RETURNING *`,
      [charge.id, decision]
    );
    if (!updatedRows.length) return sendError(res, 409, 'This charge was already decided', 'charge_decided');
    await logBookingAudit(loaded.booking.id, `sponsorship_charge_${decision}`, loaded.party.userId || null, 'sponsor', loaded.booking.status, loaded.booking.status);
    await notifySponsorUpdate(loaded.booking, sponsorship, decision === 'accepted'
      ? 'The sponsor accepted the additional charge'
      : 'The sponsor declined the additional charge');
    return res.json({ success: true, data: chargeShape(updatedRows[0], loaded.party) });
  } catch (err) {
    logger.error('Error responding to additional charge by token', { error: err.message });
    sendError(res, 500, 'Failed to respond to additional charge');
  }
};

exports.createChargePaymentIntentByToken = async (req, res) => {
  try {
    const stripe = requireStripe(res);
    if (!stripe) return;
    const loaded = await loadTokenBooking(req, res, ['sponsor']);
    if (!loaded) return;
    const { rows } = await pool.query(
      'SELECT * FROM booking_sponsorship_charges WHERE id = $1 AND booking_id = $2',
      [String(req.params.chargeId || ''), loaded.booking.id]
    );
    const charge = rows[0];
    if (!charge) return sendError(res, 404, 'Additional charge not found');
    if (loaded.party.sponsorshipId !== String(charge.sponsorship_id)) {
      return sendError(res, 403, 'Only the sponsor can pay this charge');
    }
    const sponsorship = await loadSponsorship(loaded.booking.id, charge.sponsorship_id);
    const issued = await issueChargeIntent(stripe, loaded.booking, charge, sponsorship);
    if (!issued.ok) return sendError(res, issued.status, issued.error, issued.code || 'charge_payment_mismatch');
    return res.json({ success: true, data: issued.data });
  } catch (err) {
    logger.error('Error creating charge PaymentIntent by token', { error: err.message });
    sendError(res, 500, 'Failed to create charge payment');
  }
};

exports.confirmChargePaymentByToken = async (req, res) => {
  try {
    const stripe = requireStripe(res);
    if (!stripe) return;
    const loaded = await loadTokenBooking(req, res, ['sponsor'], { allowClosedSponsor: true });
    if (!loaded) return;
    const { rows } = await pool.query(
      'SELECT * FROM booking_sponsorship_charges WHERE id = $1 AND booking_id = $2',
      [String(req.params.chargeId || ''), loaded.booking.id]
    );
    const charge = rows[0];
    if (!charge) return sendError(res, 404, 'Additional charge not found');
    if (loaded.party.sponsorshipId !== String(charge.sponsorship_id)) {
      return sendError(res, 403, 'Only the sponsor can confirm this charge payment');
    }
    const paymentIntentId = String(req.body?.paymentIntentId || charge.stripe_payment_intent_id || '');
    if (!paymentIntentId) return sendValidationError(res, { paymentIntentId: 'Payment intent is required' });
    const sponsorship = await loadSponsorship(loaded.booking.id, charge.sponsorship_id);
    const result = await confirmChargeIntent(stripe, loaded.booking, charge, sponsorship, paymentIntentId);
    if (!result.ok) return sendError(res, result.status, result.error, result.code || 'charge_payment_mismatch');
    await notifySponsorUpdate(loaded.booking, sponsorship, 'The sponsor paid the additional charge');
    return res.json({ success: true, data: chargeShape(result.row, loaded.party) });
  } catch (err) {
    logger.error('Error confirming charge payment by token', { error: err.message });
    sendError(res, 500, 'Failed to confirm charge payment');
  }
};

// ─── additional charges (items 126-127) ───────────────────────────────────

exports.requestAdditionalCharge = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker', 'helper']);
    if (!loaded) return;
    const sponsorship = await refreshSponsorship(
      await loadSponsorship(loaded.booking.id, String(req.params.sponsorshipId || ''))
    );
    if (!sponsorship) return sendError(res, 404, 'Sponsorship not found');
    if (!['accepted', 'paid'].includes(sponsorship.status)) {
      return sendError(res, 409, `Additional charges cannot be requested while the sponsorship is ${sponsorship.status}`, 'sponsorship_not_live');
    }
    const amountCents = cleanCents(req.body?.amountCents ?? req.body?.amount_cents);
    if (amountCents == null || amountCents < MIN_SPONSORSHIP_CENTS || amountCents > MAX_SPONSORSHIP_CENTS) {
      return sendValidationError(res, { amountCents: 'Amount must be between $0.50 and $50,000' });
    }
    const reason = cleanText(req.body?.reason, 500);
    if (!reason) return sendValidationError(res, { reason: 'A reason for the additional charge is required' });
    // D-582 (item 126): charges need an open booking, cap at $50,000
    // cumulative per booking, and at most 10 open charges per
    // sponsorship — the count cannot be used to spam the sponsor.
    if (!['pending', 'accepted'].includes(loaded.booking.status)) {
      return sendError(res, 400, 'Additional charges can only be requested on an open booking', 'booking_not_open');
    }
    // G3-C2: cap check and insert in one transaction under the same
    // booking-scoped advisory lock invite/confirm/webhook use, so
    // concurrent requests cannot both pass and together exceed the
    // $50,000 cumulative or 10-open caps. Booking and sponsorship
    // state are re-read under the lock; a close landing mid-request
    // refuses instead of inserting onto a closed row.
    const client = await pool.connect();
    let rows;
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`booking-sponsorship:${loaded.booking.id}`]);
      const { rows: [freshBooking] } = await client.query(
        'SELECT status FROM booking_requests WHERE id = $1 FOR UPDATE', [loaded.booking.id]
      );
      const { rows: [freshSponsorship] } = await client.query(
        'SELECT status FROM booking_sponsorships WHERE id = $1 FOR UPDATE', [sponsorship.id]
      );
      if (!freshBooking || !['pending', 'accepted'].includes(freshBooking.status)) {
        await client.query('ROLLBACK');
        return sendError(res, 400, 'Additional charges can only be requested on an open booking', 'booking_not_open');
      }
      if (!freshSponsorship || !['accepted', 'paid'].includes(freshSponsorship.status)) {
        await client.query('ROLLBACK');
        return sendError(res, 409, `Additional charges cannot be requested while the sponsorship is ${freshSponsorship?.status || 'closed'}`, 'sponsorship_not_live');
      }
      const { rows: chargeTotals } = await client.query(
        `SELECT COALESCE(SUM(amount_cents), 0)::int AS total,
                COUNT(*) FILTER (WHERE status = 'requested')::int AS open_count
           FROM booking_sponsorship_charges
          WHERE booking_id = $1 AND sponsorship_id = $2
            AND status IN ('requested', 'accepted', 'paid')`,
        [loaded.booking.id, sponsorship.id]
      );
      const { rows: bookingChargeTotals } = await client.query(
        `SELECT COALESCE(SUM(amount_cents), 0)::int AS total
           FROM booking_sponsorship_charges
          WHERE booking_id = $1 AND status IN ('requested', 'accepted', 'paid')`,
        [loaded.booking.id]
      );
      if (Number(bookingChargeTotals[0]?.total || 0) + amountCents > MAX_SPONSORSHIP_CENTS) {
        await client.query('ROLLBACK');
        return sendValidationError(res, { amountCents: 'Additional charges already total $50,000 for this booking' });
      }
      if (Number(chargeTotals[0]?.open_count || 0) >= 10) {
        await client.query('ROLLBACK');
        return sendError(res, 409, 'This sponsorship already has 10 open charges', 'too_many_open_charges');
      }
      ({ rows } = await client.query(
        `INSERT INTO booking_sponsorship_charges
           (sponsorship_id, booking_id, amount_cents, reason, status, requested_by)
         VALUES ($1, $2, $3, $4, 'requested', $5) RETURNING *`,
        [sponsorship.id, loaded.booking.id, amountCents, reason, req.user.id]
      ));
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    await logBookingAudit(loaded.booking.id, 'sponsorship_charge_requested', req.user.id, loaded.party.role, loaded.booking.status, loaded.booking.status);
    await notifySponsorUpdate(loaded.booking, sponsorship, `An additional charge of $${(amountCents / 100).toFixed(2)} was requested: ${reason}`);
    return res.status(201).json({ success: true, data: chargeShape(rows[0], loaded.party) });
  } catch (err) {
    logger.error('Error requesting additional charge', { error: err.message });
    sendError(res, 500, 'Failed to request additional charge');
  }
};

exports.listAdditionalCharges = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker', 'sponsor']);
    if (!loaded) return;
    // G3-7: a sponsor lists only their own sponsorship's charges.
    if (loaded.party.role === 'sponsor') {
      const sponsorship = await loadSponsorship(loaded.booking.id, String(req.params.sponsorshipId || ''));
      if (!sponsorship || !isOwnSponsorship(loaded.party, sponsorship)) {
        return sendError(res, 403, 'Only the sponsor can list these charges');
      }
    }
    const { rows } = await pool.query(
      `SELECT * FROM booking_sponsorship_charges
        WHERE booking_id = $1 AND sponsorship_id = $2 ORDER BY created_at ASC`,
      [loaded.booking.id, String(req.params.sponsorshipId || '')]
    );
    return res.json({ success: true, data: rows.map((r) => chargeShape(r, loaded.party)) });
  } catch (err) {
    logger.error('Error listing additional charges', { error: err.message });
    sendError(res, 500, 'Failed to list additional charges');
  }
};

exports.listTokenSponsorshipCharges = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['sponsor']);
    if (!loaded) return;
    const { rows } = await pool.query(
      `SELECT * FROM booking_sponsorship_charges
        WHERE booking_id = $1 AND sponsorship_id = $2 ORDER BY created_at ASC`,
      [loaded.booking.id, loaded.party.sponsorshipId]
    );
    return res.json({ success: true, data: rows.map((r) => chargeShape(r, loaded.party)) });
  } catch (err) {
    logger.error('Error listing token additional charges', { error: err.message });
    sendError(res, 500, 'Failed to list additional charges');
  }
};

exports.respondToCharge = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['sponsor']);
    if (!loaded) return;
    const decision = String(req.body?.decision || '').trim().toLowerCase();
    if (decision !== 'accepted' && decision !== 'declined') {
      return sendValidationError(res, { decision: 'Decision must be accepted or declined' });
    }
    const { rows } = await pool.query(
      'SELECT * FROM booking_sponsorship_charges WHERE id = $1 AND booking_id = $2',
      [String(req.params.chargeId || ''), loaded.booking.id]
    );
    const charge = rows[0];
    if (!charge) return sendError(res, 404, 'Additional charge not found');
    if (charge.status !== 'requested') {
      return sendError(res, 409, `This charge is already ${charge.status}`, 'charge_decided');
    }
    const sponsorship = await loadSponsorship(loaded.booking.id, charge.sponsorship_id);
    if (loaded.party.sponsorshipId !== String(charge.sponsorship_id)
      && !(sponsorship?.sponsor_user_id && String(sponsorship.sponsor_user_id) === String(loaded.party.userId))) {
      return sendError(res, 403, 'Only the sponsor can respond to this charge');
    }
    const { rows: updatedRows } = await pool.query(
      `UPDATE booking_sponsorship_charges SET status = $2, decided_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND status = 'requested' RETURNING *`,
      [charge.id, decision]
    );
    if (!updatedRows.length) return sendError(res, 409, 'This charge was already decided', 'charge_decided');
    await logBookingAudit(loaded.booking.id, `sponsorship_charge_${decision}`, loaded.party.userId || null, 'sponsor', loaded.booking.status, loaded.booking.status);
    await notifySponsorUpdate(loaded.booking, sponsorship, decision === 'accepted'
      ? 'The sponsor accepted the additional charge'
      : 'The sponsor declined the additional charge');
    return res.json({ success: true, data: chargeShape(updatedRows[0], loaded.party) });
  } catch (err) {
    logger.error('Error responding to additional charge', { error: err.message });
    sendError(res, 500, 'Failed to respond to additional charge');
  }
};

exports.createChargePaymentIntent = async (req, res) => {
  try {
    const stripe = requireStripe(res);
    if (!stripe) return;
    const loaded = await loadAccountBooking(req, res, ['sponsor']);
    if (!loaded) return;
    const { rows } = await pool.query(
      'SELECT * FROM booking_sponsorship_charges WHERE id = $1 AND booking_id = $2',
      [String(req.params.chargeId || ''), loaded.booking.id]
    );
    const charge = rows[0];
    if (!charge) return sendError(res, 404, 'Additional charge not found');
    const sponsorship = await loadSponsorship(loaded.booking.id, charge.sponsorship_id);
    // G3-7: only the sponsor who owns the charge pays it.
    if (!isOwnSponsorship(loaded.party, sponsorship)) {
      return sendError(res, 403, 'Only the sponsor can pay this charge');
    }
    const issued = await issueChargeIntent(stripe, loaded.booking, charge, sponsorship);
    if (!issued.ok) return sendError(res, issued.status, issued.error, issued.code || 'charge_payment_mismatch');
    return res.json({ success: true, data: issued.data });
  } catch (err) {
    logger.error('Error creating charge PaymentIntent', { error: err.message });
    sendError(res, 500, 'Failed to create charge payment');
  }
};

exports.confirmChargePayment = async (req, res) => {
  try {
    const stripe = requireStripe(res);
    if (!stripe) return;
    const loaded = await loadAccountBooking(req, res, ['sponsor']);
    if (!loaded) return;
    const { rows } = await pool.query(
      'SELECT * FROM booking_sponsorship_charges WHERE id = $1 AND booking_id = $2',
      [String(req.params.chargeId || ''), loaded.booking.id]
    );
    const charge = rows[0];
    if (!charge) return sendError(res, 404, 'Additional charge not found');
    const sponsorship = await loadSponsorship(loaded.booking.id, charge.sponsorship_id);
    // G3-7: only the sponsor who owns the charge confirms it.
    if (!isOwnSponsorship(loaded.party, sponsorship)) {
      return sendError(res, 403, 'Only the sponsor can confirm this charge payment');
    }
    const paymentIntentId = String(req.body?.paymentIntentId || charge.stripe_payment_intent_id || '');
    if (!paymentIntentId) return sendValidationError(res, { paymentIntentId: 'Payment intent is required' });
    const result = await confirmChargeIntent(stripe, loaded.booking, charge, sponsorship, paymentIntentId);
    if (!result.ok) return sendError(res, result.status, result.error, result.code || 'charge_payment_mismatch');
    await notifySponsorUpdate(loaded.booking, sponsorship, 'The sponsor paid the additional charge');
    return res.json({ success: true, data: chargeShape(result.row, loaded.party) });
  } catch (err) {
    logger.error('Error confirming charge payment', { error: err.message });
    sendError(res, 500, 'Failed to confirm charge payment');
  }
};

// ─── payment breakdown (items 129, 135, D-41) ────────────────────────────

exports.getPaymentBreakdown = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker', 'sponsor']);
    if (!loaded) return;
    const { booking, party } = loaded;
    const isBooker = party.role === 'booker';
    const paidSponsored = await recipientSvc.paidSponsorshipCents(booking.id);
    const { rows: sponsorships } = await pool.query(
      `SELECT * FROM booking_sponsorships WHERE booking_id = $1 ORDER BY created_at ASC`,
      [booking.id]
    );
    const { rows: charges } = await pool.query(
      `SELECT * FROM booking_sponsorship_charges WHERE booking_id = $1 ORDER BY created_at ASC`,
      [booking.id]
    );
    const ownSponsorship = (s) => isBooker
      || (party.sponsorshipId && String(party.sponsorshipId) === String(s.id))
      || (s.sponsor_user_id && party.userId && String(s.sponsor_user_id) === String(party.userId));
    const payments = [];
    if (isBooker) {
      payments.push({
        payer: 'booker',
        payerLabel: 'Booker',
        amountCents: booking.payment_amount_cents != null ? Number(booking.payment_amount_cents) : null,
        paymentStatus: booking.payment_status || null,
        paidAt: booking.paid_at || null,
        refundedAt: booking.refunded_at || null,
        refundDestination: booking.payment_status === 'refunded'
          ? 'Refunded to the booker\u2019s original payment method'
          : null,
      });
    }
    for (const s of sponsorships) {
      if (!ownSponsorship(s)) continue;
      payments.push({
        payer: 'sponsor',
        payerLabel: s.sponsor_name || 'Sponsor',
        sponsorshipId: String(s.id),
        amountCents: Number(s.amount_cents),
        paymentStatus: s.status,
        paidAt: s.paid_at || null,
        refundedAt: s.refunded_at || null,
        refundDestination: s.status === 'refunded'
          ? 'Refunded to the sponsor\u2019s original payment method'
          : null,
      });
    }
    for (const c of charges) {
      const parent = sponsorships.find((s) => String(s.id) === String(c.sponsorship_id));
      if (!parent || !ownSponsorship(parent)) continue;
      payments.push({
        payer: 'sponsor',
        payerLabel: `${parent.sponsor_name || 'Sponsor'} (additional charge)`,
        sponsorshipId: String(parent.id),
        chargeId: String(c.id),
        amountCents: Number(c.amount_cents),
        paymentStatus: c.status,
        paidAt: c.paid_at || null,
        refundedAt: c.refunded_at || null,
        refundDestination: c.status === 'refunded'
          ? 'Refunded to the sponsor\u2019s original payment method'
          : null,
      });
    }
    const declaredCents = Number(booking.gross_amount_cents || 0) > 0
      ? Number(booking.gross_amount_cents)
      : (Number(booking.payment_amount_cents || 0) > 0 ? Number(booking.payment_amount_cents) : null);
    const promoDiscountCents = Number(booking.promo_discount_cents || 0);
    return res.json({
      success: true,
      data: {
        bookingId: String(booking.id),
        declaredCents: isBooker ? declaredCents : null,
        promoDiscountCents: isBooker ? promoDiscountCents : null,
        sponsoredPaidCents: isBooker ? paidSponsored : null,
        remainingCents: isBooker && declaredCents != null
          ? Math.max(0, declaredCents - promoDiscountCents - paidSponsored - bookerPaidCents(booking))
          : null,
        payments,
      },
    });
  } catch (err) {
    logger.error('Error fetching payment breakdown', { error: err.message });
    sendError(res, 500, 'Failed to fetch payment breakdown');
  }
};

// ─── support intake (items 136-140, D-47) ────────────────────────────────

/**
 * The intake is a real support ticket with booking metadata, so triage,
 * replies, and SLA ride the existing support pipeline instead of a
 * parallel case system. The scoped timeline shows non-internal messages
 * only (item 139).
 */
async function doSupportIntake(booking, party, body) {
  const kind = String(body?.kind || 'general');
  if (!SUPPORT_KINDS.includes(kind)) return { error: 'kind' };
  const subject = cleanText(body?.subject, 500) || ({
    general: 'Visit support request',
    missed_provider: 'Missed provider report',
    payment: 'Sponsor payment support',
    callback: 'Callback request',
  })[kind];
  const message = cleanText(body?.message, 5000);
  if (!message) return { error: 'message' };
  const name = cleanText(body?.name, 200)
    || (party.role === 'recipient' ? booking.recipient_name : null)
    || (party.role === 'site_contact' ? booking.site_contact_name : null)
    || 'Visit participant';
  const email = String(body?.email || '').trim().toLowerCase() || null;
  const callbackWindow = cleanText(body?.callbackWindow || body?.preferred_window, 200);
  const priority = kind === 'missed_provider' ? 'high' : 'normal';
  const metadata = {
    booking_id: String(booking.id),
    reporter_role: party.role,
    kind,
    // D-594 (item 139): a token-filed ticket carries the filing token's
    // hash, so a token timeline shows only tickets filed with that token.
    ...(party.via === 'token' && party.token
      ? { filing_token_hash: recipientSvc.tokenHash(party.token) }
      : {}),
    ...(callbackWindow ? { callback_window: callbackWindow } : {}),
  };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // One Case: the visit support intake opens a support case through
    // the single creation path (SLA window derives from priority the
    // same way the ticket insert computed it). ticket_number in the
    // result is the case number.
    const ticket = await createSupportCase(client, {
      userId: party.userId || null,
      name,
      email: email || null,
      subject,
      message,
      category: SUPPORT_CATEGORIES[kind],
      priority,
      linkedType: 'booking',
      linkedId: booking.id,
      metadata: { ...metadata, source: 'widget' },
    });
    await client.query('COMMIT');
    try {
      scheduleSupportMessageNotifications({
        ticketId: ticket.id,
        messageId: ticket.messageId,
        senderId: party.userId || null,
        body: message,
        title: 'New visit support request',
        actionUrl: '/support/agent',
      });
    } catch (err) {
      logger.warn('Failed to schedule visit support notifications', { error: err.message });
    }
    if (callbackWindow) {
      await pool.query(
        `INSERT INTO booking_callbacks (booking_id, requested_by_type, requested_by_user_id, target, preferred_window, requested_by_sponsorship_id)
         VALUES ($1, $2, $3, 'support', $4, $5)`,
        [booking.id, party.role, party.userId || null, callbackWindow, party.sponsorshipId || null]
      );
    }
    await logBookingAudit(booking.id, `support_${kind}`, party.userId || null, party.role, booking.status, booking.status);
    await recipientSvc.notifyBookerOfSiteAction(booking, {
      actionLabel: kind === 'missed_provider' ? 'Reported a missed provider' : 'Opened a support request',
      detail: subject,
      // G3-30: the ticket id is the stable per-event key.
      idempotencyKey: `booking-support-intake:${booking.id}:${ticket.id}`,
    });
    return { ticket };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

exports.submitSupportIntake = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['recipient', 'site_contact', 'sponsor']);
    if (!loaded) return;
    if (loaded.party.role === 'sponsor' && String(req.body?.kind || '') !== 'payment') {
      return sendValidationError(res, { kind: 'Sponsors open payment support only' });
    }
    const result = await doSupportIntake(loaded.booking, loaded.party, req.body || {});
    if (result.error === 'kind') return sendValidationError(res, { kind: 'Unknown support kind' });
    if (result.error === 'message') return sendValidationError(res, { message: 'A message is required' });
    return res.status(201).json({
      success: true,
      data: {
        ticketId: String(result.ticket.id),
        ticketNumber: result.ticket.ticket_number,
        status: result.ticket.status,
      },
    });
  } catch (err) {
    logger.error('Error submitting visit support intake', { error: err.message });
    sendError(res, 500, 'Failed to submit support request');
  }
};

exports.submitTokenSupportIntake = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact', 'sponsor']);
    if (!loaded) return;
    // G3-23: the token intake enforces the same sponsor kind
    // restriction as the account intake — sponsors open payment
    // support only.
    if (loaded.party.role === 'sponsor' && String(req.body?.kind || '') !== 'payment') {
      return sendValidationError(res, { kind: 'Sponsors open payment support only' });
    }
    const result = await doSupportIntake(loaded.booking, loaded.party, req.body || {});
    if (result.error === 'kind') return sendValidationError(res, { kind: 'Unknown support kind' });
    if (result.error === 'message') return sendValidationError(res, { message: 'A message is required' });
    return res.status(201).json({
      success: true,
      data: {
        ticketId: String(result.ticket.id),
        ticketNumber: result.ticket.ticket_number,
        status: result.ticket.status,
      },
    });
  } catch (err) {
    logger.error('Error submitting token visit support intake', { error: err.message });
    sendError(res, 500, 'Failed to submit support request');
  }
};

/** Scoped timeline (item 139, D-594): the party's own tickets, public messages only. */
async function listScopedTickets(booking, party) {
  // D-594: a token timeline shows only tickets filed with that token;
  // an account timeline shows the account's own tickets plus token-filed
  // tickets whose recorded email matches the account's email (the same
  // person filing before linking their account).
  let userEmail = null;
  if (party.userId && party.via !== 'token') {
    const { rows: me } = await pool.query(contactRead.encrypted
      ? `SELECT id, ${contactRead.project(['email'])} FROM users WHERE id = $1 AND is_active = TRUE AND email_verified = TRUE AND deleted_at IS NULL`
      : 'SELECT lower(email) AS email FROM users WHERE id = $1', [party.userId]);
    userEmail = (contactRead.encrypted ? contactRead.hydrate(me[0], ['email']) : me[0])?.email || null;
  }
  const { rows } = await pool.query(
    `SELECT t.id, t.case_number AS ticket_number, t.subject, t.category, t.status, t.created_at,
            t.metadata
       FROM support_conversations t
      WHERE (t.metadata ->> 'booking_id') = $1
        AND (t.metadata ->> 'reporter_role') = $2
        AND (
          ($3::uuid IS NOT NULL AND t.customer_id = $3)
          OR ($4::text IS NOT NULL AND (t.metadata ->> 'filing_token_hash') = $4)
          OR ($3::uuid IS NOT NULL AND (t.metadata ->> 'filing_token_hash') IS NOT NULL
              AND t.customer_id IS NULL AND lower(t.guest_email) = $5)
        )
      ORDER BY t.created_at DESC LIMIT 50`,
    [
      String(booking.id),
      party.role,
      party.via === 'token' ? null : (party.userId || null),
      party.via === 'token' && party.token ? recipientSvc.tokenHash(party.token) : null,
      userEmail,
    ]
  );
  const tickets = [];
  for (const ticket of rows) {
    const { rows: messages } = await pool.query(
      `SELECT id, sender_name, content, created_at, is_agent AS is_from_admin
         FROM support_conversation_messages
        WHERE conversation_id = $1 AND message_type = 'text'
        ORDER BY created_at ASC LIMIT 100`,
      [ticket.id]
    );
    tickets.push({
      ticketId: String(ticket.id),
      ticketNumber: ticket.ticket_number,
      subject: ticket.subject,
      category: ticket.category,
      status: ticket.status,
      kind: ticket.metadata?.kind || null,
      createdAt: ticket.created_at,
      messages: messages.map((m) => ({
        id: String(m.id),
        senderName: m.sender_name,
        content: m.content,
        fromSupport: Boolean(m.is_from_admin),
        createdAt: m.created_at,
      })),
    });
  }
  return tickets;
}

exports.listSupportIntake = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['recipient', 'site_contact', 'sponsor']);
    if (!loaded) return;
    return res.json({ success: true, data: await listScopedTickets(loaded.booking, loaded.party) });
  } catch (err) {
    logger.error('Error listing visit support intake', { error: err.message });
    sendError(res, 500, 'Failed to list support requests');
  }
};

exports.listTokenSupportIntake = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact', 'sponsor']);
    if (!loaded) return;
    return res.json({ success: true, data: await listScopedTickets(loaded.booking, loaded.party) });
  } catch (err) {
    logger.error('Error listing token visit support intake', { error: err.message });
    sendError(res, 500, 'Failed to list support requests');
  }
};

exports.listCallbacks = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker', 'recipient', 'site_contact']);
    if (!loaded) return;
    // N4: only the booker (the callback target) sees every request;
    // recipient and site contact see their own, matching the token leg.
    // Projection is the fields the UI renders, never SELECT *.
    const ownOnly = loaded.party.role !== 'booker';
    const { rows } = await pool.query(
      ownOnly
        ? `SELECT id, requested_by_type, target, preferred_window, status, created_at
             FROM booking_callbacks
            WHERE booking_id = $1 AND requested_by_type = $2 AND (requested_by_user_id = $3 OR requested_by_user_id IS NULL)
            ORDER BY created_at DESC LIMIT 50`
        : `SELECT id, requested_by_type, target, preferred_window, status, created_at
             FROM booking_callbacks WHERE booking_id = $1
            ORDER BY created_at DESC LIMIT 50`,
      ownOnly ? [loaded.booking.id, loaded.party.role, req.user.id] : [loaded.booking.id]
    );
    return res.json({
      success: true,
      data: rows.map((r) => ({
        id: String(r.id),
        requestedBy: r.requested_by_type,
        target: r.target,
        preferredWindow: r.preferred_window || null,
        status: r.status,
        createdAt: r.created_at,
      })),
    });
  } catch (err) {
    logger.error('Error listing callbacks', { error: err.message });
    sendError(res, 500, 'Failed to list callbacks');
  }
};

// D-593 (items 107/140): a token party lists the callbacks they
// requested — their own requests only, never another party's.
exports.listTokenCallbacks = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact', 'sponsor']);
    if (!loaded) return;
    // N4 residual: a sponsor token sees only its own sponsorship's
    // callbacks, never another sponsor's window. Recipient and site
    // contact are singleton roles on a booking, so role scoping is
    // already own-only for them. Legacy sponsor rows filed before the
    // sponsorship column existed carry no owner and stay hidden from
    // token sponsors (the booker still sees them).
    const sponsorScoped = loaded.party.role === 'sponsor';
    const { rows } = await pool.query(
      sponsorScoped
        ? `SELECT id, requested_by_type, target, preferred_window, status, created_at
             FROM booking_callbacks
            WHERE booking_id = $1 AND requested_by_type = 'sponsor' AND requested_by_sponsorship_id = $2
            ORDER BY created_at DESC LIMIT 50`
        : `SELECT id, requested_by_type, target, preferred_window, status, created_at
             FROM booking_callbacks
            WHERE booking_id = $1 AND requested_by_type = $2
            ORDER BY created_at DESC LIMIT 50`,
      sponsorScoped ? [loaded.booking.id, loaded.party.sponsorshipId || null] : [loaded.booking.id, loaded.party.role]
    );
    return res.json({
      success: true,
      data: rows.map((r) => ({
        id: String(r.id),
        requestedBy: r.requested_by_type,
        target: r.target,
        preferredWindow: r.preferred_window || null,
        status: r.status,
        createdAt: r.created_at,
      })),
    });
  } catch (err) {
    logger.error('Error listing token callbacks', { error: err.message });
    sendError(res, 500, 'Failed to list callbacks');
  }
};

// ─── feedback (item 145) ──────────────────────────────────────────────────

async function doFeedback(booking, party, body) {
  const rating = body?.rating == null ? null : Math.round(Number(body.rating));
  if (rating != null && (rating < 1 || rating > 5)) return { error: 'rating' };
  const text = cleanText(body?.body || body?.message, 2000);
  if (rating == null && !text) return { error: 'body' };
  const { rows } = await pool.query(
    `INSERT INTO booking_recipient_feedback (booking_id, author_type, author_user_id, rating, body)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [booking.id, party.role, party.userId || null, rating, text]
  );
  await recipientSvc.notifyBookerOfSiteAction(booking, {
    actionLabel: 'Shared visit feedback',
    detail: rating ? `${rating}/5` : null,
    // G3-30: the feedback row id is the stable per-event key.
    idempotencyKey: `booking-feedback:${booking.id}:${rows[0].id}`,
  });
  // G6 finding 7 (285): route low-rating business feedback at submission
  // time. Routing used to happen only when a manager opened the feedback
  // queue, so a 1-star visit could sit unrouted indefinitely. Best-effort:
  // the feedback row is already stored, and the queue GET re-runs the same
  // idempotent sweep as a backstop, so a routing failure never fails the
  // customer's submission.
  if (rating != null && rating <= 3 && booking.business_id) {
    try {
      const { syncFeedback } = require('../services/businessOwner/workOutcomesService');
      await syncFeedback(booking.business_id);
    } catch (err) {
      logger.warn('Feedback routing on submission failed', { bookingId: booking.id, error: err.message });
    }
  }
  return { row: rows[0] };
}

exports.submitFeedback = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    const result = await doFeedback(loaded.booking, loaded.party, req.body || {});
    if (result.error === 'rating') return sendValidationError(res, { rating: 'Rating must be 1 to 5' });
    if (result.error === 'body') return sendValidationError(res, { body: 'Feedback text or a rating is required' });
    return res.status(201).json({
      success: true,
      data: { id: String(result.row.id), rating: result.row.rating, createdAt: result.row.created_at },
    });
  } catch (err) {
    logger.error('Error submitting visit feedback', { error: err.message });
    sendError(res, 500, 'Failed to submit feedback');
  }
};

exports.submitTokenFeedback = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    const result = await doFeedback(loaded.booking, loaded.party, req.body || {});
    if (result.error === 'rating') return sendValidationError(res, { rating: 'Rating must be 1 to 5' });
    if (result.error === 'body') return sendValidationError(res, { body: 'Feedback text or a rating is required' });
    return res.status(201).json({
      success: true,
      data: { id: String(result.row.id), rating: result.row.rating, createdAt: result.row.created_at },
    });
  } catch (err) {
    logger.error('Error submitting token visit feedback', { error: err.message });
    sendError(res, 500, 'Failed to submit feedback');
  }
};

exports.listFeedback = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker', 'recipient', 'site_contact']);
    if (!loaded) return;
    const { rows } = await pool.query(
      `SELECT * FROM booking_recipient_feedback WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [loaded.booking.id]
    );
    const visible = loaded.party.role === 'booker'
      ? rows
      : rows.filter((r) => r.author_user_id && String(r.author_user_id) === String(loaded.party.userId));
    return res.json({
      success: true,
      data: visible.map((r) => ({
        id: String(r.id),
        authorType: r.author_type,
        rating: r.rating,
        body: r.body,
        createdAt: r.created_at,
      })),
    });
  } catch (err) {
    logger.error('Error listing visit feedback', { error: err.message });
    sendError(res, 500, 'Failed to list feedback');
  }
};

// ─── site photos (item 142) ───────────────────────────────────────────────

async function doPhotoUpload(booking, party, file) {
  if (!file || !file.buffer) return { error: 'file' };
  const key = await uploadFile(file.buffer, `booking-site-photos/${booking.id}`, file.originalname, file.mimetype);
  if (!key) return { error: 'upload' };
  const { rows } = await pool.query(
    `INSERT INTO booking_site_photos (booking_id, contributor_type, contributor_user_id, storage_key, mime_type)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [booking.id, party.role, party.userId || null, key, file.mimetype]
  );
  await logBookingAudit(booking.id, 'site_photo_added', party.userId || null, party.role, booking.status, booking.status);
  return { row: rows[0], key };
}

exports.uploadSitePhoto = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    const result = await doPhotoUpload(loaded.booking, loaded.party, req.file);
    if (result.error === 'file') return sendValidationError(res, { file: 'A photo file is required' });
    if (result.error === 'upload') return sendError(res, 500, 'Photo upload failed');
    const url = await getSignedDownloadUrl(result.key, 900).catch(() => null);
    return res.status(201).json({
      success: true,
      data: { id: String(result.row.id), key: result.key, url: url || null, createdAt: result.row.created_at },
    });
  } catch (err) {
    logger.error('Error uploading site photo', { error: err.message });
    sendError(res, 500, 'Failed to upload photo');
  }
};

exports.uploadTokenSitePhoto = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    const result = await doPhotoUpload(loaded.booking, loaded.party, req.file);
    if (result.error === 'file') return sendValidationError(res, { file: 'A photo file is required' });
    if (result.error === 'upload') return sendError(res, 500, 'Photo upload failed');
    const url = await getSignedDownloadUrl(result.key, 900).catch(() => null);
    return res.status(201).json({
      success: true,
      data: { id: String(result.row.id), key: result.key, url: url || null, createdAt: result.row.created_at },
    });
  } catch (err) {
    logger.error('Error uploading token site photo', { error: err.message });
    sendError(res, 500, 'Failed to upload photo');
  }
};

exports.listSitePhotos = async (req, res) => {
  try {
    const loaded = await loadAccountBooking(req, res, ['booker', 'recipient', 'site_contact']);
    if (!loaded) return;
    const { rows } = await pool.query(
      `SELECT * FROM booking_site_photos WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [loaded.booking.id]
    );
    const photos = [];
    for (const row of rows) {
      const url = await getSignedDownloadUrl(row.storage_key, 900).catch(() => null);
      photos.push({
        id: String(row.id),
        contributorType: row.contributor_type,
        key: row.storage_key,
        url: url || null,
        createdAt: row.created_at,
      });
    }
    return res.json({ success: true, data: photos });
  } catch (err) {
    logger.error('Error listing site photos', { error: err.message });
    sendError(res, 500, 'Failed to list photos');
  }
};

// ─── token list endpoints (Group 3 UI) ────────────────────────────────────
// The token page submits feedback and photos; without a list leg the
// contributor could never see what they sent. Both mirror the account
// lists with loadTokenBooking. Token feedback shows only the caller's own
// rows (token parties have no user id, so rows they authored anonymously
// are theirs: author_user_id IS NULL and author_type matches the party).
exports.listTokenSitePhotos = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    const { rows } = await pool.query(
      `SELECT * FROM booking_site_photos WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [loaded.booking.id]
    );
    const photos = [];
    for (const row of rows) {
      const url = await getSignedDownloadUrl(row.storage_key, 900).catch(() => null);
      photos.push({
        id: String(row.id),
        contributorType: row.contributor_type,
        key: row.storage_key,
        url: url || null,
        createdAt: row.created_at,
      });
    }
    return res.json({ success: true, data: photos });
  } catch (err) {
    logger.error('Error listing token site photos', { error: err.message });
    sendError(res, 500, 'Failed to list photos');
  }
};

exports.listTokenFeedback = async (req, res) => {
  try {
    const loaded = await loadTokenBooking(req, res, ['recipient', 'site_contact']);
    if (!loaded) return;
    const { rows } = await pool.query(
      `SELECT * FROM booking_recipient_feedback WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [loaded.booking.id]
    );
    const visible = rows.filter(
      (r) => r.author_user_id == null && r.author_type === loaded.party.role
    );
    return res.json({
      success: true,
      data: visible.map((r) => ({
        id: String(r.id),
        authorType: r.author_type,
        rating: r.rating,
        body: r.body,
        createdAt: r.created_at,
      })),
    });
  } catch (err) {
    logger.error('Error listing token visit feedback', { error: err.message });
    sendError(res, 500, 'Failed to list feedback');
  }
};
