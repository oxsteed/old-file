# Item 5: immutable previous-message text (bounded staged family)

Separate stacked branch from 831c1b7f75cb2db8cfc1e4c5f10ae34a157667ab.
No original checkpoint modified, no production access, keys, actual
messages, service calls, deployment, or owner-run sweep.

## Exact scope

message_edit_history.previous_content retains the previous version of
an edited canonical message. Historical migration 20261207141000 has
a generated UUID row id and message_id/user_id FKs ON DELETE CASCADE.
There is one writer, primaryMessageContentEncryption.editWithHistory,
and one reader, messageController.getEditHistory. Existing writer
permits only author edits within 15 minutes, with live parent and
blocked-user rules; reader requires actual thread membership/admission
(including existing business/crew/site-contact scope) and non-deleted
parent. History rows are immutable in current application code.

The additive migration 20261227040000 creates
message_edit_history_envelopes, one v2 shadow keyed to actual history
UUID with FK cascade, no previous plaintext migration or automatic
sweep. The original table and explicit legacy DTO remain unchanged.
STAGE_MESSAGE_EDIT_HISTORY, READ_MESSAGE_EDIT_HISTORY and independent
EDIT_HISTORY_CUTOVER_APPROVED are literal false; no environment,
request or startup job can flip the switches. Primary-message stage/
read/cutover gates remain false separately.

The existing approved edit transaction acquires the actual live
parent lock when either primary-body or edit-history stage is enabled.
It rechecks author/conversation, non-pseudonymized parent and exact
same existing 15-minute window on the locked record, then captures the
actual prior body (authenticated if primary strict, exact retained
plaintext otherwise). No stale supplied predecessor. Existing OFF
history INSERT and original body UPDATE behavior/arguments preserved.
Stage history allocates real DB UUID via INSERT RETURNING, checks
editor==sender, and stores/verifies the shadow in the same transaction
before the primary update commits. Invalid key/tamper/update/rollback
cannot leave an unbound prior version or silently lose the original.
Existing primary body stage can write its own new shadow independently.

History ciphertext uses existing explicit-wrapped messaging DEK,
configured OXSTEED_KEK only. AAD binds actual history row UUID,
parent message UUID, conversation UUID, sender UUID and editor UUID
(editor must be the original sender). Bounded 64 KiB exact UTF-8 body,
v2 canonical native base64url decoder/re-encode and complete GCM IV/tag.
Empty previous attachment-only body permitted; oversized or malformed
history reported as unavailable, never truncated.

## Strict reader

Both separately approved primary and edit-history strict read gates
must be enabled together; one alone returns explicit unavailable and
never mixes plaintext prior/current. Actual thread admission runs
before body retrieval, and exact live parent SHARE lock spans current
primary authenticated body and prior history query in one transaction
(no concurrent edit/erasure mixing snapshots). Author already
pseudonymized or deleted/missing parent cannot disclose prior history.
No raw previous_content or current content_tsv selected in strict
mode. Prior shadow query checks real parent/conversation/sender/editor
and full authentication on every row. Existing DTO has only
messageId,currentContent,editedAt,createdAt,history(previous_content,
edited_at); shadow fields never emitted. Cap 500+1 detects excessive
history and fails explicitly without partial response, not a new silent
truncation. Source-OFF reader still uses its exact historic query and
response. A real larger-history paging delivery policy is a cutover
prerequisite if owner proof finds such rows.

## Verified erasure hole and narrow correction (both flags OFF too)

Existing privacyRetentionService authorized eraseUser sets actual
users.pseudonymized_at and deleted_at and canonical parent body to
'[erased]' with deleted_at. The primary body was erased but earlier
revisions remained stored as plaintext, hidden by the live-parent
reader rather than destroyed. Those copies are not repaired merely
by encrypting them.

The existing eraseBodiesForUser transaction now explicitly removes the
history rows for the exact authored parent, ONLY with all four
persisted conditions: canonical message sender=user, current parent
content='[erased]' AND deleted_at non-null, and that actual user
pseudonymized_at AND deleted_at non-null. Both flags are irrelevant
to this erasure. Side-table FK cascades the new shadows. Existing
counts, surrounding financial/subject-proof gates, user deletion
schedule and retention policy unchanged. The migration adds a narrow
AFTER UPDATE OF content parent trigger with that same actual subject/
parent proof, so an older binary rollback after schema migration
cannot keep erased historical originals. Trigger never runs on
ordinary soft delete alone and never treats literal '[erased]' text
without actual completed pseudonymized/deleted subject proof as
authorization. A history body UPDATE invalidates its derived shadow
even on same value assignments; never alters/reconstructs the parent.

