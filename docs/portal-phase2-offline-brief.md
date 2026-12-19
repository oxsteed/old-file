# Portal Phase 2 offline clock checkpoint brief (2026-12-19)

Emile approved the missed approved queue 2026-12-19 (skip flagged, one
builder, ordinary repo work, no deploy). Portal Phase 1 (identity/ledger)
is flagged and stays queued; this is the smallest safe Phase 2 checkpoint
that does not depend on it. Long-term stability and quality prioritized
over speed.

## Long-term system
Shared operator shell (existing portal time-clock card and StaffScheduler
manager surface) plus a server truth layer: the runner-proven signed
offline queue system (D-2337..D-2340) generalized, not forked. Client
queue core moves to `client/src/lib/signedOfflineQueue.js` (runner and
portal both compose it); server canonical-JSON/hash/key/timing primitives
are imported from `runnerOffline`, never copied. Portal punches are
signed, hash-chained, monotonically sequenced events in an append-only
inbox (`business_staff_offline_punch_events`); sync re-checks membership,
store scope, PIN/geofence/minor policy, and punch state on the server
before applying at the claimed time with offline provenance in
`punch_meta`. Anything the server cannot prove becomes a conflict for a
named manager, never a silent apply or drop. Unresolved conflicts in a
pay period block pay-run finalization, same fail-closed shape as pending
corrections.

## Deletes
- Lost-punch failure path: a clock/break tap during a network drop no
  longer ends in an error toast with no record; it queues signed on the
  device, labeled queued-not-confirmed, and syncs on reconnect.
- Duplicated client queue implementation: runner queue internals are
  deleted in favor of the shared signed-queue core (runner API and
  storage keys unchanged, signatures byte-compatible).
- Client guessing of offline state: queued, syncing, confirmed, and
  needs-manager-review are distinct server/device states in the UI.

## Regression gate
`server/__tests__/portalOfflinePunch.test.js` (shape/signing/timing,
fail-closed classification, finalize blocker, route/permission scan, no
PIN in queue payload), client queue tests
(`client/src/lib/portalOfflineQueue.test.mjs` plus existing runner queue
tests), data-classification registry regen, verify:i18n five locales,
growth instrumentation, client build:ci before full server suite.

## Decisions (flippable, in persona-roadmap-decisions.md)
D-2345 offline punch actions and fail-closed review routing;
D-2346 72h late-sync / 5m skew, claimed time with provenance;
D-2347 unresolved conflict blocks pay-run finalize, ack never rewrites
the punch; D-2348 queued state honesty and sync triggers.

## Parked
Kiosk offline mode and device health, IndexedDB non-extractable keys,
manager apply-from-conflict (correction flow is the apply path),
Phase 1 ledger dual-write, offline corrections/time-off (online-only).
