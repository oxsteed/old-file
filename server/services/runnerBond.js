'use strict';

// Runner bond money leg (D-2680..D-2682). One service owns every bond
// movement so claim, dispatch assign, task creation, settlement, and
// the manager bond controls cannot drift:
//
// D-2680 the profile bond columns are a projection. Every change is
//        an append-only cash-ledger bond event in the same
//        transaction; payout reconciliation proves projection = events.
// D-2681 claiming or being assigned a cash job reserves exactly the
//        cash due, linked to that task. Cover releases only when the
//        job leaves the runner (unassign/reassign/cancel) or the cash
//        is fully remitted / the settlement is voided. Completion
//        alone never releases: the runner still holds the cash.
// D-2682 a slash is two-person: one manager requests with a reason,
//        a different manager approves. Deposits and withdrawals record
//        external movement with a required reference and idempotency
//        key; no live money moves in this system. Currency never
//        converts: a bond in another currency proves nothing.
//
// Money fails closed throughout: unknown amount, currency mismatch,
// insufficient free cover, missing reference, or a projection that
// would go negative all refuse instead of guessing.

const { AppError } = require('../middleware/errorHandler');
const runnerCashLedger = require('./runnerCashLedger');

function positiveCents(value, field) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      [field]: 'Must be a positive integer amount in minor units',
    });
  }
  return n;
}

function currencyCode(value) {
  const code = String(value || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      currencyCode: 'A three-letter currency code is required',
    });
  }
  return code;
}

function requiredText(value, field, max = 1000) {
  const text = typeof value === 'string' ? value.trim().slice(0, max) : '';
  if (!text) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      [field]: 'This field is required',
    });
  }
  return text;
}

async function lockProfile(client, userId) {
  const { rows: [profile] } = await client.query(
    `SELECT user_id, status, bond_currency, bond_available_cents,
            bond_reserved_cents
       FROM restaurant_runner_independent_profiles
      WHERE user_id = $1 FOR UPDATE`,
    [userId]
  );
  return profile || null;
}

function bondSummary(profile) {
  const available = Number(profile?.bond_available_cents || 0);
  const reserved = Number(profile?.bond_reserved_cents || 0);
  return {
    bond_currency: profile?.bond_currency || null,
    bond_available_cents: available,
    bond_reserved_cents: reserved,
    bond_free_cents: Math.max(0, available - reserved),
  };
}

async function appendBondEvent(client, {
  restaurantId, locationId = null, taskId = null, settlementId = null,
  runnerUserId, actorUserId, eventType, amountCents, currency,
  reference = null, reason = null, idempotencyKey, metadata = {},
}) {
  await runnerCashLedger.appendLedgerEvents(client, [{
    restaurantId, locationId, taskId, settlementId,
    runnerUserId, actorUserId, eventType, amountCents,
    currencyCode: currency, reference, reason, idempotencyKey, metadata,
  }]);
}

// Reserve cover for one cash task. Idempotent for the same runner and
// task; a live reservation for another runner must be released by the
// caller first (reassign), never silently transferred.
async function reserveBondForTask(client, {
  restaurantId, locationId = null, taskId, runnerUserId, actorUserId,
  amountCents, currency,
}) {
  // A cash flag on a zero-total order needs no cover.
  if (Number(amountCents) === 0) return null;
  const amount = positiveCents(amountCents, 'amountCents');
  const code = currencyCode(currency);
  const { rows: [existing] } = await client.query(
    `SELECT * FROM restaurant_runner_bond_reservations
      WHERE task_id = $1 AND status = 'reserved' FOR UPDATE`,
    [taskId]
  );
  if (existing) {
    if (String(existing.runner_user_id) === String(runnerUserId)
      && Number(existing.amount_cents) - Number(existing.slashed_cents) === amount
      && existing.currency_code === code) {
      return existing;
    }
    throw new AppError(
      'This delivery already holds bond cover for another runner',
      409, 'runner_bond_reservation_conflict'
    );
  }
  const profile = await lockProfile(client, runnerUserId);
  if (!profile) {
    throw new AppError('Independent runner profile not found', 404, 'not_found');
  }
  const free = Number(profile.bond_available_cents || 0)
    - Number(profile.bond_reserved_cents || 0);
  if (profile.bond_currency !== code || free < amount) {
    throw new AppError(
      'This cash job needs bond cover that is not in place',
      409, 'runner_bond_cover_insufficient',
      { blockers: ['bond_cover_insufficient'] }
    );
  }
  const { rows: [reservation] } = await client.query(
    `INSERT INTO restaurant_runner_bond_reservations
       (restaurant_id, location_id, task_id, runner_user_id,
        amount_cents, currency_code)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING *`,
    [restaurantId, locationId, taskId, runnerUserId, amount, code]
  );
  await client.query(
    `UPDATE restaurant_runner_independent_profiles
        SET bond_reserved_cents = bond_reserved_cents + $2,
            updated_at = NOW()
      WHERE user_id = $1`,
    [runnerUserId, amount]
  );
  await appendBondEvent(client, {
    restaurantId, locationId, taskId, runnerUserId, actorUserId,
    eventType: 'bond_reserved', amountCents: amount, currency: code,
    idempotencyKey: `bond-reservation:${reservation.id}:reserved`,
    metadata: { reservation_id: Number(reservation.id) },
  });
  return reservation;
}

