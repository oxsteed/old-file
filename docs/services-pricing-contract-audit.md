# Services pricing estimate contract audit

This patch changes public/snapshot estimate arithmetic, not payment rates, settlement eligibility, fees charged by providers, or FX policy.

- Reproduced a one-minor-unit rounding discrepancy for a safe integer amount of 9007199254740964 (fee 639511147086609 instead of exact 639511147086608). Quote fee, cap, and cashback calculations now use integer arithmetic; customer totals that cannot be represented exactly are rejected.
- Reject ambiguous null, boolean, empty and malformed amounts instead of coercing them to zero/one. Digit strings remain accepted.
- Country-policy job estimates previously used the global rate if the selected currency differed from the country default and if policy reads failed. Apply the existing rail rate and credit discount in the actual selected currency, and only its minimum in its default denomination. No new fee or conversion is introduced. Failed policy reads now return the existing unavailable error; absent policy uses the existing registry fallback. Unsupported country names cannot accidentally pick US policy.
- Preserve zero caps in registry, estimate and draft persistence. New explicitly denominated minimumFeeMinor/minimumFeeCurrency and maximumFeeMinor/maximumFeeCurrency fields augment the legacy DTO; bounds that do not apply are null.
- The public registry intentionally excludes invite-only and unpriced channels. Direct public quote requests for invite-only channels are still possible under the pre-existing contract, although current reviewed UI callers do not offer them. A product decision on private versus publicly quotable plans is needed before changing that visibility policy. Estimates do not guarantee rail eligibility or future transaction values.

Verification: 10 failing checks against the prior implementation; 72 passing tests across pricingQuotePrecision, pricingRegistry, paymentLayers, and feeConfigController after corrections. Existing charge engine compared using synthetic country policy rows across USD/HTG/JPY, card and Credit, small and larger amounts. No production policy reads, real provider calls or mutations. Draft test uses a mocked transaction only.
