'use strict';

const { userContactRead: contactRead } = require('../security/userContactRead');
/**
 * Shared booking-request lifecycle for calendar + messenger.
 * Canonical store: booking_requests (migrations 176 → 537+).
 */

const pool = require('../db');
const { priceServiceBooking } = require('./checkoutPricing');
const logger = require('../utils/logger');
const socketService = require('./socketService');
const bookingDeposits = require('./bookingDepositService');
const { withTransaction } = require('../utils/transaction');
const availabilityService = require('./helperAvailabilityService');
const {
  canProviderRespond,
  canCustomerRespond,
  counterProposalRevision,
  isLegacyCounter,
  toPublicBookingRequestCard,
  toChatStatus,
  normalizeClock,
  normalizeDate,
  buildStatusMessage,
} = require('./chatBookingRequests');
const {
  assertConversationParticipant,
  assertGuestInquiryAccess,
  assertBusinessAccess,
} = require('./chatThreadAccess');
const permissionsService = require('./permissionsService');
const memberScope = require('./businessMemberScope');

const INBOX_STATUSES = ['pending', 'counter_proposed'];
// Expired requests are never actionable: the read-side expiry (expireIfStale)
// and the expiry worker transition them, and the respond paths below refuse
// anything whose window has lapsed, so 'expired' is intentionally absent here.
const PROVIDER_RESPOND_STATUSES = ['pending', 'counter_proposed'];

async function loadBooking(id) {
  if (!id) return null;
  const { rows } = await pool.query('SELECT * FROM booking_requests WHERE id = $1', [id]);
  return rows[0] || null;
}

