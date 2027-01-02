# Durable message notification snapshot: source-OFF stage

## Exact scope

Only `message_notification_outbox.payload.body` and
`message_notification_outbox.payload.senderName` are staged. The original
snapshot is authoritative; never reconstruct historical queued text or
sender name from current (possibly edited, masked or erased) primary
message or user profile. This is storage encryption, not E2EE, and does
not yet encrypt downstream notification copies. No live data, sends,
provider calls, keys, deployment, backfill or activation were performed.

Single existing production SQL writer is
messageNotificationService.enqueueMessageNotification (all main,
structured quote/booking/agreement/payment/share, support/admin and
scheduled notification callers use it). The unique message+recipient
conflict stays DO NOTHING; original immutable body is copied at enqueue
with historical existing 280-character cap. Sender-name default, digest
delay lookup, deep link and action URL, preferences and read state remain
existing behavior. Caller-supplied names/body are not reconstructed or
rewritten. Customer360 metadata and admin failed list/retry stay body-
free. Claim batches, stale lease reclaim (15 minutes), MAX_ATTEMPTS 8,
exponential retry, DND deferral, digest unread and mention checks, existing
message+recipient downstream idempotency key remain unchanged.

## Independently reproduced scope correction

Legacy checkpoint a233cede87c524a54420d69aa1b16cb12f5e6bab.
Actual PostgreSQL synthetic baseline (prior code) queued nine rows instead
of five: sender self, active member without view grant, unrelated account,
and message/conversation mismatch were accepted. Exact previously
selected recipient only; the INSERT now checks same message+conversation,
live recipient membership, canonical view permission (active business
owner, assigned view or view_all with existing permission overrides,
both expiry columns), already-selected site contact and direct
customer/helper (including admin/support direct threads), live undeleted
message and recipient, distinct sender and exact proven erased sender,
and existing conversation mute. Does not enumerate new recipients or
apply a new suspension/ban policy.

Claim returns only row/identity/lease metadata. Immediately before
loading body and again after existing preference gate, before send, the
worker checks exact row/message/conversation/recipient, attempts, live
lease/status, same current view/recipient/mute/sender-erasure predicates.
No denied/revoked/stale-scope payload read or send; blocked current claim
uses existing suppression completion (sent status, no provider call).
Stale worker completion remains fenced. Malformed mismatching payload
IDs fail rather than navigate to unrelated message; old missing IDs
retain existing fallback. Permission query errors retry/fail rather
than fail open; existing preference lookup failure semantics unchanged.
Synthetic proof held exactly the original authorized owner, assigned,
view-all, site and direct-admin recipient; subsequent revocation/mute
suppressed, actual body edit preserved original queued snapshot. Actual
PG test injected lease replacement before send; no send or stale
completion, digest read and deleted/proven-erased subjects suppressed.
Separation of distinct downstream realtime socket/business fanout and
persistent notifications still necessary. No guarantee against a scope
change occurring after the final DB check and before an external send.

## Additive staged storage

Migration 20261227041200 adds FK side table keyed by immutable outbox
BIGSERIAL identity. JSONB envelope column contains only two fixed keys,
each a v2 authenticated explicit wrapped messaging DEK ciphertext;
AAD binds outbox id, message, conversation, recipient and exact key path
(body versus senderName). No derived key fallback, no raw key handling.
Canonical base64url, GCM nonce/tag/auth validation, bounded per-value
64 KiB serialized presence object. Preserves actual missing versus null
versus empty versus nonempty strings; unfamiliar historical types fail
closed, never invent content. No blanket claim about unknown or other
payload key paths. Non-sensitive existing payload keys/predicates unchanged.

The staged writer reserves the sequence ID first, then encrypts and
self-verifies each sensitive key. One data-modifying CTE inserts original
and encrypted sidecar atomically on Pool or caller transaction. Duplicate,
muted or unauthorized rows insert neither (normal sequence gaps permitted).
Existing original body UPDATE invalidates both old derived envelopes
via trigger, protecting older clients that modify the original. Strict
projection removes both plaintext keys from the fetched payload, reads the
sidecar only inside authorized current claim; verifies version, both
envelopes and exact AAD, returns only authenticated values into existing
worker (no ciphertext in normal notification DTO). Unknown/missing/
corrupt/wrong-scope sidecar retries/fails with non-sensitive local error,
never falls back to original or current message.

`STAGE_MESSAGE_NOTIFICATION_OUTBOX`, `READ_MESSAGE_NOTIFICATION_OUTBOX`,
and `MESSAGE_NOTIFICATION_OUTBOX_CUTOVER_APPROVED` are literal false.
Stage/read guard requires approved cutover. No runtime flag or secret
can activate. Original plaintext remains for parity/rollback until
approved cutover. Enqueue uses share locks on both exact sender/recipient
rows in its scoped INSERT so a concurrent proof update cannot silently
race within the same new writer; transaction conflicts can fail closed.
Native concurrent multi-session race not exercised; actual PostgreSQL
lock predicates, single-statement rollback and injected lease change
were exercised. Old binaries without this exact check require coverage
proof before activation.

