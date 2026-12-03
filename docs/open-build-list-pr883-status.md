# Open build list — PR #883 (Emile decisions applied)

Branch: `cursor/open-build-list-audit-fixes-4d01` → `old-files-claude`  
**Head:** `e4855c679` (pushed)  
PR: [#883](https://github.com/oxsteed/old-file/pull/883)

## Decision-gated items (13) — implementation status

| ID | Status | Primary commit(s) |
|---|---|---|
| RC-1 / RC-2 / RC-3 / RC-7 (kiosk cash-out removed) | **Done** | `d7bae9266`; CI rehearsal `76c422c40` |
| RC-9 (guest Credit + server session) | **Done** | `d7bae9266`; adapter tests `475d6dd92`, `76c422c40` |
| CREDIT-P0-1 (customer withdraw removed / closed-loop UI) | **Done** | `d7bae9266` (server); `475d6dd92` (client + i18n) |
| P-3 / RC-14 (POS debit-then-adjust) | **Done** | pre-existing; verified in batch (no code change this PR) |
| C-12 (customer Didit spend threshold) | **Done** | `d7bae9266` (purchase); `475d6dd92` (transfer); fixtures `76c422c40`, `e4855c679` |
| Lone super-admin bootstrap (no self-approve; break-glass) | **Done** | `d7bae9266`; break-glass approve path `e4855c679` |
| F-1 (food cancel consent + prep fee) | **Done** | `d7bae9266`; preview test `76c422c40` |
| BO-1 / BO-2 (invoice mark-paid proof + maker-checker) | **Done** | `475d6dd92`; settlement flow `1cb4b089b`, `e4855c679` |

**Product reading:** all 13 decision-gated behaviors are implemented on the branch. CI was still being aligned via test-fix commits (`76c422c40` … `e4855c679`); not re-polled on wrap-up.

## i18n — five shipped locales (en / fr / es / ht / ar)

Decision-scoped copy shipped in this PR (not a full open-build “15 locale gap” sweep):

| Audit ID | Status | Notes / commit |
|---|---|---|
| CREDIT-P1-2 / RC-10 (Credit closed-loop `redesign.*`, no withdraw hero) | **Done** | `475d6dd92`; pin `openBuildListDecisionI18n.test.js` |
| BO-9 (Business Hub mark-paid / proof strings) | **Done** | `475d6dd92` + legacy `businessHub` in `client/src/locales/*.json` |
| RC-7 (cashier historical cash-out filter labels) | **Done** | `475d6dd92` (`cashier.typeCashOutHistorical`, etc.) |
| C-9, N-9, H-6, F-5, R-9, D-5, BT-8 (broad catalog parity) | **Not in this PR** | Shipped locales already carried full Credit catalogs per audit; this batch only added decision-specific strings above. No 15-locale fill. |

Non-shipped locales: English fallback unchanged (project policy).

## Migrations (append order on branch)

1. `20261203021500_credit_stepup_funding_verify_action.sql` (prior)
2. `20261203040000_credit_stepup_funding_instructions_action.sql` (prior)
3. `20261203063000_driver_approval_two_person.sql` (prior)
4. `20261203120000_business_api_key_hash.sql` (prior)
5. `20261203143000_credit_guest_limits_and_closed_loop.sql` — guest caps, break-glass table, Didit/food `platform_config` keys
6. `20261203154500_business_invoice_mark_paid_maker_checker.sql` — invoice proof + maker-checker columns

## Config (no new env vars)

`platform_config`: `credit_guest_*` caps, `credit_customer_didit_spend_threshold_cents`, `food_order_prep_cancel_fee_cents`.

## Local verification (wrap-up)

- `client`: `npm run typecheck` (pass)
- Prior batch: `client npm run build:ci`, server Jest pins listed in earlier commits