async function logAudit(bookingId, action, actorId, actorType, oldStatus, newStatus, db = pool) {
  try {
    await db.query(
      `INSERT INTO booking_request_audit_log
         (booking_request_id, action, actor_id, actor_type, old_status, new_status)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [bookingId, action, actorId || null, actorType || null, oldStatus || null, newStatus || null],
    );
  } catch (err) {
    logger.warn('[bookingLifecycle] audit failed', { error: err.message });
  }
}

/**
 * Publish an expired booking as a public job when the customer chose the
 * marketplace fallback (auto_post_on_expiry). Moved here from
 * bookingController so read-side expiry (expireIfStale) and the expiry worker
 * share one implementation; the controller keeps the socket/push wrapper.
 * Returns { booking, jobId, depositRefundInitiated } or null when not
 * eligible. A paid deposit on the expired booking is refunded and linked to
 * the posted job (P3-8-F13) so the customer is never charged twice.
 */
async function autoPostExpiredBooking(bookingId) {
  const result = await withTransaction(
    pool,
    async (client) => {
      const bookingResult = await client.query(
        `SELECT * FROM booking_requests
          WHERE id = $1
          FOR UPDATE`,
        [bookingId],
      );
      const booking = bookingResult.rows[0];
      if (!booking || !PROVIDER_RESPOND_STATUSES.includes(booking.status) || !booking.auto_post_on_expiry || !booking.customer_id) {
        return null;
      }
      if (new Date(booking.expires_at) > new Date()) {
        return null;
      }

      // Deposit handoff (audit P3-8-F13): the booking is dead, so a paid
      // deposit must not stay attached to it with no onward record. The
      // deposit is refunded (see below) and the posted job records the
      // linkage, so the customer is never charged twice for the same work.
      const paidDepositCents =
        booking.payment_status === 'paid' ? Math.max(0, Number(booking.payment_amount_cents) || 0) : 0;
      const needsDepositSettlement =
        Boolean(booking.stripe_payment_intent_id) &&
        ['paid', 'requires_payment', 'processing'].includes(booking.payment_status);

      const title = String(booking.service_name || 'Service request').trim().slice(0, 255) || 'Service request';
      // The generated description is public; the exact service location
      // belongs only to the separately authorized jobs.location_address.
      const description = [
        booking.description,
        booking.status==='pending' && booking.requested_date ? `Requested date: ${booking.requested_date}` : null,
        booking.status==='pending' && booking.requested_start_time && booking.requested_end_time
          ? `Requested time: ${booking.requested_start_time}–${booking.requested_end_time}`
          : 'The provider had not published availability; please coordinate a time.',
        paidDepositCents > 0
          ? `A deposit of $${(paidDepositCents / 100).toFixed(2)} was paid on the original booking request and will be refunded to the original payment method.`
          : null,
      ]
        .filter(Boolean)
        .join('\n\n');

      // G-6/G-7: the recipient and the site contact carry onto the posted
      // job so both see it in their jobs views with the same scoped read.
      // The deposit still belongs to the booker (customer_id).
      const jobResult = await client.query(
        `INSERT INTO jobs (
           client_id, title, description, category_name,
           location_address, status, expires_at,
           recipient_user_id, recipient_name, recipient_phone,
           site_contact_user_id, site_contact_name, site_contact_phone
         ) VALUES ($1, $2, $3, $4, $5, 'published', NOW() + INTERVAL '30 days',
                   $6, $7, $8, $9, $10, $11)
         RETURNING id`,
        [booking.customer_id, title, description || title, title.slice(0, 100), booking.service_location || null,
         booking.recipient_user_id || null, booking.recipient_name || null, booking.recipient_phone || null,
         booking.site_contact_user_id || null, booking.site_contact_name || null, booking.site_contact_phone || null],
      );
      const job = jobResult.rows[0];

      if (paidDepositCents > 0) {
        await client.query(
          `UPDATE jobs
              SET source_booking_request_id = $2,
                  source_booking_deposit_cents = $3,
                  updated_at = CURRENT_TIMESTAMP
            WHERE id = $1`,
          [job.id, booking.id, paidDepositCents],
        );
      }

      const updatedResult = await client.query(
        `UPDATE booking_requests
            SET status = 'expired',counter_status=CASE WHEN counter_status='pending' THEN NULL ELSE counter_status END,
                converted_to_job_id = $2,
                marketplace_posted_at = CURRENT_TIMESTAMP,
                helper_response_reason = COALESCE(
                  helper_response_reason,
                  'Published as a public job after the request window expired'
                ),
                updated_at = CURRENT_TIMESTAMP
          WHERE id = $1 AND status IN ('pending','counter_proposed')
          RETURNING *`,
        [booking.id, job.id],
      );
      if (!updatedResult.rows[0]) {
        throw new Error('Booking changed before marketplace fallback could be recorded');
      }

      await cancelLinkedAppointment(updatedResult.rows[0],booking.helper_id,client);
      await client.query(
        `INSERT INTO booking_request_audit_log
          (booking_request_id, action, actor_id, actor_type, old_status, new_status, metadata)
         VALUES ($1, 'auto_posted', NULL, 'system', $3, 'expired', $2::jsonb)`,
        [
          booking.id,
          JSON.stringify({
            jobId: job.id,
            depositCents: paidDepositCents,
            depositRefundInitiated: needsDepositSettlement,
          }), booking.status,
        ],
      );
      return { booking: updatedResult.rows[0], jobId: job.id, depositRefundInitiated: needsDepositSettlement };
    },
    'autoPostExpiredBooking',
  );

  // Outside the transaction: explicitly settle the dead booking's deposit
  // (refund when paid, void when still pending) instead of leaving it for
  // the sweeper. Fire-and-forget; the sweeper retries on failure.
  if (result?.depositRefundInitiated) {
    bookingDeposits.settleTerminalBookingSoon(bookingId, 'auto_posted');
  }
  return result;
}

async function expireIfStale(bookingRow) {
  if (!bookingRow || !PROVIDER_RESPOND_STATUSES.includes(bookingRow.status)) return bookingRow;
  const exp = new Date(bookingRow.expires_at);
  if (!(exp instanceof Date) || Number.isNaN(exp.getTime()) || exp > new Date()) {
    return bookingRow;
  }
  // The customer's chosen marketplace fallback wins over plain expiry, even
  // on read paths, so a provider opening an overdue inbox never silently
  // suppresses the auto-post the customer asked for.
  if (bookingRow.auto_post_on_expiry && bookingRow.customer_id) {
    try {
      const posted = await autoPostExpiredBooking(bookingRow.id);
      if (posted?.booking) {
        await emitBookingEvent({ booking: posted.booking, event: 'expired' });
        return posted.booking;
      }
    } catch (e) {
      logger.warn('[bookingLifecycle] auto-post on read failed', { error: e.message });
    }
    return bookingRow;
  }
  const r=await withTransaction(pool,async client=>{
    const result=await client.query(`UPDATE booking_requests
      SET status='expired',counter_status=CASE WHEN counter_status='pending' THEN NULL ELSE counter_status END,updated_at=CURRENT_TIMESTAMP
      WHERE id=$1 AND status IN ('pending','counter_proposed') AND expires_at<=NOW() RETURNING *`,[bookingRow.id]);
    if(result.rows[0])await cancelLinkedAppointment(result.rows[0],result.rows[0].helper_id,client);
    return result;
  },'expire_booking_request');
  if (r.rows.length) {
    bookingDeposits.settleTerminalBookingSoon(bookingRow.id,'expired');
    await logAudit(bookingRow.id, 'expired', null, 'system', bookingRow.status, 'expired');
    await emitBookingEvent({ booking: r.rows[0], event: 'expired' });
    return r.rows[0];
  }
  return bookingRow;
}

function formatTimePart(value) {
  if (!value) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return normalizeClock(
      `${String(value.getHours()).padStart(2, '0')}:${String(value.getMinutes()).padStart(2, '0')}`,
    );
  }
  return normalizeClock(value);
}

/**
 * Calendar + shared list shape (camelCase + conversation/source for UI).
 */
function toCalendarBooking(row) {
  if (!row) return null;
  const legacy=isLegacyCounter(row);
  const status = legacy?'counter_proposed':toChatStatus(row.status);
  return {
    id: row.id,
    customerId: row.customer_id,
    // G-6: who booked vs who the work is for.
    bookedByUserId: row.booked_by_user_id || row.customer_id,
    recipientUserId: row.recipient_user_id || null,
    recipientName: row.recipient_name || null,
    recipientPhone: row.recipient_phone || null,
    // G-7: site contact (name + phone, optionally a linked account).
    siteContactName: row.site_contact_name || null,
    siteContactPhone: row.site_contact_phone || null,
    siteContactUserId: row.site_contact_user_id || null,
    // D-2860: stored links are hashes and are never read back. Reads
    // carry on-file flags only; the plaintext is shown once at create,
    // replacement, renewal, or alternate delivery.
    statusTokenOnFile: Boolean(row.status_token),
    recipientTokenOnFile: Boolean(row.recipient_token),
    // G-6/G-7: recipient consent state and the shared 7-day link expiry.
    recipientConsentStatus: row.recipient_consent_status || 'pending',
    recipientConsentedAt: row.recipient_consented_at || null,
    statusTokenExpiresAt: row.status_token_expires_at || null,
    statusTokenRevokedAt: row.status_token_revoked_at || null,
    helperId: row.helper_id,
    businessId: row.business_id || null,
    serviceName: row.service_name,
    requestedDate: legacy?row.counter_date:row.requested_date,
    requestedStartTime: legacy?row.counter_start_time:row.requested_start_time,
    requestedEndTime: legacy?row.counter_end_time:row.requested_end_time,
    serviceLocation: row.service_location,
    description: row.description,
    status,
    expiresAt: row.expires_at,
    confirmationHours: row.confirmation_hours,
    availabilityMode: row.availability_mode || 'scheduled',
    autoPostOnExpiry: Boolean(row.auto_post_on_expiry),
    marketplacePostedAt: row.marketplace_posted_at || null,
    acceptedAt: row.accepted_at,
    declinedAt: row.declined_at,
    // R36 (item 103): the provider's arrival check-in, so the incoming
    // panel can show "Arrived at …" instead of the arrive button.
    arrivedAt: row.arrived_at || null,
    helperResponseReason: row.helper_response_reason,
    // G5-11 (260): booking-level dispatch state. Pending while the
    // dispatched member has not confirmed; confirmed by any accept.
    dispatchStatus: row.dispatch_status || null,
    dispatchedAt: row.dispatched_at || null,
    convertedToJobId: row.converted_to_job_id,
    conversationId: row.conversation_id || null,
    guestSessionId: row.guest_session_id || null,
    appointmentId: row.appointment_id != null ? String(row.appointment_id) : null,
    businessAppointmentId: row.business_appointment_id || null,
    source: row.source || 'direct',
    serviceId: row.service_id || null,
    timezone: row.timezone || null,
    counter_proposed_at: counterProposalRevision(row),
    counter_date: row.counter_date,
    counter_start_time: row.counter_start_time,
    counter_end_time: row.counter_end_time,
    counter_message: row.counter_message,
    counter_status: row.counter_status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    customerName: row.customer_name || null,
    customerAvatar: row.customer_avatar || null,
    canRespond: canProviderRespond(row).ok,
    canCustomerRespond: canCustomerRespond(row).ok,
  };
}

/**
 * Same provider authz as chat `/api/chat/booking-requests/*`:
 * helper owner, business owner/member, conversation helper/business, guest inquiry provider.
 */
async function isProviderForBooking(userId, booking) {
  if (!userId || !booking) return false;
  if (booking.helper_id && String(booking.helper_id) === String(userId)) return true;
  if (booking.business_id) {
    const biz = await assertBusinessAccess(userId, booking.business_id);
    if (biz) return true;
  }
  if (booking.conversation_id) {
    const conv = await assertConversationParticipant(userId, booking.conversation_id);
    if (conv && conv.helper_id && String(conv.helper_id) === String(userId)) return true;
    if (conv?.business_id) {
      const biz = await assertBusinessAccess(userId, conv.business_id);
      if (biz) return true;
    }
  }
  if (booking.guest_session_id) {
    const guest = await assertGuestInquiryAccess(userId, booking.guest_session_id);
    if (guest) return true;
  }
  return false;
}

/** Active business ids the user owns or is an active member of. */

/**
 * G-14: who may ACT on a booking (accept / decline / counter-propose /
 * cancel). Read + message stay with isProviderForBooking (any active
 * business member); mutations do not. A helper manages their own
 * bookings. A business booking is managed by the business owner, a
 * manager, or a member holding the bookings.manage permission (role
 * default or membership override). A representative without the grant
 * can read the booking and message about it, but cannot commit the
 * calendar, trigger deposit obligations, or cancel accepted work.
 */
async function isBookingManagerForBooking(userId, booking) {
  if (!userId || !booking) return false;
  let businessId = booking.business_id || null;
  if (!businessId && booking.conversation_id) {
    const { rows } = await pool.query(
      'SELECT business_id, helper_id FROM conversations WHERE id = $1',
      [booking.conversation_id],
    ).catch(() => ({ rows: [] }));
    if (rows[0]?.helper_id && String(rows[0].helper_id) === String(userId) && !rows[0]?.business_id) return true;
    businessId = rows[0]?.business_id || null;
  }
  if (booking.helper_id && String(booking.helper_id) === String(userId)) {
    // D-1856 (G5-R5): the current-provider shortcut keeps working for
    // helper-owned bookings, but for a business booking the current
    // provider must still be the owner or an active member (both expiry
    // columns live), or an expired member could keep acting on the job.
    if (!businessId) return true;
    const { rows: active } = await pool.query(
      `SELECT 1 FROM businesses WHERE id = $1 AND user_id = $2 AND is_active = TRUE
        UNION
       SELECT 1 FROM business_members
        WHERE business_id = $1 AND member_id = $2 AND status = 'active'
          AND (access_valid_until IS NULL OR access_valid_until > NOW())
          AND (expires_at IS NULL OR expires_at > NOW())`,
      [businessId, userId],
    ).catch(() => ({ rows: [] }));
    return active.length > 0;
  }
  if (!businessId) return false;
  const { rows } = await pool.query(
    `SELECT b.user_id AS owner_id, bm.id AS membership_id, bm.role
       FROM businesses b
       LEFT JOIN business_members bm
         ON bm.business_id = b.id AND bm.member_id = $2 AND bm.status = 'active'
        AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW())
        AND (bm.expires_at IS NULL OR bm.expires_at > NOW())
      WHERE b.id = $1 AND b.is_active = TRUE`,
    [businessId, userId],
  ).catch(() => ({ rows: [] }));
  const row = rows[0];
  if (!row) return false;
  if (String(row.owner_id) === String(userId)) return true;
  if (!row.membership_id) return false;
  if (row.role === 'manager') return true;
  try {
    const { permissions } = await permissionsService.getEffectivePermissions({
      businessId, userId, role: row.role, membershipId: row.membership_id,
    });
    return permissionsService.hasAny(permissions, ['bookings.manage']);
  } catch (_) {
    return false;
  }
}
async function resolveProviderBusinessIds(userId, knownScopes = null) {
  // G6R-N1 (D-2179): only full booking scope (owner, manager,
  // bookings.manage, jobs.view_all) lists a business's whole inbox.
  // Other members see only rows assigned to them (helper_id), and an
  // expired membership (either expiry column) lists nothing.
  const scopes = knownScopes || await memberScope.resolveMemberScopes(userId);
  return [...scopes.values()]
    .filter((scope) => memberScope.hasBookingFullScope(scope))
    .map((scope) => scope.businessId);
}

/**
 * List inbox rows for a provider actor (helper + business-scoped parity with chat).
 * Includes guest requests (LEFT JOIN users). Default: pending + counter_proposed.
 */
async function listIncomingForProvider(providerUserId, { status, statuses, businessId = null } = {}) {
  let statusList;
  if (Array.isArray(statuses) && statuses.length) {
    statusList = statuses.map((s) => toChatStatus(s));
  } else if (status === 'all' || status === '*') {
    statusList = null;
  } else if (status) {
    statusList = [toChatStatus(status)];
  } else {
    statusList = [...INBOX_STATUSES];
  }

  const memberScopes = await memberScope.resolveMemberScopes(providerUserId);
  const businessIds = await resolveProviderBusinessIds(providerUserId, memberScopes);
  if (businessId !== null && (!Number.isSafeInteger(businessId) || businessId < 1 || !memberScopes.has(businessId))) {
    throw Object.assign(new Error('Business booking inbox access denied'), { status: 403, code: 'business_permission_required' });
  }
  const params = [providerUserId, businessIds];
  let statusClause = '';
  if (statusList) {
    statusClause = ` AND br.status = ANY($${params.length + 1}::text[])`;
    params.push(statusList);
  }

  let businessClause = '';
  if (businessId !== null) {
    params.push(businessId);
    businessClause = ` AND br.business_id = $${params.length}::int`;
  }
  const { rows } = await pool.query(
    `SELECT br.*,
            NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '') AS customer_name,
            u.profile_photo_url AS customer_avatar,
            COALESCE(a.arrived_at, ba.arrived_at) AS arrived_at
       FROM booking_requests br
       LEFT JOIN users u ON u.id = br.customer_id
       LEFT JOIN appointments a ON a.id = br.appointment_id
       LEFT JOIN business_appointments ba ON ba.id = br.business_appointment_id
      WHERE (
        br.helper_id = $1
        OR (br.business_id IS NOT NULL AND br.business_id = ANY($2::int[]))
        OR EXISTS (
          SELECT 1 FROM conversations c
           WHERE c.id = br.conversation_id
             AND (
               c.helper_id = $1
               OR (c.business_id IS NOT NULL AND c.business_id = ANY($2::int[]))
             )
        )
        OR EXISTS (
          SELECT 1 FROM guest_profile_chat_inbound g
           WHERE g.id = br.guest_session_id
             AND (
               g.helper_id = $1
               OR (g.business_id IS NOT NULL AND g.business_id = ANY($2::int[]))
             )
        )
      )
      ${statusClause}${businessClause}
      ORDER BY br.created_at DESC`,
    params,
  );

  const out = [];
  for (const row of rows) {
    // G6R-N1: an expired or removed member keeps no business inbox,
    // even for rows still naming them as helper.
    if (row.business_id != null && !memberScopes.has(Number(row.business_id))) continue;
    const maybeExpired = await expireIfStale(row);
    // After expire, re-check against requested status list
    if (statusList && !statusList.includes(toChatStatus(maybeExpired.status))) {
      continue;
    }
    const mapped = toCalendarBooking({ ...row, ...maybeExpired });
    // D-2860/G6R-N1: no provider inbox row carries a usable status
    // link (the read shape is on-file flags only). Phones ride only on full-scope
    // business rows (or the helper's own non-business bookings); an
    // assigned member without bookings.manage/jobs.view_all gets the
    // visit without customer, recipient, or site-contact phones.
    const fullScopeBusiness = mapped.businessId != null
      && businessIds.map(String).includes(String(mapped.businessId));
    if (mapped.businessId != null && !fullScopeBusiness) {
      mapped.recipientPhone = null;
      mapped.siteContactPhone = null;
    }
    // G5-39: surface the pre-accept conflict before the member retries a
    // doomed accept. Only pending rows can still be accepted; accepted rows
    // already hold their appointment, so they are never flagged. The check
    // reuses the accept path's own guard (validateBookingSlot), so the badge
    // and the 409 agree. A failing check leaves the flags off rather than
    // hiding the row.
    if (mapped.status === 'pending' || mapped.status === 'counter_proposed') {
      const slotCheck = await validateBookingSlot({
        helperId: maybeExpired.helper_id,
        businessId: maybeExpired.business_id,
        date: maybeExpired.requested_date,
        start: maybeExpired.requested_start_time,
        end: maybeExpired.requested_end_time,
        requestOnly: maybeExpired.availability_mode === 'request_only',
        excludeAppointmentId: maybeExpired.business_appointment_id || maybeExpired.appointment_id || null,
      }).catch(() => ({ ok: true }));
      mapped.hasSchedulingConflict = slotCheck.ok === false && slotCheck.code === 'slot_conflict';
      mapped.helperUnavailable = slotCheck.ok === false && slotCheck.code === 'helper_unavailable';
    }
    // G-14: the inbox row's action buttons follow the mutation gate, not
    // the read gate. A representative sees the booking but cannot act on
    // it; the panel hides Confirm/Decline/Propose when canRespond is false.
    if (mapped.canRespond && (mapped.businessId || maybeExpired.conversation_id)) {
      mapped.canRespond = await isBookingManagerForBooking(providerUserId, maybeExpired);
    }
    out.push(mapped);
  }
  return out;
}

/**
 * G5-12 / G5-11 (257, 260): dispatch + transfer candidates for one business
 * booking. Every active member of the business (owner included) with their
 * fit for the booking's requested slot, from the same fit check the
 * appointment queue uses (fitFor): scheduled/available, overlapping
 * appointment, approved time off, and service qualification. D-1857
 * (G5-R6, D-1813): `qualified` (service-staff membership) is surfaced per
 * candidate and feeds `eligible`; the owner always counts as qualified.
 * Business bookings only — a helper-owned booking has no member roster to
 * rank, so its transfer target stays a validated free-text id.
 * Returns null when the booking has no usable slot (request-only).
 */
async function listBookingTransferCandidates(booking) {
  if (!booking || !booking.business_id) return null;
  const { rows: members } = await pool.query(
    `SELECT u.id AS user_id,
            NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '') AS name,
            'owner' AS role
       FROM businesses b JOIN users u ON u.id = b.user_id WHERE b.id = $1
      UNION ALL
     SELECT u.id AS user_id,
            NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '') AS name,
            m.role AS role
       FROM business_members m JOIN users u ON u.id = m.member_id
      WHERE m.business_id = $1 AND m.status = 'active' AND m.member_id IS NOT NULL
        AND (m.access_valid_until IS NULL OR m.access_valid_until > NOW())
        AND (m.expires_at IS NULL OR m.expires_at > NOW())`,
    [booking.business_id],
  );
  const slot = parseBookingSlot(booking);
  let fits = null;
  if (slot) {
    // Lazy require: teamCommon is the Groups 5-6 shared helper; requiring
    // it at module load would couple the booking lifecycle to that tree.
    const { fitFor } = require('./businessOwner/teamCommon');
    fits = await fitFor(pool, booking.business_id, members.map((m) => m.user_id), {
      start_time: slot.startDate,
      end_time: slot.endDate,
      service_id: booking.service_id || null,
      id: '',
    });
  }
  const byId = Object.fromEntries((fits || []).map((f) => [String(f.user_id), f]));
  const candidates = members.map((m) => {
    const f = byId[String(m.user_id)];
    // D-1857 (G5-R6, D-1813): qualification is surfaced per candidate
    // instead of dropped. The owner counts as qualified (they own the
    // service); a member with no slot assessment has unknown
    // qualification and is not blocked on it.
    const qualified = m.role === 'owner' ? true : (f ? Boolean(f.qualified) : null);
    return {
      user_id: m.user_id,
      name: m.name || 'Member',
      role: m.role,
      current: String(booking.helper_id) === String(m.user_id),
      available: f ? Boolean(f.available) : null,
      conflict: f ? Boolean(f.conflict) : null,
      time_off: f ? Boolean(f.time_off) : null,
      same_day: f ? f.same_day : null,
      qualified,
      eligible: f ? !f.conflict && !f.time_off && qualified !== false : true,
    };
  }).sort((a, b) => Number(b.eligible) - Number(a.eligible)
    || Number(b.available) - Number(a.available)
    || a.name.localeCompare(b.name));
  return { candidates, has_slot: Boolean(slot) };
}

/**
 * Parse a booking's requested slot into Date objects (server-local wall clock,
 * matching the availability template model). Returns null when the booking
 * carries no usable time (e.g. request_only before a time is agreed).
 */
function parseBookingSlot(booking) {
  const date = normalizeDate(booking.requested_date);
  const start = normalizeClock(booking.requested_start_time);
  const end = normalizeClock(booking.requested_end_time);
  if (!date || !start || !end) return null;
  const startDate = new Date(`${date}T${start}:00`);
  const endDate = new Date(`${date}T${end}:00`);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
    return null;
  }
  return { date, start, end, startDate, endDate };
}

function slotConflictError(code, reason) {
  const e = new Error(code);
  e.code = code;
  if (reason) e.reason = reason;
  e.status = 409;
  return e;
}

/**
 * A pending request whose response window has passed. Respond paths refuse
 * these instead of resurrecting them; the caller is expected to run
 * expireIfStale first so the row (and the customer's auto-post fallback)
 * transitions properly.
 */
function isStalePending(row) {
  if (!row || !PROVIDER_RESPOND_STATUSES.includes(row.status) || !row.expires_at) return false;
  const exp = new Date(row.expires_at);
  return !Number.isNaN(exp.getTime()) && exp <= new Date();
}

function expiredError() {
  const err = new Error('This booking request has expired');
  err.code = 'expired';
  err.status = 409;
  return err;
}

function businessServiceMissingError() {
  const err = new Error('The requested service is no longer offered by this business');
  err.code = 'business_service_missing';
  err.status = 409;
  return err;
}

// Appointment-step failures fail the whole accept: the slot was lost to a
// race, the business service is missing, or the appointment row could not be
// written. The booking stays pending and the provider can retry, instead of
// being accepted with no appointment.

/**
 * Helper-scoped conflict protection: overlapping appointments + the unified
 * true-availability check. Throws SCHEDULING_CONFLICT / HELPER_UNAVAILABLE.
 * `excludeAppointmentId` skips the booking's own already-linked appointment
 * so re-accepting a request that created its appointment up front never
 * conflicts with itself. Callers must hold the helper advisory lock
 * (pg_advisory_xact_lock on `appointments:<helperId>`) so concurrent accepts
 * serialize.
 */
async function checkHelperSlotFree(helperId, startDate, endDate, db, excludeAppointmentId = null) {
  const params = [helperId, startDate, endDate];
  let excludeClause = '';
  if (excludeAppointmentId != null) {
    excludeClause = ` AND id <> $${params.length + 1}`;
    params.push(excludeAppointmentId);
  }
  const overlap = await db.query(
    `SELECT 1
       FROM appointments
      WHERE helper_id = $1
        AND status IN ('requested','confirmed','in_progress')
        AND scheduled_start_time < $3
        AND scheduled_end_time > $2${excludeClause}
      LIMIT 1`,
    params,
  );
  if (overlap.rows.length > 0) throw slotConflictError('SCHEDULING_CONFLICT');
  const helperTimeZone = await availabilityService.getHelperTimeZone(db, helperId);
  const slotCheck = await availabilityService.isSlotFree(
    helperId,
    startDate.toISOString(),
    endDate.toISOString(),
    db,
    helperTimeZone,
  );
  if (!slotCheck.free) throw slotConflictError('HELPER_UNAVAILABLE', slotCheck.reason);
}

/**
 * Business-scoped conflict protection: per-service concurrent capacity
 * (max_capacity) plus the business daily booking limit when set, over
 * business_appointments (G4-4, D-2141). This is the same store the
 * business slot engine reads, so an accepted booking can never be
 * re-offered. `excludeAppointmentId` skips the booking's own
 * already-linked business appointment. Without a resolved serviceId
 * the check fails closed on any business overlap. Callers must hold
 * the business advisory lock (pg_advisory_xact_lock on
 * `business_appointments:<businessId>`).
 */
async function checkBusinessSlotFree(businessId, startDate, endDate, db, excludeAppointmentId = null, serviceHint = null) {
  // One query: resolve the service (explicit id, else name match like
  // resolveBusinessService), its concurrent capacity, the overlapping
  // count for that service, the business-wide overlap (fail-closed
  // fallback when no service resolves), and the daily limit + count.
  const serviceIdText = String(
    (serviceHint && typeof serviceHint === 'object' ? serviceHint.serviceId : serviceHint) || '',
  ).trim();
  const serviceName = String(
    (serviceHint && typeof serviceHint === 'object' ? serviceHint.serviceName : '') || '',
  ).trim();
  const { rows: [row] } = await db.query(
    `WITH svc AS (
       SELECT id, max_capacity FROM business_services
        WHERE business_id = $1 AND is_active = TRUE
          AND (($5 <> '' AND id::text = $5)
               OR ($5 = '' AND $6 <> '' AND LOWER(name) = LOWER($6)))
        ORDER BY id LIMIT 1
     ), rules AS (
       SELECT daily_booking_limit FROM business_booking_rules
        WHERE business_id = $1 LIMIT 1
     )
     SELECT
       (SELECT max_capacity FROM svc) AS max_capacity,
       (SELECT COUNT(*)::int FROM business_appointments ba, svc
         WHERE ba.business_id = $1 AND ba.service_id = svc.id
           AND ba.status IN ('pending','confirmed','in_progress')
           AND ba.start_time < $3 AND ba.end_time > $2
           AND ($4::text IS NULL OR ba.id::text <> $4::text)) AS service_overlap,
       (SELECT COUNT(*)::int FROM business_appointments ba
         WHERE ba.business_id = $1
           AND ba.status IN ('pending','confirmed','in_progress')
           AND ba.start_time < $3 AND ba.end_time > $2
           AND ($4::text IS NULL OR ba.id::text <> $4::text)) AS business_overlap,
       (SELECT daily_booking_limit FROM rules) AS daily_booking_limit,
       (SELECT COUNT(*)::int FROM business_appointments ba
         WHERE ba.business_id = $1
           AND ba.status IN ('pending','confirmed','in_progress','completed')
           AND (ba.start_time AT TIME ZONE 'UTC')::date
               = ($2::timestamptz AT TIME ZONE 'UTC')::date
           AND ($4::text IS NULL OR ba.id::text <> $4::text)) AS day_count`,
    [businessId, startDate, endDate,
      excludeAppointmentId == null ? null : String(excludeAppointmentId),
      serviceIdText, serviceName],
  );
  if (row?.max_capacity != null) {
    const maxCapacity = Math.max(1, Number(row.max_capacity) || 1);
    if (Number(row.service_overlap) >= maxCapacity) {
      // Capacity 1 is the historical single-slot business: an overlap
      // there is a scheduling conflict, as callers already handle.
      if (maxCapacity <= 1) throw slotConflictError('SCHEDULING_CONFLICT');
      throw slotConflictError('BUSINESS_CAPACITY', 'capacity_reached');
    }
  } else if (Number(row?.business_overlap) > 0) {
    // No resolved service: fail closed on any business overlap, the
    // historical conservative behavior.
    throw slotConflictError('SCHEDULING_CONFLICT');
  }
  const dailyLimit = row?.daily_booking_limit == null ? null : Number(row.daily_booking_limit);
  if (dailyLimit != null && dailyLimit > 0 && Number(row.day_count) >= dailyLimit) {
    throw slotConflictError('BUSINESS_DAILY_LIMIT', 'daily_capacity');
  }
}

/**
 * Shared pre-accept / pre-create slot validation. Returns { ok } or
 * { ok:false, code, message } so controllers can answer 409 without throwing.
 */
async function validateBookingSlot({ helperId, businessId, serviceId = null, serviceName = null, date, start, end, requestOnly = false, excludeAppointmentId = null }, db = pool) {
  if (requestOnly) return { ok: true };
  const slot = parseBookingSlot({ requested_date: date, requested_start_time: start, requested_end_time: end });
  if (!slot) {
    return { ok: false, code: 'validation_failed', message: 'Invalid date or time range' };
  }
  try {
    if (businessId) {
      await checkBusinessSlotFree(businessId, slot.startDate, slot.endDate, db, excludeAppointmentId, { serviceId, serviceName });
    } else if (helperId) {
      await checkHelperSlotFree(helperId, slot.startDate, slot.endDate, db, excludeAppointmentId);
    }
    return { ok: true, slot };
  } catch (e) {
    if (e.code === 'SCHEDULING_CONFLICT') {
      return { ok: false, code: 'slot_conflict', message: 'That time is no longer available' };
    }
    if (e.code === 'BUSINESS_CAPACITY') {
      return { ok: false, code: 'business_capacity_reached', message: 'That time is fully booked', reason: e.reason };
    }
    if (e.code === 'BUSINESS_DAILY_LIMIT') {
      return { ok: false, code: 'business_daily_limit', message: 'This business has reached its daily booking limit for that day', reason: e.reason };
    }
    if (e.code === 'HELPER_UNAVAILABLE') {
      return {
        ok: false,
        code: 'helper_unavailable',
        message: 'The helper is not available at that time',
        reason: e.reason,
      };
    }
    throw e;
  }
}

/**
 * The mutex every business_appointments writer must hold inside its
 * transaction, BEFORE any conflict check or insert. The accept path
 * (acceptBookingRequest) serializes on this per-business advisory lock while
 * the direct-create path used to serialize on the service row FOR UPDATE,
 * so a racing create+accept pair could both pass their conflict checks and
 * double-book (P3-8-F12). Both paths must take this lock first.
 */
async function lockBusinessAppointments(db, businessId) {
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `business_appointments:${businessId}`,
  ]);
}

