const { insertToolTerms } = require('../security/toolTermsIpEncryption');
const { userContactRead: contactRead } = require('../security/userContactRead');
async function emailContactById(userId) {
  if (!contactRead.encrypted) return db.query('SELECT email, first_name, preferred_language FROM users WHERE id = $1', [userId]);
  try {
    const result = await db.query(`SELECT id, first_name, preferred_language, ${contactRead.project(['email'])} FROM users WHERE id = $1 AND is_active = TRUE AND deleted_at IS NULL`, [userId]);
    return { rows: result.rows.map(row => contactRead.hydrate(row, ['email'])) };
  } catch (_) {
    // Best-effort address read after successful state mutation; preserve
    // in-app notification/response and never send to guessed plaintext.
    return { rows: [] };
  }
}

const db = require('../db');
const { randomUUID } = require('crypto');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');
const bookingEmailService = require('../services/bookingEmailService');
const { parseDateOnlyUTC } = require('../utils/dateOnly');
// Group 11 item 571 (D-259): identity is the platform Didit state.
const { rentalIdentityStatus } = require('../utils/rentalIdentity');
// G11-B2/A5 (D-609): rental lifecycle in-app notices (notify_bookings
// toggle, per-event idempotency, failure-safe).
const { notifyRental, notifyRentalCounterparty } = require('../utils/toolRentalNotifications');
const {
  validateBookingDates, expireStalePendingBookings, notifyExpiredBookings,
  checkoutWindowOpen, cancelBlockReason, returnAllowed,
  maintenanceOverlapSql, overdueUnreturnedSql, unresolvedDamageHoldSql, validateRescheduleDate, validTimezone, deriveAppointment,
} = require('../utils/toolRentalRules');

// G11R-A1: pickup coordinates are revealed only to the owner and to a
// renter whose booking the owner approved (or that reached invoicing /
// payment). Pending, declined, cancelled and expired renters, and every
// public payload, see city/state at most. The listing has no street
// address field, so city/state plus coordinates are the handoff.
function withPickupLocation(row, viewerId) {
  const isOwner = String(row.owner_id) === String(viewerId);
  // G11S-A7: reveal only while the approved rental is still live.
  // Cancelled, expired, returned, and completed renters lose the exact
  // coordinates; approval alone no longer reveals forever.
  const confirmedRenter = String(row.customer_id) === String(viewerId)
    && row.owner_approval === 'approved'
    && ['pending', 'invoice_sent', 'payment_confirmed'].includes(row.status);
  const reveal = isOwner || confirmedRenter;
  return {
    ...row,
    pickup_location_city: row.pickup_location_city ?? null,
    pickup_location_state: row.pickup_location_state ?? null,
    pickup_location_lat: reveal ? (row.pickup_location_lat ?? null) : null,
    pickup_location_lng: reveal ? (row.pickup_location_lng ?? null) : null,
  };
}

const TOOL_RENTAL_AGREEMENT_VERSION = 'peer-rental-v1';

// G11-A12 (D-624): booking lists are paged (30/page, max 100). The
// response stays an array, so existing callers and tests keep working;
// a short page means there is no more to load.
function pageParams(req) {
  const limit = Math.min(Math.max(1, parseInt(req.query?.limit, 10) || 30), 100);
  const offset = Math.max(0, parseInt(req.query?.offset, 10) || 0);
  return { limit, offset };
}

// G11-A6 (D-610): tool-owner enforcement is 'off' only as an escape hatch;
// otherwise a booking requires the owner's tool_owner.list_equipment grant
// to be effective. Mirrors GET /tool-rentals/me (publication_blocked).
function toolOwnerGrantEnforced() {
  try {
    return require('../services/access/flags').toolOwnerEnforcement() !== 'off';
  } catch { return true; }
}

async function assertOwnerGrant(ownerId, dbClient) {
  const access = require('../services/access/accessService');
  const decision = await access.can(ownerId, 'tool_owner.list_equipment', undefined, dbClient);
  if (!decision.allowed) {
    throw new AppError('This listing is no longer available because the owner no longer has equipment-owner access', 409, 'owner_access_revoked');
  }
}

function buildAgreementSnapshot(tool, { startDate, endDate, rentalDays, totalPrice, fulfillment, pickupTime, returnTime, pickupArrangeInChat = false, pickupTimezone = null }) {
  return {
    version: TOOL_RENTAL_AGREEMENT_VERSION,
    oxsteedRole: 'OxSteed provides tools for neighbors to document and coordinate rentals. OxSteed is not the tool owner, renter, inspector, insurer, or guarantor.',
    renterAcknowledgement: [
      'The renter is responsible for inspecting the tool before use and deciding whether it is appropriate for their task.',
      'The renter assumes the risk of ordinary tool use and property damage or injury caused by their use of the tool.',
      'The renter may be responsible for damage beyond normal wear, loss, theft, late return, missing parts, or failure to return the tool clean and working.',
      'The renter understands OxSteed has limited control over neighbor-owned tools and can receive reports about bad actors.',
    ],
    tool: {
      id: tool.id,
      accessories: tool.accessories || [],
      conditionChecklist: tool.condition_checklist || [],
      name: tool.name,
      category: tool.category,
      brand: tool.brand,
      model: tool.model,
      condition: tool.condition,
      ownerRules: tool.owner_rules || null,
      ownerCustomTerms: tool.owner_custom_terms || null,
      ownerCustomTermsHash: tool.owner_custom_terms_hash || null,
      replacementValue: tool.replacement_value != null ? Number(tool.replacement_value) : null,
      requiresDeposit: !!tool.requires_deposit,
      depositAmount: tool.deposit_amount != null ? Number(tool.deposit_amount) : null,
      // Group 11 item 580: the cleaning instructions as written at
      // booking time, frozen so later owner edits do not rewrite history.
      cleaningInstructions: tool.cleaning_instructions || null,
      // G11R-A2/B4: the listing currency frozen with the agreement
      // (null on listings priced before currency was stamped).
      currency: tool.currency || null,
    },
    rental: {
      startDate,
      endDate,
      rentalDays,
      dailyRate: Number(tool.daily_rate),
      currency: tool.currency || null,
      totalPrice,
      fulfillment: fulfillment || 'pickup',
      // Group 11 item 574: the pickup time-of-day, frozen with the rest
      // of the agreement (null when the renter picked no time).
      pickupTime: pickupTime || null,
      // G11R-A9: the explicit arrange-in-chat choice and the listing
      // timezone the pickup time/window are read in, frozen together.
      pickupArrangeInChat: pickupArrangeInChat === true,
      pickupTimezone: pickupTimezone || null,
      // Group 11 item 576: the return time-of-day, frozen the same way.
      returnTime: returnTime || null,
    },
  };
}

