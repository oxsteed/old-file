# Delivery and logistics UX redesign

## Audit scope

The owner's `delivery-logistics.md` inventory lists 61 primary surfaces. All 61 source paths resolve. The companion `oxsteed-next-sector-inventory.csv` also covers the two queued sectors (Credit/Money/Payments/Statements: 60; Invest/Lending/Affiliate/Referrals: 25) and marks already-treated overlaps rather than repeating the restaurant and earlier redesigns.

A route is not automatically a new product. Preserve existing role and access adapters, and share a visual system without merging data sources. Delivery and parcel services, the sourcing/procurement marketplace, internal warehouse/dispatch workspaces, and platform admin are related but not interchangeable.

## Existing route and workflow decisions

- `/delivery` uses the existing public landing for visitors and guarded `DeliveryPage` for signed-in users. The public estimator may require a challenge, and protected request/customer/driver views must retain the actual admission, verification and quote flow. Do not invent instant rates or availability.
- `/delivery/jobs/:id` remains the existing protected delivery detail, including actual pickup/drop-off, delivery state, permissions, proof, disputes and handoff paths.
- `/parcels` is a separate authenticated parcel workflow, not a replacement for delivery job detail or an internal dispatch tool.
- Driver shifts, weekly reports, payout history and payout detail remain distinct own-data workflows. The history-to-detail route and authorization do not imply access to other drivers' statements or permission to pay out.
- `/delivery/operations` and tracking operations are operator-guarded. Do not move private operational tracking, recipient data or dispatch controls into public/customer routes.
- Logistics campaign and request creation/edit/detail, buyer orders/checkout, allocation and shipment detail stay on their current routes with their current scopes, payment/quote/readiness state and invitations. Preserve open/blocked/pending states rather than displaying them as completed.
- Logistics finance, payments, sourcing, warehousing, marketplace, shipments and distribution are protected customer-facing routes; their operator/admin workspaces are distinct. The nine internal routes reusing SourcingOpsAdmin, OrganizerApprovalsAdmin, ShipmentOpsAdmin, WarehouseOpsDashboard, AllocationsAdmin, DisputesAdmin, ComplianceReviewAdmin, CustomsAdmin and RestrictionsAdmin use LogisticsOperatorGuard; preserve the distinct operator and platform-admin role adapters. Legacy operator/compliance/admin-control login aliases redirect to the canonical /logistics/login mode rather than separate pages.
- The site navbar and footer are unchanged. Use existing PageShell/application-view controls, preserve RTL/dark theme, safe areas and mobile keyboard handling. OxSteed may brand its own logistics technology/workspaces; an identified external carrier, warehouse, seller or business must not be falsely presented as OxSteed-owned.

## Visual system

Use the approved OxSteed orange action, readable on-action contrast, the already implemented responsive type/card/button primitives and consistent role-specific layouts. Reuse the restaurant project's proven light/dark semantic colors without imposing restaurant labels on logistics. Scope new CSS to delivery/logistics page bodies. Use actual state and identifiers, not decorative metric zeros or mock figures. Supports responsive tables/cards, 44px targets, sticky bottom controls only when useful and keyboard safe; never obscure proof uploads, location fields or validity messages. Format amounts using actual currency and integer minor units, retain quote vs final payment distinctions. No live deliveries, approvals, payout/credit operations, trade transactions or actual account/recipient data in tests.

## Release waves

| Wave | Listed surfaces | Outcome |
| --- | ---: | --- |
| 1 — public delivery, customer/driver and dispatch | 10 | Unified delivery landing, request/tracking/detail, parcels, dispatch/operations, driver shift/report and payout flows. |
| 2a — customer and organizer logistics | 17 | Campaigns, procurement, distribution, request/allocation and buyer orders/checkout; consistent filters, drafts, quote and fulfillment handoffs. |
| 2b — customer fulfillment, finance and outbound | 7 | Protected customer-facing sourcing, warehousing, marketplace/returns, shipment list/detail, finance and payment history. These are not internal operator queues. |
| 3 — operator/compliance/finance | 5 | Guarded internal operations, compliance/control and finance workspaces plus canonical operator login. |
| 4 — logistics administration | 22 | Existing admin shell, actionable queue/detail and exception tools, actual grants, status, evidence and approval state. |
| **Total** | **61** | Exactly one primary row per supplied file; adjust classification if source inspection identifies a different role, without removing the row. |

