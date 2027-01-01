'use strict';
// D-3166/D-3167/D-3168: main OxSteed Credit tender at marketplace
// checkout. Long-term system: the tender is a HOLD on the buyer's
// wallet from intent creation (seller is never credited before the
// card leg settles), captured atomically inside the paid transition,
// released on retire/cancel/expiry, and restored cumulatively
// (proportional to value returned) on refund/dispute. Legacy orders
// debited at intent (pre-hold) restore through the same cumulative
// ledger refund, so one restore path owns every terminal state.
// Batch B: multi-seller carts split across child suborders, one
// allocation (hold/capture/refund) per eligible seller, allocated
// proportionally to each child's net total with per-seller caps.
// Ineligible sellers simply receive no Credit allocation; their
// child settles by the remaining tender. Legacy single-hold orders
// keep the same capture/restore paths.
// Money fails closed: quote eligibility proves the seller participant
// can actually accept the spend, never just a balance.
const { AppError } = require('../middleware/errorHandler');
const {
  allocateCappedMinor, planSuborders, sellerKey,
} = require('./marketplaceSuborders');

function parseCreditRequest(body = {}) {
  const useCredit = body.useCredit === true || body.use_credit === true;
  const raw = body.creditAmountMinor ?? body.credit_amount_minor;
  let requestedMinor = null;
  if (raw !== undefined && raw !== null && raw !== '') {
    requestedMinor = Number(raw);
    if (!Number.isSafeInteger(requestedMinor) || requestedMinor < 0) {
      throw new AppError('creditAmountMinor must be a non-negative integer', 400, 'credit_amount_invalid');
    }
  }
  return { useCredit, requestedMinor };
}

function computeCreditTender({ availableMinor, totalMinor, requestedMinor = null, useCredit = false }) {
  if (!useCredit) return 0;
  const cap = Math.min(Math.max(0, Math.floor(availableMinor) || 0), Math.max(0, Math.floor(totalMinor) || 0));
  return requestedMinor == null ? cap : Math.min(cap, requestedMinor);
}

function singleSellerBusinessId(items) {
  const ids = [...new Set((items || []).map((i) => i.source_business_id).filter((v) => v != null))];
  return ids.length === 1 && (items || []).every((i) => i.source_business_id != null) ? ids[0] : null;
}

async function creditBalanceMinor(userId, currencyCode = 'USD') {
  const { rows } = await require('../db').query(
    `SELECT balance_cents, reserved_cents FROM oxsteed_credit_accounts
      WHERE account_type = 'customer_wallet' AND customer_id = $1 AND currency_code = $2
        AND status = 'active' LIMIT 1`, [userId, currencyCode]);
  if (!rows[0]) return 0;
  return Math.max(0, Number(rows[0].balance_cents || 0) - Number(rows[0].reserved_cents || 0));
}

// The quote must not promise what the spend will refuse: participant
// enrolled + active + Didit-fresh + products surface + live agreement
// in USD, and never the buyer's own business (self-purchase mints
// cashback/affiliate value from the buyer's own money).
async function sellerCreditEligibility({ userId, sellerBusinessId }) {
  if (!sellerBusinessId) return { eligible: false, reason: 'multi_seller' };
  const db = require('../db');
  try {
    const { rows } = await db.query(
      'SELECT user_id FROM businesses WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
      [sellerBusinessId]);
    if (!rows[0]) return { eligible: false, reason: 'seller_unknown' };
    if (userId && String(rows[0].user_id) === String(userId)) {
      return { eligible: false, reason: 'self_purchase' };
    }
    const {
      resolveParticipant, assertParticipantActive, assertSurfaceAllowed,
      effectiveParticipantCaps,
    } = require('./creditParticipantService');
    const resolved = await resolveParticipant(db, {
      type: 'product_seller', subjectId: String(sellerBusinessId),
    });
    assertParticipantActive(resolved);
    assertSurfaceAllowed(resolved.participant, 'products');
    if (!resolved.agreement) return { eligible: false, reason: 'no_agreement' };
    const allowedOrderTypes = resolved.agreement.allowed_order_types || [];
    if (allowedOrderTypes.length && !allowedOrderTypes.includes('products')) {
      return { eligible: false, reason: 'order_type_not_covered' };
    }
    const settlement = String(
      resolved.partner?.settlement_currency_code || 'USD').toUpperCase();
    if (settlement !== 'USD') return { eligible: false, reason: 'currency_mismatch' };
    const caps = effectiveParticipantCaps(resolved.participant, resolved.agreement);
    return { eligible: true, maxTicketCents: caps.maxTicketCents || null };
  } catch (_) {
    return { eligible: false, reason: 'participant_unavailable' };
  }
}