const createBooking = async (req, res, next) => {
  const client = await db.connect();
  try {
    const { toolId, startDate, endDate, renterAgreementAccepted } = req.body;
    const userId = req.user.id;
    // Group 11 item 554: the renter chooses how they get the tool. Pickup
    // is always available; delivery only when the listing offers it.
    const fulfillment = req.body.fulfillment == null ? 'pickup' : req.body.fulfillment;
    // Group 11 item 574: pickup appointment time (HH:MM, 24-hour).
    // Optional; only meaningful for pickup fulfillment.
    const pickupTime = req.body.pickupTime == null || req.body.pickupTime === ''
      ? null
      : String(req.body.pickupTime).trim();
    // Group 11 item 576: return appointment time (HH:MM, 24-hour).
    // Optional; applies to every fulfillment type, since the tool always
    // comes back for a handoff.
    const returnTime = req.body.returnTime == null || req.body.returnTime === ''
      ? null
      : String(req.body.returnTime).trim();
    // G11R-A9: explicit "arrange pickup time in chat" instead of a time.
    const pickupArrangeInChat = req.body.pickupArrangeInChat === true;

    const fields = {};
    if (!toolId) fields.toolId = 'toolId is required';
    if (!startDate) fields.startDate = 'startDate is required';
    if (!endDate) fields.endDate = 'endDate is required';
    if (fulfillment !== 'pickup' && fulfillment !== 'delivery') {
      fields.fulfillment = 'fulfillment must be pickup or delivery';
    }
    if (pickupTime !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(pickupTime)) {
      fields.pickupTime = 'pickupTime must be a time like 09:30';
    }
    if (returnTime !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(returnTime)) {
      fields.returnTime = 'returnTime must be a time like 09:30';
    }
    if (pickupTime !== null && fulfillment === 'delivery') {
      fields.pickupTime = 'pickupTime only applies to pickup';
    }
    if (pickupArrangeInChat && fulfillment === 'delivery') {
      fields.pickupArrangeInChat = 'pickupArrangeInChat only applies to pickup';
    }
    if (pickupArrangeInChat && pickupTime !== null) {
      fields.pickupTime = 'Pick a pickup time or arrange it in chat, not both';
    }
    if (!renterAgreementAccepted) {
      fields.renterAgreementAccepted = 'You must accept the peer rental agreement before booking';
    }
    if (Object.keys(fields).length) throw new AppError('Validation failed', 400, 'validation_failed', fields);

    const start = parseDateOnlyUTC(startDate);
    const end = parseDateOnlyUTC(endDate);
    if (!start || !end) {
      throw new AppError('Invalid date', 400, 'validation_failed', { startDate: 'Invalid date', endDate: 'Invalid date' });
    }

    // G11R-A5: past start dates and over-long rentals are rejected
    // server-side (the calendar UI blocking past dates is not a gate).
    const dateError = validateBookingDates(startDate, endDate);
    if (dateError) {
      throw new AppError(dateError.message, 400, 'validation_failed', { [dateError.field]: dateError.message });
    }

    // G11-A14 (D-626): the renter's email must be verified to book, the
    // same gate the owner side already enforces in the join below. A
    // renter who signed up with a typo'd address would otherwise book,
    // never receive the invoice, and leave the owner wondering why the
    // renter "didn't pay". Fail closed: 409, not a warning the booking
    // flow can skip. (D-264's onboarding_completed scope-out is
    // untouched: this is the narrower email/active gate.)
    const renterResult = await client.query(
      `SELECT id, email_verified, is_active, deleted_at FROM users WHERE id = $1`,
      [userId],
    );
    const renter = renterResult.rows[0];
    if (!renter || renter.deleted_at || renter.is_active === false) {
      throw new AppError('Your account is not active', 409, 'state_conflict');
    }
    if (renter.email_verified !== true) {
      throw new AppError('Verify your email before booking', 409, 'renter_email_not_verified');
    }

    // Get tool and owner info
    const toolResult = await client.query(
      `SELECT tr.id, tr.user_id AS owner_id, tr.name, tr.category, tr.brand, tr.model, tr.condition,
              tr.daily_rate, tr.deposit_amount, tr.requires_deposit, tr.owner_rules,
              tr.owner_custom_terms, tr.owner_custom_terms_hash, tr.replacement_value,
              tr.is_available, tr.moderation_hold, tr.pickup_only, tr.delivery_available,
              tr.accessories, tr.condition_checklist, tr.equipment_version,
              tr.pickup_window_start, tr.pickup_window_end,
              tr.return_window_start, tr.return_window_end, tr.cleaning_instructions, tr.currency, tr.timezone,
              owner.timezone AS owner_timezone,
              EXISTS (SELECT 1 FROM owner_payment_methods opm
                       WHERE opm.owner_id = tr.user_id AND opm.is_active = TRUE) AS owner_payment_configured
         FROM tool_rentals tr
         JOIN users owner
           ON owner.id = tr.user_id
          AND owner.is_active = TRUE
          AND owner.deleted_at IS NULL
          AND owner.email_verified = TRUE
        WHERE tr.id = $1`,
      [toolId]
    );
    if (toolResult.rows.length === 0) {
      throw new AppError('Tool not found', 404, 'not_found');
    }
    const listedTool = toolResult.rows[0];
    const ownerId = listedTool.owner_id;
    if (ownerId === userId) {
      throw new AppError('You cannot book your own tool', 409, 'state_conflict');
    }
    if (!listedTool.is_available) {
      throw new AppError('Tool is not available', 409, 'state_conflict');
    }
    if (listedTool.moderation_hold) {
      throw new AppError('Tool is under admin review and cannot be booked', 409, 'state_conflict');
    }
    // G11R-A4 (orderable-only): without an active owner payment method
    // the first invoice dead-ends, so the booking cannot start. Browse
    // hides these listings; this is the direct-id fail-closed leg.
    if (listedTool.owner_payment_configured !== true) {
      throw new AppError('This listing cannot be booked yet because the owner has not set up a payment method', 409, 'owner_payment_not_configured');
    }
    // G11-A6 (D-610): the owner's equipment-owner grant must be effective
    // to take a new booking. Browse and the public detail hide a grant-less
    // listing; this is the fail-closed check for direct booking attempts
    // (stale page, direct id). Re-checked under the per-tool lock below.
    if (toolOwnerGrantEnforced()) await assertOwnerGrant(ownerId);
    // 554: pickup eligibility. Delivery is refused when the listing is
    // pickup-only or does not offer delivery; pickup is always allowed.
    // (The owner's email_verified flag is re-checked in the join above:
    // the same gate browse/public already apply, so a listing hidden from
    // browse cannot be booked by direct id.)
    if (fulfillment === 'delivery' && (listedTool.pickup_only === true || listedTool.delivery_available !== true)) {
      throw new AppError('Delivery is not available for this tool', 409, 'fulfillment_not_available');
    }
    // 574: when the owner set a pickup window, the renter's pickup time
    // must fall inside it. Times compare lexicographically as HH:MM:SS.
    if (pickupTime !== null && listedTool.pickup_window_start && listedTool.pickup_window_end) {
      const picked = `${pickupTime}:00`;
      const windowStart = String(listedTool.pickup_window_start);
      const windowEnd = String(listedTool.pickup_window_end);
      if (picked < windowStart || picked > windowEnd) {
        throw new AppError('Pickup time is outside the owner pickup window', 400, 'validation_failed', { pickupTime: 'Pick a time inside the owner pickup window' });
      }
    }
    // G11R-A9: when the owner set a pickup window, a pickup booking
    // must carry a time inside it or the explicit arrange-in-chat
    // choice; a silent no-time booking leaves the appointment unmade.
    if (fulfillment === 'pickup' && listedTool.pickup_window_start && listedTool.pickup_window_end
      && pickupTime === null && !pickupArrangeInChat) {
      throw new AppError('Pick a pickup time inside the owner window, or choose to arrange it in chat', 400, 'validation_failed', { pickupTime: 'Pick a pickup time or arrange it in chat' });
    }
    // 576: the same window rule for the return time, against the owner's
    // daily return window when one is set.
    if (returnTime !== null && listedTool.return_window_start && listedTool.return_window_end) {
      const picked = `${returnTime}:00`;
      const windowStart = String(listedTool.return_window_start);
      const windowEnd = String(listedTool.return_window_end);
      if (picked < windowStart || picked > windowEnd) {
        throw new AppError('Return time is outside the owner return window', 400, 'validation_failed', { returnTime: 'Pick a time inside the owner return window' });
      }
    }
    const dailyRate = parseFloat(listedTool.daily_rate);
    if (!Number.isFinite(dailyRate) || dailyRate <= 0) {
      throw new AppError('Tool cannot be booked online because pricing is not configured', 409, 'pricing_unavailable');
    }

    const rentalDays = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
    const totalPrice = Number((rentalDays * dailyRate).toFixed(2));
    const agreementSnapshot = buildAgreementSnapshot(listedTool, {
      startDate,
      endDate,
      rentalDays,
      totalPrice,
      fulfillment,
      pickupTime,
      returnTime,
      pickupArrangeInChat,
      pickupTimezone: validTimezone(listedTool.timezone) || validTimezone(listedTool.owner_timezone),
    });

    // Serialize bookings per tool before checking availability. The previous
    // check ran before BEGIN, allowing concurrent requests to both pass.
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`tool-rental:${listedTool.id}`]);
    const currentTool=await client.query('SELECT equipment_version,is_available,moderation_hold,pickup_only,delivery_available FROM tool_rentals WHERE id=$1 FOR SHARE',[toolId]);
    if(!currentTool.rows[0]||currentTool.rows[0].is_available===false||currentTool.rows[0].moderation_hold)throw new AppError('Tool unavailable',409,'state_conflict');
    // G11-A14 (D-626): re-check the owner's email/active gates under the
    // per-tool lock. The first read's join enforces them, but an owner
    // deactivated (or unverified) between the two reads must not still
    // get booked.
    const currentOwner = await client.query(
      'SELECT email_verified, is_active, deleted_at FROM users WHERE id = $1',
      [ownerId],
    );
    if (!currentOwner.rows[0] || currentOwner.rows[0].deleted_at
      || currentOwner.rows[0].is_active === false || currentOwner.rows[0].email_verified !== true) {
      throw new AppError('Tool is not available', 409, 'state_conflict');
    }
    // 554: re-check fulfillment under the per-tool lock; the flags may have
    // changed between the first read and the lock.
    if (fulfillment === 'delivery' && (currentTool.rows[0].pickup_only === true || currentTool.rows[0].delivery_available !== true)) throw new AppError('Delivery is not available for this tool',409,'fulfillment_not_available');
    if(Number(currentTool.rows[0].equipment_version)>1 && (req.body.equipmentVersion!==currentTool.rows[0].equipment_version || listedTool.equipment_version!==currentTool.rows[0].equipment_version))throw new AppError('Review the current equipment rules before booking',409,'equipment_changed');
    // G11-A6 (D-610): re-check the owner's grant under the per-tool lock;
    // it may have been revoked between the first read and the lock. (The
    // revoke also flips is_available, caught by the re-check above, but a
    // grant lost through expiry or another path leaves the flag on.)
    if (toolOwnerGrantEnforced()) await assertOwnerGrant(ownerId, client);

    // G11R-A5: expire stale pending requests for this tool first, so an
    // ignored request cannot block the calendar forever. Notices send
    // after COMMIT below.
    const expiredPending = await expireStalePendingBookings(client, { toolId });

    // Check for calendar conflicts (overlapping confirmed/pending bookings)
    const conflictResult = await client.query(
      `SELECT COUNT(*) as conflict_count FROM tool_rentals_bookings
       WHERE tool_id = $1
         AND status IN ('pending', 'invoice_sent', 'payment_confirmed')
         AND start_date <= $3
         AND end_date >= $2`,
      [toolId, startDate, endDate]
    );

    if (parseInt(conflictResult.rows[0].conflict_count) > 0) {
      throw new AppError('Tool is already booked for these dates', 409, 'conflict');
    }

    // G11-B4 (D-611): hard block while an earlier rental of this tool is
    // overdue and unreturned. The tool is physically out, so no new booking
    // can proceed on any dates until the return is recorded. A booking
    // ending today is not overdue yet.
    const overdueResult = await client.query(
      `SELECT id FROM tool_rentals_bookings
        WHERE tool_id = $1
          AND status = 'payment_confirmed'
          AND end_date < CURRENT_DATE
        LIMIT 1`,
      [toolId]
    );
    if (overdueResult.rows.length > 0) {
      throw new AppError('A previous rental of this tool is overdue and has not been returned yet', 409, 'previous_rental_overdue');
    }

    // G11R-B6: scheduled maintenance inside the range blocks the
    // booking (flippable block-vs-warn; block chosen, fail closed).
    const maintenanceResult = await client.query(
      `SELECT 1 WHERE ${maintenanceOverlapSql('$1', '$2::date', '$3::date')}`,
      [toolId, startDate, endDate],
    );
    if (maintenanceResult.rows.length > 0) {
      throw new AppError('This tool is scheduled for maintenance during those dates', 409, 'maintenance_conflict');
    }
    // G11R-B12: auto-hold while a damage claim is open or missing
    // accessories are unresolved, even if never toggled off.
    const holdResult = await client.query(
      `SELECT 1 WHERE ${unresolvedDamageHoldSql('$1')}`,
      [toolId],
    );
    if (holdResult.rows.length > 0) {
      throw new AppError('This tool is on hold until an open damage claim or missing-item record is resolved', 409, 'damage_hold');
    }

    const booking = await client.query(
      `INSERT INTO tool_rentals_bookings
         (tool_id, customer_id, owner_id, start_date, end_date, total_price,
          agreement_snapshot, renter_acknowledged_at, renter_agreement_version, pickup_time, return_time,
          currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), $8, $9, $10, $11)
       RETURNING *`,
      [toolId, userId, ownerId, startDate, endDate, totalPrice, agreementSnapshot, TOOL_RENTAL_AGREEMENT_VERSION, pickupTime, returnTime, listedTool.currency || null]
    );

    // 569 (D-570): the renter ticked the agreement checkbox to book
    // (renterAgreementAccepted is required above), so the booking-time
    // acceptance is recorded as a `customer` row in
    // tool_rental_terms_acceptance, in the same transaction as the
    // booking. The receipt and the terms-status read only that table,
    // so without this row they always reported the renter as "not
    // accepted" even though the renter had agreed to book. The owner
    // row still comes only from the explicit accept-terms step (the
    // invoice gate), never from booking. terms_version here is the
    // agreement-snapshot version the renter actually accepted, not
    // the accept-terms endpoint's TERMS_VERSION.
    await insertToolTerms(client, 'booking', [booking.rows[0].id, userId, TOOL_RENTAL_AGREEMENT_VERSION]);

    // Log analytics
    await client.query(
      `INSERT INTO tool_rentals_analytics (user_id, tool_id, event_type, metadata)
       VALUES ($1, $2, 'book', $3)`,
      [userId, toolId, JSON.stringify({ startDate, endDate, totalPrice })]
    );

    await require('../growth/emit').emitDomainEvent(client, 'tool_rental.booked', require('../growth/emit').commerceEventProps({ id: booking.rows[0].id }), { userId, req });

    await client.query('COMMIT');
    await notifyExpiredBookings(expiredPending);
    // G11R-A9: the owner is told in-app about the request, including
    // the pickup appointment choice, not only by email.
    await notifyRental({
      userId: ownerId,
      type: 'tool_rental_booking_requested',
      bookingId: booking.rows[0].id,
      eventKey: `requested:${booking.rows[0].id}`,
      data: {
        pickup_time: pickupTime || '',
        pickup_arrange_in_chat: pickupArrangeInChat ? 'true' : 'false',
        pickup_timezone: agreementSnapshot.rental.pickupTimezone || '',
      },
    });

    // Fetch customer and owner data for email
    const customerData = await emailContactById(userId);
    const ownerData = await emailContactById(ownerId);
    const toolData = await db.query('SELECT name FROM tool_rentals WHERE id = $1', [toolId]);

    const customer = customerData.rows[0];
    const owner = ownerData.rows[0];
    const tool = toolData.rows[0];

    // Send confirmation emails asynchronously (non-blocking)
    if (customer && owner && tool) {
      bookingEmailService.sendBookingConfirmation(booking.rows[0], tool, customer, owner);
    }

    res.status(201).json(booking.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
};

