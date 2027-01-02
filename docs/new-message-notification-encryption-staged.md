# Stored new-message notification title/body snapshots: source-OFF

## Exact family and dependency

Only `notifications.type = 'new_message'` title and body snapshots,
including central durable-outbox, guest, support and business notifications.
Other notification types (including payment/credit/career/media/runner
and business-membership types) and their direct writer semantics stay
unchanged. This is at-rest code staging, not E2EE or delivery-provider
encryption. No production credentials, real notification, user record,
provider, email, push, deployment, sweep or activation accessed.

The sole current live new_message SQL insert is
notificationService.sendNotification: staged helper receives actual final
localized title/body after existing template selection and dedupe, with
existing data/action URL/promotion/delivery key and preference semantics.
Current explicit new_message send sites: messageNotificationOutbox,
guestChatSessionTimeout, guestChatController, chatController (three
profile/guest paths), supportConversationsController,
conversationMessageController, supportRoutingController (two paths),
supportChannelWebhookController, publicSupportController,
aiChatbotController, supportNotificationService,
businessMessagingController, websocketService. Separately the super-admin
new_message socket event is not a notification type INSERT.

Seven direct INSERT families inventoried (mediaCreatorNotificationService,
runnerBond, restaurantAppFlowController, creditCompliance/notices,
businessMembersController, careers/notify and careers/marketplace/delivery).
Fixed current non-message types: media_creator_update,
runner_bond_slashed, runner_single_manager_exception, credit_notice;
actual business member callers use six member_* invitation/membership
types; careers single/batch current callsites use code-controlled career
types. Static direct writer inventory test prevents unnoticed new
INSERT paths; future dynamic type additions and writer coverage must
be reviewed before any strict activation. No unrelated direct SQL
writer or financial workflow redesigned.

Separate legacy replay fix c97374625e13998bce73e50b1f4f601012894820:
actual PostgreSQL before patch returned success when a different
recipient supplied an already-resolved global delivery key. Existing
central conflict recovery now requires same recipient AND type before
adopting old notification row/flags; valid retry uses existing row
and no duplicate in-app fanout; foreign and different type fail,
preventing wrong linked digest and flag mutation. No provider calls.
Existing other idempotency/channel behavior unchanged; no blanket claim
about independent push-only global delivery ledger or unrelated direct
writers.

## Storage and writer contract

Migration 20261227042600 adds FK sidecar by immutable notification
BIGSERIAL id. Separate v2 explicit wrapped messaging DEK envelopes
for title and body, distinct field AAD binding row ID, actual recipient,
fixed type and nullable stored delivery key. Existing keyring canonical
GCM envelope, full IV/tag/auth verification and 64 KiB UTF-8 limits
per value (4 KiB binding-key bound). Preserve exact localized original
bytes, including real empty values; don't rerender historical title/body.
No derived key fallback and no guessed current profile/message content.

Source-gated writer reserves exact sequence ID, seals/verifies before
one atomic data-modifying CTE. Recipient currently live under existing
deleted-account convention; exact durable primary outbox key
`message:<messageId>:<recipientId>` additionally requires matching
actual message id, conversation id and nonerased sender (never infer
from similarly named arbitrary guest/support/business data). Recipient/
actual primary sender share locks serialize staged insertion with
canonical subject proof update. Duplicate preserves original immutable
snapshot and exact scope; failed envelope write rolls back original
row, propagates a non-sensitive failure rather than false delivery.
Old binary title/body/context updates incl data invalidate shadow;
hard-deleted parent cascades. Flags, read marks, retention and other
non-content metadata unchanged.

`STAGE_NEW_MESSAGE_NOTIFICATIONS`, `READ_NEW_MESSAGE_NOTIFICATIONS`,
`NEW_MESSAGE_NOTIFICATION_CUTOVER_APPROVED` are all literal false.
Strict requires stage and approved cutover. All original plaintext
fields remain named debt for staged parity and rollback.

## Current authorized readers

- Own bell list/detail: exact owner predicates, existing media scope,
  pagination/count, standard user/admin destination filtering; strict
  targeted rows select/authenticate both shadow values, no plaintext
  fallback or sidecar metadata returned. Unrelated types use original.
- Home/Activity: existing unpaged and paged owner projection, cursor,
  filters, other sources and unread counts. Strict targeted plaintext
  title/body never selected as a display/search value. When text
  search q is requested, exact existing SQL ILIKE on other notification
  types is retained; new_message text is deliberately not searched
  until an approved solution preserves real multilingual semantics.
  Explicit partial source code
  new_message_notification_encrypted_search_not_available reports
  incompleteness without an endlessly retried cursor for this known
  limitation. Other independent sources and non-search views remain
  available. ActivityPage now shows localized status warning from that
  precise code, keeps other results and clears on changing search/filter
  or a fresh successful response. All 20 current legacy catalogs
  updated; source-OFF search unchanged. Actual browser checked
  English 390px and Arabic RTL 320px. This partial-search path is an
  activation blocker, not a substitute for approved encrypted search.
