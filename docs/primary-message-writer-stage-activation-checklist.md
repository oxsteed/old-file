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

## Explicit separation of maintenance from writer-only copies

The prior primary and edit-history owner CLIs used the writer switch as their
only source gate, and direct exported ownerRun bypassed that switch. Primary
legacy ownerRun V1 enumerates all messages without the V2 erasure disposition,
so a writer-only switch would unintentionally admit unsafe historical
maintenance. The independent source approvals in
`security/messageOwnerMaintenanceGates.js` remain false; the actual CLI
refuses before importing the encryption module/keyring or DB, and public
ownerRun/ownerBatch independently refuse before options/key access on the
ordinary module. Actual primary owner maintenance additionally needs both V2
disposition and approval literals. History owner maintenance is independently
gated too. Ordinary writer staging, strict reads, erasure disposition, and
cutover flags do not change. Neither env nor NODE_ENV=test enables these paths.
Existing synthetic fixtures explicitly substitute the gate module in their own
process/module loader to preserve exact old algorithm/native proofs; the
former NODE_ENV-only V2 fixture export now also needs that explicit fixture
module substitute. This is not a runtime option, production operator mode,
or an alternative installed authority.

The historical ten-family atomic backfill's signed private operator is
separately refused before its live authority adapter or pool. Its original
V1 receipt/denominator must not be claimed valid for V2; a new separately
reviewed exact atomic V2 contract source approval and both family gates are
required before it can operate again. Its ordinary socket-only synthetic
fixture still exercises the ten-family legacy transaction and independent
verification by explicit fixture gate substitution. Prior actual recovery
receipts remain historical evidence, not authority to repeat the operation.

Writer-only app copies can in principle be authorized before least-privilege
role conversion, explicitly **without** enforcement against owner/direct
SQL, without encrypted reads or plaintext/FTS retirement, and without active
owner maintenance. The current stage flags stay OFF because exact current
route proof is incomplete. Source census is 19 direct helper sites (including
unreferenced legacy model) and 13 exact SQL specs; the native fixture covers
all 13 specs with synthetic helper calls, one pool case, authenticated body
and failure rollback, and native stage-on simulated **actual scheduled
delivery** under concurrent lifecycle lock (no fanout, pending retry).
That is not a successful stage-on scheduled delivery+fanout/commit proof.
No other actual caller has an identified representative stage-on full
transaction test in this source; existing tests use legacy/default OFF,
mock the DB or helper, or call exact helper directly. In particular:

| Actual source caller | Existing useful legacy regression examples; still missing stage-on mounted/actual transaction |
| --- | --- |
| conversationSendPolicy (canonical chat + Business Hub linked) | messageComposer.db.test.js, businessReplyTransaction.test.js; body and linked side effects atomic, both routes |
| chatController (direct guest + claim) | profileChatIdempotency.test.js, guestInquiryReplayScope.test.js; guest and claimed actor scope/identity, claim and body rollback |
| foodController | foodRestaurantMessaging.test.js; exact membership/food message and dedup transaction |
| sharedCartsController | cartApprovalReviewRevision.test.js, chatInchatCommerceFixes.test.js; attachments/card/cart transactional scope |
| chatAgreementsController | chatArtifactIdempotency.test.js, chatAgreementRecordsLink.test.js; agreement+body commit/rollback/replay |
| chatBookingRequestsController | chatBookingRequests.test.js, bookingRequestIdempotency.test.js; booking artifact and body atomic |
| chatQuotesController | chatQuoteShareAtomicity.test.js, chatQuoteShareIdempotency.test.js; quote and message transaction/card payload |
| chatProofOfPaymentController | chatPopPaymentRequestLink.test.js; exact proof artifact, no live tender |
| chatOxsteedCreditPaymentController | chatOxsteedCreditPayment.test.js, chatPaymentRequestIdempotency.test.js; supplied transaction and helper-owned branch, no real charge |
| msgMoneyController | msgMoneyContext.db.test.js; helper-owned message transaction and later domain effects/failure policy |
| adminMessageController | adminMessageIdempotency.test.js; system message and audit/dedupe exact owner scope |
| superAdminController | adminMessageCounterpartyFilter.test.js is general admin legacy scope, not exact staged superadmin system send; explicit branch test needed |
| supportChatController (two sites) | separate support intake and subsequent reply, exact actor and no body on failure; both stage-on path tests needed |
| msgNotifyService | msgSliceHNotify.db.test.js; automatic away reply+away log same transaction, no duplicate |
| scheduledMessageDelivery | prior native contention denial only; successful due-on-thread-load/worker commit and fanout, replay/rollback |
| msgTrustController | msgTrustSliceF.db.test.js; short pool transaction and no-return system body |
| messageModel | no active importer found; either retain and prove actual pool integration or retire after separate evidence |

Also test representative largest real supported card/attachments/UTF-8 sizes,
broken key, conflict/no-op, rejection before any artifact fanout, whole
caller rollback on sidecar failure, canonical previous body on edit, sender
pseudonymization lock ordering and asynchronous jobs. This list tracks
missing positive/cross-domain tests, not defects in their existing legacy
tests. Require exact fresh candidate protected CI and all-route acceptance,
actual current wrapped messaging key and encrypted restore, complete catalog
and deployed writer inventory, old-writer drain plus sole worker and poststage
count-only coverage/reconciliation. Any missing or direct owner writer ends
the limited scope proof. Owner-role bypass remains a blocker for structural
fence, strict reads and retirement; no such activation is authorized.

### Native actual-caller acceptance increment

The source-only primaryMessageCallerTransaction.db.test.js is now mandatory
in the hosted PG16 native job (explicit isolated fixture opt-in; ordinary
server shards skip it). A private socket-only temporary PostgreSQL 16 cluster
and genuine nonowner/NOSUPERUSER/NOBYPASSRLS LOGIN run the actual
messageController.sendMessage direct personal thread and
businessMessagingController.sendMessage linked customer workspace paths.
The fixture applies the actual primary sidecar migration and durable outbox
migration, uses actual shared conversation policy, actual route permission gate
and SQL, transaction helper and durable notification-intent insert. Exact
source writer flag remains false. A test spy passes stage:true plus a synthetic
wrapped key into the existing insert helper, without replacing validation,
locking, body write, crypto, shadow write or authentication. Controller
entrypoints are invoked directly with synthetic authenticated request fixtures;
HTTP middleware/session issuance, actual provider delivery/socket transport,
away reply, and dependent complete production catalog are not certified.

Local PG16 pass: normal text for each caller has one exact original and
one authenticated v2 envelope and eligible durable recipient intent; the
linked Hub copy points to the same primary ID. Same physical backend PID,
transaction ID and restricted LOGIN observed for every relevant write; one
commit per positive request. Returned DTO has no ciphertext, wrong sender
AAD fails, replay same body yields existing row/no repeat intent or fanout,
changed content or admitted other sender reusing the key fails. Foreign
thread/reply, unassigned staff, missing reply permission, wrong business/link
customer and offline expected-sender mismatch deny. Inject actual PostgreSQL
CHECK denial at original, sidecar and outbox inserts and invalid synthetic
key; both callers roll back all rows, parent timestamps and fanout. Real
competing transaction non-key sender update causes SHARE NOWAIT denial in
both, still no rows/side effects. Exact stage-OFF rollback fixture sends
through both controllers without new sidecars, and unrelated SQLSTATE55P03 in
legacy Hub remains prior generic500. No structural fence loaded.

Narrow Hub correction: pinRetainedSender brands only its exact stage-on
NOWAIT SQLSTATE55P03 Error in a module-private WeakSet; the caller preserves
raw SQLSTATE and normal global middleware mapping for direct path. Linked
Hub maps only that branded error after its existing transaction rollback to
safe 503 primary_message_sender_busy, not arbitrary DB lock errors. No
automatic retry/fanout, no SQL details sent and no legacy-mode status change.

This closes representative two actual caller route transactions, not
all 19 source sites or all variants. Canonical business-customer incoming
message's postcommit mirror, attachment-only/card/max-byte variants, full
HTTP session/authority path, actual sender lock/grants and current deployed
catalog/key/recovery/old-writer drain remain distinct gates. Other caller
acceptance requirements above remain unchanged; no production activation.

### Scheduled actual-caller acceptance and bounded staged repair

The actual scheduler previously inserted the body/sidecar and marked the
schedule sent in the same claimed-row savepoint, but enqueued its durable
notification intent after COMMIT; failed enqueue could not be retried by the
sent schedule. Exact replay also repeated realtime fanout. Both old behaviors
remain unchanged in source-OFF mode for compatibility. With the primary
writer stage ON (synthetic fixture only), the existing database-only recipient
intent API now executes inside that row's savepoint with the same exact
customer/helper selection and SQL eligibility/mute predicate. A failed intent
rolls back the original, envelope, schedule sent marker, and timestamps;
another due row can still commit, and the failed pending row can retry.
No provider operation or actual realtime notification runs in the transaction.

