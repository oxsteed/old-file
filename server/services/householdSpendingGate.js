'use strict';

/**
 * householdSpendingGate.js (G2R-B1, D-2007)
 *
 * The spending-approval gate for household delegates. The only spend
 * path a delegate can trigger today is booking creation on the
 * owner's behalf (bookingController.createBookingRequest with
 * onBehalfOfOwnerId, book scope); delegates hold no payment path of
 * their own. This gate sits on that path:
 *
 *   - No threshold on the delegation: unchanged behavior.
 *   - Booking amount at or below the threshold: unchanged behavior.
 *   - Above the threshold: the booking does not complete unless a
 *     recorded owner approval covers it. Without one, a pending
 *     household_spending_approvals row is created (or the matching
 *     pending row reused), the owner is notified, and the caller
 *     fails closed with SPENDING_APPROVAL_REQUIRED. The delegate
 *     retries with spendingApprovalId after the owner approves; the
 *     approval is consumed inside the booking transaction so one
 *     approval covers exactly one booking.
 *   - Amount unknown (unpriced service and no delegate estimate):
 *     fail closed with SPENDING_ESTIMATE_REQUIRED. A gate that waves
 *     through unknown amounts gates nothing.
 *   - G2R2-N1 (D-2119): an UNANCHORED amount (delegate-declared
 *     estimate, including starting_at/quote services floored at the
 *     listed price and helper bookings floored at the helper's listed
 *     maximum hourly rate times the window) never satisfies the gate
 *     by itself, at any value: declaring 1 cent must not book at any
 *     real price. When a threshold is set, an unanchored booking
 *     always needs a recorded owner approval, and the approval
 *     amount is the cap the owner saw. Only a priced flat/hourly
 *     business service anchors the amount enough to pass at or below
 *     the threshold without approval. Quote acceptance and payment
 *     are owner-only paths (helperQuotes requires job client), so
 *     the owner's own accept/pay is their consent; the delegate has
 *     no quote or payment path to re-gate. Approvals expire 30 days
 *     after the owner decision.
 *
 * Currency comes from the threshold the owner set; an estimate or
 * approval in a different currency never satisfies the gate (no
 * invented FX). No new money movement: this is a gate only.
 */

const logger = require('../utils/logger');

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function windowHours(start, end) {
  const toMinutes = (value) => {
    const match = /^(\d{1,2}):(\d{2})/.exec(String(value || ''));
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  };
  const from = toMinutes(start);
  const to = toMinutes(end);
  if (from === null || to === null || to <= from) return null;
  return (to - from) / 60;
}

async function resolveBookingAmountCents(pool, {
  serviceId, helperId, requestedStartTime, requestedEndTime, estimatedAmountCents,
}) {
  const serviceNumericId = serviceId != null && /^\d+$/.test(String(serviceId).trim())
    ? Number(serviceId)
    : null;
  if (serviceNumericId) {
    try {
      const { rows } = await pool.query(
        `SELECT price, price_unit, base_price_cents FROM business_services
          WHERE id = $1 AND is_active = TRUE AND deleted_at IS NULL`,
        [serviceNumericId],
      );
      const service = rows[0];
      if (service) {
        const unitCents = service.base_price_cents != null && Number(service.base_price_cents) > 0
          ? Number(service.base_price_cents)
          : Math.round(Number(service.price || 0) * 100);
        if (unitCents > 0 && service.price_unit === 'flat') {
          return { amountCents: unitCents, source: 'service_price' };
        }
        if (unitCents > 0 && service.price_unit === 'hour') {
          const hours = windowHours(requestedStartTime, requestedEndTime);
          if (hours) return { amountCents: Math.round(unitCents * hours), source: 'service_price' };
        }
        // starting_at / quote: the listed price is a floor, not the
        // amount. Fall through to the delegate estimate, floored at
        // the listed price so an estimate cannot understate a known
        // minimum.
        const estimate = Number(estimatedAmountCents);
        if (Number.isFinite(estimate) && estimate > 0) {
          return { amountCents: Math.max(Math.round(estimate), unitCents), source: 'estimate' };
        }
        return { amountCents: null, source: 'unknown' };
      }
    } catch (err) {
      logger.warn('householdSpendingGate: service price lookup failed', { error: err.message });
    }
  }
  // G2R2-N1: floor a helper booking at the helper's listed maximum
  // hourly rate times the booked window, so the approval request the
  // owner sees cannot understate a known rate range. The amount is
  // still unanchored (a range is not a price), so it still needs
  // owner approval under D-2119.
  let floorCents = 0;
  if (helperId && isUuid(helperId)) {
    try {
      const { rows } = await pool.query(
        `SELECT hourly_rate_max, hourly_rate_min FROM helper_profiles WHERE user_id = $1`,
        [helperId],
      );
      const rate = rows[0]
        ? Number(rows[0].hourly_rate_max ?? rows[0].hourly_rate_min ?? 0)
        : 0;
      const hours = windowHours(requestedStartTime, requestedEndTime);
      if (rate > 0 && hours) floorCents = Math.round(rate * 100 * hours);
    } catch (err) {
      logger.warn('householdSpendingGate: helper rate lookup failed', { error: err.message });
    }
  }
  const estimate = Number(estimatedAmountCents);
  if (Number.isFinite(estimate) && estimate > 0) {
    return { amountCents: Math.max(Math.round(estimate), floorCents), source: 'estimate' };
  }
  if (floorCents > 0) return { amountCents: floorCents, source: 'estimate' };
  return { amountCents: null, source: 'unknown' };
}

