# Android operator core: runner dispatch, employee portal, station flows

Checkpoint 2026-12-22, base `origin/backup` `f80914893`, branch
`feat/android-operator-core-2026-12-22`. Quality and long-term stability
prioritized over speed. No merge, deploy, Play release, signing, or live
money action in this checkpoint.

Long-term system: one OxSteed product core with a native Android client
(spec `~/workspace/oxsteed-android-app-spec.md`, Phase 3 earner/operator
and the station leg of Phase 4). Same API, same job contract, same
signed offline queue discipline as web. No Android-only backend.

## What shipped

- Runner: unified inbox (`GET /runner/inbox`) with workspace picker and
  tenant identity first, pre-claim offers (area, cash, fee, tip, payout,
  expiry; never a customer name or address), claim/decline, assigned
  job cards whose buttons come only from the server-stamped
  `allowed_actions`, proof (customer code online-only, other methods
  queueable), issue reports, presence toggle, and the cash ledger
  balances. Custody actions taken offline ride the signed queue and are
  labeled waiting beside the server status, never confirmed early.
- Dispatch (managers): `GET /restaurants/:id/runner/dispatch` board with
  roster eligibility, active custody, exceptions count, and
  assign/reassign/unassign/cancel exactly where `allowed_actions`
  allows. A 403 from the server hides the board; only roster entries
  the server proved can take work are offered as assignees.
- Employee portal: narrow bootstrap (`GET /food/my/restaurants/:id/portal`)
  with tenant name first, "Employee portal" second, "Employed by
  [tenant]", small Powered by OxSteed footer. Time clock with store
  picker, PIN asked only when the store requires it (above the button,
  with the reason), break start/end, offline punches on the signed
  queue with a local projection, schedule with acknowledgement, pay
  estimate that names its unknowns, tips, finalized pay stubs, recent
  time with system-closed punches named.
- Stations: server-proven stations only, workspace with inventory
  (available = balance - reserved), earnings, open sessions and recent
  transactions, cash-in/cash-out availability toggles, agent session
  creation for completable kinds only showing agent code, customer
  link, direction, cash, Credit and fee before anyone confirms, and the
  customer confirm flow from the QR deep link
  (`/oxsteed-credit/station-confirm?t=&s=`): consent preview facts
  first, PIN and agent code only after. Station money is never queued
  offline and an unknown outcome is never shown as success.
- Five locales (en/es/fr/ht/ar, RTL) for every new string, light/dark
  through the existing theme, 48dp targets.

## Decisions (numbered, flippable)

- D-2880 Operator surfaces are server-proven only: the Work tab and its
  runner/dispatch/portal/station sections render only after
  `/runner/workspaces` or `/credit-cashback/stations/mine` prove the
  account operates them. Offline or unproven, nothing shows (the
  invite-only unseen rule applied to operator surfaces).
- D-2881 The runner persona lands on Work, not Discover, and no longer
  sees helper job chips. Customer-persona operators (employee, station
  agent) reach the same Work tab through the D-2880 probe.
- D-2882 Runner and dispatch buttons come only from server-stamped
  `allowed_actions`. Manager, money, settlement and location actions
  are not rendered on the runner card; dispatch owns assignment.
- D-2883 One signed offline queue for Android operator surfaces,
  byte-identical canonical signing to web/server (sorted-key JSON,
  payload hash, hash chain, ECDSA P-256 raw r||s). The device private
  key is generated in the Android Keystore and never leaves it (web
  stores a JWK; Android does not need to). Queue state is encrypted at
  rest, scoped kind + scope + user, and survives sign-out because it
  holds punch/custody evidence another account cannot see or replay.
- D-2884 Queueable offline: runner status to Ready/Picked up/En route/
  Assigned, proof except customer code, issue reports, portal
  clock-in/out and breaks. Never queued: staff PIN, customer proof
  code, agent code, assignment, cancel, settlement, and all station
  money. Secret-shaped payload fields are stripped before signing.
- D-2885 Portal pay is the server estimate with its unknowns named,
  never a client-computed figure; finalized stubs are listed apart
  from the estimate. Clock-out break attestation is not yet a native
  form: a server refusal shows the server message and changes nothing
  (named gap, next checkpoint).
- D-2886 Station amounts travel in minor units converted exponent-exact
  from what the agent typed; only kinds the station currently offers
  can start a session; consent preview precedes any PIN field.
- D-2887 FCM stays gated on the real `app/google-services.json`
  (absent, Emile domain, never faked); push reads unavailable without
  it. No signing, Play, deploy or live money in this checkpoint.

## Deletions

- README "Next" line naming runner dispatch and employee portal as
  unbuilt (now built; card payment, loyalty, assetlinks and device
  push verification remain).
- Runner persona landing on Discover with helper job chips (D-2881).
- No server code deleted: every surface reuses existing endpoints.

## Gates

- Android CI on exact head: locale completeness across five locales
  (including unescaped-apostrophe check), no-placeholder gate,
  `lintDebug testDebugUnitTest assembleDebug bundleDebug`.
- New unit tests pin the signed-queue bytes (canonical JSON, payload
  hash, chain, raw-signature verification against the public key),
  secret stripping, sync fold-back and re-anchor rules, offline
  custody allowlist, offer projection privacy, portal bootstrap shape,
  station consent shape, exponent-exact amounts, station deep-link
  routing, dispatch 403 hiding, access probe failing closed, and
  minor-unit session requests.
- Local Gradle could not run in this workspace (daemon died under
  memory pressure before the baseline build); CI on the exact head is
  the build gate for this checkpoint and its result is reported in the
  PR, not assumed.

## Named gaps

- No camera/QR scanning yet: the station customer link and agent code
  are shown as text and the deep link opens the confirm flow; CameraX
  scanning is a later checkpoint.
- No location capture: a geofence store clock-in without coordinates
  routes to manager review on sync (D-2345) and the UI says so.
- Break attestation form, runner settlement creation, cash payment
  notes, station float/inventory purchase and claim codes stay on web
  for now; nothing half-built renders in the app.
- Physical-device verification (push, passkey, offline replay against
  production) remains Emile-domain hardware plus a later checkpoint.