const getMyBookings = async (req, res, next) => {
  try {
    const userId = req.user.id;
    // G11R-A5: lazy expiry on the party list read.
    await notifyExpiredBookings(await expireStalePendingBookings(db).catch(() => []));
    const { limit, offset } = pageParams(req);
    const result = await db.query(
      `SELECT b.*, tr.name, tr.daily_rate,
              tr.location_city AS pickup_location_city, tr.location_state AS pickup_location_state,
              tr.location_lat AS pickup_location_lat, tr.location_lng AS pickup_location_lng,
              inv.id AS invoice_id, inv.invoice_number, inv.status AS invoice_status,
              inv.total_amount AS invoice_total_amount, inv.currency AS invoice_currency,
              inv.payment_proof_reference, inv.payment_proof_amount, inv.payment_proof_submitted_at,
              -- G11-B8 (D-628): the latest resolved damage claim's agreed
              -- amount, so the deposit section can show what was agreed
              -- against what the owner withholds. NULL when no claim
              -- resolved with an agreed amount.
              (SELECT c.agreed_amount FROM tool_rental_damage_claims c
                WHERE c.booking_id = b.id AND c.status = 'resolved' AND c.agreed_amount IS NOT NULL
                ORDER BY c.resolved_at DESC NULLS LAST, c.created_at DESC LIMIT 1) AS agreed_damage_amount,
              cu.didit_status AS renter_didit_status,
              cu.didit_verified_at AS renter_didit_verified_at,
              cu.identity_verified AS renter_identity_verified,
              cu.id_verified AS renter_id_verified,
              cu.identity_verified_at AS renter_identity_verified_at,
              ou.didit_status AS owner_didit_status,
              ou.didit_verified_at AS owner_didit_verified_at,
              ou.identity_verified AS owner_identity_verified,
              ou.id_verified AS owner_id_verified,
              ou.identity_verified_at AS owner_identity_verified_at
       FROM tool_rentals_bookings b
       JOIN tool_rentals tr ON b.tool_id = tr.id
       LEFT JOIN tool_rental_invoices inv ON inv.booking_id = b.id
       JOIN users cu ON b.customer_id = cu.id
       JOIN users ou ON b.owner_id = ou.id
       WHERE b.customer_id = $1
       ORDER BY b.created_at DESC
       LIMIT $2 OFFSET $3`,
      [userId, limit, offset]
    );
    // Group 11 item 571: identity status for both parties on every
    // booking (Didit state; 'skipped' is not verified).
    res.json(result.rows.map((row) => ({
      ...withPickupLocation(row, userId),
      // G11S-A6: appointment with frozen timezone + owner confirmation.
      appointment: deriveAppointment(row),
      renter_identity: rentalIdentityStatus({
        didit_status: row.renter_didit_status,
        didit_verified_at: row.renter_didit_verified_at,
        identity_verified: row.renter_identity_verified,
        id_verified: row.renter_id_verified,
        identity_verified_at: row.renter_identity_verified_at,
      }),
      owner_identity: rentalIdentityStatus({
        didit_status: row.owner_didit_status,
        didit_verified_at: row.owner_didit_verified_at,
        identity_verified: row.owner_identity_verified,
        id_verified: row.owner_id_verified,
        identity_verified_at: row.owner_identity_verified_at,
      }),
    })));
  } catch (err) {
    next(err);
  }
};