async function quoteCreditTender({
  userId, items, totalMinor, body = {},
  subtotalCents = null, taxCents = 0, shippingCents = 0,
  discountCents = 0, bonusPaidMinor = 0,
}) {
  const { useCredit, requestedMinor } = parseCreditRequest(body);
  const lines = (items || []).map((i) => ({
    sellerBusinessId: i.sellerBusinessId ?? i.source_business_id ?? null,
    sellerOwnerId: i.sellerOwnerId ?? i.pickup_owner_id ?? null,
    quantity: i.quantity,
    unit_price_cents: i.unit_price_cents ?? i.unitPriceCents ?? i.price_cents,
    total_price_cents: i.total_price_cents ?? i.totalPriceCents
      ?? ((i.unit_price_cents ?? i.unitPriceCents ?? i.price_cents ?? 0) * (i.quantity || 1)),
  }));
  const subtotal = subtotalCents == null
    ? lines.reduce((a, l) => a + Number(l.total_price_cents || 0), 0)
    : subtotalCents;
  // Session estimates may not know tax/shipping yet; the unpriced
  // remainder rides as tax so child nets still sum to the quoted
  // total. Intent creation passes exact components.
  const knownTotal = subtotal + taxCents + shippingCents - discountCents;
  const plan = planSuborders({
    lines, subtotalCents: subtotal,
    taxCents: taxCents + Math.max(0, (totalMinor + bonusPaidMinor) - knownTotal),
    shippingCents, discountCents, bonusPaidMinor,
  });
  const availableMinor = userId ? await creditBalanceMinor(userId).catch(() => 0) : 0;
  const sellers = [];
  for (const child of plan) {
    const netMinor = Math.max(0, child.totalCents - child.bonusPaidMinor);
    if (!child.sellerBusinessId || netMinor <= 0) {
      sellers.push({ ...child, netMinor, eligible: false, reason: 'no_seller', capMinor: 0 });
      continue;
    }
    const seller = await sellerCreditEligibility({
      userId, sellerBusinessId: child.sellerBusinessId });
    const capMinor = seller.eligible
      ? Math.min(netMinor, seller.maxTicketCents || netMinor) : 0;
    sellers.push({ ...child, netMinor, eligible: seller.eligible,
      reason: seller.reason || null, capMinor });
  }
  const totalCapMinor = sellers.reduce((a, s) => a + s.capMinor, 0);
  const eligible = availableMinor > 0 && totalCapMinor > 0;
  if (useCredit && !eligible) {
    throw new AppError('OxSteed Credit is not available for this order', 409, 'credit_tender_unavailable');
  }
  const desiredMinor = computeCreditTender({
    availableMinor, totalMinor, requestedMinor, useCredit });
  const creditMinor = Math.min(desiredMinor, totalCapMinor);
  const allocations = allocateCreditAmount(sellers, creditMinor);
  const sellerBusinessIds = sellers.filter((s) => s.sellerBusinessId)
    .map((s) => s.sellerBusinessId);
  return {
    availableMinor,
    sellerBusinessId: sellerBusinessIds.length === 1 ? sellerBusinessIds[0] : null,
    sellerBusinessIds,
    eligible, useCredit, requestedMinor, creditMinor,
    eligibilityReason: eligible ? null
      : (sellers.find((s) => s.reason)?.reason || 'multi_seller'),
    allocations,
    // Reallocation inputs if a later cap (Stripe minimum) shrinks
    // the tender: same weights/caps, smaller total.
    allocationBasis: sellers.map((s) => ({
      sellerBusinessId: s.sellerBusinessId, netMinor: s.netMinor, capMinor: s.capMinor,
    })),
  };
}