## Existing authorized erasure

Only actual user pseudonymized_at AND deleted_at proof; never ordinary
soft delete, disable, literal marker or a guessed subject. Existing
approved erasure transaction and user proof trigger (rollback bridge)
remove only body/senderName from queue payload and invalidate sidecar for
the exact recipient or exact linked message sender. Pending/sending
rows use existing suppression terminal state, revoke lease, preserve
already terminal status and metadata; no new delivery or status
reconstruction. No historical mass update in migration. Existing linked
message hard-delete cascades sidecar. Retention metadata unchanged.
Already delivered copies and external-send race are separate unresolved
privacy obligations; not claimed erased by this patch.

Owner candidate IDs selected in bounded numeric keyset. Lock exact current
row, verify linked message/recipient/sender scope before any old payload
read; only snapshot presence and subject-proof flags selected first.
Proven erased and already no body/shadow plus nonlive state ->
erasedRedacted; otherwise erasedBlocked unless explicit redact mode.
Partial proof flagged ambiguous. Explicit owner redaction rechecks
exact row/subject and body removal without reading prior body.
Retained rows only: exact original per-path parity, active-key verify;
conditional authenticated rotation never rewrites original. No
reconstruction or new retention rule.

## Owner lifecycle (source OFF)

After separate reviewed staged deployment and owner key custody, backup
and recovery proof, from server/:

- node scripts/messageNotificationOutboxEncryption.js --backfill --owner-approved-bounded-run --after-id START --limit 50
- node scripts/messageNotificationOutboxEncryption.js --verify --owner-approved-bounded-run --after-id START --limit 50
- node scripts/messageNotificationOutboxEncryption.js --rotate --owner-approved-bounded-run --after-id START --limit 50
- node scripts/messageNotificationOutboxEncryption.js --redact-erased --owner-approved-bounded-run --after-id START --limit 50

The CLI requires a separate immutable owner-maintenance approval as
well as the writer-stage gate, before crypto/DB import. Both remain OFF.
Direct owner maintenance functions refuse before accessing options, keys or
DB while the owner approval is OFF. Existing authorized runtime behavior
and subject erasure are unchanged. 1..100 records per call, exact
bigint string cursor; START means no lower bound. Complete rescan after
writer coverage and investigate every missing/failed/skipped/ambiguous/
erasedBlocked/activeKeyMismatch count; no generic key retirement proof.
Counts/cursor/key ID and activationApproved:false only; no bodies or
subject identity outputs. No real owner commands run.

## Unresolved cutover dependencies

Original outbox JSONB plaintext remains debt. Persistent notifications
title/body and email-only digest title/body are copied from queue body
and sender-name; other push/socket/provider copies, delivery errors
potentially containing content, primary FTS/search/export, business and
guest/support message mirrors, archived/old worker behavior and
historical subject-erasure coverage remain separate. Legacy recipients'
other realtime pathways not fixed solely by this queue gate. Requires
full deployment writer/reader coverage, owner verified sweep/current
key, retention/erase and downstream delivery/current-permission proof,
backup and tested rollback before any strict activation. Nothing claims
all notifications or all message bodies encrypted or all copies erased.

Registry exact stacked tree: +1 S2 encrypted JSONB envelope column,
+3 O1 metadata; 20,774 columns/1,683 tables, 551 JSONB, 51 encrypted,
5,613 plaintext debt (unchanged), 263 hashed. Historical exact encrypted
counts updated; debt ratchet unchanged.

## Verification

Actual synthetic PostgreSQL legacy before/after proof and existing
notification/admin/preferences tests; dedicated staged tests use real
migration (repeatable), actual insert/sidecar CHECK failure rollback,
duplicates and scope checks, exact authenticated key-path+row parity,
tamper, absent/null/empty, incorrect key/version/path, strict current
lease worker, exact queued snapshot after primary edit, digest, retry
without ciphertext/plaintext fallback, owner verify/rotate, explicit
proven historical redaction, ordinary soft-delete retained, actual
erasure-trigger lease revocation and parent cascade. Mock notification
sender only, no real dispatch or provider network.

## Contact-read integration checkpoint

Reconciled independently with protected default 43c990907 (#1482),
including existing strict contact reader and additive internal-system
classification migration. Both independently gated projections/authenticated
hydration are preserved in the shared admin conversation list and
break-glass detail; no shared metadata is returned. Synthetic combined
strict admin route exercises both encrypted counterpart contact and
latest message, including wrong contact/body bindings and no partial
response. Five newly inventoried user-query candidates (primary,
edit-history, scheduled and outbox encryption helpers plus notification
access) only query primary IDs/erasure flags and authorized membership;
none read email or phone. Exact contact review queue 554 candidates,
zero unreviewed. Cumulative merged registry now 20,775 columns,
1,683 tables, 551 JSONB, 51 encrypted, 5,613 unchanged debt. The earlier
20,774 count describes the isolated stack before #1482.
