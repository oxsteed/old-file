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
