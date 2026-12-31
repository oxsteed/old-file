# Primary message writer-stage readiness: exact source, no activation

Narrow rebase onto protected default f37bfd25a7459e75789bd488b335cb714fb10059, original source-reviewed proof f778b778a0295fbfc9381ebb8725dc6910fe071c (future base 0b3a22c025295a6b90f2797edd0d62219fdfd197). Imports only the sender lifecycle lock, one stage-only edit projection, the existing fixture extension, and inert staged SQL. All literal flags remain false. No actual data/key/provider access, no activation, no active migration, no grants or production changes. Original native fixture evidence below is prior synthetic evidence; fresh candidate validation is static only until protected CI runs. Existing .github/workflows/ci.yml already invokes the exact Native PostgreSQL test-primary-message-writer-fence.sh and PGlite rehearsePrimaryMessageWriterFence.cjs; no duplicate workflow or new test job required. Current default's scheduled due-scope resolver and global Starred behavior retained, not the unrelated future branch versions.

## Current writer census and actual transaction ownership

19 direct source calls of the allowlisted primary helper; 13 SQL specifications. One call serves both canonical chat send and Business Hub linked send. No independent raw application primary INSERT found; operator/fixture/staged/migration SQL separate. Source census is not deployed binary, external SQL, DB trigger/view/operator or future dynamic writer proof.

| Source | Contract, call sites | Transaction ownership |
| --- | --- | --- |
| services/conversationSendPolicy.js | messageFull (1, invoked by messageController and businessMessagingController) | caller transaction |
| controllers/chatController.js | guestKeyedFull, claimedTextId (2) | guest direct/claim transaction |
| controllers/foodController.js | foodKeyed (1) | Food thread transaction |
| controllers/sharedCartsController.js | cartKeyedId (1) | explicit pool.connect BEGIN/COMMIT |
| controllers/chatAgreementsController.js | artifact (1) | withTransaction |
| controllers/chatBookingRequestsController.js | artifact (1) | withTransaction |
| controllers/chatQuotesController.js | artifact (1) | supplied client or withTransaction |
| controllers/chatProofOfPaymentController.js | artifact (1) | withTransaction |
| controllers/chatOxsteedCreditPaymentController.js | artifact (1) | supplied client or short helper-owned pool transaction |
| controllers/msgMoneyController.js | artifact (1) | short helper-owned pool transaction; later domain effects separate |
| controllers/adminMessageController.js | systemKeyedIdTime (1) | caller transaction |
| controllers/superAdminController.js | systemKeyedIdTime (1) | caller transaction |
| controllers/supportChatController.js | supportKeyedId, supportKeyedBody (2) | withTransaction |
| services/msgNotifyService.js | awayFull (1) | caller transaction with away log |
| services/scheduledMessageDelivery.js | scheduledFull (1) | claim sweep transaction, per-row savepoint; worker and due-on-thread-load |
| controllers/msgTrustController.js | systemNoReturn (1) | helper-owned short transaction |
| models/messageModel.js | modelFull (1) | helper-owned short transaction; no current importer found |

Helper verifies database-generated exact identity, body UTF-8 bytes, context and current explicit wrapped messaging v2 key by authenticated readback before commit. Conflict/no insert writes no sidecar; historical replay does not manufacture coverage. 64KiB UTF-8 and supported types are actual contract; representative largest supported cards, attachment-only, guest claim and system text need route rehearsal. Sole mutable primary edit archives exact predecessor and re-seals in same transaction. Ordinary soft delete/metadata/receipts unchanged; legal erasure sets both actual sender markers then purges exact body, history/schedule/outbox mirrored families. Plaintext and FTS index remain.

## New concrete sender lifecycle race and source-only fix

Native separate actual role reproduced old writer successfully committing live primary message after existing privacy transaction's body sweep, while that transaction held an uncommitted non-key sender UPDATE; FK KEY SHARE permits it. Owner then commits with pseudonymized sender and live late message. Synthetic fixture only; no production incident asserted.

Stage-on primary INSERT and edit/history now pin exact nonpseudonymized sender via FOR SHARE NOWAIT in same transaction before body write/read. User→message lock order matches privacy. NOWAIT avoids waiting while caller already holds conversation/schedule/domain locks. Competing lifecycle mutation returns transient 55P03, rolls back rather than creating a lock cycle. Ordinary deleted-but-not-pseudonymized retained policy unchanged; not an authorization grant. Partial/confirmed pseudo cannot create new staged body. Outer edit route no longer selects previous content before locked proof while either writer stage is enabled; both OFF keep exact old behavior.

Inert deferred structural guard now reads current sender with the same NOWAIT lock and rejects touched pseudonymized rows except exact canonical erased marker + deleted message + confirmed pseudo/deleted sender and no sidecar. Valid-shaped direct ciphertext recreation for already erased subject fails23514. SQL still cannot authenticate ciphertext. No active migration installs it.