A staged replay pins the sender on the ordinary stage lock, locks the exact
original primary row and verifies body/context/current messaging-key envelope
against the retained body. Missing, corrupted, foreign AAD/key, conflicting
body/actor or deleted row is not adopted. Reading the envelope under the
original row lock does not require UPDATE on the immutable shadow; this is
limited to legitimate app writer discipline, not protection from direct
owner SQL. The original's lock requires legitimate SELECT and UPDATE on at
least one message column (fixture UPDATE(content), not broad shadow grants).
Verified existing primary may update the pending schedule to sent and retain
the prior message ID; it never creates another socket emission or notification
intent. Even a currently absent intent may already have been delivered and
purged; no automated replay can establish first delivery. An independently
reviewed missing-intent reconciliation remains necessary if operational proof
requires it. The returned delivered count continues the existing meaning of
a schedule resolved to an actual persisted message, not a new provider send.

The mandatory native actual-caller PG16 fixture now additionally invokes
actual scheduled worker and actual composer due/cancel controllers on the
same restricted LOGIN. Direct and correctly linked business alias successful
due sends prove one physical backend PID/XID per original, authenticated
envelope, sent marker and durable intent. Exact thread/body/recipient and
business/customer assignment checked, wrong actor/alias/customer denied;
other thread/future/cancelled untouched. Competing row claim is skipped,
actual cancellation owns only pending own row and rejects after sent. Real
outbox failure mixed with a successful peer rolls only failed row back;
retry once, no duplicate. Exact verified replay, legacy missing shadow,
wrong AAD, content mismatch, invalid synthetic key, current sender non-key
lock contention and retry tested. Existing actual schedule/outbox erasure
triggers redact/suppress a durable intent when separate confirmed subject
lifecycle commits before postcommit socket check, with no broadcast. That
fixture does not claim complete primary owner erasure or provider delivery.

The scheduled route does not currently create a Business Hub mirror; the
fixture explicitly proves that absence, not a new mirror contract.
Legacy-OFF actual scheduler still marks sent despite postcommit outbox
failure, intentionally reproduced for compatibility. No actual stage flag,
erasure approval, independent schedule writer/read flag, outbox writer gate,
schema or deployment/production role changed. Existing strict PGlite fixture
was adjusted to test new actual in-transaction intent and existing redaction
rather than the prior postcommit mock; it remains protected-CI verification,
not a new local pass. Guest direct/claim and remaining other caller variants
remain separate actual-transaction acceptance prerequisites.

### Authenticated profile live send and guest-history claim actual callers

The guestKeyedFull primary helper is the authenticated live profile send in
chatController.profileChatMessage, not the anonymous guest writer (that
continues to use its separate guest_profile_chat_* family). The
claimedTextId path copies an authenticated verified-email claimant's
historical guest/helper body to a canonical primary conversation. Both are
now covered by the same mandatory restricted socket-only PG16 actual-caller
fixture; actual source stage/read/owner/erasure approvals remain OFF.

Narrow stage-only fixes: the profile caller resolves/creates its exact
canonical conversation in the primary transaction, pins current retained
actor/recipient and active exact business owner/profile visibility/live
admission, locks the exact thread, and uses the existing shared canonical
send policy (sanitization, masking, blocks, archived status). New thread
creation, primary message, authenticated envelope and eligible durable intent
roll back together. Actual business membership recipients now come from
existing messageRecipientsSql within the current canonical scope: an active
online but unassigned rep cannot receive the primary body or intent merely
because they are online. A matching request replay locks the existing
original after sender pin and verifies sender, conversation, request key,
body/type/absence of foreign attachments/reply/deleted status and authenticated
current-key envelope (same helper used by scheduled replay); changed or
foreign request cannot be adopted. Exact replay does not repeat postcommit
business mirror or realtime emission. The initial profile mirror passes the
exact canonical legacy conversation ID into the existing mirror function.

Claim still uses locked current verified email, not JWT snapshot; stage only
also requires retained account and guest_id IS NULL or exact claimant before
selecting session metadata. Foreign bound guest_id and wrong email remain
unclaimed; no scope widening. Lock/verify current business/helper binding
before reading guest history or exact locked inbound fallback, and lock
the exact canonical conversation before any copy. A session whose provider
no longer matches the active visible business/current owner (e.g. transfer,
deletion or historical inconsistent tenant), or whose helper is absent,
fails closed in the staged cohort; historical transfer/support-session
policy needs explicit owner review, not guessed relinking. Claim still copies
only guest/helper messages (not system_ai), exact existing historical prefixes,
and atomically marks claim, token and history-code consumption. No new
delivery intent for imported historical rows, existing postcommit business
system marker remains separate. Legacy gate-OFF resolution, roster, replay
and claim behavior preserved (including known unsafe legacy cases); this
source does not claim legacy security remediation.

Native final PASS: actual controller direct personal and linked business
profile sends, both exact body/outbox and v2 AAD, previous source transaction
proof unchanged; current owner and live setting changed between initial
read and locked scope deny, archived, foreign original, changed retry,
wrong AAD, bad key/sidecar/new conversation, sender lifecycle lock rollback.
Business profile sends reach exact existing permitted owner, neither active
unassigned online staff receives socket/intent; after COMMIT the actual
canonical business mirror binds the primary ID and no retry duplicate.
Actual guest claim two permissible sessions/three copied guest/helper rows
with exact owner/thread/body/current-key envelope and same physical PID/XID
plus both session/token updates. Foreign bound ID, wrong email, stale scope
(no private body query), unverified/partial-erased account, duplicate claim,
second-row key failure and concurrent helper lifecycle lock fail/roll back
the whole batch; subsequent valid retry posts once. Postcommit business
system marker and claimant/helper signals measured independently. Source-OFF
profile/claim compatibility still writes legacy rows without new envelopes
and preserves prior broad online roster in the disposable fixture.

Actual provider/network branches and the separate guest verification/send
family are not invoked; HTTP session/middleware and complete production
schema/ACL are not certified. Postcommit profile/claim mirror and socket
delivery are not atomic with primary transaction; membership/erasure/transport
race and lost mirror require a separately reviewed durable, current-scope
reconciliation, never repeat a body on blind replay. No claim of independent
business-body/guest-body read activation or ciphertext retirement. This
increment proves two more actual primary helper sites; remaining variants
and 19-site scope inventory still need their own representative acceptance.

### Food restaurant contact and conversation shared-cart actual callers

The existing Food contact endpoint is createRestaurantCustomerMessage in
foodController, using foodKeyed; it is a restaurant inquiry, not an order,
quote, checkout, or payment endpoint. The stage-only transaction now pins
retained current actor and rechecks exact contactable restaurant, business,
owner and display name before claiming the existing primary thread. For a
prior request the restaurant record is already scoped by restaurant/customer/
request; also lock and verify the exact retained unedited primary sender,
conversation, request, text and authenticated current-key envelope, with no
unrelated card/reply. An authenticated existing primary supplies the exact
mirror body, not a recomputed unverified payload. Keep existing idempotent
postcommit mirror recovery (missing mirror may be repaired); check returned
mirror's exact primary ID, sender, content, business/customer/legacy thread
and live text row in stage mode. Do not return a mismatched mirror success.
No new generic message notification intent is added: this endpoint's existing
restaurant-specific scoped postcommit notification is intentionally retained
rather than duplicated with a different notification type. A lost notification
after primary commit/mirror failure, later attendee revocation/erasure, and
postcommit mirror recovery still need separate durable reconciliation, not a
claim of atomic external delivery.

Native restricted actual caller test uses existing 358/359/543 Food record
DDL (only relevant 543 slice), no payment/provider path. Primary body,
current-key authenticated shadow and exact linked Food record one backend
PID/XID; canonical business owner recipient only, exact separate business
mirror verified. Same request 200/no repeat notification, changed body or
other same-business restaurant with already used primary request 409, wrong
AAD/corrupt shadow refuses, wrong mirror rejects and missing exact mirror
repairs once (without duplicate notification). Own restaurant, old owner
changed between early lookup and locked scope, actor lock, invalid key and
record insert failure all deny or roll back including empty new thread.
Legacy OFF original record+body still succeeds without ciphertext.

