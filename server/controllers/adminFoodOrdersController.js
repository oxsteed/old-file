'use strict';

// Admin food orders 360: list, detail, refund with purpose-bound audit.
// Separate from marketplace orders (adminOrders.js).

const pool = require('../db');
const logger = require('../utils/logger');
const stripe = process.env.STRIPE_SECRET_KEY
  ? require('stripe')(process.env.STRIPE_SECRET_KEY)
  : null;
const { refundWalletDebitForReference } = require('../services/foodWalletService');
const {
  canonicalFoodPaymentMode,
  planAdminPosRefundAllocation,
  executeTenderRefundPortions,
  loadSettledPosTendersWithRefundableBalance,
  recordAdminPosRefund,
} = require('../services/restaurantPosPaymentLedgerService');
const { refundCreditForReferenceInTransaction } = require('../services/oxsteedCreditService');
const { notifyRefundIssued } = require('../services/refundNotification');

// Fix11 A: route by the shared canonical mode reader. This router
// previously read only order.payment_mode, the legacy top-level field
// (wallet_credit / oxsteed_credit), and ignored the metadata modes
// (restaurantPaymentMode / paymentMode) real orders carry, so admin
// wallet and Credit refunds failed closed as no_refundable_payment
// on metadata-mode orders. canonicalFoodPaymentMode reads metadata
// first and falls back to the legacy field, matching every other
// money path.

const { readRefundedCents, withRefundedCents } = require('../services/foodOrderRefundCounter');
// Legacy name kept for the two call sites below; it now reads the shared
// counter (metadata.refunded_cents, falling back to admin_refunded_cents).
const readAdminRefundedCents = readRefundedCents;

async function auditAdminRead(adminId, orderId, purpose, impersonatedBy = null) {
  await pool.query(
    `INSERT INTO admin_audit_log (admin_id, admin_user_id, action, entity_type, entity_id, metadata, impersonated_by)
     VALUES ($1, $1, 'food_order_read', 'food_order', $2, $3, $4)`,
    [adminId, String(orderId), JSON.stringify({ purpose }), impersonatedBy]
  );
}

async function listFoodOrders(req, res) {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 20, 100);
    const offset = parseInt(req.query.offset, 10) || 0;
    const status = req.query.status || null;
    const restaurantId = req.query.restaurant_id || null;

    const conditions = [];
    const params = [];
    let idx = 1;
    if (status) {
      conditions.push(`fo.status = $${idx++}`);
      params.push(status);
    }
    if (restaurantId) {
      conditions.push(`fo.restaurant_id = $${idx++}`);
      params.push(restaurantId);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const { rows } = await pool.query(
      `SELECT fo.id, fo.restaurant_id, fo.status, fo.total_cents, fo.currency_code,
              fo.queue_number, fo.fulfillment_type, fo.payment_status,
              fo.created_at, fr.display_name AS restaurant_name
         FROM food_orders fo
         JOIN food_restaurants fr ON fr.id = fo.restaurant_id
        ${where}
        ORDER BY fo.created_at DESC
        LIMIT $${idx++} OFFSET $${idx++}`,
      [...params, limit, offset]
    );
    const { rows: count } = await pool.query(
      `SELECT COUNT(*) AS total FROM food_orders fo ${where}`,
      params
    );
    res.json({ orders: rows, total: parseInt(count[0].total, 10), limit, offset });
  } catch (err) {
    logger.error('adminFoodOrders.list error', { message: err.message });
    res.status(500).json({ error: 'Failed to load food orders' });
  }
}