// Release every live reservation on a task (unassign, reassign,
// cancel, cash fully remitted, settlement voided). The unslashed
// remainder returns to free cover; slashed money stays slashed.
async function releaseBondForTask(client, {
  taskId, actorUserId, reason, settlementId = null,
}) {
  const { rows: reservations } = await client.query(
    `SELECT * FROM restaurant_runner_bond_reservations
      WHERE task_id = $1 AND status = 'reserved' FOR UPDATE`,
    [taskId]
  );
  const released = [];
  for (const reservation of reservations) {
    const remainder = Number(reservation.amount_cents)
      - Number(reservation.slashed_cents || 0);
    const profile = await lockProfile(client, reservation.runner_user_id);
    if (!profile
      || Number(profile.bond_reserved_cents || 0) < remainder) {
      throw new AppError(
        'Bond cover projection does not match its reservations',
        409, 'runner_bond_projection_mismatch'
      );
    }
    await client.query(
      `UPDATE restaurant_runner_bond_reservations
          SET status = 'released', release_reason = $2,
              released_at = NOW(), updated_at = NOW()
        WHERE id = $1`,
      [reservation.id, reason || null]
    );
    await client.query(
      `UPDATE restaurant_runner_independent_profiles
          SET bond_reserved_cents = bond_reserved_cents - $2,
              updated_at = NOW()
        WHERE user_id = $1`,
      [reservation.runner_user_id, remainder]
    );
    if (remainder > 0) {
      await appendBondEvent(client, {
        restaurantId: reservation.restaurant_id,
        locationId: reservation.location_id,
        taskId, settlementId,
        runnerUserId: reservation.runner_user_id, actorUserId,
        eventType: 'bond_released', amountCents: remainder,
        currency: reservation.currency_code, reason: reason || null,
        idempotencyKey: `bond-reservation:${reservation.id}:released`,
        metadata: { reservation_id: Number(reservation.id) },
      });
    }
    released.push({ ...reservation, status: 'released', released_cents: remainder });
  }
  return released;
}

// D-2681 release rule for a settlement mutation. Returns true when
// cover was released.
async function releaseBondForSettlement(client, { settlement, actorUserId }) {
  if (!settlement?.task_id) return false;
  const collected = Number(settlement.cash_collected_cents || 0);
  const remitted = Number(settlement.cash_remitted_cents || 0);
  const settled = settlement.status === 'voided'
    || (collected > 0 && remitted >= collected);
  if (!settled) return false;
  const released = await releaseBondForTask(client, {
    taskId: settlement.task_id,
    actorUserId,
    settlementId: settlement.id,
    reason: settlement.status === 'voided'
      ? 'settlement_voided' : 'cash_remitted',
  });
  return released.length > 0;
}