function advisoryLockKey(booking) {
  return booking.business_id
    ? `business_appointments:${booking.business_id}`
    : `appointments:${booking.helper_id}`;
}

async function confirmOrCreateHelperAppointment(booking, helperId, { source = 'booking_accept', db = pool } = {}) {
  if (booking.appointment_id) {
    const { rows } = await db.query(
      `UPDATE appointments
          SET status = 'confirmed',
              updated_at = NOW()
        WHERE id = $1 AND helper_id = $2 AND status IN ('requested', 'confirmed')
        RETURNING *`,
      [booking.appointment_id, helperId],
    );
    return rows[0] || null;
  }

  const slot = parseBookingSlot(booking);
  if (!slot) return null;

  // Guarded: overlap + true availability (caller holds the advisory lock).
  await checkHelperSlotFree(helperId, slot.startDate, slot.endDate, db);

  const duration = Math.max(15, Math.min(480, Math.round((slot.endDate - slot.startDate) / 60000) || 60));
  const customerId = booking.customer_id || '00000000-0000-4000-8000-000000000001';

  // G-37 follow-on: the accept callers pass a provenance label
  // ('calendar_accept', 'booking_accept', 'booking_customer_accept') as
  // the appointment source, but chk_appointments_source (migration 167)
  // only allows 'user' | 'ai_chat' | 'job', so every accept rolled the
  // transaction back. The appointment is user-initiated; the accept
  // provenance itself is already recorded in the booking audit log and
  // the booking.confirmed domain event, so map unknown labels to 'user'
  // instead of failing the accept.
  const sourceValue = ['user', 'ai_chat', 'job'].includes(source) ? source : 'user';

  const { rows } = await db.query(
    `INSERT INTO appointments (
       customer_id, helper_id, job_id, service_description,
       scheduled_start_time, scheduled_end_time, estimated_duration_minutes,
       customer_notes, status, created_by_user_id,
       source, guest_name, guest_email
     ) VALUES (
       $1, $2, NULL, $3, $4, $5, $6, $7, 'confirmed', $8,
       $9, NULL, NULL
     ) RETURNING *`,
    [
      customerId,
      helperId,
      booking.service_name || 'Booked service',
      slot.startDate,
      slot.endDate,
      duration,
      [
        booking.source ? `source=${booking.source}` : null,
        booking.conversation_id ? `conversation_id=${booking.conversation_id}` : null,
        `booking_request_id=${booking.id}`,
      ]
        .filter(Boolean)
        .join(' | '),
      helperId,
      sourceValue,
    ],
  );
  const appt = rows[0];
  if (appt?.id) {
    await db.query(
      'UPDATE booking_requests SET appointment_id = $2, updated_at = NOW() WHERE id = $1',
      [booking.id, appt.id],
    );
  }
  return appt;
}

