# Retail shipping operational pricing

The retail checkout price book is configurable only for the existing US destinations: continental US, Alaska and Hawaii. Installing the code or drafting/approving a policy does not enable a new tariff. The operational pricing release gate remains off by default. Existing international estimates from the legacy utility are not orderable and are not editable checkout zones.

| Existing zone | Base USD | Each additional cart line | Maximum charged cart lines |
|---|---:|---:|---:|
| Continental US | 5.00 | 0.50 | 10 |
| Alaska | 15.00 | 2.00 | 10 |
| Hawaii | 15.00 | 2.00 | 10 |

Included weight is 80 ounces per cart line, and excess weight is 5 cents per ounce, rounded once after multiplication. The checkout's existing basis is product lines, not sum of physical units. The cart presently lacks reliable measured package weights, so actual checkout keeps passing zero; the administrator's hypothetical weight preview does not imply that real parcels have been weighed and cannot charge a customer. No fallback zone or currency conversion is introduced.

The same server formula computes checkout session estimates, actual new card intents, manual-proof pricing, and nonbinding admin scenarios. Reviewed terms must pass strict complete-field and range validation, and an enabled policy lookup failure refuses a new quote. A created order records its exact shipping charge and operational policy revision (0 for the legacy baseline, NULL for historical orders and pickup). The database refuses changes to accepted versioned shipping amounts; no existing orders are backfilled.

A still-payable exact pending card order uses its accepted shipping amount, even during policy changes. Other terms must still match and the processor's exact amount is revalidated. A changed tender or other term requiring a different shipping amount returns a conflict with the buyer's scoped pending order ID; the buyer can explicitly cancel via the existing verified processor-cancellation workflow, then review a fresh total. No automatic cancellation is performed in that divergent-price path. Already recorded outside-payment proofs replay their exact original account, order, amount, fulfillment, promo and proof fingerprint without repricing the cart. Changed proof or cart terms conflict. No money movement is created by the preview or manual proof replay.

No provider credentials, real customer records or live tariff changes are required for verification.
