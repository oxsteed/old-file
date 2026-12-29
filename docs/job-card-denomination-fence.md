# Job card denomination and locked-plan fence

## Reproduced defect (source + synthetic only)

At protected default `a103f802b0a4d5c0ab8567be2d4df570ab9e2a02`, a synthetic hired job explicitly denominated in HTG with `job_value_cents=100000` (1,000 HTG) produced the following pure Stripe plan with international Stripe/local hold/country-fee flags off:

```json
{"jobCurrency":"HTG","jobMinor":100000,"planCurrency":"USD","planMinor":100000,"model":"direct"}
```

No database or payment-provider call was needed to reproduce it. `stripeRail.planIntent` was hardcoded to USD in legacy mode. Its sole runtime caller, `paymentController.createPaymentIntent`, read the job's minor units and passed the plan denomination to Stripe. This was not an FX conversion; the same numeric minor units would have been treated as USD. The locked job was previously checked for owner/status/rail but not the planned gross currency and amount.

## Narrow fail-closed repair

- `paymentRailPolicy.cardJobCurrency` validates every explicitly declared denomination; conflicting, malformed or unsupported values cannot default to USD. Records with neither currency field preserve the legacy USD compatibility. A non-USD card job may only proceed with the pre-existing international Stripe flag on; no flag or country/rail policy is altered.
- The card option is unavailable with the same deny reason in legacy/engine options. Legacy card acceptance refuses unavailable/mismatched native denominations before binding or spending any bonus tender. Offline and other eligible payment rails are not reconfigured.
- `stripeRail.jobCardFacts` binds normalized job currency, agreed integer minor units and existing job country. Native jobs require the persisted minor amount; there is no decimal-times-100 or FX fallback. Only a truly USD legacy job may parse the existing decimal USD amount exactly if its minor value is missing. The plan must match the agreed amount; enabled international policy logic is retained.
- `paymentController.createPaymentIntent` validates before provider account refresh, then checks the plan fields and re-reads the authoritative job under its existing lock. Amount, currency, country and helper drift fail before credit/bonus/promo or Stripe authorization creation/reuse. The existing canonical discount funding path continues to calculate the charged remainder from the agreed, locked gross amount. USD maximum uses the canonical amount as well as the historic display guard.
- Confirmable intent reuse requires both the actual provider amount/currency and the stored payment's amount/currency to match. A null legacy payment currency is USD only, never a substitute for an explicitly native denomination. A mismatch returns no provider confirmation secret and does not create another intent. Already authorized/captured/terminal behavior remains unchanged.

## Evidence and boundaries

All tests use process-local flags, mocked payment-provider methods and synthetic database rows. No actual provider, user job, charge, database mutation, country launch, config switch, or payment-policy change was performed. Tests cover legacy USD, synthetic deliberately-enabled HTG with exact 100000 minor units / HTG / synthetic 9000 policy fee, HTG/JPY/KWD card refusal without the international flag, malformed currency and missing native minor amounts, foreign amount mismatch, stale locked amount/currency/country/helper, and persisted/provider intent mismatch; acceptance and options deny before tender.

The separate `jobPaymentReauthorizationService.startCardReauthorization` uses existing stored payment currency and creates/updates replacement intents; `services/paymentRails/tips.js:createTip` uses job/persisted tip currency. Neither consumes `stripeRail.planIntent`. Existing historical payments mismatched to job currency require separate read-only reconciliation and review of reauthorization/tip/capture/recovery paths. Do not auto-convert, retry, cancel, refund, or rewrite historical financial records.

Scope-specific pricing approval is separate and remains blocked. For example, at default delivery distance 14.1 miles, delivery subtotal 2493 USD minor units has actual local-delivery fee 300 (ceil), but registry estimate 299 (half-up); legacy USD fee fallback on 1000 HTG minor units gives 100 while registry HTG quote is 71. Neither fee policy nor rounding was changed here.

All 285 focused and adjacent mocked server regressions passed across 16 suites (card intent, payment rails, job/bid, cashback, change-order reauthorization, lifecycle, queued/refund-related paths, pricing precision and registry). No schema migration, data backfill or production setting is required. Old and new application versions can run against the same schema, data and provider contracts; the new application only denies unsafe new plans. A rolling release does not fully enforce this safety fence while any previous web process remains reachable; verify both origin releases and the sole worker, all required CI, and controlled provider-mocked tests before claiming the fence is live. Existing captures/refunds and payment records remain untouched.
