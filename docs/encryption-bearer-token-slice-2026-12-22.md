# Encryption usable-secrets slice 2026-12-22

Base: origin/backup c59d00a55. Quality/long-term prioritized, default
ON, decisions D-2640 to D-2643 (flippable). No merge, deploy,
production sweep, custody, or Coolify change in this checkpoint.

## Brief

- System it builds into: the Phase 1 v2 envelope keyring, blind-index
  primitive, JSONB per-value gate, classification registry, and
  plaintext/rotation sweeper. One new home,
  `server/security/bearerTokens.js`, owns bearer-token issuance and
  lookup so surfaces cannot drift back to plaintext storage.
- What it deletes: plaintext token writes for pending registrations,
  email verification, business invite (vortex) tokens, email and
  newsletter unsubscribe tokens, and both learner link tokens; the
  inert-token plaintext in the vortex list serializer; the token
  read-back in learner list/revoke serializers (shown once at
  creation, `tokenOnFile` after); the bare SHA-256 of the 6-digit SMS
  opt-in code; plaintext style-guide terms in JSONB; 14 false or
  converted registry debt entries (reset, email-change, OTP, and
  session refresh columns were already hashed and are now recorded
  truthfully).
- Gate: `encryptionBearerTokens20261222.test.js` plus the registry
  verify script. Registry debt 5,630 to 5,616; hashed columns 227 to
  243 (two new blind-index columns included); usable-secrets debt
  53 to 39. The debt is not zero and this checkpoint does not claim
  otherwise: contact, address, personal content, messages, uploads,
  and 541 JSONB columns remain named phase debt.

## D-2640: bearer tokens hash at rest, dual-read, swept

`issueBearerToken()` mints a 256-bit hex token shown exactly once to
its holder and stores `v1.<sha256(domain:token)>`. Lookups present
candidates (v1 hash, legacy bare SHA-256, legacy plaintext) through
`token = ANY($n::text[])`, so in-flight links keep working during the
dual-read window. The plaintext sweeper converts legacy rows in place
guarded on the exact old value, per surface, with remaining-plaintext
counts in the admin Encryption tab; bare-hash rows cannot be
recomputed and expire or consume on their existing TTLs. Registration
resume cannot hand back a hash, so the OTP proof rotates the pending
token guarded on the stored form. Migration
`20261222220000_encryption_bearer_token_hashing.sql` widens the three
columns whose width assumed 64-char plaintext, relaxes the learner
link length checks to the stored shape, and backfills nothing.

Surfaces converted: `pending_registrations.token`,
`users.email_verify_token`, `business_invite_tokens.token`,
`email_unsubscribe_tokens.token`,
`newsletter_subscribers.unsubscribe_token`,
`learner_portfolio_links.token`,
`learner_application_result_links.token`. Reset and email-change
tokens moved onto the same home (writers now store v1, readers
dual-read the legacy bare hash). Remaining usable-secret debt is
mostly read-back tokens (booking recipient/status, shared carts,
quotes, agreements, invoices) and internal lease/claim tokens; each
needs its read-back surface redesigned to shown-once or authenticated
access before hashing, and stays named debt until then.

## D-2641: low-entropy codes HMAC, fail closed

The SMS opt-in code was a bare SHA-256 of a 6-digit code, enumerable
offline after a database read. It now stores
`v1.<HMAC(secret, domain:code)>` through `hashLowEntropyCode`, which
throws when neither `OTP_HMAC_SECRET` nor `JWT_SECRET` is set instead
of storing an enumerable hash. Legacy bare hashes dual-read until
their 15-minute expiry.

## D-2642: pending contact blind indexes

`pending_registrations.email_blind_index` and `phone_blind_index`
(HMAC, contact-email/contact-phone purposes) are populated by both
registration writers, backfilled by the sweeper guarded on the exact
email/phone, and used by registration resume lookup
(`email_blind_index = $2 OR email = $1` dual-read). The plaintext
email/phone columns stay named phase2-contact debt until field
encryption with blind indexes lands for users and pending rows;
this slice proves the index path on the registration surface first.

## D-2643: style-guide terms JSONB encryption

Owner-typed writing style-guide terms are S3 personal content. The
writer now encrypts the terms array whole under the jsonb DEK through
`encryptJsonbPayload`, AAD bound to the owning user or business;
reads decrypt, legacy plaintext arrays dual-read. `terms` joins the
S3 JSONB key class so unknown writers fail closed on it. The column
stays tagged phase-jsonb debt until the JSONB sweep converts legacy
rows, matching the verify-audit precedent.

## Remaining named debt after this checkpoint

5,616 columns: personal 3,834, messages 685, JSONB 541, contact 159,
address 130, uploads 130, usable secrets 39, hashing 46, payroll 27,
identity-tax 18, background 7. Next slices in spec order: read-back
token redesigns (booking/shared-cart/quote links), contact field
encryption on the blind-index path, address, then message 9.1 wiring.
Uploads app-layer encryption and address encryption were not wired
here: both need per-surface read-path redesigns that a partial wiring
would break in unreviewed seams.
