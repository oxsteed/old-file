# Scheduled message bodies: source-OFF code stage

## Scope and activation

Only `scheduled_messages.content` is newly staged. This is storage
encryption, not end-to-end encryption. No deployed configuration, keys,
production rows, backfill, erasure, send, notification, or provider was
accessed or executed. `STAGE_SCHEDULED_MESSAGES`,
`READ_SCHEDULED_MESSAGES`, and `SCHEDULED_MESSAGE_CUTOVER_APPROVED`
are source literals false; read requires stage and explicit reviewed
cutover. Code readiness is not proof of encrypted production storage.

Migration 20261227040400 adds a side table with exact scheduled UUID FK,
ciphertext, fixed envelope version and operational timestamp. Existing
wildcard readers cannot inadvertently return the shadow. Standard
existing v2 authenticated envelope uses the explicit wrapped messaging
DEK; no derived-key fallback. AAD binds immutable scheduled UUID,
conversation, sender and client message UUID. Mutable timing/status are
not AAD. Envelopes require canonical base64url and bounded 64 KiB UTF-8
body, including genuine empty body for attachment/location-only messages.
Missing/corrupt/wrong scope or unconfigured keys fail closed. Original
plaintext retained for staged parity and rollback; no debt removal.

## Canonical writer and readers

- Create: existing own authorized reply-capable conversation; when
  stage is enabled, original scheduled insert and authenticated shadow
  write verified in one transaction. Failure rolls both back.
- Edit: exact own current pending row locked; complete canonical reply
  permission. Reschedule only keeps exact stored bytes, including escaped
  maximum text and empty location. Explicit new body sanitized once.
  Body UPDATE trigger invalidates old shadow (including older binary and
  same-value update); staged writer replaces within same transaction.
- List: current own sender and view scope, strict explicit projection
  and authenticated row body after authorization; no fallback or internal
  envelope fields returned. Cancel preserves existing view scope and
  exact pending sender predicate. Strict cancel commits even if body
  unavailable, returns cancelled metadata and content:null/
  content_unavailable:true rather than undo an authorized cancellation;
  valid strict and legacy responses retain existing body.
- Worker: actual live active/nondeleted sender, canonical reply authority,
  existing recipient/archive/block and moderation/masking logic. Claim
  exact pending rows; strict reader authenticates only authorized rows.
  Requires primary content stage AND read before strict scheduled-to-main
  copying; main writer retains existing actual masked content semantics.
  Existing schedule timing/delivery/idempotency retained. No real send.

Separate legacy fix dee719c01525ee613b2b44e6923954d5bd9a09ff
(safety checkpoint) preserves existing view vs reply capability boundary,
exact own pending edit and byte-fidelity, current sender and replay
scope. Per-row savepoint avoids a failed row aborting the successful
batch. Only committed sends enter fanout. Exact replay matches
conversation/sender/client key/body/type/attachments/metadata and
nondeleted message; ambiguous collision stays pending. Synthetic actual
PG CHECK-failure injection confirmed no phantom fanout and exactly one
retry for failed row. Postcommit worker rechecks live sender before
fanout; this suppresses known erased/inactive accounts, not all races
with external provider/outbox delivery. Native concurrent multi-session
race not exercised; synthetic actual SQL locks/predicates and injected
stale terminal transition were exercised.

## Actual proven subject erasure

Existing authorized privacy transaction sets both pseudonymized_at and
deleted_at. Its primary erasure helper additionally invokes exact
scheduled erasure; DB trigger on canonical user pseudonymization
protects rollback binaries independently of source gates. Both use
actual subject proof, redact body to canonical marker, cancel only
pending schedules, retain terminal status and existing metadata/timing,
clear shadow via body trigger. Ordinary literal '[erased]', disabling,
or soft-deletion without pseudonymization does not prove erasure.
No automatic historical rewrite. If a worker commits before subject
erasure, subsequent canonical primary erasure must redact its main body;
external notification/outbox races remain separate blockers.

Owner candidate selection obtains only IDs; exact schedule lock and
sender proof first, boolean marker/shadow-presence plus metadata only
before reading any old body. Proven already-redacted nonpending record
without shadow is counted erasedRedacted. Proven erased but unredacted
is blocked unless explicit owner redact mode; that mode never reads
prior body. Ambiguous partial proof remains blocked. No historical
content reconstructed or restored, no new retention authority.
Deletion of scheduled parent cascades shadow.

## Owner-only bounded lifecycle (hard OFF)

After separate reviewed staged deployment and owner custody/recovery
proof, from server/:

- node scripts/scheduledMessageContentEncryption.js --backfill --owner-approved-bounded-run --after-id START --limit 50
- node scripts/scheduledMessageContentEncryption.js --verify --owner-approved-bounded-run --after-id START --limit 50
- node scripts/scheduledMessageContentEncryption.js --rotate --owner-approved-bounded-run --after-id START --limit 50
- node scripts/scheduledMessageContentEncryption.js --redact-erased --owner-approved-bounded-run --after-id START --limit 50

The CLI refuses before crypto/DB import unless the separate immutable
scheduled-message owner maintenance approval and writer-stage gates have
both been explicitly reviewed. Both gates remain hard OFF. The exported
owner maintenance functions also refuse before reading options, keys or
DB rows while owner approval is OFF; normal authorized subject erasure
and existing writer/read paths do not change. 1..100 UUID keyset
batch; repeat from START after complete staged writer coverage.
Authenticated source parity and current explicit active key verification,
conditional rotation without plaintext overwrite. Counts/cursor/key ID
and activationApproved:false only. Failed, missing, activeKeyMismatch,
erasedBlocked or ambiguousErasure returns nonzero. Investigate skipped
and all incomplete results; no generic key-retirement proof. Explicit
owner erasure redaction only exact proof, not routine backfill.
No real job or command against production has been run.

## Remaining debt and cutover blockers

Original scheduled body, primary original content/FTS search and export,
JSONB message_notification_outbox payload.body (280-character snapshot)
and senderName, email/push and other provider copies, scheduled
attachments/metadata, moderation excerpts, transcripts, support/business/
guest/inbound queues, and other message families remain independent
storage debt. No claim all delivery paths, notifications, historical
deletions, or E2EE are complete. Before enabling strict: approved
search/export/mirror scope, all current message writer/reader/erasure
paths, complete owner authenticated backfill/rotation/erasure verification,
recovery and old-binary compatibility and external delivery race review.

Registry on this exact stacked tree: +1 S2 encrypted scheduled body
envelope and +3 O1 operational fields, 20,770 columns across 1,682
tables, 50 encrypted, 5,613 unchanged named plaintext debt and 263
hashed; exact historical encrypted-count tests adjusted, ratchet unchanged.

## Verification

Synthetic actual PostgreSQL schema and Express strict routes: create,
list, time-only edit, valid/corrupt cancel metadata-only, denied foreign
scope, exact masked primary copy, corrupt/missing gate keeps row pending,
commit-only fanout, postcommit erased sender suppression. Authenticated
ciphertext/AAD, owner bounded stage/verify/rotation, actual DB rollback,
old-binary trigger, proven historical redaction/no old body read,
ambiguous erasure, literal and ordinary deleted records, cascade.
All production/real sender/provider operations absent.