/**
 * Resolve the business service a booking refers to: explicit service_id first
 * (a business_services UUID stored as TEXT on the booking), then a
 * case-insensitive name match within the business. Returns null when no
 * active service matches; callers reject the accept cleanly instead of
 * leaving an accepted booking invisible to the business calendar
 * (business_appointments.service_id is NOT NULL).
 */
async function resolveBusinessService(booking, db, { forUpdate = false } = {}) {
  const idText = String(booking.service_id || '').trim();
  const lockClause = forUpdate ? ' FOR UPDATE' : '';
  if (idText) {
    const { rows } = await db.query(
      `SELECT id, name, base_price_cents
         FROM business_services
        WHERE id::text = $1 AND business_id = $2 AND is_active = TRUE${lockClause}`,
      [idText, booking.business_id],
    );
    if (rows[0]) return rows[0];
  }
  const name = String(booking.service_name || '').trim();
  if (name) {
    const { rows } = await db.query(
      `SELECT id, name, base_price_cents
         FROM business_services
        WHERE business_id = $1 AND is_active = TRUE AND LOWER(name) = LOWER($2)
        ORDER BY id
        LIMIT 1${lockClause}`,
      [booking.business_id, name],
    );
    if (rows[0]) return rows[0];
  }
  return null;
}

/**
 * Business booking acceptance creates a business_appointments row in the
 * business's own calendar (status confirmed, staff assigned to the accepting
 * owner), never a row in the owner's personal appointments table.
 */
async function confirmOrCreateBusinessAppointment(booking, helperId, { db = pool, service: resolvedService = null } = {}) {
  if (booking.business_appointment_id) {
    // G6R-N2 (D-2180): reusing the linked visit on accept aligns its
    // staff with the booking provider (helperId). A visit left
    // unassigned by a dispatch return, or still naming someone else,
    // must not stay split from the payee once the booking is accepted.
    const { rows: before } = await db.query(
      'SELECT staff_id FROM business_appointments WHERE id = $1 AND business_id = $2',
      [booking.business_appointment_id, booking.business_id],
    );
    const { rows } = await db.query(
      `UPDATE business_appointments
          SET status = 'confirmed', staff_id = $3,
              dispatch_status = 'confirmed', dispatch_responded_at = NOW(),
              updated_at = NOW()
        WHERE id = $1 AND business_id = $2 AND status IN ('pending', 'confirmed')
        RETURNING *`,
      [booking.business_appointment_id, booking.business_id, helperId || null],
    );
    const appt = rows[0] || null;
    if (appt && helperId && String(before[0]?.staff_id || '') !== String(helperId)) {
      await db.query(
        `INSERT INTO business_appointment_assignment_events(appointment_id,business_id,from_staff_id,to_staff_id,actor_id,source)
         VALUES($1,$2,$3,$4,$4,'accept')`,
        [appt.id, booking.business_id, before[0]?.staff_id || null, helperId],
      ).catch(() => {});
    }
    return appt;
  }

  const slot = parseBookingSlot(booking);
  if (!slot) return null;

  // Guarded: capacity/daily-limit against the same store the slot
  // engine reads (G4-4, D-2141; service resolved inside the check by
  // id/name hint so capacity is per-service).
  await checkBusinessSlotFree(booking.business_id, slot.startDate, slot.endDate, db, null, {
    serviceId: resolvedService?.id || booking.service_id,
    serviceName: booking.service_name,
  });

  // Accept already-locked service rows from the acceptance transaction. This
  // keeps the status flip, pricing, and appointment insert on one catalog
  // version instead of resolving the service twice with two potentially
  // different rows.
  const service = resolvedService || await resolveBusinessService(booking, db, { forUpdate: true });
  if (!service) {
    // business_appointments.service_id is NOT NULL: there is no safe way to
    // accept without a service, so fail the accept instead of leaving an
    // accepted booking invisible to the business calendar.
    throw businessServiceMissingError();
  }
  const basePriceCents = Number.isFinite(Number(service.base_price_cents)) ? Number(service.base_price_cents) : 0;
  const priced = await priceServiceBooking({
    businessId: booking.business_id,
    serviceId: service.id,
    basePriceCents,
    customerId: booking.customer_id || null,
    atTimeIso: slot.startDate.toISOString(),
  });

  let customerName = booking.customer_name || null;
  let customerEmail = null;
  let customerPhone = null;
  if (booking.customer_id) {
    const { rows } = await db.query(
      contactRead.encrypted ? `SELECT id, first_name, last_name, ${contactRead.project(['email','phone'])} FROM users WHERE id = $1 AND deleted_at IS NULL` : 'SELECT first_name, last_name, email, phone FROM users WHERE id = $1',
      [booking.customer_id],
    );
    const u = contactRead.hydrate(rows[0], ['email','phone']);
    if (contactRead.encrypted && !u) throw new Error('User contact read unavailable');
    if (u) {
      customerName = customerName || [u.first_name, u.last_name].filter(Boolean).join(' ') || null;
      customerEmail = u.email || null;
      customerPhone = u.phone || null;
    }
  }
  const notes = [
    booking.description,
    booking.source ? `source=${booking.source}` : null,
    booking.conversation_id ? `conversation_id=${booking.conversation_id}` : null,
    `booking_request_id=${booking.id}`,
  ]
    .filter(Boolean)
    .join(' | ');

  const { rows } = await db.query(
    `INSERT INTO business_appointments (
       business_id, service_id, staff_id, customer_id, customer_name, customer_email,
       customer_phone, customer_notes, start_time, end_time,
       base_price_cents, final_price_cents, status
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'confirmed'
     )
     RETURNING *`,
    [
      booking.business_id,
      service.id,
      helperId || null,
      booking.customer_id || null,
      customerName,
      customerEmail,
      customerPhone,
      notes || null,
      slot.startDate,
      slot.endDate,
      Number(priced.basePriceCents),
      Number(priced.adjustedPriceCents),
    ],
  );
  const appt = rows[0];
  if (appt?.id) {
    await db.query(
      'UPDATE booking_requests SET business_appointment_id = $2, updated_at = NOW() WHERE id = $1',
      [booking.id, appt.id],
    );
  }
  return appt;
}

async function confirmOrCreateAppointment(booking, helperId, opts = {}) {
  if (booking.business_id) {
    return confirmOrCreateBusinessAppointment(booking, helperId, opts);
  }
  return confirmOrCreateHelperAppointment(booking, helperId, opts);
}

