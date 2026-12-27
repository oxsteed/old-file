# Standalone email digest snapshots: source-OFF stage

## Scope and reproduced legacy correction

This change stages only standalone `email_digest_queue` rows
(`notification_id IS NULL`) title/body snapshots, including email-only
message notifications and other existing email-only digest content.
Linked queue rows are references to `notifications`, not standalone
copies; their notification title/body storage is a separate dependency.
No production data, mail, provider, real credentials, actual key or
activation. This is storage encryption, not E2EE.

Separate legacy correction 8c469115f35a8c9b82b1317f807112e85fa580c4:
actual PostgreSQL fixture proved existing inner worker read selected
a foreign recipient's linked notification, a dead-letter item and an
opted-out type when assembling an otherwise valid user's digest. FK
checks only notification existence, not ownership. Fixed join now
matches exact owner; explicit link-vs-standalone CASE, no fallback to
queue title/body on missing/mismatched linked subject. Inner query
checks the same live recipient/current frequency/email preferences and
dead-letter exclusion as outer batch, plus existing type opt-outs as
purge uses. Current frequency, not original queue digest_type, remains
the existing delivery grouping. A preference change after the final
DB read and before provider I/O still requires separate delivery race
review. No new permission, email policy, recipients or external calls.

Existing 50-per-user/high-water selection, user keyset batching,
window and provider idempotency, localization, unsubscribe token
handling, daily/weekly behavior, attempts/30-day dead-letter retention,
queued/sent status and failure semantics are preserved. Existing user
and preference-based purge remains unchanged.

## Staged exact writer and read boundary

Two actual standalone writer sites: central
notificationService.sendNotification's email-only daily/weekly leg and
digestDelivery.deliverDigestEmail for other summaries. Both use same
single writer SQL helper. Existing linked notification_id insertion
unchanged. Ordinary legacy fallback on queue insert failure to a
realtime email remains source-OFF; once stage is deliberately enabled,
a failed encrypted standalone queue insert returns failure and does not
skip encryption by falling through to realtime mail. Existing other
channel semantics unchanged; not a new email provider policy.

Additive migration 20261227041600 adds queue BIGSERIAL FK side table with
title_encrypted, body_encrypted, fixed v2 encryption_version and
operational updated_at. Each individual field separately authenticated
by existing explicit wrapped messaging DEK with immutable queue ID,
recipient UUID, exact stored notification_type (including nullable)
and delivery_key, distinct field AAD. No derived fallback. Exact
original localized title and nullable body (including empty) are
sealed, no rerender from templates/users, no current-content lookup.
Canonical base64url and authenticated IV/tag, 256 KiB serialized
per-value bound and 4 KiB binding string bound; oversized/malformed
historical records are explicitly blocked for owner review before
activation, never truncated or reconstructed. Original title/body
retained for staged parity and rollback.

Staged writer reserves exact sequence ID, seals and verifies in memory,
then one atomic CTE locks exact live recipient, inserts original
standalone row and authenticated sidecar. On duplicate delivery key,
checks exact existing standalone recipient/type metadata without
reading prior body; preserves original immutable queue payload. A
different recipient/type or linked collision fails closed. Sequence
gaps from conflicts are ordinary. PostgreSQL sidecar write failure
rolls back original insert even with a caller Pool/fenced query; no
new nested transactions. Current recipient proof serialized on new
writer with subject share lock. Older rollback binary writer coverage
still required before cutover. Any older binary mutation of body/title
or context invalidates old sidecar by DB trigger; deletion cascades.

`STAGE_EMAIL_DIGEST_SNAPSHOTS`, `READ_EMAIL_DIGEST_SNAPSHOTS`,
`EMAIL_DIGEST_SNAPSHOT_CUTOVER_APPROVED` are literal false. Strict
projection selects no standalone plaintext title/body, authenticates
both fields only after exact live authorized worker scope. Linked
notifications continue their exact owner-checked existing content path,
without substitute fallback or standalone sidecar. Missing/corrupt/
wrong context sidecar prevents the entire digest from dispatching,
counts only exact failed row against existing retry/dead-letter budget
and never falsely marks sent. Subsequent eligible rows can run after
the existing three-failure dead-letter threshold. No ciphertext in
prepared emails. No provider I/O exercised.