## Verification

Audit the actual JSX, CSS, routes, field contracts, currencies, role boundaries, and duplicate component families before replacing visuals. Use existing synthetic browser suites (delivery estimator, logistics completion/country requirement/progressive organizer, admin logistics localization, and relevant access/payout tests) plus targeted desktop/mobile/dark/RTL fixture tests for the converted journeys. Test zero vs unavailable values, stale scope and retry, validation/quote errors, draft retention, real path navigation, and accessibility. Correct only verified bugs, keeping consequential financial fixes isolated and tested. Commit each complete wave and integrate with default through required GitHub PR checks. No branch-protection bypass, live order, proof, payment or shipment mutation.

## Additional route-adapter decisions

- AllocationDetailPage is a thin route wrapper around the actual AllocationPreview component. Do not build a second independent allocation-detail implementation; keep the wrapper and audit the shared preview's own constraints and other consumers.
- The subsequent Credit inventory contains BackfillPage → OxsteedCreditBackfill and MoneyOutPage → OxsteedCreditMoneyOut wrapper/inner pairs. Preserve route navigation and redesign each actual workflow once. LicencePage is a tab shell over distinct licence sections, not a substitute for those sections.
- InvestShared and LenderShared are shared primitives rather than independent routes. Keep their rows in the audit ledger and verify their consuming journeys.

## Wave 1 implementation findings

- Delivery detail had an initial-load hook-order bug and retained prior records after a 410 refresh. Both paths now fail safely while preserving participant authorization and the route.
- Estimator prefill no longer invents a scheduled window; quote expiry uses the server timestamp, and blank optional service-area coordinates are omitted rather than sent as 0,0. Driver earnings use authoritative lifetime totals when supplied, and partial-page data is not called a total.
- Operator tracking and dispatch reads are bound to the current route, selected assignment and filters; missing tracking provider scope requires explicit Show all. Failed queues are named failures, not false empty/healthy states.
- Driver payouts, shifts and weekly reports avoid false zero/available actions during read failure. Parcels require the latest matching estimate and declaration before sending; the UI explicitly explains that the server recalculates price at creation. Registered-driver bond draft is prefilled from the actual scoped record without overwriting edits, and unknown/error state disables updates.
- Direct synthetic browser tests cover customer/driver estimate, booking, detail expiry and authorization; dispatch/route/provider isolation in five locales and both themes; driver payout/shift/weekly/parcel forms and scope guards. No actual quotes, orders, proof, tracking, payments or bond changes.

Wave 1 full local client build and distribution asset verification passed (1,523 assets). It remains queued after the restaurant release chain; no claim of deployment until GitHub checks and merge are confirmed.

## Wave 2a implementation findings

- Buyer, distributor, procurement, distribution and compliance boards now preserve authoritative scoped totals, distinguish sample rows from full totals, and isolate independent unavailable reads. Global active trade rules remain visible alongside lane-specific rules; the list is not a clearance or authorization. When count/list scope differs, prefer the exact list total without inventing filtered status breakdowns. See `delivery-marketplace-scope-findings.md`.
- Campaign browser, draft form, organizer workspace and allocation preview share accessible responsive foundations; title-only edits no longer write null into previously omitted costs, saved zero and unknown values stay distinct, stale lane results cannot enable a new commitment, and the search cap is disclosed. The original NewCampaignPage and AllocationDetailPage routes keep their canonical shared components. Separate campaign backend fix PR #1425 preserves private scope and previously accepted zero rates, pending normal release checks. See `logistics-campaign-contract-findings.md`.
- Requests and orders preserve only currently verified selected-lane state; optional blank typed request fields normalize to null. Order preview is a keyboard-accessible native link/action rather than a clickable row. Amounts are USD with explicit unknown vs zero.
- Checkout keeps the hosted Stripe field mounted through confirmation, blocks an attempt until its actual rail and card are ready, and verifies exact server-returned subject, buyer, installment, amount, currency and idempotency before confirmation. Processor errors do not fabricate settlement or failure; polling remains authoritative. Stale explicit URLs cannot silently pay a different installment. No real card, payment or customer data entered or submitted.
- Dedicated synthetic tests cover campaign/draft/allocation, scoped dashboards, quote and checkout/Stripe lifecycle, no-key/pooled-participant/failure paths, and mobile/dark/RTL. Legacy logistics completion, organizer, country-required and honest-state tests verify compatibility.

