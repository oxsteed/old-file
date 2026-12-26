# Services functional contract verification

Five narrowly scoped fixes found while reviewing the existing Direct, Tool Rentals and Pricing journeys. These are not new service or fee policies.

| Verified flaw | Contract correction |
| --- | --- |
| Direct catalog pagination totals reconstructed from only rows/categories loaded | Actual filtered totals before pagination, independent unfiltered lifecycle inventory, correct empty/out-of-range totals and stable public/preview boundaries. |
| Direct Credit checkout used obsolete quote currency field with USD fallback | Use persisted quote_currency_code, ignore caller amount and currency, reject unknown or non-two-decimal denominations before debit because Direct quote cents contract cannot safely represent such settlement. |
| Tool browse advertised availability inconsistent with create-time booking gates | Existing date, maintenance, overdue and hold predicates; optional availableNow query; persisted rating/popularity order before pagination. |
| Tool calendar could return timezone-shifted dates or absence of maintenance after a read error | Exact date-only values, additive overdue flag, failure rather than a false empty calendar. |
| Pricing estimate could display one minor unit wrong, inaccurate scoped country rates, stale fallback, or erase zero cap | Integer arithmetic and exact safe totals; existing policy rates and applicable native minima; unavailable policy errors; additive denomination fields and zero cap preservation. |

The integrated server change (5d6779281d1a4fb6d26a96dfb7af5cfb14059f22) passed 24 focused Jest suites, 202 passed and three opt-in synthetic PostgreSQL tests skipped in the ordinary run. Re-running the exact integrated Tool Rentals suite with isolated PostgreSQL enabled passed 15/15 including all three; actual Direct SQL rehearsal against isolated migrated schema passed seven checks. No network DB, real booking, payment, wallet or external provider was used. See [Pricing contract](services-pricing-contract-audit.md) and [Tool browse/calendar](tool-rental-browse-availability-fix.md).

Known limitations: multi-currency price comparison is not an FX calculation; Direct's legacy cents contract does not establish non-two-decimal transaction settlement. Direct catalog category and service queries use separate snapshots (existing architecture); concurrent catalog edits could change the response between statements. The review does not add new rail availability or fee policy.