## Exact recipient erasure and owner lifecycle

Existing approved subject proof requires both pseudonymized_at and
deleted_at. Trigger on canonical user proof removes title/body from
exact standalone recipient queue records (title canonical marker
'[erased]' to satisfy original nonnull standalone constraint, body
NULL), clears derived shadows even if source flags off and older code
rolls back. Terminal metadata, attempt count, sent_at, queue identity
and current purge semantics preserved; current deleted recipient cannot
deliver. Ordinary soft delete/disable, literal '[erased]' or partial
proof does not trigger this new redaction. Existing purge may remove
deleted users' rows under its preexisting policy. Unknown sender or
other subjects within arbitrary email payloads cannot be derived from
generic queue metadata; do not reconstruct or infer them. No claim of
erasure of already sent email, linked notification bodies, provider or
downstream copies.

Historical owner candidate scan IDs only, standalone rows, exact row
lock and recipient subject proof with boolean marker/shadow state before
any title/body read. Proven already redacted counted erasedRedacted;
proven unreconciled blocked unless explicit redact mode; ambiguous
partial proof blocked. Redact mode rechecks exact owner proof, does
not read original body. Retained rows only authenticated exact parity
and active key; conditional rotation does not modify originals.

After separate approved staged deployment/owner custody and recovery:

- node scripts/emailDigestSnapshotEncryption.js --backfill --owner-approved-bounded-run --after-id START --limit 50
- node scripts/emailDigestSnapshotEncryption.js --verify --owner-approved-bounded-run --after-id START --limit 50
- node scripts/emailDigestSnapshotEncryption.js --rotate --owner-approved-bounded-run --after-id START --limit 50
- node scripts/emailDigestSnapshotEncryption.js --redact-erased --owner-approved-bounded-run --after-id START --limit 50

All refuse before DB import while stage source OFF. Bounded 1..100
bigint cursor per call, exact numeric string, START null. Complete
rescans after all writer coverage. Investigate failed, missing,
skipped, activeKeyMismatch, erasedBlocked and ambiguousErasure
counts. Only counts, cursor, active key ID and activationApproved:false;
no user IDs or raw payloads. No real command against production.
No generic key retirement proof.

## Remaining cutover dependencies

Existing standalone queue plaintext titles/bodies remain named debt;
linked notifications pervasive title/body readers/writers, primary
notification search substring and own export, downstream email provider,
push/socket/notification copies, subject visibility and all message
search/FTS/export/guest/business/support mirrors remain independent.
This stage does not remove those dependencies or validate external
delivery races. Complete owner proof, recovery and rollout/rollback
coverage before any activation. Do not claim all notifications,
digests or messaging encrypted.

Registry exact stacked base: 20,780 columns / 1,684 tables, 53 encrypted
(+2 S2), +3 operational metadata O1, 551 JSONB unchanged, 5,613
plaintext debt unchanged, 263 hashed. Historical exact encrypted-count
ratchets updated; named debt not relaxed. One new contact candidate
(emailDigestSnapshotEncryption) queries only recipient ID/proof,
never email/phone (555 candidates, zero unreviewed).

## Local verification

Actual PostgreSQL baseline/fix scope reproduction, current preference
and dead-letter behavior. Actual standalone schema, both writer
entrypoints including central localized notification, same intent replay,
foreign owner collision, sidecar CHECK failure atomically rolls back
and no live email fallback, strict own linked+standalone preparation,
foreign linked suppression, exact snapshot after retry, tamper and
three-attempt dead-letter, exact title and nullable body + field/row/
recipient/type/key AAD, missing or wrong key failure, owner parity,
rotation, historical exact erasure/no raw body before proof, ambiguous
proof and ordinary deletion, cascade and existing purge. All synthetic
and provider functions mocked.
