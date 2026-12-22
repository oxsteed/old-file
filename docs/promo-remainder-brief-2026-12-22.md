# Promo lifecycle remainder (2026-12-22)

Quality and long-term stability prioritized over speed. Base
`origin/backup` 952a0713c, branch `feat/promo-remainder-2026-12-22`.
No merge, deploy, or live money movement in this build.

## Long-term system

The shared promo ledger (`promo_redemptions`, D-2477..D-2479) becomes
the one place every promo money state composes:

- `final_reversed_cents`: value permanently returned (refund or lost
  dispute).
- `held_reversed_cents`: provisional dispute hold.
- `reversed_cents`: effective reversal, the greater of the two. Every
  net reader (admin stats, governed metrics, evidence) subtracts it
  exactly once.
- `promo_redemption_adjustments`: append-only, idempotent audit trail,
  one row per source event, with the value-return basis, actor, and
  source reference. Database trigger refuses update and delete.

## Decisions

- D-2580 (partial-refund pro-rating): every settled refund composes
  by cumulative value returned against the original value, floor
  integer math, full at the original total. Marketplace (internal and
  external, cash plus bonus share against the discounted total), job
  payments, and food (admin, external stamp) all route through
  `applyPromoValueReturn`. The usage slot releases only at full final
  reversal. Agent food refunds, which never reversed the promo, now
  reverse in full.
- D-2581 (manual-proof reserve): a manual payment proof at
  marketplace checkout that names a promo is priced server-side from
  the buyer's own cart, the recorded amount must equal the discounted
  total, and the promo reserves in the same transaction as the payment
  record. It redeems only on confirmation, releases on cancel, and
  expires with the record after seven days through the pending-order
  expiry job. A read-only promo quote prices the record; the reserve
  re-evaluates under the code row lock and must match.
- D-2582 (dispute and chargeback reversal): an opened dispute holds
  its pro-rated share immediately, a lost dispute finalizes it
  composed with the surface refund counters (marketplace transaction,
  food counter, job payment, booking amount), and a won dispute
  reinstates the hold back to the final floor. Ambiguity, currency
  mismatch, and an unprovable basis fail closed into webhook retry.
- D-2583 (operator surface): admin promo lifecycle page
  (`/admin/promo-lifecycle`, `manage_marketing`) shows net funding
  per currency, dispute-held and manual-proof-reserved counts, and
  the adjustment trail. Stats and governed metrics read net.

## Deletions

- The all-or-nothing partial-refund behavior (full discount kept
  until a full refund) in marketplace, job, and food refund paths.
- The manual-proof path ignoring promo codes entirely (undiscounted
  amount, no slot consumed, no funding ledger).
- The duplicate fulfillment parser in the cart checkout controller,
  extracted to `server/services/checkoutFulfillment.js` and shared by
  card checkout, the promo quote, and manual-proof pricing.
- Gross-only promo totals in admin stats and governed metrics.

## Gates

- `server/__tests__/promoRemainder.test.js`: pro-rating math, wiring
  for every refund and dispute path, manual-proof composition, admin
  route registration, five-locale strings, migration shape.
- `server/__tests__/promoRedemptions.db.test.js`: real-schema partial
  pro-rating, dispute hold, lost, won reinstatement, idempotent
  replay, slot release only at full, append-only adjustments.
- Client `build:ci` (i18n, frontend references, growth
  instrumentation), full server suite, and CI green on the exact PR
  head before any merge consideration.

## Open calls

None for this build. Deploy, migration application in production, and
any live dispute or refund remain Emile's domain.
