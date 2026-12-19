# Payout rail abstraction (2026-12-18)

Quality and long-term stability over speed. Money fails closed.

## Brief

- **System it builds into:** one outbound payout rail registry
  (`server/services/payoutRails/`) is the only code that may create a
  provider transfer, a connected-account payout, or a transfer reversal.
  Every existing executor (affiliate, restaurant, lender, Credit
  settlement, Credit withdrawal, platform-hold settlement, cancellation
  fee helper share, bonus settlement top-up/reversal, instant payout)
  calls the rail with a named purpose, a positive integer minor amount,
  a three-letter currency, a Connect destination, and a deterministic
  idempotency key. The rail validates all of that before any provider
  call and refuses a provider response with no durable reference id.
- **What it deletes:** every direct `transfers.create`,
  `transfers.createReversal`, and `payouts.create` call outside the rail
  adapter; the dead, unguarded `stripeService.releaseEscrow` (no
  callers, no idempotency key, a PaymentIntent passed as
  `source_transaction`); the lender path that recorded a payout as
  initiated/released with a null transfer when Stripe was unconfigured
  or the amount was not positive; the cancellation-fee transfer's
  missing idempotency key.
- **Gate that prevents regression:**
  `server/__tests__/payoutRailAbstraction.test.js` scans the server tree
  and fails if any file outside `server/services/payoutRails/` creates a
  provider transfer/payout/reversal, and proves the rail refuses
  unknown purposes/rails, non-positive or fractional amounts, malformed
  currency/destination/idempotency keys, missing provider clients, and
  reference-less provider responses without calling the provider.

## Activation boundary

The abstraction ships default ON as code: there is no flag that routes
around it. It does not enable live money movement. Existing activation
guards stay exactly where they were and remain Emile's domain:
`PAYOUT_PROCESSOR_ENABLED` for the restaurant processor, permission
grants, step-up and dual approval on admin executors, the Credit rail
kill switch and legal-clearance flags, sanctions screening, claimed
outbox/ledger rows, and provider credentials in the deployment
environment. Provider payloads and existing idempotency keys are
preserved byte-for-byte so an in-flight retry across this deploy
dedupes at the provider instead of double-paying; the only new key is
the cancellation-fee transfer, which previously had none.

No user-visible strings are added, so no locale catalog changes are
needed; the five-locale rule applies to any future surface that names
rail state to users.
