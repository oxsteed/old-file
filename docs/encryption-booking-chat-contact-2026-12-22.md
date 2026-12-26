# Encryption booking/chat/contact slice 2026-12-22

Base: origin/backup f80914893. Quality/long-term prioritized, default
ON, decisions D-2860 to D-2863 (flippable). No merge, deploy,
production sweep, custody, or Coolify change in this checkpoint.

## Brief

- System it builds into: the Phase 1 v2 envelope keyring, the
  bearer-token home (`server/security/bearerTokens.js`), the blind-index
  primitive, the classification registry, and the plaintext/rotation
  sweeper. One new home, `server/security/contactFields.js`, owns
  contact field encryption and user contact blind indexes. No new
  crypto, no new key custody, no new token format.
- What it deletes: plaintext booking recipient/status/sponsor token
  writes and read-backs (create replay, booker/recipient/provider read
  shapes, job prefill, completion RETURNING lists); usable tokens in
  internal notifications (recipient, site contact, sponsor,
  replacement, renewal, alternate delivery); the alternate-delivery
  copy of the role token and the plaintext delivery address write; the
  local `newToken` generator; chat agreement tokens in markers, cards,
  and the client marker builder, plus `newAgreementToken`; plaintext
  booking update-email writes and plaintext dedupe/removal; the
  token-hash mute lookup that read the stored role token back.
- Gate: `encryptionBookingChatContact20261222.test.js` plus the
  registry verify script. Registry debt 5,625 -> 5,621; hashed columns
  249 -> 258; encrypted columns 40 -> 41. The debt is not zero and this
  checkpoint does not claim otherwise: users email/phone plaintext,
  address, personal content, messages, uploads, JSONB, and internal
  lease/claim tokens remain named phase debt.

## D-2860: booking links hash at rest, shown once, authenticated in-app

`booking_requests.recipient_token`, `booking_requests.status_token`,
and `booking_sponsorships.invite_token` join `BEARER_TOKEN_SURFACES`:
writers store only `v1.<sha256(domain:token)>`, plaintext is shown
exactly once (create, contact replacement, renewal, sponsor invite),
and lookups present candidates (v1 hash, legacy bare SHA-256, legacy
plaintext) so in-flight links keep working. A presented stored hash
yields no candidates and can never be replayed. Account recipients,
site contacts, and sponsors open the booking authenticated; internal
notifications carry `/my-bookings`, never a token, because a
notification row would store the plaintext link. The sponsor invite
email still carries the shown-once link to its holder. Read shapes
carry `statusTokenOnFile` / `recipientTokenOnFile` /
`inviteTokenOnFile` only; the provider inbox no longer receives the
site-contact credential in its transform. A lost link is replaced, not
read back: renewal rotates both links, and the booking card shows the
fresh links once with copy, or the on-file note with a renew action.
Idempotent create replays return on-file flags only.

Alternate delivery no longer copies the role token. Each delivery
mints its own hashed credential on `booking_link_deliveries.token`,
resolving to its link kind for that booking only (public status,
recipient respond, token endpoints, renewal request). Renewal,
revocation, replacement, and guest-access removal revoke deliveries
with the role link, preserving the old shared-token kill semantics
without sharing the credential. The delivery address is recorded only
as `delivered_to_email_blind_index`; legacy plaintext addresses are
reduced to the index and nulled by the sweeper.

## D-2861: chat agreements token-free, same marker pattern as D-2822

`chat_agreements.token` joins `BEARER_TOKEN_SURFACES`. Share and
revise store only the v1 hash and never show it; markers always carry
`none` in the token slot and cards carry `tokenOnFile` instead of the
token, so the admin conversation view is token-free through the same
serializer. Access is the named conversation participant, the verified
guest session, business/helper/sharer, or a legacy marker token
dual-read through `matchesBearerToken`. The client marker builder and
agreement card no longer embed or present a card token; only a legacy
marker token is still presented.

## D-2862: contact encryption on the blind-index path

`booking_link_update_emails.email` moves to `email_encrypted`
(contact DEK, AAD bound to `booking_id`) plus `email_blind_index`
(HMAC, contact-email purpose). Registration writes ciphertext and
index only and dedupes on the blind-index unique index; removal
deletes by blind index with legacy plaintext dual-read; mail senders
decrypt at send time and skip a row whose ciphertext cannot decrypt
(fail closed, logged, never a guessed address). The sweeper converts
legacy rows guarded on the exact plaintext and nulls it in the same
update; the column stays tagged debt until the zero-plaintext proof,
then a later checkpoint drops it. The encrypted column is registered
for key rotation.

`users.email_blind_index` and `users.phone_blind_index` are live: the
main account writers (verified registration finalize, helper
registration, `userModel.create`, email-change apply) populate them,
login and both booking contact-by-email resolvers dual-read
`email_blind_index = $n OR email = $m`, and the sweeper backfills
missing indexes guarded on the exact email/phone. Other account
creation paths leave the index null until the sweep; dual-read keeps
login working meanwhile. `users.email`/`phone` plaintext stays named
phase2-contact debt: it is read across the product with unique/login
semantics, so field-encrypting it needs the full dual-read cutover,
which this slice does not claim. The blind-index path is the proven
first leg, as D-2642 ran it on pending registrations.

## D-2863: UI, admin, locales, exact remaining proof

The booking card renders shown-once links with copy and a
cannot-be-shown-again note in five locales, or the on-file note with
renewal; replacement and renewal capture the fresh links into card
state. The replace form now sends `kind` (the server also accepts the
old `role` field). The admin Encryption tab shows the contact
encryption and user blind-index remaining counts beside the
per-surface bearer counts, and the sweeper now counts per-surface
bearer remaining exactly after a sweep instead of leaving the dry-run
floor in place. New copy is in en/es/fr/ht/ar with sharded catalogs
regenerated.

## Remaining named debt after this checkpoint

5,621 columns. Next slices in spec order: users contact field
encryption cutover on the live blind indexes, address, then message
9.1 wiring. Internal lease/claim tokens, franchise/household invite
tokens, and uploads app-layer encryption remain named debt; none was
wired here.
