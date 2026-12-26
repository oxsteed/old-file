# Dashboard section honesty (D-2970..D-2972)

Quality and long-term stability prioritized over speed. Default ON.
No deploy, legal, Coolify value, live money, or purchase in this batch.
Verification is code, gate tests, client build, and exact-head CI, not live.

## Long-term system, deletions, gate

- System: the shared async honest state from D-2480, completed for
  secondary dashboard sections. One shared notice component
  (`client/src/components/SectionLoadError.jsx`: alert region, 44px
  retry, translated copy in en/es/fr/ht/ar) and one per-section error
  map shape (`sectionErrors`, marked and cleared by name) in
  `Dashboard.jsx`, `HelperDashboard.jsx`, and `useLifeDashboard`.
  A failed section keeps its stale rows, suppresses its empty state,
  and offers a retry that reruns the exact fetch. Empty is only
  honest after a successful load with no rows.
- Deletions: every silent secondary catch in both dashboards
  (`/* silent */` and empty `.catch(() => {})` on section fetches);
  the duplicate silent life-snapshot fetch on Dashboard mount (one
  load path now settles main sections and snapshot together, so a
  snapshot failure raises the same banner with the same retry);
  `fetchExpenses` emptying the ledger and leaking server English on
  failure; `fetchFinancialPulse` discarding the last known pulse on
  a failed refresh; false-empty skills, tools, products, invoices,
  personal-care, car-care, garage, planned-needs, homes, and lookup
  suggestion states. Background socket count refresh in
  HelperDashboard keeps last known counts on failure and retries on
  the next event; it never writes a false zero.
- Gate: `client/scripts/asyncHonestState.test.mjs`
  (`test:async-honest-state`, already wired into `build:ci`) now pins
  the deleted silent-catch class in both dashboards, every named
  section, every empty-state suppression guard, the one-load-path
  snapshot wiring, hook stale-row and no-server-English rules, and
  the shared notice contract. Locale parity through `verify:i18n`
  and regenerated shards. Growth instrumentation check for the new
  retry controls (they carry `data-track-private`, like message row
  actions). Full client `build:ci` before the server suite, then CI
  green on the exact head.

## Decisions (flippable)

- D-2970: one shared `SectionLoadError` notice for every section
  failure; no per-page error banner shapes.
- D-2971: secondary dashboard sections fail named with retry and
  stale rows kept; empty states render only after success.
- D-2972: `useLifeDashboard` records failures by section name;
  Dashboard loads main sections and the life snapshot through one
  retry path; the hook never empties rows or surfaces server text.

## Already landed, verified firsthand in this pass

- Messages clipped row actions: fixed as D-2482 (in-flow labeled
  panel rendered only while open, 44px targets, wraps instead of
  clipping) with gate coverage in `asyncHonestState.test.mjs` and
  the messages shell fixture. No change needed in this batch.
- Dashboard main sections: `settleSections` honest state (D-2480).
  This batch closes the secondary-section remainder.
