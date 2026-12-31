# Encryption item 5: canonical primary message body staging

**Staged code only, not a read cutover or E2EE.** Base
0dbad36d3a6bb7bfa0c53bf89a7b3fd4536b8327, new migration
20261227034000_primary_message_content_envelopes.sql. No real messages,
production keys/database, provider operations, notifications, payments,
or user accounts were accessed. Synthetic PostgreSQL/HTTP verification only.

## Scope and side-table choice

Canonical public.messages.content is S2 plaintext-debt. The existing
messages table stores direct/job/business-linked thread messages,
authorized claim mirrors, system notifications, support-in-chat and
commerce marker bodies. It has existing wildcard SELECT/RETURNING
consumers. Adding ciphertext directly to messages would expose a shadow
in legacy wildcard DTOs even while switches remain OFF. Instead, the
additive message_content_envelopes table stores one authenticated
ciphertext per exact message UUID, version 2, timestamp and FK ON DELETE
CASCADE. There is no original body modification or migration backfill.

STAGE_PRIMARY_MESSAGES=false, READ_PRIMARY_MESSAGES=false, and
PRIMARY_MESSAGE_CUTOVER_APPROVED=false are literal source constants.
Neither an environment variable, request flag, startup job, nor owner
CLI can activate them. Changing the read switch alone is rejected by
the separate cutover approval guard. All existing legacy behavior,
including plaintext search, remains while OFF.

Staged ciphertext uses the existing explicit wrapped messaging DEK under
OXSTEED_KEK (no derived-key fallback). AAD binds the real PostgreSQL
message UUID, conversation UUID, sender UUID, nullable message type and
nullable client-message UUID. The bounded 64 KiB exact UTF-8 body permits
empty attachment-only messages, requires v2 canonical base64url and
complete GCM IV/tag, and fails closed on wrong key/scope/version/corruption.
Oversize historical records must be reviewed, never silently truncated.

## All primary INSERT writer sites (19 sites, 17 files, 13 SQL contracts)

| Source | Count | Contract/category |
|---|---:|---|
| controllers/messageController | 1 | Standard send, attachments/metadata/reply, idempotent |
| controllers/chatController | 2 | Existing profile chat send, claimed guest mirror |
| controllers/supportChatController | 2 | Existing support-chat thread sends |
| controllers/chatAgreementsController | 1 | Agreement marker |
| controllers/chatBookingRequestsController | 1 | Booking marker |
| controllers/chatProofOfPaymentController | 1 | Payment-proof marker |
| controllers/chatQuotesController | 1 | Quote marker |
| controllers/chatOxsteedCreditPaymentController | 1 | Credit marker |
| controllers/msgMoneyController | 1 | Existing tip marker |
| controllers/foodController | 1 | Existing food-linked thread marker |
| controllers/sharedCartsController | 1 | Existing cart share marker |
| controllers/adminMessageController | 1 | Admin system marker |
| controllers/superAdminController | 1 | Super-admin system marker |
| controllers/msgTrustController | 1 | Existing trust system marker |
| services/scheduledMessageDelivery | 1 | Existing scheduled message delivery |
| services/msgNotifyService | 1 | Existing away-response marker |
| models/messageModel | 1 | Legacy model create |

The allowlisted primaryMessageContentEncryption.insertMessage retains
each prior SQL parameter order, conflict target/predicate, original
returned columns and transaction ownership while OFF. Stage mode
executes the same original INSERT inside its existing client transaction
(or a short message-only transaction for standalone pool writers),
reads the actual DB row/UUID, verifies exact intended scope and stored
body, creates and verifies the bound shadow before commit. A conflict
with an existing client key creates no duplicate shadow or event.
Existing money, quote/booking, notification, delivery and replay
contract remain in the caller; no new authorization, payout, job or
finance policy. Existing replay policy is not claimed to be newly
cross-actor/content-fingerprinted.

The one primary body edit now passes through editWithHistory. Stage
mode locks the exact current authorized author/conversation message
inside the existing transaction before recording the actual prior
body, updates the original, and writes/verifies fresh ciphertext.
Strict previous-content mode uses authenticated prior ciphertext;
staged-write-only mode reads retained original. Source-OFF edit SQL is
historically identical. The existing plaintext message_edit_history
copy is separate unencrypted debt and a blocker.

