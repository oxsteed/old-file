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
No automated source state, inventory release, goods payment, or new payout.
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
