'use strict';

// Runner Phase 2 checkpoint (D-2356..D-2360): append-only cash ledger
// and proof ladder. One service owns ledger event shapes, derived
// balances, proof strength, customer-code hashing, and correction
// bounds so settlement, proof, and dispute paths cannot drift.
//
// Decisions (flippable):
// D-2356 settlement rows are workflow state; money truth derives from
//        append-only ledger events dual-written in the same transaction.
// D-2357 corrections are signed adjustment events with a reason; an
//        approved settlement corrected this way returns to disputed for
//        re-approval, and a paid settlement must be reversed (new
//        event, status disputed) before any figure changes.
// D-2358 proof ladder customer_code > signature > photo >
//        customer_name > delivery/note; cash or high-value proof-
//        required jobs need customer_name or stronger. Customer codes
//        are manager-issued, hash-only, 4h expiry, 5 attempts, single
//        use, online-only (never queued in an offline payload).
// D-2359 single-manager exception: approver may mark paid only when
//        they are the sole eligible manager, with reason, no cash
//        mismatch, no open proof dispute, amount at or under the cap;
//        audited in the ledger and owner-notified for later review.
// D-2360 balances are per currency; cross-currency amounts are listed
//        separately and never summed or converted without an FX event
//        (no FX event exists yet, so conversion fails closed).

const crypto = require('crypto');
const { AppError } = require('../middleware/errorHandler');

const LEDGER_EVENT_TYPES = new Set([
  'cash_expected', 'cash_collected', 'cash_remitted', 'cash_adjustment',
  'fee_earned', 'tip_earned', 'fee_adjusted', 'tip_adjusted',
  'settlement_approved', 'settlement_paid', 'settlement_reversed',
  'settlement_disputed', 'settlement_voided', 'proof_dispute_opened',
  'proof_dispute_resolved', 'single_manager_exception',
  // D-2680 bond money leg: bond facts are ledger events too, so the
  // profile projection reconciles against append-only history.
  'bond_deposited', 'bond_withdrawn', 'bond_reserved', 'bond_released',
  'bond_slashed',
]);

const PROOF_LADDER = {
  customer_code: 5,
  signature: 4,
  photo: 3,
  customer_name: 2,
  delivery: 1,
  note: 1,
};

const HIGH_VALUE_CENTS = 10000;
const PROOF_CODE_TTL_MS = 4 * 60 * 60 * 1000;
const PROOF_CODE_MAX_ATTEMPTS = 5;
const SINGLE_MANAGER_CAP_CENTS = 50000;

function proofLevel(method) {
  return PROOF_LADDER[method] || 0;
}

// Minimum proof strength for a job. Only applies where proof is
// required; optional proof stays optional at any strength.
function requiredProofLevel(task, totalCents) {
  if (!task?.requires_proof) return 0;
  if (task.cash_collection_required || Number(totalCents || 0) >= HIGH_VALUE_CENTS) return 2;
  return 1;
}

function assertProofStrength(task, totalCents, method) {
  const required = requiredProofLevel(task, totalCents);
  if (required && proofLevel(method) < required) {
    throw new AppError(
      'This delivery needs stronger proof: customer code, signature, photo, or recipient name',
      409,
      'runner_proof_too_weak'
    );
  }
}

function generateProofCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

// Hash binds the code to the task so a leaked hash cannot be replayed
// against another job; the plaintext code is never stored or logged.
function hashProofCode(taskId, code) {
  return crypto.createHash('sha256')
    .update(`runner-proof-code:${taskId}:${String(code).trim()}`)
    .digest('hex');
}