The existing shareCart POST with conversationId previously committed share
capability/token hash + growth callback before attempting an independent
primary card write; a duplicate request could create a second capability and
adopt a different prior card. Stage-only conversation share now owns one
transaction: require existing client request UUID (current PartsListPanel
already supplies it), exact current retained cart owner and named canonical
customer, current reply scope and locked thread, owned cart/job binding
(job-linked cart cannot post to another job), and lock existing cart/item
rows before preserving the original display total/count/currency semantics.
Reject unrepresentable/negative minor-unit aggregate rather than round it.
No cart approval, payment rail, inventory, price or FX state changes. Share
hash (existing shown-once bearer helper), existing growth event callback,
primary card/body/current-key envelope, exact stored attachment readback,
thread timestamp and existing canonical durable intent are atomic. The
card contains only share ID and display snapshot, never plaintext token or
stored hash; the body AEAD does NOT independently authenticate JSON attachments
or enforce DB owner privileges. The transaction verifies actual stored card
and the current replay share relation; direct owner mutation remains outside
this limited stage assurance.

A used request key is always a conflict before any new issuance. Only an
authorized retained matching sender/body/card/current-key envelope and active
share whose exact cart, customer and sharer match can receive safe 409
shared_cart_already_posted recovery fields (share ID/message ID,
tokenReissue:false), no plaintext token or URL; mismatch, corrupt envelope,
missing or expired share gets generic 409 without recovery IDs. This is
not a second successful share or evidence of an identical changed request's
settings; no resurrection/rotation. Existing standalone link route and
legacy OFF conversation behavior unchanged. UI PartsListPanel currently makes
a new request ID each share click: manual retry after uncertain outcome with
a new ID is a new request, not covered by same-key idempotency. Before
activation review stable retry key and conflict recovery UX so an operator
does not mint an accidental second capability. No public token service,
real charge, external provider or activated analytics used in fixture.

Native restricted actual shareCart source endpoint uses exact 125 cart/share/
item/product table definitions plus token-width migration slice; selected
cart 2 lines and 2650 HTG integer display snapshot unchanged, actual
shown-once hash matches synthetic token. Primary card, capability and durable
recipient intent share same PID/XID, read-back card exact. Actual two
concurrent same-key requests yield 201+409 with exactly one new share/card/
envelope/intent and one token. Wrong cart owner/customer/job/foreign request,
expired or corrupt replay, missing request key and partial-erased named
customer deny. Actual CHECK sidecar/outbox faults, card-rewrite trigger,
invalid synthetic key, injected growth event failure and actor lifecycle
lock leave no share/card/intent or returned token; actual existing growth
function invoked with same transaction in explicit hard-OFF mode, enabled
analytics emission is not certified. Standalone share still works with stage
ON without primary card; both legacy OFF Food/cart calls tested. No active
SQL migrations, external communications or production flags changed; one
final native fixture pass covers all earlier caller increments plus these
two sources. Hosted fresh CI and actual remaining caller routes still needed.

### Actual text agreement share (stage-only; first artifact variant)
The authenticated conversation shareAgreement previously committed the
agreement before the message/sidecar/intent transaction, then linked it in
another transaction. Its (shared_by, client_request_id) replay also reused
the persisted conversation even if a different conversation/business/body was
requested. The stage-only text path now locks the retained sender/customer and
canonical reply-eligible conversation, refuses caller business overrides,
inserts the domain row, original artifact marker, authenticated envelope,
exact message link, conversation timestamp and existing scoped notification
intent together. Replays require exact current domain scope/title/terms/required
flag, initial shared unsuperseded version, same sender/request/body/link and
current-key authenticated envelope; no duplicate socket/intent. An older
incomplete row or agreement subsequently accepted/declined/revised conflicts;
it is not silently repaired. The existing explicit customer/helper notice
audience is intersected with current canonical recipient permissions (no
new broad business-recipient roster). Outside the stage branch, no behavior
changed, including guest/standalone and attachment handling.

The mandatory disposable PG16 integrated test uses real controller invocation,
restricted LOGIN, actual agreement creation DDL/business ID and idempotency
migrations, actual original INSERT, AEAD and outbox. It checks direct and
business owner/assigned-rep success, unassigned/revoked/foreign actor/business
denial, same-key changed terms/preface/cross-thread conflict, exact bearer hash
not returned, corrupt shadow denial, concurrent 201/200 single row, key/link/
intent/lifecycle rollback, actual same PID/XID on all five writes and literal-OFF
legacy share. External sockets/providers/storage are refused/mocked in this
fixture and no full HTTP mount is claimed. Business mirror and socket fanout
remain postcommit, with separate revocation/lost-delivery/recovery risk.
Membership/scope is observed under the conversation lock but concurrent
permission mutation is not structurally fenced.

**Activation blocker:** uploads and existing attachment references explicitly
refuse in this staged path until upload ownership/unknown commit ACK and cleanup
are proved. No object is deleted by the staged path. Respond/revise and
all booking lifecycle primary artifacts still commit their domain mutation
separately from the message; booking status helper can swallow a message failure
and return success. They remain unproven, as do guest/token-only paths and
attachments. Primary writer activation would not be safe while those are
unresolved. Agreement terms still exist as ordinary plaintext domain fields;
this is an artifact BODY proof only, not agreement-field encryption.

The exact current helper inventory is 20 source call sites: the original 19
plus the independent stage-only shared-cart transaction from the preceding
candidate. The agreement share routes through the same single artifact insert
site as legacy respond/revise. The static contract now pins all exact paths and
counts, rather than just updating the total.

### Actual conversation booking creation (stage-only; second artifact variant)
The current createChatBookingRequest formerly committed the booking and
booking.requested growth event, then called postStatusToThread in a different
transaction. That helper catches a failed original/envelope/intent write and
the endpoint nonetheless returns 201 with an unposted marker. The staged
authenticated conversation creation now retains the exact same domain insert
and growth callback, but under the same transaction as its exact booking
marker, primary original, authenticated envelope, timestamp and scoped durable
intent. No appointment, payment, deposit or settlement is authorized here.
The booking table has no dedicated message_id; the binding is the existing
conversation/request UUID and body marker containing the exact booking ID,
verified as the same original/AEAD on replay. This does not prove immunity to
direct owner SQL or structural tampering.

Only the retained canonical customer or current reply-eligible provider may
create. Supplied helper/business IDs must match the locked conversation (or
actual active business owner for the existing no-assigned-helper fallback);
assigned business helpers must still belong to the business. Supplied service
IDs must name an active service of that same helper/business, with no delimiter
injection into the marker. The retained actor/customer/helper, business and
helper membership, service and personal booking preference use explicit
transaction locks. The existing agreement gate and actual ordinary personal
and business slot validators execute using that transaction (this is still a
pending request, not a capacity reservation). No new service-price authority,
appointment acceptance or lifecycle action. The existing explicit customer/
helper notification set is intersected with the actual live message ACL.

Exact same-sender request replay verifies all stored creation details, initial
pending or counter-proposed state, nonexpired row, exact original marker/body
and current-key envelope; it neither writes another growth event nor sends
another notice. Foreign same-customer request collisions at the actual
customer-wide partial unique index return 409 without adopting the other row;
historical incomplete, changed, transferred or settled requests conflict.
Existing business booking-specific socket events and mirror still occur
postcommit; not claimed atomic or safe against all downstream revocations.
Agreement response/slot service/permission writers outside this scope are not
all structurally fenced. The existing slot parser uses server-local wall time;
this proof preserves that exact behavior and does not certify cross-zone
scheduling or service-specific capacity policy beyond current validators.

Mandatory disposable socket-only native PG16 actual controller, actual
booking lifecycle availability and agreement queries, original domain schema
with actual booking/idempotency and business migration excerpts, restricted
LOGIN: pending customer and counter-proposed business-provider creation,
service/actor/business/expired membership checks, agreement-required and actual
helper/business occupied slot refusal, same PID/XID for domain/original/
sidecar/durable intent, concurrent 201/200, changed actor/details and
cross-conversation request rejection, corrupt envelope, key/original/sidecar/
outbox/growth/lifecycle rollback, zero appointments created, legacy literal-OFF
and reproduced old false-success control. Growth writer is actual with its
separate hard-OFF setting; injected growth failure proves rollback, not live
tracking. External payment/pricing, delivery, sockets and unrelated transports
are refused/mocked. No full HTTP mount or provider activity.

Accept/decline/propose/cancel/reschedule/status and guest/token-only booking
flows remain unproven; domain lifecycle and settlement authority require
separate careful transaction design. No plaintext domain description protection
or activation claim is made. Actual source flags remain OFF.

