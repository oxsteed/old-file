# OxSteed Food & Restaurant: one product, seven design families

**Approved design direction • December 25, 2026 • Implemented in individually verified waves**

## Recommendation

Treat Food & Restaurant as an integrated product rather than a collection of 127 independently designed screens. A customer should be able to discover a restaurant, place an order, understand payment and follow its progress. The merchant, cashier, kitchen, runner and support team should see the same underlying work through their own authorized, task-specific views.

The look should feel unmistakably OxSteed: warm, confident public experiences and clean, fast operating tools. Do not make a kitchen display look like a marketing page, or a payment review look like a promotional card. **One design language; different densities and responsibilities.**

The approved Company and Resources designs are the reference for brand typography, colors, buttons and surfaces. Keep the global navbar and footer unchanged. The current restaurant operator, employee, device and admin shell boundaries must also remain intact.

**Owner clarification (December 25): restaurants are independently owned.** The restaurant's own logo or tenant initial and name lead on restaurant storefronts, checkout, merchant workspace, POS, kitchen, kiosk, pickup displays and employee portal. Use the existing small PoweredByOxSteed endorsement to convey that OxSteed provides technology, not ownership. Global marketplace navbar/footer and internal OxSteed admin branding are unchanged.

## Scope and evidence

- The supplied `FOOD-RESTAURANT-FULL-SET.md` enumerates 127 source surfaces: 107 dedicated, four related food-flow/admin surfaces, and 16 meaningful restaurant sections of shared surfaces.
- Some are full routes, others are panels, modals, shared components or role variants. The companion surface matrix maps **all 127 exactly once** to its primary design phase and gives a treatment. A component can be used by multiple journeys without becoming another independently designed page.
- Source review used the clean Resources redesign checkout at commit `bbfd3d7ce` (based on the inventory's default-branch baseline `21ab79e75`), current route tables, core customer and operator components, device contracts, finance/admin authorization and relevant existing tests. The public restaurant discovery page was also inspected in the live browser. Protected views were reviewed in source; real account records, money, employees, or live restaurant data were not accessed.
- This is a workflow and component-family audit plus a design proposal, not a claim that every branch of 127 source files has received a live browser audit. Each implementation wave must complete that validation before release. All mockup data is illustrative.

## 1. Design system

### Shared visual foundation

| Element | Proposed standard |
|---|---|
| Brand | Existing OxSteed icon, warm neutral surface (#F8F8F5), deep navy (#16213E), slate text, orange (#E65100) as the recognizable accent. Use the existing contrast-safe semantic action token (e.g. dark rust-orange for white labels), not bright orange indiscriminately. |
| Typography | Public titles: responsive editorial serif matching Company/Resources. Functional screens: clean existing sans-serif, clear 28–36px workspace headings, 18–20px section headings, 14–16px body/meta with legibility. Kitchen and display typography follows viewing distance, not a website scale. Use tabular numerals for money and counts. |
| Controls | Primary/secondary/tertiary/danger variants, consistent 8px corners, readable normal/hover/active/disabled/focus states. At least 44×44px interactive target on web, 48–64px on POS/kiosk and kitchen surfaces. Reserve danger for destructive actions. |
| Status | Reuse one status chip/indicator presentation, mapping to authoritative domain states: open/closed/paused, order lifecycle, inventory, device connectivity/freshness, payment and approval states. Use icon/text plus semantic color; never encode meaning in color alone. |
| Surfaces | Consistent 12px cards, subtle border, restrained shadow, spacing scale. Use elevated hover only on genuinely interactive cards. Tables and dense workspaces need rows, separators and headers, not stacks of oversized decorative cards. |
| Forms & dialogs | Shared labels, helper text, validation/error summary, search suggestions, selects, focus trap/return, Escape, close, and relevant click-outside. Full-height/bottom sheets for mobile, desktop inline inspector or modal. Destructive or financial dialogs require explicit actions and preserve existing confirmation semantics. |
| States | Component-shaped skeletons, truthful first-use empty, no-match, forbidden, unavailable, stale/cached, retry, pending sync, and no-data states. Never replace failed fetch with a fabricated zero or empty business result. |
| Global chrome | Preserve exact current public navbar and footer. Render active ordering sheets with existing safe-area and viewport behavior. Merchant/POS/runner already hide consumer chrome; retain tenant-scoped shells (including tenant identity, preferred theme/language, role, location and connectivity). |
| Localization | en/es/fr/ht/ar core copy, legacy + namespaced parity, right-to-left layout, currency precision, store-local time/date and accessible screen-reader labels. Do not invent translated currency conversions. |

### Four interaction densities

- **Discovery/ordering:** editorial warmth, appetizing real restaurant photos, search-led, simple purchase decision.
- **Merchant/workforce:** information-rich, action-first; scoped store and role visible, no decorative hero.
- **Service devices:** gloved hands and long viewing distance; full-screen tenant identity, large touch targets, fixed essential status, dark support and readability.
- **Finance/admin:** precise values, clear permissions and state, stable table/detail layouts and confirmation.

Technical starting point: `client/src/styles/FoodPages.css` (3,617 lines) presently spans consumer, merchant, kiosk, kitchen and queue styles; `FoodRestaurantPage.css`, `RestaurantDiscovery.css`, `restaurantScreens/screens.css` and dedicated operator/employee/finance CSS also exist. Use scoped token adapters and shared components rather than a giant replacement CSS file. The 4,323-line `FoodRestaurantPage` and 2,549-line `FoodMerchantPage` need incremental component extraction, not wholesale rewrites that risk existing logic.

## 2. Overlap audit: what to consolidate and what to keep

| Finding | Decision |
|---|---|
| `/food` and `/restaurants` | Genuine route aliases: both render FoodHomePage. Redesign one canonical component; retain both routes for compatibility. |
| `/food/restaurants/:restaurantId` and `/restaurants/r/:restaurantId` | Genuine aliases: one FoodRestaurantPage. Cart, details, payment and confirmation are embedded states, not separate public checkout routes. Preserve URL compatibility and cart recovery. |
| `/food/merchant` and `/restaurants/merchant` | Genuine aliases: one FoodMerchantPage. Settings `?tab=store` is a compatibility alias in the existing workspace. Preserve role- and location-aware tabs. |
| Legacy and restaurant aliases for kiosk, queue board and kitchen | Same destinations via two URL families. Redesign shared components once. Route-level compatibility and pairing must remain. |
| `/orders/:id` and `/food/orders/:orderId` | Older redirect to the authenticated detail route. Keep the canonical view and redirect, not duplicate designs. |
| Food truck directory vs restaurant discovery | Not identical: truck subtype is distinct. Share search, result card, empty/loading and pagination patterns; keep the dedicated directory and subtype filter. |
| Kiosk FoodOrderConfirmation vs customer confirmation, order history/detail and token tracker | Share receipt/status milestone presentation; keep original authorization/token rules and kiosk reset. Submission does not mean accepted or paid. Do not combine guest and signed-in record access. |
| FoodSetupWizard vs RestaurantSetupGuide | Inspected default wizard component has no mounted UI found; its weekday-hours helper is used. Live setup runs through Business Hub into merchant setup. Verify references before deprecating; don't create a fresh design for an unmounted wizard. |
| Operations Desk inventory vs standalone inventory | Same underlying operational domain, different detail level. Keep the quick tools/actions and deep ledger/receiving/count/waste workflows. One table, filters and inspector system; no separate or competing inventory data. |
| Master RestaurantMenuManager vs StoreMenuPanel | Deliberately different: restaurant/brand catalog vs location-only inherited price/availability/snooze. Reuse presentation, never merge ownership/edit scope. |
| Merchant My Shift vs employee portal home; manager schedule vs Business Hub staff panel | Shared tasks/announcements/logbook/time clock pieces can be consolidated visually with separate data/role adapters. Manager scheduling already reuses StaffScheduler. Employee own schedule/pay must remain distinct from manager views. |
| RestaurantHQ, BrandHQ, StoreHub | Different scopes: one restaurant's stores vs multiple restaurant entities vs hardware/offline operations. Keep these separate; standardize workspace UI. |
| ManagedScreen vs legacy POS/kitchen/kiosk/queue | Managed screen v2 has distinct device roles, credentials, revisions and recovery. Kiosk/queue reuse legacy components. Legacy authenticated POS takes payments; paired managed POS captures unpaid drafts for staff review. Keep both while sharing visual primitives. |
| Restaurant credit customer wallet, merchant finance, OxSteed Credit, settlements and statements | Related but not duplicates. Keep product/account/currency/restaurant/store scope explicit. Standardize ledger, status, statement and review layouts; do not pool balances or merge endpoints. |
| Seven restaurant help routes | Already share InventoryHelpCenterPage. One help template with different appKey/topics. |
| Admin orders, merchant/customer order, support, finance and Business360 | Same design patterns, distinct access and responsibilities. Business360 is a scoped aggregate, not a replacement for guarded admin desks. |

**Conclusion:** consolidate redundant presentation and route aliases, not real business, account or device boundaries. No route deletion or footer-link change is proposed without separate acceptance.

## 3. Delivery sequence

The counts below are inventory assignments, not estimates of independent pages or equal effort.

| Phase | Surfaces | Deliverable |
|---|---:|---|
| 0. Foundations | 6 | Shared action/status/surface/state/form/drawer/tenant shells, money formatting presentation, accessibility rules. |
| 1. Customer | 9 | Discovery, restaurant menu & cart, checkout sheet, reservation, history, detail/tracking/receipt. |
| 2. Merchant | 30 | Command center, Operations Desk, master/store catalog, inventory, host, locations/HQ, setup, reports, support and restaurant sections of shared business pages. |
| 3. Devices | 14 | POS, kiosk, kitchen/expeditor, queue TV, runner, pairing/fleet, recovery. |
| 4. Workforce | 13 | Employee shift/home, schedules, availability/swaps, personal pay/tips, training, manager scheduling adapters. |
| 5. Money | 29 | Restaurant finance, settlement, bank/topups/payouts, wallet/credit, location reconciliation, payroll, statements and audit. |
| 6. Admin | 26 | Food-order and restaurant queues, support/moderation, fraud, analytics, wallet integrity, payruns/payouts/topups, shared credit administration. |
| **Total** | **127** | Tracked in the companion matrix. |

### Phase 0 — one shared foundation before touching workflows

- Extract or adapt existing components for buttons, status chips, cards, filter row, money amounts, empty/skeleton/error states, table/record drawer and modal/sheet chrome. Use the existing semantic theme tokens and TenantIdentity rather than creating conflicting new branding.
- Set public and operational density presets, test dark mode and RTL. Avoid cross-page visual side effects from unscoped selectors. Preserve the global navbar/footer.
- Consolidate duplicate food CSS action rules progressively; record baseline runtime behavior and screenshots. Use the same primitives for future work instead of six independent mini systems.
- Make money display a tested adapter using authoritative minor units. Specific existing hazard to verify: OrderHistoryPage's local moneyFromCents divides by 100 whereas foodShared already supports currency-specific minor units. Validate zero/three-decimal currencies (e.g. JPY/BHD) and locale without changing amounts or transaction calculations.
- Acceptance: no undefined references, new inline-style regressions, layout leaks or role/route changes. Existing comprehensive build gates remain green.

### Phase 1 — customer acquisition and ordering

**Reference designs 01–03.** Begin here because it is the customer revenue journey and establishes the mobile ordering system.

- FoodHome: compact editorial headline, native cuisine/restaurant search, near-me, saved search, fulfillment/open/sort filters, map/list, real featured/current availability data, reorder/recently viewed where actually available. Separate external places from orderable restaurants. Food trucks inherits the same search/card/list language.
- Restaurant menu: compact tenant photo/header and fulfillment, category/menu search, accessible filter chips and dish cards, modifiers/notes sheet, side cart on desktop and secure sticky View cart on mobile. Info, ratings, deals, media and reservation retain existing state/data.
- Checkout: consistent Cart → Details → Payment; guest contact, pickup/delivery only when offered, schedule, exact server quote breakdown, conditional payment methods/eligibility, authoritative totals and explicit errors/retries. Never assume every restaurant accepts online payments or delivery.
- Reservation: preserve guest two-step and signed-in variants, location/time/party/contact. Label as requested/pending until actual confirmation. No fake reservation availability.
- Order history/detail/track/confirmation: status timeline, pickup reference, totals, payment state, edit/support/cancel/review/other actions only where authorized. No invented live tracking map.
- Mobile: current source has small 32px close, 36px back, 34px pills, fixed cart/header offsets and nested sheets. Check visualViewport and safe-area under real virtual keyboards, topmost Escape, sheet focus/close/return, footer/guest bar interactions. Do not replace functioning checkout handlers with mock controls.
- Verification: `restaurantDiscovery.browser-check.cjs`, `restaurantRender.browser-check.cjs`, `restaurantCartSheet.test.mjs`, `restaurantCheckoutCard.browser-check.cjs`, `foodPromoCode.browser-check.cjs`, `reservationRequest.browser-check.cjs`, `restaurantAccessibility.test.mjs`; add full built-entry fixture matrix for guest/signed-in, pickup/delivery, actual quote errors, menu item modifiers, no-results/error/loading, mobile/RTL. Never use a real card or place a live order.

### Phase 2 — merchant operating workspace

**Reference designs 04–05.**

- Keep the actual RestaurantOperatorShell tenant-first, scoped role tabs and keyboard semantics. Header/rail show selected restaurant/store, role, sync/local time, with a usable mobile selector and safe bottom navigation. MerchantHomeV2 puts exceptions and live order/tool actions first; no invented metrics.
- Operations Desk: preserve grouped floor/standards/company/help tools, search, deep links, focus return, deferred mounting, and mounted drafts while switching. Do not create more duplicate dashboard home pages.
- Catalog/inventory: searchable table/detail editor, explicit draft/published/sold out/inherited states, location override versus master catalog, quick stock action and deep inventory ledger. Fix truthful load errors; e.g. quick inventory must not show “no items” on fetch failure, and StoreMenuPanel must distinguish failed initial load from an empty store.
- HQ/location/fleet/settings: shared scoped table/forms and availability controls. Brand HQ/multi-entity remains separate from restaurant HQ; store hub hardware/offline remains dedicated. Setup live path remains Business Hub → Merchant Setup Guide; the legacy wizard supplies only its default-hours helper. Availability is mounted by the employee portal, so it is tracked in Phase 4. Support/cases use a common list/detail timeline.
- Verification: `merchantHome.browser-check.cjs`, `merchantOperationsDesk.test.mjs`, `merchantOperationsDesk.browser-check.cjs`, `restaurantMultiLocation.browser-check.cjs`, `restaurantStoreMenu.browser-check.cjs`, `restaurantLocationHours.browser-check.cjs`, `restaurantPhase6TableFoodCost.browser-check.cjs`, `restaurantPhase7Compliance.browser-check.cjs`. Include draft retention, role-restricted deep links, store switching, no requests to unopened tools, unavailable/paused ordering and loading integrity.

### Phase 3 — service devices and order operations

**Reference designs 06–08.**

- POS: dense high-target menu, distinct sold-out action, active staff shift and table/fulfillment scope, visible active ticket with modifiers/notes/course/seat/qty, send-to-kitchen separated from payment. Preserve permission checks, quote/discount/payment path, staff session and offline cash/replay constraints.
- Kitchen/expeditor: four current lifecycle columns New, Preparing, Quality Check, Ready; queue number, modifiers, item/course controls, elapsed and urgency labels, stage action gating. Kitchen marks assigned items; expeditor whole-order readiness only after required quality gates. No global “ready all” shortcut. Large text, reduced motion, keyboard control, high contrast.
- Kiosk: minimal tenant-branded menu and accessible cart with large controls, session reset, explicit ordering/payment availability and offline draft states. TV queue: huge Preparing and Ready numbers only, no guest identity/items/money. Runner: separate handoff, state and route.
- Device control/pairing/fleet: existing registry and role-scoped token flows; use shared connectivity labels for online, degraded, offline, stale/config pending, unauthorized, reconnect. Read-only preview never enables device actions.
- Recovery: never convert browser offline draft into paid/confirmed production order automatically. Retain device/location isolation, reviewed current quote, idempotency and revision handling. No claim of cross-device real-time updates during store-wide outage; pending sync is explicit.
- Verification: `restaurantScreens.browser-check.cjs`, `restaurantPosCheckoutPersistence.test.mjs`, `restaurantPosOfflineCash.test.mjs`, `foodKioskCreditDecline.test.mjs`, `kioskIdleReset.test.mjs`, relevant server screen-sync/device tests. Simulate connectivity loss, stale configuration, duplicate operation, disabled device, re-pairing, unpaid import conflicts, kitchen stage guard and pickup-only public data, with no real transaction or credential.

### Phase 4 — employee experience

**Reference design 09.** A personal mobile-first experience, not a truncated manager dashboard.

- Employer and store identity, local clock, own scheduled shift, clock in/out with existing PIN/location rules, today/next shifts, tasks, training, announcements, availability/swaps. Personal tips/pay remain separate from payroll runs.
- Reuse time clock and shared home sections between My Shift and employee portal where logic matches; preserve narrower employee memberships/permissions/data. Manager scheduling keeps the existing StaffScheduler, not another independently styled tool.
- At phone widths prioritize clock action and next shift. Bottom/tab navigation must still expose connectivity, current store, and status; keyboard-safe layout and large target. No exposing coworker payroll or manager-only approvals.
- Verification: `restaurantEmployeePortal.browser-check.cjs`, timeclock/shift/role access tests and real entry-point fixture with owner, manager, employee and unauthorized identities; verify own data isolation, time zones, PIN/location gating, availability and swap workflows.

### Phase 5 — money, statements and reconciliation

**Reference design 10.** High-stakes: layout improvements only until each separately reviewed money logic change is approved.

- Existing merchant promotion and POS-discount fixed-value inputs still assume two decimal places, and the legacy promotion display defaults to USD. Treat this as a separately reviewed money-formatting and minor-unit correctness issue, with USD, JPY and KWD synthetic fixtures before altering conversion or posting behavior. Phase 2 only changed presentation and read/error states.
- Merchant finance: restaurant/currency scope; distinguish wallet available, reserve, holds, settlement and bank/payout state. Owner-only bank/topup setup and payout management remain role gated; manager read/draft as permitted; credit.manage gates specific operations.
- Customer restaurant credit vs platform credit vs partner wallet: separate balances, eligibility, restricted funds, holds, terms, account and currency; no aggregation across currencies. Restaurant reconciliation scope and accounting exports differ from wallet audit.
- Payroll: owner/manager permissions and brand/store scope; staff own pay/tips separately presented. Preserve exact pay-run statuses, disbursement, dual approval and idempotency where used.
- Statement center/archive/transaction/export/accessibility variants: shared product/date/currency selectors, exact amounts, account/product scope, audit trail, no claims of bank deposit before settlement confirmation.
- Verification: `restaurantFinance.browser-check.cjs`, `restaurantPayRuns.browser-check.cjs`, `creditStatements.browser-check.cjs`, `statementCenter.browser-check.cjs`, `creditCurrency.test.mjs`, `creditStatements.test.mjs`, `walletPage.test.mjs`, relevant restaurant-credit/idempotency tests. Use isolated synthetic fixtures only; no real payout, credit decision, funding, refund, payroll, charge or production database operation.

### Phase 6 — admin and shared governance

**Reference design 11.** Current admin shell stays intact.

- One actionable queue/detail/exception pattern with scoped filters, counts only when returned, status text, consistent date/amount columns, accessible drawer/details, evidence/events, permission-gated actions and separate empty/error/403 state.
- Distinguish manage_orders, manage_users, manage_support, view_financials, manage_financials and super-only views. Fraud signal read permission does not grant review writes. Pay-run admin audit is read-only; merchant operations remain separate.
- Refunds, payouts, topups/clawbacks preserve reason, amount-bound step-up, CSRF, idempotency, preview, confirmation and dual approval. A server 202 is awaiting approval, not completed. Sensitive account lookup uses scoped keys; no exposing real private records.
- Business360, Dashboard and other shared surfaces: modify restaurant section only; preserve non-food journeys and role behavior. Use existing credit subnavigation, not new authorization surface.
- Verification: `restaurantCreditAdminIdempotency.test.mjs`, `creditAdminIdempotency.test.mjs`, `creditAdminLocalization.test.mjs`, `restaurantAuditSnapshot.browser-check.cjs`, existing admin controls/role/step-up and support tests. Verify no mutation for read-only/impersonated users; do not trigger actual transactions or modify production accounts.

## 4. Release and quality gates

1. Confirm the visual system and reference screens; then create isolated branches for each coherent wave, starting with scoped foundation and public ordering. Keep all 127 rows in the coverage matrix, adding verified outcome, screenshots and tests as work is completed. No bulk rewrite or 127 independent mockups.
2. Each phase includes localized desktop/tablet/mobile, dark and Arabic RTL verification (min 320px), keyboard navigation/focus, safe-area and visualViewport interaction, target sizes, no overflow, contrast, and truthful loading/empty/error/stale/blocked states.
3. Test through the actual built client entry points on isolated fixtures. Run `npm run build:ci`, focused existing regressions, and relevant browser tests; pay extra attention to user roles, auth redirects, query/deep links, tenant location changes, totals and state transitions.
4. Review no unintended global navbar/footer, API contracts, migrations, financial calculations, authorization, device credentials, state/replay or tenant isolation changes. Keep current backend source-of-truth and existing feature flags.
5. Ship in small verified PRs. Any material business logic/financial/security correction is separate and clearly documented; no production payments, device changes, deployments or data modifications during design review.

## Visual reference set

01 Food discovery · 02 Restaurant menu/cart · 03 Mobile order/checkout/tracking · 04 Merchant command center · 05 Menu/catalog/inventory pattern · 06 POS · 07 Kitchen/expeditor · 08 Kiosk and pickup display · 09 Employee portal · 10 Restaurant finance · 11 Admin queue/detail.

These are anchors, not hardcoded sample restaurants or data to ship. Use the real data, role scopes and existing feature controls when implementing. Future states and smaller surface variants inherit these patterns; the coverage matrix is the implementation checklist.

**The immediate next wave I recommend is phase 0 plus phase 1 (shared tokens and the customer food-ordering journey).** Once accepted, use those verified primitives to drive the remaining operator, device, employee, financial and admin waves.

## Implementation record — Phase 0 foundation + Phase 1 customer ordering

**December 25, 2026.** Customer wave implemented in an isolated worktree.
The new scoped `FoodExperience.css` tokens and reusable controls/cards/dialog
styles opt in at converted page boundaries; no global navbar/footer, app route,
authorization, payment calculation, database migration or provider behavior
changed. TenantIdentity displays restaurant identity and PoweredByOxSteed is
secondary. Merchant/operator/device adoption of the foundation remains for
later phases, not claimed complete here.

- FoodHome and Food Trucks now share real API-driven cards, search and native
  filtering; compact discovery hero uses an approved illustrative photo.
  Restaurant availability, external listings, data failures and empty states
  remain truthful. Existing routes and truck subtype are preserved.
- Restaurant menu: actual restaurant cover/logo, compact identity and menu
  cards, contextual desktop cart, mobile cart sheet/keyboard viewport,
  real item/modifier actions, checkout stepper with tenant identity, real server
  quote and required guest contact. Removed duplicated sidebar actions and
  decorative repeated status. A reservation remains a request, not confirmation.
- Order history/details, token tracking, kiosk confirmation, reservation and
  restaurant media use scoped shared tokens. Displayed customer receipt money
  uses the existing per-currency formatter (including zero-decimal JPY);
  no money movement or pricing logic changed. Guest tracking remains token
  scoped, and kiosk reset remains intact.
- Locale catalogs updated in en/es/fr/ht/ar with legacy/common parity.
  Interaction tracking registry regenerated on both client and server.

### Verification evidence

- Full local `npm run build:ci` passed, with the localization/typecheck and
  build gates, followed by a clean final production rebuild after the small
  visual refinements. Build verified 1,498 emitted assets.
- `node scripts/growthInstrumentation.mjs --check` passed with 100% coverage
  (4,443/4,443 eligible interactive controls).
- Focused discovery/truck tests (45), reservation/media/ordering safeguards
  (18), real restaurant render/card/audit browser tests (3), and independent
  isolated order-history/detail/track/kiosk and CSS-loaded ordering checks
  passed. The discovery browser matrix passed in en/es/fr/ht/ar with desktop
  and mobile/RTL views and verifies truck isolation, filtering, status, error
  recovery and link uniqueness.
- Final built-entry combined browser checks passed:
  `node --test scripts/foodExperience.browser-check.cjs scripts/restaurantDiscovery.browser-check.cjs`
  — 2/2 suites. The new end-to-end test uses local synthetic menu, tenant
  logo, cart, server tax quote, required guest validation, payment-review
  navigation and public token tracking; checks mobile dark + narrow Arabic RTL
  and JPY line/total precision. No final order placed, no payment charged.
- Public app fixtures use loopback with external requests blocked. No
  production accounts, financial writes, devices or real orders touched.
- Release remains gated by required GitHub CI. Phases 2–6 are explicitly
  outstanding in the matrix; no claim of a full-sector implementation yet.