const getBookingsByOwner = async (req, res, next) => {
  try {
    const ownerId = req.user.id;
    await notifyExpiredBookings(await expireStalePendingBookings(db).catch(() => []));
    const { limit, offset } = pageParams(req);
    const result = await db.query(
      `SELECT b.*, tr.name, u.first_name, u.last_name,
              tr.location_city AS pickup_location_city, tr.location_state AS pickup_location_state,
              tr.location_lat AS pickup_location_lat, tr.location_lng AS pickup_location_lng,
              inv.id AS invoice_id, inv.invoice_number, inv.status AS invoice_status,
              inv.total_amount AS invoice_total_amount, inv.currency AS invoice_currency,
              inv.payment_proof_reference, inv.payment_proof_amount, inv.payment_proof_submitted_at,
              -- G11-B8 (D-628): latest resolved damage claim's agreed
              -- amount, mirrored from getMyBookings.
              (SELECT c.agreed_amount FROM tool_rental_damage_claims c
                WHERE c.booking_id = b.id AND c.status = 'resolved' AND c.agreed_amount IS NOT NULL
                ORDER BY c.resolved_at DESC NULLS LAST, c.created_at DESC LIMIT 1) AS agreed_damage_amount,
              cu.didit_status AS renter_didit_status,
              cu.didit_verified_at AS renter_didit_verified_at,
              cu.identity_verified AS renter_identity_verified,
              cu.id_verified AS renter_id_verified,
              cu.identity_verified_at AS renter_identity_verified_at,
              ou.didit_status AS owner_didit_status,
              ou.didit_verified_at AS owner_didit_verified_at,
              ou.identity_verified AS owner_identity_verified,
              ou.id_verified AS owner_id_verified,
              ou.identity_verified_at AS owner_identity_verified_at
       FROM tool_rentals_bookings b
       JOIN tool_rentals tr ON b.tool_id = tr.id
       JOIN users u ON b.customer_id = u.id
       LEFT JOIN tool_rental_invoices inv ON inv.booking_id = b.id
       JOIN users cu ON b.customer_id = cu.id
       JOIN users ou ON b.owner_id = ou.id
       WHERE b.owner_id = $1
       ORDER BY b.created_at DESC
       LIMIT $2 OFFSET $3`,
      [ownerId, limit, offset]
    );
    res.json(result.rows.map((row) => ({
      ...withPickupLocation(row, ownerId),
      appointment: deriveAppointment(row),
      renter_identity: rentalIdentityStatus({
        didit_status: row.renter_didit_status,
        didit_verified_at: row.renter_didit_verified_at,
        identity_verified: row.renter_identity_verified,
        id_verified: row.renter_id_verified,
        identity_verified_at: row.renter_identity_verified_at,
      }),
      owner_identity: rentalIdentityStatus({
        didit_status: row.owner_didit_status,
        didit_verified_at: row.owner_didit_verified_at,
        identity_verified: row.owner_identity_verified,
        id_verified: row.owner_id_verified,
        identity_verified_at: row.owner_identity_verified_at,
      }),
    })));
  } catch (err) {
    next(err);
  }
};

const updateBookingStatus = async (req, res, next) => {
  try {
    const { bookingId } = req.params;
    const { status } = req.body;
    const userId = req.user.id;

    if (!status) {
      throw new AppError('status is required', 400, 'validation_failed', { status: 'status is required' });
    }

    // Verify owner and get booking details
    const bookingQuery = await db.query(
      'SELECT * FROM tool_rentals_bookings WHERE id = $1',
      [bookingId]
    );
    if (!bookingQuery.rows[0]) {
      throw new AppError('Booking not found', 404, 'not_found');
    }

    const booking = bookingQuery.rows[0];
    const isOwner = booking.owner_id === userId;
    const isCustomer = booking.customer_id === userId;
    if (!isOwner && !isCustomer) {
      throw new AppError('Unauthorized', 403, 'forbidden');
    }

    const validStatuses = ['cancelled', 'completed', 'returned'];
    if (!validStatuses.includes(status)) {
      throw new AppError('Invalid status transition', 400, 'validation_failed', { status: 'Must be cancelled, returned or completed' });
    }
    // P3-12-F07: cancellation stays possible after payment is confirmed
    // while the rental has not begun. Payments are collected
    // off-platform, so a post-payment cancellation marks the booking
    // cancelled and the parties settle any refund directly.
    // G11R-B3: once checkout is acknowledged, or a payment-confirmed
    // rental period has begun, cancel is forbidden: the tool may be
    // out, and cancelling would free the calendar, make the deposit
    // resolvable and kill the overdue block. Route to return or
    // escalation instead. No money moves here; the deposit is untouched.
    if (status === 'cancelled' && !['pending', 'invoice_sent', 'payment_confirmed'].includes(booking.status)) {
      throw new AppError('Booking can no longer be cancelled', 409, 'state_conflict');
    }
    if (status === 'cancelled') {
      const block = cancelBlockReason(booking);
      if (block) {
        throw new AppError('This rental has started, so it cannot be cancelled. Mark the tool returned or open an escalation instead.', 409, 'cancel_after_pickup');
      }
    }
    // P3-12-F13: return/handover step. The renter confirms the tool was
    // handed back (optionally noting its condition) or the owner confirms
    // receipt; completion requires the handover first.
    if (status === 'returned') {
      if (booking.status !== 'payment_confirmed') {
        throw new AppError('The tool can only be returned once payment is confirmed', 409, 'state_conflict');
      }
      // G11R-B3: a return cannot be recorded before the rental starts.
      if (!returnAllowed(booking)) {
        throw new AppError('The tool cannot be marked returned before the rental start date', 409, 'return_before_start');
      }
    }
    if (status === 'completed' && (!isOwner || booking.status !== 'returned')) {
      throw new AppError('The booking must be marked returned (tool handed back) before it can be completed', 409, 'state_conflict');
    }

    const returnNote = typeof req.body?.returnNote === 'string' ? req.body.returnNote.trim().slice(0, 2000) : null;
    // Wave 3 (599, D-574): the new status is passed twice ($1 and $4).
    // Postgres cannot deduce a parameter's type when the same $n is used
    // both to set a varchar column and inside a CASE comparison against a
    // literal ("inconsistent types deduced for parameter $1"), so the
    // pre-existing single-parameter form 500d every returned/completed
    // update through this endpoint. $1 is used once (the assignment) and
    // $4 only inside the CASE comparisons, so each deduces cleanly.
    // G11-B12 (D-632): the write is atomic. The UPDATE carries the
    // expected prior status, so two concurrent transitions (or a stale
    // client re-trying after the booking moved on) cannot both apply.
    // A zero-row update means the booking changed under us: 409, not a
    // silent no-op. $5 is the pre-read status; $1/$4 stay the new
    // status (D-574 type-deduction split).
    const result = await db.query(
      `UPDATE tool_rentals_bookings
          SET status = $1,
              returned_at = CASE WHEN $4 = 'returned' THEN NOW() ELSE returned_at END,
              completed_at = CASE WHEN $4 = 'completed' THEN NOW() ELSE completed_at END,
              return_condition_note = CASE WHEN $4 = 'returned' THEN $3 ELSE return_condition_note END,
              return_reschedule_status = CASE WHEN $4 IN ('returned','cancelled') AND return_reschedule_status = 'proposed' THEN 'none' ELSE return_reschedule_status END
        WHERE id = $2 AND status = $5
          AND ($4 <> 'cancelled' OR (checkout_acknowledged_at IS NULL
               AND (status <> 'payment_confirmed' OR start_date > (NOW() AT TIME ZONE 'UTC')::date)))
        RETURNING *`,
      [status, bookingId, returnNote, status, booking.status]
    );

    if (result.rows.length === 0) {
      throw new AppError('This booking changed; refresh and try again', 409, 'state_conflict');
    }
    const updatedBooking = result.rows[0];

    // G11-A5/B2 (D-609): the dead payment_confirmed email branch is
    // gone (validStatuses excludes it; the approval mail now sends from
    // approveBooking). Cancel tells the renter by email, and the owner
    // by email + in-app when the renter cancelled; a return tells the
    // counterparty in-app.
    if (status === 'cancelled' && booking.status !== 'cancelled') {
      const customerData = await emailContactById(booking.customer_id);
      const toolData = await db.query('SELECT name FROM tool_rentals WHERE id = $1', [booking.tool_id]);
      if (customerData.rows[0] && toolData.rows[0]) {
        bookingEmailService.sendBookingDeclined(updatedBooking, toolData.rows[0], customerData.rows[0]);
      }
      if (String(userId) === String(booking.customer_id)) {
        const ownerData = await emailContactById(booking.owner_id);
        if (ownerData.rows[0] && toolData.rows[0]) {
          bookingEmailService.sendBookingCancelledToOwner(updatedBooking, toolData.rows[0], ownerData.rows[0]);
        }
      }
      await notifyRentalCounterparty({
        booking, actorId: userId, type: 'tool_rental_booking_cancelled', eventKey: `cancelled:${bookingId}`,
      });
    } else if (status === 'returned') {
      await notifyRentalCounterparty({
        booking, actorId: userId, type: 'tool_rental_return_marked', eventKey: `returned:${bookingId}`,
      });
    } else if (status === 'completed') {
      // G11R-B2: completion was silent; the renter learns the rental
      // is closed without polling the booking card.
      await notifyRentalCounterparty({
        booking, actorId: userId, type: 'tool_rental_booking_completed', eventKey: `completed:${bookingId}`,
      });
    }

    res.json(updatedBooking);
  } catch (err) {
    next(err);
  }
};

