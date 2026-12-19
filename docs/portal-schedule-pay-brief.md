# Portal schedule/pay checkpoint brief (2026-12-19)

Emile explicitly approved by name 2026-12-19: restaurant employee portal
schedule/pay, smallest safe checkpoint, ordinary repo work, no deploy.
Long-term stability and quality prioritized over speed.

## Long-term system
Shared operator shell (existing portal tabs/header/store scope) plus a
server truth layer: `restaurantPortalSchedulePay` owns the employee
schedule contract (own published shifts only, store/role/expected hours,
changed-after-publish and premium evidence from schedule-change rows,
acknowledgement state machine keyed to a shift fingerprint so a later
edit re-opens acknowledgement) and `restaurantPayrollService.getMyPay`
owns pay transparency (one calculation path; estimate label, rate,
scheduled hours, named unknowns) on the same computeLabor inputs the
manager preview and pay run use. No page patch: panels render server
state only.

## Deletes
- Separate My tips tab (spec decision 2): tips fold into My pay with the
  shared period; `?tab=mytips` deep links land on My pay.
- False-zero pay rendering: wage-dependent amounts with no wage on
  record render "not known yet", never 0.
- Client-side guessing of schedule state: draft/cancelled/other-employee
  shifts never reach the client.

## Regression gate
`server/__tests__/portalSchedulePay.test.js` (fingerprint/ack state
machine, expected hours incl. overnight, pay unknowns, own-scope and
published-only SQL, tab set and mytips alias, no defaultValue in new
panel), data-classification registry regen for the ack table,
verify:i18n five locales, client build:ci before full server suite.

## Decisions (flippable, in persona-roadmap-decisions.md)
D-2334 schedule contract + fingerprint ack; D-2335 tips fold into pay;
D-2336 pay unknowns fail closed in UI.

## Parked
Immutable published shift versions with rate/rule snapshots, swap/
pickup validation against version, estimate-vs-final line diff, tip
pool formula display, manager ack queue. Next checkpoint.
