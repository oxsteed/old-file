# Retail settlement evidence (review only)

The general retail seller rail remains unavailable. Existing named payout purposes
and the provisional retail pricing seed do not authorize retailer settlement, an
entitlement, a fee revision on a particular order, or a reserve/returns window.
No destination or spendable balance is created, and the API always returns
`payoutEnabled: false` and `payableMinor: null`.

The read-only merchant statement is scoped to the current business owner with
`payouts.view`. Super-admin financial readers can inspect the review queue from
the existing Credit Cashback/Stations administration workspace. Review writes
require the separate, default-off
`MARKETPLACE_RETAIL_SETTLEMENT_REVIEW_ENABLED=true` switch, exact confirmation,
the financial management grant, non-impersonated identity, fresh sensitive
reauthentication, and a different audited checker. This switch never enables
money movement. A completed review is evidence confirmed, not paid.

The narrow initial evidence gate supports ordinary USD retail only: exact single
succeeded card payment, reconciled parent/seller/line totals, exact full parcel
receipt, and no recorded taxes, shipping, discount, platform fee, Credit, Bonus,
manual payment, refund, return or adverse chargeback. Everything else is
review-blocked. A zero recorded fee is not proof of an approved zero fee. An
evidence revision hash becomes stale on changed proof; no confirmed record is
silently overwritten. Both the exact maker and distinct checker are recorded in
the existing admin audit trail atomically; ledger identity and amounts are
immutable. A later refund/return/dispute cannot turn the review into a settlement
instruction.

Outstanding product/launch prerequisites: approved general-retail seller
agreement, per-order immutable fee/funding allocation and royalty treatment,
reserve/returns/refund policy, supported region/currency, independently reviewed
eligibility and actual approved lender/payment/payout rail. No policy rates or
money movement have been invented.

Local tests: actual Express router with synthetic boundary identities; mounted
admin and seller component with synthetic API; disposable in-memory PostgreSQL
(PGlite) service and exact ledger migration with synthetic order/shipment rows.
No external provider or production account was used. Native hosted full-schema
and protected CI remain separate verification steps.