function proofCodeMatches(taskId, code, expectedHash) {
  if (!expectedHash || code === undefined || code === null || String(code).trim() === '') return false;
  const actual = Buffer.from(hashProofCode(taskId, code), 'hex');
  const expected = Buffer.from(String(expectedHash), 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// Derived balances from events, per currency. Amounts are signed minor
// units; adjustments carry their field in metadata. Unknown event types
// are ignored for balances but stay in history.
function deriveBalances(events) {
  const byCurrency = {};
  for (const event of events || []) {
    const currency = event.currency_code || 'USD';
    const bucket = byCurrency[currency] || (byCurrency[currency] = {
      currency_code: currency,
      cash_expected_cents: 0,
      cash_collected_cents: 0,
      cash_remitted_cents: 0,
      cash_owed_cents: 0,
      fee_cents: 0,
      tip_cents: 0,
      earnings_cents: 0,
      paid_cents: 0,
      pending_earnings_cents: 0,
      bond_deposited_cents: 0,
      bond_withdrawn_cents: 0,
      bond_reserved_cents: 0,
      bond_released_cents: 0,
      bond_slashed_cents: 0,
      bond_available_cents: 0,
      bond_held_cents: 0,
      bond_free_cents: 0,
    });
    const amount = Number(event.amount_cents || 0);
    switch (event.event_type) {
      case 'cash_expected': bucket.cash_expected_cents += amount; break;
      case 'cash_collected': bucket.cash_collected_cents += amount; break;
      case 'cash_remitted': bucket.cash_remitted_cents += amount; break;
      case 'cash_adjustment':
        if (event.metadata?.field === 'cash_remitted') bucket.cash_remitted_cents += amount;
        else bucket.cash_collected_cents += amount;
        break;
      case 'fee_earned':
      case 'fee_adjusted': bucket.fee_cents += amount; break;
      case 'tip_earned':
      case 'tip_adjusted': bucket.tip_cents += amount; break;
      case 'settlement_paid': bucket.paid_cents += amount; break;
      case 'settlement_voided':
        // Void negates the settlement's earned/cash facts (amount is
        // earnings; cash figures ride in metadata).
        bucket.fee_cents -= Number(event.metadata?.fee_cents || 0);
        bucket.tip_cents -= Number(event.metadata?.tip_cents || 0);
        bucket.cash_collected_cents -= Number(event.metadata?.cash_collected_cents || 0);
        bucket.cash_remitted_cents -= Number(event.metadata?.cash_remitted_cents || 0);
        break;
      case 'settlement_reversed': bucket.paid_cents -= amount; break;
      case 'bond_deposited': bucket.bond_deposited_cents += amount; break;
      case 'bond_withdrawn': bucket.bond_withdrawn_cents += amount; break;
      case 'bond_reserved': bucket.bond_reserved_cents += amount; break;
      case 'bond_released': bucket.bond_released_cents += amount; break;
      case 'bond_slashed': bucket.bond_slashed_cents += amount; break;
      default: break;
    }
  }
  for (const bucket of Object.values(byCurrency)) {
    bucket.cash_owed_cents = bucket.cash_collected_cents - bucket.cash_remitted_cents;
    bucket.earnings_cents = bucket.fee_cents + bucket.tip_cents;
    bucket.pending_earnings_cents = bucket.earnings_cents - bucket.paid_cents;
    // Bond truth from events: available is what was deposited minus
    // withdrawn and slashed; held is reserved minus released/slashed.
    bucket.bond_available_cents = bucket.bond_deposited_cents
      - bucket.bond_withdrawn_cents - bucket.bond_slashed_cents;
    bucket.bond_held_cents = bucket.bond_reserved_cents
      - bucket.bond_released_cents - bucket.bond_slashed_cents;
    bucket.bond_free_cents = bucket.bond_available_cents - bucket.bond_held_cents;
  }
  return Object.values(byCurrency).sort((a, b) => a.currency_code.localeCompare(b.currency_code));
}

const CORRECTION_FIELDS = {
  cash_collected: { column: 'cash_collected_cents', eventType: 'cash_adjustment' },
  cash_remitted: { column: 'cash_remitted_cents', eventType: 'cash_adjustment' },
  delivery_fee: { column: 'delivery_fee_cents', eventType: 'fee_adjusted' },
  tip: { column: 'tip_cents', eventType: 'tip_adjusted' },
};

// Validate a signed correction against current figures. Money fails
// closed: no negative balances, remitted never exceeds collected,
// collected never exceeds the order total when known.
function validateCorrection(settlement, field, deltaCents, orderTotalCents) {
  const spec = CORRECTION_FIELDS[field];
  if (!spec) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      field: 'Correction field must be cash_collected, cash_remitted, delivery_fee, or tip',
    });
  }
  if (!Number.isInteger(deltaCents) || deltaCents === 0) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      deltaCents: 'Correction amount must be a non-zero integer of minor units',
    });
  }
  const next = {
    cash_collected_cents: Number(settlement.cash_collected_cents || 0),
    cash_remitted_cents: Number(settlement.cash_remitted_cents || 0),
    delivery_fee_cents: Number(settlement.delivery_fee_cents || 0),
    tip_cents: Number(settlement.tip_cents || 0),
  };
  next[spec.column] += deltaCents;
  if (Object.values(next).some((value) => value < 0)) {
    throw new AppError('Correction would make a settlement figure negative', 409, 'runner_correction_out_of_bounds');
  }
  if (next.cash_remitted_cents > next.cash_collected_cents) {
    throw new AppError('Cash remitted cannot exceed cash collected', 409, 'cash_remittance_exceeds_collected');
  }
  if (field === 'cash_collected' && Number(orderTotalCents || 0) > 0
    && next.cash_collected_cents > Number(orderTotalCents)) {
    throw new AppError('Cash collected exceeds the order total', 409, 'cash_collection_exceeds_order');
  }
  return { spec, next };
}

