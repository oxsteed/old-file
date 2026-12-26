'use strict';

// Batch B: parent/child marketplace suborders. One child per seller
// (seller-less lines share one child), every money component
// allocated to the cent with a deterministic largest-remainder rule,
// so children always sum to the parent. Credit/manual allocations
// hang off the child they settle. Money fails closed: a plan that
// does not reconcile is never persisted.

const crypto = require('crypto');
const { AppError } = require('../middleware/errorHandler');

function minor(value) {
  const n = Math.floor(Number(value) || 0);
  return Number.isSafeInteger(n) ? n : 0;
}

// Largest-remainder split of `total` across non-negative weights.
// Deterministic: remainder ties break by earlier index (callers sort
// groups by seller id), so retries plan identical allocations.
function allocateMinor(total, weights) {
  const amount = Math.max(0, minor(total));
  const ws = (weights || []).map((w) => Math.max(0, minor(w)));
  const out = ws.map(() => 0);
  if (!amount || !ws.length) return out;
  const weightSum = ws.reduce((a, b) => a + b, 0);
  if (!weightSum) {
    // No weight anywhere (free lines): first group carries it so the
    // sum still reconciles instead of silently dropping cents.
    out[0] = amount;
    return out;
  }
  const remainders = [];
  let assigned = 0;
  ws.forEach((w, i) => {
    const exact = (amount * w) / weightSum;
    out[i] = Math.floor(exact);
    assigned += out[i];
    remainders.push({ i, frac: exact - out[i] });
  });
  remainders.sort((a, b) => (b.frac - a.frac) || (a.i - b.i));
  for (let k = 0; assigned < amount; k += 1, assigned += 1) {
    out[remainders[k % remainders.length].i] += 1;
  }
  return out;
}

// Proportional split with per-group caps (Credit max-ticket / net
// suborder total): water-fill, redistributing what a capped group
// cannot take to the groups that still can. Returns allocations
// summing to min(total, sum of caps).
function allocateCappedMinor(total, weights, caps) {
  const amount = Math.max(0, minor(total));
  const out = (weights || []).map(() => 0);
  let remaining = amount;
  let open = (weights || []).map((_, i) => i)
    .filter((i) => Math.max(0, minor(caps?.[i])) > 0);
  while (remaining > 0 && open.length) {
    const shares = allocateMinor(remaining, open.map((i) => weights[i]));
    let progressed = false;
    const nextOpen = [];
    open.forEach((groupIdx, k) => {
      const capLeft = Math.max(0, minor(caps[groupIdx])) - out[groupIdx];
      const take = Math.min(shares[k], capLeft);
      if (take > 0) { out[groupIdx] += take; remaining -= take; progressed = true; }
      if (out[groupIdx] < Math.max(0, minor(caps[groupIdx]))) nextOpen.push(groupIdx);
    });
    if (!progressed) break;
    // A round where nobody hit a cap has placed everything.
    if (nextOpen.length === open.length) break;
    open = nextOpen;
  }
  return out;
}

function sellerKey(sellerBusinessId) {
  return sellerBusinessId == null ? 'none' : String(sellerBusinessId);
}

// Group priced lines by seller. Line shape is normalized here so
// card checkout, manual pricing, and tests share one plan builder.
function groupLinesBySeller(lines) {
  const groups = new Map();
  for (const line of lines || []) {
    const sellerBusinessId = line.sellerBusinessId ?? line.source_business_id ?? null;
    const key = sellerKey(sellerBusinessId);
    if (!groups.has(key)) {
      groups.set(key, {
        sellerBusinessId: sellerBusinessId == null ? null : Number(sellerBusinessId),
        sellerOwnerId: line.sellerOwnerId ?? line.pickup_owner_id ?? null,
        subtotalCents: 0,
        lines: [],
      });
    }
    const group = groups.get(key);
    const lineTotal = minor(line.total_price_cents ?? line.totalPriceCents
      ?? (minor(line.unit_price_cents ?? line.unitPriceCents) * minor(line.quantity || 1)));
    group.subtotalCents += lineTotal;
    group.lines.push(line);
    if (!group.sellerOwnerId) {
      group.sellerOwnerId = line.sellerOwnerId ?? line.pickup_owner_id ?? null;
    }
  }
  return [...groups.values()].sort((a, b) => {
    if (a.sellerBusinessId == null) return 1;
    if (b.sellerBusinessId == null) return -1;
    return a.sellerBusinessId - b.sellerBusinessId;
  });
}

