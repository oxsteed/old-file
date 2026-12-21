# Runner Phase 4 independent tier checkpoint 1 brief (2026-12-21)

Quality and long-term stability prioritized over speed. No deploy, no
independent-tier launch claim. Decisions D-2398..D-2401 (flippable).

## Long-term system

One eligibility truth for the invite-only independent tier:
`server/services/runnerIndependentTier.js` decides eligibility from the
invite profile, per-store opt-in, account identity verification,
declared and store-verified vehicle, capacity, cash limits, and bond
cover. Employee eligibility stays with restaurant membership plus
runner permissions; the two are separated, and both tiers share the
one runner job contract. Offer projection now carries payout and bond
exposure pre-claim for every runner. Manager invite, store opt-in,
vehicle verification, suspension with a named reason, and runner
appeal live on the runner page; non-invitees get a 404 from the self
endpoint and see no section, nav entry, or teaser.

## What it deletes

- The implicit rule that restaurant membership is the only runner
  eligibility shape, which made an independent tier impossible without
  forking the job contract.
- Hidden eligibility: every blocker is named in five locales, and a
  suspension requires a reason the runner can appeal.
- Decline history as a possible ranking or eligibility input in this
  tier; the evaluation never reads it (pinned by test).
- Manager-asserted identity or bond cover: identity reads from the
  account verification state, and cash eligibility fails closed until
  a real bond collection leg records cover.

## Gate

`runnerIndependentPhase4.test.js` (eligibility matrix, decline
protection, capacity and cash limits, bond fail-closed in the job
currency, payout and bond-exposure projection), plus client
`build:ci` and the full server suite before push, CI green on the
exact head before merge.

## Decisions

- D-2398: eligibility and invite registry land before independent
  claim. Independent offers stay closed (`offers_open: false`, honest
  copy on the card) until the actor-resolution checkpoint lets a
  non-member assignee work dashboard, status, proof, location, and
  settlement without widening the restaurant scope gate. No
  unclaimable offers are shown.
- D-2399: store opt-in is explicit and per store; a manager invite
  alone does not open a store, and disabling new independent offers
  never strands active jobs or balances.
- D-2400: payout (fee plus tip) and bond exposure (cash due) are
  pre-claim facts on the shared offer projection for both tiers.
- D-2401: bond cover must be provable in the job currency; no FX
  guess, no manager assertion, cash fails closed.

## Parked Phase 4 remainder (honest scope)

Independent actor resolution and claim across opted-in stores,
bond reserve/release/slash money leg, payout reconciliation for
independent settlements, dispatch fairness audit surface, and
multi-store offer inbox for independents. Legal classification and
independent-tier launch remain Emile domain.
