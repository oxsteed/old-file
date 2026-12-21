# Verify products checkpoint, 2026-12-21

Quality prioritized over speed. No deploy. Decisions D-2405..D-2408
(flippable).

## Long-term system
One product catalog truth in `oxsteedVerifyService`
(`PRODUCT_CATALOG` / `buildProductCatalog`) drives developer docs
and pricing (`GET /api/verify/products`), admin product/pricing
surface, tenant scopes, and availability. Sandbox is a first-class
tenant and event stamp: sandbox tenants get synthetic verdict events
at zero price for document, liveness, and assisted products, while
production tenants fail closed until the Didit provider session leg
is configured and built. Credential availability is one capability
truth (`walletPassAvailable`, `printedCardAvailable`,
`availableCredentialKinds`) shared by API refusal and identity UI.

## What this deletes
- Wallet pass buttons and the `pending_operator_pass_certificates`
  payload that presented an uncompletable native pass as issuable.
- Always-free printed-card copy regardless of prior cards or price.
- Tenant scopes with no product endpoint behind document, liveness,
  and assisted enrollment.
- Unstamped sandbox activity that could mix with production events
  or be priced as production.

## Decisions
- D-2405: catalog availability is fail-closed. Document, liveness,
  and assisted tenant products are sandbox-only until their provider
  session leg can complete; no production sale of an uncompletable
  verification event.
- D-2406: sandbox events are synthetic, zero-priced, and stamped
  `sandbox` on tenant and event; subject and consent references are
  hashed into the idempotency fingerprint only, never stored.
- D-2407: wallet passes are unavailable and refused until native
  Apple/Google signing exists; QR remains the completable credential.
- D-2408: printed-card UI follows next-card truth: first-free,
  free reissue, or paid reissue unavailable with QR/station path.

## Regression gate
`server/__tests__/verifyProducts20261221.test.js` pins catalog
availability/pricing, sandbox-only production refusal shape, wallet
refusal, printed capability wiring, routes, migration stamps, and
five-locale keys. CI exact-head full verification is the merge gate.

## Remainder
Native wallet pass signing and file generation, paid printed-card
payment leg, production Didit document/liveness/assisted session
leg, hosted tenant flow, webhooks, and station print fulfillment.
Didit Coolify values remain Emile domain.
