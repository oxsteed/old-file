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