// Group 11 item 568 (D-258): explicit owner approval, distinct from
// invoicing. The owner accepts the pending request first; only then can
// the first invoice be sent (enforced in invoiceController). Decline
// closes the request with a reason and notifies the renter. Both actions
// are owner-only and server-enforced.
async function loadBookingForOwnerApproval(bookingId, userId) {
  // G11R-A5: a stale pending request expires before the owner decides,
  // so approval cannot resurrect a request past its TTL or start date.
  await notifyExpiredBookings(await expireStalePendingBookings(db, { bookingId }).catch(() => []));
  const bookingQuery = await db.query(
    'SELECT * FROM tool_rentals_bookings WHERE id = $1',
    [bookingId]
  );
  const booking = bookingQuery.rows[0];
  if (!booking) throw new AppError('Booking not found', 404, 'not_found');
  if (booking.owner_id !== userId) {
    // A party on the wrong side gets 403; anyone else gets 404 so the
    // booking's existence is not leaked.
    if (booking.customer_id === userId) throw new AppError('Only the tool owner can decide on this request', 403, 'forbidden');
    throw new AppError('Booking not found', 404, 'not_found');
  }
  return booking;
}

const approveBooking = async (req, res, next) => {
  try {
    const { bookingId } = req.params;
    const booking = await loadBookingForOwnerApproval(bookingId, req.user.id);
    if (booking.status !== 'pending' || booking.owner_approval !== 'pending') {
      throw new AppError('This request can no longer be approved', 409, 'state_conflict');
    }
    const { rows } = await db.query(
      `UPDATE tool_rentals_bookings
          SET owner_approval = 'approved', owner_approval_at = NOW()
        WHERE id = $1 AND owner_approval = 'pending' AND status = 'pending'
        RETURNING *`,
      [bookingId]
    );
    if (!rows[0]) throw new AppError('This request can no longer be approved', 409, 'state_conflict');
    const updated = rows[0];
    // G11-A5 (D-609): approval notifies the renter (email + in-app).
    // The email helper is fire-and-forget per the codebase pattern;
    // the in-app notice is awaited but failure-safe.
    const customerData = await emailContactById(booking.customer_id);
    const toolData = await db.query('SELECT name FROM tool_rentals WHERE id = $1', [booking.tool_id]);
    if (customerData.rows[0] && toolData.rows[0]) {
      bookingEmailService.sendBookingApproved(updated, toolData.rows[0], customerData.rows[0]);
    }
    await notifyRental({
      userId: booking.customer_id,
      type: 'tool_rental_booking_approved',
      bookingId,
      eventKey: `approved:${bookingId}`,
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
};

const declineBooking = async (req, res, next) => {
  try {
    const { bookingId } = req.params;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason) {
      throw new AppError('A decline reason is required', 400, 'validation_failed', { reason: 'Tell the renter why the request was declined' });
    }
    if (reason.length > 2000) {
      throw new AppError('Decline reason is too long', 400, 'validation_failed', { reason: 'Keep the reason under 2000 characters' });
    }
    const booking = await loadBookingForOwnerApproval(bookingId, req.user.id);
    if (booking.status !== 'pending' || booking.owner_approval !== 'pending') {
      throw new AppError('This request can no longer be declined', 409, 'state_conflict');
    }
    const { rows } = await db.query(
      `UPDATE tool_rentals_bookings
          SET owner_approval = 'declined', owner_approval_at = NOW(),
              owner_decline_reason = $2, status = 'cancelled'
        WHERE id = $1 AND owner_approval = 'pending' AND status = 'pending'
        RETURNING *`,
      [bookingId, reason]
    );
    if (!rows[0]) throw new AppError('This request can no longer be declined', 409, 'state_conflict');
    const updated = rows[0];
    // Notify the renter, same as a cancellation (record-only; D-257).
    const customerData = await emailContactById(booking.customer_id);
    const toolData = await db.query('SELECT name FROM tool_rentals WHERE id = $1', [booking.tool_id]);
    if (customerData.rows[0] && toolData.rows[0]) {
      bookingEmailService.sendBookingDeclined(updated, toolData.rows[0], customerData.rows[0]);
    }
    // G11-A5 (D-609): the decline is also an in-app notice, matching
    // the approval notice above.
    await notifyRental({
      userId: booking.customer_id,
      type: 'tool_rental_booking_declined',
      bookingId,
      eventKey: `declined:${bookingId}`,
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
};

// Group 11 item 570 (D-260): in-app confirmation receipt. What was
// booked, the frozen terms, the approval state and the invoice (if one
// was sent). Party-only: anyone else gets 404. No new email work: the
// confirmation email already sends asynchronously at booking time.
const getBookingReceipt = async (req, res, next) => {
  try {
    const { bookingId } = req.params;
    const userId = req.user.id;
    const bookingResult = await db.query(
      `SELECT b.*, tr.name AS tool_name, tr.category AS tool_category,
              tr.brand AS tool_brand, tr.model AS tool_model,
              tr.condition AS tool_condition, tr.daily_rate AS tool_daily_rate, tr.currency AS tool_currency,
              tr.replacement_value AS tool_replacement_value,
              tr.location_city AS pickup_location_city, tr.location_state AS pickup_location_state,
              tr.location_lat AS pickup_location_lat, tr.location_lng AS pickup_location_lng,
              cu.didit_status AS renter_didit_status,
              cu.didit_verified_at AS renter_didit_verified_at,
              cu.identity_verified AS renter_identity_verified,
              cu.id_verified AS renter_id_verified,
              cu.identity_verified_at AS renter_identity_verified_at,
              ou.didit_status AS owner_didit_status,
              ou.didit_verified_at AS owner_didit_verified_at,
              ou.identity_verified AS owner_identity_verified,
              ou.id_verified AS owner_id_verified,
              ou.identity_verified_at AS owner_identity_verified_at
         FROM tool_rentals_bookings b
         JOIN tool_rentals tr ON b.tool_id = tr.id
         JOIN users cu ON b.customer_id = cu.id
         JOIN users ou ON b.owner_id = ou.id
        WHERE b.id = $1 AND (b.customer_id = $2 OR b.owner_id = $2)`,
      [bookingId, userId]
    );
    if (!bookingResult.rows[0]) {
      throw new AppError('Booking not found', 404, 'not_found');
    }
    const booking = bookingResult.rows[0];
    const termsResult = await db.query(
      `SELECT user_role, accepted_at FROM tool_rental_terms_acceptance WHERE booking_id = $1`,
      [bookingId]
    );
    const terms = { customerAccepted: false, ownerAccepted: false, bothAccepted: false };
    termsResult.rows.forEach((row) => {
      if (row.user_role === 'customer') terms.customerAccepted = !!row.accepted_at;
      if (row.user_role === 'owner') terms.ownerAccepted = !!row.accepted_at;
    });
    terms.bothAccepted = terms.customerAccepted && terms.ownerAccepted;
    const invoiceResult = await db.query(
      `SELECT id, invoice_number, status, total_amount, rental_amount, deposit_amount, currency, created_at,
              payment_proof_reference, payment_proof_amount, payment_proof_submitted_at
         FROM tool_rental_invoices WHERE booking_id = $1`,
      [bookingId]
    );
    // G11R-A10: the receipt reads the frozen agreement snapshot, so a
    // post-booking price edit cannot rewrite the rate or replacement
    // value the renter agreed to. Legacy bookings without a snapshot
    // value fall back to the current listing row.
    const snapshot = booking.agreement_snapshot || {};
    const snapshotRate = snapshot.rental?.dailyRate;
    const snapshotReplacement = snapshot.tool?.replacementValue;
    const snapshotCurrency = snapshot.rental?.currency ?? snapshot.tool?.currency;
    res.json({
      booking: { ...withPickupLocation(booking, userId), appointment: deriveAppointment(booking) },
      tool: {
        id: booking.tool_id,
        name: booking.tool_name,
        category: booking.tool_category,
        brand: booking.tool_brand,
        model: booking.tool_model,
        condition: booking.tool_condition,
        daily_rate: snapshotRate != null ? snapshotRate : booking.tool_daily_rate,
        currency: snapshotCurrency ?? booking.tool_currency ?? null,
        replacement_value: snapshotReplacement !== undefined ? snapshotReplacement : booking.tool_replacement_value,
      },
      terms,
      invoice: invoiceResult.rows[0] || null,
      // Group 11 item 571: identity status for both parties.
      renter_identity: rentalIdentityStatus({
        didit_status: booking.renter_didit_status,
        didit_verified_at: booking.renter_didit_verified_at,
        identity_verified: booking.renter_identity_verified,
        id_verified: booking.renter_id_verified,
        identity_verified_at: booking.renter_identity_verified_at,
      }),
      owner_identity: rentalIdentityStatus({
        didit_status: booking.owner_didit_status,
        didit_verified_at: booking.owner_didit_verified_at,
        identity_verified: booking.owner_identity_verified,
        id_verified: booking.owner_id_verified,
        identity_verified_at: booking.owner_identity_verified_at,
      }),
    });
  } catch (err) {
    next(err);
  }
};

// Group 11 item 575 (D-260): distinct checkout acknowledgment at
// pickup. The renter confirms receipt of the item as described, with
// the pickup-phase condition report attached as evidence. Server
// enforced: renter only, booking must be payment_confirmed, a pickup
// report must exist, and the renter must have verified identity (571).
// Idempotent: acknowledging twice returns the recorded acknowledgment.
const acknowledgeCheckout = async (req, res, next) => {
  try {
    const { bookingId } = req.params;
    const userId = req.user.id;
    const bookingQuery = await db.query(
      'SELECT * FROM tool_rentals_bookings WHERE id = $1',
      [bookingId]
    );
    const booking = bookingQuery.rows[0];
    if (!booking) throw new AppError('Booking not found', 404, 'not_found');
    if (booking.customer_id !== userId) {
      if (booking.owner_id === userId) throw new AppError('Only the renter confirms pickup', 403, 'forbidden');
      throw new AppError('Booking not found', 404, 'not_found');
    }
    if (booking.checkout_acknowledged_at) {
      return res.json(booking);
    }
    if (booking.status !== 'payment_confirmed') {
      throw new AppError('Pickup can only be confirmed once payment is confirmed', 409, 'state_conflict');
    }
    // G11R-A6: checkout acknowledgment is windowed to the rental dates
    // (one day of grace on each side), not weeks early or late.
    if (!checkoutWindowOpen(booking)) {
      throw new AppError('Pickup can only be confirmed around the rental start date', 409, 'checkout_window_closed');
    }
    const identityQuery = await db.query(
      `SELECT didit_status, didit_verified_at, identity_verified, id_verified, identity_verified_at
         FROM users WHERE id = $1`,
      [userId]
    );
    const identity = rentalIdentityStatus(identityQuery.rows[0]);
    if (!identity.verified) {
      throw new AppError('Complete identity verification before confirming pickup', 403, 'identity_not_verified');
    }
    // G11R-A6: the evidence must be the renter's own pickup report. An
    // owner-only report no longer satisfies the renter's acknowledgment.
    const reportQuery = await db.query(
      `SELECT id FROM equipment_reports
        WHERE booking_id = $1 AND phase = 'pickup' AND actor_id = $2
        ORDER BY created_at DESC, id DESC LIMIT 1`,
      [bookingId, userId]
    );
    if (!reportQuery.rows[0]) {
      throw new AppError('File your own pickup condition report before confirming pickup', 409, 'pickup_report_required');
    }
    // G11S-A3: condition evidence at handoff is both-sides. The owner's
    // pickup report must exist too, so the record is never entirely
    // renter-authored (catalog EQUIP-3 success text).
    const ownerReportQuery = await db.query(
      `SELECT id FROM equipment_reports
        WHERE booking_id = $1 AND phase = 'pickup' AND actor_id = $2
        ORDER BY created_at DESC, id DESC LIMIT 1`,
      [bookingId, booking.owner_id]
    );
    if (!ownerReportQuery.rows[0]) {
      throw new AppError('The owner must file their pickup condition report before pickup can be confirmed', 409, 'owner_pickup_report_required');
    }
    const { rows } = await db.query(
      `UPDATE tool_rentals_bookings
          SET checkout_acknowledged_at = NOW(),
              checkout_acknowledged_by = $2,
              checkout_report_id = $3
        WHERE id = $1 AND checkout_acknowledged_at IS NULL AND status='payment_confirmed'
          AND (NOW() AT TIME ZONE 'UTC')::date BETWEEN start_date-1 AND end_date+1
        RETURNING *`,
      [bookingId, userId, reportQuery.rows[0].id]
    );
    if(!rows[0]){
      const {rows:[current]}=await db.query('SELECT * FROM tool_rentals_bookings WHERE id=$1',[bookingId]);
      if(current?.checkout_acknowledged_at&&current.status==='payment_confirmed')return res.json(current);
      throw new AppError('Booking changed before pickup could be confirmed',409,'state_conflict');
    }
    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
};

// Group 11 item 576 (D-276): return reschedule. The renter proposes a
// new return date/time; the owner approves or declines. Changing the
// return date never changes charges (D-257, no-charge only): approval
// moves end_date (and return_time) and leaves total_price alone.
// Approval re-checks the calendar so the new return date cannot
// double-book the tool; the proposal is decided owner-only.
function timeWithinWindow(time, windowStart, windowEnd) {
  if (!windowStart || !windowEnd) return true;
  const picked = `${time}:00`;
  return picked >= String(windowStart) && picked <= String(windowEnd);
}

async function loadBookingForReturnReschedule(bookingId, userId, { ownerOnly = false } = {}) {
  const bookingQuery = await db.query(
    'SELECT * FROM tool_rentals_bookings WHERE id = $1',
    [bookingId]
  );
  const booking = bookingQuery.rows[0];
  if (!booking) throw new AppError('Booking not found', 404, 'not_found');
  const isOwner = booking.owner_id === userId;
  const isCustomer = booking.customer_id === userId;
  if (ownerOnly) {
    if (!isOwner) {
      if (isCustomer) throw new AppError('Only the tool owner can decide a return reschedule', 403, 'forbidden');
      throw new AppError('Booking not found', 404, 'not_found');
    }
  } else if (!isCustomer) {
    if (isOwner) throw new AppError('Only the renter can propose a return reschedule', 403, 'forbidden');
    throw new AppError('Booking not found', 404, 'not_found');
  }
  return booking;
}

const proposeReturnReschedule = async (req, res, next) => {
  try {
    const { bookingId } = req.params;
    const booking = await loadBookingForReturnReschedule(bookingId, req.user.id);
    if (booking.status !== 'payment_confirmed') {
      throw new AppError('The return can only be rescheduled once payment is confirmed', 409, 'state_conflict');
    }
    if (booking.return_reschedule_status === 'proposed') {
      throw new AppError('A return reschedule is already waiting for the owner', 409, 'return_reschedule_pending');
    }
    const proposedEndDate = typeof req.body?.proposedEndDate === 'string' ? req.body.proposedEndDate.trim() : '';
    const proposedTime = req.body?.proposedTime == null || req.body.proposedTime === ''
      ? null
      : String(req.body.proposedTime).trim();
    const fields = {};
    const end = parseDateOnlyUTC(proposedEndDate);
    if (!end) fields.proposedEndDate = 'Proposed return date is required and must be a valid date';
    else {
      // G11-B7 (D-608) + G11R-B7: not in the past, after pickup, and
      // at most 90 days past the current return date (horizon cap).
      const dateError = validateRescheduleDate({
        proposedEndDate,
        startDate: booking.start_date,
        currentEndDate: booking.end_date,
      });
      if (dateError) fields.proposedEndDate = dateError;
    }
    if (proposedTime !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(proposedTime)) {
      fields.proposedTime = 'proposedTime must be a time like 09:30';
    }
    if (Object.keys(fields).length) throw new AppError('Validation failed', 400, 'validation_failed', fields);
    const toolQuery = await db.query(
      'SELECT return_window_start, return_window_end FROM tool_rentals WHERE id = $1',
      [booking.tool_id]
    );
    const tool = toolQuery.rows[0];
    // G11R-B6: extending the return into scheduled maintenance is
    // refused at propose time (and again at approve).
    const currentEndRaw = booking.end_date instanceof Date
      ? booking.end_date.toISOString().slice(0, 10) : String(booking.end_date).slice(0, 10);
    if (proposedEndDate > currentEndRaw) {
      const maintenance = await db.query(
        `SELECT 1 WHERE ${maintenanceOverlapSql('$1', '$2::date + 1', '$3::date')}`,
        [booking.tool_id, currentEndRaw, proposedEndDate],
      );
      if (maintenance.rows.length) {
        throw new AppError('The new return date overlaps scheduled maintenance for this tool', 409, 'maintenance_conflict');
      }
    }
    if (proposedTime !== null && tool && !timeWithinWindow(proposedTime, tool.return_window_start, tool.return_window_end)) {
      throw new AppError('Return time is outside the owner return window', 400, 'validation_failed', { proposedTime: 'Pick a time inside the owner return window' });
    }
    const { rows } = await db.query(
      `UPDATE tool_rentals_bookings
          SET return_reschedule_status = 'proposed',
              return_reschedule_proposed_end_date = $2,
              return_reschedule_proposed_time = $3,
              return_reschedule_proposed_by = $4,
              return_reschedule_proposed_at = NOW(),
              return_reschedule_proposal_id = $5,
              return_reschedule_decided_at = NULL,
              return_reschedule_reason = NULL
        WHERE id = $1 AND customer_id = $4 AND status = 'payment_confirmed'
          AND return_reschedule_status IS DISTINCT FROM 'proposed'
        RETURNING *`,
      [bookingId, proposedEndDate, proposedTime, req.user.id, randomUUID()]
    );
    if (!rows[0]) throw new AppError('The booking or proposal changed; refresh and try again', 409, 'state_conflict');
    // G11-B2 (D-609): the owner decides, so the owner is told.
    await notifyRental({
      userId: booking.owner_id,
      type: 'tool_rental_reschedule_proposed',
      bookingId,
      eventKey: `proposed:${rows[0].return_reschedule_proposal_id}`,
    });
    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
};

const approveReturnReschedule = async (req, res, next) => {
  const client=await db.connect();
  try {
    const { bookingId }=req.params;
    const pre=await loadBookingForReturnReschedule(bookingId,req.user.id,{ownerOnly:true});
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`tool-rental:${pre.tool_id}`]);
    const {rows:[booking]}=await client.query('SELECT * FROM tool_rentals_bookings WHERE id=$1 AND owner_id=$2 FOR UPDATE',[bookingId,req.user.id]);
    if(!booking||String(booking.tool_id)!==String(pre.tool_id))throw new AppError('Booking changed',409,'state_conflict');
    // G11-B7 (D-608): a reschedule can only be decided while the
    // booking is live at payment_confirmed. Without this, an owner
    // could approve a reschedule on a cancelled or completed booking
    // and move its end date after the fact.
    if (booking.status !== 'payment_confirmed') {
      throw new AppError('The return can only be rescheduled once payment is confirmed', 409, 'state_conflict');
    }
    if (booking.return_reschedule_status !== 'proposed' || !booking.return_reschedule_proposed_end_date) {
      throw new AppError('There is no return reschedule waiting for a decision', 409, 'state_conflict');
    }
    const proposalId = req.body?.proposalId;
    if (!proposalId || proposalId !== booking.return_reschedule_proposal_id) {
      throw new AppError('The return proposal changed; refresh and try again', 409, 'return_proposal_changed');
    }
    const proposedEnd = booking.return_reschedule_proposed_end_date;
    // G11R-B7: recheck at approve time; a proposal approved after its
    // date passed (or beyond the horizon) must not move end_date.
    const approveDateError = validateRescheduleDate({
      proposedEndDate: proposedEnd,
      startDate: booking.start_date,
      currentEndDate: booking.end_date,
    });
    if (approveDateError) {
      throw new AppError(approveDateError, 400, 'validation_failed', { proposedEndDate: approveDateError });
    }
    // G11R-B6: maintenance scheduled since the proposal also blocks.
    const currentEndRaw = booking.end_date instanceof Date
      ? booking.end_date.toISOString().slice(0, 10) : String(booking.end_date).slice(0, 10);
    const proposedEndRaw = proposedEnd instanceof Date
      ? proposedEnd.toISOString().slice(0, 10) : String(proposedEnd).slice(0, 10);
    if (proposedEndRaw > currentEndRaw) {
      const maintenance = await client.query(
        `SELECT 1 WHERE ${maintenanceOverlapSql('$1', '$2::date + 1', '$3::date')}`,
        [booking.tool_id, currentEndRaw, proposedEndRaw],
      );
      if (maintenance.rows.length) {
        throw new AppError('The new return date overlaps scheduled maintenance for this tool', 409, 'maintenance_conflict');
      }
    }
    // The new return date must not double-book the tool: any other live
    // booking overlapping the extended range blocks approval.
    const overlap = await client.query(
      `SELECT COUNT(*) AS overlap_count FROM tool_rentals_bookings
        WHERE tool_id = $1 AND id <> $2
          AND status IN ('pending', 'invoice_sent', 'payment_confirmed')
          AND start_date <= $3
          AND end_date >= $4`,
      [booking.tool_id, bookingId, proposedEnd, booking.start_date]
    );
    if (parseInt(overlap.rows[0].overlap_count, 10) > 0) {
      throw new AppError('The new return date overlaps another booking for this tool', 409, 'conflict');
    }
    const { rows } = await client.query(
      `WITH live_tool AS (
          SELECT id, return_window_start, return_window_end FROM tool_rentals
          WHERE id = $3 FOR SHARE
        )
        UPDATE tool_rentals_bookings b
          SET end_date = b.return_reschedule_proposed_end_date,
              return_time = COALESCE(b.return_reschedule_proposed_time, b.return_time),
              return_reschedule_status = 'approved',
              return_reschedule_decided_at = NOW()
        FROM live_tool t
        WHERE b.id = $1 AND b.status = 'payment_confirmed'
          AND b.return_reschedule_status = 'proposed' AND b.return_reschedule_proposal_id = $2
          AND b.tool_id = t.id AND b.owner_id = $4
          AND (COALESCE(b.return_reschedule_proposed_time, b.return_time) IS NULL
            OR t.return_window_start IS NULL OR t.return_window_end IS NULL
            OR COALESCE(b.return_reschedule_proposed_time, b.return_time) BETWEEN t.return_window_start AND t.return_window_end)
        RETURNING b.*`,
      [bookingId, proposalId, booking.tool_id, req.user.id]
    );
    if (!rows[0]) throw new AppError('The booking, proposal, or return window changed; refresh and try again', 409, 'return_proposal_changed');
    await client.query('COMMIT');
    // G11-B2 (D-609): the renter proposed, so the renter is told.
    await notifyRental({
      userId: booking.customer_id,
      type: 'tool_rental_reschedule_approved',
      bookingId,
      eventKey: `decided:${rows[0].return_reschedule_decided_at}`,
    });
    res.json(rows[0]);
  } catch (err) {
    await client.query('ROLLBACK').catch(()=>{});next(err);
  } finally {client.release();}
};

const declineReturnReschedule = async (req, res, next) => {
  try {
    const { bookingId } = req.params;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason) {
      throw new AppError('A decline reason is required', 400, 'validation_failed', { reason: 'Tell the renter why the new return date does not work' });
    }
    if (reason.length > 2000) {
      throw new AppError('Decline reason is too long', 400, 'validation_failed', { reason: 'Keep the reason under 2000 characters' });
    }
    const booking = await loadBookingForReturnReschedule(bookingId, req.user.id, { ownerOnly: true });
    // G11-B7 (D-608): same live-booking guard as approve.
    if (booking.status !== 'payment_confirmed') {
      throw new AppError('The return can only be rescheduled once payment is confirmed', 409, 'state_conflict');
    }
    if (booking.return_reschedule_status !== 'proposed') {
      throw new AppError('There is no return reschedule waiting for a decision', 409, 'state_conflict');
    }
    const proposalId = req.body?.proposalId;
    if (!proposalId || proposalId !== booking.return_reschedule_proposal_id) {
      throw new AppError('The return proposal changed; refresh and try again', 409, 'return_proposal_changed');
    }
    const { rows } = await db.query(
      `UPDATE tool_rentals_bookings
          SET return_reschedule_status = 'declined',
              return_reschedule_decided_at = NOW(),
              return_reschedule_reason = $2
        WHERE id = $1 AND status = 'payment_confirmed' AND owner_id = $4
          AND return_reschedule_status = 'proposed' AND return_reschedule_proposal_id = $3
        RETURNING *`,
      [bookingId, reason, proposalId, req.user.id]
    );
    if (!rows[0]) throw new AppError('There is no return reschedule waiting for a decision', 409, 'state_conflict');
    // G11-B2 (D-609): the renter proposed, so the renter is told.
    await notifyRental({
      userId: booking.customer_id,
      type: 'tool_rental_reschedule_declined',
      bookingId,
      eventKey: `decided:${rows[0].return_reschedule_decided_at}`,
    });
    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
};

// Group 11 item 583 (D-257/D-278): cancellation recovery, record-only.
// When a booking is cancelled, either party can record an agreed refund
// settlement (amount + who pays whom + status) and the other party
// confirms it; either party marks it settled once the money has moved
// off-platform. The platform records the agreement and never moves money.
// Rebooking is a fresh booking, offered through the 584 alternatives.
async function loadBookingForRecovery(bookingId, userId) {
  const bookingQuery = await db.query(
    'SELECT * FROM tool_rentals_bookings WHERE id = $1',
    [bookingId]
  );
  const booking = bookingQuery.rows[0];
  if (!booking) throw new AppError('Booking not found', 404, 'not_found');
  if (booking.customer_id !== userId && booking.owner_id !== userId) {
    throw new AppError('Booking not found', 404, 'not_found');
  }
  return booking;
}

async function loadRecoveryRow(bookingId) {
  const { rows } = await db.query(
    'SELECT * FROM tool_rental_cancellation_recoveries WHERE booking_id = $1',
    [bookingId]
  );
  return rows[0] || null;
}

const getCancellationRecovery = async (req, res, next) => {
  try {
    const { bookingId } = req.params;
    await loadBookingForRecovery(bookingId, req.user.id);
    const recovery = await loadRecoveryRow(bookingId);
    res.json({ recovery: recovery || null });
  } catch (err) {
    next(err);
  }
};

const proposeRefundSettlement = async (req, res, next) => {
  try {
    const { bookingId } = req.params;
    const booking = await loadBookingForRecovery(bookingId, req.user.id);
    if (booking.status !== 'cancelled') {
      throw new AppError('A refund settlement can only be recorded for a cancelled booking', 409, 'state_conflict');
    }
    const amount = Number(req.body?.amount);
    const direction = typeof req.body?.direction === 'string' ? req.body.direction.trim() : '';
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 2000) : null;
    const fields = {};
    if (!Number.isFinite(amount) || amount < 0) fields.amount = 'amount must be 0 or more';
    // A refund covers the rental price at most; deposits are settled
    // through the separate deposit flow (588), not here.
    if (Number.isFinite(amount) && booking.total_price != null && amount > Number(booking.total_price)) {
      fields.amount = 'amount cannot be more than the booking total';
    }
    if (amount === 0 && direction !== 'none') fields.direction = 'direction must be none when the amount is 0';
    if (amount > 0 && !['owner_to_renter', 'renter_to_owner'].includes(direction)) {
      fields.direction = 'direction must be owner_to_renter or renter_to_owner';
    }
    if (Object.keys(fields).length) throw new AppError('Validation failed', 400, 'validation_failed', fields);
    const existing = await loadRecoveryRow(bookingId);
    if (existing && existing.refund_status !== 'proposed') {
      throw new AppError('This refund settlement is already agreed and cannot be re-proposed', 409, 'state_conflict');
    }
    // A new proposal replaces a still-proposed one; the other party
    // confirms the latest proposal.
    const { rows } = await db.query(
      `INSERT INTO tool_rental_cancellation_recoveries
         (booking_id, refund_amount, refund_direction, refund_status, refund_note, proposed_by)
       VALUES ($1, $2, $3, 'proposed', $4, $5)
       ON CONFLICT (booking_id) DO UPDATE
          SET refund_amount = EXCLUDED.refund_amount,
              refund_direction = EXCLUDED.refund_direction,
              refund_status = 'proposed',
              refund_note = EXCLUDED.refund_note,
              proposed_by = EXCLUDED.proposed_by,
              agreed_at = NULL,
              settled_at = NULL,
              updated_at = NOW()
       RETURNING *`,
      [bookingId, amount, direction, note || null, req.user.id]
    );
    // G11-B2 (D-609): the counterparty confirms, so they are told.
    await notifyRentalCounterparty({
      booking, actorId: req.user.id, type: 'tool_rental_refund_proposed',
      eventKey: `proposed:${rows[0].updated_at}`,
    });
    res.json({ recovery: rows[0] });
  } catch (err) {
    next(err);
  }
};

const confirmRefundSettlement = async (req, res, next) => {
  try {
    const { bookingId } = req.params;
    await loadBookingForRecovery(bookingId, req.user.id);
    const existing = await loadRecoveryRow(bookingId);
    if (!existing || existing.refund_status !== 'proposed') {
      throw new AppError('There is no proposed refund settlement to confirm', 409, 'state_conflict');
    }
    if (existing.proposed_by === req.user.id) {
      throw new AppError('The other party must confirm the refund settlement', 403, 'forbidden');
    }
    const { rows } = await db.query(
      `UPDATE tool_rental_cancellation_recoveries
          SET refund_status = 'agreed', agreed_at = NOW(), updated_at = NOW()
        WHERE booking_id = $1 AND refund_status = 'proposed'
        RETURNING *`,
      [bookingId]
    );
    if (!rows[0]) throw new AppError('There is no proposed refund settlement to confirm', 409, 'state_conflict');
    // G11-B2 (D-609): the proposer waits on the decision.
    await notifyRental({
      userId: existing.proposed_by,
      type: 'tool_rental_refund_confirmed',
      bookingId,
      eventKey: `agreed:${rows[0].agreed_at}`,
    });
    res.json({ recovery: rows[0] });
  } catch (err) {
    next(err);
  }
};

const settleRefundSettlement = async (req, res, next) => {
  try {
    const { bookingId } = req.params;
    const booking = await loadBookingForRecovery(bookingId, req.user.id);
    const existing = await loadRecoveryRow(bookingId);
    if (!existing || existing.refund_status !== 'agreed') {
      throw new AppError('Only an agreed refund settlement can be marked settled', 409, 'state_conflict');
    }
    // G11-B6 (D-607): only the paying party marks the settlement
    // settled. The direction names the payer; a zero-amount settlement
    // (direction 'none') has no payer, so either party may settle it.
    const payerId = existing.refund_direction === 'owner_to_renter'
      ? booking.owner_id
      : existing.refund_direction === 'renter_to_owner'
        ? booking.customer_id
        : null;
    if (payerId && String(payerId) !== String(req.user.id)) {
      throw new AppError('Only the party who pays the refund can mark it settled', 403, 'not_payer');
    }
    // S-E3: the payer's off-platform payment reference is the evidence
    // the money moved. Required whenever money is owed; a zero-amount
    // settlement has no payment to reference.
    const reference = typeof req.body?.reference === 'string' ? req.body.reference.trim().slice(0, 200) : '';
    if (Number(existing.refund_amount) > 0 && !reference) {
      throw new AppError('A payment reference is required to mark the refund settled', 400, 'reference_required');
    }
    const { rows } = await db.query(
      `UPDATE tool_rental_cancellation_recoveries
          SET refund_status = 'settled', settled_at = NOW(),
              settled_reference = $2, settled_by = $3, updated_at = NOW()
        WHERE booking_id = $1 AND refund_status = 'agreed'
        RETURNING *`,
      [bookingId, reference || null, req.user.id]
    );
    if (!rows[0]) throw new AppError('Only an agreed refund settlement can be marked settled', 409, 'state_conflict');
    // G11-B2 (D-609): the counterparty is told the refund is settled.
    await notifyRentalCounterparty({
      booking, actorId: req.user.id, type: 'tool_rental_refund_settled',
      eventKey: `settled:${rows[0].settled_at}`,
    });
    res.json({ recovery: rows[0] });
  } catch (err) {
    next(err);
  }
};

const checkAvailability = async (req, res, next) => {
  try {
    const { toolId } = req.params;
    if (!toolId) {
      throw new AppError('toolId is required', 400, 'validation_failed', { toolId: 'toolId is required' });
    }
    // G11R-A5: calendar reads expire stale pending requests first.
    await notifyExpiredBookings(await expireStalePendingBookings(db, { toolId }).catch(() => []));
    // G11R-A11: availability is gated like the public detail read; an
    // unavailable, held, revoked or unbookable listing reveals no
    // booked dates to the public.
    const grantEnforced = toolOwnerGrantEnforced();
    const visible = await db.query(
      `SELECT t.id, ${overdueUnreturnedSql('t.id')} AS overdue_unreturned FROM tool_rentals t
         JOIN users u ON u.id = t.user_id
        WHERE t.id = $1
          AND t.is_available = TRUE
          AND t.moderation_hold IS NOT TRUE
          AND u.is_active = TRUE AND u.deleted_at IS NULL
          AND u.email_verified = TRUE AND u.onboarding_completed = TRUE
          AND EXISTS (SELECT 1 FROM owner_payment_methods opm
                       WHERE opm.owner_id = t.user_id AND opm.is_active = TRUE)
          AND NOT ${unresolvedDamageHoldSql('t.id')}
          ${grantEnforced ? `AND EXISTS (SELECT 1 FROM access_grants ag
                       WHERE ag.user_id = t.user_id
                         AND ag.capability = 'tool_owner.list_equipment'
                         AND ag.status = 'active'
                         AND (ag.expires_at IS NULL OR ag.expires_at > NOW()))` : ''}`,
      [toolId],
    );
    if (!visible.rows.length) {
      throw new AppError('Tool not found', 404, 'not_found');
    }
    const result = await db.query(
      `SELECT to_char(start_date, 'YYYY-MM-DD') AS start_date,
              to_char(end_date, 'YYYY-MM-DD') AS end_date, status
       FROM tool_rentals_bookings
       WHERE tool_id = $1 AND status IN ('pending', 'invoice_sent', 'payment_confirmed')
       ORDER BY start_date ASC`,
      [toolId]
    );
    // G11R-B6: scheduled maintenance days ride the calendar as blocked
    // dates so the picker cannot offer them.
    const maintenance = await db.query(
      `SELECT to_char(scheduled_date, 'YYYY-MM-DD') AS start_date,
              to_char(scheduled_date, 'YYYY-MM-DD') AS end_date, 'maintenance' AS status
         FROM tool_rental_maintenance_events
        WHERE tool_id = $1 AND status = 'scheduled' AND scheduled_date >= CURRENT_DATE
        ORDER BY scheduled_date ASC`,
      [toolId],
    );
    // DATE columns are calendar days, not instants. Format in SQL to avoid
    // pg converting a DATE to a timezone-dependent JS Date. A failed
    // maintenance read is an unavailable calendar, not an empty one.
    res.json({
      booked_dates: [...result.rows, ...maintenance.rows],
      maintenance_dates: maintenance.rows,
      overdue_unreturned: visible.rows[0].overdue_unreturned === true,
    });
  } catch (err) {
    next(err);
  }
};

module.exports = { createBooking, getMyBookings, getBookingsByOwner, updateBookingStatus, checkAvailability, approveBooking, declineBooking, getBookingReceipt, acknowledgeCheckout, proposeReturnReschedule, approveReturnReschedule, declineReturnReschedule, getCancellationRecovery, proposeRefundSettlement, confirmRefundSettlement, settleRefundSettlement };