/**
 * Plan child suborders for a parent. creditAllocations, when given,
 * is a Map sellerKey -> minor already decided by the Credit quote
 * (eligible sellers only); otherwise creditMinor is split across
 * seller groups capped at each child's net-of-bonus total.
 */
function planSuborders({
  lines, subtotalCents, taxCents = 0, shippingCents = 0, discountCents = 0,
  bonusPaidMinor = 0, creditPaidMinor = 0, manualPaidMinor = 0,
  creditAllocations = null,
}) {
  const groups = groupLinesBySeller(lines);
  if (!groups.length) throw new AppError('Order has no lines', 400, 'suborder_no_lines');
  const weights = groups.map((g) => g.subtotalCents);
  const tax = allocateMinor(taxCents, weights);
  const shipping = allocateMinor(shippingCents, weights);
  const discount = allocateMinor(discountCents, weights);
  const totals = groups.map((g, i) => g.subtotalCents + tax[i] + shipping[i] - discount[i]);
  const bonus = allocateCappedMinor(bonusPaidMinor, weights, totals);
  let credit;
  if (creditAllocations) {
    credit = groups.map((g) => Math.max(0, minor(creditAllocations.get(sellerKey(g.sellerBusinessId)))));
  } else {
    credit = allocateCappedMinor(
      creditPaidMinor, weights, totals.map((t, i) => t - bonus[i]));
  }
  const manual = allocateCappedMinor(
    manualPaidMinor, weights, totals.map((t, i) => t - bonus[i] - credit[i]));
  const plan = groups.map((g, i) => ({
    sellerBusinessId: g.sellerBusinessId,
    sellerOwnerId: g.sellerOwnerId,
    subtotalCents: g.subtotalCents,
    taxCents: tax[i],
    shippingCents: shipping[i],
    discountCents: discount[i],
    bonusPaidMinor: bonus[i],
    creditPaidMinor: credit[i],
    manualPaidMinor: manual[i],
    totalCents: totals[i],
    lines: g.lines,
  }));
  const sum = (field) => plan.reduce((a, p) => a + p[field], 0);
  const expectedTotal = minor(subtotalCents) + minor(taxCents)
    + minor(shippingCents) - minor(discountCents);
  if (sum('subtotalCents') !== minor(subtotalCents)
    || sum('totalCents') !== expectedTotal
    || sum('taxCents') !== minor(taxCents)
    || sum('shippingCents') !== minor(shippingCents)
    || sum('discountCents') !== minor(discountCents)
    || sum('bonusPaidMinor') !== minor(bonusPaidMinor)
    || sum('creditPaidMinor') !== minor(creditPaidMinor)
    || sum('manualPaidMinor') !== minor(manualPaidMinor)
    || plan.some((p) => p.totalCents < 0
      || p.bonusPaidMinor + p.creditPaidMinor + p.manualPaidMinor > p.totalCents)) {
    throw new AppError('Order allocation does not reconcile', 409, 'suborder_allocation_mismatch');
  }
  return plan;
}

