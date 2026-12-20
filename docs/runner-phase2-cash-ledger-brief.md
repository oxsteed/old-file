# Runner Phase 2 cash ledger/proof ladder checkpoint brief (2026-12-19)

Emile approved runner Phase 2 by exact name 2026-12-19 (fresh worktree,
ordinary repo work, no deploy). Long-term stability and quality
prioritized over speed. Decisions D-2356..D-2360.

## Long-term system

Append-only cash ledger (`restaurant_runner_cash_ledger_events`) as the
money truth, dual-written in the settlement transaction; settlement
rows remain workflow state. Balances derive from events per
runner/currency (`GET /:restaurantId/runner/ledger`, runner context
cash-owed, ledger section on the runner page). Proof ladder
customer_code > signature > photo > customer_name > delivery/note,
enforced in the one shared apply path (online proof, handoff, offline
sync). Corrections, paid reversal, proof dispute, and the
single-manager exception are ledger events with reasons, never
rewrites.

## What it deletes

- Settlement-row-only money history (figures could change with only a
  status-event snapshot; now every money fact is a signed event).
- Note-only proof for cash/high-value deliveries.
- Silent figure edits: corrections require manager, reason, and an
  idempotency key; paid figures require reversal first.
- Client-derived cash owed (context now derives from ledger events).

## Gate

`runnerCashLedgerPhase2.test.js` (derivation, ladder, code hashing,
correction bounds, exception eligibility) and
`runnerCashLedgerPhase2.db.test.js` (code attempt budget and
single-use, dual-write balances, correction idempotency, dispute
blocking approval, paid freeze/reversal, ledger privacy, append-only
trigger, single-manager audit and owner notice), plus the full server
suite and client `build:ci`.

## Parked Phase 2 remainder (honest scope)

Bond reserve/release/slash events (Phase 4 independent tier), photo and
signature artifact capture/upload (reference/hash fields exist),
customer-facing code delivery and customer dispute intake (manager
issues the code and relays it; runner/manager open disputes), earnings
period/payday detail beyond derived ledger balances, fresh step-up for
the single-manager exception, and FX conversion events (balances stay
per currency, fail closed).
