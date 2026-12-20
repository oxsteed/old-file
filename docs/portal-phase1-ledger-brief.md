# Portal Phase 1 identity/ledger checkpoint brief (2026-12-20)

Emile explicit post-notice approval naming this item and a fresh
worktree (ordinary repo work, no deploy), step 5 of the restarted
sequence. Long-term stability and quality prioritized over speed.
Default ON, flippable decisions D-2385..D-2388.

## Long-term system
Shared operator shell plus server truth: one append-only,
hash-chained shift ledger (`restaurant_shift_ledger_events`, service
`server/services/restaurantShiftLedger.js`) dual-written in the same
transaction as every punch fact: online clock in/out, break
start/end, break attestation, manager manual entry/edit/void,
correction requested/approved/rejected, shift published, offline
signed punch applied (Phase 2), system close-out and offboarding
close. Tenant identity already leads the portal shell (tenant
logo/initial + name, workspace label second, small Powered by
OxSteed footer); the employee timeline renders inside that shell on
My shift, manager timeline/dispute queue/export inside StaffScheduler.
Chain is per business+employee, serialized by advisory lock,
idempotency-keyed, payload-minimized (no coordinates, IP, PIN,
description, or free-text reason; reason text stays in its source
table where retention scrubbing can reach it, the event records
only reason_present). Employee dispute attaches to a ledger event; manager
resolution is a new ledger event, never a rewrite, and moves no pay
by itself (correction flow remains the apply path). Manager export
carries a chain-verification result over the exported employee chain.

## Deletes
- Punch history that exists only as the current mutable entry row:
  every fact above now also lands as an immutable event with actor,
  source, occurred/recorded times, work date, and before/after punch
  instants.
- Employee-blind manager edits: edits, voids, correction decisions,
  and system closes are visible on the employee's own timeline.
- Unverifiable exports: the manager export names chain validity,
  event count, and head hash; a tampered or missing link fails
  verification instead of exporting clean.

## Regression gate
`server/__tests__/portalShiftLedger.test.js` (hash/canonicalization,
tamper and gap detection, payload minimization, route permission
scan, dual-write call-site scan) and
`server/__tests__/portalShiftLedger.db.test.js` (append-only trigger,
dual-write on clock/break/correction/publish, cross-employee and
cross-store denial, dispute lifecycle, idempotent replay, chain
verify). Browser fixture extended for the employee timeline/dispute.
verify:i18n five locales, growth instrumentation, client build:ci
before full server suite, data-classification registry regenerated.

## Decisions (flippable, in persona-roadmap-decisions.md)
D-2385 ledger dual-write scope and same-transaction rule;
D-2386 hash chain per business+employee, payload minimization;
D-2387 dispute attaches to event, resolution moves no pay;
D-2388 parked remainder named below.

## Parked
Kiosk fast switch/auto sign-out and passkey step-up for sensitive
pay actions (identity legs), historical backfill of pre-ledger
punches as imported events (timeline labels its start honestly
instead of inventing history), projection rebuild from ledger,
tip/premium/pay-finalized event types (Phase 3 calculation trace),
legal hold and retention enforcement, ledger partitioning/archival.
