# Staged support transcript snapshot encryption (source OFF)

Inventory: canonical msg_support_transcripts introduced by 20261207145000.
Exactly one application write and one read: msgTrustController
createSupportTranscript and resolveSupportTranscript. The authenticated
creation route rejects impersonation, uses canonical participant-only scope
(including existing business permissions; no crew/site-contact expansion),
requires the existing signing secret and redacts the oldest 200 nondeleted
message rows with the existing redactor. The redacted text still contains
sender names and arbitrary residual text; it is not anonymization.

The existing public resolver remains HMAC bearer authority, verifies token
signature and its seven-day expiry before lookup, then stored row expiry
before release. No new token, scope, signature, audience, endpoint or
retention policy. Stage mode atomically stores exact post-redaction bytes in
a one-to-one sidecar; authenticated explicit messaging DEK v2 binds row UUID,
conversation UUID, creator UUID, exact message count and canonical
microsecond expiry epoch. Strict read selects only metadata and bounded
ciphertext, checks both existing expiry fences before decryption, verifies
binding, returns the same DTO with no shadow. Missing, invalid or swapped
shadow fails closed, never re-renders old message content. Empty snapshot is
valid. Old updates to body or bound metadata invalidate the shadow. Existing
conversation/creator hard-delete cascades are inherited.

The cap is 16 MiB UTF-8 exact value / corresponding bounded canonical
envelope; larger existing rows fail proof, no truncation. New stage values
above the cap fail closed. Owner/strict ciphertext fetch checks SQL byte
length before reading, process stage and strict crypto work is limited to two
concurrent operations (reject, no unbounded queue). Existing source message
selection and redaction precede stage admission; no claim of a transport or
tenant rate-limit change.

Owner maintenance is disabled before DB initialization, with explicit
--owner-approved-bounded-run, --after-id START/UUID, --limit 1..10,
--backfill/--verify/--rotate only. Per-row locks, exact legacy equality,
authenticated original and current active key proof. No data or tokens in
reports. Complete owner proof requires checking every retained row from START
and zero failures, oversize, missing, erased-blocked or active-key mismatch.
No new deletion or retention policy: existing hard delete cascades only.
Expired rows are not served but still stored; expiry is not an observed
cleanup policy. Existing source record has no sender IDs for individual
lines, including old mixed-subject snapshots: no reconstruction,
association guessing, new historical retention or local removal. A known
pseudonymized creator blocks owner stage/verification before body read;
mixed-subject historical erasure remains an unresolved activation blocker.
No production, keys, provider access or real transcript/link creation.

Source stage/read/cutover constants remain literal false; original text
remains plaintext debt. Primary message search and other mirrors remain
separate blockers.

Synthetic evidence: 166/166 tests, seven suites, zero skips, using disposable
PGlite with actual canonical messaging and transcript schema and real create/
resolve controllers. Verified nonparticipant/site contact denial, redaction,
deleted exclusion, oldest-200 horizon, valid empty, exact shadow bytes,
token tamper and expiration before DB, DB expiry even without shadow, corrupt
binding refusal, legacy result preserved, atomic rollback, update trigger,
owner rotation/active key proof, historical oversized block without truncation,
historical creator block, and conversation/user FK cascade. Existing
impersonation and message search regressions pass. Registry verified 20,868
columns, 1,696 tables, 553 JSONB, 92 encrypted, 5,613 debt unchanged, 265
hashed. Exact contact inventory 563 candidates, no pending dispositions;
history passes exact wave10 parent 2976c589. Worktree intentionally excludes
other later stacks 43800/44000; root integrates before publication.