// Record an external bond deposit or withdrawal. Reference and
// idempotency key are required; a replay returns the current summary
// without double-counting.
async function recordBondMovement(client, {
  restaurantId, runnerUserId, actorUserId, direction,
  amountCents, currency, reference, idempotencyKey,
}) {
  if (!['deposit', 'withdraw'].includes(direction)) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      direction: 'Direction must be deposit or withdraw',
    });
  }
  const amount = positiveCents(amountCents, 'amountCents');
  const code = currencyCode(currency);
  const ref = requiredText(reference, 'reference', 200);
  const key = requiredText(idempotencyKey, 'idempotencyKey', 200);
  const eventType = direction === 'deposit' ? 'bond_deposited' : 'bond_withdrawn';
  // Bond is profile-global, so its idempotency scope is the runner,
  // not the store that recorded the movement: the same key replayed
  // at another store must not double-count cover.
  const ledgerKey = `bond-movement:${runnerUserId}:${key}`;
  const profile = await lockProfile(client, runnerUserId);
  if (!profile) {
    throw new AppError('Independent runner profile not found', 404, 'not_found');
  }
  const { rows: [replay] } = await client.query(
    `SELECT id FROM restaurant_runner_cash_ledger_events
      WHERE idempotency_key = $1`,
    [ledgerKey]
  );
  if (replay) return { ...bondSummary(profile), replayed: true };

  const available = Number(profile.bond_available_cents || 0);
  const reserved = Number(profile.bond_reserved_cents || 0);
  if (direction === 'deposit') {
    // One bond currency per runner. It may only change while the bond
    // is empty; otherwise conversion would need an FX event.
    if (profile.bond_currency && profile.bond_currency !== code
      && (available > 0 || reserved > 0)) {
      throw new AppError(
        'Bond currency cannot change while cover is in place',
        409, 'runner_bond_currency_conflict'
      );
    }
    await client.query(
      `UPDATE restaurant_runner_independent_profiles
          SET bond_currency = $2,
              bond_available_cents = bond_available_cents + $3,
              updated_at = NOW()
        WHERE user_id = $1`,
      [runnerUserId, code, amount]
    );
  } else {
    if (profile.bond_currency !== code || available - reserved < amount) {
      throw new AppError(
        'Only free bond cover can be withdrawn',
        409, 'runner_bond_withdrawal_exceeds_free'
      );
    }
    await client.query(
      `UPDATE restaurant_runner_independent_profiles
          SET bond_available_cents = bond_available_cents - $2,
              updated_at = NOW()
        WHERE user_id = $1`,
      [runnerUserId, amount]
    );
  }
  await appendBondEvent(client, {
    restaurantId, runnerUserId, actorUserId, eventType,
    amountCents: amount, currency: code, reference: ref,
    idempotencyKey: ledgerKey, metadata: { direction },
  });
  const updated = await lockProfile(client, runnerUserId);
  return { ...bondSummary(updated), replayed: false };
}

// D-2682 step one: a manager requests a slash against a live
// reservation, with a reason the runner can see and appeal.
async function requestBondSlash(client, {
  restaurantId, reservationId, actorUserId, amountCents, reason,
  idempotencyKey,
}) {
  const amount = positiveCents(amountCents, 'amountCents');
  const why = requiredText(reason, 'reason', 1000);
  const key = idempotencyKey
    ? requiredText(idempotencyKey, 'idempotencyKey', 200) : null;
  if (key) {
    const { rows: [replay] } = await client.query(
      `SELECT * FROM restaurant_runner_bond_slash_requests
        WHERE restaurant_id = $1 AND idempotency_key = $2`,
      [restaurantId, key]
    );
    if (replay) return { ...replay, replayed: true };
  }
  const { rows: [reservation] } = await client.query(
    `SELECT * FROM restaurant_runner_bond_reservations
      WHERE id = $1 AND restaurant_id = $2 FOR UPDATE`,
    [reservationId, restaurantId]
  );
  if (!reservation) {
    throw new AppError('Bond reservation not found', 404, 'not_found');
  }
  const remainder = Number(reservation.amount_cents)
    - Number(reservation.slashed_cents || 0);
  if (reservation.status !== 'reserved' || amount > remainder) {
    throw new AppError(
      'Slash amount exceeds the cover held for this delivery',
      409, 'runner_bond_slash_exceeds_reserved'
    );
  }
  const { rows: [request] } = await client.query(
    `INSERT INTO restaurant_runner_bond_slash_requests
       (restaurant_id, reservation_id, runner_user_id, amount_cents,
        currency_code, reason, requested_by, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING *`,
    [restaurantId, reservation.id, reservation.runner_user_id, amount,
      reservation.currency_code, why, actorUserId, key]
  );
  return { ...request, replayed: false };
}

