# Verify products build, 2026-12-22

Quality and long-term stability prioritized over speed. Base backup
9186afe75. No merge, deploy, legal determination, or live money in
this build. Decisions D-2513..D-2518 (flippable; renumbered twice
as Local Economy P2 took D-2501..D-2505 and encryption remainder
took D-2507..D-2512 on backup).

## Long-term system

One Verify product platform in `oxsteedVerifyService`, with wallet
generation in `verifyWalletPass` and the provider bridge in
`verifyProviderClient`:

- One catalog truth (`buildProductCatalog`) drives the public
  docs/pricing page (`/verify/products`), `GET /api/verify/products`,
  admin, and tenant availability. Availability is computed from real
  capability: external kill switch, per-product provider workflow
  configuration, and assisted station network. A product is
  production-available only when its full leg can complete.
- External document and liveness checks are hosted provider sessions
  (Didit bridge, shortest retention, delete-with-session): tenant
  creates a session, subject completes at the provider, the signed
  provider webhook settles exactly one priced verdict event, and the
  tenant learns it by signed webhook delivery (outbox with retries)
  or polling. Assisted enrollment is a tenant referral bound to an
  active station; the station operator who ran the procedure settles
  it. Sandbox tenants keep synthetic zero-priced verdicts, stamped.
- Wallet passes are real signed artifacts: Apple `.pkpass`
  (PKCS#7-signed manifest) and Google Wallet save links (RS256 JWT),
  issued only when operator signing configuration is complete and
  parseable. Otherwise the kind is unseen in the UI and refused by
  the API. Pass contents are claims only: OxSteed ID, tier, entity,
  QR credential token, expiry, not-government-ID. No photo, name,
  document number, or biometric data.
- Printed QR cards are a fulfillment system: every printed credential
  creates a print job. Free first card and free reissue print at once
  (self-print or station queue). A paid reissue is orderable only as
  a station job: the card token is withheld until the station
  operator confirms payment collected in person and marks it printed,
  so no unpaid card can prove tier and no live money rail is touched.
  Reissue rotates the prior card of the same kind.
- Tenants are invite-only by construction: only an admin creates a
  tenant and issues scoped keys; there is no self-serve signup, and
  the catalog says so. Orderable-only: UI and catalog never present
  a product, pass, or card that cannot complete.

## What this deletes

- The hardcoded `sandbox_only` catalog and the production refusal
  that made document, liveness, and assisted products unsellable
  even when configured.
- The blanket wallet-pass refusal and `walletPassAvailable: false`
  literal; availability is now capability truth per wallet.
- The paid-reprint dead end (`verify_printed_card_payment_required`
  with no path); paid reissue now has a completable station path.
- Caller-asserted tenant billing on enrollment sessions: a user can
  no longer name a tenant on a self-created session and bill it.
  Tenant assisted billing exists only through tenant referral
  sessions the tenant created with its own key.
- Unstamped or double-settled provider verdicts: settlement is
  idempotent per session and per tenant idempotency key, and the
  provider decision payload (document data) is never stored; only
  the verdict, price, and hashed references persist.

## Decisions

- D-2513: production document/liveness availability requires the
  per-product Didit workflow env (`DIDIT_VERIFY_DOCUMENT_WORKFLOW_ID`,
  `DIDIT_VERIFY_LIVENESS_WORKFLOW_ID`) plus `DIDIT_API_KEY` and
  `DIDIT_WEBHOOK_SECRET`; unset means sandbox-only, fail closed.
  Price is quoted at session creation and charged (recorded) once
  on a terminal verdict; expired or abandoned sessions record no
  event and no price.
- D-2514: tenant webhooks are signed HMAC-SHA256 over
  `timestamp.body` with a secret shown once and stored encrypted;
  deliveries are an outbox with bounded retries and a tenant/admin
  retry path. Webhook URLs must be public HTTPS (SSRF guard).
- D-2515: wallet signing keys are operator env only
  (`APPLE_WALLET_*`, `GOOGLE_WALLET_*`); no key, no pass, no button.
  Pass revocation is online-verify plus expiry until Apple/Google
  push update credentials exist (Emile domain).
- D-2516: paid printed reissue settles at the station in person;
  token withheld until printed. Printed-card currency is admin
  config (`printed_card_currency`, USD or HTG), default USD.
- D-2517: assisted tenant sessions settle only by the operator of
  the bound station presenting the referral code and the enrolled
  OxSteed ID at Tier 1 or above for a pass; fail and review settle
  without an identity. One settlement, one priced event.
- D-2518: sell events, never biometric data, remains structural:
  no route, webhook, pass, card, or admin surface returns an
  embedding, face, document image, document number, or candidate
  identity, and there is no searchable gallery.

## Regression gate

`server/__tests__/verifyProducts20261222.test.js` pins catalog
capability truth, provider session and settlement shape, tenant
webhook signing and SSRF guard, wallet generation and refusal,
print-job payment withholding, invite/orderable honesty, migration
shape, and five-locale keys. The 2026-12-21 gate is updated to the
new truth. Full server suite and client `build:ci` before push;
CI exact-head is the merge gate.

## Remainder (named, not hidden)

Apple/Google pass push updates and revocation push (needs wallet
push credentials), Google Wallet class creation and Apple pass
type registration in the operator consoles, paid card payment by Credit or card rail (needs
a money decision), provider accuracy evaluation on Haitian
documents, tenant self-serve onboarding (deliberately invite-only),
and all Coolify values, wallet certificates, Didit workflow
configuration, legal, and deploy (Emile domain).