async function cancelLinkedAppointment(booking, helperId, db = pool) {
  if (booking.business_appointment_id && booking.business_id) {
    const { rows } = await db.query(
      `UPDATE business_appointments
          SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND business_id = $2 AND status IN ('pending', 'confirmed', 'in_progress')
        RETURNING *`,
      [booking.business_appointment_id, booking.business_id],
    );
    return rows[0] || null;
  }
  if (!booking.appointment_id) return null;
  const { rows } = await db.query(
    `UPDATE appointments
        SET status = 'cancelled', updated_at = NOW()
      WHERE id = $1 AND helper_id = $2 AND status IN ('requested', 'confirmed')
      RETURNING *`,
    [booking.appointment_id, helperId],
  );
  return rows[0] || null;
}

// Audit M11: never rewrite a linked appointment into a window that now
// overlaps another live appointment. Throws a 409 conflict error.
async function assertBusinessAppointmentWindowFree(db, appointmentId, businessId, startDate, endDate) {
  const { rows: [appt] } = await db.query(
    `SELECT service_id, staff_id FROM business_appointments
      WHERE id = $1 AND business_id = $2`,
    [appointmentId, businessId],
  );
  if (!appt) return;
  const { rows } = await db.query(
    `SELECT id FROM business_appointments
      WHERE business_id = $1 AND id <> $2 AND status NOT IN ('cancelled', 'no_show')
        AND start_time < $4 AND end_time > $3
        AND (service_id = $5 OR (staff_id IS NOT NULL AND staff_id = $6))
      LIMIT 1`,
    [businessId, appointmentId, startDate, endDate, appt.service_id, appt.staff_id],
  );
  if (rows.length) {
    const err = new Error('Proposed time conflicts with another appointment');
    err.code = 'appointment_conflict';
    err.status = 409;
    throw err;
  }
}

async function assertHelperAppointmentWindowFree(db, appointmentId, helperId, startDate, endDate) {
  if (!helperId) return;
  const { rows } = await db.query(
    `SELECT id FROM appointments
      WHERE helper_id = $1 AND id <> $2 AND status IN ('requested', 'confirmed', 'in_progress')
        AND scheduled_start_time < $4 AND scheduled_end_time > $3
      LIMIT 1`,
    [helperId, appointmentId, startDate, endDate],
  );
  if (rows.length) {
    const err = new Error('Proposed time conflicts with another appointment');
    err.code = 'appointment_conflict';
    err.status = 409;
    throw err;
  }
}

async function syncAppointmentTimes(booking, date, start, end, db = pool) {
  const startDate = new Date(`${date}T${start}:00`);
  const endDate = new Date(`${date}T${end}:00`);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
    return null;
  }
  if (booking.business_appointment_id && booking.business_id) {
    await assertBusinessAppointmentWindowFree(
      db, booking.business_appointment_id, booking.business_id, startDate, endDate,
    );
    const { rows } = await db.query(
      `UPDATE business_appointments
          SET start_time = $2,
              end_time = $3,
              updated_at = NOW()
        WHERE id = $1 AND business_id = $4 AND status IN ('pending', 'confirmed')
        RETURNING *`,
      [booking.business_appointment_id, startDate, endDate, booking.business_id],
    );
    return rows[0] || null;
  }
  if (!booking.appointment_id) return null;
  await assertHelperAppointmentWindowFree(
    db, booking.appointment_id, booking.helper_id, startDate, endDate,
  );
  const duration = Math.max(15, Math.min(480, Math.round((endDate - startDate) / 60000) || 60));
  const { rows } = await db.query(
    `UPDATE appointments
        SET scheduled_start_time = $2,
            scheduled_end_time = $3,
            estimated_duration_minutes = $4,
            updated_at = NOW()
      WHERE id = $1 AND status IN ('requested', 'confirmed')
      RETURNING *`,
    [booking.appointment_id, startDate, endDate, duration],
  );
  return rows[0] || null;
}

/**
 * Active owner + members for a business (for user-room fanout without spam).
 * Dedupes ids; caller should exclude already-notified helper/customer.
 */
async function listBusinessMemberUserIds(businessId) {
  if (!businessId) return [];
  const { rows } = await pool
    .query(
      `SELECT b.user_id AS id
         FROM businesses b
        WHERE b.id = $1 AND b.is_active = TRUE AND b.user_id IS NOT NULL
       UNION
       SELECT bm.member_id AS id
         FROM business_members bm
         JOIN businesses b ON b.id = bm.business_id AND b.is_active = TRUE
        WHERE bm.business_id = $1
          AND bm.status = 'active'
          AND bm.member_id IS NOT NULL`,
      [businessId],
    )
    .catch(() => ({ rows: [] }));
  return [...new Set(rows.map((r) => r.id).filter(Boolean).map(String))];
}

function emitToUserRooms(userId, event, payload) {
  if (!userId) return;
  socketService.broadcastToUser(userId, 'booking:updated', payload);
  socketService.broadcastToUser(userId, 'booking:chat_updated', payload);
  if (event === 'requested') {
    socketService.broadcastToUser(userId, 'booking:new', payload);
  }
}

async function emitBookingEvent({ booking, event, actorId = null }) {
  const card = toPublicBookingRequestCard(booking);
  if (!card) return;
  const payload = {
    bookingId: card.id,
    status: card.status,
    booking: card,
    event,
    actorId,
    conversationId: booking.conversation_id || null,
    guestSessionId: booking.guest_session_id || null,
    businessId: booking.business_id || null,
  };
  try {
    const notified = new Set();
    if (booking.helper_id) {
      emitToUserRooms(booking.helper_id, event, payload);
      notified.add(String(booking.helper_id));
    }
    if (booking.customer_id) {
      emitToUserRooms(booking.customer_id, event, payload);
      notified.add(String(booking.customer_id));
    }
    if (booking.conversation_id && typeof socketService.broadcastToConversation === 'function') {
      socketService.broadcastToConversation(booking.conversation_id, 'booking:chat_updated', payload);
    }
    if (booking.guest_session_id) {
      try {
        socketService.io?.to?.(`guest_session_${booking.guest_session_id}`)?.emit?.(
          'booking:chat_updated',
          payload,
        );
      } catch {
        /* optional */
      }
    }
    // Business-scoped bookings: room + member user rooms (skip helper/customer already notified).
    if (booking.business_id) {
      if (typeof socketService.broadcastToBusinessCalendar === 'function') {
        socketService.broadcastToBusinessCalendar(booking.business_id, 'booking:updated', payload);
        socketService.broadcastToBusinessCalendar(booking.business_id, 'booking:chat_updated', payload);
        if (event === 'requested') {
          socketService.broadcastToBusinessCalendar(booking.business_id, 'booking:new', payload);
        }
      }
      // F-12: the member fan-out reaches only members who can see the whole
      // business calendar, and carries identifiers only (the card holds
      // customer details); they refetch through the calendar API.
      const memberIds = await listBusinessMemberUserIds(booking.business_id);
      const idPayload = {
        bookingId: payload.bookingId,
        status: payload.status,
        event,
        actorId,
        conversationId: payload.conversationId,
        businessId: payload.businessId,
      };
      for (const mid of memberIds) {
        if (notified.has(String(mid))) continue;
        const allowed = typeof socketService.userHasBusinessPermission === 'function'
          ? await socketService.userHasBusinessPermission(
            booking.business_id, mid, ['calendar.view_all', 'calendar.manage_all'],
          )
          : false;
        if (!allowed) continue;
        emitToUserRooms(mid, event, idPayload);
        notified.add(String(mid));
      }
    }
  } catch (e) {
    logger.warn('[bookingLifecycle] emit failed', { error: e.message });
  }
}

/**
 * G5-R2 (slice B, D-1831): approved time-off check for a booking slot.
 * Runs fitFor for the booking's requested slot; returns the fit (or null
 * when the booking has no agreed slot yet, e.g. request-only). Callers fail
 * closed on fit.time_off unless an explicit override was passed.
 */
async function bookingTimeOffFit(db, booking, memberId) {
  const slot = parseBookingSlot(booking);
  if (!slot || !booking.business_id) return null;
  const { fitFor } = require('./businessOwner/teamCommon');
  const [fit] = await fitFor(db, booking.business_id, [memberId], {
    start_time: slot.startDate,
    end_time: slot.endDate,
    service_id: booking.service_id || null,
    id: '',
  });
  return fit || null;
}
function timeOffError() {
  const err = new Error('Member is on approved time off for this booking');
  err.code = 'on_time_off';
  err.status = 409;
  return err;
}

/**
 * Provider accept: pending customer request → accepted + appointment confirm/create.
 *
 * Refuses stale (lapsed-window) and already auto-posted bookings, and
 * request-only bookings with no agreed time yet (the provider must
 * counter-propose a time first). Runs inside one transaction holding a
 * helper- or business-scoped advisory lock. The slot is conflict-checked
 * BEFORE the status flip, so two requests racing for the same time cannot
 * both confirm: the loser gets a 409 and its booking stays untouched.
 */
