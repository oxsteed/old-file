# Services footer design and functional acceptance

Three remaining destination groups: Direct (/direct and customer catalog, quote, selected-service booking and participant portal journeys), Tool Rentals (/tool-rentals and detail, comparison and booking), Pricing (/pricing). Previously reviewed Delivery, Logistics and Media remain in their own specialized routes. Global Navbar and Footer unchanged.

## Design result

Shared action hierarchy, scoped responsive cards/filters, card/list and detail navigation, honest loading/errors/empty state, 44px controls, accessible modal behavior, native-currency amounts and right-to-left/dark/responsive layouts. Direct uses the actual existing quote and service workflow; Tool Rentals remains the peer-owned rental marketplace and its existing owner operations. Pricing is the published platform-fee registry and estimate calculator, not a payment or settlement interface.

## Verified functional flaws addressed

- Direct search could overwrite the current page with old filters; out-of-range and subsequent page counts were wrong, and a failed page skipped an offset. Backend and UI now keep the actual filtered scope, lifecycle and retry cursor. Draft/booking scope and receipt confirmation use actual returned records; payment proof is not a work photo. Credit debit reads the authoritative quote currency rather than defaulting non-USD to USD; the legacy cents contract rejects unknown/non-two-decimal credit debits rather than guessing.
- Tool Rentals could mount booking before requested, advertise misleading availability, compare rows out of scope, skip a page on failure, and render a failed maintenance query as free dates. Calendar, persisted ordering, overdue and maintenance checks, native exact currency estimates, separate refundable deposit, focus/accessibility, current actor and uncertainty recovery all match existing rules. A pending request is not represented as confirmed.
- Pricing previously could show a stale quote with the newly selected currency, accept malformed amounts, erase zero fee caps, use unsafe float rounding, apply incorrect country rates or quote fallback after a country policy error. Current quote key, exact integer rates, actual selected denomination and fee bounds, honest estimated split and failure states now align with existing charge policy.

Direct’s company/service catalog and peer Tool Rental listings are not duplicate workflows. Direct quote request, verified quote lookup and authorized booking are distinct steps, not interchangeable forms. No new FX, payment eligibility, fee/rate schedule, booking policy, or permission was invented.

Detailed implementation and verification: [Direct](services-direct-ux-acceptance.md); [Tool Rentals](services-tool-rentals-ux-audit.md); [Pricing UI](services-pricing-ux-acceptance.md); [Server contract](services-contract-verification.md).

## Integrated verification

Exact runtime source 309f2d1f231be87dbf09e2dc89c6094c19a293aa:
- Full build:ci passed; 1,601 emitted assets verified.
- Full client smoke plus Direct helper tests: 1,743/1,743.
- Actual combined browser tests 16/16: direct split/prefetch and draft recovery against built App, Direct component journeys, tools (including Arabic mobile 20px, pending/uncertain outcome), pricing current quote and failure states, prior Jobs/Helpers directory.
- Server contract: 24 suites with 202 passed in ordinary run, three opt-in tests; exact integrated Tool suite rerun 15/15 with all PostgreSQL fixtures enabled and Direct migrated SQL seven checks passed. See server contract report for scope.
- Growth instrumentation 4,520/4,520; all five locale validations and build gates passed. All API data and mutation checks were synthetic; no production booking, quote, deposit, payment, identity, messages or provider calls.
- Remaining capability gaps are recorded in individual reports, including non-two-decimal Direct settlement, intentional absence of FX, concurrent catalog read snapshots, and optional policy decisions. Protected merges and production deployment are separate from local acceptance.

Protected CI also exercised the older Direct static source contracts. The sign-in return-path regex assumed formatting whitespace that did not affect the existing actual link. The deployment test expected the former service-page state math, link markup and stale URL slug fallback, which the redesign intentionally replaced. The updated assertions check exact current bounded page request, keyed scope, stale-response guard, same-offset retry, de-duplicated append, truthful total, shared card query identity and real requestable flag, and explicitly prohibit reattaching a removed URL slug. Both server suites passed (40/40); no permission or guard was weakened and actual Direct browser tests cover these behaviors. The unrelated signup restart browser timeout also passed a full local replay (8/8) and independent 4× CPU-throttled focused replay.

A subsequent protected attempt stalled in shard 1 for over 24 minutes; its entire identical local shard (47 files, 95 checks) passed in 285 seconds. The cancellation logs exposed the inherited footer fixture's 120-second test timeout followed by orphan browser/HTTP processes. The test harness now commits its fixture-only configuration synchronously rather than waiting on two unbounded animation frames, bounds normal locator waits, records 40/80/120 layout checkpoints, and registers idempotent browser/server cleanup on timeout. Its deadline allows slow CI while preserving all 120 layout, touch target, keyboard, cookie, actor and invitation assertions. Normal test and independent 4× CPU throttled runs passed; a disposable intentionally timed-out harness proved the process exits with a failure in under four seconds instead of hanging. Product Navbar, Footer and Services source are unchanged by this test-only correction.
