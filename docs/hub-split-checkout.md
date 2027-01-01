# Operational Hub grouped checkout

Hub baskets accept 2–12 distinct published WMS listings, including different
lots/SKUs owned by the same seller and listings from different sellers. Each
listing has its own exact approved pickup Station and quantity. The existing
single-listing checkout remains available. Hub HTG basket items never enter a
legacy USD/Stripe or mirrored inventory cart.

## What is atomic, and what isn't

The server quotes all items from the authoritative active QA/WMS catalog,
validates the actual independent stock identities (custody, SKU, and lot),
merchant, approved Station, offer, HTG amounts and per-order domestic tax.
The reviewed total and deterministic fingerprint bind the exact ordered set
including each individual offer/lot/Station/quantity and tax calculation.
A stale or duplicated item rejects the entire group; the buyer explicitly
accepts split orders and exact amounts.

Group confirmation creates **all separate pending canonical order requests
in one database transaction, or none**. Creation does not reserve stock or
charge/hide authorization. A group has immutable totals, unique ordered
child links, and an exact idempotency key. The existing one-listing canonical
WMS manifest, Credit hold, merchant-paid forward parcel, recipient-only
pickup and return/refund controls remain the authority for each child.
No group-wide stock guarantee, charge, payout, parcel, cancellation or refund
is asserted. Even listings owned by one seller are separate orders, because
the canonical WMS commerce hold binds one exact SKU/lot. The UI states that
separation before consent and shows each child's actual requested/allocated/
held/dispatched/collected/returned/refunded or cancelled status. The receipt also reads each child's exact latest canonical Credit hold and posted purchase/refund evidence separately: expired or released authorizations are not presented as live holds, partial refunds are not shown as full refunds, and inconsistent financial proof is explicitly marked for review rather than guessed.

An operator can only allocate or dispatch its custody's own children and a
merchant can only view its own orders, with no group IDs or cross-seller
details. The group aggregate and all child terms/history are visible only to
the original buyer. The separate saved-group history uses stable buyer-scoped
keyset pagination and does not rely on the most recent 100 individual orders;
refreshing the order desk clears stale group details until they are checked again.
A requested child may fail to allocate or expire while
another progresses; independent explicit Credit authorization and collection
mean a partial outcome cannot be mislabeled as an all-paid group.

If the connection fails after submission, the browser retains only an
actor-scoped exact confirmed request in its current tab/session. Retrying
does not create a new group; the same buyer/id/terms replay the same child
IDs and current status. A lost acknowledgement must be checked or retried,
not replaced by an unverified second checkout. No payment credentials,
identity documents or private content are stored in that recovery record.

## Verification boundary

The native isolated PostgreSQL fixture exercises three exact published
listings across two synthetic merchants and separate Stations, different
seller TCA status, all-or-nothing request, parallel retry, unauthorized
group/custody access, independently reserved stock and Credit,
merchant-funded parcel escrow, recipient pickup, independent return review
and refund, and unavailable stock remaining out of sellable inventory until
separate QA. Existing already-approved upstream QA identities and the
physical transit arrivals are synthetic fixture premises; no physical
inventory, carrier or live money is moved.

The mounted browser check exercises the actual Marketplace entry, the
dedicated Hub basket, exact quote/consent, simulated lost acknowledgement
and reload recovery, actor isolation and individual group status.