function allocateCreditAmount(basis, amountMinor) {
  const shares = allocateCappedMinor(
    amountMinor,
    (basis || []).map((s) => s.netMinor),
    (basis || []).map((s) => s.capMinor));
  return (basis || [])
    .map((s, i) => ({ sellerBusinessId: s.sellerBusinessId, amountMinor: shares[i] }))
    .filter((a) => a.sellerBusinessId && a.amountMinor > 0);
}

// Hold (never debit) at intent creation, one hold per seller
// allocation. Idempotent per order+seller. A failure part-way
// releases every hold already taken before rethrowing, so a buyer
// is never left reserving Credit for an order that does not exist.
async function holdCreditAllocations({
  userId, allocations, orderId, isImpersonated = false,
}) {
  const { spendWithCredit } = require('./creditSpendAdapter');
  const held = [];
  try {
    for (const alloc of allocations || []) {
      if (!alloc.amountMinor) continue;
      const result = await spendWithCredit({
        participantRef: { type: 'product_seller', subjectId: String(alloc.sellerBusinessId) },
        customerId: String(userId), amountCents: alloc.amountMinor, currency: 'USD',
        surface: 'products', mode: 'hold', orderType: 'products',
        referenceType: 'marketplace_order', referenceId: String(orderId),
        idempotencyKey: `marketplace-credit:${orderId}:${alloc.sellerBusinessId}`,
        isImpersonated,
        description: `Marketplace order ${orderId} OxSteed Credit tender`,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        metadata: { sellerBusinessId: alloc.sellerBusinessId, suborderAllocation: true },
      });
      const holdId = result?.hold?.id || result?.holdId || null;
      held.push({ ...alloc, holdId });
      if (holdId) {
        await require('../db').query(
          `UPDATE marketplace_credit_allocations
              SET hold_id = $3, status = 'held', updated_at = NOW()
            WHERE order_id = $1 AND seller_business_id = $2`,
          [orderId, alloc.sellerBusinessId, holdId]).catch(() => null);
      }
    }
  } catch (err) {
    if (held.length) {
      await restoreCreditTender({
        orderId,
        creditPaidMinor: held.reduce((a, h) => a + h.amountMinor, 0),
        reason: 'credit_hold_failed',
      }).catch(() => null);
    }
    throw err;
  }
  return held;
}

async function holdCreditTender({ userId, sellerBusinessId, amountMinor, orderId, isImpersonated = false }) {
  // Legacy single-seller entry point, now one allocation of one.
  // Direct callers (tests, older paths) may have no allocation row;
  // the hold reference still carries the order for capture/restore.
  const { spendWithCredit } = require('./creditSpendAdapter');
  return spendWithCredit({
    participantRef: { type: 'product_seller', subjectId: String(sellerBusinessId) },
    customerId: String(userId), amountCents: amountMinor, currency: 'USD',
    surface: 'products', mode: 'hold', orderType: 'products',
    referenceType: 'marketplace_order', referenceId: String(orderId),
    idempotencyKey: `marketplace-credit:${orderId}`, isImpersonated,
    description: `Marketplace order ${orderId} OxSteed Credit tender`,
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });
}

const spendCreditTender = holdCreditTender;

async function findOrderAllocations(client, orderId) {
  const { rows } = await client.query(
    `SELECT * FROM marketplace_credit_allocations
      WHERE order_id = $1 ORDER BY id FOR UPDATE`, [orderId]);
  return rows;
}

