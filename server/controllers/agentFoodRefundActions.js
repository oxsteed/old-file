'use strict';

/**
 * Agent food-order refunds.
 *
 * POST /agent/food-orders/:id/refund (grant-gated: issue_refunds)
 *
 * Support-console refund for a single food order. The money behavior depends
 * on the order's canonical payment method (food_orders.metadata.paymentMode):
 *
 * - restaurant_credit: re-credits the customer's restaurant wallet via
 *   refundWalletDebitForReference (the exact inverse of the placement debit).
 *   Rail convention: the wallet write fails OPEN when the credit rail is
 *   disabled (the central-journal mirror is queued in
 *   credit_dual_posting_backfill in the same transaction and replayed when
 *   the rail is re-enabled), and fails CLOSED on a frozen rail. Inherited
 *   from the existing wallet path; this endpoint adds no new rail policy.
 * - oxsteed_credit: re-credits via refundCreditForReferenceInTransaction, the
 *   standard credit posting path. Rail convention: credit refunds settle an
 *   existing customer obligation, so they post directly to the journal
 *   WITHOUT the rail-enabled gate, exactly like the kitchen order-status
 *   refund path (foodController.updateOrderStatus) and the chat credit
 *   refunds. A disabled rail must not strand customer money; new
 *   money-initiation paths stay rail-gated elsewhere.
 * - direct_payment / pay_at_restaurant: NOTHING is returned automatically.
 *   The order is marked refunded with a "manual settlement required"
 *   operator note. No silent partials, no fake money movement.
 * - pay_now / card: a real Stripe refund is issued through the shared
 *   kitchen refund path (refundFoodOrderCardPayment). The order must be
 *   paid and carry a Stripe payment intent; otherwise the attempt is
 *   rejected with a clear 422 and nothing is marked refunded.
 *
 * Fail-closed: the order row is updated only AFTER the re-credit succeeds,
 * inside the same transaction. If the re-credit cannot complete, the whole
 * transaction rolls back and the order is NOT marked refunded.
 *
 * Idempotency: the order row is locked (FOR UPDATE) and its status/payment
 * state is checked first, so a repeated call returns a clean non-error
 * without double-crediting. The underlying services are also idempotent:
 * the wallet refund is deduped by ledger lookup, and the OxSteed credit
 * refund reuses the kitchen path's journal idempotency key
 * (food-order:<id>:oxsteed-credit-refund), so a kitchen refund and an agent
 * refund for the same order can never double-credit.
 *
 * Audit: every attempt that mutates the order writes an admin_audit_log row
 * via logAdminAction with the transaction client, so the mutation and its
 * audit row commit or roll back together (fail-closed audit).
 *
 * No migration: refund metadata is stamped into food_orders.metadata
 * (JSONB), which already carries paymentMode. Migration 660 is unused and
 * intentionally not consumed.
 */

const pool = require('../db');
const { AppError } = require('../middleware/errorHandler');
const { withTransaction } = require('../utils/transaction');
const logger = require('../utils/logger');
const { refundWalletDebitForReference } = require('../services/foodWalletService');
const { refundCreditForReferenceInTransaction } = require('../services/oxsteedCreditService');
const { notifyRefundIssued } = require('../services/refundNotification');
const {
  canonicalFoodPaymentMode,
  executeAllocatedTenderRefund,
} = require('../services/restaurantPosPaymentLedgerService');
const { logAdminAction } = require('../services/auditService');
const { readRefundedCents, withRefundedCents, remainingCents } = require('../services/foodOrderRefundCounter');

// Canonical payment modes, mirroring FOOD_PAYMENT_MODE_ALIASES in
// foodController.js (including legacy aliases found on older order rows).
const PAYMENT_MODE_ALIASES = {
  pay_at_counter: 'pay_at_restaurant',
  pay_at_restaurant: 'pay_at_restaurant',
  wallet_credit: 'restaurant_credit',
  restaurant_credit: 'restaurant_credit',
  oxsteed_credit: 'oxsteed_credit',
  oxsteedCredit: 'oxsteed_credit',
  credit: 'oxsteed_credit',
  pay_now: 'pay_now',
  card: 'card',
  direct: 'direct_payment',
  direct_payment: 'direct_payment',
  off_platform: 'direct_payment',
};