### Actual conversation quote share (stage-only; third artifact variant)
The existing shareQuote was already an atomic domain transaction: current
canonical provider/thread, version and pricing scope, actual business quote
policy and publication audit, quote creation/link, original message and
durable notification, and chat_quote_shares binding. Its old early replay
return however adopted the share link without authenticating the exact
original or current-key sidecar, and accepted changed creation inputs. The
staged conversation lane requires a request UUID, retained active actor and
customer, current business owner/membership under lock (with existing real
quote creation/send permissions), and no reserved quote marker in a user
preface. It verifies the new quote row against the original canonical
normalized creation inputs and existing numeric/date column semantics. No
amount, currency, tax or approval policy is recalculated differently: the
same existing totals, real currency snapshot and approval code are used.
The explicit customer/helper durable notice audience is intersected with
the present canonical message ACL; no broad business roster.

Replay of a newly built quote requires exact persisted line items, client
fields, tax/total/subtotal and date, helper notes/job/customer (where
applicable), current provider/thread, unsuperseded and same status as the
share, matching marker/body, sender/request/link, and current authenticated
envelope. Existing selected quotes use authoritative stored terms, and the
exact selected ID and marker/body, not client display metadata; a retry
is a confirmation of the existing share, not a fresh policy publication.
An already-completed share is not republished or reapproved. This does not
authenticate all independent domain fields against historical owner SQL:
the marker's body does not encode all existing selected quote terms, and
that variant's current row has no separate full historical immutable terms
digest in this path. There is no claim of payment authorization or settlement.
The share row is read back in the same transaction and its exact quote,
scope, sender/request and message binding checked.

Mandatory disposable native PG16 uses actual helper/business quote DDL,
actual bearer widening/idempotency and immutable business currency snapshot
trigger, actual policy and audit tables, actual restricted LOGIN/controller/
crypto/outbox. Positive helper USD and business HTG (synthetic 2650 cents),
owner policy publication and existing draft independently approved through
actual approveQuote service; denial of self-approval, mismatched approved
total, unapproved quick-create/send, wrong currency and foreign scope,
revoked/unassigned actor, altered same-total creation line items/preface,
corrupt envelope/foreign share link/current status mismatch, concurrent
201/200 one share, key/original/sidecar/outbox/link/publication-audit/lifecycle
rollback and no second intent/fanout. Tests prove same backend PID/XID on
quote domain/publication audit/original/sidecar/intent/share, not on the
postcommit business mirror (which genuinely writes separately in the fixture).
OFF legacy successful body with no sidecar and historical permissive replay
remain unchanged. Actual approval service is invoked directly in the restricted
fixture, not a mounted HTTP authentication or approval routing proof.
No real providers/charges/settlement or external delivery.

Quote reply/accept/decline/revise/schedule and guest/legacy token variants
remain separate unproven paths. The current marker carries some private
quote information; domain line items/client data are still separately
classified plaintext debt. Both structural authorization/fencing and eventual
message-read/retirement phases remain OFF.

### Actual manual proof-of-payment share (stage-only; fourth artifact variant)
The ordinary sharePop commits the proof domain row before its separate chat
message transaction, then updates message_id outside that transaction. Old
same-request lookup can adopt another conversation's proof and changed payment
details. The staged authenticated conversation TEXT lane commits the original
manual submitted proof, body marker, verified envelope, returned exact
message_id, conversation timestamp and scoped durable intent atomically. It
requires the retained current actor/customer/helper, canonical reply-eligible
thread, current business owner/member relationship (including linked request
provider), and rejects caller business/helper overrides. The explicit legacy
customer/helper notice set is intersected with current canonical message
permissions. An unlinked current provider may still submit manual evidence;
only the canonical payer can attach a proof to a payment request.

For a linked request, lock it before the conversation, and verify exact
scope/payee/requester, no guest scope, open/unexpired status, no inconsistent
paid/credit fields, exact currency and cents. Pure existing chat money
reference helpers bind the authoritative request quote tuple (or verify an
explicit matching tuple), and the locked quote must match the thread/provider
and native currency; linked booking must match the exact customer/helper/
business/conversation. These are evidence-reference checks, NOT authorization
to charge, confirm, refund, calculate a payable balance, or alter the quote
payment metadata. Unlinked manual proof can report an erroneous/historic
payment; it is submitted only. Explicit reserved platform Credit method or
caller-supplied verified receipt/status fields refuse; unauthenticated token
does not grant conversation scope. Unsupported/nonexact currency and injected
POP markers refuse. Native non-USD default body labels the actual currency
instead of showing a misleading dollar sign, with no conversion; the existing
manual UI does not submit explicit currency for every quote, which is a
compatibility/activation blocker for non-USD proof. The body marker alone is
not settlement evidence and does not encode all domain fields.

Same-request replay requires exact submitted domain scope, amount/currency,
method, full transaction ID, note/date, linked request/quote/booking and
attachment absence, exact same sender/body/UUID/message link/current key
authenticated shadow. Changed, corrupt, resolved, overscoped or incomplete
replay conflicts; no new socket or intent. Multiple distinct submissions
continue to be unverified claims only, not ledger movements, and duplicate
settlement protection remains a confirmation-lifecycle responsibility.
The postcommit mirror and socket revocation/delivery gaps remain. Neither
primary writer source flag nor any payment or crypto-read flag is activated.

Mandatory native restricted PG16 fixture exercises actual sharePop controller,
actual POP and payment-request migration definitions, amount/currency/TTL and
idempotency columns, actual original/AEAD/outbox and exact same PID/XID on
five domain/link/original/shadow/outbox writes. It proves current customer
and legitimate unlinked-provider submitted evidence, synthetic native HTG
2650 cents (26.50), request/quote/booking
binding, wrong business/provider/requester/membership/currency/amount/quote/
booking/expired/paid status/fake Credit/status/token/marker denial, corrupt
shadow and foreign message replay rejection, same-key concurrent 201/200,
key/original/sidecar/link/intent/lifecycle rollback, zero storage calls and
unchanged payment-request and quote-payment rows. No external provider,
transport, financial action or full HTTP mount.

**Unresolved blockers:** stage explicitly refuses uploads and even
same-conversation attachment keys: prefix is not authenticated object
provenance and object lifecycle/unknown database COMMIT ACK needs separate
proof. It does not write/delete any object. Actual provider confirmation
is separately defective: native isolated literal-OFF reproducer shares a
synthetic expired-but-open request, then confirmPop returns 200/confirmed
even though closePaymentRequestAsPaid returns null and the actual request
remains open with no paid_pop_id/paid_at/credit_txn_id, and quote amount-paid
unchanged. This assignment does not alter that settlement behavior.
Confirmation/rejection, guest paths, storage, historical replay and
financial acceptance must be reviewed before any broad writer activation.
Original literal-OFF direct manual share and confirmation remain unchanged.

### Actual manual POP confirmation/rejection (stage-only; linked confirmation)
The earlier native literal-OFF reproducer demonstrated the genuine failure:
confirmPop writes confirmed before checking closePaymentRequestAsPaid; the
helper returns null for an expired/already closed request, but the endpoint
returns success and the payment request remains open. The stage-only
conversation confirmation now locks request then current conversation and
exact submitted POP; confirms current active retained authorized provider,
payer, payee, requester, business/member scope and original authenticated
submission. It allows the canonical direct helper or current business owner.
The existing message permissions and payments.view do not prove delegated
authority to mark a request paid; other business staff, self-confirmation,
guest/impersonation/foreign actors and incomplete historical proof fail closed.
Standalone unlinked proof can still be submitted/rejected, but confirmation
requires a current authoritative payment request in this staged lane.
Attachment-bearing proof is not certified.

For linked confirmation, current open/unexpired request with no paid/refund/
Credit state, exact amount/currency/payee/quote tuple, retained requester,
current quote publication/approval and exact available balance check (no
update), actual booking scope and live lifecycle status where referenced.
The exact authenticated submitted marker and original message link must still
match, with no foreign attachment or replay. Message body AEAD protects that
body, not the whole domain row; exact independent reference checks remain
necessary and no protection against direct owner SQL is claimed. Stage calls
the **existing** closePaymentRequestAsPaid on this same transaction, verifies
non-null exact returned paid request/paid_pop_id/paid_at/unchanged other fields,
and rechecks DB wall-clock expiry around the helper's transaction-start NOW().
Zero affected rows, substituted/mismatched return or expiry throws; POP
submitted→resolved CAS, verified unchanged other domain fields, status
original and authenticated envelope, conversation timestamp and scoped durable
intent must all succeed, or the request closure rolls back. Rejection does
not close the request. This only records existing manual acknowledgement
and request-state closure; no real transfer is verified, no provider/Credit
call, quote payment-counter, booking status or ledger update. Distinct
manual requests vs quote aggregate balance require separate reconciliation
policy. Status messages preserve the original proof message_id (no new active
schema); the current UI supplies no status request ID and no durable
status-message link exists. Repeated/already resolved calls return the existing
409 instead of claiming an unauthenticated historical success. Concurrent
same- or distinct-proof confirmation serializes on the request and permits
exactly one closure. Postcommit business mirror/socket remain separately
unproven and not part of this transaction.