The migration trigger invalidates any side-table shadow on UPDATE OF
content, even same-value assignments, including older binary rollback.
It never alters or recreates original text. Staged edit re-seals in
the same transaction; failed history/UPDATE/shadow rolls back together.
The existing privacyRetentionService approved erasure path explicitly
clears every sender-linked shadow in the same transaction **regardless
of both source flags**; trigger also covers older binaries. Existing
body is replaced only by its existing authorized '[erased]' marker.
Do not reconstruct historical erased content. An owner sweep may seal
the current retained marker, never an old body. Hard deletion cascades
the shadow. Existing user soft-delete/retention policy is unchanged.
Prior edit history, moderation excerpts and other plaintext copies
remain their own erasure/retention-design debt.

## Strict read work staged so far

- Main messageController thread history, same-conversation quoted
  message, latest conversation preview, standard reply target and
  idempotent replay (including scoped reply lookup), starred threads
  and all-starred view, sender-authorized delete excerpt. Strict
  full projections exclude canonical plaintext and derived content_tsv,
  return authorized decrypted DTO only, never internal aliases/ciphertext.
- Strict history validates current and quoted body/scope before
  acknowledging the exact returned page read/delivered; corrupt or
  absent shadow never falsely acknowledges a body. Legacy receipt
  ordering/behavior remains unchanged. Existing role/crew/business/
  booking admission checks run first.
- Exact scoped artifact replay (agreement/booking/proof/quote/Credit),
  existing tip marker, profile message replay, scheduled delivery replay,
  support-chat replay, model history/read receipt return, live-location
  metadata-returning action. Existing ID-only readers remain ID-only.
- Admin direct conversation latest and thread history with existing
  participant/super-admin scope; break-glass history in
  conversationsAdminController only after the existing persisted
  access log and reason gate, no new grant. Existing trust transcript
  body query can authenticate scoped current bodies, but the separately
  stored redacted transcript remains its own retention/encryption debt.
- Strict content-dependent thread/global message search, gallery and
  edit history explicitly unavailable rather than using a plaintext
  fallback or changing semantics. Admin multi-category search marks
  authorized message category unavailable through its actual partial
  category-failure response; other grants and categories unchanged.
- Both privacy export entrypoints explicitly fail closed in strict
  mode, not an incomplete/raw body export; the ordinary privacy route
  checks its existing verified subject token first. Existing export
  predicates reference messages.receiver_id, absent from the actual
  canonical schema (conversation participants are in conversations).
  Subject/recipient visibility and deleted/internal/support scope must
  be separately reviewed. The legacy export query and authorized
  verification/erasure contracts are untouched while OFF.

## Remaining readers/copies and explicit activation blockers

The original read inventory found 72 FROM/JOIN occurrences. Some are
ID/count/receipt-only, others are distinct body surfaces not yet staged
in this bounded pass. Independent remaining primary readers:
mainAppController activity feed/current/paged message lists and content
search predicates; mobileController latest-message scalar projections
in its two role views; customer360Inbox mixed-channel UNION body.
Verify no other wildcard/returning/export/translation/worker consumers
before read approval. No claim all plaintext reads are migrated.

The existing migration 20261207150000 creates/syncs plaintext
messages.content_tsv with English tsvector and GIN index; actual
thread/global/admin activity/search/gallery also use substring ILIKE.
Existing messageWordBlindIndexes is scoped ASCII word equality after
folding/stopword removal, not equivalent to stemmed/substring/ranked or
multilingual (especially Arabic) search. No invented searchable
encryption, token index, FTS trigger modification, search semantics
change, or plaintext debt reduction. Search product/security decision,
real multilingual proof and plaintext-vector/index migration are
activation blockers.

Independent message-content copies/families remain:
message_edit_history.previous_content; msg_moderation_log content
excerpt; msg_support_transcripts redacted_text; scheduled_messages
content/metadata; notification outbox/away template payloads, push/
email body copies; business_messages/business conversation sync;
guest_profile_chat_messages and guest inbound duplicate + queued
preverification bodies; restaurant_support_case_messages and
support_conversation_messages One Case threads; other domain message
families, translation caches, attachments/JSONB fields, backups and
external providers. Existing current guest claim destination now uses
the staged canonical writer, but guest source/inbound/queue proof and
all mirrors must be integrated separately before end-to-end at-rest
claim. No E2EE or access/retention expansion.

