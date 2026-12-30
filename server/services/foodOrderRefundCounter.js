'use strict';

// Shared refunded-cents counter for food orders (restaurant-side finding 3).
//
// The admin refund path historically wrote metadata.admin_refunded_cents
// only, while the agent and kitchen paths refunded the full order total
// without reading any counter. A partial admin refund followed by an agent
// or kitchen refund therefore overstated the refundable amount, relying
// entirely on Stripe / wallet / credit per-debit caps to catch the excess.
//
// The canonical counter is metadata.refunded_cents. The legacy
// admin_refunded_cents key is kept in sync on every write and read as its
// max, so rows written before this change keep their history and no
// migration is needed (food_orders.metadata is already JSONB).
//
// Readers must use readRefundedCents; writers must stamp both keys via
// withRefundedCents. Nothing in this module moves money itself.

function readRefundedCents(metadata) {
  if (!metadata || typeof metadata !== 'object') return 0;
  const candidates = [metadata.refunded_cents, metadata.admin_refunded_cents];
  let best = 0;
  for (const raw of candidates) {
    const n = Number(raw);
    if (Number.isSafeInteger(n) && n > best) best = n;
  }
  return best;
}

function withRefundedCents(metadata, cumulativeCents) {
  const next = metadata && typeof metadata === 'object' ? { ...metadata } : {};
  const cumulative = Math.max(0, Math.round(Number(cumulativeCents || 0)));
  next.refunded_cents = cumulative;
  next.admin_refunded_cents = cumulative;
  return next;
}

function remainingCents(totalCents, metadata) {
  const total = Math.max(0, Math.round(Number(totalCents || 0)));
  return Math.max(0, total - readRefundedCents(metadata));
}

// Server-owned metadata keys (HIGH2): refund counters, bonus top-up
// stamps, payment/settlement identifiers and pricing snapshots are
// written only by server executors. A client-supplied copy on order
// create (online or POS) would let the caller forge a refunded
// counter (suppressing or inflating clawback), a top-up transfer id
// (suppressing the real top-up / reversing someone else's transfer),
// or a platform fee. Strip them from any client metadata before the
// server stamps its own values; split children inherit the same
// strip so a child ticket never carries the source's counters.
const RESERVED_FOOD_ORDER_METADATA_KEYS = [
  'refunded_cents', 'admin_refunded_cents', 'admin_refund_ids', 'agentRefund',
  'bonusTopupTransferId', 'bonusTopupReversedMinor', 'bonusTopupReversalTargetMinor',
  'bonusTopupAttemptAt', 'bonusTopupReversalAttemptAt', 'bonusTopupReversalAttemptTargetMinor',
  'externalDisputeIds', 'cancelledTenderReconciledCents', 'cashbackSweepAttempts',
  'platformFee', 'stripeCheckout', 'stripe_checkout',
  'checkoutSessionId', 'checkoutUrl', 'paymentSessionId', 'cardPaymentIntentId',
  'creditTransactionId', 'oxsteedCreditTransactionId', 'walletAccountId',
  'walletLedgerEntryId', 'originalDebitEntryId', 'originalPaymentId',
  'trackingToken', 'tracking_token', 'pickupCodeAttempts', 'creditKioskDeviceId',
  'idempotency', 'idempotencyRequestFingerprint', 'clientOrderId', 'client_order_id', 'posCreatedByUserId',
  'posDiscount', 'posDiscounts', 'promotion', 'loyaltyRedemption', 'pricing',
  'splitFromOrderId', 'splitSeats',
];

function stripReservedFoodOrderMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {};
  const next = { ...metadata };
  for (const key of RESERVED_FOOD_ORDER_METADATA_KEYS) delete next[key];
  return next;
}

module.exports = {
  readRefundedCents, withRefundedCents, remainingCents,
  RESERVED_FOOD_ORDER_METADATA_KEYS, stripReservedFoodOrderMetadata,
};
