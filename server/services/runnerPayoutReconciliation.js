'use strict';

// Runner payout reconciliation (D-2683). Settlement rows are workflow
// state; money truth is the append-only ledger. This pure reconciler
// compares the two, per runner and currency, and names every break
// instead of silently adjusting either side. Manager and runner read
// the same numbers (spec section 11). Nothing here moves money or
// auto-corrects a ledger: a break is a named fact for a human.

const BREAK_CODES = [
  'paid_without_reference',
  'paid_approver_unknown',
  'cash_unremitted_on_paid',
  'ledger_earnings_mismatch',
  'ledger_paid_mismatch',
  'bond_reservation_stale',
  'bond_projection_mismatch',
  'bond_reserved_projection_mismatch',
];

function n(value) {
  const num = Number(value || 0);
  return Number.isFinite(num) ? num : 0;
}

// Ledger earnings/paid for one settlement from its events. Voided
// settlements carry negated figures in the void event metadata.
function ledgerFiguresForSettlement(events) {
  let earnings = 0;
  let paid = 0;
  let sawEarned = false;
  for (const event of events || []) {
    const amount = n(event.amount_cents);
    switch (event.event_type) {
      case 'fee_earned':
      case 'tip_earned':
      case 'fee_adjusted':
      case 'tip_adjusted':
        earnings += amount;
        sawEarned = true;
        break;
      case 'settlement_voided':
        earnings -= n(event.metadata?.fee_cents) + n(event.metadata?.tip_cents);
        break;
      case 'settlement_paid':
        paid += amount;
        break;
      case 'settlement_reversed':
        paid -= amount;
        break;
      default:
        break;
    }
  }
  return { earnings_cents: earnings, paid_cents: paid, saw_earned: sawEarned };
}

/**
 * Reconcile settlements against ledger events, bond reservations, and
 * (optionally) one runner profile projection.
 *
 * settlements: rows with id, task_id, runner_user_id, status,
 *   delivery_fee_cents, tip_cents, cash_collected_cents,
 *   cash_remitted_cents, payment_reference, approved_by, currency_code.
 * ledgerEvents: events for those settlements plus bond events.
 * reservations: bond reservations (any status).
 * profile: { bond_currency, bond_available_cents, bond_reserved_cents }
 *   for a single-runner view, or null for a store-wide view.
 */