// D-2682 step two: a different manager approves or rejects. Approval
// moves the projection and the ledger together; the runner is
// notified in the same transaction.
async function decideBondSlash(client, {
  restaurantId, requestId, actorUserId, approve, decisionReason,
}) {
  const { rows: [request] } = await client.query(
    `SELECT * FROM restaurant_runner_bond_slash_requests
      WHERE id = $1 AND restaurant_id = $2 FOR UPDATE`,
    [requestId, restaurantId]
  );
  if (!request) {
    throw new AppError('Bond slash request not found', 404, 'not_found');
  }
  if (request.status !== 'pending') {
    throw new AppError('This bond slash request is already decided',
      409, 'runner_bond_slash_already_decided');
  }
  if (approve && String(request.requested_by || '') === String(actorUserId)) {
    throw new AppError(
      'The manager who requested a bond slash cannot approve it',
      403, 'runner_bond_slash_self_approve'
    );
  }
  const reason = decisionReason
    ? String(decisionReason).trim().slice(0, 1000) : null;
  if (!approve) {
    const { rows: [rejected] } = await client.query(
      `UPDATE restaurant_runner_bond_slash_requests
          SET status = 'rejected', decided_by = $2,
              decision_reason = $3, decided_at = NOW()
        WHERE id = $1 RETURNING *`,
      [request.id, actorUserId, reason]
    );
    return rejected;
  }
  const amount = Number(request.amount_cents);
  const { rows: [reservation] } = await client.query(
    `SELECT * FROM restaurant_runner_bond_reservations
      WHERE id = $1 FOR UPDATE`,
    [request.reservation_id]
  );
  const remainder = reservation
    ? Number(reservation.amount_cents) - Number(reservation.slashed_cents || 0)
    : 0;
  if (!reservation || reservation.status !== 'reserved' || amount > remainder) {
    throw new AppError(
      'Slash amount exceeds the cover held for this delivery',
      409, 'runner_bond_slash_exceeds_reserved'
    );
  }
  const profile = await lockProfile(client, request.runner_user_id);
  if (!profile
    || Number(profile.bond_available_cents || 0) < amount
    || Number(profile.bond_reserved_cents || 0) < amount) {
    throw new AppError(
      'Bond cover projection does not match its reservations',
      409, 'runner_bond_projection_mismatch'
    );
  }
  const fullySlashed = amount === remainder;
  await client.query(
    `UPDATE restaurant_runner_bond_reservations
        SET slashed_cents = slashed_cents + $2,
            status = CASE WHEN $3 THEN 'slashed' ELSE status END,
            released_at = CASE WHEN $3 THEN NOW() ELSE released_at END,
            updated_at = NOW()
      WHERE id = $1`,
    [reservation.id, amount, fullySlashed]
  );
  await client.query(
    `UPDATE restaurant_runner_independent_profiles
        SET bond_available_cents = bond_available_cents - $2,
            bond_reserved_cents = bond_reserved_cents - $2,
            updated_at = NOW()
      WHERE user_id = $1`,
    [request.runner_user_id, amount]
  );
  const { rows: [approved] } = await client.query(
    `UPDATE restaurant_runner_bond_slash_requests
        SET status = 'approved', decided_by = $2,
            decision_reason = $3, decided_at = NOW()
      WHERE id = $1 RETURNING *`,
    [request.id, actorUserId, reason]
  );
  await appendBondEvent(client, {
    restaurantId, locationId: reservation.location_id,
    taskId: reservation.task_id,
    runnerUserId: request.runner_user_id, actorUserId,
    eventType: 'bond_slashed', amountCents: amount,
    currency: request.currency_code, reason: request.reason,
    idempotencyKey: `bond-slash-request:${request.id}:slashed`,
    metadata: {
      reservation_id: Number(reservation.id),
      slash_request_id: Number(request.id),
    },
  });
  await client.query(
    `INSERT INTO notifications
       (user_id, type, title, body, data, action_url, delivery_key)
     VALUES ($1, 'runner_bond_slashed', 'Bond cover was slashed',
             $2, $3::jsonb, $4, $5)
     ON CONFLICT (delivery_key) WHERE delivery_key IS NOT NULL DO NOTHING`,
    [
      request.runner_user_id,
      `Bond cover of ${amount} minor units (${request.currency_code}) was slashed. Reason: ${request.reason}`,
      JSON.stringify({
        restaurant_id: restaurantId,
        reservation_id: Number(reservation.id),
        slash_request_id: Number(request.id),
      }),
      `/restaurants/${restaurantId}/runner`,
      `runner-bond-slashed:${request.id}`,
    ]
  );
  return approved;
}

module.exports = {
  bondSummary,
  reserveBondForTask,
  releaseBondForTask,
  releaseBondForSettlement,
  recordBondMovement,
  requestBondSlash,
  decideBondSlash,
};
