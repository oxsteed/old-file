# Food operator section honesty (D-2980..D-2983)

Quality and long-term stability prioritized over speed. Default ON.
No deploy, legal, Coolify value, live money, or purchase in this batch.
Verification is code, gate tests, client build, and exact-head CI, not live.

## Long-term system, deletions, gate

- System: the shared async honest state (D-2480, D-2970) on operator
  surfaces. Secondary reads fail named through the shared
  `SectionLoadError` notice with a retry that reruns the exact fetch;
  stale rows stay on screen and no failed read renders as an empty
  section, a false permission, or a missing tenant name.
- Deletions: silent secondary catches in `RestaurantPOSPage`
  (shifts, bootstrap permissions, floor-plan tables, discounts),
  `RestaurantInventoryPage` and `RestaurantRunnerPage` tenant
  identity reads, runner presence reporting, and
  `RestaurantAuditPanels` staff list. POS specifically no longer
  renders a failed shifts read as no open shift, a failed bootstrap
  as no permission, a failed tables read as no floor plan, or a
  failed discounts read as no discounts.
- Gate: `client/scripts/asyncHonestState.test.mjs` pins the deleted
  silent-catch class on all four surfaces, every named POS section,
  and the identity warning rule (warn only when no tenant name is
  known from any source). Growth instrumentation check, full client
  `build:ci`, exact-head CI green before merge to `backup`.

## Decisions (flippable)

- D-2980: POS money-adjacent secondary reads fail named with one
  shared retry that reloads the page data and discounts together.
- D-2981: tenant identity failure warns only when the name is
  unknown from every source; a known name is never replaced by an
  error, and the workspace label never stands in for the tenant.
- D-2982: audit staff list and runner presence failures surface
  instead of silently emptying assignment choices or presence truth.

- D-2983: consumer secondary reads follow the same rule. Food home
  recent orders failure warns with retry instead of reading as no
  recent orders; restaurant favorites failure warns and disables the
  save toggle for signed-in users until the true state loads, so a
  tap cannot toggle in the wrong direction. The share-sheet cancel
  catch remains, because cancelling a share is not a load failure.