async function acceptBookingRequest({ booking, actorId, actorType = 'helper', appointmentSource = 'booking_accept', overrideTimeOff = false }) {
  if (canCustomerRespond(booking).ok || booking.counter_status==='pending') throw slotConflictError('awaiting_customer','The customer must review and accept the proposed time');
  const gate = canProviderRespond(booking);
  if (!gate.ok) {
    const err = new Error(gate.reason || 'invalid_status');
    err.code = gate.reason || 'invalid_status';
    err.status = 409;
    throw err;
  }
  if (booking.converted_to_job_id) {
    const err = new Error('This request was already published as a public job');
    err.code = 'already_posted';
    err.status = 409;
    throw err;
  }
  // The window lapsed before the accept: transition the row (honoring the
  // customer's auto-post fallback) and refuse instead of resurrecting it.
  if (isStalePending(booking)) {
    await expireIfStale(booking);
    throw expiredError();
  }
  const oldStatus = booking.status;

  let outcome;
  try {
    outcome = await withTransaction(
      pool,
      async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [advisoryLockKey(booking)]);

      const { rows: currentRows } = await client.query('SELECT * FROM booking_requests WHERE id = $1', [booking.id]);
      const current = currentRows[0];
      if (!current) {
        const err = new Error('Booking request not found');
        err.code = 'not_found';
        err.status = 404;
        throw err;
      }
      // Re-check staleness inside the lock: the window may have lapsed
      // between the pre-check and the re-read.
      if (isStalePending(current)) {
        throw expiredError();
      }
      if (canCustomerRespond(current).ok || current.counter_status==='pending') throw slotConflictError('awaiting_customer','The customer must review and accept the proposed time');
      const gate2 = canProviderRespond(current);
      if (!gate2.ok) {
        const err = new Error(gate2.reason || 'invalid_status');
        err.code = gate2.reason || 'invalid_status';
        err.status = 409;
        throw err;
      }
      if (current.converted_to_job_id) {
        const err = new Error('This request was already published as a public job');
        err.code = 'already_posted';
        err.status = 409;
        throw err;
      }

      // A concrete time must be agreed before accepting: request-only
      // bookings get their time via a counter-proposal first.
      const slot = parseBookingSlot(current);
      if (!slot) {
        throw slotConflictError(
          'time_required',
          'An agreed time is required before accepting. Propose a time first.',
        );
      }

      // Conflict pre-check before flipping status: a double-booked slot fails
      // the accept cleanly instead of accepting without an appointment. The
      // booking's own already-linked appointment is excluded so it never
      // conflicts with itself. Business bookings also resolve their service
      // up front: without an active service no business appointment can be
      // created (service_id is NOT NULL), so the accept must fail here.
      let lockedService = null;
      if (current.business_id) {
        await checkBusinessSlotFree(
          current.business_id,
          slot.startDate,
          slot.endDate,
          client,
          current.business_appointment_id,
          { serviceId: current.service_id, serviceName: current.service_name },
        );
        lockedService = await resolveBusinessService(current, client, { forUpdate: true });
        if (!lockedService) throw businessServiceMissingError();
      } else {
        await checkHelperSlotFree(
          current.helper_id,
          slot.startDate,
          slot.endDate,
          client,
          current.appointment_id,
        );
      }

      // G5-R2 (D-1831): a dispatched member on approved time-off cannot
      // confirm the dispatch by accepting, unless an explicit override was
      // passed (recorded in the audit log below). Non-dispatched accepts
      // are untouched: nobody was dispatched and the manager gate already
      // decided. Request-only bookings have no slot and never reach here.
      let timeOffOverride = false;
      if (current.business_id && current.dispatch_status === 'pending' && current.helper_id) {
        const fit = await bookingTimeOffFit(client, current, current.helper_id);
        if (fit?.time_off) {
          if (!overrideTimeOff) throw timeOffError();
          timeOffOverride = true;
        }
      }

      const { rows } = await client.query(
        `UPDATE booking_requests
            SET status = 'accepted',
                accepted_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP,
                helper_response_reason = NULL,
                -- G5-11 (260): accepting confirms a pending dispatch.
                dispatch_status = CASE WHEN dispatch_status = 'pending' THEN 'confirmed' ELSE dispatch_status END,
                counter_status = CASE
                  WHEN counter_status = 'pending' THEN 'accepted'
                  ELSE counter_status
                END
          WHERE id = $1 AND status = ANY($2::text[])
          RETURNING *`,
        [current.id, PROVIDER_RESPOND_STATUSES],
      );
      if (!rows[0]) {
        const err = new Error('Booking is no longer pending');
        err.code = 'invalid_status';
        err.status = 409;
        throw err;
      }
      const updated = rows[0];
      // The appointment is the point of the accept: it must be confirmed or
      // created, never silently skipped. Any failure here (thrown or a null
      // return) fails the accept loudly so the booking stays pending and the
      // provider can retry, instead of leaving an accepted booking with no
      // appointment.
      const appointment = await confirmOrCreateAppointment(updated, updated.helper_id, {
        source: appointmentSource,
        db: client,
        service: lockedService,
      });
      if (!appointment?.id) {
        const err = new Error('The appointment could not be created for this booking. Please try accepting again.');
        err.code = 'appointment_failed';
        err.status = 500;
        throw err;
      }
      await logAudit(updated.id, 'accepted', actorId, actorType, oldStatus, 'accepted', client);
      if (timeOffOverride) await logAudit(updated.id, 'accept_time_off_override', actorId, actorType, oldStatus, 'accepted', client);
      // Mirror the DB link the confirm step wrote (business or helper side).
      const linked = {
        ...updated,
        appointment_id: updated.business_id ? updated.appointment_id : appointment.id,
        business_appointment_id: updated.business_id ? appointment.id : updated.business_appointment_id,
      };
      if (actorId) {
        const { emitDomainEvent, serviceEventProps } = require('../growth/emit');
        await emitDomainEvent(client, 'booking.confirmed', serviceEventProps(updated), { userId: actorId });
      }
      return { booking: linked, appointment };
    },
    'acceptBookingRequest',
  );
  } catch (e) {
    // The window lapsed between the pre-check and the re-read: the
    // transaction rolled back, so transition the row here (honoring the
    // customer's auto-post fallback) instead of leaving it pending.
    if (e.code === 'expired') {
      await expireIfStale(booking);
    }
    throw e;
  }

  await emitBookingEvent({ booking: outcome.booking, event: 'accepted', actorId });
  return outcome;
}

/**
 * G5-R3 (slice B, D-1837): return a dispatched booking to the queue. The
 * request stays pending with no provider, the linked appointment (if any)
 * is unassigned rather than cancelled, and the manager hears about it from
 * the controller. Only a pending dispatch can be returned.
 */
async function returnDispatchToQueue({ booking, actorId, actorType = 'helper', reason = null }) {
  if (booking.status !== 'pending' || booking.dispatch_status !== 'pending' || !booking.helper_id) {
    const err = new Error('Only a pending dispatched booking can be returned to the queue');
    err.code = 'invalid_status';
    err.status = 409;
    throw err;
  }
  if (isStalePending(booking)) {
    await expireIfStale(booking);
    throw expiredError();
  }
  const previousHelperId = booking.helper_id;
  const note = reason ? String(reason).trim().slice(0, 500) : null;
  const updated = await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `UPDATE booking_requests
          SET helper_id = NULL, dispatch_status = NULL, dispatched_at = NULL,
              helper_response_reason = $2, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND status = 'pending' AND dispatch_status = 'pending'
        RETURNING *`,
      [booking.id, note],
    );
    if (!rows[0]) {
      const err = new Error('Booking is no longer pending');
      err.code = 'invalid_status';
      err.status = 409;
      throw err;
    }
    // The visit itself survives: a linked business appointment goes back to
    // unassigned (its dispatch cleared) instead of being cancelled, and a
    // linked helper appointment is unassigned the same way.
    if (booking.business_appointment_id) {
      await client.query(
        `UPDATE business_appointments SET staff_id = NULL, dispatch_status = NULL, dispatch_responded_at = NULL, updated_at = NOW()
          WHERE id = $1 AND staff_id = $2 AND status IN ('pending','confirmed')`,
        [booking.business_appointment_id, previousHelperId],
      );
    }
    if (booking.appointment_id) {
      await client.query(
        `UPDATE appointments SET helper_id = NULL, updated_at = NOW()
          WHERE id = $1 AND helper_id = $2 AND status = 'requested'`,
        [booking.appointment_id, previousHelperId],
      );
    }
    await logAudit(booking.id, 'dispatch_returned', actorId, actorType, 'pending', 'pending', client);
    return rows[0];
  }, 'booking_dispatch_return');
  await emitBookingEvent({ booking: updated, event: 'dispatch_returned', actorId });
  return { booking: updated, previousHelperId };
}

/**
 * Decline: pending | counter_proposed → declined; cancel linked appointment.
 * G5-R3 (D-1837): declining a DISPATCHED booking returns it to the queue
 * instead (same path as returnDispatchToQueue, flagged `returned`), so the
 * customer's request survives a member who cannot do the work. Declining a
 * non-dispatched request keeps the existing decline semantics.
 */
async function declineBookingRequest({ booking, actorId, actorType = 'helper', reason = null }) {
  const gate = canProviderRespond(booking);
  if (!gate.ok) {
    const err = new Error(gate.reason || 'invalid_status');
    err.code = gate.reason || 'invalid_status';
    err.status = 409;
    throw err;
  }
  if (isStalePending(booking)) {
    await expireIfStale(booking);
    throw expiredError();
  }
  if (booking.dispatch_status === 'pending' && booking.helper_id) {
    const returned = await returnDispatchToQueue({ booking, actorId, actorType, reason });
    return { booking: returned.booking, returned: true, previousHelperId: returned.previousHelperId };
  }
  const oldStatus = booking.status;
  const note = reason ? String(reason).trim().slice(0, 500) : null;
  const { rows } = await pool.query(
    `UPDATE booking_requests
        SET status = 'declined',
            declined_at = CURRENT_TIMESTAMP,
            helper_response_reason = $2,
            updated_at = CURRENT_TIMESTAMP,
            counter_status = CASE
              WHEN counter_status = 'pending' THEN 'declined'
              ELSE counter_status
            END
      WHERE id = $1 AND status = ANY($3::text[])
      RETURNING *`,
    [booking.id, note, PROVIDER_RESPOND_STATUSES],
  );
  if (!rows[0]) {
    const err = new Error('Booking is no longer pending');
    err.code = 'invalid_status';
    err.status = 409;
    throw err;
  }
  const updated = rows[0];
  try {
    await cancelLinkedAppointment(updated, updated.helper_id);
  } catch (e) {
    logger.warn('[bookingLifecycle] appointment cancel failed', { error: e.message });
  }
  await logAudit(updated.id, 'declined', actorId, actorType, oldStatus, 'declined');
  await emitBookingEvent({ booking: updated, event: 'declined', actorId });
  return { booking: updated };
}

/**
 * Provider propose different time → counter_proposed (+ legacy counter_* sync).
 */
