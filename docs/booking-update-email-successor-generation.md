# Booking update-email successor generation (additive, source OFF)

This bounded family is based on actual default
`2dc21e9d6665ffc20da9e220398921102ba3d8d8` and the landed blind-index
generation foundation. The additive migration
`20261227052200_booking_update_email_successor_indexes.sql` creates
an isolated private candidate sidecar. No source row is modified,
no lookup or product writer switched, no notification run, old
root changed, key configured, production sweep or activation.
All independent proof/apply/dual-write/read/coverage gates are
literal OFF. The existing delivery HMAC evidence is **not** in
this migration or proof.

## Actual source, authorization and notification contract

The booking update-email row retains legacy nullable plaintext,
a v2 contact-DEK envelope and the original exact email HMAC.
Existing ciphertext AAD binds to the **booking_id** (via
`encryptBookingUpdateEmail` and `encryptedColumns` catalog),
not the subscription row UUID or link kind. This is an existing
binding limitation: the successor proof can authenticate the
booking-bound ciphertext and the locked DB scope, but cannot
claim historical ciphertext is individually authenticated to a
role or source row. It does not alter that AAD, envelope, current
lookup or plaintext fallback.

- Both `registerUpdateEmail` (token) and
  `registerAccountUpdateEmail` share `doRegisterUpdateEmail`,
  after existing allowed recipient/site-contact resolution. The
  core validates normalized email, encrypts under booking AAD and
  computes the original HMAC; its standalone INSERT uses
  `ON CONFLICT (booking_id,link_kind,email_blind_index)
  WHERE email_blind_index IS NOT NULL DO NOTHING`. It never
  writes new plaintext. Existing nullable legacy
  `UNIQUE(booking_id,link_kind,email)` remains; nulls do not
  conflict. Same email for both kinds or different bookings is
  permitted. The source-OFF implementation is unchanged.
- Both remove endpoints share `doRemoveUpdateEmail`. After
  the same scoped authorization they DELETE exactly
  `WHERE booking_id=$1 AND link_kind=$2 AND
  (email_blind_index=$3 OR email=$4)`. The plaintext fallback
  is exact comparison against normalized input; it is not
  removed or widened. The new FK sidecar cascades on actual
  removals, even legacy plaintext-only ones (no key or successor
  lookup needed).
- Token/account loaders continue to enforce the existing party
  model. Token leg checks role-link validity/revocation/expiry,
  direct recipient/status credential, or separate alternate
  delivery credential under exact booking. Account leg uses
  existing account-party precedence and role authorization;
  booker/helper/sponsor/stranger cannot mutate the update-email
  list through these endpoints. Existing alternate token
  revocation behavior stays independent. The candidate is not
  an authorization credential.
- `bookingRecipientService.emailTokenParties`, visit reminders and
  removal notices still read the ciphertext with booking AAD
  (legacy plaintext only when ciphertext absent). Present but
  invalid ciphertext never uses plaintext fallback. Existing
  stable party-ref mute, once-per-role reminder, and removal
  notice exception remain untouched; no candidate email lists
  or suppression were introduced.
- `encryptionRotationSweeper` still selects nonempty plaintext
  and rewrites envelope/old index, nulling plaintext; its CAS
  only checks ID/plaintext, not prior ciphertext/index, booking,
  or link kind. This is not a whole current-root proof and can
  overwrite unknown prior non-null HMAC/source when both old
  and new representations co-exist. It is not reused to stage
  successor generation; old behavior remains unchanged.

## Exact sidecar, proof and conflict gate

The private table stores only source subscription UUID/FK,
operational booking UUID and link kind, public generation ID
and candidate HMAC. Unique scope is exactly
`(booking_id,link_kind,generation_id,email_blind_index)`,
with the old scoped unique index and old exact plaintext
unique constraint left intact. No global email uniqueness
or new role scope. Parent guard locks the real exact source
subscription and requires matching booking/kind and existing
ciphertext/current-index shape; this is not authentication of
content. The narrowly scoped definer AFTER trigger invalidates
on source UUID, booking, role, plaintext, ciphertext, old HMAC
or source timestamp changes, even indirect BEFORE trigger
changes. Source DELETE (unsubscribe) and booking DELETE
cascade to the sidecar. Legacy source-only roles can invalidate
without receiving direct sidecar SQL privileges. No public
sidecar grants, no new retention or provider record.

Proof requires independently expected fixed-public probes of
the actual old and candidate roots, explicit wrapped current
contact DEK identity and KEK source. It takes one read-only
repeatable-read snapshot with bounded UUID-keyset pages and
whole-table/sidecar/plaintext counts, verifies original and
candidate uniqueness scope and trigger/FK structure. It
authenticates a present, well-formed v2 ciphertext under the
current contact DEK against the actual booking ID AAD, requires
the decrypted address to be exactly normalized, verifies
original HMAC in constant time, and compares any still present
legacy plaintext to the same normalized value. The proof
counts plaintext debt but does not remove it. Plaintext-only
rows, malformed/wrong-booking envelope, noncurrent/retired
DEK, mismatching plaintext, unknown or missing old HMAC and
existing wrong successor generation/scope/HMAC are blockers.
It never guesses by trying legacy plaintext or another key
after ciphertext failure.