Mandatory native restricted PG16 real controller and actual quote publication,
request expiry, booking and POP migrations. Tests: linked current business
owner and direct helper confirmation; denied nonowner business rep,
self/foreign/unlinked-confirm/impersonated, wrong amount/currency/payee,
expired/paid/quote stale/current policy/booking mismatch, wrong original or
corrupt AEAD; actual native trigger cancels payment-request UPDATE causing
real helper null result and no POP/intent; failures after the request close
(domain constraint/key/original/shadow/intent/revocation lock) roll all state
back. Actual same backend PID/XID for request close, POP CAS, status original,
envelope and durable scoped intents. Concurrent same-proof 200/409; two
distinct pending proofs for same direct request compete after a rejection:
one 200/one 409, exactly one paid_pop_id, losing proof remains submitted,
one original/envelope/intent. Rejection leaves actual request untouched;
quote-payment fields/booking state unchanged. No full HTTP/provider proof.
Legacy OFF negative control of expired false-success remains unchanged,
and every encryption/owner/read/plaintext-retirement gate remains OFF.

### Actual support followup (stage-only; source and restricted native proof)
Source at exact current default 07ea800e169b81dae5d8159f1edcd0292c618a3f
and this stage chain predecessor is byte-identical in supportChatController
and adminAuth. Existing sendSupportMessage verifies only a customer/helper pair,
not a support conversation, and does not require active status or authenticate
a prior message before returning its ID. Initial intake separately commits the
parent, selects an online administrator out of pool state, and broadcasts to
the admins room/falls back to an external support case on error.

Stage only: require existing support_client_request_id provenance (migration
549, only the legacy live support initiation writes it), no job/business,
active unarchived conversation locked in the same transaction, retained current
customer and assigned active admin/super-admin, exact customer opening message
with matching initiation UUID and current authenticated envelope. This refuses
old empty parent/orphan conversation and scope inferred only from an admin role.
A distinct followup request UUID is mandatory; the initial key cannot be reused.
Admin assignment must hold current global manage_support authorization via
the existing canonical direct/delegated grant query (only added optional
transaction client, default callers unchanged). Pin the exact returned
global direct grant, or exact live delegation plus retained grantor and
grantor's own direct global authority (super-admin implicit authority), and
role/user rows using SHARE NOWAIT; expiry/region/revocation/delegation parent
are checked rather than trusting JWT roles or global room access. No new
authorization capability. Impersonated sends refuse. Admin session/MFA and
transport admission remain separate proof boundaries.

Same-key followup must match exact current sender/body/text/attachments-
absence and existing authenticated current-key envelope; no new intent or
socket on replay. Original/AEAD/timestamp/existing scoped durable intent
commit together; exactly opposite assigned participant, not broadcast
admins roster. Under existing digest/mute rules a durable intent may be
suppressed as designed. Legacy source-off and initial route behavior unchanged.
No active DDL; authenticated legacy threads lacking initiation UUID or missing
opening shadow require separate migration/owner policy; do not infer provenance.

Mandatory restricted socket-only PG16 test uses actual successful old
initiateSupportChat with synthetic online administrator and actual existing
opening insert/AEAD/intent to establish fixture parent; no fallback ticket or
real email/socket. This opening demonstrates the happy path only, not an atomic
initial parent/notification transaction or admin-room fanout authorization.
Actual stage followup proves customer and authorized delegate sender,
opposite scoped intent, same PID/XID, direct/global vs regional/expired/
forged role/revoked grant/delegation grantor failures, grant mutation lock,
foreign/ordinary/archived scope and corrupt initial/replay envelope denial,
same initial or altered sender/body retry conflict, concurrent 201/200,
key/sidecar/intent rollback, no duplicate fanout. Gate-OFF ordinary conversation
admission reproduced with no sidecar. All activation gates OFF.

### Exact source coverage map (07ea800e protected baseline vs cumulative stage chain)
Default direct primary helper sites = 19; this stage chain = 20 (one added
stage-specific shared-cart site). Current default has independently changed
primary crypto/direct/Hub/scheduled paths since the stage chain baseline;
integration and fresh all-required CI are mandatory. Exact remaining
unmodified source writer files below are byte-identical on default and the
pre-support-stage head cc9e53d2.

- 11 representative stage-on direct helper sites: conversationSendPolicy
  direct+linked Hub, scheduled delivery, chatController profile and verified
  historical guest claim (2 sites), Food inquiry, staged shared-cart,
  conversation text agreement share, booking conversation create, quote
  conversation share, POP conversation share+confirm (one shared helper site),
  support followup. Coverage is of named variants, not entire domains.
- 2 partial sites: legacy shared-cart site is OFF compatibility only (the
  staged conversation route uses the new site); support opening actual
  stage-on successful original/AEAD/intent, but parent and fallback/room not
  atomically proven. Both remain activation prerequisites.
- 7 remaining sites, prioritized by concrete gaps:
  1. msgNotifyService away auto-reply: reads preferences/actor args before
     transaction, stale or changed context can write as another party;
     existing log/original/AEAD and timestamp transaction, no durable
     notification intent by design. Recheck canonical direct thread,
     retained counterpart and opt-in/period under lock; no new alerts.
  2. chatOxsteedCreditPaymentController shared artifact: payment request
     creation/pool writer can commit domain separately; intent bestEffort,
     socket/mirror before outer Credit transaction completion for charge/
     refund. First certify non-ledger payment request create with exact
     currency/payee/quote approval and same transaction; actual Credit
     charge/refund remain separate synthetic ledger acceptance with exact
     site/provider/settlement authority, never real calls.
  3. msgMoneyController tips/artifact: actual money domain plus subsequent
     pool message insert; independent immutable ledger/authorization/
     idempotent intent and postcommit publication proof needed.
  4. adminMessageController and superAdminController systemKeyedIdTime
     (2 sites): privileged user targeting, current roles/global grants,
     audit/room/recipient and original/AEAD/outbox transaction proof.
  5. msgTrustController systemNoReturn: system-generated block/trust event,
     current pool short transaction, no existing durable notification;
     exact actor, domain action and privacy-safe event semantics before
     changing publication, not an extra alert feature.
  6. models/messageModel modelFull: no identified active importer; preserve
     gate and exact source inventory until reachability proven, not a new route.

Distinct unproven variants despite representative primary helper coverage:
agreement respond/revise/files/guest or token-only; booking accept/decline/
cancel/propose/reschedule/guest (financial/availability state); quote
respond/revise/schedule/guest (authorization and publication); POP guest/
attachments/token and delegated confirmation authority; actual edit-history
route plus attachment/metadata/read/export/erasure (helper-level native
history/erasure proof is not full mounted route proof); ordinary and
scheduled edit/cancel and worker lifecycle variants still need explicit
coverage. Guest POP/quote/agreement originals use guestProfileMessageEncryption,
not the primary message helper; support case inbox/ticket path, private file
storage, scheduled content, mirrors and durable outbox each have independent
crypto/read/retention gates. The business mirror and other realtime fanout
remain postcommit and not certified here; actual least-privilege runtime role,
structural fence, current corpus/envelope proof, old-writer drain and owner
authorization remain unavoidable prerequisites.

### Actual away/DND automatic reply (stage only; no added outbox)
The previous postcommit trigger trusted caller participant arguments and
pretransaction away/DND settings. Its setting writer also committed a new
away period then separately deleted all cooldown logs: a reply between those
steps could lose its new period dedupe row. DND overnight had two calendar
date keys across midnight despite the documented once-per-night rule.

Actual direct send now supplies its just-committed original message ID. Stage
rechecks both exact retained active users, current direct (nonbusiness)
thread and current participant identities under locks, archived/blocked and
existing canonical directional block policy, authenticated current-key
original trigger from the exact sender/thread and not an earlier generated
away reply. Trigger must fall within the current authoritative away period
or DND window after opt-in/settings update; an old or future trigger cannot
start/replay a new period. Stage uses DB wall clock, not caller time.
Actual staged away and DND setting writers acquire the same per-user
row lock before reading/writing settings (even when previously absent);
current setting rows, trigger and existing cooldown are read under locks.
The away setting change and new period are committed together. Stage never
deletes every old log: unique new away_since already starts a new period,
and independent DND cooldown survives an away toggle. Historical log
retention needs separate policy; mixed legacy setting writers can still
delete logs, so old writer drain is mandatory. DND key uses the start date
of the active window even after midnight; both legacy calendar-day and
window-start keys conservatively suppress duplicate historical replies.
Ambiguous legacy overlap may temporarily suppress a reply rather than
recreate an uncertain prior body. No change to OFF scheduling/clearing logic.