Already-erased parents pre-migration may still have retained old
history. Owner batch selects candidate IDs only; locks exact parent
first, checks parent marker/deletion and actual canonical subject proof,
and refuses to SELECT old previous_content for either proven erased
or ambiguous partial marker/pseudonymization. A retained parent is
eligible only after exact row/editor==sender identity check; malformed
editor cannot cause a prior-body read. Explicit owner purge mode
deletes only a proven erased row under the same current exact proof
and FK cascade, never reads/recreates its previous body. Ambiguous
marker (including user's ordinary literal '[erased]' plus soft delete,
without subject proof) remains blocked, not silently classified or
purged. No automatic historical erasure is performed by migration.
No new indefinite retention or deletion of ordinary prior revisions.

## Owner-only bounded lifecycle (hard OFF, never executed on real data)

After independently approved staged deployment, owner key custody and
appropriate backups/recovery, from server/:

- node scripts/messageEditHistoryEncryption.js --backfill --owner-approved-bounded-run --after-id START --limit 50
- node scripts/messageEditHistoryEncryption.js --verify --owner-approved-bounded-run --after-id START --limit 50
- node scripts/messageEditHistoryEncryption.js --rotate --owner-approved-bounded-run --after-id START --limit 50
- node scripts/messageEditHistoryEncryption.js --purge-erased --owner-approved-bounded-run --after-id START --limit 50

All refuse while source stage OFF before DB import. Max 100 candidate
rows per call; START null lower bound, random UUID cursor, scan again
from START after complete staged writer coverage. Parent lock before
history lock matches edit/erasure ordering. Backfill exact retained
current prior only; verify actual retained prior parity and active
key; rotate authenticated prior using conditional shadow update,
no plaintext overwrite. Proven erased and ambiguous candidates
reported separately; failed/missing/activeKeyMismatch/erasedBlocked/
ambiguousErasure yield nonzero. Purge only explicit owner mode after
proof, no actual old-body reads; reports deletion counts, no raw data.
Counts, cursor, active key id and activationApproved:false only.
Investigate every skipped/failed/missing/ambiguous row and reconcile
counts across repeats, no generic key retirement proof.

## Remaining cutover blockers

Original message_edit_history.previous_content remains plaintext debt.
Actual primary search FTS/substring, subject export design, scheduled
message content, JSONB notification outbox snapshot and other
notification/provider copies, moderation excerpts, signed transcripts,
business/support/guest/inbound queues, attachments/metadata and
other domain message families retain separate debt. Read proof must
cover all existing authorized views, writer and erasure flow,
owner-produced complete authenticated backfill/current-key parity,
ambiguous/history-size review, backup and recovery. Neither current
primary nor edit history read switch may be enabled until reviewed
cutover. No E2EE or claim all message bodies encrypted.

Registry on this exact stacked base: +1 S2 encrypted prior-body
envelope, +3 O1 metadata (history_id/version/updated_at), 20,766
columns across 1,681 tables, 49 encrypted (previous 48), unchanged
5,613 named plaintext debt and 263 hashed. Both exact historical
encrypted-count tests updated; debt baseline unchanged.

## Local verification

Synthetic actual PostgreSQL runs original message/history migrations,
primary side-table and repeated history shadow migration; author
scope/current prior body lock, independently staged history and
primary, actual update/rollback, same-value invalidation, complete
envelope AAD/tamper/key/rotation, true approved erasure, ordinary
literal versus true erasure, old-binary trigger, historical proven
owner purge, ambiguous marker no read/no delete and malformed editor
no prior body read. Actual Express strict history route test uses
synthetic identities and real PGlite current/previous transaction,
including missing/corrupt/oversized history, foreign actor, erased
parent and no partial output. No actual user or production records.

Final broader regression: 135/135 across 16 suites; final locked-window
rerun 29/29 across five suites. Registry verification and exact-total
ratchet tests passed.
