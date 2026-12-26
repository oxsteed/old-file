# Explore: design and functional findings

This is the follow-up to the prior footer-page registry audit. Four primary routes, not four separate products: Discover is search across sectors, Helpers is provider selection, Jobs is opportunity selection, Shop is product selection. Keep those intentional differences. Use one opt-in visual language for headings, search, categories, action hierarchy, results, cards and error/empty states. The existing global navigation and footer remain unchanged.

## Verified defects and expected fixes

| Surface | Evidence / consequence | Acceptance |
|---|---|---|
| Discover search | Nested tool helper suggestions bypassed the top-level sector and hidden-page check; digest delivery omitted hidden-page filtering; initial and later alert signatures used different scopes. | Same visibility gate on parent, child, signatures and digest, with normal admin HTTP exception preserved and non-admin scheduled scope. Regression tests reproduced six failures. |
| Discover locality | Popular job/tool projections did not include locality; generic typed locality was filtered after limited rows, eliminating valid matches. | Bound literal locations before result limits for supported listing types, normalize display locality, preserve geo policy; products have no verified locality contract. |
| Helpers / Jobs | Directory filters, typeahead, search, pagination, counts and comparison have shared interaction expectations, but their result lifecycle differs. Job Show More replaced earlier pages and stale results could win; failed helper pagination could advance its cursor. | Current query signature owns list/count, append retains loaded results only after success, retries same page, older results do not replace newer state; post-filter paging remains available. Mobile drawers and categories should be keyboard and touch usable. |
| Helpers prices | Legacy directory DTO omits stored currency and fabricates numeric zero when no starting amount; legacy flat available flag does not make an hourly minimum a flat price. | Add exact source-currency major-unit string/null and true hourly unit, preserve old keys; only show actual exact rates in audited cards. |
| Shop | Current cart cached globally; product currency omitted by public lists; modal price hardcoded USD; actual PostgreSQL list query and related/review DTO interactions require explicit verification. | Exact actor-owned cart, actual product currency and integer amounts, compatible cart denomination, reliable create/add outcome; real review/related endpoints, clear failures; no inferred conversion or actual payment. |

The final integrated evidence will state precisely which synthetic browser/state/role checks and server tests passed. No live transactions, support or identity actions, emails, or production writes are performed. Any remaining unsupported location/search/price comparison capability is a named gap, not an invented success or eligibility state.

## Integrated acceptance evidence (December 26)

The four primary routes are implemented and tested on the exact integrated source. [Discover](discover-experience-acceptance.md), [Directories](explore-directory-ux-audit.md), and [Shop](explore-products-ux-acceptance.md) contain each source and synthetic workflow audit. Since the directory audit, the duplicated desktop category shortcuts and nested decorative borders were removed; the actual category grid is the single browse home, and translations no longer imply all helpers are licensed/insured/background-checked or that every bidder is guaranteed a job. The actual shortlist note dialog now uses the existing accessible modal with Escape, visible close and focus restore. The built routes have one main landmark and one skip target, including search and results; the original navbar and footer are present unchanged.

A separate payment-safety pass enforces the **existing USD-only marketplace settlement policy** before any new payment/quote/manual pricing using the recorded cart and every actual current line denomination. Unknown and non-USD amounts cannot be presented as USD or enter this payment path. Existing valid USD flows and existing stored-order confirmation/cancel behavior remain intact. Owned and shared cart additions require current compatible currency and an integer price snapshot under the existing access rules. Non-USD compatible drafts are explicitly distinguished from checkout-ready carts in five languages. No currency conversion or new payment capability is introduced.

Verification of exact integrated source `7bd80118899f2822df241ed87f953029c03cd25b`:
- Full client `build:ci`, locale validation, TypeScript, production build and emitted-asset validation: **passed (1,591 assets)**. A prior local Node default-heap error was corrected by using sufficient Node heap, not a source or test bypass.
- Full client smoke suite: **1,732/1,732**.
- Combined actual synthetic browser suites: **14/14** across directory, Discover, product, checkout and built-entry routes. The built-entry suite renders the actual App and global shell at mobile width, performs all four actual search interactions, verifies one main/skip target and focus, no document overflow or page error. Other fixtures cover desktop, light/dark, RTL, 320px/390px enlarged text, stale responses, errors, pagination, exact amounts, modal focus, and scoped mock actions.
- Interaction registry **4,504/4,504**. Five legacy/common locale catalogs semantically merged by key without divergent edits, existing other locale shards generated by normal build.
- Independent backend evidence: Discover 54 server and 17 adjacent client focused tests + exact isolated PostgreSQL locality clause; 29 cumulative helper/discovery tests; 325 cumulative marketplace/helper/discovery tests + actual isolated PostgreSQL list/filter query proof; 146 final combined checkout/cart tests plus independent checkout (170) and shared (98) suites. These suites overlap and their counts must not be summed as distinct tests. CI and CodeQL are ordinary protected release requirements.

Known capability gaps (not silently represented as solved):
- Helper postal-only queries need a real supported postal-geocoding contract; tool/product geographic distance is not universally measurable.
- Saved Discover alerts persist keyword and optional coordinates/radius, not typed locality or listing type. Dormant duplicate DiscoverPage.tsx is retained with explicit live JSX imports; no deletion without separate retirement review.
- Helper and job legacy price/budget filter and sort APIs still need a comparable single-currency policy, analogous to the new Shop native-currency option. Public listing bid/date/urgency locally filtered counts are explicitly loaded-results-only. No fabricated FX or global ranking.
- The shared DIY kit estimate picker is a separate multi-route workflow; actual international checkout, product inventory feeds, physical mobile keyboards/screen readers and production deployment were not verified. Source merges are not deployment evidence.

No real cart, job, order, payment, message, email, verification, or other production write was performed.