async function createSubordersInTransaction(client, { orderId, plan, status = 'pending' }) {
  const created = [];
  for (const child of plan) {
    const { rows: [row] } = await client.query(
      `INSERT INTO marketplace_suborders
         (order_id, seller_business_id, seller_owner_id, status, currency_code,
          subtotal_cents, tax_cents, shipping_cents, discount_cents,
          bonus_paid_minor, credit_paid_minor, manual_paid_minor, total_cents)
       VALUES ($1,$2,$3,$4,'USD',$5,$6,$7,$8,$9,$10,$11,$12)
       RETURNING *`,
      [orderId, child.sellerBusinessId, child.sellerOwnerId, status,
        child.subtotalCents, child.taxCents, child.shippingCents, child.discountCents,
        child.bonusPaidMinor, child.creditPaidMinor, child.manualPaidMinor, child.totalCents]);
    created.push({ ...child, id: row.id, status: row.status });
    if (child.creditPaidMinor > 0) {
      if (!child.sellerBusinessId) {
        throw new AppError('OxSteed Credit needs a seller for every allocation', 409, 'credit_allocation_no_seller');
      }
      await client.query(
        `INSERT INTO marketplace_credit_allocations
           (order_id, suborder_id, seller_business_id, amount_minor, status)
         VALUES ($1,$2,$3,$4,'hold_pending')`,
        [orderId, row.id, child.sellerBusinessId, child.creditPaidMinor]);
    }
  }
  return created;
}

function suborderIdForSeller(created, sellerBusinessId) {
  const match = (created || []).find(
    (c) => sellerKey(c.sellerBusinessId) === sellerKey(sellerBusinessId));
  return match ? match.id : null;
}

/**
 * Ledger reconciliation for one parent: children vs parent totals,
 * credit allocations vs holds/purchases/refunds. Returns every
 * discrepancy found; callers on money paths fail closed on any.
 * Orders created before suborders existed report legacy:true and no
 * discrepancies, so historical orders keep their existing paths.
 */
async function reconcileOrderAllocations(client, orderId) {
  const { rows: [order] } = await client.query(
    `SELECT id, total_cents, subtotal_cents, tax_cents, shipping_cents,
            discount_cents, bonus_paid_minor, credit_paid_minor, status
       FROM marketplace_orders WHERE id = $1`, [orderId]);
  if (!order) return { legacy: false, discrepancies: ['order_not_found'] };
  const { rows: children } = await client.query(
    'SELECT * FROM marketplace_suborders WHERE order_id = $1 ORDER BY id', [orderId]);
  if (!children.length) return { legacy: true, discrepancies: [], children: [] };
  const discrepancies = [];
  const sum = (field) => children.reduce((a, c) => a + Number(c[field] || 0), 0);
  const checks = [
    ['subtotal_cents', order.subtotal_cents], ['tax_cents', order.tax_cents],
    ['shipping_cents', order.shipping_cents], ['discount_cents', order.discount_cents],
    ['total_cents', order.total_cents],
    ['bonus_paid_minor', order.bonus_paid_minor || 0],
    ['credit_paid_minor', order.credit_paid_minor || 0],
  ];
  for (const [field, expected] of checks) {
    if (sum(field) !== Number(expected || 0)) discrepancies.push(`suborder_${field}_mismatch`);
  }
  const { rows: allocations } = await client.query(
    'SELECT * FROM marketplace_credit_allocations WHERE order_id = $1 ORDER BY id', [orderId]);
  const allocated = allocations.reduce((a, r) => a + Number(r.amount_minor || 0), 0);
  if (allocated !== Number(order.credit_paid_minor || 0)) {
    discrepancies.push('credit_allocation_total_mismatch');
  }
  for (const alloc of allocations) {
    const child = children.find((c) => String(c.id) === String(alloc.suborder_id));
    if (!child || Number(child.credit_paid_minor) !== Number(alloc.amount_minor)) {
      discrepancies.push(`credit_allocation_suborder_mismatch:${alloc.id}`);
    }
    if (alloc.hold_id) {
      const { rows: [hold] } = await client.query(
        'SELECT amount_cents, status, captured_transaction_id FROM oxsteed_credit_holds WHERE id = $1',
        [alloc.hold_id]);
      if (!hold || Number(hold.amount_cents) !== Number(alloc.amount_minor)) {
        discrepancies.push(`credit_hold_mismatch:${alloc.id}`);
      } else if (alloc.status === 'captured' || alloc.status === 'partially_refunded'
        || alloc.status === 'refunded') {
        if (hold.status !== 'captured'
          || String(hold.captured_transaction_id || '') !== String(alloc.purchase_transaction_id || '')) {
          discrepancies.push(`credit_capture_mismatch:${alloc.id}`);
        }
      } else if (alloc.status === 'released' && !['released', 'expired'].includes(hold.status)) {
        discrepancies.push(`credit_release_mismatch:${alloc.id}`);
      }
    }
    if (alloc.purchase_transaction_id) {
      const { rows: [purchase] } = await client.query(
        `SELECT amount_cents FROM oxsteed_credit_transactions
          WHERE id = $1 AND transaction_type = 'purchase' AND status = 'posted'`,
        [alloc.purchase_transaction_id]);
      if (!purchase || Number(purchase.amount_cents) !== Number(alloc.amount_minor)) {
        discrepancies.push(`credit_purchase_mismatch:${alloc.id}`);
      }
      const { rows: [refunded] } = await client.query(
        `SELECT COALESCE(SUM(amount_cents),0)::bigint AS total
           FROM oxsteed_credit_transactions
          WHERE transaction_type = 'refund' AND status = 'posted'
            AND reference_type = 'oxsteed_credit_purchase' AND reference_id = $1`,
        [String(alloc.purchase_transaction_id)]);
      if (Number(refunded.total) !== Number(alloc.refunded_minor)) {
        discrepancies.push(`credit_refund_mismatch:${alloc.id}`);
      }
    }
  }
  return { legacy: false, discrepancies, children, allocations };
}

