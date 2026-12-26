# Merchant accepting-orders truth + reservation verify/cancel (2026-12-23)

Quality / long-term prioritized. Default ON, no new flag, no new locale
keys (existing `ordersPaused` / `onlineUnavailable` / `notAcceptingOrders`
keys reused in all five locales).

## Long-term system this builds into

One channel-acceptance state machine
(`server/services/restaurantMerchantHomeService.js`, D-2313):
`assertChannelAccepting` enforces it at quote/create/POS/marketplace,
merchant home renders it, and now consumer reads derive from it through
`publicChannelState` instead of re-interpreting raw flags per surface.

## Trace (base `origin/backup` 495ecbf78)

Checkout enforcement was already unified: quote and create call
`assertChannelAccepting` (legacy pause, temporary closure, disabled
channel, per-channel pause, closed hours, inactive restaurant/store).
Consumer display was not:

- `attachRestaurantHours` computed `is_open` from hours + legacy
  accepting flag + temporary closure only. A per-channel online pause,
  `accepts_online_orders = false`, or a paused restaurant (profile
  allows `status = 'paused'`) still rendered open, then checkout 409'd.
- `listRestaurants?open_now=true` filtered only the legacy flag and
  temporary closure in SQL; closed-hours and channel-paused restaurants
  occupied open-now slots (the old comment admitted hours were not
  evaluated).
- The public profile payload dropped `hours_message_code/params`, so
  the localized status line the page already implements never fired.
- Food home / food-truck cards greyed out on raw flags only; the
  restaurant page status line showed the hours message even while
  paused, and `canOrder` ignored the legacy pause.
- Helpers directory open-now and the main-app popular shelf derived
  orderable from raw flags (no channel pause / disabled channel /
  closed hours).

Reservations: merchant verify (pending to confirmed) and cancel
(confirmed to cancelled) transitions existed and worked. The dead
controls were around them:

- `updateReservation` never read `tableId`, although the host-stand
  edit form sends it: a table change saved as a silent no-op, and
  capacity/conflict checks ran against the old table.
- Cancelling or completing a seated reservation left its
  `restaurant_table_seatings` row open: the table read occupied by a
  party that no longer existed, bypassing the open-ticket guard the
  table-release path enforces.
- Closed reservations (cancelled/completed/no-show) could still be
  edited through the API.
- A `locationId` that disagreed with the reservation's store was
  silently ignored.

## Decisions

- D-3030: consumer "accepting now" is the immediate online state from
  `publicChannelState`, the same state machine checkout enforces.
  Payloads carry `is_accepting_online_orders_now`,
  `accepting_online_source`, `accepting_online_paused_until`, and
  `hours_open` (pure wall-clock) beside `is_open`. Pause rows ride the
  restaurant row via `onlineChannelPausesSql` lateral JSON (one query,
  no per-card fetch); the merchant's free-text pause reason and staff
  id never leave through the public shape. Open-now scans ahead in
  batches of 100, capped at 500 candidates per request; hitting the
  cap reports `hasMore` with `totalIsLowerBound: true` instead of an
  invented exact total. Timed blocks (closed hours, temporary closure,
  channel pause) still allow menu add-to-cart for scheduled orders;
  indefinite blocks (disabled channel, legacy pause, inactive
  restaurant/store) do not. Quote/create keep enforcing the exact
  fulfillment instant.
- D-3031: reservation edits honor `tableId` (undefined keeps, null
  clears, id moves with capacity and conflict checks against the new
  table, locked before the reservation row), reject a mismatched
  `locationId`, reject edits to closed reservations
  (`reservation_closed`), and reject moving a seated reservation's
  table (`reservation_seated`; release first).
- D-3032: closing a seated reservation (cancel/complete) closes its
  seating in the same transaction, under the same
  `table_has_open_tickets` guard as table release.

## What this deletes

- The per-surface raw-flag interpretations in food discovery cards,
  food trucks, the restaurant page, helpers open-now, and the
  main-app shelf `isOrderable`.
- The open-now SQL-only approximation and its admitting comment.
- The silent no-op table edit and the orphaned-seating path.

## Gate

Targeted suites (coordinator serializes the full suite):

- `restaurantMerchantHome.test.js`: `publicChannelState` pause scope,
  expiry, paused/disabled/inactive truth, no reason leak.
- `foodCustomerOrdering.test.js`: channel-paused card truth, open-now
  scan exclusion, SQL prefilter fragments.
- `helpersDirectoryRestaurants.test.js`: channel-paused and
  online-disabled exclusion.
- `restaurantHosting.test.js`: marked reservation verify then cancel,
  table move honored and conflict-checked, seated cancel closes
  seating, open-ticket guard, closed-edit refusal.
- `restaurantDiscovery.test.mjs`: client preference for the
  server-derived state, timed vs indefinite blockers, paused label.
- Regression: `mainAppHome`, `foodOrderValidation`,
  `businessListRestaurantEnrichment`, `profileVisibility`,
  `profileVisibilityPreview`; growth instrumentation check.

## Remaining / unverified live

- No live verification: production pause state, a real marked test
  reservation verify/cancel on the deployed host stand, and card
  rendering in light/dark/mobile still need a live check after deploy.
  No deploy was performed or claimed.
- Owner-side summaries still carry raw flags by design (merchant's own
  switch state): business-list enrichment, business-hub restaurant
  rows, customer-360. They are not consumer accepting claims; folding
  them into `publicChannelState` is a follow-up if they start rendering
  consumer-facing open state.
- Store-specific pauses do not grey the restaurant-level discovery
  card (another store may accept); the profile evaluates the selected
  or primary store, matching checkout's store resolution.
- Emergency closures / holiday rules (`assertOrderAllowed`) still gate
  create only and are not reflected in consumer accepting state.
- Releasing a table does not change the seated reservation's status;
  the operator still completes or cancels it, which now closes any
  seating left open.
- Guests still cannot verify or cancel a public reservation request
  themselves; verify/cancel is merchant host-stand only.