async function proposeBookingTime({ booking, actorId, actorType = 'helper', date, start, end, note = null }) {
  const gate = canProviderRespond(booking);
  if (!gate.ok) {
    const err = new Error(gate.reason || 'invalid_status');
    err.code = gate.reason || 'invalid_status';
    err.status = 409;
    throw err;
  }
  if (isStalePending(booking)) {
    await expireIfStale(booking);
    throw expiredError();
  }
  const d = normalizeDate(date);
  const s = normalizeClock(start);
  const e = normalizeClock(end);
  if (!d || !s || !e) {
    const err = new Error('requestedDate, start, and end are required');
    err.code = 'validation_failed';
    err.status = 400;
    throw err;
  }
  if (s >= e) {
    const err = new Error('End time must be after start time');
    err.code = 'validation_failed';
    err.status = 400;
    throw err;
  }
  // A counter-proposal is a concrete commitment: it must be in the future and
  // the proposed time must actually be free (schedule, blocks, appointments).
  const nowLocal = new Date();
  const todayStr = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(
    nowLocal.getDate(),
  ).padStart(2, '0')}`;
  if (d < todayStr) {
    const err = new Error('Cannot propose a time in the past');
    err.code = 'validation_failed';
    err.status = 400;
    throw err;
  }
  const startSql=s.length===5?`${s}:00`:s;
  const endSql=e.length===5?`${e}:00`:e;
  const noteClean=note?String(note).trim().slice(0,500):null;
  const updated=await withTransaction(pool,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[advisoryLockKey(booking)]);
    const {rows:[current]}=await client.query('SELECT * FROM booking_requests WHERE id=$1 FOR UPDATE',[booking.id]);
    if(!current||!PROVIDER_RESPOND_STATUSES.includes(current.status)||isStalePending(current)||
       current.helper_id!==booking.helper_id||current.business_id!==booking.business_id){
      throw slotConflictError('invalid_status','Booking changed or expired');
    }
    const slotCheck=await validateBookingSlot({helperId:current.helper_id,businessId:current.business_id,
      serviceId:current.service_id,serviceName:current.service_name,date:d,start:s,end:e,
      excludeAppointmentId:current.business_appointment_id||current.appointment_id},client);
    if(!slotCheck.ok)throw slotConflictError(slotCheck.code||'slot_conflict',slotCheck.message||'Proposed time is not available');
    const {rows:[changed]}=await client.query(`UPDATE booking_requests
      SET requested_date=$2,requested_start_time=$3,requested_end_time=$4,status='counter_proposed',
          helper_response_reason=$5,counter_proposed_at=GREATEST(date_trunc('milliseconds',clock_timestamp()),date_trunc('milliseconds',COALESCE(counter_proposed_at,updated_at,created_at))+interval '1 millisecond'),counter_date=$2,
          counter_start_time=$3,counter_end_time=$4,counter_message=$5,counter_status='pending',updated_at=CURRENT_TIMESTAMP
      WHERE id=$1 AND status=ANY($6::text[]) RETURNING *`,
      [current.id,d,startSql,endSql,noteClean,PROVIDER_RESPOND_STATUSES]);
    if(!changed)throw slotConflictError('invalid_status','Booking is no longer pending');
    if(changed.appointment_id||changed.business_appointment_id){
      const appt=await syncAppointmentTimes(changed,d,s,e,client);
      if(!appt)throw slotConflictError('slot_conflict','Linked appointment changed');
    }
    await logAudit(changed.id,'counter_proposed',actorId,actorType,current.status,changed.status,client);
    return changed;
  },'propose_booking_time');
  await emitBookingEvent({ booking: updated, event: 'counter_proposed', actorId });
  return { booking: updated };
}

/**
 * Customer accepts provider-proposed time (status must be counter_proposed,
 * or legacy counter_status=pending). Same transactional conflict protection as
 * provider accept: advisory lock + pre-check before the status flip.
 */
async function customerAcceptBookingRequest({
  booking,
  actorId,
  actorType = 'customer',
  appointmentSource = 'booking_customer_accept', expectedCounterProposedAt = null,
}) {
  const isCanonical = toChatStatus(booking.status) === 'counter_proposed';
  const isLegacy = isLegacyCounter(booking);
  if (!isCanonical && !isLegacy) {
    const gate = canCustomerRespond(booking);
    const err = new Error(gate.reason || 'invalid_status');
    err.code = gate.reason || 'invalid_status';
    err.status = 409;
    throw err;
  }

  const reviewedRevision=counterProposalRevision(booking);
  if(!expectedCounterProposedAt || !reviewedRevision || new Date(expectedCounterProposedAt).getTime()!==new Date(reviewedRevision).getTime())
    throw slotConflictError('proposal_changed','The proposed time changed or has not been reviewed; reload and review it again');
  const oldStatus = booking.status;

  let outcome;
  try {
    outcome = await withTransaction(
      pool,
      async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [advisoryLockKey(booking)]);

      const {rows:[current]}=await client.query('SELECT * FROM booking_requests WHERE id=$1 FOR UPDATE',[booking.id]);
      if (!current || String(current.customer_id)!==String(booking.customer_id) ||
          !['counter_proposed','pending'].includes(current.status) ||
          (current.status==='pending'&&current.counter_status!=='pending') ||
          counterProposalRevision(current)!==reviewedRevision)
        throw slotConflictError('proposal_changed','The proposed time changed; review it again');
      let working = current;
      // Legacy: apply counter_* into requested_* first
      if (current.status==='pending' && current.counter_date) {
        const { rows: migrated } = await client.query(
          `UPDATE booking_requests
              SET requested_date = counter_date,
                  requested_start_time = counter_start_time,
                  requested_end_time = counter_end_time,
                  status = 'counter_proposed',
                  updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND status='pending' AND counter_status = 'pending'
            RETURNING *`,
          [booking.id],
        );
        working = migrated[0] || booking;
      }

      // Re-check staleness inside the lock: the window may have lapsed while
      // the counter-proposal sat unanswered.
      if (isStalePending(working)) {
        throw expiredError();
      }

      // The customer accepts a concrete proposed time; without one there is
      // nothing to accept.
      const slot = parseBookingSlot(working);
      if (!slot) {
        throw slotConflictError(
          'time_required',
          'No proposed time is available to accept.',
        );
      }
      if (working.business_id) {
        await checkBusinessSlotFree(
          working.business_id,
          slot.startDate,
          slot.endDate,
          client,
          working.business_appointment_id,
          { serviceId: working.service_id, serviceName: working.service_name },
        );
        const service = await resolveBusinessService(working, client);
        if (!service) throw businessServiceMissingError();
      } else {
        await checkHelperSlotFree(
          working.helper_id,
          slot.startDate,
          slot.endDate,
          client,
          working.appointment_id,
        );
      }

      const { rows } = await client.query(
        `UPDATE booking_requests
            SET status = 'accepted',
                accepted_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP,
                -- G5-11 (260): accepting confirms a pending dispatch.
                dispatch_status = CASE WHEN dispatch_status = 'pending' THEN 'confirmed' ELSE dispatch_status END,
                counter_status = 'accepted'
          WHERE id = $1 AND status = 'counter_proposed'
          RETURNING *`,
        [working.id],
      );
      if (!rows[0]) {
        const err = new Error('Booking is no longer counter-proposed');
        err.code = 'invalid_status';
        err.status = 409;
        throw err;
      }
      const updated = rows[0];
      // Same fail-loud rule as the provider accept: the appointment must be
      // confirmed or created, never silently skipped.
      const appointment = await confirmOrCreateAppointment(updated, updated.helper_id, {
        source: appointmentSource,
        db: client,
      });
      if (!appointment?.id) {
        const err = new Error('The appointment could not be created for this booking. Please try accepting again.');
        err.code = 'appointment_failed';
        err.status = 500;
        throw err;
      }
      await logAudit(updated.id, 'accepted', actorId, actorType, oldStatus, 'accepted', client);
      const linked = {
        ...updated,
        appointment_id: updated.business_id ? updated.appointment_id : appointment.id,
        business_appointment_id: updated.business_id ? appointment.id : updated.business_appointment_id,
      };
      if (actorId) {
        const { emitDomainEvent, serviceEventProps } = require('../growth/emit');
        await emitDomainEvent(client, 'booking.confirmed', serviceEventProps(updated), { userId: actorId });
      }
      return { booking: linked, appointment };
    },
    'customerAcceptBookingRequest',
  );
  } catch (e) {
    // Same stale-window race as provider accept: transition the row after
    // rollback instead of leaving it pending.
    if (e.code === 'expired') {
      await expireIfStale(booking);
    }
    throw e;
  }

  await emitBookingEvent({ booking: outcome.booking, event: 'accepted', actorId });
  return outcome;
}

async function customerDeclineBookingRequest({ booking, actorId, actorType = 'customer', reason = null, expectedCounterProposedAt = null }) {
  const isCanonical = toChatStatus(booking.status) === 'counter_proposed';
  const isLegacy = isLegacyCounter(booking);
  if (!isCanonical && !isLegacy) {
    const gate = canCustomerRespond(booking);
    const err = new Error(gate.reason || 'invalid_status');
    err.code = gate.reason || 'invalid_status';
    err.status = 409;
    throw err;
  }
  if(isStalePending(booking)){await expireIfStale(booking);throw expiredError();}
  const reviewedRevision=counterProposalRevision(booking);
  if(!expectedCounterProposedAt || !reviewedRevision || new Date(expectedCounterProposedAt).getTime()!==new Date(reviewedRevision).getTime())
    throw slotConflictError('proposal_changed','The proposed time changed; review it again');
  const oldStatus = booking.status;
  const note = reason ? String(reason).trim().slice(0, 500) : null;
  const { rows } = await withTransaction(pool,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[advisoryLockKey(booking)]);
    const {rows:[current]}=await client.query('SELECT * FROM booking_requests WHERE id=$1 FOR UPDATE',[booking.id]);
    if(!current || String(current.customer_id)!==String(booking.customer_id) || counterProposalRevision(current)!==reviewedRevision)
      throw slotConflictError('proposal_changed','The proposed time changed; review it again');
    return client.query(
    `UPDATE booking_requests
        SET status = 'declined',
            declined_at = CURRENT_TIMESTAMP,
            helper_response_reason = COALESCE($2, helper_response_reason),
            updated_at = CURRENT_TIMESTAMP,
            counter_status = 'declined'
      WHERE id = $1 AND (status = 'counter_proposed' OR (status='pending' AND counter_status = 'pending'))
        AND (expires_at IS NULL OR expires_at>NOW())
      RETURNING *`,
    [booking.id, note],
    );
  },'customer_decline_booking_review');
  if (!rows[0]) {
    const err = new Error('Booking is no longer counter-proposed');
    err.code = 'invalid_status';
    err.status = 409;
    throw err;
  }
  const updated = rows[0];
  try {
    await cancelLinkedAppointment(updated, updated.helper_id);
  } catch (e) {
    logger.warn('[bookingLifecycle] customer-decline appointment cancel failed', { error: e.message });
  }
  await logAudit(updated.id, 'declined', actorId, actorType, oldStatus, 'declined');
  await emitBookingEvent({ booking: updated, event: 'declined', actorId });
  return { booking: updated };
}

/**
 * G-30: customer / verified guest cancels their own booking request.
 * Mirrors the signed-in cancel in bookingController.cancelBookingRequest:
 * pending | counter_proposed → cancelled, accepted → accepted_cancelled,
 * with the linked appointment cancelled. Deposit settlement and the
 * helper notification live in the chat controller, next to the other
 * customer-side chat actions.
 */
async function customerCancelBookingRequest({ booking, actorId, actorType = 'customer', reason = null }) {
  const status = toChatStatus(booking.status);
  const cancellable = status === 'pending' || status === 'counter_proposed' || status === 'accepted';
  if (!cancellable) {
    const err = new Error(`Cannot cancel a ${booking.status} booking request`);
    err.code = 'invalid_status';
    err.status = 409;
    throw err;
  }
  if (isStalePending(booking)) {
    await expireIfStale(booking);
    throw expiredError();
  }
  const oldStatus = booking.status;
  const nextStatus = status === 'accepted' ? 'accepted_cancelled' : 'cancelled';
  const note = reason ? String(reason).trim().slice(0, 500) : null;
  const { rows } = await pool.query(
    `UPDATE booking_requests
        SET status = $2,
            helper_response_reason = COALESCE($3, helper_response_reason),
            updated_at = CURRENT_TIMESTAMP,
            counter_status = CASE
              WHEN counter_status = 'pending' THEN NULL
              ELSE counter_status
            END
      WHERE id = $1 AND status = ANY($4::text[])
      RETURNING *`,
    [booking.id, nextStatus, note, ['pending', 'counter_proposed', 'accepted']],
  );
  if (!rows[0]) {
    const err = new Error('Booking is no longer cancellable');
    err.code = 'invalid_status';
    err.status = 409;
    throw err;
  }
  const updated = rows[0];
  if (nextStatus === 'accepted_cancelled') {
    try {
      await cancelLinkedAppointment(updated, updated.helper_id);
    } catch (e) {
      logger.warn('[bookingLifecycle] customer-cancel appointment cancel failed', { error: e.message });
    }
  }
  await logAudit(updated.id, nextStatus, actorId, actorType, oldStatus, nextStatus);
  await emitBookingEvent({ booking: updated, event: 'cancelled', actorId });
  return { booking: updated };
}

/**
 * Group 1, item 14 — booking-level reschedule proposals.
 *
 * An accepted booking's time window moves ONLY when the other party
 * accepts a proposal. The proposal is a row in
 * booking_reschedule_proposals, not a mutation: proposing never touches
 * booking_requests.requested_date / requested_start_time /
 * requested_end_time or the linked appointment, and a declined proposal
 * leaves the booking exactly as it was. Deposits, pricing, and the
 * cancellation rules are untouched by a pending proposal; no money
 * moves anywhere in this flow.
 *
 * Scope: accepted bookings only. Pending bookings already negotiate
 * time through the provider counter-propose path, and
 * cancelled/declined/expired bookings have no window left to move.
 * Either party (the booker, or the provider via isBookingManagerForBooking)
 * may propose; only the OTHER party may respond. A new proposal
 * supersedes any pending one so there is ever at most one live proposal
 * per booking. Acceptance re-validates the slot inside the same
 * transaction that moves the window (advisory lock + own-appointment
 * exclusion, mirroring acceptBookingRequest), so two racing accepts
 * cannot double-book.
 */
function rescheduleProposalShape(row) {
  if (!row) return null;
  return {
    id: row.id,
    bookingId: row.booking_id,
    proposedBy: row.proposed_by,
    proposedByRole: row.proposed_by_role,
    proposedDate: row.proposed_date instanceof Date
      ? row.proposed_date.toISOString().slice(0, 10)
      : String(row.proposed_date || '').slice(0, 10),
    proposedStartTime: String(row.proposed_start_time || '').slice(0, 5),
    proposedEndTime: String(row.proposed_end_time || '').slice(0, 5),
    message: row.message || null,
    status: row.status,
    decidedBy: row.decided_by || null,
    decidedAt: row.decided_at || null,
    createdAt: row.created_at || null,
  };
}

function validateRescheduleWindow(date, start, end) {
  const d = normalizeDate(date);
  const s = normalizeClock(start);
  const e = normalizeClock(end);
  if (!d || !s || !e) {
    const err = new Error('proposed_date, proposed_start_time, and proposed_end_time are required');
    err.code = 'validation_failed';
    err.status = 400;
    throw err;
  }
  if (s >= e) {
    const err = new Error('End time must be after start time');
    err.code = 'validation_failed';
    err.status = 400;
    throw err;
  }
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (d < todayStr) {
    const err = new Error('Cannot propose a time in the past');
    err.code = 'validation_failed';
    err.status = 400;
    throw err;
  }
  return { date: d, start: s, end: e };
}

async function proposeBookingReschedule({ booking, actorId, actorType = 'customer', date, start, end, note = null }) {
  if (!booking || toChatStatus(booking.status) !== 'accepted') {
    const err = new Error('Only an accepted booking can be rescheduled');
    err.code = 'invalid_status';
    err.status = 409;
    throw err;
  }
  const window = validateRescheduleWindow(date, start, end);
  const ownAppointmentId = booking.business_appointment_id || booking.appointment_id || null;
  const slotCheck = await validateBookingSlot({
    helperId: booking.helper_id,
    businessId: booking.business_id,
    date: window.date,
    start: window.start,
    end: window.end,
    excludeAppointmentId: ownAppointmentId,
  });
  if (!slotCheck.ok) {
    const err = new Error(slotCheck.message || 'Proposed time is not available');
    err.code = slotCheck.code || 'slot_conflict';
    err.status = 409;
    throw err;
  }
  const noteClean = note ? String(note).trim().slice(0, 500) : null;
  const startSql = window.start.length === 5 ? `${window.start}:00` : window.start;
  const endSql = window.end.length === 5 ? `${window.end}:00` : window.end;
  const { rows } = await pool.query(
    `WITH superseded AS (
       UPDATE booking_reschedule_proposals
          SET status = 'superseded', updated_at = NOW()
        WHERE booking_id = $1 AND status = 'pending'
    )
    INSERT INTO booking_reschedule_proposals
      (booking_id, proposed_by, proposed_by_role, proposed_date,
       proposed_start_time, proposed_end_time, message)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    RETURNING *`,
    [booking.id, actorId, actorType, window.date, startSql, endSql, noteClean],
  );
  const proposal = rescheduleProposalShape(rows[0]);
  await logAudit(booking.id, 'reschedule_proposed', actorId, actorType, booking.status, booking.status);
  return { booking, proposal };
}

async function respondToBookingReschedule({ booking, proposalId, actorId, action }) {
  if (!['accept', 'decline'].includes(action)) {
    const err = new Error('action must be accept or decline');
    err.code = 'validation_failed';
    err.status = 400;
    throw err;
  }
  const outcome = await withTransaction(
    pool,
    async (client) => {
      const { rows: currentRows } = await client.query(
        'SELECT * FROM booking_requests WHERE id = $1 FOR UPDATE',
        [booking.id],
      );
      const current = currentRows[0];
      if (!current) {
        const err = new Error('Booking request not found');
        err.code = 'not_found';
        err.status = 404;
        throw err;
      }
      if (toChatStatus(current.status) !== 'accepted') {
        const err = new Error('Only an accepted booking can be rescheduled');
        err.code = 'invalid_status';
        err.status = 409;
        throw err;
      }
      const { rows: proposalRows } = await client.query(
        `SELECT * FROM booking_reschedule_proposals
          WHERE id = $1 AND booking_id = $2 AND status = 'pending'
          FOR UPDATE`,
        [proposalId, booking.id],
      );
      const proposalRow = proposalRows[0];
      if (!proposalRow) {
        const err = new Error('Reschedule proposal not found or already handled');
        err.code = 'not_found';
        err.status = 404;
        throw err;
      }
      if (String(proposalRow.proposed_by) === String(actorId)) {
        const err = new Error('Cannot respond to your own reschedule proposal');
        err.code = 'own_proposal';
        err.status = 409;
        throw err;
      }
      const proposal = rescheduleProposalShape(proposalRow);
      let updated = current;
      if (action === 'accept') {
        // Re-validate inside the lock, excluding the booking's own
        // appointment, so a slot taken since the proposal still fails
        // cleanly instead of moving the booking onto a double-booking.
        const ownAppointmentId = current.business_appointment_id || current.appointment_id || null;
        if (current.business_id) {
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [advisoryLockKey(current)]);
        } else if (current.helper_id) {
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [advisoryLockKey(current)]);
        }
        const slotCheck = await validateBookingSlot({
          helperId: current.helper_id,
          businessId: current.business_id,
          date: proposal.proposedDate,
          start: proposal.proposedStartTime,
          end: proposal.proposedEndTime,
          excludeAppointmentId: ownAppointmentId,
        }, client);
        if (!slotCheck.ok) {
          const err = new Error(slotCheck.message || 'Proposed time is no longer available');
          err.code = slotCheck.code || 'slot_conflict';
          err.status = 409;
          throw err;
        }
        const { rows: updatedRows } = await client.query(
          `UPDATE booking_requests
              SET requested_date = $2,
                  requested_start_time = $3,
                  requested_end_time = $4,
                  updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND status = 'accepted'
            RETURNING *`,
          [current.id, proposal.proposedDate, `${proposal.proposedStartTime}:00`, `${proposal.proposedEndTime}:00`],
        );
        if (!updatedRows[0]) {
          const err = new Error('Booking is no longer accepted');
          err.code = 'invalid_status';
          err.status = 409;
          throw err;
        }
        updated = updatedRows[0];
        // Move the linked appointment with the booking. A 409 here
        // fails the accept (transaction rolls back) so the booking and
        // its appointment never land on different times.
        await syncAppointmentTimes(updated, proposal.proposedDate, proposal.proposedStartTime, proposal.proposedEndTime, client);
        await client.query(
          `UPDATE booking_reschedule_proposals
              SET status = 'accepted', decided_by = $2, decided_at = NOW(), updated_at = NOW()
            WHERE id = $1`,
          [proposalRow.id, actorId],
        );
        await logAudit(updated.id, 'reschedule_accepted', actorId, 'responder', current.status, updated.status, client);
        proposal.status = 'accepted';
      } else {
        await client.query(
          `UPDATE booking_reschedule_proposals
              SET status = 'declined', decided_by = $2, decided_at = NOW(), updated_at = NOW()
            WHERE id = $1`,
          [proposalRow.id, actorId],
        );
        await logAudit(current.id, 'reschedule_declined', actorId, 'responder', current.status, current.status, client);
        proposal.status = 'declined';
      }
      proposal.decidedBy = actorId;
      return { booking: updated, proposal };
    },
    'respondToBookingReschedule',
  );
  if (action === 'accept') {
    await emitBookingEvent({ booking: outcome.booking, event: 'rescheduled', actorId });
  }
  return outcome;
}

async function listBookingRescheduleProposals(bookingId) {
  const { rows } = await pool.query(
    `SELECT * FROM booking_reschedule_proposals
      WHERE booking_id = $1
      ORDER BY created_at DESC
      LIMIT 20`,
    [bookingId],
  );
  return rows.map(rescheduleProposalShape);
}

async function pendingRescheduleProposalsForBookings(bookingIds) {
  const ids = [...new Set((bookingIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (booking_id) *
       FROM booking_reschedule_proposals
      WHERE booking_id = ANY($1::uuid[]) AND status = 'pending'
      ORDER BY booking_id, created_at DESC`,
    [ids],
  );
  const map = new Map();
  for (const row of rows) map.set(String(row.booking_id), rescheduleProposalShape(row));
  return map;
}