async function findOrderHolds(client, orderId) {
  const { rows } = await client.query(
    `SELECT * FROM oxsteed_credit_holds
      WHERE reference_type = 'marketplace_order' AND reference_id = $1
      ORDER BY created_at ASC, id ASC FOR UPDATE`,
    [String(orderId)]);
  return rows;
}

async function findOrderPurchases(client, orderId) {
  const { rows } = await client.query(
    `SELECT id, amount_cents FROM oxsteed_credit_transactions
      WHERE transaction_type = 'purchase' AND status = 'posted'
        AND reference_type = 'marketplace_order' AND reference_id = $1
      ORDER BY created_at ASC, id ASC`,
    [String(orderId)]);
  return rows;
}

async function captureHold(client, { hold, orderId, amountMinor, sellerBusinessId = null }) {
  const { finalizeCreditSpendInTransaction } = require('./creditSpendAdapter');
  const finalized = await finalizeCreditSpendInTransaction(client, {
    holdId: hold.id,
    customerId: hold.customer_id,
    finalAmountCents: amountMinor,
    currencyCode: 'USD',
    idempotencyKey: sellerBusinessId
      ? `marketplace-credit-capture:${orderId}:${sellerBusinessId}`
      : `marketplace-credit-capture:${orderId}`,
    actorType: 'system',
    referenceType: 'marketplace_order',
    referenceId: String(orderId),
    description: `Marketplace order ${orderId} OxSteed Credit tender`,
    orderType: 'products',
    reason: 'marketplace_order_paid',
    metadata: sellerBusinessId ? { sellerBusinessId } : {},
  });
  if (finalized?.capture?.expired) {
    throw new AppError(
      'OxSteed Credit hold expired before capture; payment needs reconciliation',
      503, 'credit_hold_expired');
  }
  const { rows: [captured] } = await client.query(
    'SELECT captured_transaction_id FROM oxsteed_credit_holds WHERE id = $1', [hold.id]);
  return { finalized, purchaseTransactionId: captured?.captured_transaction_id || null };
}