async function getFoodOrder(req, res) {
  try {
    const orderId = parseInt(req.params.id, 10);
    const purpose = req.query.purpose || 'investigation';

    const { rows } = await pool.query(
      `SELECT fo.*, fr.display_name AS restaurant_name
         FROM food_orders fo
         JOIN food_restaurants fr ON fr.id = fo.restaurant_id
        WHERE fo.id = $1`,
      [orderId]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Order not found' });

    const { rows: items } = await pool.query(
      `SELECT * FROM food_order_items WHERE order_id = $1 ORDER BY id`,
      [orderId]
    );

    // Purpose-bound audit for PII/payment access (audit fix, finding 35:
    // stamp impersonated_by; NULL for direct admin sessions).
    await auditAdminRead(req.user.id, orderId, purpose, req.impersonatedBy || null);

    res.json({ order: rows[0], items });
  } catch (err) {
    logger.error('adminFoodOrders.get error', { message: err.message });
    res.status(500).json({ error: 'Failed to load order' });
  }
}

function refundError(status, payload) {
  const err = new (require('../utils/appError'))(payload.error, status, payload.code || 'food_refund_failed');
  err.publicPayload = payload;
  return err;
}

async function executeFoodOrderRefund(client, { req, orderId, requestedAmount, reason, skipDualApproval = false, expectedRefundedCents }) {
    // ADM-030/ADM-031: lock the order row for the whole refund so two
    // concurrent admins serialize and the second replays instead of
    // double-refunding. Eligibility is checked inside the lock.
    const { rows } = await client.query(
      'SELECT * FROM food_orders WHERE id = $1 FOR UPDATE',
      [orderId]
    );
    if (!rows[0]) {
      throw refundError(404, { error: 'Order not found' });
    }
    const order = rows[0];

    // Idempotent replay: an already-refunded order returns a clean non-error
    // and never touches money again.
    if (order.payment_status === 'refunded') {
      return { ok: true, order_id: orderId, already_refunded: true };
    }
    if (!['paid', 'partially_refunded'].includes(order.payment_status)) {
      throw refundError(400, { error: 'Order is not refundable' });
    }

    const totalCents = Math.max(0, Math.round(Number(order.total_cents || 0)));
    const alreadyRefundedCents = readAdminRefundedCents(order.metadata);
    const refundAmount = requestedAmount == null ? totalCents - alreadyRefundedCents : requestedAmount;
    if (refundAmount <= 0) {
      throw refundError(400, { error: 'Order has already been fully refunded' });
    }
    if (alreadyRefundedCents + refundAmount > totalCents) {
      throw refundError(400, { error: 'Refund amount exceeds the remaining order total' });
    }

    // ADM-030: the idempotency key is per (order, amount), NOT per admin, so
    // two admins refunding the same order concurrently dedupe instead of
    // double-refunding. The FOR UPDATE lock above makes the second request
    // see the updated payment_status and replay.
    // F-14: the provider key also carries the amount already refunded, so a
    // second legitimate partial refund of the same amount is a new refund at
    // Stripe / the wallet / the credit journal instead of a replay of the
    // first one (which the ledger below would otherwise book twice). A
    // concurrent duplicate still serializes on the row lock and sees the
    // updated refunded total.
    // Bonus tender: refundAmount is gross (counter terms); only
    // the cash share moves through the provider, the bonus share
    // returns as bonus via clawback reconcile.
    const cashRefundAmount = require('../services/bonusTenderService')
      .cashPortionOfGrossRefund({
        totalMinor: totalCents,
        bonusMinor: Math.max(0, Number(order.bonus_paid_minor) || 0),
        alreadyRefundedGrossMinor: alreadyRefundedCents,
        refundGrossMinor: refundAmount,
      });
    const idempotencyKey = `admin-food-refund:${orderId}:${alreadyRefundedCents}:${refundAmount}`;
    if (!skipDualApproval) {
      const gate = await require('../services/dualApprovalService').requestMoneyMovementApproval({
        movementType: 'food_refund', referenceKey: `food_order:${orderId}`,
        forceQueue: true,
        amountCents: refundAmount, currencyCode: order.currency_code || 'USD', requestedBy: req.user.id,
        idempotencyKey: `admin-food-refund:${orderId}:${refundAmount}:${alreadyRefundedCents}`,
        payload: { orderId, amountCents: refundAmount, expectedRefundedCents: alreadyRefundedCents, reason: reason.trim(), makerAdminId: req.user.id },
      });
      if (gate.queued) return { gate };
    } else if (expectedRefundedCents !== undefined && alreadyRefundedCents !== expectedRefundedCents) {
      throw refundError(409, { error: 'Order refund state changed since approval was requested', code: 'food_refund_state_changed' });
    }
    const trimmedReason = reason.trim();
    let refundResult = null;

    // Fix11 A: plan the POS tender allocation before any provider
    // money moves. The plan locks the original wallet_credit /
    // oxsteed_credit tender rows FIFO and fails closed when tenders
    // exist but cannot cover the admin cash amount, so the refusal
    // happens with nothing refunded instead of recording an
    // unallocated remainder the POS could credit a second time.
    // Online orders with no POS tender plan as a single row.
    // Fix12 A: the plan no longer requires order.customer_id for
    // wallet orders; a counter tender paid by someone else refunds
    // that person per portion, and only the no-tender online
    // fallback needs the order customer.
    const refundMode = canonicalFoodPaymentMode(order);
    let adminPosPlan = null;
    if (cashRefundAmount > 0 && !order.stripe_payment_intent_id
      && (refundMode === 'restaurant_credit' || refundMode === 'oxsteed_credit')) {
      adminPosPlan = await planAdminPosRefundAllocation(client, {
        order,
        kind: refundMode === 'restaurant_credit' ? 'wallet' : 'oxsteed_credit',
        amountCents: cashRefundAmount,
      });
    }
    const plannedPortions = adminPosPlan?.portions?.length ? adminPosPlan.portions : null;

    // Route by payment method.
    if (cashRefundAmount <= 0) {
      refundResult = {
        provider: 'bonus', refund_id: null, amount: 0,
        portions: [{ originalPaymentId: null, amountCents: 0, refundId: null }],
      };
    } else if (order.stripe_payment_intent_id) {
      // Fix12 A: a Stripe intent beside settled POS tenders is a
      // mixed-tender ticket, and the admin amount is one provider
      // leg. Refunding it as a lump against the intent would leave
      // the POS tenders refundable a second time with no POS row
      // recording this exit, so fail closed and direct the operator
      // to the sequential POS/card exits. A single-intent order with
      // no settled POS tender is untouched.
      const refundableTenders = await loadSettledPosTendersWithRefundableBalance(client, order);
      if (refundableTenders.length) {
        throw refundError(409, {
          error: 'This order has settled POS tenders beside its Stripe payment; refund each leg through the POS or card refund instead',
          code: 'admin_refund_pos_tender_present',
        });
      }
      // Card payment: Stripe refund.
      const connectedAccountId = order.metadata?.stripeCheckout?.connectedAccountId
        || order.metadata?.stripe_checkout?.connectedAccountId;
      let refund;
      try {
        refund = await stripe.refunds.create(
          {
            payment_intent: order.stripe_payment_intent_id,
            amount: cashRefundAmount,
          },
          {
            stripeAccount: connectedAccountId || undefined,
            idempotencyKey,
          }
        );
      } catch (refundErr) {
        logger.error('Admin Stripe refund failed', { orderId, error: refundErr.message });
        throw refundError(502, { error: 'Stripe refund failed', code: 'stripe_refund_failed' });
      }
      const refundId = typeof refund?.id === 'string' ? refund.id.trim() : '';
      const refundAmountCents = Number(refund?.amount);
      const providerPaymentIntentId = typeof refund?.payment_intent === 'string'
        ? refund.payment_intent
        : refund?.payment_intent?.id || null;
      if (!refundId || !Number.isSafeInteger(refundAmountCents) || refundAmountCents !== cashRefundAmount
          || (providerPaymentIntentId && providerPaymentIntentId !== order.stripe_payment_intent_id)) {
        throw refundError(502, {
          error: 'Stripe refund response could not be verified',
          code: 'stripe_refund_invalid',
        });
      }
      refundResult = {
        provider: 'stripe', refund_id: refundId, amount: refundAmountCents,
        portions: [{ originalPaymentId: null, amountCents: refundAmountCents, refundId }],
      };
    } else {
      const mode = refundMode;
      if (mode === 'restaurant_credit' && plannedPortions) {
        // Fix12 A: execute per original tender portion through the
        // shared executor, crediting each tendering customer, never
        // one lump against the latest debit. The executor
        // pre-validates every portion's customer before any money
        // moves and fails closed 409 when one is unresolvable.
        const executed = await executeTenderRefundPortions(client, {
          kind: 'wallet',
          order,
          restaurantId: order.restaurant_id,
          orderId: order.id,
          currencyCode: order.currency_code || 'USD',
          portions: plannedPortions,
          expectedAmountCents: cashRefundAmount,
          baseIdempotencyKey: idempotencyKey,
          actorType: 'admin',
          source: 'admin_restaurant_credit_refund',
          description: `Admin refund for order #${order.queue_number || order.id}: ${trimmedReason}`,
          createdByUserId: req.user.id,
          reason: trimmedReason,
          extraMetadata: { adminRefund: true },
        });
        refundResult = {
          provider: 'wallet',
          refund_id: executed.portions[0]?.refundId || null,
          amount: cashRefundAmount,
          portions: executed.portions.map((portion) => ({
            originalPaymentId: String(portion.original.id),
            amountCents: portion.portionCents,
            refundId: portion.refundId,
            customerId: portion.customerId,
          })),
          providerResults: executed.providerResults,
        };
      } else if (mode === 'restaurant_credit' && order.customer_id) {
        // No POS tender (online wallet order): reverse the ledger
        // debit as one leg. ADM-029: the requested partial amount is
        // honored (not the full original debit); cumulative refunds
        // are capped at the original debit.
        const walletRefund = await refundWalletDebitForReference(client, {
          restaurantId: order.restaurant_id,
          customerId: order.customer_id,
          currencyCode: order.currency_code || 'USD',
          orderReferenceId: String(order.id),
          description: `Admin refund for order #${order.queue_number || order.id}: ${trimmedReason}`,
          createdByUserId: req.user.id,
          correlationId: idempotencyKey,
          actorType: 'admin',
          amountCents: cashRefundAmount,
          metadata: { orderId: order.id, reason: trimmedReason },
        });
        // ADM-002: fail closed. refundWalletDebitForReference reports (not
        // throws) when nothing moved; never mark the order refunded then.
        if (!walletRefund.refunded) {
          logger.error('Admin wallet refund reported failure', { orderId, reason: walletRefund.reason });
          throw refundError(409, {
            error: 'Wallet refund could not be completed; the order was not marked refunded',
            code: 'wallet_refund_failed',
            wallet_reason: walletRefund.reason || null,
          });
        }
        refundResult = {
          provider: 'wallet',
          refund_id: walletRefund.entry?.id != null ? String(walletRefund.entry.id) : null,
          amount: walletRefund.amountCents,
          walletRefund,
          portions: [{
            originalPaymentId: null,
            amountCents: cashRefundAmount,
            refundId: walletRefund.entry?.id != null ? String(walletRefund.entry.id) : null,
            customerId: order.customer_id,
          }],
        };
      } else if (mode === 'oxsteed_credit') {
        // ADM-044: OxSteed Credit orders are refunded through the credit
        // journal, not the restaurant-wallet ledger. Cumulative refunds are
        // capped at the original purchase by the credit service; any throw
        // rolls the transaction back and the order is NOT marked refunded.
        // Fix12 A: with POS tenders, each portion refunds its own
        // original purchase through the shared executor (a missing
        // purchase id pre-validates 409 with zero provider calls);
        // the no-tender online shape keeps the reference lump.
        try {
          if (plannedPortions) {
            const executed = await executeTenderRefundPortions(client, {
              kind: 'oxsteed_credit',
              order,
              restaurantId: order.restaurant_id,
              orderId: order.id,
              currencyCode: order.currency_code || 'USD',
              portions: plannedPortions,
              expectedAmountCents: cashRefundAmount,
              baseIdempotencyKey: idempotencyKey,
              actorType: 'admin',
              creditActorType: 'admin',
              source: 'admin_oxsteed_credit_refund',
              creditSource: 'admin_oxsteed_credit_refund',
              createdByUserId: req.user.id,
              reason: trimmedReason,
              requestIp: req.ip || null,
              extraMetadata: { adminRefund: true },
              creditIdempotencyKey: (original) => `${idempotencyKey}:oxsteed-credit:${original.id}`,
            });
            refundResult = {
              provider: 'oxsteed_credit',
              refund_id: executed.portions[0]?.refundId || null,
              amount: cashRefundAmount,
              portions: executed.portions.map((portion) => ({
                originalPaymentId: String(portion.original.id),
                amountCents: portion.portionCents,
                refundId: portion.refundId,
                purchaseTransactionId: portion.purchaseTransactionId,
              })),
              providerResults: executed.providerResults,
            };
          } else {
            const creditRefund = await refundCreditForReferenceInTransaction(client, {
              referenceType: 'food_order',
              referenceId: String(order.id),
              amountCents: cashRefundAmount,
              // Shared with the kitchen/agent refund paths so the two dedupe.
              idempotencyKey: `${idempotencyKey}:oxsteed-credit`,
              actorUserId: req.user.id,
              actorType: 'admin',
              reason: trimmedReason,
              correlationId: idempotencyKey,
              requestIp: req.ip || null,
              metadata: { orderId: order.id, adminRefund: true },
            });
            refundResult = {
              provider: 'oxsteed_credit',
              refund_id: creditRefund?.transaction?.id != null ? String(creditRefund.transaction.id) : null,
              amount: cashRefundAmount,
              portions: [{
                originalPaymentId: null,
                amountCents: cashRefundAmount,
                refundId: creditRefund?.transaction?.id != null ? String(creditRefund.transaction.id) : null,
              }],
            };
          }
        } catch (creditErr) {
          logger.error('Admin OxSteed credit refund failed', { orderId, error: creditErr.message });
          const status = Number.isSafeInteger(creditErr.statusCode) ? creditErr.statusCode : 502;
          throw refundError(status, {
            error: creditErr.message || 'OxSteed Credit refund failed',
            code: creditErr.code || 'credit_refund_failed',
          });
        }
      } else {
        throw refundError(400, {
          error: 'No refundable payment found (no Stripe intent, wallet debit, or OxSteed Credit purchase)',
          code: 'no_refundable_payment',
        });
      }
    }

    // F-14: never book the same provider refund twice. If the provider
    // handed back a refund this order already recorded (an idempotent
    // replay), fail closed instead of adding it to the refunded total.
    // Fix12 A: the check is per portion, and two portions handing
    // back the same provider identity is a replay shape too.
    const recordedRefundIds = Array.isArray(order.metadata?.admin_refund_ids)
      ? order.metadata.admin_refund_ids.map(String)
      : [];
    const portionRefundIds = (refundResult.portions || [])
      .map((portion) => portion.refundId)
      .filter((refundId) => refundId !== null && refundId !== undefined && refundId !== '')
      .map(String);
    if (new Set(portionRefundIds).size !== portionRefundIds.length
      || portionRefundIds.some((refundId) => recordedRefundIds.includes(refundId))) {
      logger.error('Admin refund returned an already-recorded refund id', { orderId, refundIds: portionRefundIds });
      throw refundError(409, {
        error: 'The payment provider returned a refund that is already recorded for this order',
        code: 'food_refund_replayed',
      });
    }

    // Fix10 C: record the POS refund row like the kitchen,
    // customer, and agent refunds, after the provider-replay check
    // above so a replayed refund writes nothing. Without the row
    // the POS ledger still showed the returned cash as refundable,
    // so the cancelled-ticket POS exit could credit it a second
    // time, and a later POS refund of the remainder could not be
    // told apart from this leg for bonus restore.
    // Fix11 A: record against the allocation plan computed before
    // the provider refund, so the original tender rows carry the
    // refunded amount and originalPaymentId, and every refund row
    // insert is verified against a planted idempotency key.
    // Fix12 A: each portion row is stamped with its own provider
    // result; the lump wallet/credit identity is only the
    // no-tender fallback.
    if (refundResult.provider === 'wallet') {
      const walletRefund = refundResult.walletRefund || null;
      if (walletRefund) {
        const walletCashCents = Number(walletRefund.amountCents || cashRefundAmount);
        if (walletCashCents !== cashRefundAmount) {
          throw refundError(409, {
            error: 'Wallet refund amount does not match the planned POS allocation',
            code: 'admin_pos_refund_allocation_failed',
          });
        }
      }
      await recordAdminPosRefund(client, {
        order,
        kind: 'wallet',
        amountCents: cashRefundAmount,
        plan: adminPosPlan,
        idempotencyKey: `${idempotencyKey}:pos-wallet-refund`,
        createdByUserId: req.user.id,
        metadata: { adminRefund: true, refundReason: trimmedReason },
        providerResults: refundResult.providerResults || null,
        wallet: walletRefund ? {
          accountId: walletRefund.account?.id || walletRefund.entry?.account_id || null,
          refundLedgerEntryId: walletRefund.entry?.id || null,
          originalLedgerEntryId: walletRefund.entry?.metadata?.originalDebitEntryId || null,
          balanceAfterCents: walletRefund.entry?.balance_after_cents ?? null,
        } : {},
      });
    } else if (refundResult.provider === 'oxsteed_credit') {
      await recordAdminPosRefund(client, {
        order,
        kind: 'oxsteed_credit',
        amountCents: cashRefundAmount,
        plan: adminPosPlan,
        idempotencyKey: `${idempotencyKey}:pos-credit-refund`,
        createdByUserId: req.user.id,
        metadata: { adminRefund: true },
        providerResults: refundResult.providerResults || null,
        creditTransactionId: refundResult.providerResults ? null : refundResult.refund_id,
      });
    }

    // Update order payment status from the cumulative refunded total.
    // ADM-003: 'partially_refunded' is now a legal payment_status (migration 832).
    const cumulativeRefundedCents = alreadyRefundedCents + refundAmount;
    const newStatus = cumulativeRefundedCents >= totalCents ? 'refunded' : 'partially_refunded';
    // Shared counter (finding 3): stamp both keys so the agent and
    // kitchen paths read the same cumulative total.
    const nextMetadata = withRefundedCents(order.metadata, cumulativeRefundedCents);
    if (portionRefundIds.length) {
      nextMetadata.admin_refund_ids = [...recordedRefundIds, ...portionRefundIds].slice(-100);
    }
    await client.query(
      // Merge over live metadata: the POS reconcile above stamps
      // posPaymentSummary in this transaction, and overwriting with
      // the stale blob would erase it.
      `UPDATE food_orders SET payment_status = $1,
              metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb,
              updated_at = NOW() WHERE id = $3`,
      [newStatus, JSON.stringify(nextMetadata), orderId]
    );
    // D-2580: the restaurant-funded promo pro-rates by the same
    // cumulative gross fraction as the refund counter, in this
    // transaction; full releases the usage slot. This path never
    // reversed the promo before, partial or full.
    if (totalCents > 0) {
      await require('../services/promoRedemptionService').applyPromoValueReturn(client, {
        surface: 'food', referenceId: orderId, kind: 'refund',
        cumulativeValueCents: Math.min(totalCents, cumulativeRefundedCents),
        originalValueCents: totalCents, currencyCode: order.currency_code || null,
        reason: newStatus === 'refunded' ? 'order_refunded' : 'order_partially_refunded',
        sourceReference: refundResult.refund_id || idempotencyKey,
        actorUserId: req.user.id,
        idempotencyKey: `${idempotencyKey}:promo`,
      });
    }

    // P3-9-F02: a full admin refund must restore redeemed loyalty points and
    // claw back earned points, like the kitchen status-transition path does.
    // Partial refunds leave loyalty alone (the order is still live).
    if (newStatus === 'refunded' && order.customer_id) {
      try {
        const { _clawBackFoodLoyaltyOnRefund } = require('./foodController');
        await _clawBackFoodLoyaltyOnRefund(client, order);
      } catch (loyaltyErr) {
        logger.warn('Admin refund loyalty reconciliation failed', {
          orderId,
          error: loyaltyErr.message,
        });
      }
    }

    // Audit trail, in-transaction: the mutation and its audit row commit or
    // roll back together (fail-closed audit).
    await client.query(
      `INSERT INTO admin_audit_log (admin_id, admin_user_id, action, entity_type, entity_id, metadata, impersonated_by)
       VALUES ($1, $1, 'food_order_refund', 'food_order', $2, $3, $4)`,
      [req.user.id, String(orderId), JSON.stringify({
        amount_cents: refundAmount,
        cumulative_refunded_cents: cumulativeRefundedCents,
        reason: trimmedReason,
        provider: refundResult.provider,
        refund_id: refundResult.refund_id || null,
        portions: (refundResult.portions || []).map((portion) => ({
          original_payment_id: portion.originalPaymentId || null,
          amount_cents: portion.amountCents,
          refund_id: portion.refundId || null,
        })),
        previous_status: order.payment_status,
        new_status: newStatus,
      }), req.impersonatedBy || null]
    );
    if (newStatus === 'refunded' && order.customer_id) {
      await require('../growth/emit').emitDomainEvent(client, 'food.order_refunded', require('../growth/emit').foodEventProps(order), { userId: order.customer_id });
    }

    logger.info('adminFoodOrders.refund completed', {
      orderId, adminId: req.user.id, amount_cents: refundAmount,
      provider: refundResult.provider, new_status: newStatus,
    });
    // P3-3-F07: the customer learns the admin-issued refund went through
    // (in-app + email). Best-effort: the refund is settled.
    const result = { ok: true, order_id: orderId, amount_cents: refundAmount, provider: refundResult.provider, new_status: newStatus, portions: refundResult.portions || [] };
    Object.defineProperty(result, 'afterCommit', { value: async () => {
    // Cashback clawback by the cumulative refunded fraction (slice
    // C); best-effort, the sweep reconciles from the counter.
    require('../services/foodCashbackService').hookFoodCashback(orderId, 'refund');
    if (order.customer_id) {
      await notifyRefundIssued({
        userId: order.customer_id,
        idempotencyKey: `${idempotencyKey}:issued`,
        amountCents: refundAmount,
        currency: order.currency_code,
        surface: 'food_order',
        referenceId: orderId,
        refundId: refundResult.refund_id || null,
        actionUrl: order.tracking_token ? `/food/track/${order.tracking_token}` : null,
      }).catch((err) => logger.warn('adminFoodOrders.refund notification failed', {
        orderId,
        error: err.message,
      }));
    }
    } });
    return result;
}

async function issueRefundStepupChallenge(req, res, next) {
  try {
    // Auth audit item 6: issue for the real refund amount, not 1. The
    // body carries orderId and, for a partial refund, amountCents; for
    // a full refund the amount is the order total minus what admin
    // refunds already covered (the same figure the verify side binds).
    const orderId = Number(req.body?.orderId ?? req.body?.order_id);
    if (!Number.isSafeInteger(orderId) || orderId <= 0) {
      throw refundError(400, { error: 'Order id is required' });
    }
    const { rows } = await pool.query('SELECT total_cents, metadata FROM food_orders WHERE id = $1', [orderId]);
    if (!rows.length) throw refundError(404, { error: 'Order not found' });
    let amountCents;
    const supplied = Number(req.body?.amountCents ?? req.body?.amount_cents);
    if (Number.isSafeInteger(supplied) && supplied > 0) {
      amountCents = supplied;
    } else {
      amountCents = Number(rows[0].total_cents) - readAdminRefundedCents(rows[0].metadata);
      if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
        throw refundError(400, { error: 'Refund amount must be a positive whole number of cents' });
      }
    }
    const { challenge, delivery } = await require('../services/stepupChallengeService').issueStepupChallenge({
      actorUserId: req.user.id, actorEmail: req.user.email, actionType: 'food_refund', amountCents,
    });
    res.status(201).json({ challenge: { id: challenge.id, method: challenge.method, expiresAt: challenge.expiresAt }, delivery });
  } catch (err) { next(err); }
}