module.exports = {
  INBOX_STATUSES,
  PROVIDER_RESPOND_STATUSES,
  loadBooking,
  expireIfStale,
  autoPostExpiredBooking,
  isProviderForBooking,
  isBookingManagerForBooking,
  resolveProviderBusinessIds,
  listIncomingForProvider,
  listBookingTransferCandidates,
  toCalendarBooking,
  parseBookingSlot,
  validateBookingSlot,
  checkBusinessSlotFree,
  confirmOrCreateAppointment,
  cancelLinkedAppointment,
  lockBusinessAppointments,
  syncAppointmentTimes,
  emitBookingEvent,
  listBusinessMemberUserIds,
  acceptBookingRequest,
  declineBookingRequest,
  returnDispatchToQueue,
  bookingTimeOffFit,
  proposeBookingTime,
  proposeBookingReschedule,
  respondToBookingReschedule,
  listBookingRescheduleProposals,
  pendingRescheduleProposalsForBookings,
  customerAcceptBookingRequest,
  customerDeclineBookingRequest,
  customerCancelBookingRequest,
  logAudit,
  formatTimePart,
  buildStatusMessage,
  canProviderRespond,
  canCustomerRespond,
  toPublicBookingRequestCard,
  toChatStatus,
  normalizeClock,
  normalizeDate,
};
