# Runner bond / payout / fairness remainder (2026-12-22)

Base: `origin/backup` 9b65187f6. Quality and long-term stability
prioritized over speed, default ON, decisions D-2680 to D-2685
(flippable). No merge, deploy, legal classification, or live money in
this checkpoint. Bond deposits, withdrawals, and slashes record
external movement with a required reference, exactly like settlement
payment; this system moves no funds.

## Inventory at base

Runner Phases 0-5 checkpoints were built, including independent-tier
eligibility (D-2398..D-2401) and actor resolution (D-2435..D-2438).
The named remainder in both Phase 4 briefs and
`docs/spec-phases-remainder-2026-12-22.md`: bond reserve/release/slash
money leg, payout reconciliation for independent settlements, dispatch
fairness audit surface, dispatch board roster for independents, and
per-location opt-in granularity. This build closes the first four.
Per-location opt-in remains parked and named below; legal
classification and independent-tier launch remain Emile domain.

## Long-term system

- `server/services/runnerBond.js` is the one bond movement truth.
  Claim, manager assign/reassign/unassign, task creation, settlement
  remittance/void, settlement correction, and task cancel all reserve
  or release through it, inside the same transaction as the custody
  change. Reservations link cover to exactly one task
  (`restaurant_runner_bond_reservations`, one live reservation per
  task by partial unique index).
- Bond facts are cash-ledger events (`bond_deposited`,
  `bond_withdrawn`, `bond_reserved`, `bond_released`, `bond_slashed`)
  dual-written with the profile projection, so balances derive from
  append-only history per currency and never convert without an FX
  event (none exists; mismatch fails closed).
- `server/services/runnerPayoutReconciliation.js` compares settlement
  workflow rows against ledger events, live reservations, and the
  profile projection, per runner and currency. Breaks are named
  facts (`paid_without_reference`, `ledger_paid_mismatch`,
  `bond_projection_mismatch`, and five more); nothing auto-corrects.
  Manager and runner read the same reconciler.
- `server/services/runnerFairnessAudit.js` proves decline protection:
  per-runner assigned/completed/declines/assigned-after-decline,
  payout disparity flags with a minimum sample, restrictions without
  a reason, and open appeals. The ranking-input list is pinned
  against the optimization service by test.
- The dispatch board roster carries independents with tier, named
  blockers, presence, custody, cash outstanding, and bond free/
  reserved. Revoked standing stays unseen; member rows win on overlap.
- UI: the independent section on the runner page shows the runner
  their bond summary, live reservations, slash requests with reasons,
  reconciliation, and their fairness row; managers record bond
  deposits/withdrawals, request and decide slashes, and read store
  reconciliation plus the fairness audit. Five locales.

## What it deletes

- Bond cover as an unprovable assertion: profile columns with no
  collection leg, no reservation linkage, and no release rule. Cash
  eligibility previously failed closed forever for lack of cover;
  now cover is recorded, reserved per job, and released on remittance.
- The `settlement_voided` append gap: the event type existed in the
  schema and balance derivation but not in the append allowlist, so
  voiding a settlement would have thrown inside its transaction.
- Manager and runner reconciling payout by eye across settlement,
  ledger, and bond screens; one reconciler names every break.
- Decline protection as a comment: the audit surface shows whether
  runners who declined still got work, and flags the opposite.
- Independents invisible on the dispatch board roster while being
  assignable by API.

## Gate

- `server/__tests__/runnerBondPayoutFairness.test.js`: bond balance
  derivation, every reconciliation break, fairness flags, ranking
  inputs pinned against the optimization source, migration/route/UI/
  five-locale wiring.
- `server/__tests__/runnerBondPayoutFairness.db.test.js` on the
  disposable test database: deposit idempotency, claim reserves,
  completion does not release, remittance releases, two-person slash
  (self-approve refused), over-withdrawal fails closed,
  reconciliation reconciled, fairness row, roster entry, non-invitee
  404.
- Data classification registry regenerated and verified; growth
  instrumentation regenerated; client `build:ci` before the full
  server suite; CI green on the exact head before merge.

## Decisions (flippable)

- D-2680: profile bond columns are a projection of append-only bond
  ledger events written in the same transaction. Asserted cover with
  no events is a reconciliation break, never silently trusted.
- D-2681: claiming or being assigned a cash job reserves exactly the
  cash due, linked to the task. Cover releases on unassign,
  reassign, cancel, full cash remittance, or settlement void; never
  on completion alone, because the runner still holds the cash.
- D-2682: a slash is two-person (request with a runner-visible
  reason, different manager approves, runner notified in the same
  transaction). Deposits and withdrawals are recorded external
  movement with reference and idempotency key; only free cover can
  leave; one bond currency per runner while cover is in place.
- D-2683: payout reconciliation names breaks and never auto-corrects
  either side. Manager and runner read identical numbers.
- D-2684: fairness metrics explain themselves, carry the appeal
  path, and flag for human review; they are never a hidden
  discipline score and never feed ranking or eligibility.
- D-2685: independents are first-class dispatch roster rows with
  blockers and bond state. Per-location opt-in granularity stays
  parked: standing remains per restaurant until locations inside an
  opted-in restaurant need separate control.
