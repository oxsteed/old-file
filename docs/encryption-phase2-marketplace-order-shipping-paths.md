# Marketplace order shipping JSONB — bounded staged checkpoint

Reviewed base 0b4e6074b2803c420fbeeb1d296854ca0a64700a.

**Stage is deliberately partial and source-off.** This is not a whole-field
cutover, backfill claim, production proof, or reduction to the named
public.marketplace_orders.shipping_address plaintext debt. Geo and historical
arbitrary JSONB paths are blocked for separate review. Existing JSONB shape,
pricing, idempotency, authorization, fulfillment, money and retention contracts
are untouched. No production activation, payment, order, shipping, provider
action, key/config change or remote push.

## Writer and read-path census

Canonical DDL is migration 129: BIGSERIAL ID, required customer UUID FK
ON DELETE CASCADE, nullable shipping JSONB; later fulfillment migration adds
shipping/pickup choice and pickup code/window. No shipping-address index,
direct source UPDATE, geospatial geometry or shipping-address substring
search was identified in reviewed product SQL. Both actual writers use the
single post-INSERT transaction helper.

- cartCheckoutController.createPaymentIntentLocked (around 489–952):
  authenticated buyer-owned cart, validated address, pickup eligibility,
  stock, shipping, tax, promo, Bonus and Credit calculations. D-3170 pending
  reuse compares existing JSON.stringify(pending.shipping_address || {})
  against request-derived clean address, alongside exact total/line/tender/
  tax/pickup-window comparison. Stale intents retire before replacement.
  SHA-256 snapshot includes clear normalized address in its input, not the
  ciphertext; Stripe receives existing digest/idempotency key, not the
  actual address in the shown card provider metadata. Provider intent
  precedes local parent insert; existing verified cancellation compensation
  stays unchanged. For new checkout only, gated key readiness is checked
  before stale pending retirement; reuse is unchanged. Parent INSERT
  unchanged, stage helper before child, stock/tender and transaction writes.
- marketplaceManualOrder.createManualOrderInTransaction (mainAppController
  payment request onCreate around 2576): same transaction for request,
  parent, suborders, stock, proof fingerprint and manual record. Existing
  request/proof replay equality preserved; payment remains explicitly not
  guaranteed. Parent INSERT unchanged, helper before children. MainApp may
  have retired an existing card checkout before this transaction, so
  rehearse manual failure and provider compensation before any future activation.
- checkoutFulfillment.parseFulfillment: canonical output street, unit, city,
  state, zip, country; unit is nullable, input addressLine2 becomes unit.
  Existing US-only shipping, state/ZIP format and text bounds unchanged.
  Pickup becomes null; writer persists {}. Historical SQL NULL, JSON null,
  absent fields and noncanonical keys are not silently treated as {}. Card
  and manual quotes rely on pre-persistence destination for shipping/tax.
- Buyer consumers: ordersController.getOrders/getOrder use buyer-scoped SELECT *
  and return raw order shape; cartCheckoutController.getMarketplaceOrder
  uses explicit fields, owner predicate and conditional pickup code.
  Missing and other-buyer orders remain indistinguishable. confirmPayment
  verifies buyer/cart and stored intent/ledger, then passes persisted
  city/state/country to franchise territory royalty accrual. Destination
  changes can change money allocation. Buyer cancel, confirm-delivery,
  return creation/shipment and refund flows read whole rows under owner/
  locked state, but write only status/payment/tracking/refund fields; no
  address write. apiProductsController buyer-scoped paid-order entitlement
  lookup uses SELECT * only to authorize a product purchase.
- Admin adminOrdersController.getOrders/getOrder SELECT mo.* with joined
  customer; route requires admin and manage_operations grant, list output
  does not return address; detail emits shippingAddress with historical
  object/string handling. Refund separately grant/impersonation protected.
  Mark-shipped/cancel/refund never rewrite address; tracking is stored and
  displayed; no direct carrier API was identified in these flows.
- Supplier affiliatePayoutsController.listSupplierOrders/getSupplierOrderDetail
  requires auth/helper capability, loads program by exact owner; the
  affiliateSupplierOrders service checks status plus attributable order
  item/program predicates. Detail exposes address for shipping only, never
  pickup, strips internal buyer ID. Inbox/mutation paths (accept/reject,
  fulfill, delay, escalation) depend on scoped detail/attribution; a parent
  can have multiple sellers. Do not introduce a global decrypt-by-order-ID
  endpoint or reveal ciphertext, another seller's lines, buyer ID, pickup
  address or ungranted order rows.
- Geographic/reporting blockers: oneTruthController.getStats (1694–1734)
  uses shipping_address->>'country', country uppercase/empty fallback,
  state/city/zip ordinary COALESCE fallback to profile. Those exact
  differences scope counts and paid volume, with analyst ID/geographic
  boundary grant filters. Nulling geo or filtering after aggregation/
  pagination is incorrect and potentially leaks widened grants.
  growth/rollups/domain.js (425–457) derives postal reference from ship
  country/zip/city/state then profile fallback for demand signals. Neither
  consumes street/unit. No reviewed plaintext street/unit search; no blind
  index proposed. Country/state/city/zip require dedicated data minimization
  and geo-scope parity, not a new permissive plaintext copy.
