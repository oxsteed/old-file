'use strict';

const pool = require('../db');
const stripe = require('../practice/stripeClient.js').getStripeClient();
const AppError = require('../utils/appError');
const { withTransaction } = require('../utils/transaction');
const { notifyRefundIssued } = require('./refundNotification');
const logger = require('../utils/logger');

function cents(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function providerPaymentIntentId(value) {
  return typeof value === 'string' ? value : value?.id || null;
}

function stableIdempotencyKey(orderId, amountCents, supplied) {
  const candidate = String(supplied || '').trim();
  if (!candidate) {
    throw new AppError('Idempotency-Key is required for marketplace refunds', 400, 'refund_idempotency_required');
  }
  if (!/^[A-Za-z0-9:._-]{8,255}$/.test(candidate)) {
    throw new AppError('A valid refund request ID is required', 400, 'refund_idempotency_invalid');
  }
  return `marketplace:${orderId}:${candidate}`;
}

function providerStatus(refund) {
  if (refund?.status === 'succeeded') return 'succeeded';
  if (refund?.status === 'canceled' || refund?.status === 'cancelled') return 'canceled';
  if (refund?.status === 'failed') return 'failed';
  return 'pending';
}

// Only a paid order may refund, mixed or bonus-only. The old
// blacklist (cancelled/refunded) let a pending order with a
// succeeded charge refund, then settle tried pending -> refunded
// which the state-integrity trigger rejects AFTER Stripe moved
// the money, stranding the reservation in reconciliation.
const REFUNDABLE_STATUSES = ['paid', 'processing', 'completed'];

function fractionBps(cumulativeMinor, originalMinor) {
  if (!(originalMinor > 0) || !(cumulativeMinor > 0)) return 0;
  return Math.min(10000, Math.floor((cumulativeMinor * 10000) / originalMinor));
}

// Plan a cash-leg refund under the order and transaction locks:
// validates the status whitelist and pins every value the dual
// approval checker is approving. The bonus share is the exact
// restore the refund reconcile will perform for this increment
// (cumulative fraction of the spend allocations, capped at the
// unrestored remainder), so the approval amount is the total
// value returned to the buyer: cash to the card plus bonus
// restored at par. Approving the cash leg alone understated a
// mixed refund by the whole bonus share.
async function planRefundOnClient(client, { orderId, requestedAmountCents, fullRefund }) {
  const orderResult = await client.query(
    `SELECT id, customer_id, status, refund_reason, total_cents,
            bonus_paid_minor, credit_paid_minor, currency_code,hub_marketplace_order_id
       FROM marketplace_orders
      WHERE id = $1
      FOR UPDATE`,
    [orderId]
  );
  if (!orderResult.rows.length) throw new AppError('Order not found', 404, 'order_not_found');
  const order = orderResult.rows[0];
  if(order.hub_marketplace_order_id)throw new AppError('Use Hub Station dispute workflow',409,'hub_commerce_order');
  if (!REFUNDABLE_STATUSES.includes(order.status)) {
    throw new AppError('Order is not refundable in its current state', 409, 'order_not_refundable');
  }

  const transactionResult = await client.query(
    `SELECT *
       FROM marketplace_transactions
      WHERE order_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT 1
      FOR UPDATE`,
    [orderId]
  );
  if (!transactionResult.rows.length) {
    throw new AppError('No payment transaction found for refund', 400, 'payment_not_found');
  }
  const transaction = transactionResult.rows[0];
  if (transaction.status !== 'succeeded' || !transaction.payment_intent_id) {
    throw new AppError('Payment is not in a refundable state', 409, 'payment_not_refundable');
  }

  const alreadyRefunded = Number(transaction.refunded_amount_cents || 0);
  const remaining = Number(transaction.amount_cents) - alreadyRefunded;
  // ADM-009: fail closed on ambiguous refund amounts. A cleared amount
  // input serializes as NaN -> null over JSON; null must never silently
  // mean "refund everything". An explicit amount in cents is required,
  // unless the caller explicitly declares fullRefund: true. Supplying
  // both is ambiguous and rejected.
  let amountCents;
  if (requestedAmountCents == null) {
    if (fullRefund !== true) {
      throw new AppError(
        'Refund amount is required. Provide an explicit amount in cents, or set fullRefund: true for a full refund of the remaining balance.',
        400,
        'invalid_refund_amount'
      );
    }
    amountCents = remaining;
  } else {
    if (fullRefund === true) {
      throw new AppError(
        'Ambiguous refund request: provide either an explicit amount or fullRefund: true, not both.',
        400,
        'invalid_refund_amount'
      );
    }
    amountCents = cents(requestedAmountCents);
  }
  if (!amountCents || !Number.isSafeInteger(Number(transaction.amount_cents)) || amountCents > remaining) {
    throw new AppError('Refund amount must be a positive whole-cent amount no greater than the remaining payment', 400, 'invalid_refund_amount');
  }

  const bonusPaidMinor = Math.max(0, Number(order.bonus_paid_minor) || 0);
  const currencyCode = String(transaction.currency || 'USD').toUpperCase();
  // Bonus restores at par in the order currency; a cash leg in a
  // different currency cannot be summed with it for approval.
  if (bonusPaidMinor > 0 && order.currency_code
    && String(order.currency_code).toUpperCase() !== currencyCode) {
    throw new AppError('Order bonus and payment currencies do not match', 409, 'refund_currency_mismatch');
  }
  let bonusShareMinor = 0;
  if (bonusPaidMinor > 0) {
    const alloc = await client.query(
      `SELECT COALESCE(SUM(amount_minor), 0)::bigint AS spent_minor,
              COALESCE(SUM(restored_minor), 0)::bigint AS restored_minor
         FROM credit_bonus_spend_allocations
        WHERE reference_type = 'marketplace_order' AND reference_id = $1`,
      [String(orderId)]
    );
    const spentMinor = Math.max(0, Number(alloc.rows[0]?.spent_minor) || 0);
    const restoredMinor = Math.max(0, Number(alloc.rows[0]?.restored_minor) || 0);
    const bpsAfter = fractionBps(alreadyRefunded + amountCents, Number(transaction.amount_cents));
    const targetAfter = Math.floor((spentMinor * bpsAfter) / 10000);
    bonusShareMinor = Math.max(0, targetAfter - restoredMinor);
  }
  // D-3168: main Credit restores at par by the same cumulative
  // cash fraction; the approval amount is total value returned
  // (cash + Bonus share + Credit share), pinned like the bonus.
  const creditPaidMinor = Math.max(0, Number(order.credit_paid_minor) || 0);
  let creditShareMinor = 0;
  if (creditPaidMinor > 0) {
    if (order.currency_code
      && String(order.currency_code).toUpperCase() !== currencyCode) {
      throw new AppError('Order Credit and payment currencies do not match', 409, 'refund_currency_mismatch');
    }
    const creditRestored = await require('./marketplaceCreditTender')
      .creditRestoredMinor(client, orderId);
    const bpsAfter = fractionBps(alreadyRefunded + amountCents, Number(transaction.amount_cents));
    const targetAfter = Math.floor((creditPaidMinor * bpsAfter) / 10000);
    creditShareMinor = Math.max(0, targetAfter - creditRestored);
  }
  return {
    order, transaction, amountCents, alreadyRefunded, bonusPaidMinor,
    bonusShareMinor, creditPaidMinor, creditShareMinor,
    totalApprovalCents: amountCents + bonusShareMinor + creditShareMinor,
    currencyCode,
  };
}

// The approval pins the exact state it was queued against. Any
// drift between queue and execution (another partial refund, a
// bonus restore, a different total than the checker approved)
// refuses execution; the maker refiles against current state.
function assertRefundPins(plan, expectedRefund, approvalExecution) {
  const pins = expectedRefund || {};
  const mismatch = (pinned, actual) => pinned != null && Number(pinned) !== Number(actual);
  if (mismatch(pins.cashAmountCents, plan.amountCents)
    || mismatch(pins.alreadyRefundedCents, plan.alreadyRefunded)
    || mismatch(pins.bonusPaidMinor, plan.bonusPaidMinor)
    || mismatch(pins.bonusShareMinor, plan.bonusShareMinor)
    || mismatch(pins.creditPaidMinor, plan.creditPaidMinor)
    || mismatch(pins.creditShareMinor, plan.creditShareMinor)
    || mismatch(pins.totalApprovalCents, plan.totalApprovalCents)
    || (approvalExecution && Number(approvalExecution.amountCents) !== plan.totalApprovalCents)) {
    throw new AppError(
      'Order refund state changed since approval was requested; refile the refund',
      409, 'refund_state_changed_since_approval');
  }
}

function assertApprovalExecution(orderId, approvalExecution) {
  if (!approvalExecution) return;
  if (String(approvalExecution.referenceKey || '') !== `order:${orderId}`
    || !approvalExecution.requestedBy || !approvalExecution.approverId
    || String(approvalExecution.requestedBy) === String(approvalExecution.approverId)) {
    throw new AppError('Refund approval does not match this order', 409, 'refund_approval_mismatch');
  }
}

async function reserveRefund({ orderId, requestedAmountCents, fullRefund, reason, actorUserId, requestId, expectedRefund, approvalExecution }) {
  assertApprovalExecution(orderId, approvalExecution);
  return withTransaction(pool, async (client) => {
    // Serialize on the order row before reading any refund state,
    // and replay a settled reservation even when the order has
    // since reached refunded: an executor retry after a crash
    // between settle and the approval flip must replay, not 409.
    const orderLock = await client.query(
      'SELECT id FROM marketplace_orders WHERE id = $1 FOR UPDATE', [orderId]);
    if (!orderLock.rows.length) throw new AppError('Order not found', 404, 'order_not_found');
    const idempotencyKey = stableIdempotencyKey(orderId, requestedAmountCents, requestId);
    const existingResult = await client.query(
      `SELECT *
         FROM marketplace_transaction_refunds
        WHERE idempotency_key = $1
        FOR UPDATE`,
      [idempotencyKey]
    );
    const existing = existingResult.rows[0] || null;
    if (existing && Number(existing.order_id) !== Number(orderId)) {
      throw new AppError('Refund request ID was already used for different payment details', 409, 'refund_idempotency_conflict');
    }
    if (existing && existing.status === 'succeeded') {
      const txResult = await client.query(
        'SELECT * FROM marketplace_transactions WHERE id = $1', [existing.transaction_id]);
      return { order: orderLock.rows[0], transaction: txResult.rows[0] || {}, refund: existing, replay: true };
    }

    const plan = await planRefundOnClient(client, { orderId, requestedAmountCents, fullRefund });
    assertRefundPins(plan, expectedRefund, approvalExecution);
    if (existing) {
      if (Number(existing.amount_cents) !== plan.amountCents
        || Number(existing.transaction_id) !== Number(plan.transaction.id)) {
        throw new AppError('Refund request ID was already used for different payment details', 409, 'refund_idempotency_conflict');
      }
      return { ...plan, refund: existing, replay: true };
    }

    const inserted = await client.query(
      `INSERT INTO marketplace_transaction_refunds
        (order_id, transaction_id, payment_intent_id, amount_cents, reason, idempotency_key, actor_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [orderId, plan.transaction.id, plan.transaction.payment_intent_id, plan.amountCents, String(reason).trim().slice(0, 1000), idempotencyKey, actorUserId || null]
    );
    return { ...plan, refund: inserted.rows[0], replay: false };
  }, 'marketplace_refund_reservation');
}

function verifyProviderRefund(refund, reservation) {
  const paymentIntent = providerPaymentIntentId(refund?.payment_intent);
  if (!refund?.id || (paymentIntent && paymentIntent !== reservation.transaction.payment_intent_id)) {
    throw new AppError('Refund provider identity could not be verified', 503, 'refund_reconciliation_required');
  }
  if (Number(refund.amount) !== Number(reservation.refund.amount_cents)) {
    throw new AppError('Refund provider amount could not be verified', 503, 'refund_reconciliation_required');
  }
  if (refund.currency && String(refund.currency).toLowerCase() !== String(reservation.transaction.currency || 'usd').toLowerCase()) {
    throw new AppError('Refund provider currency could not be verified', 503, 'refund_reconciliation_required');
  }
}

async function settleRefund(reservation, providerRefund) {
  verifyProviderRefund(providerRefund, reservation);
  const status = providerStatus(providerRefund);
  return withTransaction(pool, async (client) => {
    const refundResult = await client.query(
      'SELECT * FROM marketplace_transaction_refunds WHERE id = $1 FOR UPDATE',
      [reservation.refund.id]
    );
    const refund = refundResult.rows[0];
    if (!refund) throw new AppError('Refund reservation was not found', 503, 'refund_reconciliation_required');
    if (refund.status === 'succeeded') return { refund, transaction: reservation.transaction, order: reservation.order, replay: true };

    const transactionResult = await client.query(
      'SELECT * FROM marketplace_transactions WHERE id = $1 FOR UPDATE',
      [refund.transaction_id]
    );
    const transaction = transactionResult.rows[0];
    if (!transaction) throw new AppError('Payment transaction was not found', 503, 'refund_reconciliation_required');

    if (status !== 'succeeded') {
      const updated = await client.query(
        `UPDATE marketplace_transaction_refunds
            SET provider_refund_id = COALESCE(provider_refund_id, $2), status = $3,
                provider_payload = $4, updated_at = CURRENT_TIMESTAMP
          WHERE id = $1
          RETURNING *`,
        [refund.id, providerRefund.id, status, JSON.stringify(providerRefund)]
      );
      return { refund: updated.rows[0], transaction, order: reservation.order, replay: false };
    }

    const nextRefunded = Number(transaction.refunded_amount_cents || 0) + Number(refund.amount_cents);
    if (nextRefunded > Number(transaction.amount_cents)) {
      throw new AppError('Refund would exceed the payment total', 409, 'refund_amount_conflict');
    }
    const fullRefund = nextRefunded === Number(transaction.amount_cents);
    const updatedRefund = await client.query(
      `UPDATE marketplace_transaction_refunds
          SET provider_refund_id = $2, status = 'succeeded', provider_payload = $3,
              settled_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING *`,
      [refund.id, providerRefund.id, JSON.stringify(providerRefund)]
    );
    const updatedTransaction = await client.query(
      `UPDATE marketplace_transactions
          SET refunded_amount_cents = $2,
              status = CASE WHEN $2 = amount_cents THEN 'refunded' ELSE status END,
              last_refund_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING *`,
      [transaction.id, nextRefunded]
    );
    const updatedOrder = await client.query(
      `UPDATE marketplace_orders
          SET status = CASE WHEN $2 THEN 'refunded' ELSE status END,
              refund_reason = $3,
              refunded_at = CASE WHEN $2 THEN CURRENT_TIMESTAMP ELSE refunded_at END,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING *`,
      [reservation.order.id, fullRefund, refund.reason]
    );
    // Notifications audit item 54: the void result rides out of the
    // settlement so the affiliate can be notified after commit.
    let affiliateVoid = null;
    if (fullRefund) {
      // Decision Q3 (2026-10-31): a full refund landing after payout
      // calculation but before transfer voids the claimed commission and
      // adjusts the payout total, in this same transaction. Partial
      // refunds never reach this branch; their commissions are handled by
      // the pro-rate track, not voided in full.
      const { voidClaimedCommissionsForRefund } = require('./affiliatePayoutVoidOnRefund');
      affiliateVoid = await voidClaimedCommissionsForRefund(client, reservation.order.id);
    }
    // Slice 6h (790, D-870): a full refund also resolves any live
    // return on the order, in this same transaction as the money, so
    // the return and the refund can never disagree. Partial refunds
    // never reach this branch: the buyer is still owed the remainder
    // or a replacement, so the return stays live. The resolved return
    // rides out for the post-commit resolution notice.
    // Review fix (MED 2, D-2211): a full refund restocks in this
    // same transaction, idempotently anchored on the reservation
    // rows. Partial refunds never restock: the amount is not
    // itemized and the buyer may keep the goods.
    if (fullRefund) {
      const { restockStockForOrder } = require('./marketplaceStock');
      await restockStockForOrder(client, reservation.order.id);
    }
    // D-2580: every settled refund pro-rates the promo by the
    // cumulative value returned (cash plus the bonus share restored
    // at par) against the discounted order total, in this same
    // transaction. A partial refund reverses that share of the
    // platform funding and keeps the usage slot (the buyer kept part
    // of the order); reaching the full total reverses the discount
    // in full and releases the slot. Idempotent per refund row.
    // D-3168: restore main Credit cumulatively in this same
    // transaction as the refund settlement. Failure rolls the
    // settlement back; the reservation reconciles and retries, so
    // the buyer is never short the Credit share of a refund.
    {
      const creditPaid = Math.max(0, Number(updatedOrder.rows[0]?.credit_paid_minor) || 0);
      const charge = Number(transaction.amount_cents || 0);
      if (creditPaid > 0) {
        const target = charge > 0
          ? Math.floor((creditPaid * nextRefunded) / charge) : creditPaid;
        await require('./marketplaceCreditTender').restoreCreditTenderInTransaction(client, {
          orderId: reservation.order.id, creditPaidMinor: creditPaid,
          targetMinor: target, reason: 'order_refund',
        });
      }
    }
    {
      const orderTotal = Number(updatedOrder.rows[0]?.total_cents || 0);
      const bonusPaid = Math.max(0, Number(updatedOrder.rows[0]?.bonus_paid_minor) || 0);
      const creditPaid = Math.max(0, Number(updatedOrder.rows[0]?.credit_paid_minor) || 0);
      const charge = Number(transaction.amount_cents || 0);
      const bonusReturned = charge > 0
        ? Math.floor((bonusPaid * nextRefunded) / charge) : bonusPaid;
      const creditReturned = charge > 0
        ? Math.floor((creditPaid * nextRefunded) / charge) : creditPaid;
      if (orderTotal > 0) {
        await require('./promoRedemptionService').applyPromoValueReturn(client, {
          surface: 'marketplace', referenceId: reservation.order.id,
          kind: 'refund',
          cumulativeValueCents: Math.min(orderTotal, nextRefunded + bonusReturned + creditReturned),
          originalValueCents: orderTotal,
          currencyCode: transaction.currency || null,
          reason: fullRefund ? 'order_refunded' : 'order_partially_refunded',
          sourceReference: providerRefund.id,
          actorUserId: refund.actor_user_id || null,
          idempotencyKey: `marketplace-refund:${refund.id}:promo`,
        });
      }
    }
    let returnRefunded = null;
    if (fullRefund) {
      const { markReturnRefunded } = require('./affiliateSupplierReturns');
      returnRefunded = await markReturnRefunded(client, {
        orderId: reservation.order.id,
        actorId: refund.actor_user_id || null,
      });
    }
    await client.query(
      `INSERT INTO order_action_log (order_id, action_type, action_details, performed_by)
       VALUES ($1, $2, $3, $4)`,
      [reservation.order.id, fullRefund ? 'refunded' : 'partially_refunded', JSON.stringify({
        refundId: providerRefund.id,
        refundAmountCents: Number(refund.amount_cents),
        cumulativeRefundedAmountCents: nextRefunded,
        reason: refund.reason,
      }), refund.actor_user_id || null]
    );
    return { refund: updatedRefund.rows[0], transaction: updatedTransaction.rows[0], order: updatedOrder.rows[0], replay: false, affiliateVoid, returnRefunded };
  }, 'marketplace_refund_settlement');
}

async function notifyAffiliateVoid(result) {
  // Notifications audit item 54: the refund-void notice fires only after
  // the settlement commits, from the same post-commit spot as the refund
  // notice. Replays notify nobody (the void already happened).
  if (!result?.affiliateVoid?.payouts?.length || result.replay) return;
  const { notifyVoidedAffiliates } = require('./affiliatePayoutVoidOnRefund');
  await notifyVoidedAffiliates(result.affiliateVoid).catch((err) => logger.warn('[marketplaceRefund] affiliate void notification failed', {
    orderId: result?.order?.id,
    error: err.message,
  }));
}

async function notifyMarketplaceRefundSucceeded(result, breakdown = null) {
  const refund = result?.refund;
  const order = result?.order;
  if (!refund || refund.status !== 'succeeded' || result.replay) return;
  // Fire-and-forget: the refund is settled; a notification outage must not
  // block the response or roll anything back.
  notifyRefundIssued({
    userId: order?.customer_id || null,
    idempotencyKey: `marketplace-refund:${refund.id}:succeeded`,
    amountCents: refund.amount_cents,
    currency: result?.transaction?.currency || 'USD',
    surface: 'marketplace_order',
    referenceId: order?.id,
    refundId: refund.provider_refund_id,
    actionUrl: order?.id != null ? `/orders/${order.id}` : null,
    cashAmountCents: breakdown?.cashAmountCents
      ?? Number(refund.amount_cents),
    bonusShareMinor: (breakdown?.bonusShareMinor ?? result?.bonusShareMinor ?? 0)
      + (breakdown?.creditShareMinor ?? result?.creditShareMinor ?? 0),
    totalApprovalCents: breakdown?.totalApprovalCents
      ?? result?.totalApprovalCents
      ?? Number(refund.amount_cents) + (breakdown?.bonusShareMinor ?? result?.bonusShareMinor ?? 0),
  }).catch((err) => logger.warn('[marketplaceRefund] refund notification failed', {
    orderId: order?.id,
    error: err.message,
  }));
}

async function notifyReturnRefundResolved(result) {
  // Slice 6h (790, D-870): a full refund that resolved a return
  // notifies the buyer after the settlement commits, from the same
  // post-commit spot as the refund notice. Replays notify nobody (the
  // return already resolved), and a partial refund leaves the return
  // alone, so there is nothing to notify. A notify failure is logged
  // (and incidented) and never fails the refund.
  if (!result?.returnRefunded || result.replay) return;
  const ret = result.returnRefunded;
  try {
    const { sendNotification } = require('./notificationService');
    const notified = await sendNotification({
      userId: ret.user_id,
      type: 'supplier_return_resolved',
      data: { order_id: ret.order_id, return_id: ret.id, params: { orderId: ret.order_id, outcome: 'refunded' } },
      action_url: `/marketplace/orders/${ret.order_id}`,
      idempotencyKey: `supplier-return-resolved:refunded:${ret.id}`,
    });
    if (notified && notified.success !== true) {
      logger.warn('[marketplaceRefund] return resolution notification failed', {
        orderId: ret.order_id, returnId: ret.id, error: notified.error || 'send_failed',
      });
      try {
        await require('./incidentStore').recordIncident({
          type: 'supplier_return_resolution_notice_failed',
          severity: 'medium',
          message: `Return refunded notice failed for return ${ret.id}`,
          dedupeKey: `supplier-return-resolution-notify:refunded:${ret.id}`,
          details: { orderId: ret.order_id, returnId: ret.id, error: notified.error || 'send_failed' },
        });
      } catch (incidentError) {
        logger.warn('[marketplaceRefund] return resolution notice incident failed', {
          orderId: ret.order_id, error: incidentError.message,
        });
      }
    }
  } catch (err) {
    logger.warn('[marketplaceRefund] return resolution notification failed', {
      orderId: ret?.order_id, returnId: ret?.id, error: err.message,
    });
  }
}


/**
 * Full refund of an order paid entirely with Bonus Credit. There
 * is no provider charge to reverse, so settlement is local and
 * atomic: order refunded, stock restocked, affiliate voided,
 * return resolved, then bonus restored and earn clawed back in
 * full. Partial refunds of bonus-only orders are parked (named):
 * the bonus restore is cumulative-fraction based and a partial
 * gross amount has no cash leg to anchor the fraction yet.
 *
 * HIGH6: bonus is money. This path goes through the same dual
 * approval gate as a Stripe refund (amount = the bonus value,
 * not the zero cash charge), and the order status is checked
 * against a refundable whitelist under the row lock, with the
 * bonus-only invariants re-verified on the locked transaction,
 * so a pending/cancelled order or a raced state change can
 * never settle as a refund.
 */
const BONUS_ONLY_REFUNDABLE_STATUSES = REFUNDABLE_STATUSES;

async function probeBonusOnlyOrder(orderId) {
  const { rows } = await pool.query(
    `SELECT o.id, o.customer_id, o.status, o.total_cents, o.bonus_paid_minor, o.credit_paid_minor, o.discount_cents,
            o.currency_code,
            mt.id AS transaction_id, mt.amount_cents, mt.payment_intent_id, mt.currency
       FROM marketplace_orders o
       LEFT JOIN marketplace_transactions mt ON mt.order_id = o.id
      WHERE o.id = $1
      ORDER BY mt.created_at DESC, mt.id DESC LIMIT 1`,
    [orderId],
  );
  const row = rows[0] || null;
  if (!row) return null;
  // D-2478: zero-charge orders settle locally whether Bonus Credit,
  // a promo, or both covered the total (promo:/bonus: marker).
  const isBonusOnly = Number(row.amount_cents) === 0
    && /^(bonus|promo|credit):/.test(String(row.payment_intent_id || ''))
    && (Math.max(0, Number(row.bonus_paid_minor) || 0) > 0
      || Math.max(0, Number(row.credit_paid_minor) || 0) > 0
      || Math.max(0, Number(row.discount_cents) || 0) > 0);
  return isBonusOnly ? row : null;
}

function bonusOnlyCurrency(row) {
  return String(row.currency_code || row.currency || 'USD').toUpperCase();
}

// Post-commit aftermath, idempotent by construction (cumulative
// clawback + cumulative restore): run on the fresh settle AND on
// replay, so a process death between the local settlement and
// the bonus restore is healed by the next refund call instead
// of stranding the customer's bonus forever.
async function reconcileBonusOnlyAftermath(row, orderId) {
  const cashback = require('./creditCashbackService');
  await cashback.adjustForRefund({
    referenceType: 'marketplace_order', referenceId: String(orderId),
    refundFractionBps: 10000, reason: 'refund',
  }).catch((err) => logger.warn('[marketplaceRefund] bonus-only earn clawback failed', {
    orderId, error: err.message,
  }));
  if (Math.max(0, Number(row.bonus_paid_minor) || 0) > 0) {
    await require('./bonusTenderService').restoreBonusTenderFull({
      userId: row.customer_id, currencyCode: bonusOnlyCurrency(row),
      referenceType: 'marketplace_order', referenceId: String(orderId),
      reason: 'bonus_only_refund',
    });
  }
  // D-3168: Credit-only zero-charge orders refund their Credit in
  // full through the same cumulative restore (idempotent replay).
  if (Math.max(0, Number(row.credit_paid_minor) || 0) > 0) {
    await require('./marketplaceCreditTender').restoreCreditTender({
      orderId, creditPaidMinor: Number(row.credit_paid_minor),
      reason: 'zero_charge_refund',
    });
  }
}

async function settleBonusOnlyRefund({ orderId, requestedAmountCents, fullRefund, reason, actorUserId, requestId, dualApproval, skipDualApproval, expectedRefund, approvalExecution }) {
  assertApprovalExecution(orderId, approvalExecution);
  const row = await probeBonusOnlyOrder(orderId);
  if (!row) return null;
  if (row.status === 'refunded') {
    await reconcileBonusOnlyAftermath(row, orderId);
    return {
      order: row, transaction: { id: row.transaction_id, amount_cents: 0, currency: row.currency },
      refund: { id: null, status: 'succeeded', amount_cents: 0, provider_refund_id: null },
      replay: true,
    };
  }
  if (!BONUS_ONLY_REFUNDABLE_STATUSES.includes(row.status)) {
    throw new AppError('Order is not refundable in its current state', 409, 'order_not_refundable');
  }
  const totalCents = Math.max(0, Number(row.total_cents) || 0);
  if (fullRefund !== true
    && !(Number.isSafeInteger(requestedAmountCents) && requestedAmountCents >= totalCents)) {
    throw new AppError(
      'Partial refunds of zero-charge orders are not supported yet; refund the full order or contact support.',
      409, 'bonus_only_partial_refund_unsupported');
  }
  // Dual approval (ADM-016) applies to bonus money exactly as to
  // cash: queue before any local settlement, amount pinned to
  // the bonus value being returned. The executor re-runs with
  // skipDualApproval and settles idempotently.
  if (dualApproval && !skipDualApproval) {
    const { requestMoneyMovementApproval } = require('./dualApprovalService');
    const gate = await requestMoneyMovementApproval({
      movementType: dualApproval.movementType,
      forceQueue: true,
      referenceKey: dualApproval.referenceKey,
      amountCents: Math.max(0, Number(row.bonus_paid_minor) || 0) + Math.max(0, Number(row.credit_paid_minor) || 0),
      currencyCode: bonusOnlyCurrency(row),
      requestedBy: dualApproval.requestedBy,
      idempotencyKey: dualApproval.idempotencyKey,
      payload: {
        ...dualApproval.payload, orderId,
        cashAmountCents: 0,
        bonusShareMinor: Math.max(0, Number(row.bonus_paid_minor) || 0),
        bonusPaidMinor: Math.max(0, Number(row.bonus_paid_minor) || 0),
        creditShareMinor: Math.max(0, Number(row.credit_paid_minor) || 0),
        creditPaidMinor: Math.max(0, Number(row.credit_paid_minor) || 0),
        alreadyRefundedCents: 0,
        totalApprovalCents: Math.max(0, Number(row.bonus_paid_minor) || 0)
          + Math.max(0, Number(row.credit_paid_minor) || 0),
      },
    });
    if (gate.queued) {
      return {
        order: row,
        transaction: { id: row.transaction_id, amount_cents: 0, currency: row.currency || 'usd' },
        refund: { id: null, status: 'pending', amount_cents: 0, provider_refund_id: null },
        replay: false, dualApproval: gate,
      };
    }
  }
  const result = await withTransaction(pool, async (client) => {
    const locked = await client.query(
      'SELECT * FROM marketplace_orders WHERE id = $1 FOR UPDATE', [orderId]);
    const order = locked.rows[0];
    if (!order) throw new AppError('Order not found', 404, 'order_not_found');
    if(order.hub_marketplace_order_id)throw new AppError('Use Hub Station dispute workflow',409,'hub_commerce_order');
    if (order.status === 'refunded') return { order, replay: true };
    // Status whitelist under the lock: the probe above is stale
    // by the time we settle, and only a paid/processing/completed
    // order may move to refunded.
    if (!BONUS_ONLY_REFUNDABLE_STATUSES.includes(order.status)) {
      throw new AppError('Order is not refundable in its current state', 409, 'order_not_refundable');
    }
    const lockedTx = await client.query(
      'SELECT * FROM marketplace_transactions WHERE id = $1 FOR UPDATE', [row.transaction_id]);
    const tx = lockedTx.rows[0];
    if (!tx || Number(tx.order_id) !== Number(orderId)
      || Number(tx.amount_cents) !== 0
      || !/^(bonus|promo|credit):/.test(String(tx.payment_intent_id || ''))
      || (Math.max(0, Number(order.bonus_paid_minor) || 0) <= 0
        && Math.max(0, Number(order.credit_paid_minor) || 0) <= 0
        && Math.max(0, Number(order.discount_cents) || 0) <= 0)) {
      throw new AppError('Order is not a zero-charge order', 409, 'order_not_bonus_only');
    }
    // Execution re-checks the approved total under the lock: the
    // bonus stamp the checker approved is the bonus restored.
    assertRefundPins({
      amountCents: 0, alreadyRefunded: 0,
      bonusPaidMinor: Math.max(0, Number(order.bonus_paid_minor) || 0),
      bonusShareMinor: Math.max(0, Number(order.bonus_paid_minor) || 0),
      creditPaidMinor: Math.max(0, Number(order.credit_paid_minor) || 0),
      creditShareMinor: Math.max(0, Number(order.credit_paid_minor) || 0),
      totalApprovalCents: Math.max(0, Number(order.bonus_paid_minor) || 0)
        + Math.max(0, Number(order.credit_paid_minor) || 0),
    }, expectedRefund, approvalExecution);
    const updatedOrder = await client.query(
      `UPDATE marketplace_orders
          SET status = 'refunded', refund_reason = $2,
              refunded_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND status = ANY($3::text[]) RETURNING *`,
      [orderId, String(reason).trim().slice(0, 1000), BONUS_ONLY_REFUNDABLE_STATUSES],
    );
    if (!updatedOrder.rows.length) {
      throw new AppError('Order is not refundable in its current state', 409, 'order_not_refundable');
    }
    await client.query(
      `UPDATE marketplace_transactions
          SET status = 'refunded', last_refund_at = CURRENT_TIMESTAMP,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $1`,
      [row.transaction_id],
    );
    const { voidClaimedCommissionsForRefund } = require('./affiliatePayoutVoidOnRefund');
    const affiliateVoid = await voidClaimedCommissionsForRefund(client, orderId);
    const { restockStockForOrder } = require('./marketplaceStock');
    await restockStockForOrder(client, orderId);
    // D-2478: the full zero-charge refund releases the promo slot.
    await require('./promoRedemptionService').reversePromo(client, {
      surface: 'marketplace', referenceId: orderId, reason: 'order_refunded' });
    const { markReturnRefunded } = require('./affiliateSupplierReturns');
    const returnRefunded = await markReturnRefunded(client, {
      orderId, actorId: actorUserId || null,
    });
    await client.query(
      `INSERT INTO order_action_log (order_id, action_type, action_details, performed_by)
       VALUES ($1, 'refunded', $2, $3)`,
      [orderId, JSON.stringify({
        refundAmountCents: 0, bonusPaidMinor: Number(order.bonus_paid_minor),
        reason: String(reason).trim().slice(0, 1000), bonusOnly: true,
      }), actorUserId || null],
    );
    return { order: updatedOrder.rows[0], affiliateVoid, returnRefunded, replay: false };
  }, 'marketplace_bonus_refund_settlement');
  await reconcileBonusOnlyAftermath(
    { ...row, customer_id: result.order?.customer_id || row.customer_id }, orderId);
  return {
    ...result,
    transaction: { id: row.transaction_id, amount_cents: 0, currency: row.currency || 'usd' },
    refund: {
      id: null, status: 'succeeded', amount_cents: 0, provider_refund_id: null,
    },
  };
}

async function processMarketplaceRefund({ orderId, requestedAmountCents, fullRefund, reason, actorUserId, requestId, dualApproval, skipDualApproval, expectedRefund, approvalExecution }) {
  if (!reason || !String(reason).trim()) throw new AppError('Refund reason required', 400, 'refund_reason_required');
  assertApprovalExecution(orderId, approvalExecution);
  // Bonus-only orders (slice D) never touched Stripe: settle
  // locally, restore the bonus in full, restock, void affiliate.
  const bonusOnly = await settleBonusOnlyRefund({
    orderId, requestedAmountCents, fullRefund, reason, actorUserId, requestId,
    dualApproval, skipDualApproval, expectedRefund, approvalExecution,
  });
  if (bonusOnly) return bonusOnly;
  if (!stripe) throw new AppError('Refunds are temporarily unavailable. Please contact support.', 503, 'refund_unavailable');
  // ADM-016: dual approval for every money movement (forceQueue).
  // The plan is computed under the order lock WITHOUT inserting a
  // refund reservation: a pending reservation is indistinguishable
  // from a crashed execution, so the reconciliation sweep executed
  // queued-but-unapproved refunds (and rejected ones) on its next
  // pass. Nothing durable exists for the sweep to execute until
  // the executor reserves after a second admin approves. The
  // approval amount is the total value returned, cash plus the
  // bonus share restored at par, pinned in the payload and
  // re-checked under lock at execution.
  if (dualApproval && !skipDualApproval) {
    const plan = await withTransaction(pool, (client) => planRefundOnClient(client, {
      orderId, requestedAmountCents, fullRefund,
    }), 'marketplace_refund_plan');
    const { requestMoneyMovementApproval } = require('./dualApprovalService');
    const gate = await requestMoneyMovementApproval({
      movementType: dualApproval.movementType,
      forceQueue: true,
      referenceKey: dualApproval.referenceKey,
      amountCents: plan.totalApprovalCents,
      currencyCode: plan.currencyCode,
      requestedBy: dualApproval.requestedBy,
      idempotencyKey: dualApproval.idempotencyKey,
      payload: {
        ...dualApproval.payload, orderId,
        cashAmountCents: plan.amountCents,
        bonusShareMinor: plan.bonusShareMinor,
        bonusPaidMinor: plan.bonusPaidMinor,
        creditShareMinor: plan.creditShareMinor,
        creditPaidMinor: plan.creditPaidMinor,
        alreadyRefundedCents: plan.alreadyRefunded,
        totalApprovalCents: plan.totalApprovalCents,
        orderStatus: plan.order.status,
      },
    });
    if (gate.queued) {
      return {
        order: plan.order, transaction: plan.transaction,
        refund: { id: null, status: 'pending', amount_cents: plan.amountCents, provider_refund_id: null },
        bonusShareMinor: plan.bonusShareMinor,
        creditShareMinor: plan.creditShareMinor,
        totalApprovalCents: plan.totalApprovalCents,
        replay: !!gate.replay, dualApproval: gate,
      };
    }
  }
  const reservation = await reserveRefund({
    orderId, requestedAmountCents, fullRefund, reason, actorUserId, requestId,
    expectedRefund, approvalExecution,
  });
  if (reservation.refund.status === 'succeeded') {
    return { ...reservation, replay: true };
  }

  let providerRefund;
  try {
    providerRefund = reservation.refund.provider_refund_id
      ? await stripe.refunds.retrieve(reservation.refund.provider_refund_id)
      : await stripe.refunds.create({
        payment_intent: reservation.transaction.payment_intent_id,
        amount: Number(reservation.refund.amount_cents),
        metadata: {
          orderId: String(orderId),
          reason: String(reservation.refund.reason).slice(0, 500),
        },
      }, { idempotencyKey: reservation.refund.idempotency_key });
  } catch (error) {
    throw new AppError('Refund provider result requires reconciliation before retry', 503, 'refund_reconciliation_required');
  }
  const result = await settleRefund(reservation, providerRefund);
  // Cashback clawback by cumulative refunded fraction (slice C);
  // best-effort, the sweep reconciles from the transaction.
  require('./retailCashbackService').hookRetailCashback(orderId, 'refund');
  await notifyMarketplaceRefundSucceeded(result, {
    cashAmountCents: Number(reservation.refund.amount_cents),
    bonusShareMinor: reservation.bonusShareMinor || 0,
    creditShareMinor: reservation.creditShareMinor || 0,
    creditShareMinor: reservation.creditShareMinor || 0,
    totalApprovalCents: reservation.totalApprovalCents
      || Number(reservation.refund.amount_cents),
  });
  await notifyAffiliateVoid(result);
  await notifyReturnRefundResolved(result);
  return {
    ...result,
    bonusShareMinor: reservation.bonusShareMinor || 0,
    creditShareMinor: reservation.creditShareMinor || 0,
    totalApprovalCents: reservation.totalApprovalCents
      || Number(reservation.refund.amount_cents),
  };
}

// Defense in depth for reservations queued before the queue path
// stopped inserting them (and any future writer that reserves
// before approval): a reservation whose marketplace_refund
// approval has not executed must never move money through
// reconciliation, whether the checker has not decided yet or
// rejected it. A refile after rejection reuses the payload
// requestId (only the approval idempotency key is suffixed), so
// the LATEST matching approval decides: an executed refile wins
// over the rejected history it superseded, while a genuinely
// pending or rejected latest approval still blocks. Approval ids
// are BIGSERIAL, so the refile inserted after the rejection
// always carries the higher id. Once a provider refund exists
// the money already moved and settlement accounting must proceed.
async function assertNoPendingDualApproval(reservation) {
  if (reservation.refund.provider_refund_id) return;
  const { rows } = await pool.query(
    `SELECT id, status FROM money_movement_approvals
      WHERE movement_type = 'marketplace_refund'
        AND payload->>'orderId' = $1
        AND $2 = 'marketplace:' || $1 || ':' || (payload->>'requestId')
      ORDER BY id DESC
      LIMIT 1`,
    [String(reservation.order.id), reservation.refund.idempotency_key]
  );
  if (rows.length && rows[0].status !== 'executed') {
    throw new AppError(
      'Refund is awaiting dual approval and cannot be reconciled yet',
      409, 'refund_dual_approval_pending');
  }
}

async function reconcileMarketplaceRefundReservation(reservation) {
  if (!reservation?.refund?.id || !reservation.transaction?.payment_intent_id) {
    throw new AppError('Refund reservation is incomplete', 503, 'refund_reconciliation_required');
  }
  if (reservation.refund.status === 'succeeded') return { ...reservation, replay: true };
  await assertNoPendingDualApproval(reservation);
  if (!stripe) throw new AppError('Refunds are temporarily unavailable. Please contact support.', 503, 'refund_unavailable');
  let providerRefund;
  try {
    providerRefund = reservation.refund.provider_refund_id
      ? await stripe.refunds.retrieve(reservation.refund.provider_refund_id)
      : await stripe.refunds.create({
        payment_intent: reservation.transaction.payment_intent_id,
        amount: Number(reservation.refund.amount_cents),
        metadata: { orderId: String(reservation.order.id), reason: String(reservation.refund.reason).slice(0, 500) },
      }, { idempotencyKey: reservation.refund.idempotency_key });
  } catch (error) {
    throw new AppError('Refund provider result requires reconciliation before retry', 503, 'refund_reconciliation_required');
  }
  const result = await settleRefund(reservation, providerRefund);
  require('./retailCashbackService').hookRetailCashback(reservation.order.id, 'refund');
  await notifyMarketplaceRefundSucceeded(result, {
    cashAmountCents: Number(reservation.refund.amount_cents),
    bonusShareMinor: reservation.bonusShareMinor || 0,
    creditShareMinor: reservation.creditShareMinor || 0,
    creditShareMinor: reservation.creditShareMinor || 0,
    totalApprovalCents: reservation.totalApprovalCents
      || Number(reservation.refund.amount_cents),
  });
  await notifyAffiliateVoid(result);
  await notifyReturnRefundResolved(result);
  return result;
}

module.exports = {
  processMarketplaceRefund,
  reconcileMarketplaceRefundReservation,
  reserveRefund,
  settleRefund,
  notifyReturnRefundResolved,
  notifyMarketplaceRefundSucceeded,
  stableIdempotencyKey,
};