async function assertOrderAllocationsReconcile(client, orderId) {
  const result = await reconcileOrderAllocations(client, orderId);
  if (result.discrepancies.length) {
    throw new AppError(
      'Order allocation does not reconcile; payment needs reconciliation',
      503, 'order_allocation_unreconciled');
  }
  return result;
}

// --- Manual proof fingerprints (hashes only, never raw proof) ---

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function normalizeProofLink(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    url.hash = '';
    // Signed URLs rotate query tokens; the object path is the proof.
    const path = url.pathname.replace(/\/+$/, '');
    return `${url.protocol}//${url.host.toLowerCase()}${path}`;
  } catch (_) {
    return raw.toLowerCase();
  }
}

function proofFingerprints({
  proofLink, confirmationCode, provider, payerId, payeeId, amountMinor, currencyCode = 'USD',
}) {
  const link = normalizeProofLink(proofLink);
  const code = String(confirmationCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return {
    proofFingerprint: link ? sha256(`proof:${link}`) : null,
    // A bare confirmation code is only a duplicate in context: same
    // payer, payee, provider, amount, and currency reusing it.
    confirmationFingerprint: code
      ? sha256(['confirmation', code, String(provider || '').toLowerCase(),
        String(payerId || ''), String(payeeId || ''),
        String(minor(amountMinor)), String(currencyCode).toUpperCase()].join(':'))
      : null,
  };
}

async function findDuplicateManualProof(client, {
  proofFingerprint, confirmationFingerprint, excludePaymentRequestId = null,
}) {
  if (!proofFingerprint && !confirmationFingerprint) return null;
  const { rows } = await client.query(
    `SELECT id, payment_request_id, order_id, status
       FROM marketplace_manual_payments
      WHERE status IN ('pending_confirmation','confirmed')
        AND ($3::bigint IS NULL OR payment_request_id <> $3)
        AND (($1::char(64) IS NOT NULL AND proof_fingerprint = $1)
          OR ($2::char(64) IS NOT NULL AND confirmation_fingerprint = $2))
      ORDER BY id ASC LIMIT 1`,
    [proofFingerprint || null, confirmationFingerprint || null,
      excludePaymentRequestId || null]);
  return rows[0] || null;
}

async function assertManualProofNotDuplicate(client, args) {
  const duplicate = await findDuplicateManualProof(client, args);
  if (duplicate) {
    throw new AppError(
      'This payment proof was already used for another order',
      409, 'checkout_manual_duplicate_proof');
  }
  return null;
}

module.exports = {
  allocateMinor, allocateCappedMinor, groupLinesBySeller, planSuborders,
  createSubordersInTransaction, suborderIdForSeller, sellerKey,
  reconcileOrderAllocations, assertOrderAllocationsReconcile,
  proofFingerprints, findDuplicateManualProof, assertManualProofNotDuplicate,
};
