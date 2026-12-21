# Equipment audit checkpoint brief (2026-12-21)

Quality prioritized over speed. No deploy. Decisions D-2402..D-2404
(flippable). Audit items 551-600 (6 MED, 12 LOW; relay/Twilio number
pool excluded as Emile domain).

## Long-term system

One public-visibility predicate for tool listings
(`server/utils/toolRentalVisibility.js`): owner grant, active payment
method (orderable-only), and damage hold, shared by browse, public
detail, alternatives, Discover search and nearby, mobile nearby,
sitemap, and public safety documents. Activation mirrors every browse
gate including damage hold. Price filtering is currency-scoped like
capacity is unit-scoped; price sort groups by stamped currency and
never compares rates across currencies. Checkout evidence is
both-sides; invoice rate is the frozen agreement snapshot.

## What it deletes

- Per-surface copies of the visibility gates that let Discover,
  mobile, and sitemap surface grant-revoked, unpayable, and
  damage-held listings browse hides (G11S-A1), and the safety-doc
  comment claiming a damage clause the SQL did not have (G11S-B5).
- The hardcoded dollar price hint in Discover; it wears the stamped
  currency or no symbol (G11S-A1).
- Published/ready activation for a damage-held listing (G11S-A2).
- One-sided checkout evidence (G11S-A3), cross-currency price
  filter/sort/compare and the non-bookable hourly compare row
  (G11S-A4), past-date browse ranges (G11S-A5), forever pickup
  coordinate reveal after cancel/return (G11S-A7), and the invoice
  rate reading the current listing instead of the snapshot (G11S-A9).

## Gate

`equipmentAudit20261221.test.js` (shared predicate legs and surface
adoption, activation damage reason, both-sides checkout, coordinate
reveal window, currency-scoped price, frozen invoice rate), client
build:ci, growth instrumentation regeneration, CI green on exact
head before merge.

## Decisions

- D-2402: one shared visibility predicate; new public tool surfaces
  must use it, pinned by test.
- D-2403: a price range requires its currency (400 without, mirroring
  capacityMin/capacityUnit); client default scope is the viewer
  locale region currency, changeable in the filter panel. Price sort
  groups by currency.
- D-2404: checkout acknowledgment requires the owner pickup report
  as well as the renter report; no waiver path in this checkpoint.

## Remainder (honest scope)

G11S-A6 appointment owner confirmation and timezone display,
G11S-A8 approved-uninvoiced/invoice-sent expiry, G11S-B1 per-currency
earnings aggregates, G11S-B2 maintenance-over-booking guard,
G11S-B3 availability checklist last-booking logic, G11S-B4
extension-cancel/pickup-report notices, slice-C LOWs (Verify admin
search/pagination, dead payout-void fields, supplemental payout_kind
label). Relay call-time disambiguation stays parked on the Twilio
number pool (Emile domain, D-2287).