async function refundFoodOrder(req, res) {
  try {
    const orderId = /^[1-9][0-9]*$/.test(String(req.params.id)) ? Number(req.params.id) : NaN;
    const { amount_cents, reason } = req.body;

    if (!Number.isSafeInteger(orderId)) {
      throw refundError(400, { error: 'Invalid order id' });
    }
    if (typeof reason !== 'string' || !reason.trim()) {
      throw refundError(400, { error: 'Refund reason is required' });
    }
    if (reason.trim().length > 1000) {
      throw refundError(400, { error: 'Refund reason is too long' });
    }

    // ADM-191: the server must validate the amount itself; the client is not
    // a trust boundary. Whole cents only.
    let requestedAmount = null;
    if (amount_cents !== undefined && amount_cents !== null) {
      const n = Number(amount_cents);
      if (!Number.isSafeInteger(n) || n <= 0) {
        throw refundError(400, { error: 'Refund amount must be a positive whole number of cents' });
      }
      requestedAmount = n;
    }

    // Finding 39: existence and eligibility pre-checks run BEFORE the
    // single-use step-up challenge is verified, mirroring the affiliate
    // preload fix. A typo'd order id or a non-refundable order must not
    // burn a code. The executor re-validates under lock as well.
    let foodRefundExpectedAmount = requestedAmount;
    {
      const { rows: orderRows } = await pool.query('SELECT total_cents, metadata, payment_status FROM food_orders WHERE id = $1', [orderId]);
      if (!orderRows.length) {
        throw refundError(404, { error: 'Order not found' });
      }
      if (!['paid', 'partially_refunded', 'refunded'].includes(orderRows[0].payment_status)) {
        throw refundError(400, { error: 'Order is not refundable' });
      }
      if (foodRefundExpectedAmount === null) {
        const remaining = Number(orderRows[0].total_cents) - readAdminRefundedCents(orderRows[0].metadata);
        if (Number.isSafeInteger(remaining) && remaining > 0) foodRefundExpectedAmount = remaining;
      }
    }
    await require('../services/stepupChallengeService').verifyStepupChallenge({
      challengeId: req.body.stepupChallengeId, actorUserId: req.user.id, actionType: 'food_refund', code: req.body.stepupCode,
      ...(foodRefundExpectedAmount !== null ? { expectedAmountCents: foodRefundExpectedAmount } : {}),
    });
    const result = await require('../utils/transaction').withTransaction(pool, client =>
      executeFoodOrderRefund(client, { req, orderId, requestedAmount, reason }), 'admin_food_refund');
    if (result.gate) return require('../utils/dualApprovalHttp').sendMoneyMovementGateResult(res, result.gate);
    await result.afterCommit?.();
    return res.json(result);
  } catch (err) {
    logger.error('adminFoodOrders.refund error', { error: err.message });
    return res.status(err.statusCode || 500).json(err.publicPayload || { error: err.statusCode ? err.message : 'Failed to process refund', code: err.code });
  }
}

module.exports = { listFoodOrders, getFoodOrder, refundFoodOrder, executeFoodOrderRefund, issueRefundStepupChallenge };
