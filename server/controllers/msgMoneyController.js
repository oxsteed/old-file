'use strict';

/**
 * Slice E (message page, items 41-50): money-and-booking context for a
 * conversation thread. All reads are participant-checked; the tip write
 * creates a payment request of type tip and moves no money (payment goes
 * through the existing payWithOxsteedCredit path). The payout line is
 * display-only over the Group 10 manual settlement leg.
 */

const crypto = require('crypto');
const pool = require('../db');
const logger = require('../utils/logger');
const {
  deriveBookingStage,
  deriveRefundStatus,
  derivePayoutStatus,
  buildQuotePriceHistory,
  isTipEligible,
} = require('../services/msgMoneyContext');
const {
  normalizePaymentRequestPayload,
  buildPaymentRequestMarker,
  buildPaymentRequestShareContent,
  toPublicPaymentRequestCard,
  chatRequestStoredKey,
  chatRequestMessageClientId,
} = require('../services/chatOxsteedCreditPayment');
const { findChatRequestReplay } = require('../services/chatCreditIdempotency');
const { AppError } = require('../middleware/errorHandler');
const { paymentRequestExpiresAt } = require('../services/chatPaymentRequestExpiry');
const { enqueueConversationMessageNotifications } = require('../services/messageNotificationService');
// D-1636: contact.verified reuses the same 2-year Didit freshness rule the
// trust endpoint uses; never duplicate the window here.
const { isDiditVerificationFresh } = require('../utils/diditGate');

function bad(res, status, error, code, extra = {}) {
  return res.status(status).json({ error, code: code || 'error', ...extra });
}

/**
 * D-1638: pg returns DATE columns as Date objects, which JSON would
 * serialize as a full "Tue Dec 15 2026 00:00:00 GMT+0000 ..." string.
 * The panel's When row needs a stable ISO date, so normalize here.
 */
function toIsoDate(value) {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  }
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

const CHECKLIST_KINDS = new Set(['parts_ordered', 'arrival_time', 'completion_photo', 'note']);

/** Participant check mirroring getConversationMeta (messageController). */
async function loadConversationForUser(conversationId, userId) {
  const { rows } = await pool.query(
    `SELECT c.id, c.job_id, c.customer_id, c.helper_id, c.business_id, c.status,
            CASE
              WHEN c.customer_id = $2 THEN h.first_name || ' ' || h.last_name
              WHEN c.helper_id = $2 THEN cu.first_name || ' ' || cu.last_name
              ELSE cu.first_name || ' ' || cu.last_name
            END AS other_user_name,
            CASE
              WHEN c.customer_id = $2 THEN c.helper_id
              WHEN c.helper_id = $2 THEN c.customer_id
              ELSE c.customer_id
            END AS other_user_id,
            hb.business_name AS helper_business_name,
            hb.id AS helper_business_id,
            cb.business_name AS conversation_business_name
       FROM conversations c
       LEFT JOIN users h ON c.helper_id = h.id
       LEFT JOIN users cu ON c.customer_id = cu.id
       LEFT JOIN businesses hb ON hb.user_id = c.helper_id AND hb.is_primary = TRUE AND hb.is_active = TRUE
       LEFT JOIN businesses cb ON cb.id = c.business_id AND cb.is_active = TRUE
      WHERE c.id = $1 AND (
        c.customer_id = $2
        OR c.helper_id = $2
        OR (c.business_id IS NOT NULL AND EXISTS(
          SELECT 1 FROM business_members bm
          WHERE bm.business_id = c.business_id AND bm.member_id = $2 AND bm.status = 'active'
        ))
        OR (c.business_id IS NOT NULL AND EXISTS(
          SELECT 1 FROM businesses b
          WHERE b.id = c.business_id AND b.user_id = $2 AND b.is_active = TRUE
        ))
      )`,
    [conversationId, userId],
  );
  return rows[0] || null;
}

async function loadRefundRows(paymentRequestIds) {
  if (!paymentRequestIds.length) return {};
  const { rows } = await pool.query(
    `SELECT payment_request_id, status, amount_cents
       FROM chat_credit_refunds
      WHERE payment_request_id = ANY($1::uuid[])`,
    [paymentRequestIds],
  );
  const byRequest = {};
  for (const row of rows) {
    const key = String(row.payment_request_id);
    (byRequest[key] = byRequest[key] || []).push(row);
  }
  return byRequest;
}