Native restricted writer proves both erase-first and writer-first insert/edit contention, rollback, no stale shadow after erasure, and actual old late-write race before fence. Actual scheduled worker under simulated primary writer stage and concurrent native user lock returns delivered=0, failed=1; schedule stays pending, no primary row, no sockets/notification/provider calls. Existing per-row savepoint proves retry-safe failure, not a false send. Synthetic role has UPDATE(id) privilege solely to satisfy PostgreSQL row-lock requirement; real writer must already have legitimate UPDATE authority on at least one user column. Do not grant lifecycle privileges just to enable this proof. If limited role cannot lock, separately review exact least-privilege owner function. Postcommit delivery/notification races remain distinct; no blanket automatic retry of financial/domain operations.

## Separate activation sequence (none executed)

1. **Exact source, role, recovery and fleet evidence.** Verify protected exact release and all paths above, actual role/catalog/trigger/FK/FTS definitions and current schema/checksums. Actual all writer roles must already have legitimate sender lock privilege; verify native ACL, no app ownership/DDL/trigger-disable/TRUNCATE/session replication bypass. Confirm wrapped current messaging key ID and independent encrypted local+offsite recovery/restore proof. No raw data/keys emitted. Test representative all-route stage-on/rollback synthetic behavior.
2. **Writer-only candidate, all reads OFF.** STAGE_PRIMARY_MESSAGES and STAGE_MESSAGE_EDIT_HISTORY can be reviewed together because actual edit writes both atomically under same sender lock. History family itself requires independent role/schema/corpus/lawful erasure proof; if unavailable, defer history gate and record retained copy debt. Explicit PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2 and its approval literal needed for new owner/census semantics. Do not enable READ_PRIMARY_MESSAGES, PRIMARY_MESSAGE_CUTOVER_APPROVED, Starred, subject export, any other read switch or plaintext retirement. Drain/fence all old web/worker/provider-triggered writers and verify sole current worker, no old ingress/DB sessions/leases. Old binary can still invalidate shadow or create missing coverage; no readiness claim while it can act.
3. **Separate structural fence decision.** Only after new writer proof and old writers excluded, obtain controlled approval for exact source-only trigger installation. SQL shape is not authenticated body coverage. Verify no unrestricted app sidecar reparent, DDL, trigger/plugin bypass. Exact ordinary deletion/retention and subject erasure, current rollback image compatibility, finite lock contention, controlled recovery. Old rollback incompatible with installed fence unless reviewed; never reopen old binary or drop a guard implicitly.
4. **Actual bounded V2 owner lifecycle, separate authorization.** Full START keyset backfill, verify, rotate as required; fresh independently measured RR read-only count-only scope/catalog/current-key census; exact denominator retained + erasedRedacted + erasedBlocked + ambiguous; zero unresolved retained missing, corrupt, mismatch, wrong key, oversize, gone/fail, blocked/ambiguous. Canonical lawful erased absence is not encrypted or missing, never recreate prior value. Check post-backfill writer activity and repeat if source changes. Prior 139 exact copies is historical receipt, not proof of current completeness.
5. **Narrow separate read approval.** Independent subject export and global personal Starred require primary stage and complete authenticated current corpus; exact role/route synthetic parity, malformed/foreign/revoked stale denial, rollback and fresh encrypted backup. Keep broader primary read OFF: search/plaintext FTS, per-thread gallery, receipt race, moderation, edit-history and remaining mirrored consumers need separate review. No plaintext retirement claim from a narrow read gate.

## Other writer gates and blockers

Scheduled own STAGE_SCHEDULED_MESSAGES not required for primary stage/Starred. Current default includes the exact scheduled alias/scope resolver and CI test-scheduled-alias-scope.sh; preserve both in this release; own create/edit sender lifecycle must prove serialization before schedule body mutation (primary insert guard protects delivery copy only). Scheduled strict READ currently explicitly requires primary global READ and STAGE plus its own stage/approval; do not bypass. Verify cancellation, retries and notification side effects separately.

STAGE_MESSAGE_NOTIFICATION_OUTBOX reserves sequence then atomic original+per-key sidecar CTE with eligibility/recipient/mute/current subject proof; lease/retry and history independent. STAGE_NEW_MESSAGE_NOTIFICATIONS likewise reserves identity/atomic CTE with exact delivery key and sender/recipient proof; digest/provider copies remain separate. These are independent writer families, schema/sequence/role and lifecycle proof needed; neither required for primary stage or independent Starred. All read/digest gates remain OFF. Postcommit external delivery, historical mirror and retained FTS/plaintext are still debt; no claim of end-to-end encryption or retirement.
