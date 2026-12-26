# Restaurant UX implementation evidence

This log accompanies `restaurant-ux-redesign-roadmap.md` and the 127-surface coverage matrix. The release gates remain source, synthetic local testing, then GitHub required checks and default-branch PR merge. Screenshots use illustrative fixture restaurants and orders; they do not indicate production records.

## Phases

| Wave | Local implementation | Verification and release |
| --- | --- | --- |
| 1 — customer ordering | `codex/food-restaurant-ux-phase-1`, [PR #1419](https://github.com/oxsteed/old-file/pull/1419) | Original discovery/menu/cart/checkout/tracking, locale and currency synthetic fixtures passed. Footer and installed-mode tests updated for the real new UI; desktop and phone Chromium passed. Integrated latest Resources merge; combined footer, Resources built-entry and installed-mode matrix passed; release CI still pending at checkpoint. |
| 2 — merchant workspace | `codex/food-restaurant-ux-phase-2`, local commit `ef48010ca`, based on original Phase 1 `00bd6c6c8` | Full client build passed; merchant home, Operations Desk, location hours and HQ, catalog/store overrides, gift cards, promotion/discount/tax error and scoped requests, support and dialogs tested. Rebase onto latest default after Phase 1 merge and retest before publishing. |
| 3 — POS, service devices and fleet | `codex/food-restaurant-ux-phase-3`, local commits through `93f5f1d4f`, based on Phase 2 `f0ad62acf` | Dedicated POS fixture and payment/shift/offline tests; KDS, kiosk, queue, runner and confirmation fixtures; managed screen 120 layout/theme/language checks, contrast, pairing/isolation/recovery and cashier keyboard gate; explicit native kiosk start/reset actions and labeled review pass staff accessibility checks. Full client build passed; rebase after Phase 2 is merged. |
| 4 — workforce | `codex/food-restaurant-ux-phase-4`, based on `93f5f1d4f` | Employee tenant shell, clock and home, schedule/availability/swaps, private pay and training implemented; dedicated personal and schedule browser fixtures, restaurant-only manager scheduling/punch corrections, unknown historical currency, and narrowed manager training scope passed. Integrated employee and clock-corrections suite passed 7/7; accessibility passed. Full build and release CI pending. |
| 5 — finance and statement delivery | Planned | Keep role/ledger/payment math boundaries; test exact currency, scopes and approval states. |
| 6 — admin/governance | Planned | Preserve existing admin chrome and authorization; test permission gates and approve/confirm states using fixture data. |

## Known audit boundaries

- Global website navigation and footer remain unchanged. Application screens use existing hide-nav/hide-footer contracts.
- Tenant identity must lead; the OxSteed mark is a small technology-provider endorsement, never restaurant ownership.
- Customer/employee/operator/device/admin variants are not interchangeable even when sharing visuals. Retain distinct permission checks, session state, location/store scope and data ownership.
- Existing promotion fixed-value currency display and two-decimal conversion assumptions are separately tracked for financial correctness review; do not silently change amounts during presentation-only work.
- No production order, payment, payroll, clock or device mutation was placed during verification. Browser and workflow tests use fixtures.
