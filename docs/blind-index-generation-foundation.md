# Blind-index generation foundation (code-only; disabled)

This isolated prerequisite changes **no active product behavior**, database rows,
schema, runtime key selection, or deployment configuration. It does not
activate encryption, backfill, or cut over production lookups. The optional
active runtime root mapping from the preceding deployment change retains
its existing unset behavior. **Do not set or replace it as part of this
change.** No production key, customer record, backup archive, or live database
was read or changed.

## Why changing the current root is not safe

The original `blindIndex()` uses the existing dedicated root when present,
otherwise the existing encryption-key fallback; purpose-specific HKDF and
normalizers are unchanged. Setting a different active root changes every
derived index, not just missing ones. Specifically, a stale non-null index
can break a lookup or uniqueness check without appearing as missing debt.

The current code has **seven persisted tables / nine index columns** that
depend on this shared helper (reviewed against the preceding commit).
Other independent TIN, payout, audit, bearer-token, and IP HMAC mechanisms
are not part of this root change. Neither key generation nor retention
policy for those systems is changed here.

| Existing table / columns | Current writers and readers | Migration and proof requirement |
| --- | --- | --- |
| `users.email_blind_index`, `phone_blind_index` | `contactFields.userContactColumns()` dual-writes with existing plaintext and encrypted contact; active email has partial uniqueness; phone remains non-unique. The strict contact reader is source-disabled and authenticates exact row-bound ciphertext against the stored index; direct SQL joins also require reviewed coverage. Account erasure clears indexes. | Missing-only sweep cannot repair all stale indexes. The existing read-only readiness proof and authorized CAS reindex concern only user contacts. Preserve erasure, identity scope, active email uniqueness, phone sharing and canonical/SMS-verified phone distinctions. |
| `pending_registrations.email_blind_index`, `phone_blind_index` | General registration UPSERT and helper registration inserts; resume requires unexpired draft, role and OTP and currently checks current email HMAC OR retained plaintext email. Email plaintext uniqueness stays, BIs non-unique. | Current sweep fills missing index columns only; optional null phone is legitimate. Full proof and scoped CAS must preserve token, OTP, expiry and role behavior and distinguish legitimate null from unknown. |
| `booking_link_update_emails.email_blind_index` | Shared token/account register helper inserts ciphertext bound to booking and uses unique `(booking_id, link_kind, email_blind_index)` for deduplication. Shared remove helper deletes only inside the same booking and role using current BI or legacy plaintext. Mail delivery decrypts the authorized recipient. | Current sweep converts nonempty legacy plaintext only. A generation flip without compatibility can duplicate a subscription, repeat notices, or strand removal. Validate exact ciphertext and source under the old root, preserve both uniqueness scopes, keep legacy read/dedupe/removal active during dual-write, and never silently merge disputed rows. |
| `booking_link_deliveries.delivered_to_email_blind_index` | Alternate delivery stores HMAC evidence and possibly an account ID; new rows do not store the plaintext address. Existing sweep nulls old plaintext as it builds the HMAC. Independent bearer-token hashing and scope do not use this HMAC. | HMAC-only historical evidence is not reconstructible. The current address of an account is not proof of the historical delivery address. Preserve historical HMAC and its verified generation/root, never infer a missing address or replace evidence with a guessed index. Unknown legacy generation remains unclassified until independently verified; do not assign a generation merely because a column is non-null. |
| `businesses.ein_blind_index` | Business create/update persists row-bound ciphertext, non-unique index and last four; display only last four/on-file. No live index lookup consumer was found outside the proof tooling. | Current sweeper converts plaintext only. Existing complete coverage check is read-only and its CAS repair is an inert test seam, not production authorization. Preserve validators, authenticated ciphertext, and exact metadata consistency. |
| `delivery_vehicles.plate_blind_index` | Vehicle create/update persists owner-bound ciphertext, non-unique index and last four, with owner-only full display. No live index lookup consumer was found outside the proof tooling. | Existing coverage check is read-only; ownerless rows and possible legacy mirrors need separate review. Preserve exact owner/id/last-four consistency; do not blindly rewrite a label or null a legacy mirror. |
| `background_checks.checkr_candidate_id_blind_index` | Candidate insert persists opaque, case-sensitive identifier and row-bound ciphertext with UNIQUE HMAC. Strict read is source-disabled, but the active completion path finds by plaintext candidate under existing lock and calls legacy integrity, checking current HMAC. | Current backfill fills missing presence markers, not every stale index. Flipping the active root can reject historical completion despite ciphertext still decrypting. Preserve exact event ordering, locks, candidate uniqueness and integrity; no provider call is needed to rehearse. |

