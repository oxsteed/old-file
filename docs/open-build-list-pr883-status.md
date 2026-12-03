# Open build list — PR #883 (Emile decisions applied)

Branch: `cursor/open-build-list-audit-fixes-4d01` → `old-files-claude`  
Scope: 13 decision-gated items + i18n copy for **en / fr / es / ht / ar** (shipped locales).

## Emile decisions (locked)

1. **Kiosk cash-out** — removed (`410 credit_kiosk_cash_out_removed`).
2. **Guest Credit** — re-enabled with server-bound session fingerprint, configurable caps + hourly velocity via `platform_config`.
3. **POS** — debit-then-adjust (locked #3); verified by `creditPhase4Migration.test.js`.
4. **Customer Didit** — required at/above `credit_customer_didit_spend_threshold_cents` on Credit purchases and transfers (`creditCustomerDiditGate.js`).
5. **Super-admin bootstrap** — self-approve removed; break-glass seal/unlock + distinct approver (`admin_account_request_break_glass`).
6. **Customer bank withdrawal** — server `410 credit_withdrawal_removed`; customer Credit UI shows closed-loop panel (no withdraw hero).
7. **Food cancel** — free until `received`; after acceptance requires `restaurantConsent` + prep fee from `food_order_prep_cancel_fee_cents`.
8. **Invoice mark-paid** — payment proof columns + `POST …/pay/proof`; `markInvoicePaid` requires proof and a **distinct** confirmer.

## Decision-gated item status (13/13)

| ID | Status | Evidence |
|---|---|---|
| RC-1 / RC-2 / RC-3 / RC-7 | Done | `oxsteedCreditCardService.js`, `creditKioskCashOutDispense.js`, G13 cash-out suite skip + 410 pin |
| RC-9 | Done | `purchaseWithGuestCreditInTransaction`, `creditSpendAdapter` + `serverSessionId`, `creditGuestPolicy.test.js` |
| CREDIT-P0-1 | Done | Server 410 + `OxsteedCreditPage.jsx` closed-loop panel; withdraw hero removed from `redesign.*` |
| P-3 / RC-14 | Done | `creditPhase4Migration.test.js` |
| C-12 | Done | `assertCustomerDiditForCreditSpend` on purchase + transfer in `oxsteedCreditService.js` |
| Lone super-admin bootstrap | Done | `adminAccountRequestService.js` break-glass + `adminAccountRequests.db.test.js` |
| F-1 | Done | `foodController.js` cancel preview + `emileDecisionGated.test.js` |
| BO-1 / BO-2 | Done | Migration `20261203154500_*`, `businessInvoiceMarkPaidMakerChecker.test.js`, Business Hub pay modal |

## i18n (en / fr / es / ht / ar)

Closed-loop + withdraw removal copy (`redesign.closedLoop*`, `pausedBody`, `creditDescription`, `limitsCopy`, cashier historical cash-out labels). Business Hub mark-paid maker-checker strings (`businessHub.invoiceMarkPaid*`, proof fields). Pinned by `openBuildListDecisionI18n.test.js`.

Non-shipped locales remain English fallback per project policy (no 15-locale catalog fill in this PR).

## Ops — migrations (append order)

| Migration | Purpose |
|---|---|
| `20261203021500_credit_stepup_funding_verify_action.sql` | (prior PR batch) |
| `20261203040000_credit_stepup_funding_instructions_action.sql` | (prior) |
| `20261203063000_driver_approval_two_person.sql` | (prior) |
| `20261203120000_business_api_key_hash.sql` | (prior) |
| `20261203143000_credit_guest_limits_and_closed_loop.sql` | Guest config keys, break-glass table, food/Didit thresholds |
| `20261203154500_business_invoice_mark_paid_maker_checker.sql` | Invoice proof + maker-checker columns |

### `platform_config` keys (no new env vars)

- `credit_guest_max_ticket_cents`, `credit_guest_daily_cap_cents`, `credit_guest_lifetime_cap_cents`, `credit_guest_hourly_tx_cap`
- `credit_customer_didit_spend_threshold_cents`
- `food_order_prep_cancel_fee_cents`

## Local verification (this batch)

- `server`: `emileDecisionGated`, `creditGuestPolicy`, `creditSpendAdapter`, `businessInvoiceMarkPaidMakerChecker`, `openBuildListDecisionI18n`, `creditPhase4Migration`
- `client`: `npm run build:ci`