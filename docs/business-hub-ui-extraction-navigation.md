# Business Hub UI extraction and navigation phase

Base 8e39ffbd6; extraction commit 427a99d3c. UI-only, no backend authorization, status transitions, payment math, schema, launch flag, production, provider, navbar or footer changes. Previous financial/permission/viewport safeguards remain.

## Extracted modules
- finance/BusinessCreditWorkspace: funded-credit history and accepted-credit revenue, independent read/write grants and existing scoped lifecycles.
- finance/BusinessInvoicesWorkspace + InvoiceMatchedPayments: typed scope, read-only/mutation controls, grouped totals and exact existing pagination, resource states.
- finance/BusinessInvoiceDialogs: invoice form presentation and shared dialog; parent still owns the exact detail request, baseline and existing mutation callbacks because other legacy rooms share modal/form state.
- finance/financePresentation and WorkspaceKPI: original authoritative formatting and common KPI presentation, unchanged numeric logic.
- BusinessWorkspaceDialog includes reusable lazy loading overlay; WorkspaceRoomState standardizes loading, error/retry, denied, and ready without fabricating missing rows.
- BusinessSectorOperationsWorkspace centralizes six existing sector room adapters; lazy actual room components and their existing mutations remain separate. Successful DTO collections and metrics required; failed/malformed response cannot create an empty operations workspace. Scope includes selected business, current auth/role/grants, and room. No launch-hidden room enabled.
- Public service catalog and bookable appointment service catalog now independently use scoped reads, explicit errors and retries. A failed bookable list previously appeared as "No services yet"; a failed public profile catalog no longer suppresses a healthy independently fetched booking list. Strict parsing is opt-in for the Hub; other callers unchanged. Existing service creation, edit, deactivate, pricing and API behavior unchanged.

## Canonical navigation
Old RoleMenu independently fetched membership and projected against a second, narrower permission map, duplicating destinations under labels such as Jobs/Calendar, Tickets/Inbox/Escalations, Quotes & Invoices (actually quotes). Removed that duplicate runtime rail/fetch. One BusinessWorkspaceNavigation projects the parent's actual launched/authorized room set; role config only prioritizes ordering, deduplicates exact tab IDs; canonical labels are shared by the desktop strip and mobile selector. Unknown role is not portrayed as owner; all allowed tabs remain, no new permission, direct route or launch. Existing legacy aliases and requested tab logic unchanged. Mobile shows one selector and compact role badge, no duplicate rail or misleading shortcuts. Active tab is scrolled horizontally into view without scrolling the page; accessible buttons use aria-current and aria-pressed. Existing role widget hint retained on desktop, compacted on mobile. Legacy exported role map retained as non-runtime compatibility until registry reconciliation.

## Verification
- Existing actual Hub invoice/Credit and merchant browser regressions; new businessHubNavigationAndRoomReads.browser-check.cjs: real Hub at alias and canonical routes, owner/manager, assigned-only message/calendar and payments.view read grants, no duplicate labels, selected route, mobile/desktop same options, 503/malformed/valid-empty/ready catalogs independently, 503/malformed/success real trades room, 320px RTL and 390px mobile no page overflow. Loopback-only fixtures, no writes/external origins; no real users/providers.
- Existing scoped finance actions/money, launch and profile unit/source tests; new navigation role projection/unknown label checks.
- Growth instrumentation regenerated with existing static rules: unchanged explicitly moved tab event ID, duplicate removed role rail retired, Credit/matching controls classified private by established path policy (no new financial detail tracking); two static invoice pagination IDs generated. Client/server element key registry parity and --check passed.

## Remaining extraction inventory
BusinessHubPage now 3,981 lines, down from original 4,710 despite added safeguards. Further bounded work:
1. Extract selected-business resolver/route/tab policy and permission projection out of inner shell (currently lines 191 onward); canonical labels/order done, existing candidate/launch/alias rules still inline. Profile lifecycle is already scoped; don't duplicate its data source.
2. Extract invoice form controller state from shared legacy modal state; presentation already separate. Preserve dirty/cancel/route and role guard tests.
3. TeamTab (3219–3791, ~573 lines), team secondary read errors/requests/role changes, access-code one-time display and remaining dialogs; preserve one-time secret and existing fail-closed grant gates. Team is highest-volume remaining inline component.
4. MaintenanceRequestsTab (2913–3218, ~306 lines); parent and filtered page/property reads should adopt shared resource states with exact scope/pagination. Do not expose stale unfiltered rows as filtered results. Preserve property ownership and conversion gates; avoid changing actual operations or money policy.
5. TaxTab/GoalsTab (2784–2912), legacy ServicesTab/Gallery/Policies/FAQs/Hours (3792 onward), legacy loaders and modal forms (2417 onward). Several are intentionally launch-hidden; keep current policy and do not delete or launch because source exists.
6. Analytics owns its own scoped lifecycle; existing broad analytics financial denomination/aggregate contract is separate from this UI refactor. Other sector-specific form labels/cards/touch and money-display contracts need room-by-room acceptance, not blanket replacement.
7. Preserve actual separately mounted merchant/booking/restaurant components and legacy alias routes; dead clone candidates from the prior audit require parity before deletion.

Flagged distinct invoice status-transition concern remains only documented in the previous phase. No further investigation, reproduction, or backend state changes in this UI phase.

Final focused verification: 32/32 passed, including invoice/Credit workflow and finance, navigation/catalog/sector-room, merchant acceptance, Business Launch intake and role-template browser checks. Growth check 4,520/4,520 named/private eligible controls, 100% coverage, zero remaining annotations.