The OneTruth strict-phone grouping code derives transient grouping labels
inside one repeatable-read computation, not persisted indexes. Do not
change exact grouping semantics. `messageWordBlindIndexes()` currently
has no persisted production writer at this reviewed source; future
full-text migration remains separately reviewed. No HMAC search ranking,
normalizer, contact authorization, money or provider semantics change.

## Isolated candidate API

`security/blindIndexGenerationActivation.js` hard-codes candidate
generation OFF. The new helper is not invoked by startup or product
routes. Existing `utils/blindIndex.js` and root selection are not modified.
A runtime environment variable or request cannot activate the new helper.

The candidate stage names a **separate** future optional input,
`OXSTEED_BLIND_INDEX_NEXT_KEY`, and an explicit public
`OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID` (lower-case `bi-...`, limited
length, no reserved legacy marker). They are intentionally **not wired**
into Compose by this change. The candidate must be an independently
generated 32-byte key in canonical hexadecimal, different from both the
effective current root and any valid original encryption-key fallback.
Fixed-size public-probe HMAC outputs are compared in constant time instead
of raw-key equality. Error codes contain no supplied values.

The future generation context pins the existing active root exactly,
derives a separately domain-separated successor root with the generation
ID bound in HKDF, then reuses the original per-purpose/kind HMAC and
normalizers for each generation. This means changing the generation ID
cannot silently reproduce its indexes, and a direct environment swap to
the bare candidate root **would not** be a supported cutover. Each
result has an explicit generation ID and index value, with null semantics
unchanged. Fixed-public-text proof outputs bind the effective prior
root and the candidate generation without returning either key. A probe
is not a signature, recovery artifact, or approval to perform activation.

`legacy-unversioned` describes the existing algorithm/column family,
**not proof all historical rows used one key**. Any prior root rotation
must be established from independently verified runtime and recovery
provenance; unknown historical generations cannot be inferred solely
from a stored HMAC. Never rotate the old encryption key to work around
a missing legacy BI key; it may still protect other retained material.

## Proposed successor stages (not implemented)

1. Verify owner-controlled current and retired root custody, encrypted
   backup and restore, all current active writers/consumers, and explicit
   product/scope decisions. Keep existing runtime root and both source
   reader gates unchanged. Prove the historical root(s) by named
   generation and fixed public probes; preserve unverifiable rows for
   separate review. No production action is inferred from tests.
2. In narrow reviewed **additive** per-table stages, add versioned
   successor index columns. Match prior uniqueness exactly: active-user
   email, booking/role/email, and background candidate; non-unique
   indexes stay non-unique. Do not remove old unique constraints or
   plaintext storage as part of this prerequisite. Atomically dual-write
   old and successor values with current business write, and fence stale
   writes/erasure. Do not switch old readers/dedupe mid-fleet. Keep
   legacy-generation evidence separately where no source is recoverable.
3. Provide bounded keyset verification/authorization and exact per-row
   CAS backfill from authenticated, correctly scoped source; preserve
   existing ciphertext and ownership, confirm complete old/current
   congruence, explicit errors, legitimate nulls, deleted accounts,
   duplicates, stale writes, and unresolved historical generations. A
   missing-only sweep or successful job exit is insufficient. The owner
   receives only sanitized counts, generation and fixed public probes,
   never keys, row values, hashes of actual customer inputs or row IDs.
4. Review the exact current generation proof, deployed schema, full
   writer/read inventory, duplicate protection, per-table recovery and
   rollback, fleet drain, and protected tests. A distinct source release
   may move reads/writes only after required evidence and approvals;
   no environment switch enables it. Retain old generation and lookup
   compatibility until separately proven unnecessary. HMAC-only evidence
   retains its historical verification capability for its existing
   authorized retention period and cannot be converted from no data.
5. Keep owner proof separate from strict users-contact reads and any
   destructive leg-3 schema changes, with individually reviewed safe
   rollback paths. No live production operation, disclosure of actual
   root keys, or claimed plaintext-debt retirement here.

Verification is synthetic-only and covers existing/absent/explicit root
selection, invalid or reused candidate keys, every purpose, unchanged
normalization and null behavior, generation/purpose separation, fixed
probe stability, pinned roots and source-disabled activation. The new
generation foundation alone does not prove any row's current key, user
contact sweep, backup restore, or production readiness.
