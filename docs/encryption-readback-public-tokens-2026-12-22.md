# Encryption read-back public-link slice 2026-12-22

Base: origin/backup afa0b89ef. Quality/long-term prioritized, default
ON, decisions D-2820 to D-2823 (flippable). No merge, deploy,
production sweep, custody, or Coolify change in this checkpoint.

## Brief

- System it builds into: the Phase 1 v2 envelope keyring, the
  bearer-token home (`server/security/bearerTokens.js`), the
  classification registry, and the plaintext/rotation sweeper. No new
  crypto, no new key custody, no new token format.
- What it deletes: plaintext token writes and read-backs for shared
  carts, business quotes, helper quotes, and business invoices; the
  usable token copied into shared-cart message attachments and chat
  quote markers/cards; the invoice public token in internal
  notification data; the database-minted plaintext default on
  `business_quotes.token`; the sweeper's hardcoded remaining-plaintext
  surface list (now generated from `BEARER_TOKEN_SURFACES`); the
  payer-inbox and helper-dashboard public-link read-backs (replaced by
  authenticated in-app access); `newQuoteToken` and the shared-cart
  local token generator.
- Gate: `encryptionReadbackPublicTokens20261222.test.js` plus the
  registry verify script. Registry debt 5,629 -> 5,625; hashed
  columns 245 -> 249; usable-secrets debt 39 -> 35. The debt is not
  zero and this checkpoint does not claim otherwise: contact,
  address, personal content, messages, uploads, JSONB, booking
  recipient/status tokens, chat agreements, and internal lease/claim
  tokens remain named phase debt.

## D-2820: read-back links hash at rest, dual-read, swept

The four columns join `BEARER_TOKEN_SURFACES`: writers store only
`v1.<sha256(domain:token)>`, the plaintext is shown exactly once in
the response that minted it, and public lookups present candidates
(v1 hash, legacy bare SHA-256, legacy plaintext) so in-flight links
keep working. A presented stored hash yields no candidates and can
never be replayed. `matchesBearerToken` covers in-memory compares
(chat quotes); `withoutBearerToken` is the serializer guard every
read-back surface uses (`tokenOnFile` / `publicTokenOnFile` instead
of the stored form). The sweeper converts legacy plaintext in place
guarded on the exact old value, per surface, with remaining-plaintext
counts in the admin Encryption tab, now broken out per surface. The
remaining-plaintext SQL is generated from the same surface list, so a
swept surface cannot be silently omitted from the zero proof.
Migration `20261222234500_encryption_readback_public_tokens.sql`
widens the three varchar(64) columns, drops the plaintext-minting
default on `business_quotes.token` (fail closed), and converts
`business_invoices.public_token` from UUID to varchar(80) so it can
hold the hash; existing UUID text dual-reads as legacy plaintext.
It backfills nothing.

## D-2821: shared carts shown-once + authenticated by-id

Sharing mints the link shown once in the create response. The
conversation card attachment carries only `shared_cart_id`; named
shares open through authenticated by-id routes
(`/api/shared-carts/by-id/:id` view/modify/add/remove/approve, bound
to the named customer or the sharer) and the customer list returns
`tokenOnFile` plus an authenticated review URL. Open links (no named
customer) stay usable by link holders through the shown-once token;
they have no by-id reader. Legacy attachments with a token/url still
render.

## D-2822: quotes shown-once, chat cards token-free

Business quote create shows the token once; send rotates and shows
the fresh link once (the UI copies it); a lost link is replaced, not
read back, through `POST /:businessId/quotes/:quoteId/link`
(quotes.send gate, non-draft only), which invalidates the old link.
List/detail/update serializers are `tokenOnFile` only. Chat quote
markers always carry `none` in the token slot and cards carry no
token: access is the authenticated conversation participant, the
named client, or the verified guest session, which the endpoints
already enforced. Legacy markers carrying a plaintext token still
parse and dual-read against the stored hash. Helper quotes share the
chat system and the same treatment; negotiation and helper-quote
route serializers strip the token field.

## D-2823: invoices rotate on every delivery

Create (business, helper, quote conversion, recurring generation)
shows the public token once and stores the hash; replays cannot read
it back. Every send, resend, and payment reminder mints a fresh
link: rotation and email delivery share one transaction, so a failed
email rolls back and the previous link stays valid. Internal
notifications no longer carry the token (authenticated action URL
only). The payer inbox and helper dashboard open invoices in-app
instead of reading a public link back. Void still nulls the token.

## Remaining named debt after this checkpoint

5,625 columns. Next slices in spec order: booking recipient/status
token redesign, chat agreement tokens (same marker pattern as
D-2822), contact field encryption on the blind-index path, address,
then message 9.1 wiring. Internal lease/claim tokens and uploads
app-layer encryption remain named debt; neither was wired here.
