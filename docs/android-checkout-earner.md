# Android checkout, booking creation, and earner core

Date: 2026-12-22. Base: `origin/backup` `a4191b5b7`. Branch:
`feat/android-checkout-earner-2026-12-22`. Quality and long-term
stability prioritized over speed. No merge, deploy, Play release,
signing, or live payment in this checkpoint.

## Long-term system, deletions, gate

- System: one OxSteed product core. Android consumes the same
  persisted server quote, order, booking, job, bid, earnings, Credit,
  and Messages contracts as web. No Android-only backend, no forked
  pricing, no second wallet or inbox.
- Deletes: the customer-core read-only ceiling (orders/bookings could
  be viewed but never created), the snake-case-only booking parser
  that dropped every camelCase server booking, and the main booking
  route ignoring the idempotency index that migration 806 already
  created. It does not delete PWA, web checkout, or any payment rail.
- Gate: Android CI (locale completeness across en/es/fr/ht/ar,
  placeholder-surface ban, lint, unit tests, debug AAB) plus the
  server Jest suite, both green on the exact PR head before any merge
  to `backup` under the two-stage model. Unit tests pin quote
  parsing/expiry, fingerprint invalidation, completable payment
  modes, attempt classification, booking validation, earnings scope,
  operator transitions, deep links, and request shaping with
  idempotency headers. `bookingCreateIdempotency.test.js` pins
  replay, conflict, malformed-key, and legacy no-key behavior.

## Decisions (numbered, flippable)

- D-2560: The persisted server quote is the only total Android shows
  or charges. Menu prices are display only. Any priced-input edit
  (cart, fulfillment, address, tip, promo, payment mode) invalidates
  the quote immediately and disables placing until a fresh quote for
  the exact current inputs exists. An expired quote cannot place.
  Flip cost: client-side pricing, which reopens quote/order drift.
- D-2561: Only payment modes this build can complete are offered:
  pay at restaurant, OxSteed Credit when the server quote lists it
  as supported, and restaurant credit. Card (`pay_now`/`card`, needs
  the Stripe SDK) and direct payment (needs proof upload) hide under
  orderable-only instead of dead-ending. Flip: add the Stripe SDK
  and proof upload, then unhide behind the same quote contract.
- D-2562: A place/booking attempt is persisted encrypted and
  owner-scoped before sending, with its client idempotency key.
  Unknown outcomes (offline, timeout, 429, 5xx) stay waiting and
  retry with the same key and payload so the server replays.
  Definitive 4xx refusals mark the attempt failed and never
  auto-retry. Discard removes only the phone record and says so.
  Money attempts never auto-replay on reconnect; the person retries.
- D-2563: `POST /bookings` honors `clientRequestId` /
  `Idempotency-Key`, wiring the existing
  `(customer_id, client_request_id)` unique index (migration 806).
  Replay returns 200 `idempotent:true` with no second audit,
  notification, or attribution. The same key with a different
  request is 409 `booking_idempotency_conflict`. Malformed keys and
  header/body mismatches reject before database access. No migration
  was needed; applied migrations stay byte-immutable.
- D-2564: Cart drafts persist encrypted, owner-scoped, per
  restaurant, labeled saved on phone and not sent. Offline, no new
  quote or placement is attempted and no total is invented. Attempts
  and pending messages clear on sign-out.
- D-2565: Helper persona gets a Work tab instead of Discover:
  assigned jobs with the server state machine's next action
  (start/complete), open jobs with bidding in the job currency,
  my bids with withdraw, incoming booking accept/decline, and
  earnings. Mutations apply only on server success.
- D-2566: Restaurant persona gets the tenant live-order queue in
  Work, tenant name first and workspace label second, small Powered
  by OxSteed footer, no consumer chrome in the operator section.
  Status buttons are exactly the server transitions; each carries a
  deterministic idempotency key per order and target status so a
  retry replays instead of double-transitioning. Cancel is offered
  where the server allows it and still requires server permission.
- D-2567: Earnings render in the server's own currency scope from
  `/main-app/earnings`; a null currency hides amounts instead of
  inventing USD. Credit and Messages stay the shared wallet and
  conversation tabs for every persona.
- D-2568: FCM stays gated on the real `app/google-services.json`
  (Emile domain, absent, never faked). Without it the build stays
  green, no Firebase plugin or dependencies compile, and push reads
  unavailable. Deep links gain `food`, `restaurant/{id}`, and `work`
  destinations; unknown destinations still stay put.

## Surfaces

- Customer: Home restaurant card, Discover book buttons for helper
  and business results, restaurant list/search, menu with modifier
  groups (required choices gate Add), cart quantities, pickup or
  delivery where the restaurant offers it, delivery address, tip in
  the restaurant currency, promo code, kitchen notes, server quote
  money breakdown (who pays, who receives, cashback preview only
  when the server stamps it, estimated ready time), place order,
  pending attempts on Food and Orders.
- Booking: service, date, scheduled start/end or request-only,
  optional location and details, no-charge honesty copy, waiting and
  failed attempt states with same-key retry.
- Earner: helper jobs/bids/bookings/earnings and restaurant operator
  orders as above; five locales, light/dark via existing theme,
  48dp targets, skeletons and honest empty/error states.

## Known limits, named plainly

- No card payment, direct-payment proof, loyalty redemption, bonus
  tender toggle, scheduled orders, or allergen exclusions in this
  checkpoint; the quote contract already carries them for a later
  slice. Bonus Credit still earns per server rules and the preview
  shows when stamped.
- Delivery quotes send the typed address without coordinates;
  radius-limited restaurants reject with a server error the UI shows
  verbatim instead of guessing a location.
- Runner dispatch, employee portal, and station flows remain later
  phases per the Android spec. Push verification, assetlinks, and
  Play internal track still wait on signing/Firebase custody.
- No physical-device verification in this checkpoint; CI compile,
  lint, and unit evidence only.