## Wave 2b implementation findings

- Warehousing previously loaded operations-only inventory receipts together with public warehouse and own allocation/delivery lists. One forbidden receipt read suppressed all otherwise authorized views. Selected independent reads, real pagination/counts, separate access-denied labels and account-keyed read guards now preserve the actual routes and permissions.
- Sourcing uses accessible tabs and real links/preview controls rather than nested clickable table rows. Scoped pagination and explicit loading/error/empty states distinguish zero quantity or score from unknown, including when the account changes.
- Marketplace, return and recurring-route forms preserve validated user data, exact existing inputs and lifecycle actions. Archived routes are not accidentally reactivated. Independent loading and failures do not masquerade as empty lists. Shipment lists/details and shared previews preserve verified route/scope and actual milestones, carrier and ETA; document downloads use the existing authorized signed URL path. Separately tested shipment SQL repair is gated in PR #1427.
- Finance shows loaded order landed value without calling it paid spend, does not infer missing final balance, uses precise USD and honest partial data, and rejects stale/incomplete simulator estimates. Refund submissions are review requests, not completed repayments. Payment history has exact amounts and status semantics for settled, pending, failed, canceled, superseded and refunded attempts, with scoped legitimate installment links and mobile cards. All tests use synthetic records, no real funds or operational changes.

## Wave 3 implementation findings

- Admin control keeps the actual admin/super-admin admission and route distinctions. Stats, markups, fees and restrictions load independently; invalid/unknown counts or inactive status are not presented as healthy or zero. Exact rule snapshots disclose preview limits.
- Compliance displays current lane risk, unknown-risk lanes, actual published rules/restrictions and the server's authorized shipment-review count, not an estimate from the first 100 shipments. Purchase/visibility and approval flags are shown distinctly. Current trade rules are information, not approval.
- Operator login remains the canonical guarded entry for operations/compliance/admin control. Employee credentials and MFA now check the existing exact workspace role, rather than a generic helper that rejected employees; existing guarded delivery-operations/tracking return destinations are accepted only in operations mode, external paths and login loops remain blocked. No real authentication, role, password or permission changes.
- Operations workflow shortcuts and finance workspace preserve the actual internal capabilities, scope, quote version history, placement, reconciliation, exception and payout controls. Separate read failures and exact minor-unit confirmation inputs prevent stale or misleading actionable views.

## Wave 4 implementation findings

- The parcel administration dashboard is a distinct custody, escrow, insurance and service-control product, not a duplicate of the branch's logistics operations dashboard. Current scope, actual config states, exact ISO minor-unit formatting (including JPY and KWD), explicit confirmation and independent post-action refresh prevent unintended or confusing changes.
- Admin and internal operator routes reusing the same page components retain their existing adapters and server grants. Shipment/customs/warehouse/allocations display actual DTOs and statuses, scoped totals and real authorized actions. The earlier shipment query fix is separately gated; no real shipment, receipt, release, customs or document writes were performed.
- Country restriction forms now match the actual category/country fields and distinguish visibility, purchase eligibility, and approval. Lane creation and pricing/supplier changes retain existing grant checks, exact rate/cent inputs and confirmed snapshots; inactive lane rows are not fabricated when the listing is active-only. The lane default numeric zero issue is treated separately from this UI work.
- Campaign, sourcing request, quote and purchase-order operations now show actual fields and scoped selected detail. Currency precision, honest capped totals, approval history, valid deadlines, partial actions, and existing purpose-bound fresh authentication are preserved. Separately verified PR #1429 aligns the alternate money-releasing PO status route with the existing admin safeguards.
- Refunds retain separation of duties, exact positive cents, case-bound UI selection, separate detail/decision reads, step-up, reason and explicit execute confirmation. Claims and refund-case tabs read independently, with refund status changes still delegated to the dual-admin review page. Internal access records are keyed to the actual signed-in account and confirmation captures the exact selected staff record and draft; write success and refresh failure are distinct. No live payment, access or security-key changes were made.
