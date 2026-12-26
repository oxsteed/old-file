# Explore marketplace directory acceptance

Base: ffd6431d52f7a62511ad9e977d7cdd2d311b4a7d

## Reachable routes and disposition

- `/helpers` -> HelpersDirectoryPage, including approved business cards mixed into provider results; `/hire` redirects here. Preserve requiredSkillIds, profile destinations, shortlist/save note, comparison, location seed, search memory, and save search. Shared helper components are scoped opt-in under directory content, not navigation/footer.
- `/jobs` -> JobListPage, including helper onboarding only with existing helper access, public listing, search, category/skills, country/location/radius, date/bid/urgent filters, and exact job detail links. No permission, status, job or bid mutation change.
- `/direct/skills`, `/direct/services`, `/direct/tools` use DirectCatalogDirectoryPage (actual distinct workflows). HelpersDirectoryPage still has an unused legacy entryPoint 'direct' option; leave its visual opt-in disabled. No Direct route redesign.

## Verified fixes

- Jobs Show more previously replaced prior results in useJobs, lacked list request generation checks, advanced page immediately on failure and displayed an unfiltered count for post-filtered results. Both directories now use a scoped page loader: current query/sort/identity only, deduplicated append, retry same failed cursor, separate pending/error/empty and load more remains possible even when loaded jobs do not match urgent/bid/date filters. Bid-count sort remains loaded-results-only as the API does not support it; loaded count is explicitly labeled. Helpers totals count individual providers, not optional mixed-in businesses; show loaded count when mixed.
- Category/tile suggestions select real taxonomy values, not translated display text; helper remote skill selection sends existing skill filter. Sidebar category changes clear outdated tile markers. Jobs shares category in URL; helper job-required skill ID deep-link logic remains.
- Helpers old postal filter sent nothing (API accepts city/state text or actual coordinates); now editable city/state is sent to supported endpoint and radius only applies with known coordinates. A postal-only deep-link is retained and explicitly described as unresolved, not fake coordinates. Helper compare uses actual loaded selection, service names, exact currency rate and unit rather than object text or an assumed USD amount.
- JobCard consumes actual returned currency and exact stored minor units; absent currency is unknown. Helper exact rates depend on additive directory DTO from the separately reviewed backend branch; UI intentionally displays “Get quote” rather than guessed zero/USD for omitted old/cached values. Exact hourly rates are distinguished from legacy flat-rate flags. Both unknowns fail closed without changing financial policy.
- Directory design: common hero/type/action/card/control treatments, responsive category disclosure, card avatar fallback, scoped panels, 44px control targets, wrapping, keyboard and visualViewport-aware shared filter sheet with Escape, click outside, swipe header and trigger focus restore. Navbar/Footer/PageShell unchanged.

## Verified contract gaps left for separately reviewed product/backend decisions

- Helpers GET postal-only resolution absent; actual server supports city/state search and provided lat/lng radius, not geocoding ZIPs. No fabricated geographic values.
- Jobs server budget filter multiplies major numbers by 100 regardless row currency, sorts by raw minor units across currencies; helper min/max and lowest rate use stored rates without common currency scope. No invented FX, sorting policy, or backend change in this UX patch. Existing global financial filtering semantics preserved and require a separately reviewed explicit currency or normalization contract.
- Job urgent/bid/posted-date filters and bid-count sorting currently only operate on loaded rows; no server contract added. UI doesn't claim exact global postfiltered count or strand empty first pages. Public job serializer intentionally strips client ID, so reliability badge cannot populate from public listing; not broadened.
- Business cards are blended only on first page; current backend exact helper total cannot claim exact provider total across businesses. Business services with actual own-currency prices use source-specific additive DTO. No additional provider/card category promises.
- Mobile viewport simulated with actual desktop Chromium responsive dimensions, Arabic dark and 20px text; physical iOS keyboard/screen reader, live endpoints and production data were not exercised.

Verification: synthetic loopback actual React page browser fixture, real Tailwind CSS, desktop and 320/390 dark RTL with 20px text, pagination, failed retry, stale helper and job responses, helper failure, exact JPY/KWD display, category and location requests, keyboard dismissal/focus return. No live writes. Focused existing reviewW6Contracts, footerPagesAudit and publicTrust suites: 17/17.
