# Marketplace territory royalty: paid transition and refund review

The existing territory royalty policy used the gross USD Marketplace order total and the launched agreement's configured royalty and marketing basis points. It was called only after the browser-confirmation response path, so the same order settled by signed webhook, a recovery sweep or a fully wallet-funded purchase could miss that bookkeeping. A late retry also could select new territory terms.

The canonical paid transition now uses the existing deterministic country/city/region matcher and an exact locked agreement snapshot. The order must be ordinary verified USD retail settlement, with an actual shipping territory. Pickup without a delivery point, outside-payment receipts, Hub Station HTG orders and missing jurisdiction are not guessed. The agreement must have matching USD denomination and recorded version and signatures, and the configured rates must still match the selected territory. This is evidence of the current agreement configuration at the paid event, not independent legal verification of the underlying document's contents. Existing rate values are not changed. Amounts use exact integer half-up basis-point rounding.

The pinned order/agreement/owner/rate/gross/currency revision digest is immutable. The existing append-only `platform_ledger` franchise royalty type and exact order idempotency key are used, together with the existing marketing accrual. Both are written inside a savepoint within the paid settlement transaction; a failed pair rolls back both and leaves an explicit review record, not a partial payment or fake success. Ordinary order settlement can still commit with that review. Scoped database insert guards prevent old images from posting Marketplace royalty or marketing entries without matching paid-time evidence; other restaurant, job and Direct royalties are not changed. Legacy unpinned Marketplace failed accruals are parked for review, not repriced. No historical backfill or new payout rail is introduced.

The royalty ledger remains original gross accrual evidence, not net payable or proof of payout. Card refund amount increases and the canonical order's refunded status leave a durable monotonic, review-required marker, including zero-card refunds and subsequently refunded historical orders with existing royalty/marketing evidence. The recorded card amount is not a guessed allocation of Credit/Bonus or tax. Historical records without a pinned revision are visibly unresolved. There is intentionally no automated debit or marketing reversal: the signed rule for partial/full returns, wallet tender restoration, tax/shipping, periods, settled balances and merchant/franchise liability must be approved first. Until then neither the hold nor the original ledger is represented as a cleared payout. Reconciliation records are available to existing super-admin scope at GET `/api/admin/super/marketplace-franchise-royalty-reconciliation` (read-only, paginated, no customer address or contact fields). No auto-resolution or reversal mutation is provided.

Tests: `server/scripts/marketplaceCheckoutSettlement.native.test.cjs` exercises the actual shared card and zero-card settlement paths on a disposable native PostgreSQL schema. `server/scripts/marketplaceFranchiseRoyaltyEvidence.test.cjs` additionally exercises the migration, immutable snapshot, exact rates, old-image write refusal, refund review and atomic failure in a disposable PGlite database. Synthetic provider fixtures do not authorize real funds.

## Partial wallet-only refunds and existing exact evidence

The additive settled-refund trigger marks review once an exact canonical
Marketplace refund is succeeded and settled, including partial wallet-only
returns that do not increment card refund totals or change the whole order
status. Existing exact settled rows also mark unresolved review. The transaction
and order identities must match; settled identity cannot be reassigned.
Original accruals, marketing amounts and historical ledger are untouched.
The super-admin royalty failure workspace displays original accrual evidence,
observed allocated merchandise on exact successful refund line records, and
the count of settled refunds lacking a line allocation. Null allocation is
unknown, not zero. These are observations only, not a net liability, payable
or authorization for a clawback. Historical ambiguous returns still require
authoritative original tender and line evidence; no retroactive allocation
or reversal is inferred.