For each successfully authenticated current-DEK ciphertext,
a digest/scope key is counted privately, **even if its old
HMAC is stale**. Two authenticated addresses with equal
candidate digest within one booking/kind are an explicit
historical collision count/blocker, rather than auto-merged,
deleted, relabeled or repaired. Plaintext-only or invalid
envelopes are separately unresolved conflict possibilities,
not evidence of uniqueness or safe re-keying. Scope conflicts
in another booking/kind do not change that other scope's
legacy behavior. Global readiness remains false even if the
synthetic full proof has exact current-root/candidate coverage.
Reports expose only counts, structural guard results,
generation ID and fixed public-text probes. No user addresses,
stored digests/ciphertext, source IDs, credentials or key
material.

The owner apply function unconditionally throws. The isolated
test-only absent-sidecar CAS first verifies exact prior
authenticated source then locks booking parent, locks **all**
subscription rows in bounded booking scope (including both
kinds, preventing concurrent moves into the selected kind),
and independently verifies every row within selected kind
against current ciphertext/old HMAC and candidate state.
Any unresolved legacy row, old-root mismatch, unknown/stale
existing successor, duplicate authenticated scope digest,
or oversized booking (>1000 update-email rows) refuses the
insert rather than assuming a partial scan is complete.
Source UUID/booking/kind, plaintext/envelope/old index and
lossless database timestamp text must exactly match prior
snapshot. Parent booking lock serializes FK inserts/reparenting
and booking deletes, row locks serialize updates/deletes.
Insertion creates only absent sidecar; exact concurrent
verified candidate is reported as concurrency, never
replaced. Uniqueness/SQL/authentication failure rolls back.
A subsequent legacy change/unsubscribe invalidates candidate;
no production fleet guarantee or owner proof implied.

## Explicit registration/writer blocker and successor-read plan

Registration still uses standalone old-root INSERT and unique
dedupe. Blind post-write generation would be unsafe: a
legacy plaintext-only or stale non-null old-HMAC row could
already represent the same normalized address, and an old
INSERT could create a new separate subscription because its
old scoped hash differs. A future candidate registration must
retain the actual token/account role precedence and
authorization under a pinned booking lock, including direct
role token expiry/revocation checks, alternate-delivery row
token/scope/revocation, and account party resolution. Revalidate
inside the transaction; a preliminary authenticated request
must not authorize a later changed/replaced/revoked booking
role. Then scan and prove the full selected historical scope
as above, never coalesce ambiguous records, return idempotent
for an already authenticated unique row, otherwise persist
canonical ciphertext/original HMAC + candidate under exact
scope atomically. All older writers and direct SQL must be
reviewed for lock and invalidation coherence. No mail or
external side effect may be wrapped in that transaction.

Unsubscribe must continue the old exact booking/kind and old
HMAC OR exact plaintext semantics until a separately proven
successor-reader transition. Any new candidate-based removal
must preserve token/account reauthorization, exact scope and
old lookup/deduplication compatibility during mixed fleet;
do not remove fallback or change notification routing before
independent proof. Candidate rows are not a source to recover
addresses or reissue status links. Existing legacy fallback
plaintext cleanup requires its own verified contact field
encryption proof and safe source migration, not this candidate
mechanism. Existing runtime registration/notification/reader,
unsubscribe and sweeper are unchanged; writerCoverageComplete
is deliberately false.

## Separate blocked historical delivery evidence

`booking_link_deliveries.delivered_to_email_blind_index` is
not update-email subscription metadata. Its current writer
records the address only as an HMAC, plus optional
`delivered_to_user_id`, booking, link kind and independent
hashed bearer token. Historic rows can have no recoverable
email plaintext or ciphertext (the old sweeper deliberately
nulled the plaintext). Neither the optional account ID nor
the account's **current** email proves the historical
delivery destination. Do not regenerate it, derive it from
another field/booking, guess roots by row shape or label an
unknown digest generation as current. There is no delivery
sidecar, reader, sweep or migration here. Retain old evidence
and authoritative previous root/generation provenance under
owner custody for required retention; any future new-write
generation metadata and old HMAC evidence handling must be
separately reviewed. Irrecoverable historical provenance
must remain explicitly unknown, not erased or silently
re-keyed by a contact rotation.

## Verification

Disposable native PostgreSQL 16 actual SQL tests prove
idempotent append-only migration, current booking-bound v2
DEK/HMAC proof, equality across different bookings/roles,
exact historical stale-root normalized conflict detection,
plaintext-only/wrong-booking/noncurrent DEK/dual mismatch,
scoped uniqueness/no merging, exact timestamp and source CAS,
guard failure, restricted source-only role invalidation,
BEFORE-trigger/id update invalidation, unsubscribe and booking
cascade rollback, downstream candidate insert failure, and
separate native connections racing candidate CAS/source
deletion. Actual legacy token/account endpoints are invoked
against the disposable DB to verify source-OFF dedupe,
stranger/booker denial, scoped removal, plaintext fallback and
revoked alternate token denial while candidate sidecar is
installed. No actual email or provider call is made; the
provider mock is asserted unused. Delivery HMAC-only fixture
remains unchanged throughout proof/CAS. Existing source
encryption/contact tests remain regression coverage. No
production DB, real account, real key, environment setting,
provider send, sweep, activation or push.
