# Procurement local courier source, gated pilot

Local courier source type `procurement_delivery_order` / `dispatch` refers to the
existing warehouse delivery-order ID, never a user-entered PO or supplier
reference. Its actor must be the exact recipient, allocation buyer and PO
buyer; a business PO also requires the current active business owner. The
warehouse allocation must be ready, explicitly ship-to-buyer, reconciled and
unreleased, for one full direct non-pooled USD PO. The existing canonical
release guard rechecks stock, scope, the accepted buyer quote and actual deposit
and final funding. Goods funding does not pay the courier.

This pilot is default off. Both `DELIVERY_SOURCE_BINDINGS_ENABLED` and
`DELIVERY_PROCUREMENT_SOURCE_ENABLED` must be true; the Warehouse delivery list
link additionally uses `VITE_DELIVERY_PROCUREMENT_SOURCE_ENABLED`. The legacy
address records are free-form, so a narrow supported route must have a strict
US street, city, state and ZIP form, exact PO destination matching and actual
recorded warehouse/recipient contacts. No ambiguous address can be guessed,
and the existing separate local-delivery geocoder, route, handling, quote,
payment and dispatch rules still apply. PIN proof is mandatory; an order unit
is not assumed to be a courier package. User selects actual measured package
size, pieces and weight, schedule, and separately accepts the courier quote.

An atomically bound delivery cannot be assigned to another legacy dispatch or
released through the legacy allocation path. A pre-pickup cancelled courier
can release the legacy exclusion, but any physical pickup or delivered proof
requires explicit operations reconciliation. Confirmed carrier proof remains
separate from PO fulfillment and warehouse stock release. The existing
private, non-notifying `delivery_source_reconciliation_required` event is
recorded once after actual verified PIN delivery by the assigned driver.
No PIN-only source state, inventory release, goods payment, or new payout.
A real operational reconciliation/handoff contract, supported commodity and
warehouse procedures, and launch approval remain necessary before activating
this pilot. Haiti, pooled/partial allocations, international/freight, ambiguous
addresses and unsupported currencies are not enabled.

Verification: exact adapter and SQL migration in a disposable synthetic
PostgreSQL fixture, canonical release guard with accepted funding facts, owner
and cross-owner checks, duplicate lease and legacy dispatch fences, actual PIN
proof and private idempotent reconciliation event; actual controller quote/create
route with mocked provider/database boundaries; mounted synthetic Delivery
booking workspace and disabled-source behavior. Hosted native migration,
full-schema and operational staffing/physical handoff verification remain
separate.

## Explicit warehouse reconciliation (separate default-off pilot)

The old aggregate procurement receipt is not a WMS stock record. For a
direct, single, business-owned USD PO only, an active warehouse operator
with the exact WMS custody and ship permission can attest one actual staged
outbound order, one full immutable WMS receipt line, one allocated task,
and the scanned matching package code **before** warehouse shipment and
courier physical pickup. The association does not issue a WMS command or
move inventory. It cannot be inferred from a coincidentally equal quantity.
The actual WMS shipment step and immutable ship movement must precede courier
pickup; one exact verified recipient PIN from the bound driver is still
required. Customers and other warehouse scopes cannot inspect the mapping.

After physical shipment and delivery, a distinct active Super Admin must
reauthenticate and review the exact mapping. The reviewer cannot be the
buyer, driver, preparer, or WMS ship actor. Scope, full PO funding, accepted
receipt, exact quantity, and unresolved delivery issues/disputes are
rechecked under locks. Independent review atomically records the WMS
ship command and verified courier proof references, and mirrors the actual
release and delivered status in the legacy allocation and delivery rows
exactly once. The operation never creates another shipment, stock change,
payment, refund, PO fulfillment, payout, or accounting entry. Legacy direct
writes remain fenced. Unsupported, unmapped, pooled, personal, split and
past unbound shipments remain held for explicit reconciliation; do not
retroactively infer a mapping or release based on PIN alone.

Configuration is off unless both existing procurement source flags,
`WMS_RUNTIME_ENABLED=true`, `DELIVERY_PROCUREMENT_RECONCILIATION_ENABLED=true`
and the corresponding staff UI build flag
`VITE_DELIVERY_PROCUREMENT_RECONCILIATION_ENABLED=true` are reviewed/enabled.
Physical custody/package identification, operating agreements, warehouse
training, independently assigned reviewers, licensed service scope, and
approved pilot procedures remain operational prerequisites. The software
does not activate these flags, publish tariffs, or invent a cross-system
inventory transfer. Only synthetic fixture verification is included.
