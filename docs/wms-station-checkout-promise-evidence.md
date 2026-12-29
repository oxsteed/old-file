# W09 — named Haitian Station checkout promise (staged, not activated)

Original 93-item Station/Hub Review, W09: Choose Station pickup or Haitian
local delivery (shopper and supplier; Before service; Fix). Acceptance:
a merchant with no storefront sells to a named pickup point; mixed sellers
receive separate promises or supported consolidation, with every fee
disclosed before payment. This slice proves only a future, single-line,
single-seller named-Station promise under synthetic authority.

## Actual routes and missing canonical authority

* `server/services/checkoutFulfillment.js`: accepts `shipping` or `pickup`;
  shipping requires actual address and currently rejects non-US destinations.
  Pickup accepts no customer address but does not retain a selected
  `stationId`. `checkoutPickupLocations.js` groups by seller and requires each
  seller business name, street and city; it does not map seller to a named
  Station. `cartCheckoutController.js` blocks unknown merchant pickup, derives
  pickup tax address from seller locations, and persists fulfillment method,
  shipping address, pickup window and pickup code. Current cart and checkout
  provider path is explicitly USD-only (`marketplaceCheckoutCurrency.js`);
  Haitian HTG cannot be silently passed as USD cents or made orderable by this
  work. Existing tax, currency, country, launch and tender policies stay intact.
* D02 same-site parcel rehearsal (`ca8f2ea6`) proves only a synthetic deposit,
  shelf, ready and recipient/return **review**, not actual order fulfillment or
  release. It uses an explicit synthetic single-site/zero-money sentinel and
  requires actual buyer/recipient identity and physical package custody in a
  future bridge. A printed tracking reference identifies a parcel, never
  authorizes delivery. Do not reuse D02 parcel IDs or a legacy seller pickup
  code as order-specific Station custody/evidence.
* Frozen WMS checkout/hold binding `e6f0471a` has the canonical QA reserve and
  exact order-line lineage, but only in a disposable future-authority fixture;
  a real retail checkout does not yet author the required immutable
  order/variant/SKU/tenant/custody/offer/hold/quantity/native tender snapshot.
  A local paid transaction alone is not verified rail evidence.

## Narrow synthetic contract

`server/staging/wms/checkout-station-promise-rehearsal.sql` extends the exact
frozen checkout-hold source branch and uses its real-shaped synthetic records
and existing native custody ledger, not a second marketplace, inventory system
or checkout writer. A fixture projection of existing `credit_stations` and
a current owner-maintained exact seller/custody/tenant/client/facility
eligibility relationship precede one immutable quote and an independently
seeded no-phone assisted buyer identity/consent fixture. Both explicitly
identified **synthetic_rehearsal_only**; no caller-supplied paid/proof flags,
personal phone, home address, PIN, provider secret, or guessed seller address.
The fixture has an actual synthetic buyer account; it does not create/authorize
a real guest account or establish consent. Its approved quote snapshot is
exactly one active Haitian Station ID, public name and country, version,
native HTG item/total minor amount, explicitly zero tax, shipping and Station
fee, and card-only synthetic marker. This is not a pricing recommendation,
tax judgment, free service promise, sales approval or live supported rail.
Local delivery, mixed sellers, mixed tender, fees other than this explicit
zero-extra fixture, consolidation, international shipping and non-HTG
combinations are rejected, never silently converted or grouped.

A distinct actual execute-only non-owner disposable socket LOGIN
`proof_checkout_writer` must use a fixed search path PUBLIC-revoked function.
The same trusted service credential model as the existing checkout contract
is retained; it is not arbitrary end-user SQL or production tenant RLS.
Caller cannot create any authority, insert direct selection or review, modify
inventory, read private evidence/payment, or impersonate schema owner. The
function checks exact canonical buyer, merchant and owner, order/suborder/item,
entitled active custody/warehouse/tenant/client, hold/request/fingerprint,
offer/variant/SKU, reserved QA quantity/lot/serial and active source grant.
Exact current Station eligibility, native denomination, public name,
payment policy, quote expiry and separate unrevoked identity/consent are
checked before any synthetic review. One immutable selection requires
pending exact order and no transaction/attestation/binding; exact replay
returns history only while still valid. It cannot be added after tender.

The second step requires the same immutable selection, exact current paid
order and separately authored synthetic tender completion strictly **after**
selection; it calls the existing canonical checkout-to-hold binding function
to revalidate exact item, real-shaped payment record/synthetic attestation,
no refund/dispute/manual/credit/legacy stock, allocated QA manifest. Its bound
record and Station review commit atomically or roll back together. Coarse
fixture source SHARE locks before parent/custody row locks prevent concurrent
read/insert races (native refund insert timeout and competing requests proven);
repeatable-read/serializable rejected to avoid stale snapshots. These locks
are rehearsal only, not a production lock/throughput design. No stock movement,
actual delivery, collection, payment, refund, merchant earning or provider
action occurs. Return fields explicitly keep verified funding, payment,
dispatch, pickup and settlement authorization false. Existing generic
`wms_rehearse_checkout_bind` remains an isolated non-Station fixture entry
point; any future live Station mode must mandate this selection/binding in
the single canonical checkout transaction and fence old generic paths. This
branch is not a bypass or activation of WMS or Station operations.

## Acceptance evidence and remaining gates

Existing protected native WMS assembly harness exercises the additional
source-only SQL and actual legacy checkout helpers. 27/27 native tests plus
2/2 source isolation tests pass; existing contact-read inventory 2/2 and live
classification registry 8/8 also pass unchanged. Native checks include actual named-mode/Haiti shipping/
HTG rejection; missing/revoked/stale no-phone identity, wrong seller/buyer/
Station/quote/item/hold, changed public Station name, inactive/foreign site,
changed currency/tender, extra child, failed write rollback, exact pre-tender
selection concurrency, denied post-tender selection, current refund and
cancellation, tender before selection, competing review, canonical reservation
unchanged, immutable authority references and restricted raw SQL writes.

W09 is only partially staged. Remaining before activation:

1. Approved named-Station fulfillment mode/seller-level policy by country
   and exact versioned public pickup location (including stable address/landmark,
   accessibility, hours/timezone, site availability and real handling
   capacity); merchant without storefront must actually be linked to eligible
   Station, not merely a synthetic eligibility row.
2. Approved HTG/USD, tax and tender rules, all seller/Station/transport fees
   and local-delivery price/coverage, fee allocation/refund and mixed-seller
   separate promises or proven consolidation. Keep existing USD and US guards.
3. Real trusted assisted identity/consent without a personal smartphone or
   formal street address, actual canonical checkout/hold writer with verified
   rail capture (not local paid state), precise atomic pre-tender quote
   acceptance and current funding; prevent all legacy and alternate route
   bypasses, then test real restricted runtime login/schema and lock ordering.
4. Canonical order-specific package custody, authorized WMS dispatch and
   Station capacity/receipt/hold (D02 cannot be substituted), verified assisted
   recipient retrieval (no reference-only release), returns/claims/expiry,
   receipt delivery, merchant earnings and exact reconciliation. No real
   shopper/merchant/Station end-to-end acceptance has yet occurred.
