# Open build list — PR #883 (Emile decisions applied)

Branch: `cursor/open-build-list-audit-fixes-4d01` → `old-files-claude`  
Scope: 13 decision-gated items + partial i18n (5 locales).

## Emile decisions (locked)

1. **Kiosk cash-out** — removed (`410 credit_kiosk_cash_out_removed`).
2. **Guest Credit** — re-enabled with server-bound session fingerprint, configurable caps + hourly velocity via `platform_config`.
3. **POS** — debit-then-adjust (locked #3); verified by `creditPhase4Migration.test.js`.
4. **Customer Didit** — required at/above `credit_customer_didit_spend_threshold_cents` on Credit purchases (`creditCustomerDiditGate.js`).
5. **Super-admin bootstrap** — self-approve removed; break-glass seal/unlock + distinct approver (`admin_account_request_break_glass`).
6. **Customer bank withdrawal** — already `410 credit_withdrawal_removed` (server); client strings still queued for i18n pass.
7. **Food cancel** — free until `received`; after acceptance requires `restaurantConsent` + prep fee from `food_order_prep_cancel_fee_cents`.
8. **Invoice mark-paid** — **in progress** (maker-checker + proof on business invoices).

## Decision-gated item status

| ID | Status | Notes |
|---|---|---|
| RC-1 / RC-2 / RC-3 / RC-7 | Done (server) | Cash-out API + dispense confirm `410`; G13 live cash-out tests skipped; reconciliation still reads historical ledger rows |
| RC-9 | Done (server core) | Guest purchase path restored; `serverSessionId` on food checkout |
| CREDIT-P0-1 | Partial | Server `410`; client withdraw UI/i18n pending |
| P-3 / RC-14 | Done | Existing debit-then-adjust + tests |
| C-12 | Done (spend threshold) | Payout/limit-increase Didit hooks pending if separate paths exist |
| Lone super-admin bootstrap | Done | Break-glass routes + tests |
| F-1 | Done (server) | Preview exposes `prepCancelFeeCents` / `requiresRestaurantConsent` |
| BO-1 / BO-2 | **Pending** | Business `markInvoicePaid` still single-step |

## Ops — migrations (append order)

| Migration | Purpose |
|---|---|
| `20261203021500_credit_stepup_funding_verify_action.sql` | (prior PR batch) |
| `20261203040000_credit_stepup_funding_instructions_action.sql` | (prior) |
| `20261203063000_driver_approval_two_person.sql` | (prior) |
| `20261203120000_business_api_key_hash.sql` | (prior) |
| `20261203143000_credit_guest_limits_and_closed_loop.sql` | Guest config keys, break-glass table, food/Didit thresholds |

### New `platform_config` keys

- `credit_guest_max_ticket_cents`, `credit_guest_daily_cap_cents`, `credit_guest_lifetime_cap_cents`, `credit_guest_hourly_tx_cap`
- `credit_customer_didit_spend_threshold_cents`
- `food_order_prep_cancel_fee_cents`

## i18n (en/fr/es/ht/ar)

Deferred pass still open for: CREDIT-P1-2, C-9, N-9, H-6, F-5, R-9, D-5, RC-10, BO-9, BT-8, plus withdraw/cash-out removal copy.

## Summary counts (target)

Prior: 136 done, 13 decision skips. After this batch: **≥11/13 decision items done server-side**; BO + client/i18n complete the list.