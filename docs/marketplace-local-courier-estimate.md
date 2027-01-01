# Marketplace local courier estimate (default off)

Ordinary USD retail checkout can display a **non-bookable** courier price estimate for eligible single-seller, physical business carts before the goods purchase. The buyer explicitly provides a package category, positive declared package weight and speed, and submits the estimate button after entering a US shipping address. Cart owner, source, seller address and currency come from the database; client-provided origin, route, coordinates or price are never accepted. Shared job carts, digital, affiliate, Hub and multiple-seller carts are excluded. The exact origin and destination geocode must match the street, city, state and first five ZIP digits before canonical Delivery route and pricing calculation. A changed address/package clears the displayed estimate; the result is not a payment or fulfillment promise.

The response contains no bookable quote ID, private seller contact/coordinates, payment reference or job ID. No DB write, stock reservation, transfer, dispatch or modification to the checkout payable summary occurs. The checked-in route is `POST /api/carts/:cartId/courier-estimate`.

The real seller-owned, paid-order source workflow in Delivery PR #1687 is separate. It validates the paid marketplace suborder and exact source identity, creates a canonical courier quote, binds one courier job to that source leg inside the create transaction, and independently accepts payment/proof. Reuse that existing workflow; never interpret the retail flat shipping line or buyer's goods payment as courier funding. No automatic post-purchase dispatch occurs.

Deployment prerequisites (all default off):
- Backend: `MARKETPLACE_COURIER_ESTIMATE_ENABLED=true` and `DELIVERY_SOURCE_BINDINGS_ENABLED=true`, only after the delivery-source migration and code have shipped.
- Frontend: `VITE_MARKETPLACE_COURIER_ESTIMATE_ENABLED=true` and `VITE_DELIVERY_SOURCE_BINDINGS_ENABLED=true`. Backend remains authoritative.
- Configured geocoding/route and reviewed Delivery pricing settings, supported market, and approved seller operational arrangements.

Still unsupported: combined goods-and-courier capture or allocating part of retail proceeds to a courier. Those need an approved seller fulfillment contract (authoritative packed dimensions/weight, actual route and quote acceptance), canonical courier funding and exact fee/refund/dispute/journal evidence. The estimate is based on buyer-declared package terms, not a verified packed shipment. Seller must independently confirm these terms after payment.

Synthetic validation: mounted HTTP entry route tests with server-owned seller location and real pricing logic; geocoding and road-routing responses substituted, no provider traffic. Mounted checkout page confirms the estimate does not alter the payable amount, is explicit, and clears on address edits. No live payments, route requests, shipment or production activation.
