# Statements coverage audit

Audit date: 2026-12-25. This inventory traces customer-facing financial
surfaces against the shared Statements center and the monthly overview. It is
the evidence for deciding whether a surface belongs in the five monthly
statement products, the customer spending summary, or a separately scheduled
report link.

| Activity or balance | Authoritative surface | Statements treatment | Decision |
| --- | --- | --- | --- |
| Personal OxSteed Credit balance and posted activity | `oxsteed_credit_accounts`, `credit_statement_documents` | `oxsteedCredit` monthly account statement | Included |
| Restaurant customer wallet balances and ledger activity | `food_customer_wallet_accounts`, `credit_statement_documents` | `restaurantCredit` monthly account statement | Included |
| Restaurant settlement, receivables, verified payouts | `settlement_statement_documents`, settlement journal | `restaurantSettlement` monthly statement, with location-scoped members routed to reports only | Included |
| Helper and local-delivery earnings, adjustments, and settled payouts | `settlement_statement_documents`, helper payout ledger | `helperEarnings` monthly statement; weekly delivery report remains a linked scheduled report | Included and linked |
| Business invoices, receivables, payables, settlements, and reserves | `settlement_statement_documents`, business finance tables | `business` monthly statement per business and currency; restaurant reports remain linked | Included and linked |
| Personal customer spending and refunds | Credit, restaurant wallet, job payments, food orders, marketplace, and local delivery ledgers | Monthly overview spending summary; refunds reduce the month they arrive | Included |
| Affiliate commissions and payout history | `/affiliate/:programId/statements`, affiliate payout ledger | Existing affiliate statements remain on `/affiliate`, linked from Statements | Separate schedule, linked |
| Restaurant scheduled operations, payroll, and report exports | `/restaurants/:restaurantId/scheduled-reports` and merchant reports | Existing business report page remains the source of record, linked per authorized business | Separate schedule, linked |
| Annual helper and business tax summary | `/api/tax/summary`, `/tax-reports` | Annual summary remains separate from monthly overview and is linked from Statements | Separate schedule, linked |
| Lender commitments, interest payouts, principal returns, and tax statements | `/lender/dashboard`, `/api/lender/tax-statements/:year` | Investment product remains on the lender dashboard; eligible participants now get a Statements link | Separate schedule, linked |
| Subscriptions, one-off invoices, tool-rental invoices, consulting purchases, loyalty points, and cashback rewards | Product-specific invoice, booking, consulting, loyalty, and rewards pages | No shared monthly statement contract or period-end balance in the current product model | Keep on original product pages; do not fold into the five statements or customer spending total without an authoritative period ledger |
| Offline/direct payments and external gift-card evidence | Off-platform or operator-supplied records | OxSteed does not hold the funds or have a complete authoritative ledger | Explicitly excluded; never present as an OxSteed statement amount |

## Completeness checks

- `server/services/statementCenterService.js` has exactly five monthly product
  builders: OxSteed Credit, Restaurant Credit, restaurant settlement, helper
  earnings, and business.
- `server/services/customerSpendingSummaryService.js` has six customer-charge
  adapters. Each adapter separates gross charges from refunds, and the result
  is currency-separated before the overview or PDF is rendered.
- `client/src/pages/food/StatementCenterPage.jsx` links every separately
  scheduled report found in this audit: weekly delivery, per-business
  restaurant reports, affiliate statements, annual tax summary, and eligible
  lender tax statements.
- Account statements and the monthly overview remain the source of record for
  historical balances. Linked reports are not merged into the monthly overview
  because they use different schedules or authoritative ledgers.
- `npm run verify:statement-history -- --from YYYY-MM --to YYYY-MM` is the
  read-only operator audit for historical issuance. It checks every period and
  product for a completed issuance run, complete non-skipped jobs, and a
  resolved immutable archive document. The canonical command ships in
  `server/scripts/` so it can run inside the deployed image. It never retries
  jobs or changes data.

## Verification status

Local verification for this implementation ran on 2026-12-25:

- `npm run build:ci` in `client/` passed, including locale parity, reference
  checks, TypeScript, Vite, and emitted-asset verification.
- Focused Statements tests passed 30 checks covering account grouping,
  freshness, credit statements, and report definitions.
- `node --test scripts/statementCenter.browser-check.cjs` passed all 4 browser
  scenarios across five locales, both themes, responsive widths, account
  selection, correction handling, and download behavior.
- The disposable PostgreSQL statement suites previously passed 193 tests across
  10 focused suites, including monthly overview readiness and refund-aware
  spending.
- `node --test scripts/audit-statement-history.test.cjs` passed all 3 audit
  contract tests. The same SQL ran against the disposable Colima PostgreSQL
  environment after five synthetic complete runs were inserted and returned
  PASS for all five products with zero expected jobs. This validates the audit
  query and schema wiring, not production records.

Production rollout, live report delivery, and historical completeness against
  production records still require an operator-authorized deployment and a
post-deploy sample of each account class. Run the command above after that
deployment, then sample personal, restaurant-wallet, settlement, helper, and
business scopes in the authenticated Statements center. This audit does not
claim those production checks have happened until that command and sample are
recorded against the deployed release.