function singleManagerExceptionEligible({
  eligibleManagerCount, amountCents, cashCollectedCents, cashRemittedCents,
  openProofDispute, reason,
}) {
  if (!reason) return 'exception_reason_required';
  if (Number(eligibleManagerCount) !== 1) return 'not_single_manager';
  if (Number(amountCents || 0) > SINGLE_MANAGER_CAP_CENTS) return 'exception_over_cap';
  if (Number(cashCollectedCents || 0) > Number(cashRemittedCents || 0)) return 'cash_remittance_required';
  if (openProofDispute) return 'proof_dispute_open';
  return null;
}

// Insert ledger events inside the caller's transaction. Idempotency
// keys make replays no-ops; omitted amount is invalid, explicit zero
// is recorded only where the caller names it meaningful.
async function appendLedgerEvents(client, events) {
  const inserted = [];
  for (const event of events) {
    if (!LEDGER_EVENT_TYPES.has(event.eventType)) {
      throw new AppError('Unknown runner ledger event', 500, 'runner_ledger_event_unknown');
    }
    if (event.amountCents === undefined || event.amountCents === null
      || !Number.isInteger(Number(event.amountCents))) {
      throw new AppError('Runner ledger event amount is required', 500, 'runner_ledger_amount_required');
    }
    const currency = String(event.currencyCode || '').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new AppError('Runner ledger currency is required', 409, 'runner_ledger_currency_required');
    }
    const { rows: [row] } = await client.query(
      `INSERT INTO restaurant_runner_cash_ledger_events
         (restaurant_id, location_id, settlement_id, task_id, food_order_id,
          runner_user_id, actor_user_id, event_type, amount_cents,
          currency_code, reference, reason, corrects_event_id,
          idempotency_key, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb)
       ON CONFLICT (restaurant_id, idempotency_key)
         WHERE idempotency_key IS NOT NULL DO NOTHING
       RETURNING id, event_type, amount_cents, currency_code, created_at`,
      [
        event.restaurantId, event.locationId ?? null, event.settlementId ?? null,
        event.taskId ?? null, event.foodOrderId ?? null,
        event.runnerUserId ?? null, event.actorUserId ?? null,
        event.eventType, Number(event.amountCents), currency,
        event.reference ?? null, event.reason ?? null,
        event.correctsEventId ?? null, event.idempotencyKey ?? null,
        JSON.stringify(event.metadata || {}),
      ]
    );
    if (row) inserted.push(row);
  }
  return inserted;
}

