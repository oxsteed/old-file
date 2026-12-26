# Restaurant UX implementation evidence

This log accompanies `restaurant-ux-redesign-roadmap.md` and the 127-surface coverage matrix. The release gates remain source, synthetic local testing, then GitHub required checks and default-branch PR merge. Screenshots use illustrative fixture restaurants and orders; they do not indicate production records.

## Phases

| Wave | Local implementation | Verification and release |
| --- | --- | --- |
| 1 — customer ordering | `codex/food-restaurant-ux-phase-1`, [PR #1419](https://github.com/oxsteed/old-file/pull/1419) | Original discovery/menu/cart/checkout/tracking, locale and currency synthetic fixtures passed. Footer and installed-mode tests updated for the real new UI; desktop and phone Chromium passed. Integrated latest Resources merge; combined footer, Resources built-entry and installed-mode matrix passed; merged into default at cd230060f. |
| 2 — merchant workspace | `codex/food-restaurant-ux-phase-2`, local commit `ef48010ca`, based on original Phase 1 `00bd6c6c8` | Full client build passed; merchant home, Operations Desk, location hours and HQ, catalog/store overrides, gift cards, promotion/discount/tax error and scoped requests, support and dialogs tested. Rebase onto latest default after Phase 1 merge and retest before publishing. |
| 3 — POS, service devices and fleet | `codex/food-restaurant-ux-phase-3`, local commits through `93f5f1d4f`, based on Phase 2 `f0ad62acf` | Dedicated POS fixture and payment/shift/offline tests; KDS, kiosk, queue, runner and confirmation fixtures; managed screen 120 layout/theme/language checks, contrast, pairing/isolation/recovery and cashier keyboard gate; explicit native kiosk start/reset actions and labeled review pass staff accessibility checks. Full client build passed; rebase after Phase 2 is merged. |
| 4 — workforce | `codex/food-restaurant-ux-phase-4`, based on `93f5f1d4f` | Employee tenant shell, clock and home, schedule/availability/swaps, private pay and training implemented; dedicated personal and schedule browser fixtures, restaurant-only manager scheduling/punch corrections, unknown historical currency, and narrowed manager training scope passed. Integrated employee and clock-corrections suite passed 7/7; accessibility passed. Full client build passed; dependent release CI pending. |
| 5 — finance and statement delivery | `codex/food-restaurant-ux-phase-5`, based on `6ce7d515e` | Merchant balance/role/payout/payroll workflow, scoped customer credit and wallet states, exact statement filters and account exports, audit requests and accessible invitation workflow verified with synthetic tests. Full build and release CI pending. |
| 6 — admin/governance | Planned | Preserve existing admin chrome and authorization; test permission gates and approve/confirm states using fixture data. |

## Known audit boundaries

- Global website navigation and footer remain unchanged. Application screens use existing hide-nav/hide-footer contracts.
- Tenant identity must lead; the OxSteed mark is a small technology-provider endorsement, never restaurant ownership.
- Customer/employee/operator/device/admin variants are not interchangeable even when sharing visuals. Retain distinct permission checks, session state, location/store scope and data ownership.
- Existing RequestCreditModal double conversion was independently verified and separately approved for correction. The hotfix has exact USD/JPY/KWD and invalid-input browser tests; include it in the finance branch before release. Promotion fixed-value currency display, POS fixed discounts and two-decimal threshold conversion are additional isolated correctness fixes to be verified and tested against their actual API contracts.
- No production order, payment, payroll, clock or device mutation was placed during verification. Browser and workflow tests use fixtures.
