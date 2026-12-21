# Runner Phase 4 actor resolution checkpoint brief (2026-12-21)

Quality and long-term stability prioritized over speed. No deploy, no
independent-tier launch claim, no bond money movement. Decisions
D-2417..D-2420 (flippable; D-2413..D-2416 are taken by the unmerged
Messages PR #1210, so this checkpoint starts at D-2417).

## Long-term system

One runner actor resolution for both tiers:
`server/services/runnerActor.js` resolves who may work runner jobs at a
restaurant. Restaurant membership resolves first through the canonical
scope model, unchanged. Only when membership resolution returns its
404 does the resolver check independent standing (invite profile plus
per-store opt-in, neither revoked, business not deleted). The resolved
row carries `runner_actor.tier` (`employee` or `independent`); an
independent row's effective role is `independent_runner`, a role the
permission catalog does not know, so every manage check fails closed
and only the runner-work gate recognizes the tier. A runner-only route
gate (`requireRunnerActorAccess`, kind `restaurant`, detail
`runner-actor`) applies this resolution on runner routes only; the
canonical restaurant gate used by every other restaurant surface is
untouched, so independent standing grants nothing outside runner work.
Both tiers keep the one job contract: dashboard (own tasks), context,
presence, offers, claim, decline, status, proof, issue, payment note,
location, handoff, ledger (own), settlements (own), proof dispute
(own), and offline sync all run through the same handlers, with
assignee scoping deciding what an independent actor can touch.
Workspace discovery and the unified inbox include independent stores,
so an invitee can find the work without a membership.

## What it deletes

- `offers_open: false` and the "offers are not open yet" copy: the
  claim path this checkpoint builds is the thing that was missing.
- The implicit rule that a non-member assignee dead-ends: manager
  assign and task creation now resolve the assignee through the same
  actor truth (member with a runner-work permission, or independent
  eligible for that job), so nobody is assigned work they cannot open.
  This also closes task creation assigning a member with no runner
  permission, which previously dead-ended the same way.
- Unclaimable offers for independents: the offer list and inbox show
  an independent only jobs they are eligible for, per offer, including
  capacity counted across stores and cash/bond limits.

## Gate

`runnerActorResolution.test.js` (member-first resolution, non-invitee
and revoked stay 404-unseen, suspended/paused/not-opted-in resolve as
actors but cannot claim, per-offer cash/bond/capacity fail-closed,
unknown cash amount blocks, assignee resolution both tiers, gate
marker), plus the existing Phase 4 eligibility suite and the route
scope guard, targeted checks during iteration, and client `build:ci`
plus the full server suite and CI green on the exact head before
merge (serial integration; not run in the parallel lane).

## Decisions

- D-2417: actor resolution is runner-only. Membership first,
  independent standing second, restaurant scope gate not widened.
  Suspended, paused, or store-not-opted-in independents still resolve
  as actors so assigned jobs and balances are never stranded
  (D-2399); eligibility, not actor resolution, blocks new offers and
  claim. Revoked profile or opt-in resolves to the same 404 as a
  non-invitee: unseen.
- D-2418: claim re-checks eligibility inside the claim transaction
  (standing rows locked, capacity counted across stores, cash and
  bond evaluated for that job). A cash job whose amount is unknown
  blocks independent claim and manager assignment: fail closed, never
  guess. No bond reserve/release/slash writes in this checkpoint; the
  bond money leg remains parked and cash eligibility keeps failing
  closed without provable cover (D-2401).
- D-2419: assignee resolution is one truth for dispatch assign and
  task creation: active member holding a runner-work permission, or
  independent eligible for that job. Anything else is
  `runner_not_eligible` before assignment, not a dead end after it.
- D-2420: workspaces and the unified inbox include independent
  stores (member row wins on overlap); inbox offers for independent
  stores are eligible-only, assignments are the caller's own.

## Parked Phase 4 remainder (honest scope)

Bond reserve/release/slash money leg, payout reconciliation for
independent settlements, dispatch fairness audit surface, dispatch
board roster inclusion for independents (manager assign by API works;
the board roster still lists members/presence), and per-location
opt-in granularity (standing is per restaurant; locations inside an
opted-in restaurant are all in scope). Legal classification and
independent-tier launch remain Emile domain.
