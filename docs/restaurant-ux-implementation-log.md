# Restaurant UX implementation evidence

This log accompanies `restaurant-ux-redesign-roadmap.md` and the 127-surface coverage matrix. The release gates remain source, synthetic local testing, then GitHub required checks and default-branch PR merge. Screenshots use illustrative fixture restaurants and orders; they do not indicate production records.

## Phases

| Wave | Local implementation | Verification and release |
| --- | --- | --- |
| 1 — customer ordering | `codex/food-restaurant-ux-phase-1`, [PR #1419](https://github.com/oxsteed/old-file/pull/1419) | Original discovery/menu/cart/checkout/tracking, locale and currency synthetic fixtures passed. Footer and installed-mode tests updated for the real new UI; desktop and phone Chromium passed. Integrated latest Resources merge; combined footer, Resources built-entry and installed-mode matrix passed; merged into default at cd230060f. |
| 2 — merchant workspace | `codex/food-restaurant-ux-phase-2`, local commit `ef48010ca`, based on original Phase 1 `00bd6c6c8` | Full client build passed; merchant home, Operations Desk, location hours and HQ, catalog/store overrides, gift cards, promotion/discount/tax error and scoped requests, support and dialogs tested. Rebased and full client build passed; [PR #1420](https://github.com/oxsteed/old-file/pull/1420) published, CSS-only fixture fix pushed, required-check rerun pending after a browser fixture loader correction and merge of the separate credit-request fix. |
| 3 — POS, service devices and fleet | `codex/food-restaurant-ux-phase-3`, local commits through `93f5f1d4f`, based on Phase 2 `f0ad62acf` | Dedicated POS fixture and payment/shift/offline tests; KDS, kiosk, queue, runner and confirmation fixtures; managed screen 120 layout/theme/language checks, contrast, pairing/isolation/recovery and cashier keyboard gate; explicit native kiosk start/reset actions and labeled review pass staff accessibility checks. Full client build passed; rebase after Phase 2 is merged. |
| 4 — workforce | `codex/food-restaurant-ux-phase-4`, based on `93f5f1d4f` | Employee tenant shell, clock and home, schedule/availability/swaps, private pay and training implemented; dedicated personal and schedule browser fixtures, restaurant-only manager scheduling/punch corrections, unknown historical currency, and narrowed manager training scope passed. Integrated employee and clock-corrections suite passed 7/7; accessibility passed. Full client build passed; dependent release CI pending. |
| 5 — finance and statement delivery | `codex/food-restaurant-ux-phase-5`, based on `6ce7d515e` | Merchant balance/role/payout/payroll workflow, scoped customer credit and wallet states, exact statement filters and account exports, audit requests and accessible invitation workflow verified with synthetic tests. Full build passed; dependent release CI pending. |
| 6 — admin/governance | `codex/food-restaurant-ux-phase-6` local commit `cf26ac447` based on `adc216d14` | Implemented admin queue/detail, restaurant record scopes, credit and amount display, truthful approvals, support step-up/dual-approval, media review, wallet integrity/reconciliation, shared credit view. Synthetic operations, finance, support/integrity and credit-admin browser scenarios passed. Full local client build passed (1,519 assets verified); dependent release CI pending. |

## Known audit boundaries

- Global website navigation and footer remain unchanged. Application screens use existing hide-nav/hide-footer contracts.
- Tenant identity must lead; the OxSteed mark is a small technology-provider endorsement, never restaurant ownership.
- Customer/employee/operator/device/admin variants are not interchangeable even when sharing visuals. Retain distinct permission checks, session state, location/store scope and data ownership.
- Existing RequestCreditModal double conversion was independently verified and separately approved for correction. [PR #1421](https://github.com/oxsteed/old-file/pull/1421) merged after exact USD/JPY/KWD and invalid-input browser tests. The same fix is present in local finance source. Fixed-discount currency and POS approval thresholds were separately corrected and verified in 36 targeted tests; publish that isolated branch `codex/merchant-discount-currency-fix` (local `12bf0df09`, based on pre-merge Phase 2 `249c16832`) after merchant PR merges. No policy/approval or ledger changes.
- No production order, payment, payroll, clock or device mutation was placed during verification. Browser and workflow tests use fixtures.

## Cross-sector overlap for next redesign groups

The next three inventory files supplied by the owner list 146 existing source files (61 delivery/logistics, 60 credit/money/payments/statements, 25 investing/lending/affiliate/referrals). All paths resolve. Eleven of the credit files overlap the restaurant admin/foundation matrix; the nested CreditFundingSubmissionsSection and previously redesigned ReferralsPage are two additional completed or pending-release overlaps. Reuse their verified treatment and avoid duplicate redesign; still check the non-restaurant workflow-specific variants.

## Release dependency checkpoint

Restaurant Phase 1 and the credit-request bugfix are already merged. Phase 2 is open against default with ordinary auto-merge enabled. Subsequent locally verified phases remain in isolated committed branches, intentionally awaiting their verified parent PRs before rebasing and publishing. Delivery wave 1 starts from the final restaurant local commit; the new sector inventory records prior overlaps so the next waves do not recreate the same UI.