The existing cooldown insert, primary original/AEAD, exact log message ID
and sender/recipient/period link, conversation timestamp commit together.
Existing even incomplete/corrupt cooldown is never adopted as success or
automatically replaced. Same-period concurrent/repeated attempts yield
at most one reply; NOWAIT contention can safely omit the best-effort reply.
There is intentionally **no durable notification intent for an automatic
away reply** (unchanged product behavior); the actual inbound send still
enqueues its existing notification. The logic remains postcommit and
failure is not allowed to fail or roll back the already-delivered inbound
message. There is no automatic retry on a replayed inbound request.
Socket delivery is still separate and unverified against later room
revocation; concurrent block writers outside this transaction and direct
DB authority are not structural fences. Preference body sanitization/
contact masking and preference-domain plaintext are separate existing
policy/debt, not altered here.

Mandatory actual direct controller and staged preference writers in
restricted disposable native PG16 prove: current inbound original plus
exact generated away body/current-key envelope and cooldown link, same
PID/XID for away writes, only inbound durable intent; old trigger/pseudo/
corrupt/blocked/cross-thread/business/generated reply/duplicate rejection,
setting and retained-user lock contention, actual key/sidecar/link rollback,
simultaneous one reply, new period retained old logs, native actual DND
opt-in/once-period across away toggle and pure midnight anchored-key proof.
A real injected away key failure after genuine direct send yields 201,
original+envelope+inbound intent durable and no away log/reply; direct
same-key 200 replay does not recreate it. Literal-OFF original auto-reply/
settings path retains historical triggerless behavior and no sidecar.
No real external I/O, full HTTP or provider activity. Static exact helper
inventory unchanged (20). Existing dedicated legacy msgSliceHNotify Jest
suite was attempted but local dependency hydration stalled at node-cron;
stopped only the isolated test process before native resources were created.
Integrated native and static tests passed; hosted full CI remains required.
Representative coverage now 12 of 20 direct helper sites, two partial
(opening support and old cart), six wholly unproven. All activation gates OFF.

### Actual trust pause/resume/leave status messages (stage only)

The three real trust controller actions previously wrote the domain row on
the pool, then independently attempted an optional system message. Stage takes
the exact current conversation lock, retained active actor/customer/helper
locks and active business/current membership (where relevant), then rechecks
the same canonical participant-only **view** permission used by trust actions.
A view-only assigned member may still leave; no general composer permission
or booking site-contact admission is added. Mixed old trust writers must drain:
only these staged actions serialize pause/resume/leave on the parent.
Current archive, missing party, prior leave, impersonation, and ambiguous
multiple open pause records deny the affected staged path instead of creating
a new event. Expiry uses the database wall clock. Canonical membership
override evaluation is fresh but independent role-definition/override
editors do not share all these locks; their concurrent mutation is not a
structural authorization fence.

For a new pause, resume of one exact active pause, or first unique team
leave, the real SQL RETURNING trigger row is checked for its exact
conversation/actor and expected transition; resume is bound to the precise
locked pause ID. The fixed code-owned system body and authenticated original
are inserted on that same transaction **inside a savepoint**. A key,
original or sidecar failure rolls back that optional artifact only, preserving
the valid safety action and suppressing broadcast. A successful artifact is
broadcast only after commit; there is no durable notification intent by the
existing design. A concurrent duplicate pause returns the real already-paused
409, duplicate resume returns no-active-pause 409, repeated leave returns
already=true without repeating a message. No automatic retry/repair of an
uncertain missing artifact and no historical message-ID association is
invented: these domain tables have no persistent exact message link or client
request ID. An old action replay after a later legitimate state transition
cannot be distinguished from a new intentional action. No claim of complete
domain-event delivery or retroactive socket room revocation.

Restricted disposable native PG16 actual controller fixtures cover direct pause
and opposite party resume, assigned view-only team leave, foreign/archived/
impersonated/prior-leaver, wrong membership/expiry/deny, retained-party refusal,
ambiguous current pauses, concurrent serialization, exact original and
current-key AEAD, same PID/XID for domain+original+envelope, postcommit socket
and zero new durable intents. Injected key/original/sidecar failure preserves
the domain action but no plaintext-only artifact/fanout; corrupt trigger
identity aborts the domain transaction. Literal-OFF historical path remains
unchanged, including ordinary archive pause and plaintext-only message.
No schema changes, full mounted HTTP, providers or actual live data.
Representative coverage now 13 of 20 sites, two partial (support opening and
old cart), five wholly unproven (Credit artifact, tip artifact, two admin
system writers and unlocated messageModel importer). All gates remain OFF.

### Actual admin inbox direct system send (stage only)

Admin inbox POST retains existing mounted admin MFA/auth/impersonation and
message_users permission middleware. Staged controller independently locks
the exact current active retained actor and target; actor role must match
authenticated role. It reuses the canonical global grant resolution and pins
the precise direct/delegated message_users row, current retained grantor and
the grantor's direct global authority (or genuine current super-admin).
Regional-only/expired/revoked/role-changed/impersonation scopes deny, including
an admin recipient without current inbox authority. Grant expiry is rechecked
against DB wall clock before message and commit. Exact current target's
existing internal-system classification must be false; reject placeholder,
self, deleted, pseudonymized, inactive and unclassified targets. No raw contact
field is selected on the staged writer. Existing nonadmin recipient policy is
narrowed only in stage; review that compatibility before activation.

Current canonical jobless, businessless, active non-support-origin direct
conversation is resolved under sorted pair serialization and locked row
readback. Old nonadmin target lookup could adopt a business thread because it
omitted business_id IS NULL; stage cannot. Two admins may use either exact
orientation, but ambiguous dual parents refuse; known support-origin parent
refuses rather than mixing purposes despite the old unique personal pair
constraint. No separate thread-origin marker exists for older unclassified
direct rows, so historical provenance/collision review remains necessary.
New stage requires a canonical UUID client key; same conversation/key must
match retained exact sender, canonical system type, unchanged live original
and current-key AEAD, plus exact metadata-only sealed admin-inbox audit receipt.
No old plaintext-only or different-route system replay is adopted. New original,
AEAD, conversation timestamps, existing exact recipient notification intent
(subject to existing mutes), and corresponding sealed admin audit commit in
one transaction. Audit after_state contains exact conversation/message IDs and
writer discriminator, not content preview or raw recipient email. The existing
audit privacy policy for request IP/user-agent is separate. Readback detects
suppressed/mismatched audit insert. Known current key/lock failure is retryable,
neither audit nor notification is synthesized on replay. Socket follows commit
and staged socket failure cannot make committed send look failed.

Moving this audit into an existing longer transaction exposes a known chain
ordering hazard: installed 406/854 trigger serializes on advisory
(406,1), but orders by created_at,id and legacy NOW() is transaction start.
Only this new staged path passes orderedClock to the actual existing
logAdminAction client function. It tries the same transaction advisory lock
(nonblocking to avoid lock cycles with other domain writers) before insert,
uses GREATEST(clock_timestamp(),MAX(created_at)+1 microsecond) under that lock,
then existing trigger seals exact monotonic row. Contention rolls back the
whole send with 503. No other audit writer changes; unrelated legacy long
transactions may still append stale chronology and must be reviewed separately.
This does not claim repair of the global historical chain or enforce against
the current DB owner. The actual secondary audit-to-customer-event capture
triggers, full role/catalog permissions and mounted route/MFA/recipient/UI
compatibility remain release gates.

Restricted disposable native PG16 actual controller and audit migration
406/854/target_bigint final verifier prove direct and delegated sender, scoped
target, reverse admin pair, exact current envelope and immutable metadata audit,
one PID/XID for transactional writes, scoped notification, duplicate concurrent
201/200, changed sender/body/old replay/foreign scope/archived/support-origin/
internal/expired/regional/revoked/impersonation/pseudonymized denial, grant and
audit chain lock contention, genuine key/sidecar/intent/audit rollback, audit
trigger suppression refusal, and older open TX after newer committed audit
still native verifier valid (zero broken rows). Exact helper count remains 20.
Dedicated prior adminMessageIdempotency Jest run was attempted but shared
dependency hydration stalled in webidl-conversions before native resources;
only that isolated process stopped. Integrated native + static suites passed.
Literal-OFF legacy changed-body replay and no shadow remains demonstrated;
no active schema or gate changes, real sends/providers/live access.
Representative coverage now 14 of 20, two partial, four wholly unproven
(Credit artifact, tip artifact, super-admin system writer, messageModel).