// Capture inside the paid transition's transaction, per allocation.
// Neither holds nor purchases while the order stamps
// credit_paid_minor is a money inconsistency: fail closed so the
// paid transition rolls back and reconcile retries.
async function captureCreditTenderInTransaction(client, { orderId, amountMinor }) {
  if (!amountMinor || amountMinor <= 0) return null;
  const allocations = await findOrderAllocations(client, orderId);
  if (allocations.length) {
    const allocated = allocations.reduce((a, r) => a + Number(r.amount_minor), 0);
    if (allocated !== Number(amountMinor)) {
      throw new AppError('OxSteed Credit allocations do not match this order', 409, 'credit_hold_mismatch');
    }
    const results = [];
    for (const alloc of allocations) {
      if (['captured', 'partially_refunded', 'refunded'].includes(alloc.status)) {
        results.push({ replayed: true, allocationId: alloc.id });
        continue;
      }
      let hold = null;
      if (alloc.hold_id) {
        const { rows } = await client.query(
          'SELECT * FROM oxsteed_credit_holds WHERE id = $1 FOR UPDATE', [alloc.hold_id]);
        hold = rows[0] || null;
      }
      if (!hold) {
        // Hold landed but its id stamp did not: recover by the
        // deterministic idempotency key for this seller.
        const { rows } = await client.query(
          `SELECT * FROM oxsteed_credit_holds
            WHERE reference_type = 'marketplace_order' AND reference_id = $1
              AND idempotency_key = $2 ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
          [String(orderId), `marketplace-credit:${orderId}:${alloc.seller_business_id}`]);
        hold = rows[0] || null;
      }
      if (!hold || Number(hold.amount_cents) !== Number(alloc.amount_minor)) {
        throw new AppError(
          'OxSteed Credit tender for this order could not be verified; payment needs reconciliation',
          503, 'credit_tender_unverifiable');
      }
      if (hold.status === 'captured') {
        await client.query(
          `UPDATE marketplace_credit_allocations
              SET hold_id = $2, purchase_transaction_id = $3, status = 'captured', updated_at = NOW()
            WHERE id = $1`,
          [alloc.id, hold.id, hold.captured_transaction_id]);
        results.push({ replayed: true, allocationId: alloc.id });
        continue;
      }
      if (hold.status !== 'active') {
        throw new AppError(
          'OxSteed Credit hold expired before capture; payment needs reconciliation',
          503, 'credit_hold_expired');
      }
      const { purchaseTransactionId } = await captureHold(client, {
        hold, orderId, amountMinor: Number(alloc.amount_minor),
        sellerBusinessId: alloc.seller_business_id,
      });
      await client.query(
        `UPDATE marketplace_credit_allocations
            SET hold_id = $2, purchase_transaction_id = $3, status = 'captured', updated_at = NOW()
          WHERE id = $1`,
        [alloc.id, hold.id, purchaseTransactionId]);
      results.push({ allocationId: alloc.id, purchaseTransactionId });
    }
    await require('./marketplaceSuborders')
      .assertOrderAllocationsReconcile(client, orderId);
    return { allocations: results };
  }
  // Legacy: one (or several unallocated) holds/purchases.
  const holds = await findOrderHolds(client, orderId);
  const active = holds.filter((h) => h.status === 'active');
  if (active.length) {
    const heldTotal = active.reduce((a, h) => a + Number(h.amount_cents), 0);
    const capturedTotal = holds.filter((h) => h.status === 'captured')
      .reduce((a, h) => a + Number(h.amount_cents), 0);
    if (heldTotal + capturedTotal !== Number(amountMinor)) {
      throw new AppError('OxSteed Credit hold does not match this order', 409, 'credit_hold_mismatch');
    }
    const results = [];
    for (const hold of active) {
      results.push(await captureHold(client, {
        hold, orderId, amountMinor: Number(hold.amount_cents) }));
    }
    return { captures: results };
  }
  if (holds.some((h) => h.status === 'captured')) return { replayed: true };
  const purchases = await findOrderPurchases(client, orderId);
  if (purchases.length) return { replayed: true, purchaseId: purchases[0].id };
  throw new AppError(
    'OxSteed Credit tender for this order could not be verified; payment needs reconciliation',
    503, 'credit_tender_unverifiable');
}

// Cumulative restored so far against the order's purchases.
async function creditRestoredMinor(client, orderId) {
  const allocations = await client.query(
    `SELECT COALESCE(SUM(refunded_minor),0)::bigint AS restored
       FROM marketplace_credit_allocations WHERE order_id = $1`, [orderId])
    .then((r) => r.rows).catch(() => []);
  if (allocations.length && Number(allocations[0].restored) > 0) {
    return Number(allocations[0].restored);
  }
  const purchases = await findOrderPurchases(client, orderId);
  if (!purchases.length) return 0;
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(amount_cents), 0)::bigint AS restored
       FROM oxsteed_credit_transactions
      WHERE transaction_type = 'refund' AND status = 'posted'
        AND reference_type = 'oxsteed_credit_purchase'
        AND reference_id = ANY($1::text[])`,
    [purchases.map((p) => String(p.id))]);
  return Math.max(0, Number(rows[0]?.restored) || 0);
}

// Restore up to a cumulative target inside a transaction. The
// target splits proportionally across allocations so each seller
// funds their own share of the refund; pre-capture, holds release
// in full only (partial value-return happens after capture).
// Idempotent: same target twice restores once.
async function restoreCreditTenderInTransaction(client, {
  orderId, creditPaidMinor, targetMinor = null, reason = 'checkout_retired',allocationTargets=null,
}) {
  const paid = Math.max(0, Number(creditPaidMinor) || 0);
  if (paid <= 0) return null;
  const target = Math.min(paid, Math.max(0,
    targetMinor == null ? paid : Math.floor(Number(targetMinor) || 0)));
  if (target <= 0) return null;
  const creditService = require('./oxsteedCreditService');
  const allocations = await findOrderAllocations(client, orderId);
  if (allocations.length) {
    const targets = allocationTargets==null ? allocateCappedMinor(
      target,
      allocations.map((a) => Number(a.amount_minor)),
      allocations.map((a) => Number(a.amount_minor))) : allocations.map(a=>Number(allocationTargets[String(a.suborder_id)]??0));
    if(allocationTargets!=null&&(targets.reduce((a,b)=>a+b,0)!==target
      ||Object.keys(allocationTargets).some(key=>!allocations.some(a=>String(a.suborder_id)===key)&&Number(allocationTargets[key])!==0)
      ||targets.some((value,i)=>!Number.isSafeInteger(value)||value<Number(allocations[i].refunded_minor)||value>Number(allocations[i].amount_minor)
        ||(value>0&&!['captured','partially_refunded','refunded'].includes(allocations[i].status)))))
      throw new AppError('Exact seller Credit refund allocation requires reconciliation',409,'credit_refund_allocation_mismatch');
    const results = [];
    for (let i = 0; i < allocations.length; i += 1) {
      const alloc = allocations[i];
      const allocTarget = targets[i];
      if (allocTarget <= 0) continue;
      let hold = null;
      if (alloc.hold_id) {
        const { rows } = await client.query(
          'SELECT * FROM oxsteed_credit_holds WHERE id = $1 FOR UPDATE', [alloc.hold_id]);
        hold = rows[0] || null;
      }
      if (!hold && !alloc.purchase_transaction_id) {
        const { rows } = await client.query(
          `SELECT * FROM oxsteed_credit_holds
            WHERE reference_type = 'marketplace_order' AND reference_id = $1
              AND idempotency_key = $2 ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
          [String(orderId), `marketplace-credit:${orderId}:${alloc.seller_business_id}`]);
        hold = rows[0] || null;
      }
      if (hold && hold.status === 'active') {
        if (allocTarget < Number(alloc.amount_minor)) {
          throw new AppError('OxSteed Credit hold is not captured yet', 409, 'credit_hold_not_captured');
        }
        results.push(await creditService.releaseCreditHoldSystemInTransaction(client, {
          holdId: hold.id, reason,
        }));
        await client.query(
          `UPDATE marketplace_credit_allocations
              SET hold_id = $2, status = 'released', updated_at = NOW() WHERE id = $1`,
          [alloc.id, hold.id]);
        continue;
      }
      if (hold && (hold.status === 'released' || hold.status === 'expired')
        && !alloc.purchase_transaction_id) {
        await client.query(
          `UPDATE marketplace_credit_allocations
              SET hold_id = COALESCE(hold_id, $2), status = 'released', updated_at = NOW()
            WHERE id = $1`, [alloc.id, hold.id]);
        results.push({ replayed: true, allocationId: alloc.id });
        continue;
      }
      const purchaseId = alloc.purchase_transaction_id
        || hold?.captured_transaction_id || null;
      if (!purchaseId) continue; // hold never landed; nothing to restore
      const already = Number(alloc.refunded_minor || 0);
      const delta = allocTarget - already;
      if (delta <= 0) { results.push({ replayed: true, allocationId: alloc.id }); continue; }
      results.push(await creditService.refundCreditInTransaction(client, {
        purchaseTransactionId: purchaseId,
        amountCents: delta,
        idempotencyKey: `marketplace-credit-restore:${orderId}:${alloc.id}:${allocTarget}`,
        actorType: 'system', reason,
        metadata: { marketplaceCreditRestore: true, cumulativeTargetMinor: allocTarget,
          sellerBusinessId: alloc.seller_business_id },
      }));
      await client.query(
        `UPDATE marketplace_credit_allocations
            SET refunded_minor = $2,
                status = CASE WHEN $2 >= amount_minor THEN 'refunded' ELSE 'partially_refunded' END,
                purchase_transaction_id = COALESCE(purchase_transaction_id, $3),
                updated_at = NOW()
          WHERE id = $1`,
        [alloc.id, allocTarget, purchaseId]);
    }
    await require('./marketplaceSuborders')
      .assertOrderAllocationsReconcile(client, orderId);
    return { allocations: results, restoredMinor: target };
  }
  if(allocationTargets!=null)throw new AppError('Exact seller Credit refund allocation requires reconciliation',409,'credit_refund_allocation_mismatch');
  // Legacy unallocated path.
  const holds = await findOrderHolds(client, orderId);
  const active = holds.filter((h) => h.status === 'active');
  if (active.length) {
    if (target < paid) {
      throw new AppError('OxSteed Credit hold is not captured yet', 409, 'credit_hold_not_captured');
    }
    const results = [];
    for (const hold of active) {
      results.push(await creditService.releaseCreditHoldSystemInTransaction(client, {
        holdId: hold.id, reason,
      }));
    }
    return { releases: results };
  }
  if (holds.length && holds.every((h) => ['released', 'expired'].includes(h.status))) {
    return { replayed: true, holdId: holds[0].id };
  }
  const purchases = await findOrderPurchases(client, orderId);
  if (!purchases.length) return null;
  const already = await creditRestoredMinor(client, orderId);
  const delta = target - already;
  if (delta <= 0) return { replayed: true, restoredMinor: already };
  // Refund per purchase, proportionally, so no seller funds another
  // seller's share even on unallocated multi-purchase orders.
  const targets = allocateCappedMinor(
    target, purchases.map((p) => Number(p.amount_cents)),
    purchases.map((p) => Number(p.amount_cents)));
  const results = [];
  for (let i = 0; i < purchases.length; i += 1) {
    const { rows: [refunded] } = await client.query(
      `SELECT COALESCE(SUM(amount_cents),0)::bigint AS total
         FROM oxsteed_credit_transactions
        WHERE transaction_type = 'refund' AND status = 'posted'
          AND reference_type = 'oxsteed_credit_purchase' AND reference_id = $1`,
      [String(purchases[i].id)]);
    const purchaseDelta = targets[i] - Number(refunded.total || 0);
    if (purchaseDelta <= 0) continue;
    results.push(await creditService.refundCreditInTransaction(client, {
      purchaseTransactionId: purchases[i].id,
      amountCents: purchaseDelta,
      idempotencyKey: purchases.length === 1
        ? `marketplace-credit-restore:${orderId}:${target}`
        : `marketplace-credit-restore:${orderId}:${purchases[i].id}:${targets[i]}`,
      actorType: 'system', reason,
      metadata: { marketplaceCreditRestore: true, cumulativeTargetMinor: targets[i] },
    }));
  }
  return { refunds: results, restoredMinor: target };
}

async function restoreCreditTender({ orderId, amountMinor, creditPaidMinor, targetMinor, reason = 'checkout_retired' }) {
  const paid = Math.max(0, Number(creditPaidMinor ?? amountMinor) || 0);
  if (paid <= 0) return null;
  return require('../utils/transaction').withTransaction(
    require('../db'),
    (client) => restoreCreditTenderInTransaction(client, {
      orderId, creditPaidMinor: paid, targetMinor, reason,
    }),
    'marketplace_credit_restore');
}

module.exports = {
  parseCreditRequest, computeCreditTender, singleSellerBusinessId,
  quoteCreditTender, sellerCreditEligibility, allocateCreditAmount,
  holdCreditTender, holdCreditAllocations, spendCreditTender,
  captureCreditTenderInTransaction,
  restoreCreditTender, restoreCreditTenderInTransaction, creditRestoredMinor,
};