function reconcileRunnerPayouts({
  settlements = [], ledgerEvents = [], reservations = [], profile = null,
} = {}) {
  const eventsBySettlement = new Map();
  const bondEvents = [];
  for (const event of ledgerEvents) {
    if (String(event.event_type || '').startsWith('bond_')) {
      bondEvents.push(event);
      continue;
    }
    if (event.settlement_id == null) continue;
    const key = String(event.settlement_id);
    if (!eventsBySettlement.has(key)) eventsBySettlement.set(key, []);
    eventsBySettlement.get(key).push(event);
  }
  const settlementByTask = new Map();
  for (const settlement of settlements) {
    if (settlement.task_id != null) {
      settlementByTask.set(String(settlement.task_id), settlement);
    }
  }

  const breaks = [];
  const totalsByCurrency = new Map();
  const bucket = (currency) => {
    const code = currency || 'USD';
    if (!totalsByCurrency.has(code)) {
      totalsByCurrency.set(code, {
        currency_code: code,
        settlements: 0,
        earnings_cents: 0,
        paid_cents: 0,
        pending_cents: 0,
        cash_collected_cents: 0,
        cash_remitted_cents: 0,
        cash_owed_cents: 0,
        bond_deposited_cents: 0,
        bond_withdrawn_cents: 0,
        bond_reserved_cents: 0,
        bond_released_cents: 0,
        bond_slashed_cents: 0,
        bond_held_cents: 0,
      });
    }
    return totalsByCurrency.get(code);
  };

  for (const settlement of settlements) {
    const totals = bucket(settlement.currency_code);
    const earnings = n(settlement.delivery_fee_cents) + n(settlement.tip_cents);
    const collected = n(settlement.cash_collected_cents);
    const remitted = n(settlement.cash_remitted_cents);
    if (settlement.status !== 'voided') {
      totals.settlements += 1;
      totals.earnings_cents += earnings;
      totals.cash_collected_cents += collected;
      totals.cash_remitted_cents += remitted;
      if (settlement.status === 'paid') totals.paid_cents += earnings;
    }
    const base = {
      settlement_id: settlement.id ?? null,
      task_id: settlement.task_id ?? null,
      runner_user_id: settlement.runner_user_id ?? null,
      currency_code: settlement.currency_code || null,
    };
    if (settlement.status === 'paid') {
      if (!settlement.payment_reference && earnings + collected > 0) {
        breaks.push({ ...base, code: 'paid_without_reference' });
      }
      if (!settlement.approved_by) {
        breaks.push({ ...base, code: 'paid_approver_unknown' });
      }
      if (collected > remitted) {
        breaks.push({
          ...base, code: 'cash_unremitted_on_paid',
          amount_cents: collected - remitted,
        });
      }
    }
    const ledger = ledgerFiguresForSettlement(
      eventsBySettlement.get(String(settlement.id)) || []
    );
    // A settlement with no earned events predates the ledger backfill
    // window or was voided before earning; only compare when the
    // ledger actually carries its earnings facts.
    if (settlement.status !== 'voided' && ledger.saw_earned
      && ledger.earnings_cents !== earnings) {
      breaks.push({
        ...base, code: 'ledger_earnings_mismatch',
        amount_cents: ledger.earnings_cents - earnings,
      });
    }
    if (settlement.status === 'paid' && ledger.paid_cents !== earnings) {
      breaks.push({
        ...base, code: 'ledger_paid_mismatch',
        amount_cents: ledger.paid_cents - earnings,
      });
    }
  }

  for (const event of bondEvents) {
    const totals = bucket(event.currency_code);
    const amount = n(event.amount_cents);
    if (event.event_type === 'bond_deposited') totals.bond_deposited_cents += amount;
    if (event.event_type === 'bond_withdrawn') totals.bond_withdrawn_cents += amount;
    if (event.event_type === 'bond_reserved') totals.bond_reserved_cents += amount;
    if (event.event_type === 'bond_released') totals.bond_released_cents += amount;
    if (event.event_type === 'bond_slashed') totals.bond_slashed_cents += amount;
  }

  let liveReservedCents = 0;
  for (const reservation of reservations) {
    if (reservation.status !== 'reserved') continue;
    const held = n(reservation.amount_cents) - n(reservation.slashed_cents);
    liveReservedCents += held;
    bucket(reservation.currency_code).bond_held_cents += held;
    const settlement = settlementByTask.get(String(reservation.task_id));
    if (settlement && (settlement.status === 'voided'
      || (n(settlement.cash_collected_cents) > 0
        && n(settlement.cash_remitted_cents) >= n(settlement.cash_collected_cents)))) {
      breaks.push({
        code: 'bond_reservation_stale',
        settlement_id: settlement.id ?? null,
        task_id: reservation.task_id ?? null,
        runner_user_id: reservation.runner_user_id ?? null,
        currency_code: reservation.currency_code || null,
        amount_cents: held,
      });
    }
  }

  // Single-runner projection proof: profile columns must equal the
  // bond events and the live reservations. Cover with no events is a
  // break, never silently trusted (it was asserted, not collected).
  if (profile) {
    const totals = bucket(profile.bond_currency);
    const eventAvailable = totals.bond_deposited_cents
      - totals.bond_withdrawn_cents - totals.bond_slashed_cents;
    if (n(profile.bond_available_cents) !== eventAvailable) {
      breaks.push({
        code: 'bond_projection_mismatch',
        settlement_id: null, task_id: null,
        runner_user_id: profile.user_id ?? null,
        currency_code: profile.bond_currency || null,
        amount_cents: n(profile.bond_available_cents) - eventAvailable,
      });
    }
    if (n(profile.bond_reserved_cents) !== liveReservedCents) {
      breaks.push({
        code: 'bond_reserved_projection_mismatch',
        settlement_id: null, task_id: null,
        runner_user_id: profile.user_id ?? null,
        currency_code: profile.bond_currency || null,
        amount_cents: n(profile.bond_reserved_cents) - liveReservedCents,
      });
    }
  }

  const totals = [...totalsByCurrency.values()]
    .map((row) => ({
      ...row,
      pending_cents: row.earnings_cents - row.paid_cents,
      cash_owed_cents: row.cash_collected_cents - row.cash_remitted_cents,
    }))
    .sort((a, b) => a.currency_code.localeCompare(b.currency_code));

  return {
    totals,
    breaks,
    break_count: breaks.length,
    reconciled: breaks.length === 0,
  };
}

module.exports = {
  BREAK_CODES,
  ledgerFiguresForSettlement,
  reconcileRunnerPayouts,
};