### Actual super user-card admin system writer (stage only)

POST /api/admin/super/users/:userId/message is mounted with requireAdmin,
rejectImpersonated and global message_users, **not** requireSuperAdmin.
The controller name does not grant an extra role or remove the real regular
admin/delegation path. Stage shares the already-reviewed inbox grant proof in
adminMessageStageAuthority, with current locked totp_enabled=true for the
actor (and the other route's admin recipient); genuine mount must still
authenticate token/MFA and deny impersonation. This recheck is TOTP enrollment,
not an invented fresh challenge/assurance. Current role must match authenticated
role. No actual external TOTP challenge or payment/refund operation. Actor
must be current retained active; this endpoint accepts only a current retained
active nonadmin target, known noninternal classification and no system/AI
placeholder/self. Only exact current active non-support direct jobless/
businessless parent, same pair advisory lock as inbox, no broader scope.
Older unknown parent provenance and mixed-writer drainage remain gates.

The system text is user-supplied by an authorized admin, not a verified payment,
safety action or automatic financial event. Preserve this endpoint's exact
legacy trimmed body contract (inbox separately retains sanitizeMessage).
Stage requires existing canonical UUID request key and exact locked original
sender/thread/key/type/body/current-key AEAD, nondeleted/nonedited, plus
the exact sealed metadata receipt writer=super_user_message. An inbox-origin
receipt, even with identical sender/body/key and authenticated envelope, is
not a replay of this endpoint; reverse rejection also holds. New original,
shadow, parent timestamp, existing scoped user outbox and immutable
metadata-only ordered-clock audit are one actual caller transaction. Same
existing single socket new_message to the user only after commit, current
locked actor name/role rather than stale request fields. Audit remains
admin_message_sent and exact IDs, no preview/raw email. Prior audit chain
ordering and independent legacy writer limitations documented above; no
broad global audit repair, no mounted role/TOTP middleware or UI/body rendering
proof. Neither actual admin send is enabled.

Actual source controller invocation on restricted disposable native PG16
proved real super and direct/delegated ordinary admin, exact current locked
TOTP unavailable and concurrent disable, stale role, foreign/target admin/
self/internal/pseudo, known support-origin/archived denial, real original
and current-key AEAD, exact outbox and hash-sealed metadata-only receipt,
same PID/XID, postcommit single socket, concurrent same-key 201/200, altered
content/cross-endpoint replay/corrupt/legacy original denial, grantor and
delegation revocation, key/original/shadow/intent/audit failure total rollback.
Actual existing chain verifier continued to return valid/zero broken.
Literal-OFF original raw trimmed plaintext-only message and changed-body
legacy replay remain demonstrated. Unused provider/privileged operations
explicitly denied in fixture, no actual mounted HTTP/real sends/keys/data or
schema activation. Exact helper call inventory still 20; representative
coverage now 15/20, two partial, three wholly unproven (Credit artifact,
tip artifact, and messageModel with no located active importer).

### Actual non-spending payment request, shared Credit artifact (stage only)

The real POST /api/chat/payments/request conversation path previously committed
the request row, independently inserted a message, then linked it; legacy
replay could adopt an ID without authenticated body or repair an orphan.
Stage only takes the existing normalized explicitly scoped payment request
key and derived deterministic message UUID; no raw key alias after
normalizer truncation, no injected financial artifact marker, denomination
must be in the existing two-minor-unit currency registry (no FX, no new
pricing). Current retained active actor, actual current provider (direct
helper or business member with scoped reply), canonical retained recipient
and assigned helper, business/member/parent locks and existing fresh
business scope. Caller-provided business/helper overrides remain ignored;
exact thread establishes payee. A booking site contact is not thereby a
provider. Request-before-parent lock matches existing financial path;
missing same-key requests serialize on scoped advisory. Current quote and
its existing publication approval policy are locked, exact thread/provider/
client/currency, nonexpired unsuperseded payable status and remaining
balance are required. Quote values, approval, payment metadata and ledger
are never changed. There is no reservation of remaining quote quota against
multiple separately keyed open request cards; existing charge settlement
authority and its recheck remain a separate product contract.

The exact new open, unexpired, nonsettled request row (type payment, not
tip), original, current authenticated primary envelope, existing scoped
outbox, timestamp and exact persisted message_id link commit together using
the same actual caller-owned TX. Existing canonical recipient policy limits
the supplied customer/assigned helper list (honors notification mute logic).
Postcommit sockets and legacy Hub mirror retain their existing best-effort
semantics; no premature fanout or mirror before the transaction commits.
Replay validates exact current canonical open row, actor, payee, immutable
quote tuple, amount/currency/memo, same stored scoped key, exact message
identity/author/type/body/current-key authenticated envelope. Changed
preface or memo, old raw/legacy key, prior orphan/missing/wrong linked
message or envelope, expired/resolved/refunded request deny rather than
inventing delivery or regenerating the former open marker. No new messages
or intent on replay. Current request status remains available through the
existing read endpoint; legacy resolved retry UI compatibility is a gate.

The shared helper also serves the **actual Credit pay and refund paths**.
Those paths currently invoke the helper before their owning ledger
transaction commits, and their full exact financial side-effects, replay,
refund authority and postcommit delivery proofs are unreviewed. Stage
refuses them with 503 before any spending/refund/provider call and rejects
an unapproved shared-helper use. This is an explicit **activation blocker**
for enabling the broad primary writer gate, not a production switch or claim
that charge/refund coverage is complete. Literal OFF leaves the entire
existing financial and guest request flows unchanged (guest primary is a
distinct encryption family). No real charge, refund, ledger mutation,
quote mutation, supplier, or provider invocation.

Restricted disposable native PG16 actual controller proves direct helper
USD and business owner HTG exact references/currency and existing
quote publication policy, canonical recipient/outbox/current AEAD, one
PID/XID for domain + primary + envelope + intent + link, postcommit socket
and separate best-effort business mirror. Actual same-key concurrency
201/200, changed amount/memo/preface/wrong actor/impersonation/quote/
denomination/overbalance/expiry/approval revision/revocation/resolved state,
corrupt/wrong/missing link and old plaintext replay denial; real native
key/domain/original/shadow/intent/link rollback, trigger-substituted link
refusal and sender contention. No changed quote settlements, payment proof
or refund rows; explicit staged pay/refund refusal before external services.
Literal-OFF original request and changed-preface legacy replay still
demonstrated. Native+static passed; no full mounted HTTP, actual data, keys,
provider calls or active migrations. Exact helper inventory remains 20.
The shared payment artifact is now partial: 15 representative prior covered
sites, three partial sites (support opening, old cart, shared Credit
artifact), two wholly unproven (tips and legacy model). No gate activation.

### Legacy messageModel static importer census (do not retire)

Read-only `git grep -in 'messagemodel' <sha>` across all tracked files
excluding the model itself, docs, and static primary inventory assertion,
then `git grep -n 'createMessage(' <sha> -- server` excluding this model,
tests and primary helper, plus dynamic model-loading patterns
`readdir(Sync)?(...models|modelDir)`, `require/import(...modelPath|modelName)`
returned zero matches on 07ea800e169b81dae5d8159f1edcd0292c618a3f,
local current tracked upstream ea15ab60c8194aacf1b50653aff5d36dc88516db,
and stage base 3da3b2f172b16b69cd7c3eaaec398f4790d795b2. Enumerated
server/models contains no barrel index; observed explicit other model
imports only. This is bounded exact tracked-source evidence, not a
production call-trace, external consumer proof or retirement authority.
modelFull remains an exported path whose short staged helper transaction
does not verify caller-specific participant authorization, and whose
parent timestamp is updated separately. Preserve source and gate OFF
until explicit caller/cold compatibility and deletion review. No claim
that unlocated importer is proven unreachable in runtime.

### Actual non-spending tip request (stage only)

The actual POST /api/messages/conversations/:conversationId/tip is not a
ledger operation. It creates a type=tip open payment-request card; actual
Credit collection is via the separate payWithOxsteedCredit route, which
remains stage-refused before spending until its real ledger/refund proof.
The old tip handler persisted request, primary, link, and notification
separately, and replay could return the old row before checking its message.
Stage uses existing scoped tip key/derived message UUID without changing
hash formats or marker definitions. It requires explicit existing client
idempotency key, exact known two-minor-unit currency, no quote or reserved
financial marker. Current exact retained customer and provider(s), locked
thread, current business owner/member scoped view, authoritative booking
customer/helper/business/no-guest/status completed under row lock; if no
booking specified, one currently canonical completed booking is sufficient,
else exact completed/closed nondeleted direct job with same client and
assigned helper. Business job fallback lacks an independent exact business
payee link here and refuses instead of guessing. No new operational booking
transition or allocation, no real payment, tip settlement, provider,
refund or quote mutation.

New type=tip row, fixed existing Tip added marker, exact original and
authenticated current-key shadow, exact message_id CAS link, parent
timestamp and existing scoped outbox in one transaction. Notification
recipients are current canonical eligible retained provider/owner and
members, not every unscoped business member; expired/revoked/lifecycle
contention fails safely. No new socket or mirror (existing tip architecture).
The existing row and authenticated marker do not persist the actual
completion ID. Current eligibility is conversation-level, cannot prove
historical per-booking/job attribution. Even an exact current row, key,
memo, amount, currency, link, body and AEAD replay refuses **409
tip_completion_replay_unverified**, with verified existing scoped request
and message IDs only for recovery, not a new card or success. This applies
even to the same supplied booking, a different currently eligible booking,
or an implicit booking. Older orphan/changed/expired/resolved/corrupt
requests refuse normally. Same key concurrent returns 201/409 exactly one
tip. Explicit activation blocker: approved immutable completion binding
and lost-response UI/recovery contract needed before enabling successful
replays; do not hide that gap behind a generic idempotent 200.

Restricted disposable native PG16 actual controller: completed exact
booking and direct job, USD and business HTG, same PID/XID for row/
original/envelope/link/outbox, current scoped provider recipients, no
socket and no changed quote/proof/refund/ledger. Actual wrong actor/
impersonation/booking/parties/quote/job/denomination/reserved marker/
revoked scope and incomplete booking denial; same/alternate/implicit
ambiguous replay 409, changed/corrupt/orphan/expired/resolved denial;
concurrent one card; key/domain/original/shadow/intent/link failure
rollback and real completion row lock contention. Fixture uses actual
completed-status constraint and synthetic completion rows, not complete
booking lifecycle/trigger rehearsal. Literal-OFF prior loose changed
memo/completed-booking replay and plaintext-only card demonstrated.
No actual provider/keys/data, active DDL or activation.

## Final writer-stage source map and source-off integration gate

This map counts the original 19 direct calls plus the one stage-specific
shared-cart call = 20 exact direct helper sites in 17 files. "Representative"
means a real caller transaction under synthetic restricted PG16 was
demonstrated, **not** certification of all branch variants or launch
authorization. The 15 representative, four partial, one unlocated
distribution is deliberately conservative. Ledger/settlement/retirement
and other message families are not implied by primary-body evidence.

| Actual direct writer site / spec | Bound stage evidence and disposition |
|---|---|
| conversationSendPolicy / messageFull | Representative: actual direct and linked Hub caller; same TX original, AEAD, intent, exact replay; Hub lock conflict retry; separate mirror, full HTTP/read/attachment not proven |
| chatController / guestKeyedFull | Representative: authenticated profile send, current direct/business participant, bound original+shadow+intent; separate anonymous guest-profile family not primary |
| chatController / claimedTextId | Representative: actual verified guest claim, exact retained subject/session/address, canonical original+shadow+claim TX and replay; legacy inbound/guest body family separate |
| foodController / foodKeyed | Representative: real restaurant inquiry canonical business, actor and original/mirror TX proof, replay and no charge; separate postcommit notice/mirror repair; order workflows not certified |
| sharedCartsController / old cartKeyedId | Partial: literal OFF actual conversation path remains as historical control; no independent strict old reader/standalone replay or token UI proof |
| sharedCartsController / stage cartKeyedId | Representative: exact owned cart/order-context, atomic share/primary+AEAD+card+intent, one-time token no reissue on replay; attachment JSON not body-authenticated |
| chatAgreementsController / artifact | Representative: real text share and exact domain/link/intent in TX; attachment branch stage refusal, respond/revise/guest separate |
| chatBookingRequestsController / artifact | Representative: actual create/share exact domain/primary/AEAD/intent, scoped availability/agreement, native replay; acceptance/reschedule/cancel/proposal lifecycle not all proven |
| chatQuotesController / artifact | Representative: actual share/create/publication exact currency/approval/quote/domain/original/AEAD/intent, replay; no full response/revise/guest lifecycle |
| chatProofOfPaymentController / artifact | Representative: actual manual text share + confirm/reject owning TX, exact current request/claim/quote/amount/currency; no verified platform settlement, file/guest/delegated financial authority not certified |
| chatOxsteedCreditPaymentController / artifact | Partial: actual non-spending request atomic with exact current reference/currency/link; Credit pay and refund stage pre-spend 503, explicit broad-gate blocker until real ledger and durable side-effect proof |
| msgMoneyController / artifact | Partial: actual non-spending tip initial card/intent atomic, exact current completed booking or direct job; **historical completion identity and successful same-key replay not authenticated**, 409 with scoped recovery IDs; Credit collection remains separate blocker |
| adminMessageController / systemKeyedIdTime | Representative: real inbox current TOTP enrollment/global direct/delegated grants, exact target, original/AEAD/intent/audit, current sealed route-specific replay; mounted token/MFA/old audit chain/legacy provenance unproven |
| superAdminController / systemKeyedIdTime | Representative: actual user-card route also permits current global regular admins, nonadmin target, route-specific restricted-role audit proof as above; no fresh MFA challenge or mounted UI/body rendering proof |
| supportChatController / supportKeyedId | Partial: actual successful live-admin opening only under synthetic online Socket; parent creation separate, fallback support case/email and broad notification scope not certified |
| supportChatController / supportKeyedBody | Representative: actual current retained scoped support followup, current assignment/delegation, exact admitted support opening and replay, primary+AEAD+intent; fallback/attachment/room revocation separate |
| msgNotifyService / awayFull | Representative: current settings + inbound authenticated trigger, exact retained direct parties, cooldown+original+AEAD+link same TX; no generated durable intent by design, postcommit best effort |
| scheduledMessageDelivery / scheduledFull | Representative: actual composer-due worker and linked/direct scope, exact authenticated original, outbox within savepoint, retries/no phantom delivery; edit/cancel variants and separate scheduled-body gate remain |
| msgTrustController / systemNoReturn | Representative: actual current pause/resume/leave, domain exact and optional artifact savepoint, no plaintext-only reply or new intent; no persistent event-message ID or historical delivery guarantee |
| messageModel / modelFull | Unlocated importer: exact static negative in three reviewed tracked refs, exported raw helper still preserved; no activation/retirement authority |

Before a **protected source-off merge only**, rebase this exact frozen stack
to the *actual latest protected default* (do not infer current from stale
tracking ref). Last exact recovery default 07ea800e reconciled with the
preceding 3b564ff source head by git merge-tree without conflict; local
tracking ea15ab60 is expressly stale. Reconcile any newer messaging/UI/
audit/contact changes individually rather than dropping either patch or
regenerating inventory blindly. Require actual protected full CI on exact
rebased tip, including existing native writer fence, PGlite/history/erasure,
new required restricted PG16 real caller suite (CI invocation in existing
workflows/ci.yml), static exact 20-call inventory, owner-maintenance
pre-DB refusal, contact lexical writer/introspection inventories, mixed
delta/authorization, ordinary literal-OFF unit/mounted/browser and
audit tests. Confirm zero active migrations, literal false primary writer,
reader, approval, erasure V2, edit-history writer/reader/approval and both
owner-maintenance gates. Test actual legacy routes in hosted CI because
some local old Jest dependencies stalled; the new native route fixture
does not substitute for complete protected/mounted/full-catalog coverage.
Only inert staged SQL lies outside migrations. The only shared always-loaded
source contracts are backward-compatible default arguments/imports, not
runtime permission or configuration changes; prove that rather than assuming.

A successful source-off merge/deployment does not authorize stage enablement.
The actual app owner previously verified superuser/bypass RLS and can
TRUNCATE; no structural writer/erasure fence can be trusted under that
role. Need exact current authenticated source+cipher corpus and missing/
mismatch counts, actual all-role runtime/catalog and grant proof,
least-privilege runtime/migrator separation and native structural rollback/
recovery evidence before claiming enforcement. Require all old writers
drained, actual key/backup/restore verified, no consumer/alias/search/
translation/export/attachment/notification/guest/scheduling leak or
runtime fallback, resolve explicit attachment, support opening, tip
completion replay, financial Credit charge/refund and legacy model
ownership blockers, exact mounted auth+tenant/rate-limit+UI regression
coverage. No turning on broad writer gate while staged Credit refusal or
tip replay compatibility blocker remains. Owner approval for an exact
narrow activated scope separately; strict reads, history, operator repair,
erasure and plaintext removal are distinct later decisions. No owner
maintenance invocation, key mutation or plaintext deletion in this stack.