- Existing verified own privacy ZIP notification section:
  strict body query uses exact user predicate, preserves existing
  explicit 10,000 cap and export columns, authenticates before ZIP
  and token consumption; missing/corrupt/wrong owner fails conspicuously
  rather than legacy optional-table empty fallback. Other export
  sections unchanged; primary message strict export remains explicitly
  unavailable under its separate current gate/policy blocker.
- Linked digest: already owner-fenced notification_id join; exact
  linked new_message title/body via authenticated sidecar, never
  fallback to standalone or unrelated row. Standalone separately
  staged helper retains its own identity and snapshots. Any broken
  target blocks partial digest and uses existing exact-row
  failure/dead-letter budget; no false delivery or plaintext fallback.
  Other linked types and digest high-water, preferences and deadlines
  remain unchanged.

No additional sender or business access is inferred from notification
type. Historical recipient-owned stored snapshots retain existing read
scope. Current real-time socket recipients and external provider scopes
are independent policy/coverage obligations; this does not fix every
fanout path or guarantee a race cannot occur after a final DB check.

## Existing proven recipient or exact primary sender erasure

Trigger on existing pseudonymized_at update requires recipient
pseudonymized_at AND deleted_at, or exact durable linked primary
message sender proof (delivery key + data message id + data conversation
id + actual message sender). Set both stored fields to canonical
'[erased]' marker and invalidate envelope independently of source
gates. Original nonnullable constraints, metadata and existing
read/delivery/retention state preserved. Ordinary soft-delete, disable,
literal marker or speculative source identity does not prove erasure.
Current strict reader may present the intentional canonical redaction
marker only if actual stored marker + current exact subject proof +
no retained sidecar all confirmed. No original body returned or
fabricated. Missing historical primary association or partial proof
blocks owner backfill; do not use current message or sender to
reconstruct old text. Guest/support/business sender identities are
not universally encoded; recipient proof still works, source-specific
sender erase proof separately unresolved. Old linked email may show
the redaction marker, never original text; already-sent notification,
push/email/provider copies and external races remain separate.

Owner ID-keyset batches exact type, row locked, metadata/marker booleans
and subject proof checked before any original body/title read. Actual
primary source matched via UUID-validated data with indexable ID and
strict key/conversation binding. Proven already-redacted with no
sidecar counted erasedRedacted. Proven erased but retained blocked
unless explicit owner redact; partial/unresolvable primary scope
ambiguous, no prior content read. Retained source exact parity and
active-key verification; conditional authenticated rotation without
plaintext overwrite.

## Owner-only bounded code lifecycle (hard OFF)

After separate reviewed staged deployment, owner custody/recovery:

- node scripts/newMessageNotificationEncryption.js --backfill --owner-approved-bounded-run --after-id START --limit 50
- node scripts/newMessageNotificationEncryption.js --verify --owner-approved-bounded-run --after-id START --limit 50
- node scripts/newMessageNotificationEncryption.js --rotate --owner-approved-bounded-run --after-id START --limit 50
- node scripts/newMessageNotificationEncryption.js --redact-erased --owner-approved-bounded-run --after-id START --limit 50

The CLI requires a separate immutable owner-maintenance approval as
well as the writer-stage gate, before crypto/DB import. Both remain OFF.
Direct owner maintenance functions refuse before accessing options, keys or
DB while the owner approval is OFF. Existing authorized runtime behavior
and subject erasure are unchanged. 1..100 bigint string
cursor, START null. Complete rescans after writer coverage; investigate
every skipped/missing/failed/activeKeyMismatch/erasedBlocked/
ambiguousErasure count. Return only counts, exact cursor and active
key ID, activationApproved:false, never original payload or identity.
No real commands run; no generic key retirement proof.

## Activation remains blocked

Original targeted notification title/body still named debt. Other
notification types, arbitrary notification data paths, source-specific
guest/business/support sender proof, primary FTS/substrings/link gallery,
primary message export, moderation excerpts, realtime fanout and
provider copies, backup/rotation/rollback proofs remain separate.
Preserve actual search semantics before any activation; partial warning
is only an explicit strict failure mode, not an approved replacement.
No all-message/notification or E2EE claim.

Exact stacked registry: 20,785 columns / 1,685 tables, 55 encrypted
(+2 S2 envelope fields), +3 operational O1 metadata; JSONB 551,
plaintext debt 5,613 unchanged, hashed 263. Exact historical encrypted
ratchets updated. New user-query candidate (encryption helper)
uses only exact recipient/primary sender IDs and erasure proof,
not email/phone; 556 named contact candidates, zero unreviewed.

## Synthetic verification

Actual PG central writer, atomic CHECK rollback, same recipient/type
idempotency, foreign/type collision, exact original localized content,
tamper/wrong key/path/scope, strict own list/detail incl admin destination
and foreign denial, exact ordinary notification search preserved and
explicit partial source, own linked/standalone digest, failed body
blocks digest, bounded owner verification/rotation/proven erasure and
cascade; actual privacy ZIP route wrong owner/corrupt fails before
consumption; browser checks actual ActivityPage warning visibility
and clearing in English and Arabic; legacy notification/preference,
contact and registry tests. No real notification or external provider.