/**
 * Evaluate the gate for one delegate booking attempt.
 * Returns one of:
 *   { allowed: true }                                   no gate / under threshold
 *   { allowed: true, approvalId }                       approved; consume in txn
 *   { allowed: false, code, ... }                       fail closed
 */
async function evaluateDelegateSpending(pool, {
  delegation, ownerId, delegateUserId, serviceId, helperId, serviceName, requestedDate,
  requestedStartTime, requestedEndTime, estimatedAmountCents,
  estimatedCurrency, spendingApprovalId,
}) {
  const threshold = delegation && delegation.spending_threshold_cents != null
    ? Number(delegation.spending_threshold_cents)
    : null;
  if (threshold === null || !Number.isFinite(threshold)) return { allowed: true };
  const currency = String(delegation.spending_threshold_currency || '').trim().toUpperCase() || null;

  const { amountCents, source } = await resolveBookingAmountCents(pool, {
    serviceId, helperId, requestedStartTime, requestedEndTime, estimatedAmountCents,
  });
  if (amountCents === null) {
    return {
      allowed: false,
      code: 'SPENDING_ESTIMATE_REQUIRED',
      thresholdCents: threshold,
      currency,
    };
  }
  if (source === 'estimate' && currency && estimatedCurrency
    && String(estimatedCurrency).trim().toUpperCase() !== currency) {
    return {
      allowed: false,
      code: 'SPENDING_CURRENCY_MISMATCH',
      thresholdCents: threshold,
      currency,
      amountCents,
    };
  }
  // D-2119: only an anchored service price at or below the threshold
  // passes without approval. An unanchored estimate always needs a
  // recorded owner approval, whatever the delegate declared.
  const unanchored = source !== 'service_price';
  if (!unanchored && amountCents <= threshold) {
    return { allowed: true, amountCents, currency };
  }

  // Above the threshold (or unanchored): a recorded owner approval
  // must cover it.
  if (spendingApprovalId && isUuid(spendingApprovalId)) {
    const { rows } = await pool.query(
      `SELECT * FROM household_spending_approvals WHERE id = $1`,
      [spendingApprovalId],
    );
    const approval = rows[0];
    const covers = approval
      && String(approval.owner_id) === String(ownerId)
      && String(approval.requested_by) === String(delegateUserId)
      && String(approval.delegation_id || '') === String(delegation.id)
      && approval.status === 'approved'
      && !approval.consumed_at
      && approval.decided_at
      && Date.now() - new Date(approval.decided_at).getTime() <= 30 * 24 * 60 * 60 * 1000
      && Number(approval.amount_cents) >= amountCents
      && (!currency || String(approval.currency || '').toUpperCase() === currency);
    if (covers) return { allowed: true, amountCents, currency, approvalId: approval.id };
    return {
      allowed: false,
      code: 'SPENDING_APPROVAL_INVALID',
      thresholdCents: threshold,
      currency,
      amountCents,
    };
  }

  // No approval presented: record the request (reusing a matching
  // pending row so retries do not spam the owner) and fail closed.
  const reason = `Booking: ${String(serviceName || 'visit').slice(0, 160)}`
    + (requestedDate ? ` on ${requestedDate}` : '')
    + (unanchored
      ? ' (final price not yet known; the approved amount is the cap)'
      : '');
  const existing = await pool.query(
    `SELECT * FROM household_spending_approvals
      WHERE delegation_id = $1 AND requested_by = $2 AND status = 'pending'
        AND amount_cents = $3 AND reason = $4
      ORDER BY created_at DESC LIMIT 1`,
    [delegation.id, delegateUserId, amountCents, reason],
  );
  let approval = existing.rows[0] || null;
  let created = false;
  if (!approval) {
    const inserted = await pool.query(
      `INSERT INTO household_spending_approvals
         (owner_id, delegation_id, requested_by, amount_cents, currency, reason)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [ownerId, delegation.id, delegateUserId, amountCents, currency || 'USD', reason],
    );
    approval = inserted.rows[0];
    created = true;
  }
  if (created) {
    const { notifyHousehold } = require('./householdDelegationService');
    await notifyHousehold({
      userId: ownerId,
      type: 'household_spending_request',
      body: `A delegate booking needs your spending approval for `
        + `${(amountCents / 100).toFixed(2)} ${approval.currency}.`
        + (unanchored
          ? ' The final price is not yet known; approving caps the delegate at this amount.'
          : ''),
      data: { approvalId: approval.id },
      actionUrl: '/household',
      idempotencyKey: `household-spending:${approval.id}`,
    });
  }
  return {
    allowed: false,
    code: 'SPENDING_APPROVAL_REQUIRED',
    thresholdCents: threshold,
    currency,
    amountCents,
    approvalId: approval.id,
    unanchored,
  };
}

/**
 * Consume an approval inside the booking transaction. Throws when a
 * concurrent booking already consumed it, rolling the booking back:
 * one approval, one booking, never a replay.
 */
async function consumeSpendingApproval(client, approvalId, bookingId) {
  const { rows } = await client.query(
    `UPDATE household_spending_approvals
        SET consumed_at = NOW(), consumed_booking_id = $2, updated_at = NOW()
      WHERE id = $1 AND status = 'approved' AND consumed_at IS NULL
      RETURNING id`,
    [approvalId, bookingId],
  );
  if (!rows.length) {
    const err = new Error('Spending approval was already used');
    err.code = 'SPENDING_APPROVAL_INVALID';
    err.statusCode = 409;
    throw err;
  }
}

module.exports = { evaluateDelegateSpending, consumeSpendingApproval, resolveBookingAmountCents };