- Remaining order-reference census: PayoutController, adminOperationsController,
  adminProductsController, superAdminController, shoppingCartsController,
  mobileController, supportConversationsController, webhookController,
  growth/segments/facts, affiliateCommissionBatch, marketplacePendingOrderExpiry,
  marketplaceRefundReconciliation, affiliateAntiFraudService,
  affiliateProgramOffboarding, affiliateSupplierReturns, creditLegsService,
  customer360Sources, customerSpendingSummaryService, dualApprovalService,
  marketplaceRefundService, marketplaceStock, marketplaceSuborders,
  orderNotificationService, pricingSignals, promoRedemptionService,
  retailCashbackService use order identifiers, ownership, line/status counts,
  totals/tender, ledger, allocation, reconciliation, support, payment or
  notification data. No independent shipping write or shipping export/
  carrier route identified in these references; some use SELECT * internally,
  so audit exact projection on later strict migration. Customer360 order
  source uses commerce metadata with manage_operations, not address.
  Notification email queries select amount/item metadata. Separate restaurant
  delivery marketplace and physical credit-card shipping schemas are not
  this field and have distinct eligibility/retention risks.

## Duplicate and key-path blockers

OrderDetailsPage, AffiliateDashboardPage and admin OrderDetailModal render
buyer/supplier/admin address. Checkout frontend retains address in current
input snapshot and forwards approved shipping payload. DirectPaymentRecordModal
passes address at top-level checkout body; canonical manual request metadata
contains order/line/quote/guarantee info, not server-added address.
However mainAppController accepts arbitrary clientMetadata and spreads it
into stored request metadata; unknown historical metadata could duplicate
PII. Shipping service also logs shippingAddress on its error path. These
independent JSONB/log debt surfaces require separate review; no claim of
whole-platform duplicate elimination. tax_snapshot is existing settlement/
refund evidence, not changed. Profile address fallback and unrelated credit
card/restaurant address fields are separate sources, not substitutes for
the historical order destination.

Only current supported private paths street and unit are staged. Registry
JSONB key status remains unclassified-pending-jsonb-phase; generic heuristic
matching street does not safely classify unit, arbitrary legacy keys, name,
addressLine2, zip or nested payload. No classifier weakening or new plaintext
authorization. Unknown keys, non-string/non-null nested values and unsupported
root types (other than explicitly distinct SQL/JSON null) block known-path
proof, never dropped/guessed. Geo fields remain exact until a mapped
reader/projection migration.

## Staging design and limitations

Migration 20261227053400_marketplace_order_shipping_paths.sql creates a
private FK sidecar with two separate v2 ciphertexts, using explicit wrapped
address DEK and typed exact [key,path], parent bigint decimal ID, owner UUID
AAD. Typed payload distinguishes root object/SQL NULL/JSON null, absent key,
explicit JSON null and exact string. Unknown and oversized historical source
are unchanged; exact JSONB canonical text CAS protects source, and both old
ciphertexts must match on retired repair. Sidecar invalidates on exact parent
JSONB text or owner/ID mutation, cascades on delete, has no PUBLIC grant.
Status/amount-only updates do not invalidate. No original update or generic
single-binding rotator added.

Both literal source-only gates remain false. Owner maintenance uses bounded
keyset proof in repeatable-read read-only transaction, validates table types,
FK and enabled trigger, returns aggregate counters only, and uses locked
source CAS for missing/retired repair. Report names knownPathProofReady
(not source-read readiness), and activationReady:false unconditionally.
Stage leaves original street/unit plaintext; no output endpoint uses sidecar,
no new search, no private ciphertext columns added to parent SELECT *.
Before activation, separately review historical shapes and duplicate
metadata/log concerns, map privacy/export/erasure including legacy variants,
prove provider failure/reuse paths, and design strict authorized read
hydration matching existing shapes/null behavior. Preserve reporting boundary,
tax, franchise royalty, refund, fulfillment and idempotency semantics.
Only then evaluate in-place typed key-path migration and source removal.
Whole-column named debt stays.

Synthetic evidence: canonical migration 129 plus relevant exact later DDL,
actual manual writer, actual source card INSERT executed in fixture (no
provider), scoped hook paths, buyer-scope real list, rollback of parent/
child/stock/manual state on shadow failure, source parity, bigint and
cross-path/cross-account binding, missing/null/unknown/oversize proof,
authenticated retired rotation, trigger invalidation/cascade and disabled
trigger fail-closed. Existing source-off controller payment lifecycle,
currency, checkout/quote and order detail tests independently run. Registry
20,954 columns, 1,714 tables, 117 encrypted, 5,613 plaintext debt at this base.
No production data accessed.