function publicPaymentRequestWithRefund(row, refundsByRequest) {
  const card = toPublicPaymentRequestCard(row);
  const refunds = refundsByRequest[String(row.id)] || [];
  return {
    ...card,
    requestType: row.request_type || 'payment',
    refundedAmountCents: Number(row.refunded_amount_cents || 0),
    refundStatus: deriveRefundStatus({
      amountCents: row.amount_cents,
      refundedAmountCents: row.refunded_amount_cents,
      refunds,
    }),
  };
}

/**
 * GET /api/messages/conversations/:id/money-context (item 41, 42, 43, 50)
 */
async function getMoneyContext(req, res, next) {
  try {
    const userId = req.user?.id;
    if (!userId) return bad(res, 401, 'Authentication required', 'auth_required');
    const { conversationId } = req.params;
    const conv = await loadConversationForUser(conversationId, userId);
    if (!conv) return bad(res, 403, 'Not a conversation participant', 'forbidden');

    const isCustomer = String(conv.customer_id) === String(userId);
    const isProvider = String(conv.helper_id) === String(userId)
      || (conv.business_id != null && !isCustomer);

    const [jobRes, helperQuotesRes, businessQuotesRes, bookingsRes, payReqsRes, payoutsRes, checklistRes, verifiedRes, callablePhoneRes] = await Promise.all([
      conv.job_id
        ? pool.query('SELECT id, title, status FROM jobs WHERE id = $1', [conv.job_id])
        : Promise.resolve({ rows: [] }),
      pool.query(
        `SELECT id, status, total_cents, amount_paid_cents, currency_code, valid_until, version, created_at
           FROM helper_quotes WHERE conversation_id = $1 AND superseded_at IS NULL
          ORDER BY created_at DESC`,
        [conversationId],
      ).catch(() => ({ rows: [] })),
      pool.query(
        `SELECT id, status, total_cents, amount_paid_cents, 'USD' AS currency_code, valid_until, version, created_at
           FROM business_quotes WHERE conversation_id = $1 AND superseded_at IS NULL
          ORDER BY created_at DESC`,
        [conversationId],
      ).catch(() => ({ rows: [] })),
      pool.query(
        // D-1638: service_location is selected so the panel can render
        // Where from real data (booking_requests.service_location,
        // VARCHAR(500) per migration 176). The payout line stays
        // consulting-only: there is no per-conversation payout source for
        // job bookings, and no payout status is invented for them.
        `SELECT id, status, service_name, requested_date, requested_start_time, requested_end_time, service_location, created_at
           FROM booking_requests WHERE conversation_id = $1
          ORDER BY created_at DESC LIMIT 5`,
        [conversationId],
      ).catch(() => ({ rows: [] })),
      pool.query(
        `SELECT * FROM chat_payment_requests WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 20`,
        [conversationId],
      ).catch(() => ({ rows: [] })),
      pool.query(
        `SELECT p.id, p.status, p.consultant_share_cents, p.currency_code, p.paid_at, p.created_at,
                s.id AS session_id
           FROM consulting_session_payouts p
           JOIN consulting_sessions s ON s.id = p.session_id
          WHERE s.user_id = $1 AND s.consultant_assigned_id = $2 AND s.status = 'completed'
          ORDER BY p.created_at DESC LIMIT 5`,
        [conv.customer_id, conv.helper_id],
      ).catch(() => ({ rows: [] })),
      pool.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE done)::int AS done
           FROM job_checklist_items WHERE conversation_id = $1`,
        [conversationId],
      ).catch(() => ({ rows: [{ total: 0, done: 0 }] })),
      // D-1636: counterpart Didit status for contact.verified. A lookup
      // failure degrades to unverified, mirroring getTrustStatus.
      conv.other_user_id
        ? pool.query(
          'SELECT didit_status, didit_verified_at FROM users WHERE id = $1',
          [conv.other_user_id],
        ).catch(() => ({ rows: [] }))
        : Promise.resolve({ rows: [] }),
      // D-1634: callable phone. Only a business phone the viewer could
      // already see unmasked on the public business profile qualifies:
      // the same public-listing gate respondBusinessProfile enforces
      // (listed, active, service kind, owner active + email-verified +
      // onboarding completed, not admin-hidden). Personal phones and job
      // site-contact phones are never returned: D-43 masks them in every
      // non-booker view, so no entitled number exists for person-to-person
      // threads and callablePhone stays null there. Conversation business
      // wins over the counterpart helper's primary business.
      [conv.business_id, conv.helper_business_id].filter((id) => id != null).length
        ? pool.query(
          `SELECT b.id, b.phone FROM businesses b
             JOIN users u ON u.id = b.user_id
            WHERE b.id = ANY($1::int[])
              AND b.phone IS NOT NULL AND b.phone <> ''
              AND b.is_active = TRUE AND b.is_listed = TRUE
              AND b.setup_status = 'active' AND b.business_kind = 'service'
              AND COALESCE(b.is_hidden_by_admin, FALSE) = FALSE
              AND b.deleted_at IS NULL AND u.deleted_at IS NULL
              AND u.is_active = TRUE AND u.email_verified = TRUE
              AND u.onboarding_completed = TRUE
            ORDER BY CASE WHEN b.id = $2 THEN 0 ELSE 1 END
            LIMIT 1`,
          [
            [conv.business_id, conv.helper_business_id].filter((id) => id != null).map(Number),
            conv.business_id != null ? Number(conv.business_id) : -1,
          ],
        ).catch(() => ({ rows: [] }))
        : Promise.resolve({ rows: [] }),
    ]);

    const job = jobRes.rows[0] || null;
    const quotes = [
      ...helperQuotesRes.rows.map((r) => ({ kind: 'helper', ...r })),
      ...businessQuotesRes.rows.map((r) => ({ kind: 'business', ...r })),
    ];
    const bookings = bookingsRes.rows || [];
    const latestBooking = bookings[0] || null;
    const quoteAccepted = quotes.some((q) => ['accepted', 'approved'].includes(String(q.status || '').toLowerCase()));
    const stage = deriveBookingStage({
      hasQuote: quotes.length > 0,
      quoteAccepted,
      booking: latestBooking,
      jobStatus: job?.status || null,
    });

    const refundsByRequest = await loadRefundRows((payReqsRes.rows || []).map((r) => r.id));
    const paymentRequests = (payReqsRes.rows || []).map((r) => publicPaymentRequestWithRefund(r, refundsByRequest));
    const unpaid = paymentRequests.find((r) => r.status === 'open' && r.requestType !== 'tip')
      || paymentRequests.find((r) => r.status === 'open')
      || null;

    const quotedCents = quotes.reduce((sum, q) => sum + Number(q.total_cents || 0), 0);
    const acceptedCents = quotes
      .filter((q) => ['accepted', 'approved'].includes(String(q.status || '').toLowerCase()))
      .reduce((sum, q) => sum + Number(q.total_cents || 0), 0);
    const paidCents = paymentRequests
      .filter((r) => r.status === 'paid')
      .reduce((sum, r) => sum + Number(r.amount_cents || 0), 0);
    const openCents = paymentRequests
      .filter((r) => r.status === 'open')
      .reduce((sum, r) => sum + Number(r.amount_cents || 0), 0);

    const hasCompletedBooking = (job && ['completed', 'closed'].includes(String(job.status || '').toLowerCase()))
      || bookings.some((b) => String(b.status || '').toLowerCase() === 'completed');

    // D-1636: same rule as the trust endpoint: didit verified AND fresh
    // (2-year window inside isDiditVerificationFresh).
    const verifiedRow = verifiedRes.rows[0] || null;
    const contactVerified = Boolean(verifiedRow)
      && verifiedRow.didit_status === 'verified'
      && isDiditVerificationFresh(verifiedRow.didit_verified_at);
    // D-1634: null unless a publicly-listed business phone qualified above.
    const callablePhone = callablePhoneRes.rows[0]?.phone
      ? String(callablePhoneRes.rows[0].phone).trim()
      : null;

    return res.json({
      conversationId: String(conv.id),
      contact: {
        name: (conv.other_user_name || '').trim() || null,
        userId: conv.other_user_id != null ? String(conv.other_user_id) : null,
        businessName: conv.helper_business_name || conv.conversation_business_name || null,
        verified: contactVerified,
        callablePhone,
      },
      job: job ? { id: String(job.id), title: job.title, status: job.status } : null,
      bookingStage: stage,
      booking: latestBooking ? {
        id: String(latestBooking.id),
        status: latestBooking.status,
        serviceName: latestBooking.service_name,
        // D-1638: ISO date (see toIsoDate); start/end stay TIME strings.
        date: toIsoDate(latestBooking.requested_date),
        start: latestBooking.requested_start_time,
        end: latestBooking.requested_end_time,
        // D-1638: Where, from booking_requests.service_location (null
        // when the requester left it blank); rendered only when present.
        serviceLocation: latestBooking.service_location || null,
      } : null,
      quotes: quotes.map((q) => ({
        kind: q.kind,
        id: String(q.id),
        status: q.status,
        totalCents: Number(q.total_cents || 0),
        amountPaidCents: Number(q.amount_paid_cents || 0),
        // D-1635: the header Pay modal pays in the quote's currency;
        // helper quotes carry currency_code, business quotes are USD.
        currency: q.currency_code || 'USD',
        validUntil: q.valid_until || null,
        version: Number(q.version || 1),
      })),
      totals: { quotedCents, acceptedCents, paidCents, openCents },
      unpaidPaymentRequest: unpaid ? {
        id: String(unpaid.id),
        amountCents: Number(unpaid.amount_cents || 0),
        currency: unpaid.currency || 'USD',
        memo: unpaid.memo || null,
        requestType: unpaid.requestType,
      } : null,
      paymentRequests,
      payouts: (payoutsRes.rows || []).map((p) => ({
        id: String(p.id),
        sessionId: String(p.session_id),
        shareCents: Number(p.consultant_share_cents || 0),
        currency: p.currency_code || 'USD',
        payoutStatus: derivePayoutStatus(p).status,
        paidAt: p.paid_at || null,
        createdAt: p.created_at || null,
      })),
      tipEligible: isTipEligible({ isCustomer, hasCompletedBooking }),
      checklist: {
        total: Number(checklistRes.rows[0]?.total || 0),
        done: Number(checklistRes.rows[0]?.done || 0),
      },
      isCustomer,
      isProvider,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/messages/conversations/:id/checklist (item 47)
 */
async function listChecklist(req, res, next) {
  try {
    const userId = req.user?.id;
    if (!userId) return bad(res, 401, 'Authentication required', 'auth_required');
    const conv = await loadConversationForUser(req.params.conversationId, userId);
    if (!conv) return bad(res, 403, 'Not a conversation participant', 'forbidden');
    const { rows } = await pool.query(
      `SELECT id, conversation_id, job_id, kind, label, detail, done, created_by, created_at, completed_at
         FROM job_checklist_items WHERE conversation_id = $1 ORDER BY created_at ASC`,
      [req.params.conversationId],
    );
    return res.json({ items: rows.map((r) => ({ ...r, id: String(r.id) })) });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/messages/conversations/:id/checklist (item 47)
 */
async function addChecklistItem(req, res, next) {
  try {
    const userId = req.user?.id;
    if (!userId) return bad(res, 401, 'Authentication required', 'auth_required');
    const conv = await loadConversationForUser(req.params.conversationId, userId);
    if (!conv) return bad(res, 403, 'Not a conversation participant', 'forbidden');
    const kind = String(req.body?.kind || '').toLowerCase();
    const label = String(req.body?.label || '').trim();
    const detail = String(req.body?.detail || '').trim() || null;
    if (!CHECKLIST_KINDS.has(kind)) return bad(res, 400, 'Invalid checklist kind', 'validation_failed');
    if (!label || label.length > 300) return bad(res, 400, 'Label is required (max 300 characters)', 'validation_failed');
    if (detail && detail.length > 1000) return bad(res, 400, 'Detail is too long (max 1000 characters)', 'validation_failed');
    const { rows } = await pool.query(
      `INSERT INTO job_checklist_items (conversation_id, job_id, kind, label, detail, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [req.params.conversationId, conv.job_id || null, kind, label, detail, userId],
    );
    return res.status(201).json({ item: { ...rows[0], id: String(rows[0].id) } });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/messages/conversations/:id/checklist/:itemId (item 47)
 */
async function updateChecklistItem(req, res, next) {
  try {
    const userId = req.user?.id;
    if (!userId) return bad(res, 401, 'Authentication required', 'auth_required');
    const conv = await loadConversationForUser(req.params.conversationId, userId);
    if (!conv) return bad(res, 403, 'Not a conversation participant', 'forbidden');
    const { rows: existing } = await pool.query(
      'SELECT * FROM job_checklist_items WHERE id = $1 AND conversation_id = $2',
      [req.params.itemId, req.params.conversationId],
    );
    if (!existing[0]) return bad(res, 404, 'Checklist item not found', 'not_found');
    const updates = [];
    const params = [];
    if (typeof req.body?.done === 'boolean') {
      updates.push(`done = $${params.length + 1}`);
      params.push(req.body.done);
      updates.push(`completed_at = ${req.body.done ? 'NOW()' : 'NULL'}`);
    }
    if (typeof req.body?.label === 'string') {
      const label = req.body.label.trim();
      if (!label || label.length > 300) return bad(res, 400, 'Label is required (max 300 characters)', 'validation_failed');
      updates.push(`label = $${params.length + 1}`);
      params.push(label);
    }
    if (req.body?.detail !== undefined) {
      const detail = String(req.body.detail || '').trim() || null;
      if (detail && detail.length > 1000) return bad(res, 400, 'Detail is too long (max 1000 characters)', 'validation_failed');
      updates.push(`detail = $${params.length + 1}`);
      params.push(detail);
    }
    if (!updates.length) return bad(res, 400, 'Nothing to update', 'validation_failed');
    updates.push('updated_at = NOW()');
    const { rows } = await pool.query(
      `UPDATE job_checklist_items SET ${updates.join(', ')} WHERE id = $${params.length + 1} RETURNING *`,
      [...params, req.params.itemId],
    );
    return res.json({ item: { ...rows[0], id: String(rows[0].id) } });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/messages/conversations/:id/tip (item 45)
 * Customer-only. Creates a payment request of type tip on a completed
 * booking; the customer then pays it through the existing credit-pay path.
 * No money moves here.
 */
async function requestTip(req, res, next) {
  try {
    const userId = req.user?.id;
    if (!userId) return bad(res, 401, 'Authentication required', 'auth_required');
    const { conversationId } = req.params;
    const conv = await loadConversationForUser(conversationId, userId);
    if (!conv) return bad(res, 403, 'Not a conversation participant', 'forbidden');
    if (String(conv.customer_id) !== String(userId)) {
      return bad(res, 403, 'Only the customer can add a tip', 'customer_only');
    }

    const normalized = normalizePaymentRequestPayload({
      ...(req.body || {}),
      conversationId,
      memo: `Tip${req.body?.memo ? `: ${String(req.body.memo).slice(0, 400)}` : ''}`,
    });
    if (normalized.error) return bad(res, 400, normalized.error, normalized.code);

    // Tip requires a completed booking (or a completed/closed job).
    const bookingId = req.body?.bookingId || req.body?.booking_id || null;
    let completed = false;
    if (bookingId) {
      const { rows } = await pool.query(
        `SELECT id, status FROM booking_requests WHERE id = $1 AND conversation_id = $2`,
        [bookingId, conversationId],
      );
      if (!rows[0]) return bad(res, 404, 'Booking not found in this conversation', 'not_found');
      completed = String(rows[0].status || '').toLowerCase() === 'completed';
    } else {
      const { rows } = await pool.query(
        `SELECT 1 FROM booking_requests
          WHERE conversation_id = $1 AND status = 'completed' LIMIT 1`,
        [conversationId],
      );
      completed = rows.length > 0;
      if (!completed && conv.job_id) {
        const { rows: jobRows } = await pool.query(
          `SELECT status FROM jobs WHERE id = $1 AND status IN ('completed', 'closed')`,
          [conv.job_id],
        );
        completed = jobRows.length > 0;
      }
    }
    if (!completed) {
      return bad(res, 409, 'Tips are available once the booking is completed', 'booking_not_completed');
    }

    const senderName = `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim() || 'Customer';
    const rawKey = normalized.idempotencyKey
      || `tip-${conversationId}-${crypto.randomUUID()}`;
    // Fix12 B: stored key scoped by kind + user + conversation, so
    // a payment request reusing this raw key stays independent and
    // a legacy raw row replays only on a full match.
    const idempotencyKey = chatRequestStoredKey('tip', userId, conversationId, rawKey);

    if (normalized.idempotencyKey) {
      try {
        const prior = await findChatRequestReplay(pool, {
          kind: 'tip',
          userId,
          conversationId,
          guestSessionId: null,
          amountCents: normalized.amountCents,
          currency: normalized.currency,
          quoteKind: null,
          quoteId: null,
          rawKey,
        });
        if (prior) {
          return res.json({
            paymentRequest: publicPaymentRequestWithRefund(prior.row, {}),
            replayed: true,
          });
        }
      } catch (err) {
        if (err instanceof AppError || err?.isOperational) {
          return bad(res, err.status || err.statusCode || 409, err.message, err.code || 'chat_idempotency_conflict');
        }
        throw err;
      }
    }

    const { rows } = await pool.query(
      `INSERT INTO chat_payment_requests (
         conversation_id, guest_session_id, business_id, helper_id,
         quote_kind, quote_id, amount_cents, currency, memo,
         requested_by, idempotency_key, status, expires_at, request_type
       ) VALUES ($1, NULL, $2, $3, NULL, NULL, $4, $5, $6, $7, $8, 'open', $9, 'tip')
       ON CONFLICT (requested_by, idempotency_key)
       WHERE idempotency_key IS NOT NULL DO NOTHING
       RETURNING *`,
      [
        conversationId,
        conv.business_id || null,
        conv.helper_id || null,
        normalized.amountCents,
        normalized.currency,
        normalized.memo,
        userId,
        idempotencyKey,
        paymentRequestExpiresAt(),
      ],
    );
    let payReq = rows[0] || null;
    let replayed = false;
    if (!payReq) {
      // Concurrent scoped insert won the race: replay only after
      // payload validation (same-key different amount 409s).
      try {
        const prior = await findChatRequestReplay(pool, {
          kind: 'tip',
          userId,
          conversationId,
          guestSessionId: null,
          amountCents: normalized.amountCents,
          currency: normalized.currency,
          quoteKind: null,
          quoteId: null,
          rawKey,
        });
        payReq = prior?.row || null;
        replayed = Boolean(payReq);
      } catch (err) {
        if (err instanceof AppError || err?.isOperational) {
          return bad(res, err.status || err.statusCode || 409, err.message, err.code || 'chat_idempotency_conflict');
        }
        throw err;
      }
    }
    if (!payReq) throw new Error('Failed to create tip payment request');

    const marker = buildPaymentRequestMarker({
      id: payReq.id,
      amountCents: payReq.amount_cents,
      currency: payReq.currency,
      status: payReq.status,
      memo: payReq.memo,
      quoteKind: null,
      quoteId: null,
    });
    const content = buildPaymentRequestShareContent({
      marker,
      amountCents: payReq.amount_cents,
      currency: payReq.currency,
      memo: payReq.memo,
      preface: 'Tip added',
    });
    // Message dedupe binds kind + user + conversation + raw key, so
    // a payment request reusing the raw key posts its own card.
    const clientMessageId = chatRequestMessageClientId('tip', userId, conversationId, rawKey);
    const { rows: msgRows } = await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, content, message_type, client_message_id)
       VALUES ($1, $2, $3, 'text', $4)
       ON CONFLICT (conversation_id, client_message_id)
       WHERE client_message_id IS NOT NULL DO NOTHING
       RETURNING *`,
      [conversationId, userId, content, clientMessageId],
    );
    let message = msgRows[0] || null;
    const messageInserted = Boolean(message);
    if (!message) {
      const { rows: replay } = await pool.query(
        'SELECT * FROM messages WHERE conversation_id = $1 AND client_message_id = $2',
        [conversationId, clientMessageId],
      );
      message = replay.rows[0] || null;
    }
    if (message) {
      await pool.query(
        'UPDATE chat_payment_requests SET message_id = $1, updated_at = NOW() WHERE id = $2 AND message_id IS NULL',
        [String(message.id), payReq.id],
      );
    }
    if (message && messageInserted) {
      await pool.query(
        'UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1',
        [conversationId],
      );
      try {
        await enqueueConversationMessageNotifications({
          conversationId,
          messageId: message.id,
          senderId: userId,
          senderName,
          body: content,
        });
      } catch (e) {
        logger.warn('[msgMoney] tip notification enqueue failed', { error: e.message });
      }
    }

    return res.status(replayed ? 200 : 201).json({
      paymentRequest: publicPaymentRequestWithRefund({ ...payReq, message_id: message?.id || payReq.message_id }, {}),
      message,
      marker,
      replayed,
    });
  } catch (err) {
    next(err);
  }
}

async function loadQuote(kind, id) {
  const table = kind === 'business' ? 'business_quotes' : 'helper_quotes';
  const { rows } = await pool.query(`SELECT * FROM ${table} WHERE id = $1`, [id]);
  return rows[0] || null;
}

/**
 * GET /api/chat/quotes/:kind/:id/price-history (item 48)
 * Walks the parent_quote_id chain both ways and returns every version.
 */
async function getQuotePriceHistory(req, res, next) {
  try {
    const userId = req.user?.id;
    if (!userId) return bad(res, 401, 'Authentication required', 'auth_required');
    const kind = String(req.params.kind || '').toLowerCase();
    if (!['business', 'helper'].includes(kind)) return bad(res, 400, 'Invalid quote kind', 'validation_failed');
    const table = kind === 'business' ? 'business_quotes' : 'helper_quotes';
    const quote = await loadQuote(kind, req.params.id);
    if (!quote) return bad(res, 404, 'Quote not found', 'not_found');

    if (quote.conversation_id) {
      const conv = await loadConversationForUser(quote.conversation_id, userId);
      if (!conv) return bad(res, 403, 'Not allowed to view this quote', 'forbidden');
    } else if (kind === 'helper') {
      if (String(quote.helper_id || '') !== String(userId)) {
        return bad(res, 403, 'Not allowed to view this quote', 'forbidden');
      }
    } else if (quote.business_id) {
      const { rows } = await pool.query(
        `SELECT 1 FROM businesses b WHERE b.id = $1 AND (b.user_id = $2 OR EXISTS(
           SELECT 1 FROM business_members bm
           WHERE bm.business_id = b.id AND bm.member_id = $2 AND bm.status = 'active'))`,
        [quote.business_id, userId],
      );
      if (!rows[0]) return bad(res, 403, 'Not allowed to view this quote', 'forbidden');
    }

    // Walk up to the original, then down to the latest revision.
    const chain = [quote];
    const seen = new Set([String(quote.id)]);
    let current = quote;
    while (current.parent_quote_id) {
      const parent = await loadQuote(kind, current.parent_quote_id);
      if (!parent || seen.has(String(parent.id))) break;
      seen.add(String(parent.id));
      chain.unshift(parent);
      current = parent;
    }
    let latest = chain[chain.length - 1];
    for (;;) {
      const { rows } = await pool.query(
        `SELECT * FROM ${table} WHERE parent_quote_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [latest.id],
      );
      const child = rows[0];
      if (!child || seen.has(String(child.id))) break;
      seen.add(String(child.id));
      chain.push(child);
      latest = child;
    }

    return res.json({
      quoteId: String(quote.id),
      kind,
      history: buildQuotePriceHistory(chain),
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getMoneyContext,
  listChecklist,
  addChecklistItem,
  updateChecklistItem,
  requestTip,
  getQuotePriceHistory,
};