## Owner lifecycle and actual proof required

From server/ only after reviewed staging deployment, configured owner
key custody, all writers covered, real recovery evidence and operational
approval:

- node scripts/primaryMessageContentEncryption.js --backfill --owner-approved-bounded-run --after-id START --limit 50
- node scripts/primaryMessageContentEncryption.js --verify --owner-approved-bounded-run --after-id START --limit 50
- node scripts/primaryMessageContentEncryption.js --rotate --owner-approved-bounded-run --after-id START --limit 50

Max 100 rows each. START uses null keyset lower bound (includes any
valid UUID), later pages use exact returned UUID; random UUIDs are not
chronological. Each row is separately locked; backfill stores only
its exact retained current body, verification scans all rows including
missing and active-key mismatch, rotation authenticates old body,
requires equality to retained original, compare-and-set updates the
shadow, and confirms active key. No plaintext overwrite or automatic
worker. Missing/failed/active-key-mismatch gives unsuccessful exit;
report counts, cursor and active key id only, activationApproved:false.
Repeat verification from START after complete new-write coverage,
investigate every failed/skipped/missing row and prove deferred writes,
erasure, rollback, locked key custody and safe recovery. Generic
rotation sweep cannot infer this composite AAD and is not owner proof.

Registry: four new columns in one side-table. content_encrypted is S2
encrypted, message_id/encryption_version/updated_at O1 operational.
Existing messages.content and content_tsv remain named plaintext debt.
Registry totals after regeneration: 20,762 columns / 1,680 tables;
48 encrypted (previous 47), unchanged **5,613** named plaintext debt,
263 hashed, 550 JSONB. No old debt baseline entry was removed.

No production activation or plaintext drop is authorized by this
checkpoint. Complete remaining readers, copies, FTS/search and export
scope, staged write/backfill/rotation representative production proof
and reviewed activation decision are all mandatory before cutover.

## Local verification

Final broad regression: **323/323 tests across 30 suites**. Actual
PGlite runs the historical canonical message/type/id/attachments/reply/
metadata and relevant language/FTS migrations plus repeated side-table
migration, all thirteen writer contracts, conflict behavior, exact
original+shadow write/rollback, strict latest/reply query projections,
author/scope-locked edit+history rollback, old-binary invalidation,
explicit privacy erasure, cascade and active-key rotation. Legacy
wildcard returns no ciphertext; the still-existing plaintext FTS
vector is intentionally visible to the legacy DB query, not hidden by
a coverage claim. Synthetic actual Express handlers prove authorized
thread/latest and quote scopes, break-glass audit, corrupt/missing
body no false strict receipt, and explicit search unavailability.
Legacy role, commerce marker, notification, message/receipt and privacy
request/export/erasure regressions passed. Native production-like
Postgres/provider/browser tests were not run. The legacy MessageModel
has no current production importer in the reviewed source; included in
writer inventory to avoid a dormant bypass, not a separate active route.

Final registry/same-value invalidation rerun: 47/47 tests across five
suites (including both exact-total historical suites and migration order);
classification gate suite 8/8. Registry verification passed.

### Separate private count-only census before an owner operation

`censusPrimaryMessageBodies` is a read-only operator API, with no CLI, scheduler or application entrypoint. It accepts an independently verified explicit messaging key, exact database/login and migration-catalog fingerprint, and a bounded maximum of 10,000 rows. One read-only repeatable snapshot with row security disabled (and therefore refusal if the role would see filtered rows) counts canonical and deleted messages and envelopes; it verifies every bounded body against its row-bound authenticated envelope, distinguishes missing/oversize/incompatible body, invalid envelope, plaintext mismatch, retired key and verified counts, and refuses orphan envelopes or inconsistent scope. It returns aggregate counts only, not message IDs, text, ciphertext, keys or cursor. It does not authorize backfill, stage/read switches, global rotation or erasure. Deleted rows are counted, not inferred to be eligible from marker strings. Native disposable PostgreSQL fixture exercises exact catalog and role, complete bounded census, old-writer shadow invalidation, oversized bodies, wrong-AAD/corrupt and divergent data, wrong key/scope refusal. No live data or providers used.