// Target order status per current status, mirroring ORDER_TRANSITIONS in
// foodController.js (refunded is only reachable from completed/cancelled).
const REFUND_TARGET_STATUS = {
  received: 'cancelled',
  accepted: 'cancelled',
  preparing: 'cancelled',
  ready: 'cancelled',
  completed: 'refunded',
  cancelled: 'refunded',
};

function parsePositiveInt(value) {
  const n = Number.parseInt(String(value), 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function normalizePaymentMode(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return PAYMENT_MODE_ALIASES[trimmed] || null;
}

function readPaymentMode(order) {
  // Fix11 A: shared canonical reader, so restaurantPaymentMode-only
  // and legacy payment_mode orders route the same here as on the
  // admin and POS money paths instead of 422ing as unknown.
  return canonicalFoodPaymentMode(order);
}

/**
 * Pure eligibility check shared by the refund endpoint and the support
 * console's Customer 360 view. Mirrors the endpoint's rejection order so the
 * client only offers the refund button when the server would accept the
 * attempt:
 * - already refunded -> not eligible (the endpoint replays a clean non-error)
 * - unknown payment mode -> 422 refund_payment_mode_unknown
 * - status outside REFUND_TARGET_STATUS -> 409 refund_invalid_order_status
 * - restaurant_credit without a customer wallet -> 422 refund_wallet_no_customer
 * - oxsteed_credit with zero total -> 422 refund_zero_total
 * - pay_now/card without a captured card payment -> 422 refund_card_not_paid
 */
function getFoodOrderRefundEligibility(order) {
  const status = order?.status;
  const paymentStatus = order?.payment_status;
  if (status === 'refunded' || paymentStatus === 'refunded') {
    return { eligible: false, reason: 'already_refunded' };
  }
  const paymentMethod = readPaymentMode(order);
  if (!paymentMethod) {
    return { eligible: false, reason: 'refund_payment_mode_unknown' };
  }
  if (!REFUND_TARGET_STATUS[status]) {
    return { eligible: false, reason: 'refund_invalid_order_status' };
  }
  if (paymentMethod === 'restaurant_credit' && !order.customer_id) {
    return { eligible: false, reason: 'refund_wallet_no_customer' };
  }
  const totalCents = Math.max(0, Math.round(Number(order.total_cents || 0)));
  if (paymentMethod === 'oxsteed_credit' && totalCents <= 0) {
    return { eligible: false, reason: 'refund_zero_total' };
  }
  if ((paymentMethod === 'pay_now' || paymentMethod === 'card')
      && (paymentStatus !== 'paid' || !order.stripe_payment_intent_id)) {
    return { eligible: false, reason: 'refund_card_not_paid' };
  }
  return { eligible: true, reason: null };
}

async function executeAgentFoodRefund(client, { req, orderId, reason, requestIdempotencyKey, skipDualApproval = false, expectedAmountCents }) {

      const { rows: [order] } = await client.query(
        'SELECT * FROM food_orders WHERE id = $1 FOR UPDATE',
        [orderId]
      );
      if (!order) throw new AppError('Food order not found', 404, 'food_order_not_found');

      // Idempotency via state check: an already-refunded order returns a clean
      // non-error and never touches money again.
      if (order.status === 'refunded' || order.payment_status === 'refunded') {
        return {
          replayed: true,
          order,
          paymentMethod: readPaymentMode(order),
        };
      }

      const paymentMethod = readPaymentMode(order);
      if (!paymentMethod) {
        throw new AppError(
          'This order has no recorded payment method, so the refund cannot be routed',
          422,
          'refund_payment_mode_unknown'
        );
      }
      const targetStatus = REFUND_TARGET_STATUS[order.status];
      if (!targetStatus) {
        throw new AppError(
          `Orders in status '${order.status}' cannot be refunded from the agent console`,
          409,
          'refund_invalid_order_status'
        );
      }

      const totalCents = Math.max(0, Math.round(Number(order.total_cents || 0)));
      const currencyCode = typeof order.currency_code === 'string' && order.currency_code.trim()
        ? order.currency_code.trim().toUpperCase().slice(0, 3)
        : 'USD';
      // Shared counter (finding 3): the agent refunds only the remainder
      // after any prior admin (or kitchen) refund, never the full total
      // again. An order already fully refunded through another path but
      // not yet marked refunded fails closed here instead of moving money.
      const alreadyRefundedCents = readRefundedCents(order.metadata);
      const remainderCents = Math.max(0, totalCents - alreadyRefundedCents);
      // Bonus tender: remainder is gross; only its cash share
      // moves through wallet/Credit/Stripe.
      const cashRemainderCents = require('../services/bonusTenderService')
        .cashPortionOfGrossRefund({
          totalMinor: totalCents,
          bonusMinor: Math.max(0, Number(order.bonus_paid_minor) || 0),
          alreadyRefundedGrossMinor: alreadyRefundedCents,
          refundGrossMinor: remainderCents,
        });
      if (remainderCents <= 0) {
        throw new AppError('Order has already been fully refunded', 400, 'food_refund_already_fully_refunded');
      }
      if (!skipDualApproval) {
        const gate = await require('../services/dualApprovalService').requestMoneyMovementApproval({
          movementType: 'agent_food_refund', referenceKey: `food_order:${orderId}`,
          forceQueue: true,
          amountCents: remainderCents, currencyCode, requestedBy: req.user.id,
          idempotencyKey: requestIdempotencyKey || `agent-food-refund:${orderId}`,
          payload: { orderId, reason, makerAdminId: req.user.id, expectedAmountCents: remainderCents, alreadyRefundedCents },
        });
        if (gate.queued) return { gate };
      } else if (expectedAmountCents !== remainderCents) {
        throw new AppError('Order amount changed since approval request',409,'food_refund_state_changed');
      }
      const beforeState = {
        status: order.status,
        payment_status: order.payment_status,
        payment_method: paymentMethod,
        total_cents: totalCents,
        currency_code: currencyCode,
      };

      // money: { kind, ... } where kind is restaurant_credit | oxsteed_credit | manual.
      // Any throw below rolls the transaction back: the order is NEVER marked
      // refunded unless the re-credit actually landed.
      let money;
      if (paymentMethod === 'restaurant_credit') {
        // Fix12 C: allocate against the original wallet tenders
        // (per portion, crediting each tendering customer) so the
        // POS cap sees this leg as returned; beside a mixed tender
        // the leg scopes to the wallet balance and the cash leg
        // exits at the POS. No tender / uncoverable legacy rows
        // fall back to the historical lump debit reversal.
        const allocated = cashRemainderCents > 0
          ? await executeAllocatedTenderRefund(client, {
            order,
            kind: 'wallet',
            amountCents: cashRemainderCents,
            grossAmountCents: remainderCents,
            currencyCode,
            baseIdempotencyKey: `food-order:${order.id}:wallet-credit-refund`,
            actorType: 'admin',
            source: 'agent_restaurant_credit_refund',
            description: `Agent refund for food order #${order.id}`,
            createdByUserId: req.user?.id || null,
            reason,
            metadata: { agentRefund: true, refundReason: reason.slice(0, 500) },
            extraMetadata: { agentRefund: true },
            // Fix13: fallback amount is leg-scoped by the helper.
            fallback: async (fallbackAmountCents) => {
              if (!order.customer_id) {
                throw new AppError(
                  'This restaurant-credit order has no customer wallet to re-credit; settle it manually',
                  422,
                  'refund_wallet_no_customer'
                );
              }
              const refundResult = await refundWalletDebitForReference(client, {
                restaurantId: order.restaurant_id,
                customerId: order.customer_id,
                currencyCode,
                amountCents: fallbackAmountCents,
                orderReferenceId: String(order.id),
                description: `Agent refund for food order #${order.id}`,
                createdByUserId: req.user?.id || null,
                correlationId: `agent-food-refund:${order.id}`,
                actorType: 'admin',
                metadata: {
                  orderId: order.id,
                  agentRefund: true,
                  reason: reason.slice(0, 500),
                },
              });
              const entry = refundResult.entry || {};
              return {
                refunded: refundResult.refunded,
                reason: refundResult.reason || null,
                amountCents: Math.round(Number(entry.amount_cents || 0)),
                refundId: entry.id != null ? String(entry.id) : null,
                wallet: {
                  accountId: refundResult.account?.id || entry.account_id || null,
                  refundLedgerEntryId: entry.id || null,
                  originalLedgerEntryId: entry.metadata?.originalDebitEntryId || null,
                  balanceAfterCents: entry.balance_after_cents ?? null,
                },
                entry,
                account: refundResult.account || null,
              };
            },
          })
          : { refunded: true, amountCents: 0, portions: [], fallbackResult: null };
        if (!allocated.refunded && !allocated.legAlreadyExited) {
          // Fail closed: refundWalletDebitForReference reports (rather than
          // throws) when the original debit is missing. Never mark the order
          // refunded when no money moved. Fix14 zero-leg align: a
          // leg that already exited at the POS is not a failure;
          // proceed amount zero like the Credit path, stamp zero
          // additional gross, and the cash leg exits at the POS.
          throw new AppError(
            allocated.fallbackResult?.reason === 'debit_not_found'
              ? 'No restaurant-credit debit was found for this order, so nothing was re-credited'
              : 'The restaurant-credit re-credit could not be completed',
            409,
            'refund_wallet_failed',
            { walletReason: allocated.fallbackResult?.reason || null }
          );
        }
        const singlePortion = allocated.portions?.length === 1
          ? allocated.portions[0] : null;
        const fallbackEntry = allocated.fallbackResult?.entry || {};
        const balanceAfterCents = singlePortion
          ? (singlePortion.walletRefund?.entry?.balance_after_cents ?? null)
          : (allocated.fallbackResult?.wallet?.balanceAfterCents ?? null);
        money = {
          kind: 'restaurant_credit',
          amountCents: allocated.amountCents,
          currencyCode,
          ledgerEntryId: allocated.refundId
            || (fallbackEntry.id != null ? String(fallbackEntry.id) : null),
          balanceAfterCents: balanceAfterCents == null ? null : Number(balanceAfterCents),
          balanceBeforeCents: balanceAfterCents != null
            ? Number(balanceAfterCents) - allocated.amountCents : null,
          allocated: Boolean(allocated.allocated),
          legScoped: Boolean(allocated.legScoped),
          grossLegCents: allocated.grossLegCents ?? remainderCents,
        };
      } else if (paymentMethod === 'oxsteed_credit') {
        // Guest Credit orders refund against the original Credit purchase
        // (keyed by order reference), so no customer account is required.
        if (totalCents <= 0) {
          throw new AppError(
            'This order has a zero total, so there is nothing to refund',
            422,
            'refund_zero_total'
          );
        }
        // Fix12 C: allocate against the original Credit tenders
        // per portion and record the POS refund rows (this path
        // recorded none, so the POS cap re-credited the leg);
        // beside a mixed tender the leg scopes and cash exits at
        // the POS. The online no-tender shape keeps the lump
        // reference refund under the shared bare key.
        const allocated = cashRemainderCents > 0
          ? await executeAllocatedTenderRefund(client, {
            order,
            kind: 'oxsteed_credit',
            amountCents: cashRemainderCents,
            grossAmountCents: remainderCents,
            currencyCode,
            baseIdempotencyKey: `food-order:${order.id}:oxsteed-credit-refund`,
            actorType: 'admin',
            source: 'agent_oxsteed_credit_refund',
            createdByUserId: req.user?.id || null,
            reason,
            requestIp: req.ip || null,
            metadata: { agentRefund: true, refundReason: reason.slice(0, 500) },
            extraMetadata: { agentRefund: true },
            fallback: async (fallbackAmountCents) => {
              const refundResult = await refundCreditForReferenceInTransaction(client, {
                referenceType: 'food_order',
                referenceId: String(order.id),
                amountCents: fallbackAmountCents,
                // Shared with the kitchen order-status refund path: if the kitchen
                // already refunded this order, the journal replays instead of
                // double-crediting.
                idempotencyKey: `food-order:${order.id}:oxsteed-credit-refund`,
                actorUserId: req.user?.id || null,
                actorType: 'admin',
                reason,
                correlationId: `agent-food-refund:${order.id}`,
                requestIp: req.ip || null,
                metadata: {
                  orderId: order.id,
                  agentRefund: true,
                  restaurantId: order.restaurant_id,
                },
              });
              return {
                refunded: true,
                amountCents: fallbackAmountCents,
                refundId: refundResult?.transaction?.id != null
                  ? String(refundResult.transaction.id) : null,
                creditTransactionId: refundResult?.transaction?.id || null,
                replayed: Boolean(refundResult?.replayed),
              };
            },
          })
          : { refunded: true, amountCents: 0, portions: [], fallbackResult: null };
        money = {
          kind: 'oxsteed_credit',
          amountCents: allocated.amountCents,
          currencyCode,
          transactionId: allocated.refundId || null,
          replayed: Boolean(allocated.fallbackResult?.replayed
            || allocated.portions?.some((portion) => portion.creditRefund?.replayed)),
          allocated: Boolean(allocated.allocated),
          legScoped: Boolean(allocated.legScoped),
          grossLegCents: allocated.grossLegCents ?? remainderCents,
        };
      } else if (paymentMethod === 'pay_at_restaurant' || paymentMethod === 'direct_payment') {
        // No automatic money movement exists for these methods: the payment
        // happened (or will happen) outside the platform. Mark refunded and
        // leave settlement to the operator. Never a silent partial, never a
        // fake money movement.
        money = {
          kind: 'manual',
          amountCents: remainderCents,
          currencyCode,
          manualSettlementRequired: true,
          operatorNote: paymentMethod === 'pay_at_restaurant'
            ? 'Marked refunded. Manual settlement required: this order was set to pay at the restaurant, so no money moved automatically. Settle with the customer and the restaurant out of band.'
            : 'Marked refunded. Manual settlement required: this order was paid directly (off platform), so no money moved automatically. Settle with the customer out of band.',
        };
      } else if (paymentMethod === 'pay_now' || paymentMethod === 'card') {
        if (order.payment_status !== 'paid' || !order.stripe_payment_intent_id) {
          throw new AppError(
            'This card order has no captured card payment to refund',
            422,
            'refund_card_not_paid'
          );
        }
        const { refundFoodOrderCardPayment } = require('./foodController');
        const cardRefund = cashRemainderCents > 0
          ? await refundFoodOrderCardPayment(client, {
          order,
          amountCents: cashRemainderCents,
          createdByUserId: req.user?.id || null,
          status: targetStatus,
          destinationCharge: paymentMethod === 'card',
        })
          : { refund: null, chargeId: null };
        money = {
          kind: 'card',
          amountCents: Number(cardRefund.refund?.amount ?? cashRemainderCents),
          currencyCode,
          refundId: cardRefund.refund?.id || null,
          stripeChargeId: cardRefund.chargeId || null,
        };
      } else {
        throw new AppError(
          `Payment method '${paymentMethod}' is not supported for agent food refunds`,
          422,
          'refund_payment_mode_unsupported'
        );
      }

      // The counter stamps gross. Beside a mixed tender only this
      // leg's gross share stamps: stamping the whole remainder
      // would make the counter excess swallow the cash leg's POS
      // refund availability (fix12 C).
      const metadata = withRefundedCents(order.metadata,
        alreadyRefundedCents + (money.grossLegCents ?? remainderCents));
      metadata.agentRefund = {
        at: new Date().toISOString(),
        by: req.user?.id || null,
        reason: reason.slice(0, 500),
        paymentMethod,
        amountCents: money.amountCents,
        manualSettlementRequired: money.kind === 'manual',
        operatorNote: money.operatorNote || null,
        requestIdempotencyKey: requestIdempotencyKey || null,
      };

      const { rows: [updated] } = await client.query(
        `UPDATE food_orders
            SET status = $1,
                payment_status = $2,
                metadata = $3::jsonb,
                updated_at = NOW()
          WHERE id = $4
          RETURNING *`,
        [targetStatus, 'refunded', JSON.stringify(metadata), order.id]
      );

      // D-2580: an agent refund ends the order, so the
      // restaurant-funded promo reverses in full in this transaction
      // (this path never released it before), topping up any prior
      // partial pro-rating exactly once.
      await require('../services/promoRedemptionService').reversePromo(client, {
        surface: 'food', referenceId: order.id, reason: 'order_refunded_agent',
        actorUserId: req.user?.id || null,
      });

      // P3-9-F02: restore redeemed loyalty points and claw back earned points
      // in the same transaction, like the kitchen status-transition path.
      // Idempotent: the helper skips rows it already wrote.
      const { _clawBackFoodLoyaltyOnRefund } = require('./foodController');
      const loyaltyReconciliation = await _clawBackFoodLoyaltyOnRefund(client, updated);

      const afterState = {
        status: updated.status,
        payment_status: updated.payment_status,
        payment_method: paymentMethod,
        total_cents: totalCents,
        currency_code: currencyCode,
        loyalty: loyaltyReconciliation || null,
        ...(money.balanceBeforeCents != null ? { wallet_balance_before_cents: money.balanceBeforeCents } : {}),
        ...(money.balanceAfterCents != null ? { wallet_balance_after_cents: money.balanceAfterCents } : {}),
      };

      // Fail-closed audit: passing the transaction client makes logAdminAction
      // throw on failure, so the mutation and its audit row commit or roll
      // back together.
      await logAdminAction({
        client,
        adminId: req.user?.id || null,
        action: 'agent_food_order_refund',
        targetType: 'food_order',
        targetId: String(order.id),
        description: `Agent refunded food order #${order.id} (${paymentMethod}, ${money.amountCents} ${currencyCode}): ${reason.slice(0, 200)}`,
        req,
        before: beforeState,
        after: afterState,
      });

      if (updated.customer_id) {
        await require('../growth/emit').emitDomainEvent(client, 'food.order_refunded', require('../growth/emit').foodEventProps(updated), { userId: updated.customer_id });
      }

      return { replayed: false, order: updated, paymentMethod, money, beforeState, afterState };

}
async function notifyAgentFoodRefund(result, orderId) {
    // Cashback clawback by the cumulative refunded fraction (slice
    // C); best-effort, the sweep reconciles from the counter.
    if (!result.replayed) {
      require('../services/foodCashbackService').hookFoodCashback(orderId, 'refund');
    }
    // P3-3-F07: the customer learns their refund was issued (in-app + email).
    // Only for kinds that actually moved money (not 'manual'); best-effort so
    // a notification outage never blocks the settled refund response.
    if (!result.replayed && result.money.kind !== 'manual'
      && result.money.amountCents > 0 && result.order?.customer_id) {
      notifyRefundIssued({
        userId: result.order.customer_id,
        idempotencyKey: `agent-food-refund:${orderId}:${result.money.kind}:issued`,
        amountCents: result.money.amountCents,
        currency: result.money.currencyCode,
        surface: 'food_order',
        referenceId: orderId,
        refundId: result.money.refundId || result.money.transactionId || result.money.ledgerEntryId || null,
        actionUrl: result.order?.tracking_token ? `/food/track/${result.order.tracking_token}` : null,
      }).catch((err) => logger.warn('Agent food order refund notification failed', {
        orderId,
        error: err.message,
      }));
    }


}

async function refundFoodOrder(req, res, next) {
  try {
    const orderId = parsePositiveInt(req.params.id);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    const requestIdempotencyKey = typeof req.get('Idempotency-Key') === 'string'
      ? req.get('Idempotency-Key').trim().slice(0, 160)
      : (typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim().slice(0, 160) : null);

    if (!orderId) throw new AppError('Invalid food order id', 400, 'invalid_order_id');
    if (!reason) {
      throw new AppError('A reason is required to refund a food order', 400, 'refund_reason_required');
    }
    if (reason.length > 1000) {
      throw new AppError('Refund reason is too long', 400, 'refund_reason_too_long');
    }

    // Auth audit item 6: agent refunds are full-order, so bind to the
    // order total (the same figure the shared issue endpoint binds when
    // the agent client sends amountCents explicitly). A missing row skips
    // binding; the executor reports it with its own error.
    // Finding 39: existence and remaining-amount pre-checks run BEFORE
    // the single-use step-up challenge is verified, so a typo'd order id
    // or a fully-refunded order never burns a code.
    let agentRefundExpectedAmount = null;
    {
      const { rows: agentOrderRows } = await pool.query('SELECT total_cents, metadata, payment_status FROM food_orders WHERE id = $1', [orderId]);
      if (!agentOrderRows.length) throw new AppError('Food order not found', 404, 'food_order_not_found');
      const remaining = remainingCents(agentOrderRows[0].total_cents, agentOrderRows[0].metadata);
      if (agentOrderRows[0].payment_status !== 'refunded' && remaining <= 0) {
        throw new AppError('Order has already been fully refunded', 400, 'food_refund_already_fully_refunded');
      }
      if (Number.isSafeInteger(remaining) && remaining > 0) agentRefundExpectedAmount = remaining;
    }
    await require('../services/stepupChallengeService').verifyStepupChallenge({
      challengeId: req.body.stepupChallengeId, actorUserId: req.user.id, actionType: 'food_refund', code: req.body.stepupCode,
      ...(agentRefundExpectedAmount !== null ? { expectedAmountCents: agentRefundExpectedAmount } : {}),
    });
    const result = await withTransaction(pool, client => executeAgentFoodRefund(client, {
      req, orderId, reason, requestIdempotencyKey,
    }), 'agent_food_order_refund');
    if (result.gate) return require('../utils/dualApprovalHttp').sendMoneyMovementGateResult(res, result.gate);

    if (result.replayed) {
      return res.json({
        success: true,
        data: {
          orderId,
          refunded: true,
          alreadyRefunded: true,
          orderStatus: result.order.status,
          paymentStatus: result.order.payment_status,
          paymentMethod: result.paymentMethod,
        },
      });
    }

    logger.info('Agent food order refund completed', {
      orderId,
      adminId: req.user?.id || null,
      paymentMethod: result.paymentMethod,
      amountCents: result.money.amountCents,
      manual: result.money.kind === 'manual',
    });

    await notifyAgentFoodRefund(result, orderId);

    return res.json({
      success: true,
      data: {
        orderId,
        refunded: true,
        alreadyRefunded: false,
        orderStatus: result.order.status,
        paymentStatus: result.order.payment_status,
        paymentMethod: result.paymentMethod,
        amountCents: result.money.amountCents,
        currencyCode: result.money.currencyCode,
        manualSettlementRequired: result.money.kind === 'manual',
        operatorNote: result.money.operatorNote || null,
        walletLedgerEntryId: result.money.ledgerEntryId || null,
        creditTransactionId: result.money.transactionId || null,
        reason,
      },
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  executeAgentFoodRefund, notifyAgentFoodRefund,
  refundFoodOrder,
  getFoodOrderRefundEligibility,
  normalizePaymentMode,
  PAYMENT_MODE_ALIASES,
  REFUND_TARGET_STATUS,
};