// Delta events for one settlement mutation (dual-write). Creation
// records earned/expected facts; later mutations record only deltas and
// status facts, so balances reconcile without double-counting.
function settlementDeltaEvents({ existing, updated, task, currencyCode, actorUserId, keyPrefix }) {
  const base = {
    restaurantId: updated.restaurant_id,
    locationId: updated.location_id ?? task?.location_id ?? null,
    settlementId: updated.id,
    taskId: updated.task_id,
    foodOrderId: updated.food_order_id ?? null,
    runnerUserId: updated.runner_user_id,
    actorUserId,
    currencyCode,
    reference: updated.payment_reference || null,
  };
  const events = [];
  const push = (eventType, amountCents, metadata) => {
    if (amountCents === 0 && !['settlement_approved', 'settlement_paid', 'settlement_disputed'].includes(eventType)) return;
    events.push({
      ...base, eventType, amountCents,
      idempotencyKey: `${keyPrefix}:${eventType}`,
      metadata: metadata || {},
    });
  };
  if (!existing) {
    if (task?.cash_collection_required && Number(task.total_cents || 0) > 0) {
      push('cash_expected', Number(task.total_cents), {});
    }
    push('fee_earned', Number(updated.delivery_fee_cents || 0));
    push('tip_earned', Number(updated.tip_cents || 0));
    push('cash_collected', Number(updated.cash_collected_cents || 0));
    push('cash_remitted', Number(updated.cash_remitted_cents || 0));
  } else {
    const feeDelta = Number(updated.delivery_fee_cents || 0) - Number(existing.delivery_fee_cents || 0);
    const tipDelta = Number(updated.tip_cents || 0) - Number(existing.tip_cents || 0);
    const collectedDelta = Number(updated.cash_collected_cents || 0) - Number(existing.cash_collected_cents || 0);
    const remittedDelta = Number(updated.cash_remitted_cents || 0) - Number(existing.cash_remitted_cents || 0);
    if (feeDelta) push('fee_adjusted', feeDelta, { field: 'delivery_fee' });
    if (tipDelta) push('tip_adjusted', tipDelta, { field: 'tip' });
    if (collectedDelta) push('cash_collected', collectedDelta, {});
    if (remittedDelta) push('cash_remitted', remittedDelta, {});
  }
  const earnings = Number(updated.delivery_fee_cents || 0) + Number(updated.tip_cents || 0);
  if (updated.status === 'approved' && existing?.status !== 'approved') {
    push('settlement_approved', earnings);
  }
  if (updated.status === 'paid' && existing?.status !== 'paid') {
    push('settlement_paid', earnings);
  }
  if (updated.status === 'disputed' && existing?.status !== 'disputed') {
    push('settlement_disputed', earnings);
  }
  if (updated.status === 'voided' && existing?.status !== 'voided') {
    events.push({
      ...base, eventType: 'settlement_voided', amountCents: earnings,
      idempotencyKey: `${keyPrefix}:settlement_voided`,
      metadata: {
        fee_cents: Number(updated.delivery_fee_cents || 0),
        tip_cents: Number(updated.tip_cents || 0),
        cash_collected_cents: Number(updated.cash_collected_cents || 0),
        cash_remitted_cents: Number(updated.cash_remitted_cents || 0),
      },
    });
  }
  return events;
}

module.exports = {
  LEDGER_EVENT_TYPES,
  PROOF_LADDER,
  HIGH_VALUE_CENTS,
  PROOF_CODE_TTL_MS,
  PROOF_CODE_MAX_ATTEMPTS,
  SINGLE_MANAGER_CAP_CENTS,
  proofLevel,
  requiredProofLevel,
  assertProofStrength,
  generateProofCode,
  hashProofCode,
  proofCodeMatches,
  deriveBalances,
  CORRECTION_FIELDS,
  validateCorrection,
  singleManagerExceptionEligible,
  appendLedgerEvents,
  settlementDeltaEvents,
};
