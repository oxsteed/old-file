'use strict';

// G13-B3 (D-754) removed kiosk cash-out: Credit is closed-loop, so the
// confirm-dispense endpoint and the cash-out entry point both answer
// 410 (see confirmCashOutDispense below and cashOutWithCardInTransaction
// in oxsteedCreditCardService.js).
//
// G13-C3: the confirm-or-reverse machinery that lived below that 410
// (the confirm body, parseDispenseOutcome, recordCashOutDispense, and
// formatDispense) was unreachable and has been deleted, along with the
// uncalled cash-out helpers in oxsteedCreditCardService.js
// (assertCustomerCashOutCapacity, getExistingCashOutTransaction,
// assertCashOutReplayMatches). They read like live controls — the BO-10
// business-funded hold-back, the dispense reversal — but no code path
// could ever reach them, so keeping them would mislead the next reader
// into treating them as guards. The deletion is behavior-preserving:
// every entry point still 410s exactly as before.
//
// Kept deliberately: getCashOutDispenseFacts, which the shift closeout
// still uses to reconcile legacy cash-out rows created before the
// removal. The oxsteed_credit_cash_out_dispenses table is untouched so
// those legacy rows stay readable.

const { AppError } = require('../middleware/errorHandler');

// Confirm the dispense outcome for one cash-out. Closed-loop removal:
// the route stays mounted and answers the intentional 410 (see
// emileDecisionGated.test.js); there is no confirm path anymore.
async function confirmCashOutDispense({ deviceId, transactionId, status, dispensedCents }) {
  throw new AppError('Kiosk cash-out is no longer available; Credit is closed-loop', 410, 'credit_kiosk_cash_out_removed');
}

// Dispense facts for one shift window, for the closeout checklist. The
// window is the same device + created_at window the ledger aggregate
// uses, so the two legs are comparable.
async function getCashOutDispenseFacts(client, { deviceId, openedAt, closedAt = null }) {
  const params = [String(deviceId), openedAt];
  let closedCondition = '';
  if (closedAt) {
    params.push(closedAt);
    closedCondition = `AND t.created_at <= $${params.length}::timestamptz`;
  }
  // A cash-out with no dispense row at all (created before G13-B3)
  // is unconfirmed too: its money left the wallet with no record of
  // what the dispenser did. Only a `dispensed`/`partial` confirmation
  // counts toward the dispensed total; `failed` rows dispensed nothing
  // and their value came back through the reversal leg.
  const { rows: [counts] } = await client.query(
    `SELECT COUNT(*) FILTER (WHERE d.status = 'pending')::int AS pending_count,
            COUNT(*) FILTER (WHERE d.id IS NULL)::int AS no_row_count,
            COUNT(*) FILTER (WHERE d.status = 'dispensed')::int AS dispensed_count,
            COUNT(*) FILTER (WHERE d.status = 'failed')::int AS failed_count,
            COUNT(*) FILTER (WHERE d.status = 'partial')::int AS partial_count,
            COALESCE(SUM(d.dispensed_cents), 0)::int AS confirmed_dispensed_cents
       FROM oxsteed_credit_transactions t
       LEFT JOIN oxsteed_credit_cash_out_dispenses d ON d.transaction_id = t.id
      WHERE t.transaction_type = 'cash_out' AND t.status = 'posted'
        AND t.metadata ->> 'kioskDeviceId' = $1
        AND t.created_at >= $2::timestamptz ${closedCondition}`,
    params,
  );
  const reversalParams = [String(deviceId), openedAt];
  let reversalClosed = '';
  if (closedAt) {
    reversalParams.push(closedAt);
    reversalClosed = `AND t.created_at <= $${reversalParams.length}::timestamptz`;
  }
  const { rows: [reversals] } = await client.query(
    `SELECT COUNT(*)::int AS count, COALESCE(SUM(t.amount_cents), 0)::int AS amount_cents
       FROM oxsteed_credit_transactions t
      WHERE t.transaction_type = 'cash_out_reversal'
        AND t.metadata ->> 'kioskDeviceId' = $1
        AND t.created_at >= $2::timestamptz ${reversalClosed}`,
    reversalParams,
  );
  return {
    unconfirmedCount: Number(counts?.pending_count || 0) + Number(counts?.no_row_count || 0),
    dispensedCount: Number(counts?.dispensed_count || 0),
    failedCount: Number(counts?.failed_count || 0),
    partialCount: Number(counts?.partial_count || 0),
    confirmedDispensedCents: Number(counts?.confirmed_dispensed_cents || 0),
    reversedCents: Number(reversals?.amount_cents || 0),
    reversalCount: Number(reversals?.count || 0),
  };
}

module.exports = {
  confirmCashOutDispense,
  getCashOutDispenseFacts,
};
